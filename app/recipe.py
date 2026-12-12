"""Rezeptfoto(s) -> strukturierte Zutatenliste mit Claude über die Claude-Code-Kommandozeile.

Läuft über die Abo-Anmeldung von `claude` (einmal `claude auth login`), nicht über einen API-Schlüssel.
"""

from __future__ import annotations

import base64
import io
import json
import os

import asyncio
import shutil
import subprocess
import tempfile
from pathlib import Path

from PIL import Image, ImageOps
from pydantic import BaseModel

MODELL = os.getenv("CLAUDE_MODELL", "sonnet")
EFFORT = os.getenv("CLAUDE_EFFORT", "low")
MAX_KANTE = 1568  # längere Bildkante in Pixeln; größere Bilder verbrauchen nur mehr vom Limit
TIMEOUT_S = 180


class Zutat(BaseModel):
    name: str
    menge: float | None
    einheit: str | None
    originaltext: str
    notiz: str | None


class Rezept(BaseModel):
    titel: str | None
    portionen: int | None
    zutaten: list[Zutat]


_ZUTAT_SCHEMA = {
    "type": "object",
    "properties": {
        "name": {"type": "string", "description": "Einkaufbarer Produktname im Singular, ohne Mengen, z. B. 'Hackfleisch gemischt', 'Zwiebel', 'Crème fraîche'"},
        "menge": {"type": ["number", "null"], "description": "Zahl; Brüche als Dezimalzahl (1/2 -> 0.5). null bei 'etwas', 'nach Geschmack'."},
        "einheit": {"type": ["string", "null"], "description": "z. B. g, kg, ml, l, EL, TL, Stück, Bund, Dose, Prise, Zehe. null wenn keine."},
        "originaltext": {"type": "string", "description": "Die Zeile genau wie im Rezept"},
        "notiz": {"type": ["string", "null"], "description": "Zusätze wie 'gehackt', 'zum Bestreuen', 'optional'"},
    },
    "required": ["name", "menge", "einheit", "originaltext", "notiz"],
    "additionalProperties": False,
}

REZEPT_SCHEMA = {
    "type": "object",
    "properties": {
        "titel": {"type": ["string", "null"]},
        "portionen": {"type": ["integer", "null"], "description": "Portionen laut Rezept, null wenn nicht angegeben"},
        "zutaten": {"type": "array", "items": _ZUTAT_SCHEMA},
    },
    "required": ["titel", "portionen", "zutaten"],
    "additionalProperties": False,
}

SYSTEM = (
    "Du liest Rezepte von Fotos (Kochbuch, Zeitschrift, Handschrift, Bildschirmfoto) und gibst die "
    "Zutatenliste für einen Online-Einkauf in einem deutschen Supermarkt zurück. "
    "Übernimm jede Zutat genau einmal; Zutaten, die in mehreren Teilrezepten vorkommen (z. B. Teig und "
    "Füllung), fasst du zusammen und addierst die Mengen, sofern die Einheit gleich ist. "
    "Rechne nichts auf andere Portionen um. Erfinde keine Zutaten; ist eine Zeile unleserlich, übernimm "
    "deine beste Lesart und schreib 'unsicher gelesen' in die Notiz. "
    "Zeigen die Fotos kein Rezept, gib eine leere Zutatenliste zurück."
)


class RezeptFehler(Exception):
    """Das Modell hat kein verwertbares Ergebnis geliefert."""


def bild_vorbereiten(daten: bytes) -> str:
    """Drehung aus EXIF anwenden, verkleinern, als JPEG base64 zurückgeben."""
    try:
        bild = Image.open(io.BytesIO(daten))
        bild = ImageOps.exif_transpose(bild)
    except Exception as exc:  # Pillow wirft je nach Format verschiedene Fehler
        raise RezeptFehler(f"Bild kann nicht gelesen werden: {exc}") from exc
    bild = bild.convert("RGB")
    bild.thumbnail((MAX_KANTE, MAX_KANTE))
    puffer = io.BytesIO()
    bild.save(puffer, format="JPEG", quality=85)
    return base64.standard_b64encode(puffer.getvalue()).decode("ascii")


