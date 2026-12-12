import json
import base64
import io

from fastapi.testclient import TestClient
from PIL import Image

from app import main
from app.recipe import Rezept, Zutat, bild_vorbereiten
from app.units import normalisiere, skaliere
from app.vorrat import ist_vorrat

VORRAT = ["salz", "pfeffer", "öl", "zucker"]


def test_normalisiere():
    assert normalisiere(0.5, "kg") == (500, "g")
    assert normalisiere(1, "L") == (1000, "ml")
    assert normalisiere(2, "el") == (2, "EL")
    assert normalisiere(1, "Bund") == (1, "Bund")
    assert normalisiere(None, None) == (None, None)


def test_skaliere():
    assert skaliere(500, 0.5) == 250
    assert skaliere(1, 1.5) == 1.5
    assert skaliere(None, 2) is None


def test_vorrat():
    assert ist_vorrat("Meersalz", VORRAT)
    assert ist_vorrat("Olivenöl", VORRAT)
    assert ist_vorrat("schwarzer Pfeffer", VORRAT)
    assert not ist_vorrat("Hackfleisch", VORRAT)
    assert not ist_vorrat("Paprika", VORRAT)


def test_bild_vorbereiten_verkleinert():
    puffer = io.BytesIO()
    Image.new("RGB", (4000, 3000), "white").save(puffer, format="PNG")
    data = bild_vorbereiten(puffer.getvalue())
    assert base64.b64decode(data)[:2] == b"\xff\xd8"  # JPEG


def test_recipe_endpoint(monkeypatch):
    async def fake(fotos, client=None):
        return Rezept(
            titel="Bolognese",
            portionen=4,
            zutaten=[
                Zutat(name="Hackfleisch gemischt", menge=0.5, einheit="kg", originaltext="500 g Hack", notiz=None),
                Zutat(name="Salz", menge=None, einheit=None, originaltext="Salz", notiz=None),
            ],
        )

    monkeypatch.setattr(main.recipe_mod, "lies_rezept", fake)
    monkeypatch.setattr(main, "lade_vorrat", lambda: VORRAT)
    monkeypatch.delenv("API_TOKEN", raising=False)
    client = TestClient(main.app)
    r = client.post("/recipe", files={"fotos": ("a.jpg", b"x", "image/jpeg")}, data={"portionen": "2"})
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["faktor"] == 0.5
    hack, salz = body["zutaten"]
    assert (hack["menge"], hack["einheit"], hack["vorrat"]) == (250, "g", False)
    assert salz["vorrat"] is True


def test_token(monkeypatch):
    monkeypatch.setenv("API_TOKEN", "geheim")
    client = TestClient(main.app)
    assert client.get("/vorrat").status_code == 401
    assert client.get("/vorrat", headers={"X-Api-Token": "geheim"}).status_code == 200


def _foto():
    puffer = io.BytesIO()
    Image.new("RGB", (50, 50)).save(puffer, format="PNG")
    return puffer.getvalue()


def test_claude_aufruf_und_antwort(monkeypatch):
    import asyncio
    import subprocess

    from app import recipe

    monkeypatch.setattr(recipe, "claude_pfad", lambda: "claude.exe")
    gesehen = {}

    def fake(cmd, eingabe):
        gesehen["cmd"], gesehen["eingabe"] = cmd, json.loads(eingabe)
        inhalt = {"titel": "Test", "portionen": 2, "zutaten": [
            {"name": "Zwiebel", "menge": 1, "einheit": "Stück", "originaltext": "1 Zwiebel", "notiz": None}]}
        out = json.dumps({"type": "result", "is_error": False, "result": "", "structured_output": inhalt})
        return subprocess.CompletedProcess(cmd, 0, out, "")

    rezept = asyncio.run(recipe.lies_rezept([_foto()], ausfuehren=fake))
    assert rezept.zutaten[0].name == "Zwiebel"
    assert gesehen["cmd"][gesehen["cmd"].index("--model") + 1] == "sonnet"
    assert gesehen["cmd"][gesehen["cmd"].index("--tools") + 1] == ""
    assert gesehen["eingabe"]["message"]["content"][0]["type"] == "image"


def test_claude_antwort_als_text():
    from app.recipe import auswerten

    text = "```json\n" + json.dumps({"titel": None, "portionen": None, "zutaten": []}) + "\n```"
    assert auswerten(json.dumps({"is_error": False, "result": text})).zutaten == []


def test_claude_nicht_angemeldet():
    import pytest

    from app.recipe import RezeptFehler, auswerten

    with pytest.raises(RezeptFehler, match="claude auth login"):
        auswerten(json.dumps({"is_error": True, "result": "Not logged in · Please run /login"}))
