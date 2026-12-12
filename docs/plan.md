# Projekt: Rezept-Foto → REWE-Warenkorb

## Ziel
Ein Rezept mit dem Handy fotografieren → Zutaten werden automatisch erkannt → passende Produkte landen im eigenen REWE-Warenkorb (Lieferservice) → Bestellung und Lieferslot erledige ich selbst in der REWE App.

## Rahmenbedingungen
- REWE bietet **keine offizielle API** für Suche oder Warenkorb.
- Der Warenkorb hängt am REWE-Konto, ein im Web gefüllter Warenkorb erscheint auch in der REWE App.
- Server läuft ohne Docker (Python-Umgebung im Projektordner), auf diesem PC oder später auf dem Windows Server.
- **Checkout bleibt manuell**, also kein automatisches Bestellen oder Bezahlen.
- Nur mein eigenes Konto, wenige Anfragen, keine Massenabrufe.

## Architektur (Stand 11.12.2026)

```
Chrome am PC (eingeloggt bei rewe.de)
  └─ Erweiterung „Rezept-Warenkorb“
        ├─ Foto ──▶ Script-API (FastAPI) ──▶ claude -p (Sonnet, Abo): Foto → Zutaten-JSON
        └─ Suche + Warenkorb per fetch() im rewe.de-Tab (mit deinem Login)
```

Erster Ansatz war ein von Playwright gesteuertes Chrome auf dem Server. Die Bot-Prüfung (Cloudflare) erkennt den gesteuerten Browser und lässt ihn nicht durch. Die Prüfung zu umgehen ist keine Option, deshalb läuft REWE jetzt in deinem normalen Chrome über eine Erweiterung.

## Ablauf
1. Foto hochladen → Claude liefert Zutaten-JSON (Titel, Portionen, Zutaten mit Menge/Einheit).
2. Portionen anpassen, Vorratsartikel (Salz, Pfeffer, Öl …) automatisch abhaken.
3. Pro Zutat: gespeichertes Mapping Zutat → Produkt nutzen; sonst REWE-Suche, erster Treffer, in der Liste änderbar. Packungsanzahl per fester Regel im Code.
4. Kontrollansicht in der PWA → bestätigen.
5. `/cart/add` für jede Position.
6. REWE App öffnen → Lieferslot wählen → bestellen.

## Entscheidungen (11.12.2026)
- Vorratsliste: in der App editierbar (`/vorrat`, gespeichert in `data/vorrat.json`).
- Wochenplan: Datenmodell von Anfang an als „mehrere Rezepte → zusammengeführte Zutaten“ anlegen.
- Phase 2 wird parallel zu Phase 0 gebaut, weil sie nicht von REWE abhängt.
- Markt-ID kommt in die Konfiguration.
- Kein Docker.
- Rezepterkennung über die Claude-Code-Kommandozeile mit Abo-Anmeldung (Sonnet, Aufwand niedrig), kein API-Schlüssel. Zählt zum Abo-Limit.
- Kein ferngesteuerter Browser: REWE läuft über eine Chrome-Erweiterung im normalen Chrome (Bot-Prüfung).
- Nachteil: Warenkorb füllen geht nur am PC, nicht direkt vom Handy.

## Risiken
- Interne REWE-Endpunkte können sich ohne Ankündigung ändern → Fallback einplanen.
- Nutzung interner Endpunkte ist vermutlich nicht durch die REWE-Nutzungsbedingungen gedeckt → im schlimmsten Fall Kontosperre.
- Nicht eingeloggt → die Erweiterung prüft das und zeigt einen Hinweis.
- Bot-Schutz (Captcha) möglich → wenige, langsame Requests aus dem normalen Browser; Prüfungen löse ich selbst im rewe.de-Tab.
- Der Server hat keinen Zugriff auf das REWE-Konto; nur die Erweiterung in meinem Chrome.
- Rezepterkennung zählt zum Nutzungslimit des Claude-Abos.

## Offene Fragen
- ~~Lieferservice oder Kaufmann-Markt?~~ REWE-Lieferservice, Markt 123456 (siehe docs/rewe-endpunkte.md)
- Hängt der per Web gefüllte Warenkorb am Konto (erscheint er in der App)?
