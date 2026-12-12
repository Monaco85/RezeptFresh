"""Script-API für die Chrome-Erweiterung: liest Rezeptfotos und verwaltet die Vorratsliste.

REWE (Suche, Warenkorb) läuft nicht hier, sondern in der Erweiterung in deinem normalen Chrome.
"""

from __future__ import annotations

import os
import secrets

from fastapi import Depends, FastAPI, File, Form, Header, HTTPException, UploadFile
from pydantic import BaseModel

from . import recipe as recipe_mod
from .units import normalisiere, skaliere
from .vorrat import ist_vorrat, lade_vorrat, speichere_vorrat

MAX_FOTO_BYTES = 15 * 1024 * 1024
MAX_FOTOS = 4

app = FastAPI(title="Rezept-Warenkorb", version="0.3.0")


def pruefe_token(x_api_token: str | None = Header(default=None)) -> None:
    """Einfacher Schutz: ist API_TOKEN gesetzt, muss der Header X-Api-Token passen."""
    erwartet = os.getenv("API_TOKEN")
    if erwartet and not (x_api_token and secrets.compare_digest(x_api_token, erwartet)):
        raise HTTPException(status_code=401, detail="Ungültiger oder fehlender X-Api-Token")


class ZutatAusgabe(BaseModel):
    name: str
    menge: float | None
    einheit: str | None
    originaltext: str
    notiz: str | None
    vorrat: bool  # vorab abgehakt, weil meist im Haus


class RezeptAusgabe(BaseModel):
    titel: str | None
    portionen_rezept: int | None
    portionen_ziel: int | None
    faktor: float
    zutaten: list[ZutatAusgabe]


def aufbereiten(rezept: recipe_mod.Rezept, portionen_ziel: int | None, vorrat: list[str]) -> RezeptAusgabe:
    faktor = 1.0
    if portionen_ziel and rezept.portionen:
        faktor = portionen_ziel / rezept.portionen
    zutaten = []
    for z in rezept.zutaten:
        menge, einheit = normalisiere(z.menge, z.einheit)
        zutaten.append(
            ZutatAusgabe(
                name=z.name,
                menge=skaliere(menge, faktor),
                einheit=einheit,
                originaltext=z.originaltext,
                notiz=z.notiz,
                vorrat=ist_vorrat(z.name, vorrat),
            )
        )
    return RezeptAusgabe(
        titel=rezept.titel,
        portionen_rezept=rezept.portionen,
        portionen_ziel=portionen_ziel or rezept.portionen,
        faktor=round(faktor, 3),
        zutaten=zutaten,
    )


@app.get("/health")
async def health() -> dict:
    return {"ok": True}


@app.post("/recipe", response_model=RezeptAusgabe, dependencies=[Depends(pruefe_token)])
async def recipe(
    fotos: list[UploadFile] = File(..., description="1–4 Fotos eines Rezepts"),
    portionen: int | None = Form(default=None, ge=1, le=50),
) -> RezeptAusgabe:
    if len(fotos) > MAX_FOTOS:
        raise HTTPException(status_code=400, detail=f"Höchstens {MAX_FOTOS} Fotos")
    daten = []
    for f in fotos:
        inhalt = await f.read()
        if len(inhalt) > MAX_FOTO_BYTES:
            raise HTTPException(status_code=413, detail=f"{f.filename} ist größer als 15 MB")
        daten.append(inhalt)
    try:
        rezept = await recipe_mod.lies_rezept(daten)
    except recipe_mod.RezeptFehler as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    return aufbereiten(rezept, portionen, lade_vorrat())


@app.get("/vorrat", dependencies=[Depends(pruefe_token)])
async def vorrat_lesen() -> list[str]:
    return lade_vorrat()


@app.put("/vorrat", dependencies=[Depends(pruefe_token)])
async def vorrat_schreiben(eintraege: list[str]) -> list[str]:
    speichere_vorrat(eintraege)
    return lade_vorrat()
