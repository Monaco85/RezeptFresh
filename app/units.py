"""Einheiten vereinheitlichen und Mengen auf eine Portionenzahl umrechnen."""

from __future__ import annotations

# Einheit (klein geschrieben) -> (Basiseinheit, Faktor)
_UMRECHNUNG: dict[str, tuple[str, float]] = {
    "g": ("g", 1),
    "gramm": ("g", 1),
    "kg": ("g", 1000),
    "kilogramm": ("g", 1000),
    "mg": ("g", 0.001),
    "ml": ("ml", 1),
    "milliliter": ("ml", 1),
    "cl": ("ml", 10),
    "dl": ("ml", 100),
    "l": ("ml", 1000),
    "liter": ("ml", 1000),
    "el": ("EL", 1),
    "esslöffel": ("EL", 1),
    "tl": ("TL", 1),
    "teelöffel": ("TL", 1),
    "stk": ("Stück", 1),
    "stück": ("Stück", 1),
    "st.": ("Stück", 1),
}


def normalisiere(menge: float | None, einheit: str | None) -> tuple[float | None, str | None]:
    """kg -> g, l -> ml usw. Unbekannte Einheiten (Bund, Dose, Prise ...) bleiben unverändert."""
    if einheit is None:
        return menge, None
    key = einheit.strip().lower()
    if key in _UMRECHNUNG:
        basis, faktor = _UMRECHNUNG[key]
        return (None if menge is None else menge * faktor), basis
    return menge, einheit.strip()


def skaliere(menge: float | None, faktor: float) -> float | None:
    """Menge mit dem Portionsfaktor multiplizieren und sinnvoll runden."""
    if menge is None:
        return None
    wert = menge * faktor
    if wert >= 10:
        return round(wert)
    return round(wert, 2)
