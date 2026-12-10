# Fleet-Job `job-mxhds4q2-0cdc36` — E1 Zähler-Tabelle, Stage 7-9

Datum: 2026-12-10 · Branch: `fleet/job-mxhds4q2-0cdc36` · Basis: `fleet/job-mxh8yf9u-956a83`
Kein Merge nach `main`, kein Tag, kein Release, kein Deployment.

## Was umgesetzt wurde

1. **E1, Option 1** (Owner-Entscheidung): Migration `console/prisma/migrations/20261210100000_ledger_counter`.
   - `public.ledger_counter` (eine Zeile, `row_count`), initial aus `COUNT(*)`; `public.ledger_action_type`
     für die Action-Liste der Audit-Seite.
   - `ledger_entry_check` liest/aktualisiert den Zähler (O(1)) statt `COUNT(*)` je Zeile, läuft
     `SECURITY DEFINER` mit festem `search_path`; Trigger auf DELETE/TRUNCATE senken bzw. nullen den Zähler,
     damit eine Zeile hinter dem Rücken des Triggers weiterhin als „chain is damaged“ auffällt.
   - `readHead()` liest Zähler + Kopf (drei Index-Lookups), `verifyLedger()` prüft zusätzlich
     `COUNT(*) == row_count`; `queryAuditLedger` nimmt den ungefilterten Total aus dem Zähler und die
     Action-Liste aus der Tabelle; Teilindex `ledger_entry_admin_assign` (nur `art='ADMIN'`) für die
     Wirkungszeile. Anwendungsrolle: nur `SELECT` auf beiden neuen Tabellen.
2. **Stage 7** vollständig gemessen (100 000 und 1 000 000), Protokoll:
   `docs/proof/wave-6/messung-stufe-7.md`.
3. **Stage 8**: `console/e2e/14-geraete-sammel.spec.ts`, `console/e2e/15-geraete-detail.spec.ts`,
   Screenshots unter `docs/qa_visual_proof/wave6_geraete_sammel/` und `…/wave6_geraete_detail/`.
   Headless-Chromium mit `--mute-audio` (playwright.config.ts).
4. **Stage 9**: `tsc --noEmit` grün, ESLint 0 Fehler (6 vorbestehende Warnungen), Unit-Suite 521/521,
   DB-Suite 213/215 (die beiden roten sind die Mess-Gates aus Punkt 2), E2E-Suite 27/27 (inkl. 14/15),
   `npm run build` grün, `node scripts/zero-leak-check.mjs --worktree --history` 0 Befunde.

## Messergebnis (kurz)

| Grenze | vor E1 | nach E1 | Urteil |
| --- | --- | --- | --- |
| Audit-Liste @1M | 1 188,6 ms | 2,1 ms | grün |
| Schreiber je Append @1M | 1 239,4 ms | 65,4 ms | grün |
| Detailseite/Liste/Export | grün | 4,9 / 5,2 / 43 ms | grün |
| `appendLedger` | 44,3 ms | 4,7–9,8 ms | — |
| Batch 100 Geräte, mit Writer | 13 384 ms | **2 798 ms** | **rot (Grenze 2 000 ms)** |

Der Batch hängt nicht mehr an der Kettenlänge (100k: 1 988 ms, 1M: 1 600 ms ohne Writer), sondern an zwei
dauerhaften Commits je Gerät auf einem Datenträger mit 7,7–11,7 ms `fsync` (200 `fsync`s ≈ 1,54 s
Untergrenze).

## Abschluss-Verifikation (NVMe-Gegenlauf)

Auf einem NVMe-Datenträger (`synchronous_commit = on`, `fsync = on`, unveränderte `2 000 ms`-Grenze und `BATCH_MAX = 100`) besteht derselbe Stand alle Stage-7-Gates (`4/4` in `wave6-perf.db.test.ts`):
- **100 000 Einträge:** Batch mit Writer max. **593,7 ms** (`452,8 ms` ohne), Detail `12,1 ms`, Liste `4,7 ms`, Audit `4,5 ms`, Export `21,8 ms`, Writer max. `53 ms` (0 Fehler).
- **1 000 000 Einträge:** Batch mit Writer max. **488,9 ms** (`444,6 ms` ohne), Detail `9,8 ms`, Liste `4,3 ms`, Audit `4,7 ms`, Export `16,7 ms`, Writer max. `63 ms` (0 Fehler).
