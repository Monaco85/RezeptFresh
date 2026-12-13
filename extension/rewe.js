// REWE-Zugriff: Die Requests laufen in einem geöffneten rewe.de-Tab deines normalen Chrome,
// also mit deinem Login und genau so, wie rewe.de sie selbst schickt. Endpunkte: docs/rewe-endpunkte.md

// Liefermarkt: der Markt, den du bei rewe.de gewählt hast (PLZ + Lieferservice)
let marktId = null;
const BASE = "https://www.rewe.de";
const MIN_ABSTAND_MS = 1200; // bewusst langsam: wenige Requests, kein Massenabruf
const WARENKORB_HEADER = {
  accept: "application/vnd.com.rewe.digital.basket-v2+json",
  "content-type": "application/json",
  "x-application-id": "rewe-basket",
  "x-origin": "AddToBasketV2",
};

export class ReweFehler extends Error {}
export class BotPruefung extends ReweFehler {}

let letzterRequest = 0;

async function reweTab() {
  const tabs = await chrome.tabs.query({ url: BASE + "/*" });
  const fertig = tabs.find((t) => t.status === "complete") || tabs[0];
  if (fertig) return fertig.id;
  const tab = await chrome.tabs.create({ url: BASE + "/", active: false });
  await new Promise((resolve) => {
    const hoerer = (id, info) => {
      if (id === tab.id && info.status === "complete") {
        chrome.tabs.onUpdated.removeListener(hoerer);
        resolve();
      }
    };
    chrome.tabs.onUpdated.addListener(hoerer);
  });
  return tab.id;
}

// Diese Funktion wird in den rewe.de-Tab eingespielt und läuft dort.
async function imTabFetch(req) {
  const r = await fetch(req.url, {
    method: req.method,
    headers: req.headers,
    body: req.body,
    credentials: "include",
  });
  return { status: r.status, ctype: r.headers.get("content-type") || "", text: await r.text() };
}

async function anfrage(method, pfad, headers = {}, body = null) {
  const warten = letzterRequest + MIN_ABSTAND_MS - Date.now();
  if (warten > 0) await new Promise((r) => setTimeout(r, warten));
  const tabId = await reweTab();
  let ergebnis;
  try {
    const [res] = await chrome.scripting.executeScript({
      target: { tabId },
      func: imTabFetch,
      args: [{ url: BASE + pfad, method, headers, body: body === null ? null : JSON.stringify(body) }],
    });
    ergebnis = res.result;
  } finally {
    letzterRequest = Date.now();
  }
  if ([403, 429, 503].includes(ergebnis.status) && ergebnis.ctype.includes("html")) {
    throw new BotPruefung("REWE möchte eine Bestätigung. Bitte den rewe.de-Tab öffnen, die Prüfung lösen und es nochmal versuchen.");
  }
  return ergebnis;
}

function json(antwort, was) {
  try {
    return JSON.parse(antwort.text);
  } catch {
    throw new ReweFehler(`${was}: Antwort ist kein JSON (Status ${antwort.status})`);
  }
}

// Eigenmarken von REWE (Titel beginnt damit)
const HAUSMARKE = /^(REWE|ja!|Wilhelm Brandenburg|Vegan by REWE)(\s|$)/i;

function angebotAus(pricing, tags) {
  const preis = pricing.currentRetailPrice;
  // Streichpreis (Wochenangebot); Feldnamen nicht sicher bekannt, daher mehrere prüfen
  const regulaer = pricing.regularRetailPrice ?? pricing.regularPrice ?? pricing.strikeThroughPrice ?? pricing.crossedOutPrice;
  if (typeof regulaer === "number" && preis != null && regulaer > preis) {
    return { art: "preis", text: `statt ${(regulaer / 100).toLocaleString("de-DE", { style: "currency", currency: "EUR" })}` };
  }
  const d = pricing.discount;
  if (d && d.minimumQuantity) return { art: "menge", abMenge: d.minimumQuantity, preisCent: d.price, text: `ab ${d.minimumQuantity} St. −${d.rate} %` };
  if (tags.some((t) => /offer|angebot|discount/i.test(t))) return { art: "tag", text: "Angebot" };
  return null;
}

