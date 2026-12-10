# Stufe 7 — Messprotokoll (AT-W6-22 / AT-W6-34)

Datum: 2026-12-10 · Branch: `fleet/job-mxh8yf9u-956a83` · Basis: `main` @ d0431d9
Datei: `console/src/features/admin/wave6-perf.db.test.ts` (Messung + Pause-Test),
`console/src/features/admin/deviceBatchFlow.test.ts` (Ablauf-Unit).

## Umgebung

- Throwaway-PostgreSQL der DB-Tests (embedded-postgres, Port 54329), Migrationen wie im Rollout.
- `shared_buffers` 128 MB, `synchronous_commit` on, `fsync` on, `autovacuum` on — Produktions­defaults.
- Kette mit echten SHA-256-Hashes geseedet (`entryHash`), per-Zeilen-Trigger für den Bulk-Insert aus,
  danach `VACUUM ANALYZE`; Gültigkeit durch `verifyLedger` und reale `appendLedger`-Appends belegt.
- „Der langsamste zählt“: pro Messpunkt ein Aufwärmlauf, dann fünf gemessene Durchläufe.
- Batch: echter Pfad (`assignDeviceBatch`), 100 Geräte (`BATCH_MAX`), während des Batches schreibt eine
  zweite Verbindung fortlaufend Reports (d). Zusätzlich ein Durchlauf ohne Writer (Protokollwert).

## Ergebnisse bei 100 000 Einträgen (≥ 95 % SESSION, gemessenes Gerät 1 000 eigene Meldungen)

| Messpunkt | Grenze | Langsamster von 5 | Urteil |
| --- | --- | --- | --- |
| Batch über 100 Geräte (a), mit Writer | ≤ 2 000 ms | **13 384,0 ms** | **GESCHEITERT** |
| Batch über 100 Geräte, ohne Writer (Protokollwert) | — | 5 204,6 ms | — |
| Detailseite, Lesepfad gesamt (b) | ≤ 500 ms | 39,8 ms | grün |
| Liste `/geraete` ohne Filter (b) | ≤ 1 000 ms | 6,0 ms | grün |
| Audit-Liste, 25 Einträge (c) | ≤ 1 000 ms | 92,6 ms | grün |
| Audit-Export, 500 Zeilen (c) | ≤ 2 000 ms | 175,3 ms | grün |
| Nebenläufiger Schreiber (d) | je ≤ 1 000 ms, kein `LEDGER_BUSY` | max. 405,4 ms (605 Einträge), 0 Fehler | grün |
| Ergebnisprüfung (a) | `summary.assigned = 100`, 100 Einträge je Batch-ID, 100 Zeilen `active`, `verifyLedger` grün | erfüllt | grün |
| Lock-Pause (DB-Test) | kein Advisory-Lock (20261125, 1) in der Pause zwischen Gerät 50/51 und nach dem Ende | erfüllt (pg_locks) | grün |
| Ablauf (Unit, Pool-Doppel) | Ledger-Client kehr je Gerät zurück, bevor die Zeile folgt; keine Transaktion über ein Gerät hinaus | erfüllt | grün |

Die fünf Batch-Durchläufe: 13 242,8 / 13 384,0 / 12 907,9 / 12 953,6 / 12 124,8 ms.

## Zerlegung: wohin die Batch-Zeit geht (Diagnosetest, Kette 100 000)

Ein einzelner `appendLedger`-Append kostete **44,3 ms** (unkontend, ohne Writer). Darin:

- `readHead()` pro Append: **11,6 ms** — Kopfzeile (`ORDER BY seq DESC LIMIT 1`) plus `COUNT(*)`-Unterabfrage.
- Der INSERT-Trigger `ledger_entry_check` zählt die Kette für **jede Zeile** erneut (`SELECT count(*)`) und
  liest den Kopf: nochmals ~10–15 ms je Append.
- `COUNT(*)` allein: **12,4 ms** — der Plan ist ein **Index-Only-Scan über den Primärschlüssel
  (`ledger_entry_pkey`, Heap Fetches: 0)**; die Sichtbarkeitskarte ist gesetzt. Der COUNT ist also nicht
  „unindexiert langsam“ — er ist **O(Kettenlänge)** und wächst mit jedem Eintrag.
- Rest: Digest, INSERT (drei Unique-Indizes), Commit mit `synchronous_commit = on`.

Der Batch multipliziert dies: 100 Geräte × (Append ~44 ms + Gerät-Update + Lock-Ping-Pong mit dem
fortlaufenden Schreiber) ≈ die gemessenen ~13,4 s mit Writer und ~5,2 s ohne Writer. Der Schreiber
brauchte je Append ≤ 405,4 ms (die Spitzen liegen in den kurzen Lock-Fenstern des Batches) und
erhielt nie `LEDGER_BUSY` — der Kettenschloss-Batch hält den Lock nicht über Geräte hinweg (Pause-Test grün).

## Ergebnisse bei 1 000 000 Einträgen (gleiche Mischung, gleicher Writer)