def claude_pfad() -> str:
    """Pfad zu claude.exe. Der npm-Starter claude.cmd verträgt keine Argumente mit Anführungszeichen."""
    pfad = os.getenv("CLAUDE_CLI") or shutil.which("claude")
    if not pfad:
        raise RezeptFehler("Claude-Kommandozeile fehlt: npm install -g @anthropic-ai/claude-code")
    if pfad.lower().endswith(".cmd"):
        exe = Path(pfad).parent / "node_modules" / "@anthropic-ai" / "claude-code" / "bin" / "claude.exe"
        if exe.exists():
            return str(exe)
    return pfad


def befehl() -> list[str]:
    return [
        claude_pfad(), "-p",
        "--model", MODELL, "--effort", EFFORT,
        "--input-format", "stream-json", "--output-format", "stream-json", "--verbose",
        "--json-schema", json.dumps(REZEPT_SCHEMA),
        "--system-prompt", SYSTEM,
        "--tools", "",  # nur lesen, keine Werkzeuge
        "--strict-mcp-config", "--no-session-persistence",
    ]


def nachricht(bilder: list[str]) -> str:
    inhalt = [{"type": "image", "source": {"type": "base64", "media_type": "image/jpeg", "data": b}} for b in bilder]
    inhalt.append({"type": "text", "text": "Lies die Zutaten aus diesem Rezept."})
    return json.dumps({"type": "user", "message": {"role": "user", "content": inhalt}}) + "\n"


def auswerten(stdout: str) -> Rezept:
    # stream-json: eine JSON-Zeile pro Ereignis, das Ergebnis steht im Ereignis "result"
    ergebnis = None
    for zeile in stdout.splitlines():
        try:
            ereignis = json.loads(zeile)
        except json.JSONDecodeError:
            continue
        if isinstance(ereignis, dict) and ereignis.get("type", "result") == "result":
            ergebnis = ereignis
    if ergebnis is None:
        raise RezeptFehler(f"Unerwartete Ausgabe von claude: {stdout[:200]}")
    if ergebnis.get("is_error"):
        text = str(ergebnis.get("result", ""))
        if "login" in text.lower() or "auth" in text.lower():
            raise RezeptFehler("Claude ist nicht angemeldet. Einmal im Terminal ausführen: claude auth login")
        raise RezeptFehler(f"Claude-Fehler: {text[:200]}")
    daten = ergebnis.get("structured_output")
    if daten is None:  # Rückfall: JSON steht im Antworttext
        text = str(ergebnis.get("result", "")).strip().removeprefix("```json").removesuffix("```")
        try:
            daten = json.loads(text)
        except json.JSONDecodeError as exc:
            raise RezeptFehler(f"Antwort ist kein JSON: {text[:200]}") from exc
    try:
        return Rezept.model_validate(daten)
    except ValueError as exc:
        raise RezeptFehler(f"Antwort passt nicht zum Schema: {exc}") from exc


def _ausfuehren(cmd: list[str], eingabe: str) -> subprocess.CompletedProcess:
    # Leerer Arbeitsordner: keine Projekt-Einstellungen oder CLAUDE.md aus diesem Repo
    with tempfile.TemporaryDirectory() as ordner:
        return subprocess.run(cmd, input=eingabe, capture_output=True, text=True, encoding="utf-8",
                              timeout=TIMEOUT_S, cwd=ordner)


async def lies_rezept(fotos: list[bytes], ausfuehren=_ausfuehren) -> Rezept:
    bilder = [bild_vorbereiten(f) for f in fotos]
    try:
        # Thread statt asyncio-Subprozess: funktioniert unter Windows mit jeder Event-Loop
        res = await asyncio.to_thread(ausfuehren, befehl(), nachricht(bilder))
    except subprocess.TimeoutExpired as exc:
        raise RezeptFehler("Claude hat zu lange gebraucht.") from exc
    if res.returncode != 0 and not res.stdout.strip():
        fehler = res.stderr.strip()
        if "login" in fehler.lower() or "auth" in fehler.lower():
            raise RezeptFehler("Claude ist nicht angemeldet. Einmal im Terminal ausführen: claude auth login")
        raise RezeptFehler(f"claude ist fehlgeschlagen: {fehler[:200]}")
    return auswerten(res.stdout)
