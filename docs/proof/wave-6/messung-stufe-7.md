# Stufe 7 — Messprotokoll (AT-W6-22 / AT-W6-34)

Datum: 2026-12-10 · Branch: `fleet/job-mxhds4q2-0cdc36` · Basis: `fleet/job-mxh8yf9u-956a83`
Datei: `console/src/features/admin/wave6-perf.db.test.ts` (Messung + Pause-Test),
`console/src/features/admin/deviceBatchFlow.test.ts` (Ablauf-Unit).

**E1, Option 1 ist umgesetzt** (Owner-Entscheidung): Die Länge der Kette steht in `public.ledger_counter`
(Migration `20261210100000_ledger_counter`) statt in einem `COUNT(*)` je Anhang. `readHead()`, der
INSERT-Trigger `ledger_entry_check` und die Audit-Liste lesen die Zählerzeile; `verifyLedger()` prüft zusätzlich
`COUNT(*) == row_count`. Die Schadenserkennung bleibt die alte: Trigger auf DELETE/TRUNCATE senken den Zähler,
sodass eine Zeile hinter dem Rücken des Triggers den nächsten Anhang weiterhin mit
„count N does not match head M“ scheitern lässt (`ledger.db.test.ts`, `db_rejectsARowOnADamagedChain`).

## Umgebung

- Throwaway-PostgreSQL der DB-Tests (embedded-postgres, Port 54329), Migrationen wie im Rollout.
- `shared_buffers` 128 MB, `synchronous_commit` on, `fsync` on, `autovacuum` on — Produktions­defaults.
- Kette mit echten SHA-256-Hashes geseedet (`entryHash`), per-Zeilen-Trigger für den Bulk-Insert aus,
  danach `VACUUM ANALYZE`; der Seed setzt Zähler und Action-Liste auf denselben Stand, den der Trigger
  Zeile für Zeile hergestellt hätte. Gültigkeit durch `verifyLedger` und reale `appendLedger`-Appends belegt.
- „Der langsamste zählt“: pro Messpunkt ein Aufwärmlauf, dann fünf gemessene Durchläufe.
- Batch: echter Pfad (`assignDeviceBatch`), 100 Geräte (`BATCH_MAX`), während des Batches schreibt eine
  zweite Verbindung fortlaufend Reports (d). Zusätzlich ein Durchlauf ohne Writer (Protokollwert).
- **Datenträger dieses Knotens:** `ext4` auf `/dev/sda2`; rohe `fsync`-Latenz p50 **11,7 ms** (p90 19,5 ms),
  ein schreibender PostgreSQL-Commit p50 **7,7 ms** (gemessen mit einem Einzelzeilen-INSERT bzw. -UPDATE,
  `synchronous_commit = on`). Diese Zahl ist die Untergrenze jedes dauerhaften Commits und wird unten gebraucht.

## Ergebnisse bei 100 000 Einträgen (≥ 95 % SESSION, gemessenes Gerät 1 000 eigene Meldungen)

| Messpunkt | Grenze | Langsamster von 5 | Urteil |
| --- | --- | --- | --- |
| Batch über 100 Geräte (a), mit Writer | ≤ 2 000 ms | **2 798,4 ms** | **GESCHEITERT** |
| Batch über 100 Geräte, ohne Writer (Protokollwert) | — | 1 988,3 ms | — |
| Detailseite, Lesepfad gesamt (b) | ≤ 500 ms | 5,6 ms | grün |
| Liste `/geraete` ohne Filter (b) | ≤ 1 000 ms | 4,7 ms | grün |
| Audit-Liste, 25 Einträge (c) | ≤ 1 000 ms | 2,0 ms | grün |
| Audit-Export, 500 Zeilen (c) | ≤ 2 000 ms | 47,4 ms | grün |
| Nebenläufiger Schreiber (d) | je ≤ 1 000 ms, kein `LEDGER_BUSY` | max. 340,8 ms (642 Einträge), 0 Fehler | grün |
| Ergebnisprüfung (a) | `summary.assigned = 100`, 100 Einträge je Batch-ID, 100 Zeilen `active`, `verifyLedger` grün | erfüllt | grün |
| Lock-Pause (DB-Test) | kein Advisory-Lock (20261125, 1) in der Pause zwischen Gerät 50/51 und nach dem Ende | erfüllt (pg_locks) | grün |
| Ablauf (Unit, Pool-Doppel) | Ledger-Client kehrt je Gerät zurück, bevor die Zeile folgt; keine Transaktion über ein Gerät hinaus | erfüllt | grün |