| Messpunkt | Grenze | Langsamster von 5 | Urteil |
| --- | --- | --- | --- |
| Batch über 100 Geräte (a), mit Writer | ≤ 2 000 ms | **52 737,2 ms** | **GESCHEITERT** |
| Batch über 100 Geräte, ohne Writer (Protokollwert) | — | 22 512,2 ms | — |
| Detailseite, Lesepfad gesamt (b) | ≤ 500 ms | 198,1 ms | grün |
| Liste `/geraete` ohne Filter (b) | ≤ 1 000 ms | 10,2 ms | grün |
| Audit-Liste, 25 Einträge (c) | ≤ 1 000 ms | **1 188,6 ms** | **GESCHEITERT** |
| Audit-Export, 500 Zeilen (c) | ≤ 2 000 ms | 1 072,0 ms | grün |
| Nebenläufiger Schreiber (d) | je ≤ 1 000 ms, kein `LEDGER_BUSY` | **max. 1 239,4 ms** (606 Einträge), 0 Fehler | **GESCHEITERT** |
| Ergebnisprüfung (a) | wie oben | erfüllt | grün |

Die fünf Batch-Durchläufe: 46 004,6 / 43 271,6 / 43 052,5 / 52 737,2 / 46 814,3 ms.

Auch bei 1 000 000 bleibt das Verfahren korrekt (Ergebnisprüfung erfüllt), aber drei Grenzen fallen:
der Batch um Faktor ~26, und — erstmals — auch die Audit-Liste (lineare O(Kettenlänge)-Paginierung,
~10× Kette ≈ ~10× Zeit) sowie der einzelne Append des Nebenläufigen Schreibers (1 239,4 ms; er wartet
in den Lock-Fenstern des Batches und zahlt selbst den doppelten COUNT je Append). `LEDGER_BUSY` trat
nie auf. Der Detail-Lesepfad bleibt mit 198,1 ms deutlich unter seiner 500-ms-Grenze.

## Urteil und Stopp (AT-W6-22 / AT-W6-34)

Die Batch-Grenze von AT-W6-22 (a) wird bei 100 000 Einträgen um den Faktor ~6,7 verfehlt
(13 384,0 ms gegen 2 000 ms) und verfehlt sie auch ohne Nebenläufigkeit (5 204,6 ms). Bei
1 000 000 Einträgen fallen mit dem Batch (52 737,2 ms) zusätzlich die Audit-Liste (1 188,6 ms)
und der einzelne Append des Schreibers (1 239,4 ms). Die Lesegrenzen (b) und der Export bleiben
über beide Kettenlängen grün, und das Verfahren ist korrekt (Ergebnisprüfung, Lock-Pause,
Ablauf-Unit).

Nach AT-W6-34 ist das ein **Stopp vor Stufe 8**: Die Grenzen werden nicht still aufgeweicht,
Stufen 8–9 (E2E 14/15, Screenshots, Build) werden nicht begonnen. Der Zustand der Stufen 0–7 ist
auf dem Job-Branch committet; beide Kettenlängen sind im Protokoll gemessen (AT-W6-34).

### E1-Optionen (Entscheidung beim Owner)

Die Messzerlegung zeigt: Der Flaschenhals ist der **pro Append zweifache `COUNT(*)`** (einmal in
`readHead`, einmal im INSERT-Trigger `ledger_entry_check`). Beide sind bereits Index-Only-Scans
(`ledger_entry_pkey`, Heap Fetches 0) — **eine Index-Migration hilft nicht**, der COUNT ist
strukturell O(Kettenlänge) und wächst mit jedem Eintrag.

1. **Zähler-Tabelle**: Kettenlänge in einer eigenen Zeile/Sequenz pflegen, COUNT eliminieren.
   Migration + Anpassung von `readHead`, Trigger und `verifyLedger`; hebt den Flaschenhals
   strukturell (O(1) statt O(n)).
2. **Per-Append-COUNT abgeben** (Vertragsänderung): `readHead` und Trigger zählen nicht mehr je Append;
   die Vollprüfung bleibt `verifyLedger`. Ändert die Schadenserkennung: ein beschädigter Zwischenzustand
   würde erst bei der Gesamtprüfung auffallen, nicht sofort beim nächsten Append.
3. **Langsamere Seite akzeptieren**: Die 2-s-Grenze für den Batch wird als unrealistisch erklärt und
   gelockt (z. B. auf 15 s). Die UI (Stufe 4) läuft asynchron mit Fortschritt, die andere Seite bleibt
   schnell. Sieht die Grenze nur still größer — genau was AT-W6-34 ausschließen will —, aber als
   explizite Owner-Entscheidung mit Protokollwert legitim.
4. **Anderer Deckel**: `BATCH_MAX` senken, damit 100 Geräte in Teilketten ≤ 2 000 ms bleiben.
   Die Messwerte skalieren nur linear: ohne Writer ~52 ms je Gerät bei 100 000 und ~225 ms bei
   1 000 000 Einträgen — ein Deckel von ~35 Geräten wäre nötig und sinkt mit jeder Million weiter.
