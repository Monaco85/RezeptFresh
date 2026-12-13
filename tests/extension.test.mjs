// Tests für die reine Logik der Erweiterung. Start: node --test tests/
import assert from "node:assert/strict";
import test from "node:test";

import { packungen } from "../extension/packungen.js";
import { produktAusTreffer, warenkorbAusAntwort, marktAusKonfiguration, marktAusPlz } from "../extension/rewe.js";

const hack400 = { packungMenge: 400, packungEinheit: "G", maxMenge: 99 };

test("Packungen nach Gewicht", () => {
  assert.equal(packungen(500, "g", hack400), 2);
  assert.equal(packungen(400, "g", hack400), 1);
  assert.equal(packungen(420, "g", hack400), 1); // 5 % zu wenig ist ok
  assert.equal(packungen(1000, "g", hack400), 3);
  assert.equal(packungen(100, "g", hack400), 1);
});

test("Liter und Kilo werden umgerechnet", () => {
  assert.equal(packungen(1500, "ml", { packungMenge: 1, packungEinheit: "L" }), 2);
  assert.equal(packungen(750, "g", { packungMenge: 1, packungEinheit: "KG" }), 1);
});

test("Unvergleichbare Einheiten oder keine Menge: 1 Packung", () => {
  assert.equal(packungen(2, "EL", hack400), 1);
  assert.equal(packungen(null, null, hack400), 1);
  assert.equal(packungen(3, "Stück", { packungMenge: 1, packungEinheit: "STK" }), 3);
  assert.equal(packungen(500, "g", null), 0);
});

test("Höchstmenge wird beachtet", () => {
  assert.equal(packungen(5000, "g", { ...hack400, maxMenge: 5 }), 5);
});

test("Suchtreffer und Warenkorb aus REWE-Antworten", () => {
  const p = produktAusTreffer({
    listingId: "13-4047334091744-rewe-online-services|48465001-123456",
    title: "REWE Bio Rinderhackfleisch 400g",
    pricing: { currentRetailPrice: 899, grammage: "400g (1 kg = 22,48 €)" },
    baseQuantity: 400,
    quantityType: "G",
    tags: ["organic"],
  });
  assert.equal(p.preisCent, 899);
  assert.equal(packungen(500, "g", p), 2);

  const k = warenkorbAusAntwort({
    id: "k1",
    lineItems: [{ quantity: 2, totalPrice: 1798, product: { title: "Hack", listing: { listingId: p.listingId } } }],
    summary: { articlePrice: 1798 },
    violations: [{ message: "Mindestbestellwert 60 € nicht erreicht!" }],
    staggerings: { nextStaggering: { displayText: "Kauf noch für 102,02 € ein …" } },
  });
  assert.equal(k.artikel[0].listingId, p.listingId);
  assert.equal(k.summeCent, 1798);
  assert.equal(k.hinweise.length, 2);
});

import { listeZerlegen, zeileZerlegen } from "../extension/liste.js";

test("Zeilen wie aus Google Lens oder der Claude-App", () => {
  const d = listeZerlegen(`Zutaten für 2 Personen:
⇨ 5 kleine Kartoffeln
⇨ 300 g Hokkaido-Kürbis
- 2 EL Olivenöl
1 Knolle Rote Bete
⇨ Salz & Pfeffer
⇨ 0.5 TL Rosmarin (alternativ Thymian)
1,5 kg Mehl
½ l Milch`);
  const n = d.zutaten.map((z) => [z.name, z.menge, z.einheit]);
  assert.deepEqual(n, [
    ["kleine Kartoffeln", 5, null],
    ["Hokkaido-Kürbis", 300, "g"],
    ["Olivenöl", 2, "EL"],
    ["Rote Bete", 1, "Knolle"],
    ["Salz", null, null],
    ["Pfeffer", null, null],
    ["Rosmarin", 0.5, "TL"],
    ["Mehl", 1500, "g"],
    ["Milch", 500, "ml"],
  ]);
  assert.equal(d.zutaten[6].notiz, "alternativ Thymian");
});

test("JSON aus dem Artefakt", () => {
  const d = listeZerlegen(JSON.stringify({ rezeptWarenkorb: 1, titel: "Ofengemüse", zutaten: [{ name: "Hüttenkäse", menge: 150, einheit: "g", notiz: null }] }));
  assert.equal(d.titel, "Ofengemüse");
  assert.equal(d.zutaten[0].menge, 150);
  assert.equal(d.zutaten[0].vorrat, false);
});