export function produktAusTreffer(hit) {
  const pricing = hit.pricing || {};
  const tags = hit.tags || [];
  return {
    listingId: hit.listingId,
    productId: hit.productId,
    titel: hit.title,
    preisCent: pricing.currentRetailPrice,
    grundpreis: pricing.grammage,
    packungMenge: hit.baseQuantity,
    packungEinheit: hit.quantityType, // z. B. G, ML, STK
    tags,
    bio: tags.includes("organic"),
    vegan: tags.includes("vegan"),
    glutenfrei: tags.includes("glutenfree") || /glutenfrei|gluten-frei|ohne gluten/i.test(hit.title || ""),
    laktosefrei: tags.includes("lactosefree") || /laktosefrei|lactosefrei|laktose-frei|ohne laktose/i.test(hit.title || ""),
    // Kein sicheres Feld bekannt: Tag oder Titel prüfen
    halal: tags.some((t) => /halal/i.test(t)) || /\bhalal\b/i.test(hit.title || ""),
    koscher: tags.some((t) => /kosher|koscher/i.test(t)) || /\b(koscher|kosher)\b/i.test(hit.title || ""),
    hausmarke: HAUSMARKE.test(hit.title || ""),
    angebot: angebotAus(pricing, tags),
    bild: hit.imageURL,
    maxMenge: hit.orderLimit || 99,
  };
}

export function warenkorbAusAntwort(d) {
  const artikel = (d.lineItems || []).map((li) => ({
    listingId: li.product?.listing?.listingId,
    titel: li.product?.title,
    menge: li.quantity,
    summeCent: li.totalPrice,
  }));
  const hinweise = (d.violations || []).map((v) => v.message).filter(Boolean);
  const naechste = d.staggerings?.nextStaggering?.displayText;
  if (naechste) hinweise.push(naechste);
  return { id: d.id, artikel, summeCent: d.summary?.articlePrice ?? 0, hinweise };
}

/** Liefermarkt aus der Antwort von /api/marketselection/configuration. */
export function marktAusKonfiguration(d) {
  const m = d?.selectedMarket;
  if (!m) return null;
  if (d.selectedService && d.selectedService !== "DELIVERY") return null;
  const id = m.wwIdent ?? m.id ?? m.marketId ?? m.wwid;
  return id ? String(id) : null;
}

/** Liefermarkt zu einer PLZ aus /api/marketselection/zipcodes/{plz}/services. */
export function marktAusPlz(d) {
  return d?.hasDelivery && d.deliveryMarketWwIdent ? String(d.deliveryMarketWwIdent) : null;
}

export async function markt() {
  if (marktId) return marktId;
  const r = await anfrage("GET", "/api/marketselection/configuration?checkMarketSelection=false", { accept: "application/json" });
  marktId = r.status === 200 ? marktAusKonfiguration(json(r, "Marktauswahl")) : null;
  if (!marktId) throw new ReweFehler("Bei rewe.de ist kein Liefermarkt gewählt. Bitte im rewe.de-Tab PLZ eingeben und „Lieferservice“ wählen.");
  return marktId;
}

export async function eingeloggt() {
  // Favoriten gibt es nur mit Login; ohne Login antwortet REWE mit 403.
  const r = await anfrage("GET", "/shop/api/favorites", { accept: "application/json", "who-am-i": "myproducts-service" });
  return r.status === 200;
}

export async function suchen(begriff, anzahl = 8) {
  const q = new URLSearchParams({ term: begriff, objectsPerPage: anzahl, marketId: await markt(), serviceType: "DELIVERY" });
  const r = await anfrage("GET", `/shop/api/products?${q}`, {
    accept: "application/vnd.rewe.digital.products+json;client=web;version=2",
  });
  if (r.status !== 200) throw new ReweFehler(`Suche nach „${begriff}“ fehlgeschlagen (Status ${r.status})`);
  return (json(r, "Suche").hits || []).filter((h) => h.listingId).map(produktAusTreffer);
}

// Setzt die Gesamtmenge eines Produkts im Warenkorb (nicht „plus“).
export async function mengeSetzen(listingId, menge) {
  const r = await anfrage("POST", `/shop/api/baskets/listings/${encodeURIComponent(listingId)}`, WARENKORB_HEADER, {
    quantity: menge,
    includeTimeslot: false,
    context: "product-list-search",
  });
  if (r.status !== 200) throw new ReweFehler(`Warenkorb ändern fehlgeschlagen (Status ${r.status})`);
  return warenkorbAusAntwort(json(r, "Warenkorb"));
}
