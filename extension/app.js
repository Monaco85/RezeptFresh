import { listeZerlegen } from "./liste.js";
import { packungen } from "./packungen.js";
import * as rewe from "./rewe.js";

const $ = (id) => document.getElementById(id);
const euro = (cent) => (cent == null ? "–" : (cent / 100).toLocaleString("de-DE", { style: "currency", currency: "EUR" }));

let zeilen = []; // { zutat, kaufen, produkte, gewaehlt, packungen, el }

// ---------- Einstellungen ----------

async function einstellungen() {
  const s = await chrome.storage.local.get({ apiUrl: "http://127.0.0.1:8000", apiToken: "" });
  return { apiUrl: s.apiUrl.replace(/\/+$/, ""), apiToken: s.apiToken };
}

async function einstellungenLaden() {
  const s = await einstellungen();
  serverOrigin = new URL(s.apiUrl).origin + "/*";
  await rechtePruefen();
  $("api-url").value = s.apiUrl;
  $("api-token").value = s.apiToken;
}

// Firefox gibt Seitenzugriffe nicht automatisch frei; der Browser fragt einmal nach.
const REWE_ORIGIN = "https://www.rewe.de/*";
let serverOrigin = "http://127.0.0.1:8000/*";

async function rechtePruefen() {
  // Für „Liste einfügen“ reicht rewe.de; den Server fragt „Speichern“ in den Einstellungen an.
  const ok = await chrome.permissions.contains({ origins: [REWE_ORIGIN] });
  $("erlauben").hidden = ok;
  return ok;
}

$("erlauben").addEventListener("click", async () => {
  // request() muss direkt im Klick passieren, also ohne vorheriges await
  const ok = await chrome.permissions.request({ origins: [REWE_ORIGIN] });
  if (!ok) zeigeHinweis("Ohne Erlaubnis kann die Erweiterung REWE nicht erreichen.", true);
  await rechtePruefen();
});

$("speichern").addEventListener("click", async () => {
  const apiUrl = $("api-url").value.trim() || "http://127.0.0.1:8000";
  let origin;
  try {
    origin = new URL(apiUrl).origin;
  } catch {
    return zeigeHinweis("Server-Adresse ist keine gültige URL.", true);
  }
  const ok = await chrome.permissions.request({ origins: [REWE_ORIGIN, origin + "/*"] });
  if (!ok) return zeigeHinweis("Ohne Erlaubnis kann die Erweiterung den Server nicht erreichen.", true);
  serverOrigin = origin + "/*";
  await chrome.storage.local.set({ apiUrl, apiToken: $("api-token").value });
  await rechtePruefen();
  zeigeHinweis("Gespeichert.");
});

// ---------- Anzeige ----------

function zeigeHinweis(text, fehler = false) {
  const el = $("hinweis");
  el.textContent = text;
  el.classList.toggle("fehler", fehler);
  el.hidden = !text;
}

function status(text) {
  $("status").textContent = text;
}

function mengeText(z) {
  if (z.menge == null) return z.originaltext;
  return `${z.menge.toLocaleString("de-DE")} ${z.einheit || ""}`.trim();
}

function summeAktualisieren() {
  const summe = zeilen
    .filter((r) => r.kaufen && r.gewaehlt)
    .reduce((s, r) => s + (r.gewaehlt.preisCent || 0) * r.packungen, 0);
  $("summe").textContent = euro(summe);
}

function zeileAktualisieren(r) {
  const [tdKaufen, , , tdProdukt, tdPackungen, tdPreis] = r.el.children;
  r.el.classList.toggle("aus", !r.kaufen);
  tdKaufen.firstChild.checked = r.kaufen;

  tdProdukt.replaceChildren();
  if (r.produkte === null) {
    tdProdukt.textContent = r.kaufen ? "…" : "";
  } else if (r.produkte.length === 0) {
    tdProdukt.textContent = "nichts gefunden";
  } else {
    const sel = document.createElement("select");
    r.produkte.forEach((p, i) => {
      const o = document.createElement("option");
      o.value = i;
      o.textContent = `${p.titel} – ${euro(p.preisCent)}${p.grundpreis ? ` (${p.grundpreis})` : ""}${p.tags.includes("organic") ? " · Bio" : ""}`;
      o.selected = p === r.gewaehlt;
      sel.append(o);
    });
    sel.addEventListener("change", () => {
      r.gewaehlt = r.produkte[sel.value];
      r.packungen = packungen(r.zutat.menge, r.zutat.einheit, r.gewaehlt);
      zeileAktualisieren(r);
    });
    tdProdukt.append(sel);
  }

  const inp = tdPackungen.firstChild;
  inp.value = r.packungen;
  inp.disabled = !r.gewaehlt;
  tdPreis.textContent = r.gewaehlt ? euro((r.gewaehlt.preisCent || 0) * r.packungen) : "";
  summeAktualisieren();
}

