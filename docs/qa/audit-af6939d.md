# Post-Change QA Cross-Audit (`main @ af6939d`)

- **Geprüfter Commit:** `af6939d2c9d188957942409807a5ca0bd4c52649` (*feat: add healthcheck endpoint and container probe for console*)
- **Repository:** `Ralle1976/rustdesk-wartungszentrale`
- **Ablauf:** 5-Stufen Closed-Loop QA-Audit (Querschnitt & Blinder Gegen-Audit, Test-/Build-/Docker-Verifikation, Live-E2E-Workflows & Fehlerszenarien, 6-Viewport-/Light-Dark-Sicht- & DOM-Prüfung, Issue-Abgleich)
- **Code-Änderungen in diesem Lauf:** keine (reiner Diagnose- & Dokumentationslauf)

---

## 1. Prüfmatrix (verifizierte Befehls-Nachweise)

| Prüfbereich | Befehl / Verfahren | Ergebnis |
| --- | --- | --- |
| Console Lint | `npm --prefix console run lint` | **PASS** (0 Errors, 4 Warnings) |
| Console Unit-Tests | `npm --prefix console test` | **PASS** (82/82 Dateien, 578/578 Tests; inkl. `health.test.ts` 12/12) |
| Console DB-Tests | `npm --prefix console run test:db` | **PASS** (40/40 Dateien, 263/263 Tests, Embedded-PostgreSQL) |
| Console Production-Build | `npm --prefix console run build` | **PASS** (`/api/health` & `/api/health/ping` dynamisch, TypeScript fehlerfrei) |
| Zero-Leak-Gate | `node scripts/zero-leak-check.mjs --worktree --history` | **PASS** (`findings=0`) |
| Deploy-/Installer-/Server-/QR-Suiten | `install-script`, `test-linux-installer`, `test-combined-package`, `one-click-builder`, `client-setup`, `test-alerts`, `backup-restore` | **PASS** (71 bestanden, 3 plattformbedingt unter Linux übersprungen, 0 fehlgeschlagen) |
| Docker Compose Config & Runner-Healthcheck | `docker compose config`, `docker build --target runner`, Live-Container-Start mit `curl -fsS http://127.0.0.1:3000/api/health/ping` | **PASS** (`Status: healthy`, ExitCode 0, `cache-control: no-store`; Zone-Host liefert `404`; `GET /api/health` ohne Session liefert `401` ohne `cache-control`) |
| Playwright E2E-Gesamtlauf | `npx --prefix console playwright test --reporter=list` | **FAIL** (28 passed, **4 failed**, 1 skipped — Details in Issue `#20`) |
| Live-Fehlerszenarien (`/api/health`) | Gestopptes PostgreSQL, vorgerückter Anker (`headSeq=7`, `anchorSeq=17`), korrupte `ankers.jsonl` | **2 bestätigte Defects** (`#17`, `#18`); korrupte Anker-Datei verhält sich sauber (`503`, `anchor unreadable`, kein Pfad-Leak) |
| 6-Viewport + Light/Dark UI- & DOM-Prüfung | `393x852`, `852x393`, `820x1180`, `1180x820`, `1920x1080`, `2560x1440` (Dark & Light) über `/anmeldung`, `/geraete`, `/geraete/[id]`, `/gruppen`, `/sitzungen`, `/benutzer`, `/audit`, `/server`, `/steuerpult` | 0 Console-/CSP-/Page-Errors, 0 `5xx`, 0 horizontale Scrollbars (`overflowX: false`), aber **UI-/DOM-Mängel bestätigt** (`#19`, `#21`) |

---

## 2. Verifiziert sauber (ohne Befund)

