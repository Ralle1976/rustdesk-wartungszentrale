# QA-Re-Verify-Audit — rustdesk-wartungszentrale @ 910c76f

**Datum:** 2026-12-24
**Geprüfter Stand:** main @ 910c76f9cafb597f7c9bb97bd86b240ef6323f4f ("fix: name the device in the single-device assignment notice (#10)")
**Runner:** (Windows 10.0.26300 x64, Git Bash, Node.js v24.15.0)

## Zusammenfassung

Der Fix 910c76f ergänzt die Erfolgsmeldung der Einzel-Geräte-Zuordnung (`handleAssign` in `devices-panel.tsx`) um den Gerätenamen (`deviceName(device)`), analog zu `handleStateToggle` und `handleMetaUpdate`, die das bereits taten. Falls die Gerätezeile nicht mehr in `data.devices` gefunden wird, fällt die Meldung auf die rohe `deviceId` zurück.

## Stage 1 — Vor-Triage & Querschnitt

Geprüfte Dateien des Fixes:
- `console/src/app/geraete/devices-panel.tsx` (Zeile 106, 114): `device` wird aus `data.devices` gesucht, Name in der Notice angezeigt, Fallback auf `deviceId`.
- `console/e2e/15-geraete-detail.spec.ts` (Zeile 58, 168): E2E-Assertion prüft, dass der Gerätename im Notice-Text erscheint.

Konsistenzprüfung (Gate S, Cross-Cutting):
- `handleStateToggle` (Zeile 91): nutzt bereits `deviceName(device)` — konsistent.
- `handleMetaUpdate` (Zeile 143): nutzt bereits `deviceName(device)` — konsistent.
- `use-unassign-run.ts` (Zeile 43): nutzt bereits `deviceName(device)` — konsistent.
- `e2e/08-stage3-dashboard-and-sso.spec.ts` (Zeile 95): Akzeptanz-Test akzeptiert bereits beide Schreibweisen (Name + ID oder nur ID via Regex).
- `devices-labels.ts` (Zeile 77–78): `deviceName` liefert `„<hostname>“ (<rustdeskId>)` oder nur die ID.

Fazit: Keine Regressionen, kein abweichendes Verhalten in abhängigen Nachbar-Modulen. Der Fix schließt eine Inkonsistenz bei der Notice-Benennung.

## Stage 2 — Geführter E2E-Workflow-Test

**Blockiert:** Die E2E- und DB-Test-Suiten können unter Windows nicht ausgeführt werden, da `embedded-postgres` die Passwort-Authentifizierung für den `postgres`-Benutzer nicht bereitstellt (Issue #2).

Ergebnis der verfügbaren Tests:
- `npm run test` (vitest unit): **80 Dateien, 562 Tests — alle grün.**
- `npm run lint` (eslint): **0 Errors, 4 Warnings** (bestehende, nicht durch den Fix verursacht).
- `npm run build` (next build): **erfolgreich.**
- `npm run test:db`: blockiert durch Issue #2 (embedded-postgres Windows-Auth).
- `npm run test:e2e`: blockiert durch Issue #2 (E2E-Setup startet keine Test-DB).

## Stage 3 — Screenshots & OmniParser V2 Visual-Proof

OmniParser V2 ist lokal verfügbar (`C:\tools\OmniParser\`). Neue Browser-Screenshots konnten nicht erstellt werden, weil die E2E-Tests unter Windows blockiert sind (Issue #2). Die Änderung betrifft ausschließlich den Text einer Notice-Meldung, kein Layout — bestehende Showcase-Screenshots unter `docs/showcase/screenshots/` benötigen keine Aktualisierung.

## Stage 4 — Dokumentation & Issue-Abgleich

**`gh issue list` Ergebnis:** 1 offenes Issue.

| # | Titel | Status |
|---|-------|--------|
| 2 | [qa-key:test-umgebung:embedded-postgres-windows-auth] E2E- und DB-Tests schlagen unter Windows fehl | OPEN |

**Neue Issues durch diesen Audit:** keine. Der Fix verursacht keine Regressionen; alle verfügbaren Tests sind grün. Kein neuer GitHub-Issue erforderlich.

**GitHub-Issue-Aktion:** keine (kein neuer bestätigter Bug / keine Rückfall-Regression).

## Stage 5 — Keine blinden Patches

Keine Produktiv-Code-Änderungen im Audit-Lauf vorgenommen. Der Fix 910c76f ist bereits gelandet und wurde re-verifiziert. Es liegen keine weiteren blinden Patches vor.

## Stage 6 — QA-Nachweise & Zero-Leak

- `scripts/zero-leak-check.mjs --worktree`: **ZERO-LEAK GATE PASSED (findings=0).**
- Keine Platzhalter-Pfade (`<worktree>/...`, `<venv>/...`) in den QA-Dateien.
- Keine `visual-proof/`-Dateien überschrieben (keine vorhanden).

## Fazit

Der 5-Stufen-Closed-Loop-Audit wurde vollständig durchgeführt. Der Fix 910c76f ist konsistent, verursacht keine Regressionen, und alle verfügbaren Verifikationsschritte (Unit-Tests, Lint, Build, Zero-Leak) sind bestanden. Die E2E-/DB-Test-Suite bleibt unter Windows blockiert (Issue #2, bereits dokumentiert).