function tabelleAufbauen(rezept) {
  $("titel").textContent = rezept.titel
    ? `${rezept.titel}${rezept.portionen_ziel ? ` · ${rezept.portionen_ziel} Portionen` : ""}`
    : "Rezept";
  const tbody = $("zeilen");
  tbody.replaceChildren();
  zeilen = rezept.zutaten.map((zutat) => {
    const tr = document.createElement("tr");
    const tds = Array.from({ length: 6 }, () => document.createElement("td"));
    const cb = document.createElement("input");
    cb.type = "checkbox";
    tds[0].append(cb);
    tds[1].textContent = zutat.name;
    if (zutat.notiz) tds[1].title = zutat.notiz;
    tds[2].textContent = mengeText(zutat);
    const anz = document.createElement("input");
    anz.type = "number";
    anz.min = 1;
    anz.max = 99;
    tds[4].append(anz);
    tr.append(...tds);
    tbody.append(tr);

    const r = { zutat, kaufen: !zutat.vorrat, produkte: null, gewaehlt: null, packungen: 0, el: tr };
    cb.addEventListener("change", () => {
      r.kaufen = cb.checked;
      zeileAktualisieren(r);
      if (r.kaufen && r.produkte === null) produkteSuchen([r]);
    });
    anz.addEventListener("change", () => {
      r.packungen = Math.max(1, Math.min(99, parseInt(anz.value, 10) || 1));
      zeileAktualisieren(r);
    });
    zeileAktualisieren(r);
    return r;
  });
  $("ergebnis").hidden = false;
}

// ---------- Ablauf ----------

async function produkteSuchen(liste) {
  let i = 0;
  for (const r of liste) {
    i++;
    status(`Suche bei REWE ${i}/${liste.length}: ${r.zutat.name} …`);
    try {
      r.produkte = await rewe.suchen(r.zutat.name);
      r.gewaehlt = r.produkte[0] || null; // Phase 3: bessere Auswahl
      r.packungen = packungen(r.zutat.menge, r.zutat.einheit, r.gewaehlt);
    } catch (e) {
      r.produkte = [];
      zeigeHinweis(e.message, true);
      if (e instanceof rewe.BotPruefung) break;
    }
    zeileAktualisieren(r);
  }
  status("");
}

async function listeVerarbeiten(daten) {
  tabelleAufbauen(daten);
  if (!(await rewe.eingeloggt())) {
    zeigeHinweis("Du bist bei rewe.de nicht eingeloggt. Bitte im rewe.de-Tab einloggen, sonst landet der Warenkorb nicht in deinem Konto.", true);
  }
  await produkteSuchen(zeilen.filter((r) => r.kaufen));
}

async function textUebernehmen(text) {
  zeigeHinweis("");
  $("warenkorb").hidden = true;
  let daten;
  try {
    daten = listeZerlegen(text);
  } catch (e) {
    return zeigeHinweis(e.message, true);
  }
  if (!(await rechtePruefen())) return zeigeHinweis("Bitte zuerst den Zugriff auf rewe.de erlauben (Knopf oben).", true);
  try {
    await listeVerarbeiten(daten);
  } catch (e) {
    zeigeHinweis(e.message, true);
    status("");
  }
}

$("einfuegen").addEventListener("click", async () => {
  let text = "";
  try {
    text = await navigator.clipboard.readText();
  } catch {
    // Manche Browser erlauben das Lesen nicht: dann von Hand ins Feld einfügen.
  }
  if (!text.trim()) {
    $("einfuegen-text").focus();
    return zeigeHinweis("Zwischenablage ist leer oder nicht lesbar. Bitte lange ins Feld tippen → Einfügen → „Text übernehmen“.", true);
  }
  $("einfuegen-text").value = text;
  await textUebernehmen(text);
});

$("uebernehmen").addEventListener("click", () => textUebernehmen($("einfuegen-text").value));

$("rezept-form").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  zeigeHinweis("");
  $("warenkorb").hidden = true;
  const { apiUrl, apiToken } = await einstellungen();
  const fd = new FormData();
  for (const f of $("fotos").files) fd.append("fotos", f);
  if ($("portionen").value) fd.append("portionen", $("portionen").value);

  const knopf = ev.submitter;
  knopf.disabled = true;
  status("Claude liest das Rezept …");
  try {
    const res = await fetch(`${apiUrl}/recipe`, {
      method: "POST",
      body: fd,
      headers: apiToken ? { "X-Api-Token": apiToken } : {},
    });
    const daten = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(daten.detail || `Server antwortet mit ${res.status}`);
    await listeVerarbeiten(daten);
  } catch (e) {
    zeigeHinweis(e instanceof TypeError ? `Server nicht erreichbar (${apiUrl}). Läuft er?` : e.message, true);
    status("");
  } finally {
    knopf.disabled = false;
  }
});

$("in-warenkorb").addEventListener("click", async () => {
  const auswahl = zeilen.filter((r) => r.kaufen && r.gewaehlt && r.packungen > 0);
  if (!auswahl.length) return zeigeHinweis("Keine Produkte ausgewählt.", true);
  const knopf = $("in-warenkorb");
  knopf.disabled = true;
  zeigeHinweis("");
  let korb = null;
  try {
    let i = 0;
    for (const r of auswahl) {
      i++;
      status(`In den Warenkorb ${i}/${auswahl.length}: ${r.gewaehlt.titel}`);
      korb = await rewe.mengeSetzen(r.gewaehlt.listingId, r.packungen);
    }
    status("Fertig.");
  } catch (e) {
    zeigeHinweis(e.message, true);
    status("");
  } finally {
    knopf.disabled = false;
  }
  if (korb) warenkorbZeigen(korb);
});

function warenkorbZeigen(korb) {
  const liste = $("korb-liste");
  liste.replaceChildren(
    ...korb.artikel.map((a) => {
      const li = document.createElement("li");
      li.textContent = `${a.menge} × ${a.titel} – ${euro(a.summeCent)}`;
      return li;
    }),
  );
  $("korb-summe").textContent = `Warenwert: ${euro(korb.summeCent)}`;
  $("korb-hinweise").replaceChildren(
    ...korb.hinweise.map((h) => {
      const li = document.createElement("li");
      li.textContent = h;
      return li;
    }),
  );
  $("warenkorb").hidden = false;
}

einstellungenLaden();