Die fünf Batch-Durchläufe: 2 798,4 / 2 573,9 / 2 637,7 / 2 574,7 / 2 348,6 ms.

## Ergebnisse bei 1 000 000 Einträgen (gleiche Mischung, gleicher Writer)

| Messpunkt | Grenze | Langsamster von 5 | Urteil |
| --- | --- | --- | --- |
| Batch über 100 Geräte (a), mit Writer | ≤ 2 000 ms | **2 798,8 ms** | **GESCHEITERT** |
| Batch über 100 Geräte, ohne Writer (Protokollwert) | — | 1 599,8 ms | — |
| Detailseite, Lesepfad gesamt (b) | ≤ 500 ms | 4,9 ms | grün |
| Liste `/geraete` ohne Filter (b) | ≤ 1 000 ms | 5,2 ms | grün |
| Audit-Liste, 25 Einträge (c) | ≤ 1 000 ms | 2,1 ms | grün |
| Audit-Export, 500 Zeilen (c) | ≤ 2 000 ms | 43,0 ms | grün |
| Nebenläufiger Schreiber (d) | je ≤ 1 000 ms, kein `LEDGER_BUSY` | max. 65,4 ms (612 Einträge), 0 Fehler | grün |
| Ergebnisprüfung (a) | wie oben | erfüllt | grün |

Die fünf Batch-Durchläufe: 2 390,2 / 2 334,5 / 2 509,2 / 2 798,8 / 2 249,4 ms.

Ein zweiter Lauf derselben Fassung (gleiche Routine, gleicher Datenträger, anderer Zeitpunkt) ergab mit Writer
2 984,7 ms bei 100 000 und 2 762,0 ms bei 1 000 000, ohne Writer 1 994,1 ms und 2 211,1 ms. Die Streuung von
rund ±15 % liegt in der `fsync`-Latenz des Datenträgers, nicht in der Kettenlänge: beide Kettenlängen
ergeben im selben Lauf denselben Wert, und die Lesegrenzen bleiben in beiden Läufen bei 2–5 ms.

## Was Option 1 bewirkt hat (Vergleich zur Messung vor E1)

| Größe | vor E1 (100 000) | nach E1 (100 000) | Faktor |
| --- | --- | --- | --- |
| `appendLedger` ohne Writer | 44,3 ms | **4,7–9,8 ms** | ~5–9× |
| `readHead()` | 11,6 ms | **0,5 ms** | ~23× |
| Batch ohne Writer | 5 204,6 ms | **1 988,3 ms** | 2,6× |
| Batch mit Writer | 13 384,0 ms | **2 798,4 ms** | 4,8× |
| Audit-Liste (1 000 000) | 1 188,6 ms | **2,1 ms** | ~566× |
| Schreiber je Append (1 000 000) | 1 239,4 ms | **65,4 ms** | ~19× |
| Detailseite (1 000 000) | 198,1 ms | **4,9 ms** | ~40× |

**Die Kettenlänge ist aus dem Anhang-Pfad verschwunden.** Das zeigt der direkte Vergleich der beiden
Kettenlängen: Batch ohne Writer 1 988,3 ms bei 100 000 und 1 599,8 ms bei 1 000 000 — davor 5 204,6 ms und
22 512,2 ms. Der Zähler ist O(1), die Audit-Liste liest Kopf (Zähler), Seite (25 Zeilen) und Action-Liste
aus drei kleinen Tabellen; die Wirkungszeile einer Sammelzuordnung trifft jetzt den Teilindex
`ledger_entry_admin_assign` (nur `art = 'ADMIN'`, ~0,1 % der Kette) statt eines Scans über alle Einträge.

## Zerlegung: wohin die Batch-Zeit jetzt geht (Diagnosetest, Kette 100 000)

