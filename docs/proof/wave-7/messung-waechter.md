# Wave 7 — Wächter-Messprotokoll (AT-W7-28)

Datum: 2026-12-10 · Branch: `fleet/job-mxhkn32g-647878`
Datei: `console/src/features/devices/unassign-perf.db.test.ts` (Seeding, Messung, beide Gates).

**Frage des Gates:** Hängt die Suche des Kettenwächters (`deviceHasConnectionEvidence`,
`src/features/devices/unassignRule.ts`) von der Länge der Protokollkette ab? Der Wächter liest
klauselgleich zur Sicht `verbindung` (§4.2), ob für das Geräte-Tripel (RustDesk-ID, Geräte-UUID,
Zone) ein `connection`-Eintrag mit Paar aus `new`/`close` und `conn_id` in der Kette steht. Ohne
passenden Index wäre das ein Scan über die ganze Kette je Rücknahme; mit dem Teilindex
`ledger_entry_connection` (nur `art = 'SESSION'`, die Verbindungsklausel der Nutzlast) bleibt die
Suche konstant.

## Umgebung

- Throwaway-PostgreSQL der DB-Tests (embedded-postgres, Port 54329), Migrationen wie im Rollout,
  auf dem NVMe-Datenträger dieses Knotens (wie die Wave-6-Gegenmessung).
- Kette mit echten SHA-256-Hashes geseedet (`entryHash`), `VACUUM ANALYZE` nach dem Seed;
  Mischung ≥ 95 % `SESSION`, davon 20 % Verbindungs-Einträge (Paare aus `new`/`close` mit
  `conn_id`), der Rest Heartbeats, Datei- und Alarm-Meldungen wie im echten Meldebau.
- **Worst-Case-Gerät:** ein zugeordnetes, freigegebenes Gerät **ohne** eigenen
  Verbindungs-Eintrag — der Wächter muss die Negative des Index für sein Tripel belegen; seine
  Zeile liegt am Ende der Kette.
- **Kontrollgerät:** gleicher Schritt für ein Gerät, dessen einziger Verbindungs-Eintrag am
  **Kopf** der Kette steht (best case).
- „Ganzer Schritt“ ist der Endnutzer-Vorgang `unassignDeviceTenant`: Wächter, Ketteneintrag
  (`device_unassign`) und das bedingte Update der Gerätezeile, inklusive Dauerhaftigkeit.
- Log-Zeilen der Messung tragen das Präfix `[unassign-perf]`; Gültigkeit der Kette nach jedem
  Gate durch `verifyLedger` belegt.

## Ergebnisse

| Messpunkt | Grenze | 100 000 Einträge | 1 000 000 Einträge | Urteil |
| --- | --- | --- | --- | --- |
| Wächter-Suche, Worst-Case-Gerät (ohne Nachweis) | ≤ 300 ms / ≤ 800 ms | **0,7 ms** | **0,8 ms** | grün |
| Wächter-Suche, Kontrollgerät (Eintrag am Kopf) | — | 0,6 ms | 0,6 ms | — |
| Ganzer Schritt (Wächter + Eintrag + Zeile) | Interaktion mit Warteanzeige | 152 ms | 145,5 ms | grün |

Die Kettenlänge ist aus der Wächter-Suche verschwunden: 0,7 ms bei 100 000 gegen 0,8 ms bei
1 000 000 Einträgen ist Rauschen, kein Wachstum. Der ganze Schritt bleibt bei beiden Längen im
selben Bereich (~150 ms); sein Anteil ist der dauerhafte Commit des Eintrags und der Zeile, nicht
die Suche.

## Reproduktion

```
npx vitest run --project db src/features/devices/unassign-perf.db.test.ts -t gate_theGuardAt100000Entries
npx vitest run --project db src/features/devices/unassign-perf.db.test.ts -t gate_theGuardAt1000000Entries
```

Beide Gates sind Teil von `npm run test:db`; die Grenzen (300 ms bei 100 000, 800 ms bei
1 000 000) stehen als Zusicherungen im Test und lassen ein Überschreiten nicht durchgehen.
