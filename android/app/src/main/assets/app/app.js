// Oberfläche der Android-App. REWE-Anfragen gehen über die App-Brücke in das rewe.de-Fenster.
import { listeZerlegen } from "./liste.js";
import { packungen } from "./packungen.js";
import { produktAusTreffer, warenkorbAusAntwort, marktAusKonfiguration, marktAusPlz } from "./rewe.js";
import { STANDARD, sortieren, merkmale } from "./auswahl.js";

const $ = (id) => document.getElementById(id);
const euro = (c) => (c == null ? "–" : (c / 100).toLocaleString("de-DE", { style: "currency", currency: "EUR" }));
const app = window.Android;

// ---------- REWE über die Brücke ----------
const MIN_ABSTAND_MS = 1200; // bewusst langsam: wenige Anfragen
const WARENKORB_HEADER = {
  accept: "application/vnd.com.rewe.digital.basket-v2+json",
  "content-type": "application/json",
  "x-application-id": "rewe-basket",
  "x-origin": "AddToBasketV2",
};
class ReweFehler extends Error {}
class BotPruefung extends ReweFehler {}
class KeineSeite extends ReweFehler {}

const wartend = new Map();
let nr = 0;
let letzte = 0;
window.reweAntwort = (id, json) => {
  const w = wartend.get(id);
  if (!w) return;
  wartend.delete(id);
  clearTimeout(w.timer);
  w.ok(JSON.parse(json));
};

async function anfrage(method, url, headers = {}, body = null) {
  const warten = letzte + MIN_ABSTAND_MS - Date.now();
  if (warten > 0) await new Promise((r) => setTimeout(r, warten));
  letzte = Date.now();
  const id = "a" + ++nr;
  const antwort = await new Promise((ok, fehler) => {
    const timer = setTimeout(() => {
      wartend.delete(id);
      fehler(new ReweFehler("REWE antwortet nicht. Ist der Reiter REWE geladen?"));
    }, 30000);
    wartend.set(id, { ok, timer });
    app.anfrage(id, JSON.stringify({ method, url, headers, body: body === null ? null : JSON.stringify(body) }));
  });
  if (antwort.fehler === "keine-rewe-seite") throw new KeineSeite("Der Reiter REWE zeigt gerade keine rewe.de-Seite. Bitte dort rewe.de öffnen.");
  if (antwort.fehler) throw new ReweFehler("REWE-Anfrage fehlgeschlagen: " + antwort.fehler);
  if ([403, 429, 503].includes(antwort.status) && antwort.ctype.includes("html")) {
    throw new BotPruefung("REWE möchte eine Bestätigung. Bitte im Reiter REWE die Prüfung lösen und es nochmal versuchen.");
  }
  return antwort;
}

function json(a, was) {
  try {
    return JSON.parse(a.text);
  } catch {
    throw new ReweFehler(`${was}: Antwort ist kein JSON (Status ${a.status})`);
  }
}

// Liefermarkt: wie bei rewe.de gewählt, sonst über die PLZ in den Einstellungen
class KeinMarkt extends ReweFehler {}
let marktId = null;

async function markt() {
  if (marktId) return marktId;
  const r = await anfrage("GET", "/api/marketselection/configuration?checkMarketSelection=false", { accept: "application/json" });
  if (r.status === 200) {
    try { marktId = marktAusKonfiguration(JSON.parse(r.text)); } catch {}
  }
  if (!marktId) marktId = localStorage.getItem("markt");
  if (!marktId) throw new KeinMarkt("Noch kein Liefermarkt: im Reiter REWE PLZ eingeben und „Lieferservice“ wählen, oder unter ⚙ Einstellungen deine PLZ eintragen.");
  return marktId;
}

async function marktPerPlz(plz) {
  const r = await anfrage("GET", `/api/marketselection/zipcodes/${encodeURIComponent(plz)}/services`, { accept: "application/json" });
  const id = r.status === 200 ? marktAusPlz(json(r, "PLZ")) : null;
  if (!id) throw new ReweFehler(`Für PLZ ${plz} liefert REWE leider nicht.`);
  // dieselbe Auswahl wie auf rewe.de, damit Warenkorb und Suche zum selben Markt gehören
  await anfrage("POST", "/shop/api/marketselection/userselections", { accept: "*/*", "content-type": "application/json" }, {
    selectedService: "DELIVERY",
    customerZipCode: plz,
    wwIdent: id,
  });
  localStorage.setItem("markt", id);
  localStorage.setItem("plz", plz);
  marktId = id;
  return id;
}