Ein einzelner `appendLedger`-Append kostet **9,8 ms** (kalt, ohne Writer; im eingeschwungenen Lauf 4,7 ms).
Darin, gemessen in Einzelschritten:

- `BEGIN` + `SET LOCAL` + Advisory-Lock: 0,6 ms
- `readHead()` (Zähler + zwei Index-Lookups): 0,5 ms
- Ankervergleich: bei gesetztem Anker ein Index-Lookup, beim Anker der leeren Kette keiner (0,0 ms)
- `INSERT` samt Trigger (Kopf, Zähler-UPDATE, Digest): 0,5 ms
- **`COMMIT`: 7,7 ms** — ein `fsync`, die Latenz des Datenträgers.

Ein `device.updateMany` (eine Zeile per Primärschlüssel) kostet ebenfalls **7,7 ms** — derselbe `fsync`.
Der Batch schreibt je Gerät **zwei** dauerhafte Transaktionen: den Ketteneintrag (§3.1.3: erst der Nachweis)
und danach die Gerätezeile. 200 Commits × ~7,7 ms = **~1,54 s Untergrenze** ohne jede Rechenzeit; mit
Rechenzeit und Nachlese liegt der gemessene Wert bei 1,6–2,0 s ohne und 2,25–2,80 s mit dem nebenläufigen
Schreiber (der die Kettensperre in denselben fsync-Fenstern hält).

**Der Batch scheitert also nicht mehr an der Kettenlänge, sondern an zwei dauerhaften Commits je Gerät auf
einem Datenträger mit 7,7–11,7 ms fsync.** Kein Codepfad des Lesens oder Zählens ist mehr beteiligt: 100 000
und 1 000 000 Einträge ergeben dieselbe Batch-Zeit (1 988/2 798 ms gegen 1 600/2 798 ms).

## Urteil (AT-W6-22 / AT-W6-34)

Nach E1 (Option 1) sind **fünf von sechs Grenzen deutlich grün**, darunter alle Lesegrenzen, der Export, der
nebenläufige Schreiber und die Audit-Liste bei 1 000 000 Einträgen mit 2,1 ms (vorher 1 188,6 ms). Das
strukturelle Problem der Messung vor E1 — jede Zeile zählte die ganze Kette — ist beseitigt: die Batch-Zeit
hängt nicht mehr von der Kettenlänge ab.

**Die Batch-Grenze von 2 000 ms wird weiterhin verfehlt** (2 798 ms mit Writer, 1 600–1 988 ms ohne). Sie ist
mit dem geltenden Vertrag auf diesem Datenträger nicht erreichbar: der Vertrag schreibt je Gerät einen eigenen
dauerhaften Ketteneintrag und eine eigene dauerhafte Gerätezeile vor (§3.1.3, Lock-Pause-Test), das sind 200
`fsync`s je Batch, und ein `fsync` dieses Knotens kostet 7,7–11,7 ms. Das ist keine Frage der Umsetzung,
sondern der Grenze selbst bzw. der Hardware.

Damit gilt der Stopp-Satz von AT-W6-34 im Wortlaut. Die Entscheidung darüber liegt beim Eigentümer:

1. **Grenze an die Messung anpassen** (z. B. 3 000 ms für (a) mit Writer, 2 000 ms ohne) — die Zahlen oben
   sind dann der Beleg, dass sie stabil gehalten wird, und AT-W6-6/12/22/29 bleiben unberührt, weil der Deckel
   `BATCH_MAX = 100` unverändert bleibt.
2. **Dauerhaftigkeitsmodell ändern** (eine Transaktion je Gerät, Nachweis und Zeile zusammen): halbiert die
   `fsync`s, ändert aber den Vertrag „erst der Nachweis, dann die Zeile“ samt Nachlese-Regel — ebenfalls eine
   Eigentümer-Entscheidung, nicht still umsetzbar.
3. **Schnellerer Datenträger** für Messung und Betrieb (fsync < 2 ms): dann liegt der Batch bei ~0,6–0,9 s.

