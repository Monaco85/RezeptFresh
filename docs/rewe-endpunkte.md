# REWE-Endpunkte (aus Mitschnitt vom 11.12.2026)

Quelle: `docs/mitschnitt/www.rewe.de.har`, Chrome 159. Der Mitschnitt enthält **keine Cookies** (Chrome exportiert HAR-Dateien ohne Cookies), deshalb ist unklar, welche Cookies die Requests brauchen. Das ist für uns egal: Die Chrome-Erweiterung schickt die Requests per `fetch()` in einem rewe.de-Tab deines normalen Chrome (`extension/rewe.js`), der Browser schickt seine Cookies selbst mit.

Alle Requests gehen an `https://www.rewe.de` (same-origin). Davor sitzt Cloudflare (`/cdn-cgi/challenge-platform`), Bot-Schutz ist also aktiv.

## Markt und Service

| Zweck | Methode | Pfad |
|---|---|---|
| Liefermarkt zu einer PLZ | `GET` | `/api/marketselection/zipcodes/{plz}/services` |
| Markt/Service fürs Konto setzen | `POST` | `/shop/api/marketselection/userselections` |

Antwort für 12345: `{"hasDelivery":true,"hasPickup":true,"deliveryMarketWwIdent":"123456"}`

Body zum Setzen:
```json
{"selectedService":"DELIVERY","customerZipCode":"12345","wwIdent":"123456"}
```

**Ergebnis für dich:** Lieferservice Musterstadt, `marketId`/`wwIdent` = **123456**, Händler laut Warenkorb „Lieferservice“ (REWE-Lieferservice, nicht Kaufmann-Markt). Mindestbestellwert 60,00 €, gratis Lieferung ab 120,00 €.

> Nicht verwechseln: `/api/wksmarketselection/...` und `/api/stationary-product-search/...` gehören zur Marktseite (Filiale Prinz-Wilhelm-Str.), nicht zum Online-Shop. Das war der „falsche Anfang“ im Mitschnitt – stört nicht.

## Produktsuche

`GET /shop/api/products?term={suchbegriff}&objectsPerPage={n}&marketId=123456&serviceType=DELIVERY`

Header: `accept: application/vnd.rewe.digital.products+json;client=web;version=2`

Im Mitschnitt mit `autoCompletion=true&objectsPerPage=5` (Vorschlagsliste). Ob größere Seiten (`objectsPerPage=30`, `page=2`) und Filter gehen, testen wir in Phase 1.

Wichtige Felder pro Treffer (`hits[]`):

| Feld | Beispiel | Wofür |
|---|---|---|
| `listingId` | `13-4047334091744-rewe-online-services\|48465001-123456` | **Schlüssel für den Warenkorb** |
| `productId` | `1287072` | Anzeige, Mapping Zutat → Produkt |
| `title` | `REWE Bio Rinderhackfleisch zum Braten 400g` | Anzeige, Auswahl durch Claude |
| `pricing.currentRetailPrice` | `899` (Cent) | Preis |
| `pricing.grammage` | `400g (1 kg = 22,48 €)` | Grundpreis |
| `baseQuantity` / `quantityType` | `400.0` / `G` | **Packungsgröße** für die Mengenregel |
| `orderLimit` | `99` | Höchstmenge |
| `tags`, `categoryDetails` | Bio, Kategorie | Vorlieben/Filter |
| `imageURL` | … | Bild in der PWA |

`pagination`: `objectsPerPage`, `currentPage`, `pageCount`, `objectCount`.

## Warenkorb

Header für alle Warenkorb-Requests:
```
accept: application/vnd.com.rewe.digital.basket-v2+json
content-type: application/json
x-application-id: rewe-basket
x-origin: AddToBasketV2
```

| Zweck | Methode | Pfad | Body |
|---|---|---|---|
| Produkt hinzufügen **oder Menge setzen** | `POST` | `/shop/api/baskets/listings/{listingId}` | `{"quantity":2,"includeTimeslot":false,"context":"product-list-search"}` |
| Produkt entfernen | `DELETE` | `/shop/api/baskets/{basketId}/listings/{listingId}` | – |

- `listingId` muss URL-kodiert werden (`|` → `%7C`).
- `quantity` ist die **neue Gesamtmenge**, nicht „plus 1“. Hinzufügen von 2 Packungen = ein Request mit `quantity: 2`.
- Jede Antwort enthält den kompletten Warenkorb: `id` (= `basketId`), `lineItems[]` (Menge, Preis, Produkt), `summary` (`articleCount`, `totalPrice` in Cent), `staggerings` (Text zur Gratis-Lieferung).

### Warenkorb abrufen

Im Mitschnitt gibt es **keinen eigenen GET-Request** für den Warenkorb, die Seite `/shop/checkout/basket` liefert ihn im HTML mit. Möglichkeiten für `/cart`:
1. Letzte Antwort eines Warenkorb-Requests merken (reicht, solange nur unsere API den Warenkorb ändert).
2. In Phase 1 ausprobieren, ob `GET /shop/api/baskets` o. ä. funktioniert.
3. Sonst die Warenkorbseite laden und die Daten aus dem HTML lesen.

## Noch zu klären in Phase 1

- **Hängt der Warenkorb am Konto?** Beim Mitschnitt war niemand eingeloggt (bestätigt), der Warenkorb hing nur an der `deviceId` des Browsers. Eingeloggt sind vermutlich dieselben Endpunkte im Einsatz, der Warenkorb sollte dann am Konto hängen. Test: in Chrome eingeloggt mit der Erweiterung ein Produkt hinzufügen und prüfen, ob es in der REWE App erscheint.
- Größere Suchseiten und Paging.
- Abruf des Warenkorbs (siehe oben).