async function eingeloggt() {
  const r = await anfrage("GET", "/shop/api/favorites", { accept: "application/json", "who-am-i": "myproducts-service" });
  return r.status === 200;
}

async function suchen(begriff, anzahl = 15) {
  const q = new URLSearchParams({ term: begriff, objectsPerPage: anzahl, marketId: await markt(), serviceType: "DELIVERY" });
  const r = await anfrage("GET", `/shop/api/products?${q}`, { accept: "application/vnd.rewe.digital.products+json;client=web;version=2" });
  if (r.status !== 200) throw new ReweFehler(`Suche nach „${begriff}“ fehlgeschlagen (Status ${r.status})`);
  return (json(r, "Suche").hits || []).filter((h) => h.listingId).map(produktAusTreffer);
}

async function mengeSetzen(listingId, menge) {
  const r = await anfrage("POST", `/shop/api/baskets/listings/${encodeURIComponent(listingId)}`, WARENKORB_HEADER, {
    quantity: menge,
    includeTimeslot: false,
    context: "product-list-search",
  });
  if (r.status !== 200) throw new ReweFehler(`Warenkorb ändern fehlgeschlagen (Status ${r.status})`);
  return warenkorbAusAntwort(json(r, "Warenkorb"));
}

// ---------- Vorlieben (Bio, Hausmarke, Angebot) ----------
let vorlieben = { ...STANDARD };
try {
  vorlieben = { ...STANDARD, ...JSON.parse(localStorage.getItem("vorlieben") || "{}") };
} catch {}
for (const k of Object.keys(STANDARD)) {
  const cb = $("v-" + k);
  cb.checked = vorlieben[k];
  cb.addEventListener("change", () => {
    vorlieben[k] = cb.checked;
    try { localStorage.setItem("vorlieben", JSON.stringify(vorlieben)); } catch {}
    // Vorauswahl neu treffen, außer wo du selbst ein Produkt gewählt hast
    for (const r of zeilen) if (r.produkte && !r.vonHand) waehlen(r);
    zeilen.forEach(zeile);
  });
}

function waehlen(r) {
  r.produkte = sortieren(r.produkte, vorlieben);
  r.gewaehlt = r.produkte[0] || null;
  r.packungen = packungen(r.zutat.menge, r.zutat.einheit, r.gewaehlt);
}

// ---------- Anzeige ----------
let zeilen = [];

function hinweis(text, fehler = false, mitReweKnopf = false) {
  const el = $("hinweis");
  el.replaceChildren();
  el.hidden = !text;
  if (!text) return;
  el.className = "hinweis" + (fehler ? " fehler" : "");
  el.append(text);
  if (mitReweKnopf) {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = "Zum Reiter REWE";
    b.addEventListener("click", () => app.zeigeRewe());
    el.append(b);
  }
}
const status = (t) => ($("status").textContent = t);

function mengeText(z) {
  if (z.menge == null) return z.notiz || "ohne Menge";
  return [`${z.menge.toLocaleString("de-DE")} ${z.einheit || ""}`.trim(), z.notiz].filter(Boolean).join(" · ");
}

function summe() {
  $("summe").textContent = euro(zeilen.filter((r) => r.kaufen && r.gewaehlt).reduce((s, r) => s + (r.gewaehlt.preisCent || 0) * r.packungen, 0));
}

