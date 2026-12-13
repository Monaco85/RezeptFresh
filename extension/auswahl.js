// Welches Suchergebnis wird vorausgewählt? REWE-Reihenfolge, angepasst an die Vorlieben.
export const STANDARD = { glutenfrei: false, laktosefrei: false, bio: false, vegan: false, halal: false, koscher: false, hausmarke: false, angebot: false };

// Glutenfrei und laktosefrei zählen viel mehr als Bio & Co.: das ist oft ein Muss, keine Vorliebe.
export function punkte(p, v) {
  return (v.glutenfrei && p.glutenfrei ? 10 : 0) + (v.laktosefrei && p.laktosefrei ? 10 : 0) + (v.bio && p.bio ? 1 : 0) + (v.vegan && p.vegan ? 1 : 0) + (v.halal && p.halal ? 1 : 0) + (v.koscher && p.koscher ? 1 : 0) + (v.hausmarke && p.hausmarke ? 1 : 0) + (v.angebot && p.angebot ? 1 : 0);
}

// Sortiert stabil: mehr Punkte zuerst, sonst wie REWE sortiert hat.
export function sortieren(produkte, v = STANDARD) {
  return produkte
    .map((p, i) => ({ p, i, n: punkte(p, v) }))
    .sort((a, b) => b.n - a.n || a.i - b.i)
    .map((x) => x.p);
}

export function merkmale(p) {
  return [p.glutenfrei && "Glutenfrei", p.laktosefrei && "Laktosefrei", p.bio && "Bio", p.vegan && "Vegan", p.halal && "Halal", p.koscher && "Koscher", p.hausmarke && "Hausmarke", p.angebot && `Angebot ${p.angebot.text}`].filter(Boolean);
}