- **Öffentliche Container-Sonde (`GET /api/health/ping`):** Liefert ausschließlich `{ ok: true, checkedAt }` mit `cache-control: no-store` und allen Sicherheitsheadern (`x-content-type-options: nosniff`, `x-frame-options: DENY`, kein `x-powered-by`); `POST` ohne `Origin` wird mit `403`, mit Konsole-`Origin` mit `405` abgewiesen.
- **Zwei-Host-Isolation (`console/src/proxy.ts`):** Auf Zone-Hosts (`DEVICE_ZONES`) antworten sowohl `/api/health` als auch `/api/health/ping` mit `404`.
- **Docker-Build & Loopback-Probe:** `console/Dockerfile` installiert `curl` im `runner`-Stage (`USER nextjs`), der Container erreicht im Live-Test zuverlässig `healthy` über `http://127.0.0.1:3000/api/health/ping`.
- **Fehler-Sanitierung bei korrupter Anker-Datei:** `GET /api/health` liefert `503` mit festem Fehlertext `anchor unreadable` und `cache-control: no-store`; weder Antwort noch Server-Log (`AnchorFileError`) leaken Pfade oder Dateiinhalte.
- **Dark-Only-Konsistenz unter `prefers-color-scheme: light`:** Alle geprüften Seiten bleiben unter simuliertem Light-Mode im definierten Graphit-Farbschema (`DESIGN.md`) ohne Kontrastbruch.

---

## 3. Neu erfasste GitHub-Issues (Label `qa-audit`)

Vor dem Anlegen wurden offene Bestands-Issues (`#2`, `#14`, `#15`) abgeglichen und nicht dupliziert.

| Issue | QA-Key | Schwere | Kurzbeschreibung |
| --- | --- | --- | --- |
| `#17` | `api-health:db-ausfall-pfad-unerreichbar` | Hoch | `GET /api/health` ruft `requireSignedIn()` (Prisma-DB-Query) vor `readHealth()` auf: bei echtem PostgreSQL-Ausfall wird `readHealth()` nie erreicht; `handle()` sendet generisches `503` ohne `HealthStatus`-JSON und ohne `cache-control: no-store` (auch auf `401` fehlt `cache-control: no-store`). Unit-Test-Mock in `health.test.ts` entkoppelt Prisma vom Pool und verdeckt den Fehler. |
| `#18` | `api-health:integritaet-falsch-gruen-bei-anker-verletzung` | Hoch | `readHealth()` prüft weder `checkAnchor()` noch `head.count === head.seq` noch fehlenden Anker auf nicht-leerer Kette: bei zurückgespielter DB (`headSeq: 7`, `anchorSeq: 17`) schlagen alle Schreibvorgänge (`appendLedger`) mit `503` (`AnchorViolationError`) fehl, während `GET /api/health` `200 { ok: true }` meldet. |
| `#19` | `geraete:gruppen-nicht-geladen-und-meta-patch` | Mittel | `/geraete` lädt bestehende Geräte-Gruppen beim Seitenaufruf und bei „Aktualisieren“ nie (`groups` bleibt `[]`); Gruppen-Dropdown nicht nach `device.tenantId` gefiltert; `PATCH /api/admin/devices` behandelt `403 confirmation_required` (Passkey-Step-up) nicht; Leerzustand-`colSpan` um 1 Spalte zu klein. |
| `#20` | `e2e-regression:vier-playwright-specs-rot-nach-v21` | Hoch | 4 von 33 Playwright-E2E-Tests schlagen auf `main` fehl: fehlender Klick-Link auf RustDesk-ID → `/sitzungen?device=...` (`11-sitzungen.spec.ts`), `<OnlineBadge />` verändert Accessible-Name des Links `Geräte` (`15-geraete-detail.spec.ts`), veraltete Nav-Labels (`08-stage3-dashboard-and-sso.spec.ts`), fehlende DB-Zähler-Isolation (`15-v21-admin-first.spec.ts`). |
| `#21` | `geraete-ui:zeitzone-textklebung-duplikate-und-tablet-overflow` | Mittel | Live-Screenshot- und DOM-Befunde: 1-h-Zeitzonen-Drift (UTC statt `Europe/Berlin`) in `DevicesRowV2`, fehlendes Leerzeichen (`Windows 11 ProRustDesk 1.5.3`), doppelter `Konsole-ID`/`Geräte-UUID`-Block und wirkungslose Breadcrumb-Query-Params auf `/geraete/[id]`, rohes `group_add`-Label im Audit-Log, 13-px-Clipping eines `nowrap`-Elements auf `/server` bei `820x1180`, Touch-Zielhöhen `< 44px` auf `852x393` und `820x1180`. |

---

## 4. Bekannte offene Bestands-Issues (unverändert)

- `#2`: Embedded-PostgreSQL Passwort-Auth unter Windows
- `#14`: CI prüft Konsole nur unter Linux, E2E-Suite läuft in keinem CI-Job
- `#15`: Zero-Leak-Regel `personal-machine-or-user`
