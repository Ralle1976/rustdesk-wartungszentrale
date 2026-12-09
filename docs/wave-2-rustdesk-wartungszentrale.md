# Wave 2 — RustDesk Wartungszentrale (Handover an Wave 3)

Fleet-Job `job-mxfzsa9u-467646`, Branch `fleet/job-mxfzsa9u-467646`, Stand 2026-12-09.

## Was Wave 2 geliefert hat

- **Notfall-CLI vervollständigt** (Ausfallplan Fall 1 und Fall 4 ohne Weboberfläche
  bedienbar): `device lock`/`device unlock` (RustDesk-ID + UUID-Anfang, gleiche
  Ledger-Typen und Ablehnungsregeln wie die Geräteseite), `person list`,
  `person lock`/`person unlock`/`person passkey-reset` (nutzen unverändert die
  Carrier-Regeln der Benutzerseite).
- **Fix „Freischalten ohne Sackgasse“**: ein gesperrtes Konto ohne Schlüssel und
  SSO-Verknüpfung konnte nicht wieder freigeschaltet werden, obwohl die Meldung
  zum Passkey-Reset riet — die Prüfung zählte das offene Einrichtungswort nicht
  mit. Fix in beiden Pfaden (`features/persons/admin.ts` Carrier-Weg und
  `features/admin/users.ts` Web-Weg); Begründung der Regel steht als Kommentar
  bei `waysBack`. Register-Typen: `device_enable`/`device_disable`/`person_enable`
  /`person_disable`/`passkey_reset` (bestehend, unverändert).
- **Doku**: USAGE-Absatz in `src/cli/main.ts`, Ausfallplan Fall 1/Fall 4 mit den
  CLI-Aufrufen, CHANGELOG `[Unreleased]`.
- **Nachweise**: tsc clean, lint 0 Fehler (3 Alt-Warnungen in sign-in/sign-out),
  Gesamtsuite 85 Dateien / 604 Tests grün, davon 3 neue DB-Tests in
  `console/tests/db/notfall-cli.db.test.ts` (Gerät sperren/freigeben inkl.
  Mehrdeutigkeits- und Tenant-Refusen; Konto sperren/passkey-reset/unlock mit
  Deadlock-Nachweis; Usage-Fehler). Zero-Leak-Scan über Diff + neue Datei: sauber.

## Restlücken für Wave 3

1. **`features/admin/users.ts` 356 Zeilen** — File-Size-Governance (>300 =
   Refactor-Signal). Kandidat: SSO-Link-Serialisierung (`AdminSsoLink`,
   `parseGroupsJson`) in ein eigenes Modul ziehen, damit die Datei wieder unter
   300 kommt. Nicht ans Dashboard-Schema rühren, nur Auslagerung.
2. **Geräte-Lookup doppelt**: `assignDevice` und `setDeviceState` in
   `features/devices/admin.ts` bauen beide denselben „RustDesk-ID + UUID-Anfang,
   eindeutig machen“-Block. Gemeinsamer Helper (z. B. `deviceByPrefix`) spart
   ~30 Zeilen und hält die Fehlermeldungen an einer Stelle.
3. **CLI-Rauchtest im Deploy-Stack**: die neuen DB-Tests laufen gegen Embedded
   Postgres; ein `docker compose run --rm cli npm run cli -- person list` im
   `deploy/console-stack` (nur lokal, kein Publish) würde die Paketstruktur im
   Container gegen die neuen Befehle verifizieren.
4. **Roadmap weiter offen**: nach Merge → v1.0.2 Tag/Release nach Tangos Go
   (waiting_go); Upstream-Patch #17131 bleibt waiting_go.
5. **Beobachtung, kein Bug**: `device lock` lässt sich auch auf „pending“-Geräten
   anwenden (nur das Freigeben verlangt einen Kunden). Bewusst so gebaut
   (Sperren ist der konservative Akt), falls das mal anders gewünscht ist.
