"""Liest ein Rezeptfoto mit Claude und zeigt die Zutaten. Aufruf: python scripts/rezept_testen.py tests/fotos-lokal/mein-rezept.jpg"""

import asyncio
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from app.recipe import lies_rezept  # noqa: E402

rezept = asyncio.run(lies_rezept([Path(p).read_bytes() for p in sys.argv[1:]]))
print(f"{rezept.titel} ({rezept.portionen} Portionen)")
for z in rezept.zutaten:
    print(f"- {z.menge or ''} {z.einheit or ''} {z.name}" + (f"  [{z.notiz}]" if z.notiz else ""))