test("Fehler bei leerem oder kaputtem Text", () => {
  assert.throws(() => listeZerlegen(""), /Keine Zutaten/);
  assert.throws(() => listeZerlegen('{"zutaten": ['), /unvollständig/);
  assert.equal(zeileZerlegen("300g Mehl")[0].einheit, "g");
});

// ---------- Vorlieben: Bio, Hausmarke, Angebot ----------
import { sortieren, merkmale } from "../extension/auswahl.js";

test("Treffer erkennt Bio, Hausmarke und Mengenrabatt", () => {
  const p = produktAusTreffer({
    listingId: "x", title: "REWE Bio Rinderhackfleisch 400g", tags: ["organic", "bulk-discounted"],
    pricing: { currentRetailPrice: 899, discount: { minimumQuantity: 3, price: 809, rate: 10 } },
  });
  assert.equal(p.bio, true);
  assert.equal(p.vegan, false);
  assert.equal(p.hausmarke, true);
  assert.equal(p.angebot.art, "menge");
  assert.deepEqual(merkmale(p), ["Bio", "Hausmarke", "Angebot ab 3 St. −10 %"]);
  const q = produktAusTreffer({ listingId: "y", title: "Rewenta Tee", tags: [], pricing: { currentRetailPrice: 199, regularRetailPrice: 249 } });
  assert.equal(q.hausmarke, false);
  assert.equal(produktAusTreffer({ listingId: "h", title: "Gazi Hähnchenwurst halal 200g", tags: [], pricing: {} }).halal, true);
  assert.equal(produktAusTreffer({ listingId: "k", title: "Rakusen's Matzen koscher", tags: [], pricing: {} }).koscher, true);
  assert.equal(q.angebot.art, "preis");
});

test("Vorlieben sortieren stabil, ohne Vorlieben bleibt REWE-Reihenfolge", () => {
  const a = { titel: "a" }, b = { titel: "b", bio: true }, c = { titel: "c", hausmarke: true, bio: true }, d = { titel: "d", angebot: { text: "x" } };
  const liste = [a, b, c, d];
  assert.deepEqual(sortieren(liste).map((p) => p.titel), ["a", "b", "c", "d"]);
  assert.deepEqual(sortieren(liste, { bio: true }).map((p) => p.titel), ["b", "c", "a", "d"]);
  assert.deepEqual(sortieren(liste, { bio: true, hausmarke: true }).map((p) => p.titel), ["c", "b", "a", "d"]);
  const v = { titel: "v", vegan: true };
  assert.deepEqual(sortieren([a, v], { vegan: true }).map((p) => p.titel), ["v", "a"]);
  assert.deepEqual(sortieren(liste, { angebot: true }).map((p) => p.titel), ["d", "a", "b", "c"]);
});

test("Glutenfrei und laktosefrei: Tags erkennen und stark bevorzugen", () => {
  const m = produktAusTreffer({ listingId: "m", title: "Weihenstephan H-Milch laktosefrei 1,5%", tags: ["lactosefree"], pricing: {} });
  assert.equal(m.laktosefrei, true);
  assert.equal(produktAusTreffer({ listingId: "g", title: "Schär Mix B Brotmehl", tags: ["glutenfree"], pricing: {} }).glutenfrei, true);
  assert.equal(produktAusTreffer({ listingId: "n", title: "Bio Weizenmehl", tags: ["organic"], pricing: {} }).glutenfrei, false);
  const bio = { titel: "bio", bio: true, angebot: { text: "x" } }, frei = { titel: "frei", glutenfrei: true };
  assert.deepEqual(sortieren([bio, frei], { bio: true, angebot: true, glutenfrei: true }).map((p) => p.titel), ["frei", "bio"]);
  assert.deepEqual(merkmale({ laktosefrei: true, bio: true }), ["Laktosefrei", "Bio"]);
});

test("Liefermarkt aus Marktauswahl und PLZ", () => {
  assert.equal(marktAusKonfiguration({ selectedService: "DELIVERY", selectedMarket: { wwIdent: "123456" } }), "123456");
  assert.equal(marktAusKonfiguration({ selectedService: "PICKUP", selectedMarket: { wwIdent: "1" } }), null);
  assert.equal(marktAusKonfiguration({ selectedMarket: null }), null);
  assert.equal(marktAusPlz({ hasDelivery: true, deliveryMarketWwIdent: "654321" }), "654321");
  assert.equal(marktAusPlz({ hasDelivery: false, deliveryMarketWwIdent: "654321" }), null);
});