function zeile(r) {
  const li = r.el;
  li.replaceChildren();
  li.classList.toggle("aus", !r.kaufen);
  const n = document.createElement("div");
  n.className = "n";
  n.textContent = r.zutat.name;
  const m = document.createElement("div");
  m.className = "m";
  m.textContent = mengeText(r.zutat);
  const cb = document.createElement("input");
  cb.type = "checkbox";
  cb.checked = r.kaufen;
  cb.setAttribute("aria-label", "Kaufen: " + r.zutat.name);
  cb.addEventListener("change", () => {
    r.kaufen = cb.checked;
    zeile(r);
    if (r.kaufen && r.produkte === null) produkteSuchen([r]);
  });
  li.append(n, cb, m);
  if (!r.kaufen) return summe();

  if (r.produkte === null) {
    const p = document.createElement("div");
    p.className = "m reihe";
    p.textContent = "sucht …";
    li.append(p);
  } else if (!r.produkte.length) {
    const p = document.createElement("div");
    p.className = "m reihe";
    p.textContent = "Nichts gefunden";
    li.append(p);
  } else {
    const sel = document.createElement("select");
    r.produkte.forEach((p, i) => {
      const o = document.createElement("option");
      o.value = i;
      const m = merkmale(p);
      o.textContent = `${p.titel} – ${euro(p.preisCent)}${p.grundpreis ? ` (${p.grundpreis})` : ""}${m.length ? " · " + m.join(" · ") : ""}`;
      o.selected = p === r.gewaehlt;
      sel.append(o);
    });
    sel.addEventListener("change", () => {
      r.vonHand = true;
      r.gewaehlt = r.produkte[sel.value];
      r.packungen = packungen(r.zutat.menge, r.zutat.einheit, r.gewaehlt);
      zeile(r);
    });
    const reihe = document.createElement("label");
    reihe.className = "reihe";
    const anz = document.createElement("input");
    anz.type = "number";
    anz.min = 1;
    anz.max = 99;
    anz.value = r.packungen;
    anz.addEventListener("change", () => {
      r.packungen = Math.max(1, Math.min(99, parseInt(anz.value, 10) || 1));
      zeile(r);
    });
    const preis = document.createElement("strong");
    preis.textContent = euro((r.gewaehlt.preisCent || 0) * r.packungen);
    reihe.append("Packungen", anz, preis);
    const marken = document.createElement("div");
    marken.className = "marken";
    const g = r.gewaehlt;
    if (g.glutenfrei) marken.append(Object.assign(document.createElement("span"), { className: "marke frei", textContent: "Glutenfrei" }));
    if (g.laktosefrei) marken.append(Object.assign(document.createElement("span"), { className: "marke frei", textContent: "Laktosefrei" }));
    if (vorlieben.glutenfrei && !g.glutenfrei) marken.append(Object.assign(document.createElement("span"), { className: "marke warnung", textContent: "Nicht als glutenfrei gekennzeichnet – Zutaten prüfen" }));
    if (vorlieben.laktosefrei && !g.laktosefrei) marken.append(Object.assign(document.createElement("span"), { className: "marke warnung", textContent: "Nicht als laktosefrei gekennzeichnet – Zutaten prüfen" }));
    if (g.bio) marken.append(Object.assign(document.createElement("span"), { className: "marke bio", textContent: "Bio" }));
    if (g.vegan) marken.append(Object.assign(document.createElement("span"), { className: "marke bio", textContent: "Vegan" }));
    if (g.halal) marken.append(Object.assign(document.createElement("span"), { className: "marke", textContent: "Halal" }));
    if (g.koscher) marken.append(Object.assign(document.createElement("span"), { className: "marke", textContent: "Koscher" }));
    if (g.hausmarke) marken.append(Object.assign(document.createElement("span"), { className: "marke", textContent: "Hausmarke" }));
    if (g.angebot) marken.append(Object.assign(document.createElement("span"), { className: "marke angebot", textContent: "Angebot " + g.angebot.text }));
    li.append(sel, reihe);
    if (marken.childElementCount) li.append(marken);
  }
  summe();
}

// Ist Glutenfrei/Laktosefrei an und kein Treffer gekennzeichnet: einmal gezielt nachsuchen (z. B. „Mehl glutenfrei“).
// Gefundene gekennzeichnete Produkte kommen dazu, sonst bleibt alles wie es war.
async function freiNachsuchen(r) {
  for (const k of ["glutenfrei", "laktosefrei"]) {
    if (!vorlieben[k] || r.produkte.some((p) => p[k])) continue;
    try {
      const extra = (await suchen(`${r.zutat.name} ${k}`, 10)).filter((p) => p[k] && !r.produkte.some((q) => q.listingId === p.listingId));
      r.produkte = [...extra, ...r.produkte];
    } catch {}
  }
}

async function produkteSuchen(liste) {
  let i = 0;
  for (const r of liste) {
    status(`Suche bei REWE ${++i}/${liste.length}: ${r.zutat.name} …`);
    try {
      r.produkte = await suchen(r.zutat.name);
      await freiNachsuchen(r);
      waehlen(r);
    } catch (e) {
      r.produkte = null;
      hinweis(e.message, true, e instanceof BotPruefung || e instanceof KeineSeite);
      zeile(r);
      break;
    }
    zeile(r);
  }
  status("");
}

