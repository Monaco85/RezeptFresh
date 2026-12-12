// Eingefügte Zutatenliste zerlegen: JSON aus dem Artefakt oder einfache Zeilen
// (z. B. aus der Claude-App oder Google Lens). Ohne Browser-APIs, testbar mit Node.

const EINHEITEN = {
  kg: ["g", 1000], g: ["g", 1], gramm: ["g", 1],
  l: ["ml", 1000], liter: ["ml", 1000], cl: ["ml", 10], dl: ["ml", 100], ml: ["ml", 1],
  el: ["EL", 1], tl: ["TL", 1], stk: ["Stück", 1], "stück": ["Stück", 1],
  bund: ["Bund", 1], dose: ["Dose", 1], dosen: ["Dose", 1], packung: ["Packung", 1], pck: ["Packung", 1],
  prise: ["Prise", 1], zehe: ["Zehe", 1], zehen: ["Zehe", 1], knolle: ["Knolle", 1], becher: ["Becher", 1],
  glas: ["Glas", 1], scheibe: ["Scheibe", 1], scheiben: ["Scheibe", 1], tasse: ["Tasse", 1],
};

const BRUECHE = { "½": 0.5, "¼": 0.25, "¾": 0.75, "⅓": 1 / 3, "⅔": 2 / 3 };

export function normalisiere(menge, einheit) {
  if (!einheit) return [menge ?? null, null];
  const e = EINHEITEN[einheit.trim().toLowerCase().replace(/\.$/, "")];
  if (!e) return [menge ?? null, einheit];
  return [menge == null ? null : Math.round(menge * e[1] * 100) / 100, e[0]];
}

function zahl(text) {
  if (text in BRUECHE) return BRUECHE[text];
  const bruch = text.match(/^(\d+)\/(\d+)$/);
  if (bruch) return Number(bruch[1]) / Number(bruch[2]);
  const n = Number(text.replace(",", "."));
  return Number.isFinite(n) ? n : null;
}

export function zeileZerlegen(roh) {
  let z = roh.replace(/^[\s\-–•*⇨➔→>·]+/, "").replace(/^\d+[.)]\s+(?=\D)/, "").trim();
  if (!z) return [];
  let notiz = null;
  const klammer = z.match(/\(([^)]*)\)\s*$/);
  if (klammer) {
    notiz = klammer[1].trim() || null;
    z = z.slice(0, klammer.index).trim();
  }
  const komma = z.search(/,(?!\d)/); // Dezimalkomma wie „1,5 kg“ nicht trennen
  if (komma > 0) {
    notiz = [z.slice(komma + 1).trim(), notiz].filter(Boolean).join(", ") || null;
    z = z.slice(0, komma).trim();
  }
  let menge = null;
  const m = z.match(/^(\d+(?:[.,]\d+)?(?:\/\d+)?|[½¼¾⅓⅔])\s*(.*)$/);
  if (m) {
    menge = zahl(m[1]);
    z = m[2];
  }
  let einheit = null;
  const e = z.match(/^([A-Za-zÄÖÜäöüß]+)\.?\s+(.+)$/);
  if (e && EINHEITEN[e[1].toLowerCase()]) {
    einheit = e[1];
    z = e[2].trim();
  } else {
    const fest = z.match(/^(\d*)(g|kg|ml|l)\s+(.+)$/i); // „300g Mehl“
    if (fest && menge !== null) {
      einheit = fest[2];
      z = fest[3];
    }
  }
  // „Salz & Pfeffer“, „Salz und Pfeffer“ ohne Menge: zwei Zutaten
  if (menge === null && /\s(&|und)\s/.test(z) && z.split(/\s(?:&|und)\s/).every((t) => !/\s/.test(t.trim()))) {
    return z.split(/\s(?:&|und)\s/).map((name) => ({ name: name.trim(), menge: null, einheit: null, notiz, originaltext: roh.trim() }));
  }
  const [mn, en] = normalisiere(menge, einheit);
  return [{ name: z, menge: mn, einheit: en, notiz, originaltext: roh.trim() }];
}

const UEBERSCHRIFT = /^(zutaten|für\s|fuer\s|zubereitung|nährwerte|naehrwerte|tipp)/i;

export function listeZerlegen(text) {
  const t = (text || "").trim();
  if (t.startsWith("{")) {
    let d;
    try {
      d = JSON.parse(t);
    } catch {
      throw new Error("Der eingefügte Text sieht wie JSON aus, ist aber unvollständig.");
    }
    if (!Array.isArray(d.zutaten)) throw new Error("Keine Zutatenliste im eingefügten Text.");
    return {
      titel: d.titel || null,
      portionen_ziel: d.portionen || null,
      zutaten: d.zutaten.map((z) => {
        const [menge, einheit] = normalisiere(z.menge, z.einheit);
        return { name: String(z.name), menge, einheit, notiz: z.notiz || null, originaltext: z.originaltext || String(z.name), vorrat: false };
      }),
    };
  }
  const zutaten = t
    .split(/\r?\n/)
    .map((z) => z.trim())
    .filter((z) => z && !UEBERSCHRIFT.test(z) && !/:$/.test(z))
    .flatMap(zeileZerlegen)
    .map((z) => ({ ...z, vorrat: false }));
  if (!zutaten.length) throw new Error("Keine Zutaten im eingefügten Text gefunden.");
  return { titel: null, portionen_ziel: null, zutaten };
}