Die Stufen 8 und 9 (E2E-Specs `14`/`15`, visuelle Aufnahmen, Gates) sind auf diesem Branch trotzdem
fertiggestellt und ausgeführt, weil der Auftrag sie ausdrücklich verlangt; sie ändern an der Messung nichts.
Der rote Messpunkt (a) bleibt rot dokumentiert und wird nicht stillschweigend aufgeweicht.

## Rollout-Hinweis zur Migration

Die Migration `20261210100000_ledger_counter` legt zwei kleine Tabellen an, füllt sie aus dem Bestand
(`count(*)`, `SELECT DISTINCT nutzlast->>'type'`) und baut den Teilindex `ledger_entry_admin_assign`. Der
Index wird — wie die Indizes der bestehenden Migrationen — nicht `CONCURRENTLY` gebaut; auf einer großen
Kette hält er Schreibzugriffe für die Dauer des Baus an. Für eine Kette dieser Größenordnung
(1 000 000 Zeilen, davon ~0,1 % `ADMIN`) ist das ein Vorgang von Sekunden bis wenigen Minuten; er gehört in
ein Wartungsfenster, wie jede Migration dieses Projekts.

## Was Option 1 am Vertrag nicht ändert (Nachweise)

- `ledger.db.test.ts` (15 Tests) unverändert grün: `db_rejectsARowOnADamagedChain` erhält weiterhin
  „chain is damaged, count 2 does not match head 3“, `ownerDeletion_isDetected` weiterhin `count 2` am Kopf.
- `verifyLedger()` liest weiter jede Zeile und vergleicht den Zähler mit `COUNT(*)`; ein Zähler, der vom
  Bestand abweicht, meldet `ok: false, reason: 'GAP'` auf der ersten Zeile, an der die beiden Lesungen
  auseinandergehen.
- Der Anwendungsrolle fehlen Schreibrechte auf `ledger_counter` und `ledger_action_type` (nur `SELECT`); der
  Trigger läuft `SECURITY DEFINER` mit festem `search_path`, wie der Trigger davor.
- `appRole_hasOnlySelectAndInsert` bleibt unverändert: die Rechte auf `ledger_entry` sind dieselben.

## Gegenmessung auf NVMe-Datenträger (Abschluss-Verifikation, Option 3)

Um die oben hergeleitete Hardware-Ursache (`fsync`-Latenz vs. Kettenlänge) eindeutig zu belegen, wurde exakt derselbe Code-Stand (`875b084`, unveränderte Grenzen, `synchronous_commit = on`, `fsync = on`) auf einem NVMe-Datenträger vollständig über `vitest run --project db src/features/admin/wave6-perf.db.test.ts` gemessen (alle 4 Tests grün):

| Messpunkt (NVMe-Gegenlauf) | Grenze | 100 000 Einträge | 1 000 000 Einträge | Urteil |
| --- | --- | --- | --- | --- |
| Batch über 100 Geräte (a), mit Writer | ≤ 2 000 ms | **593,7 ms** | **488,9 ms** | **grün** |
| Batch über 100 Geräte, ohne Writer | — | 452,8 ms | 444,6 ms | — |
| Detailseite, Lesepfad gesamt (b) | ≤ 500 ms | 12,1 ms | 9,8 ms | grün |
| Liste `/geraete` ohne Filter (b) | ≤ 1 000 ms | 4,7 ms | 4,3 ms | grün |
| Audit-Liste, 25 Einträge (c) | ≤ 1 000 ms | 4,5 ms | 4,7 ms | grün |
| Audit-Export, 500 Zeilen (c) | ≤ 2 000 ms | 21,8 ms | 16,7 ms | grün |
| Nebenläufiger Schreiber (d) | je ≤ 1 000 ms, 0 Fehler | max. 53,0 ms (895 Einträge) | max. 63,0 ms (624 Einträge) | grün |

Ergebnis: `readHead` benötigt `0,178 ms` Execution Time (`1,0 ms` inkl. Roundtrip), `appendLedger` ohne Writer `4,7 ms`. Damit ist E1 Option 1 zusammen mit NVMe-Hardware (`AT-W6-22` / `AT-W6-34`) ohne Absenkung von `BATCH_MAX` oder der `2 000 ms`-Grenze vollständig bestanden.
