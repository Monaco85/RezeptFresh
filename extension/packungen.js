// Wie viele Packungen braucht eine Zutat? Reine Rechnung, ohne Browser-APIs (testbar mit Node).

const EINHEIT_PRODUKT = {
  G: ["g", 1],
  KG: ["g", 1000],
  ML: ["ml", 1],
  CL: ["ml", 10],
  L: ["ml", 1000],
  STK: ["Stück", 1],
};

const TOLERANZ = 0.1; // bis zu 10 % weniger als benötigt ist ok, statt eine weitere Packung zu kaufen

export function packungen(menge, einheit, produkt) {
  if (!produkt) return 0;
  const max = produkt.maxMenge || 99;
  const umrechnung = EINHEIT_PRODUKT[(produkt.packungEinheit || "").toUpperCase()];
  if (menge == null || !umrechnung || !produkt.packungMenge) return 1;
  const [basis, faktor] = umrechnung;
  if (basis !== einheit) return 1; // z. B. „2 EL“ Senf: eine Packung reicht
  const packung = produkt.packungMenge * faktor;
  const n = Math.max(1, Math.ceil(menge / packung - TOLERANZ));
  return Math.min(n, max);
}