async function uebernehmen(text) {
  hinweis("");
  $("warenkorb").hidden = true;
  let daten;
  try {
    daten = listeZerlegen(text);
  } catch (e) {
    return hinweis(e.message, true);
  }
  $("titel").textContent = daten.titel || "Einkaufsliste";
  const ul = $("zeilen");
  ul.replaceChildren();
  zeilen = daten.zutaten.map((zutat) => {
    const el = document.createElement("li");
    ul.append(el);
    const r = { zutat, kaufen: true, produkte: null, gewaehlt: null, packungen: 0, vonHand: false, el };
    zeile(r);
    return r;
  });
  $("ergebnis").hidden = false;
  try {
    if (!(await eingeloggt())) {
      hinweis("Du bist bei rewe.de nicht eingeloggt. Bitte im Reiter REWE einloggen, sonst landet der Warenkorb nicht in deinem Konto.", true, true);
    }
  } catch (e) {
    return hinweis(e.message, true, true);
  }
  await produkteSuchen(zeilen);
}

$("einfuegen").addEventListener("click", () => {
  const text = app.zwischenablage();
  if (!text.trim()) return hinweis("Die Zwischenablage ist leer. Im Artefakt zuerst „Für Warenkorb kopieren“ tippen.", true);
  $("text").value = text;
  uebernehmen(text);
});
$("uebernehmen").addEventListener("click", () => uebernehmen($("text").value));

$("in-warenkorb").addEventListener("click", async () => {
  const auswahl = zeilen.filter((r) => r.kaufen && r.gewaehlt && r.packungen > 0);
  if (!auswahl.length) return hinweis("Keine Produkte ausgewählt.", true);
  const knopf = $("in-warenkorb");
  knopf.disabled = true;
  hinweis("");
  let korb = null;
  try {
    let i = 0;
    for (const r of auswahl) {
      status(`In den Warenkorb ${++i}/${auswahl.length}: ${r.gewaehlt.titel}`);
      korb = await mengeSetzen(r.gewaehlt.listingId, r.packungen);
    }
    status("Fertig.");
  } catch (e) {
    hinweis(e.message, true, e instanceof BotPruefung || e instanceof KeineSeite);
    status("");
  } finally {
    knopf.disabled = false;
  }
  if (!korb) return;
  const li = (t) => Object.assign(document.createElement("li"), { textContent: t });
  $("korb-liste").replaceChildren(...korb.artikel.map((a) => li(`${a.menge} × ${a.titel} – ${euro(a.summeCent)}`)));
  $("korb-summe").textContent = `Warenwert: ${euro(korb.summeCent)}`;
  $("korb-hinweise").replaceChildren(...korb.hinweise.map(li));
  $("warenkorb").hidden = false;
  $("warenkorb").scrollIntoView();
});

// ---------- Liefermarkt und Version ----------
$("plz").value = localStorage.getItem("plz") || "";
$("plz-speichern").addEventListener("click", async () => {
  const plz = $("plz").value.trim();
  if (!/^\d{5}$/.test(plz)) return ($("markt-status").textContent = "Bitte eine fünfstellige PLZ eingeben.");
  $("markt-status").textContent = "Suche Liefermarkt …";
  try {
    await marktPerPlz(plz);
    $("markt-status").textContent = "Liefermarkt gespeichert.";
    hinweis("");
  } catch (e) {
    $("markt-status").textContent = e.message;
  }
});
$("version").textContent = "Version " + app.version();
$("update").addEventListener("click", () => app.updateSuchen());
$("rezept-neu").addEventListener("click", () => app.rezeptNeuLaden());
$("rewe-neu").addEventListener("click", () => app.reweNeuLaden());
$("protokoll-kopieren").addEventListener("click", () => app.kopieren(app.protokoll()));
$("protokoll-teilen").addEventListener("click", () => app.protokollTeilen());
$("protokoll-leeren").addEventListener("click", () => { app.protokollLeeren(); protokollZeigen(); });
$("claude-abmelden").addEventListener("click", () => {
  if (confirm("Claude-Anmeldung in der App löschen und neu anmelden?")) app.claudeAbmelden();
});
function protokollZeigen() {
  const pre = $("protokoll");
  pre.textContent = app.protokoll() || "Noch keine Einträge.";
  pre.scrollTop = pre.scrollHeight;
}
$("anleitung").addEventListener("click", () => app.oeffne("https://monaco85.github.io/RezeptFresh/"));

// Seiten: Liste und Einstellungen (Reiter ⚙)
window.zeigeSeite = (seite) => {
  $("seite-liste").hidden = seite !== "liste";
  $("seite-einstellungen").hidden = seite !== "einstellungen";
  if (seite === "einstellungen") protokollZeigen();
  window.scrollTo(0, 0);
};

// Text, der per „Teilen“ an die App geschickt wurde
window.geteilt = (text) => {
  $("text").value = text;
  uebernehmen(text);
};
const start = app.geteilterText();
if (start) window.geteilt(start);
