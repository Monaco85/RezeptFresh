"""Vorratsliste: Zutaten, die meist im Haus sind und deshalb vorab abgehakt werden."""

from __future__ import annotations

import json
import re
from pathlib import Path

VORRAT_DATEI = Path(__file__).resolve().parent.parent / "data" / "vorrat.json"


def lade_vorrat(pfad: Path = VORRAT_DATEI) -> list[str]:
    if not pfad.exists():
        return []
    return [str(e).strip().lower() for e in json.loads(pfad.read_text(encoding="utf-8")) if str(e).strip()]


def speichere_vorrat(eintraege: list[str], pfad: Path = VORRAT_DATEI) -> None:
    pfad.parent.mkdir(parents=True, exist_ok=True)
    sauber = sorted({e.strip() for e in eintraege if e.strip()}, key=str.lower)
    pfad.write_text(json.dumps(sauber, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def ist_vorrat(zutat: str, vorrat: list[str]) -> bool:
    """True, wenn ein Wort der Zutat ein Vorratsbegriff ist oder auf ihn endet.

    Beispiele: "Meersalz" -> salz, "Olivenöl" -> öl, "schwarzer Pfeffer" -> pfeffer.
    """
    woerter = re.findall(r"[\wäöüß]+", zutat.lower())
    return any(w == v or w.endswith(v) for w in woerter for v in vorrat)
