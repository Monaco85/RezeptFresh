# RezeptFresh

Rezept fotografieren → Claude liest die Zutaten → passende Produkte landen in **deinem eigenen REWE-Warenkorb** (Lieferservice). Lieferslot und Bestellung machst du selbst in der REWE App. Die App bestellt und bezahlt nichts.

**Anleitung mit Demo:** https://monaco85.github.io/RezeptFresh/

Privates Hobbyprojekt, nicht von REWE oder Anthropic. Es nutzt die Schnittstellen, die rewe.de selbst im Browser verwendet; die können sich jederzeit ändern.

## Für Freunde: App installieren

1. Neueste APK unter **Releases** laden (rechts auf der Repo-Seite) und öffnen. „Aus dieser Quelle installieren“ erlauben.
2. Reiter **REWE**: bei rewe.de einloggen, PLZ eingeben, **Lieferservice** wählen.
3. Reiter **Rezept**: bei claude.ai anmelden, am besten per **E-Mail-Code** (Google-Login geht in Apps nicht). Du brauchst ein eigenes Claude-Konto.
4. Foto → **Rezept lesen** → **Für Warenkorb kopieren**. Die Liste springt in den Reiter **Liste**.
5. Unter „Bevorzugen“ Glutenfrei, Laktosefrei, Bio, Vegan, Halal, Koscher, Hausmarke oder Angebot ankreuzen, Produkte prüfen, **In den Warenkorb**.

Updates: Die App fragt beim Start, wenn es eine neue Version gibt (von Hand: ⚙ Einstellungen → „Nach Update suchen“).

## Aufbau

| Teil | Ordner | Zweck |
|---|---|---|
| Android-App | `android/` | Reiter Rezept (Claude-Artefakt), Liste, REWE (rewe.de mit deinem Login) |
| Artefakt | `artifact/` | Rezeptfoto mit Claude lesen (läuft auf claude.ai mit dem Konto des Nutzers) |
| Gemeinsame Logik | `extension/liste.js`, `packungen.js`, `rewe.js`, `auswahl.js` | Liste zerlegen, Packungen rechnen, REWE-Antworten, Vorlieben; wird beim App-Bau kopiert |
| Chrome-Erweiterung + Server | `extension/`, `app/` | Variante für den PC (Rezepterkennung über die Claude-Code-Kommandozeile) |

## App bauen

GitHub Actions baut bei jedem Push auf `main` eine signierte APK und legt sie als Release `vN` ab (N = Versionsnummer, darüber findet die App Updates). Der Signierschlüssel liegt nur lokal in `signing/` und als Secrets im Repo:

```powershell
Get-Content signing\rezept.jks.b64 -Raw | gh secret set KEYSTORE_BASE64 -R Monaco85/RezeptFresh
```
```powershell
Get-Content signing\passwort.txt -Raw | gh secret set KEYSTORE_PASSWORD -R Monaco85/RezeptFresh
```

Ohne denselben Schlüssel lassen sich Updates nicht über die installierte App installieren.

## PC-Variante einrichten

Python-Umgebung anlegen, `pip install -r requirements.txt`, Claude Code installieren und `claude auth login`. Dann `start-heimnetz.ps1` starten und die Erweiterung aus `extension/` in Chrome laden. Den Liefermarkt übernimmt die Erweiterung aus deiner Auswahl bei rewe.de.

## Tests

```powershell
.\.venv\Scripts\python -m pytest -q
node --test tests/extension.test.mjs
```

## Server-Endpunkte

| Methode | Pfad | Zweck |
|---|---|---|
| `POST` | `/recipe` | 1–4 Fotos (+ optional `portionen`) → Zutaten, umgerechnet, Vorrat markiert |
| `GET`/`PUT` | `/vorrat` | Vorratsliste lesen/ersetzen |
| `GET` | `/health` | Läuft der Server? |

Ist `API_TOKEN` in `.env` gesetzt, braucht jeder Aufruf außer `/health` den Header `X-Api-Token` (in der Erweiterung unter „Einstellungen“ eintragen).
