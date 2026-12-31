# Release-Checkliste (manuelles Tagging)

Dieses Repository hat keine Release-Automation: Tag und GitHub-Release sind ein
bewusster manueller Schritt (kein Auto-Publish). Diese Checkliste
dokumentiert die Schritte für das nächste Fassungs-Tag — ausgefüllt für
**1.0.1** nach dem Freigabe-Dry-Run vom 2026-12-08.

---

## A. Verifizierter Stand (Dry-Run, 2026-12-08)

Lokal (Windows 11) und CI auf `main` @ `ae59aea` (Run #15, beide Jobs grün):

| Tor | Ergebnis |
| --- | --- |
| Zero-Leak (Worktree **und** Git-Historie) | **PASS**, 0 Funde |
| Konsole: ESLint | **PASS** |
| Konsole: Unit-Suiten | **PASS** (65 Dateien / 458 Tests) |
| Konsole: Datenbank-Suiten | **PASS** (18 Dateien / 141 Tests, Embedded-PostgreSQL auf 54329) |
| Konsole: Production-Build | **PASS** (ohne Datenbank; alle Routen dynamisch) |
| Kundenpaket-Suiten (3) | **PASS** (13 Tests) |
| 1-Click-Builder-Suiten | **PASS** (3 Tests) |
| Client-Setup-/QR-Suiten | grün in CI (`verify-linux`) |
| Windows C++17-Bau + Kern-Tests | grün in CI (`verify-windows`) |
| GitHub-Release `v1.0.0` | veröffentlicht (Tag = `deployedRef`) |

Rückblicks-Audit (2026-12-08) — Befunde und
ihr Status für die Release-Vorbereitung:

| # | Befund | Status |
| --- | --- | --- |
| 1 | CI prüfte die Konsole nicht (kein Unit/DB/Lint/Build-Gate für das Hauptprodukt) | **behoben**: neuer CI-Job `verify-console` |
| 2 | CONTRIBUTING/README kannten die Console-Suiten nicht | **behoben** |
| 3 | CHANGELOG 1.0.1 behauptete „unter 520 px", Code nutzt 720 px | **behoben** (720 px) |
| 4 | Versionsfelder driftlos (`0.1.0`/`1.0.0` vs. Fassung 1.0.1) | **behoben**: Paket `1.0.1`, CMake/Manifests `1.0.1`/`1.0.1.0` |
| 5 | Notfall-Runbook (Fall 4) sandte zur geschlossenen Web-Wiederherstellung | **behoben**: `ALLOW_WEB_RECOVERY`-Freischaltung dokumentiert |
| 6 | `docs/upstream-client-audit.md` ohne eingehenden Link | **behoben**: im Dokumentations-Index |
| 7 | EXE-Namenslogik (Stub `…-Setup.exe` vs. Outputs `…-Arbeitsplatz/-Server.exe`) unerklärt | **behoben**: Fußnote im README |
| 8 | winget-/scoop-Entwürfe mit Null-Prüfsummen | **offen, bewusst**: wird beim Tagging gesetzt |
| 9 | E2E (10 Playwright-Specs) läuft in keinem automatischen Tor | **offen**: manuell `npm --prefix console run test:e2e` |
| 10 | Console-Container hat keinen eigenen Healthcheck (nur Postgres hat einen) | **umgesetzt, Live-Verifikation steht aus**: Compose-Probe gegen das öffentliche `/api/health/ping`; der Integritäts-Status `/api/health` liegt hinter der Anmeldung und antwortet bei einem Ausfall der Datenbank, einer beschädigten Kette, einem fehlenden oder abweichenden Anker mit `503` und `ok: false` (feste Worte, keine Ursache in der Antwort) |
| 11 | `test-linux-installer` prüft gegen simulierte Werkzeuge | **offen**: Lauf auf echter Hardware steht aus (bekannte Grenze) |

---

## B. Freigabeschritte (Ziel: Tag `v1.0.1`)

1. **Zweig prüfen & mergen:** Pull Request auf `main` — die CI
   läuft auf jedem PR und führt erstmals `verify-console` aus.
2. **Showcase-Bilder neu rendern:** `npm --prefix console run build`, dann
   `npm --prefix console run showcase:shots` — der Lauf schreibt die Bilder
   unter `docs/showcase/screenshots/` neu (Desktop, Laptop und Telefon) und
   prüft sie dabei auf abgeschnittene Elemente. Die geänderten Bilder gehören
   mit ins Release: sonst zeigt die Release-Seite eine ältere Oberfläche.
3. **Windows-Installer neu bauen** (CMake trägt jetzt `1.0.1`/`1.0.1.0`),
   `SHA256SUMS.txt` vom Builder erzeugen lassen.
4. **winget/scoop-Entwürfe füllen:** `PackageVersion`/`version` und Release-URLs
   auf `1.0.1` setzen, die echten SHA-256-Werte aus `SHA256SUMS.txt` eintragen.
5. **Tag setzen:** annotierter Tag `v1.0.1` auf dem `main`-Kopf nach dem Merge,
   pushen.
6. **GitHub-Release** aus dem Tag anlegen: Release-Notes aus dem
   [CHANGELOG 1.0.1](../CHANGELOG.md) übernehmen, Installer-EXEs +
   `SHA256SUMS.txt` anhängen.
7. **Danach:** Separater Upstream-Client-Patch (#17131) bei Bedarf nachreichen.

## C. Release-Grundsätze

- Kein Produktions-Deploy und kein Public-Publish ohne ausdrückliche Maintainer-Freigabe.
- Kein Auto-Tagging; jedes Release ist ein manueller, geprüfter Schritt.
- Zero-Leak-Gate (Worktree + Historie) muss vor jedem Tag grün sein.
