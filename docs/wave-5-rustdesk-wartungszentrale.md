# Wave 5 — RustDesk Wartungszentrale (Handover an Wave 6)

Fleet-Job `job-mxgojlsz-159042`, Branch `fleet/job-mxgojlsz-159042`, Stand 2026-12-09.
Grundlage: `docs/wave-4-rustdesk-wartungszentrale.md` (§ „Ehrliche Restlücken für
Wave 5“) und `docs/wave-4-abnahme-cross-audit.md`.
Stage 4 (Abnahme/Cross-Audit): Job `job-mxgquljn-6c16ac`, Branch `fleet/job-mxgquljn-6c16ac`.
Stage 5 (Zero-Leak, PR-Bereitschaft, Kundenlücken): Job `job-mxgs9sfu-8b3fbb`,
Branch `fleet/job-mxgs9sfu-8b3fbb` (siehe §7–§10).

## Ziel dieser Welle

Die drei offenen Punkte der Wave-4-Liste schließen, jeder als verifizierter
Funktions-Fix statt als Doku-Nachtrag:

1. Einrichtungswort nimmt die Personensperre (Sicherheitsfenster).
2. `users-panel.tsx` unter der 300er-Marke (Zeilen-Block als eigene Komponente).
3. View `verbindung` messen, dann entscheiden (EXPLAIN ANALYZE, 50 000 Meldungen).

## 1. Einrichtungswort unter der Personensperre (Funktions-Fix)

**Vorher:** `finishSetup` prüfte Person und Wort vor der Transaktion, speicherte
den Schlüssel und öffnete die Sitzung ohne die Sperre, die Entziehung,
Wiederherstellung, SSO-Callback, Sperren/Freischalten, Passkey-Reset und
Passkey-Anmeldung längst nehmen. Eine Sperre, die in dem Fenster abschloss,
hinterließ einen Schlüssel und eine **wertlose** Sitzung für ein gesperrtes
Konto (jede Anfrage lehnt eine nicht aktive Person ab; die Sitzung stand bis
zum Idle-Ablauf in der Liste).

**Jetzt** (`console/src/features/auth/setup.ts`,
`console/src/features/persons/register.ts`):

- Die Einlösung läuft in **einer** interaktiven Transaktion: Personensperre
  (`persons/lock.ts`, Schlüssel `sso-link:<person>`, `lock_timeout` 5 s),
  Person und Wort darunter **erneut** gelesen, `registerKey` (Schlüssel,
  Wort-Verbrauch, `invited → active` bedingt) und `openSession` im selben Zug.
  Die Sperre hängt an der Transaktion, nicht an einer Pool-Verbindung.
- `registerPasskey` (Werkzeug/Test ohne Sitzung) und `registerKey` sind
  getrennt: die gemeinsame Änderung liegt in `registerKey`, der Aufrufer
  bestimmt die Transaktion. Der Ledger-Append bleibt am Ketten-Pool, damit ein
  abgewiesener Versuch in der Kette steht.
- **Zusätzlich geschlossen:** Ein zweites Rennen um dasselbe Wort trifft unter
  der Sperre auf ein verbrauchtes Wort und bekommt jetzt die übliche Absage
  („Dieses Wort ist unbekannt, schon benutzt oder abgelaufen.“) statt eines
  generischen 503 aus `handle()`.
- **Nach der Cross-Audit-Nachbesserung (Stage 4):** Auch die Rollenregel wird
  unter der Sperre mit der **aktuellen** Rolle entschieden. Vorher wertete
  `acceptedKey` die Rolle vor der Sperre aus; eine Beförderung (z. B.
  Techniker → Admin), die während der Einlösung abschloss, konnte einen
  nicht gebundenen Schlüssel durchlassen, den die neue Rolle bei
  eingeschaltetem `REQUIRE_HARDWARE_KEY` verweigert. Jetzt gilt unter der
  Sperre dieselbe Entscheidung wie bei Anmeldung und Bestätigung; im
  Ausnahmefall (Regel aus) wird der Ketteneintrag dort geschrieben.

**Nachweis:** `console/src/features/auth/setupLock.db.test.ts`, sechs DB-Tests:

| Test | Prüft |
| --- | --- |
| `waitsForTheLockOfThePersonToFinishTheSetup` | Warte-Nachweis an derselben Sperre (`pg_locks`), danach Sitzung + Schlüssel + verbrauchtes Wort + aktive Person |
| `leavesNoSessionWhenThePersonIsLockedWhileTheSetupWaits` | Sperre gewinnt: Absage mit Wort-Text, kein Schlüssel, keine Sitzung, Wort unverbraucht |
| `usesTheWordOnceWhenTwoSetupsMeetAtTheSameLock` | genau eine Sitzung, eine Absage mit Wort-Text |
| `runsTheSetupThroughOneChainConnection` | Ketten-Pool mit genau einer Verbindung |
| `takesTheSetupSessionWithALockThatComesRightAfterIt` | Sperre danach beendet die Sitzung, `sessions_ended = 1`, Kette trägt `passkey_add` + `person_enable` (kein Ordnungsanspruch; die Absage bei gewinnender Sperre ist der Fenster-Test) |
| `decidesTheRuleOfTheRoleUnderTheLockWhenAPromotionWaits` | Beförderung während der Einlösung: die Rolle unter der Sperre verweigert den nicht gebundenen Schlüssel (`HARDWARE_KEY_NEEDED`), bevor er gespeichert wird |

**Falsifikation:** Mit entfernter `lockPerson`-Zeile scheitern 3 von 6 Tests
(Warte-Nachweis, beide Wettlauf-Richtungen); ohne die Rollenprüfung unter der
Sperre scheitert der sechste. Danach wieder grün.

## 1b. Passkey-Reset zieht offene Einrichtungsworte ein (zweiter Funktions-Fix)

Die unabhängige Review fand im selben Pfad eine Lücke, die älter ist als diese
Welle: `resetUserPasskeys` entzog die Schlüssel, ließ aber ein früher
ausgegebenes, unbenutztes Einrichtungswort **einlösbar**. Wer es hielt, konnte
nach dem Reset einen neuen Schlüssel registrieren — genau das, was ein Reset
verhindern soll. Die CLI-Variante `person passkey-reset`
(`persons/admin.ts`) nahm zudem **gar keine** Personensperre.

**Jetzt:** Beide Reset-Wege laufen in einer Transaktion unter der
Personensperre, zählen die Schlüssel darunter und ziehen offene Worte mit den
Schlüsseln ein. Eingezogen wird über `used_at` und nicht `expires_at`: eine
Einlösung, die ihr `now` vor dem Reset gelesen hat, würde ein auf `now`
gesetztes Ablaufdatum sonst noch als gültig lesen. Das neue Wort entsteht
danach und bleibt offen.

**Nachweis:** `console/src/features/auth/setupReset.db.test.ts`, drei DB-Tests:
Einlösung begonnen → Reset (Konsole) → Absage ohne Schlüssel/Sitzung;
dasselbe über die CLI; die CLI wartet nachweislich auf dieselbe Sperre
(`pg_locks`). **Falsifikation:** ohne die Einziehung scheitert der
jeweilige Einziehungs-Test, ohne die CLI-Sperre der Warte-Test — je einzeln
geprüft, danach wieder grün.

## 2. `users-panel.tsx` aufgeteilt

Der Zeilen-Block der Benutzerliste ist als `console/src/app/benutzer/users-row.tsx`
ausgezogen (eigene Komponente mit denselben Props, `Confirming`-Typ wandert mit).
`users-panel.tsx` 381 → 259 Zeilen, `users-row.tsx` 150 Zeilen; keine
Verhaltensänderung, keine neue Abhängigkeit. `users-labels.test.ts` bleibt grün.

## 3. View `verbindung`: gemessen, dann entschieden

Messung mit `EXPLAIN (ANALYZE, BUFFERS)` auf 50 000 Verbindungsmeldungen
(25 000 Sitzungen, 500 Geräte, eingebettetes PostgreSQL 17.12), Query wie
`listConnections()` sie stellt:

| Fall | vorher | nachher |
| --- | --- | --- |
| eine RustDesk-ID (Geräteansicht), Seite 1 | 47,3 ms (Index der Kette, 49 900 Zeilen weggefiltert) | **1,0 ms** (Index in Partitionsordnung) |
| alle Geräte, Seite 1 | 437,5 ms, externe Sortierung 13,4 MB auf Platte | 437,7 ms im selben Plan; mit erzwungener Indexordnung 390 ms ohne Disk-Spill |
| `count(*)` über die Sicht | 264 ms | 264 ms |

**Entscheidung:** keine materialisierte Sicht (bräuchte Refresh-Strategie und
bräche Read-your-writes auf einer nur anhängenden Kette), sondern ein zweiter
partieller Index in der Reihenfolge der Fenster-Partition
(`prisma/migrations/20261209120000_verbindung_ordnung/migration.sql`):
`(id, uuid, conn_id, zone, seq) WHERE art = 'SESSION' AND type = 'connection'`.
Der alte Index bleibt (er hält genau die Zeilen der Sicht und trägt die
ungefilterte Seite). Die Sicht selbst bleibt unverändert. Regressionsschutz:
`connections.db.test.ts` prüft die Indexdefinition (nicht den Plan — bei
kleinen Tabellen wählt der Planer anders).

**Ehrlich:** Die ungefilterte erste Seite bleibt bei ~440 ms, weil die
Auswertung des Fensters über alle Meldungen selbst ~300 ms kostet; erst eine
Änderung an der Sicht (z. B. Materialisierung) würde das ändern, und die ist
nach Messung und Read-your-writes-Anforderung bewusst verworfen. Bei
50 000 Meldungen ist die Geräteansicht — der reale Bedienweg — jetzt eine
Indexsuche.

**Stage-4-Nachmessung (unabhängig, 2026-12-10):** 1,42 ms für die Geräteansicht
(Index `ledger_entry_connection_ordnung`, 100 Zeilen) und 446,7 ms ungefiltert
(alter Index, externer Merge 20 MB) — dieselbe Größenordnung wie oben. Details
in `docs/wave-5-abnahme-cross-audit.md` §4.

## 4. Nachweise

- `tsc --noEmit`: sauber.
- `eslint .`: 0 Fehler, 3 Alt-Warnungen (`window.location` in
  `register.tsx`, `sign-in.tsx`, `sign-out.tsx`) — unverändert aus Wave 4.
- Unit: **69 Dateien / 480 Tests grün**.
- DB: **27 Dateien / 183 Tests grün** (vorher 25/173; +6 Setup-Sperre inkl.
  Rollenregel, +3 Reset-Einziehung/CLI-Sperre, +1 Index).
- Zeilen: `setup.ts` 84, `register.ts` 82, `users-panel.tsx` 259,
  `users-row.tsx` 150, `setupLock.db.test.ts` 261, `setupReset.db.test.ts` 193,
  `persons/admin.ts` 179, `admin/userState.ts` 155 — alle unter 300.
- Zero-Leak: Diff-Scan auf Secrets, absolute Pfade, private IPs/Hostnamen,
  KI-Artefakte (unten im Bericht des Jobs).

## 5. Ehrliche Restlücken für Wave 6

1. **Audit-Export-Zusammenfassung** (ein Eintrag je Sitzung statt je Meldung)
   bleibt optional; der Sitzungs-Export deckt den Nachweis.
2. **Ungefilterte Verbindungsseite** bleibt bei ~440 ms pro 50 000 Meldungen
   (Fenster selbst). Wer sie senken will, braucht eine andere Sicht-Form
   (z. B. inkrementell gepflegte Tabelle), keine weitere Index-Idee.
3. **Release-Gates unverändert:** v1.0.1/v1.0.2 Tag & Release und
   Upstream-Patch #17131 bleiben `waiting_go`. Diese Welle hat nichts
   deployed und nichts veröffentlicht.
4. **Zweitmeinung:** Die Umsetzung prüfte ein separater Reviewer-Agent mit
   eigenem Kontext (gleiche Modellfamilie): erstes Urteil „nicht merge-ready“
   wegen des Reset-Findings — behoben, mit DB-Tests und Falsifikation belegt;
   Nachprüfung **merge-ready**. Die Stage-4-Abnahme holte zusätzlich ein
   Cross-Family-Gegen-Audit über `subq-savant-1.4` (11 Dateien, Modell B ≠ A)
   ein; es fand die Rollenregel-Lücke vor der Sperre, die in dieser Abnahme
   behoben und falsifizierbar getestet wurde. Siehe
   `docs/wave-5-abnahme-cross-audit.md` §3 und §5.

## 6. Was diese Welle nicht ist

Kein Deploy, kein Tag, kein Merge nach `main`, keine Änderung an der
Sicht-Definition, kein neues Datenfeld, keine Aufweichung der Sperre.

## 7. Stage 5 — Gerätebestand als Datei (dritter Funktions-Fix dieser Welle)

**Die Kundenlücke:** Der Sitzungs-Nachweis war exportierbar, der Gerätebestand
nicht. Genau ihn braucht der Wartungsbetrieb bei jeder Übergabe: die Liste der
betreuten Geräte für den Kunden, die Inventur zum Vertrag, der Abgleich nach
einem Rollout. Bis hierher blieb dafür nur ein Screenshot der Tabelle oder ein
Blick in die Datenbank — für einen Nachweis zu wenig.

**Vorher:** `/geraete` filterte (Suche, Zone, Status) nur auf dem Bildschirm;
die Seite hatte keinen Weg, den gefilterten Bestand als Datei herauszugeben.

**Jetzt:**

- **Eine Filterregel für Liste und Datei** (`console/src/features/devices/deviceList.ts`):
  Suche über Hostname, RustDesk-ID, Mandant, Betriebssystem, Benutzer, Zone
  und Geräte-UUID (ohne Groß-/Kleinschreibung), Zone und Zustand wie die Pille
  der Liste, dazu `statusWord` und `deviceZoneLabel`. Die Liste auf dem
  Bildschirm und der Export lesen dieselbe Funktion; die frühere Kopie der
  Filterlogik in `devices-panel.tsx` ist ersetzt.
- **Export** (`console/src/features/devices/deviceExport.ts`): CSV (BOM für
  Excel, deutsche Spalten) und JSON (nennt, wer las, und welcher Ketteneintrag
  ihn deckt). Je Gerät RustDesk-ID, Hostname, Zone, Mandant, Zustand, letzter
  Heartbeat, Erstkontakt, Betriebssystem, RustDesk-Version, Benutzer, CPU,
  Arbeitsspeicher, Geräte-UUID, „ja“ bei geänderter Adresse. Nicht gemeldete
  Felder bleiben leer; Zellen mit Formelbeginn werden entschärft
  (`lib/csv.ts`).
- **Route** `POST /api/admin/devices/export` für Eigentümer, Admins und die
  Auditor-Rolle mit Export (`mayExportAudit`); Techniker und die Auditor-Rolle
  ohne Export bekommen 403, ohne dass ein Eintrag entsteht.
- **Kettennachweis:** jeder Export schreibt ADMIN `device_export` mit Format,
  Zeilenzahl, Filter (Suche, Zone, Status) und Akteur. Die Audit-Seite nennt
  die Aktion „Gerätebestand exportiert“ samt Format, Zahl und Zone.
- **Oberfläche:** die beiden Knöpfe stehen nur den Export-Rollen im Kopf von
  `/geraete`; die Antwort nennt den Ketteneintrag. Das Mandanten-Formular ist
  als `devices-tenant-form.tsx` ausgezogen (eigener Zustand, eigene Antwort);
  `devices-panel.tsx` sinkt von 488 auf 443 Zeilen. Die Nachrichten-Zeile
  (`messageLine`) liegt jetzt für beide Seiten in
  `console/src/components/message-line.tsx`, statt je Seite kopiert zu werden.

**Nachweis:** `deviceList.test.ts` (5 Unit-Tests: Suche über alle Felder,
Zonen/Status-Kombinationen, Zustandswörter), `deviceExport.test.ts`
(5 Unit-Tests: BOM, Spalten, leere Felder, Adresszeichen, Quoting/Formel),
`deviceExport.db.test.ts` (5 DB-Tests: Rollen-Absage ohne Eintrag, CSV mit
Zeilen und Ketteneintrag, Filterwirkung im Inhalt und im Eintrag,
Adresswechsel, JSON mit Leser und Eintragsnummer), E2E
`13-geraete-export.spec.ts` (Knöpfe, Download-Dateiname, BOM und Zeilen der
Datei, JSON-Zählung, Audit-Aktion, Bilder 1440×900 und 390×844).

**Falsifikation (je einzeln geprüft, danach wieder grün):** Ohne die
Rollenprüfung scheitert `deviceExport_refusesTheRolesThatTakeNoFile`; ohne die
Filteranwendung scheitert `deviceExport_carriesTheFilterItWasReadWith`
(erwartet 1 Zeile, bekommt 2).

## 8. Zero-Leak-Gate und PR-Bereitschaft (Stage 5)

- **Zero-Leak:** `node scripts/zero-leak-check.mjs` über den Arbeitsbaum und
  den Wave-5-Diff. Geprüft: Secrets/Tokens, absolute lokale Pfade, private
  IPs und Hostnamen, KI-Artefakte. Ergebnis: `PASSED` mit 0 Befunden
  (Detail im Abschlussbericht des Jobs). Test-Fixtures nutzen weiterhin
  `203.0.113.0/24` und `.test`-Namen; `.env*` bleibt ignoriert.
- **Branch-Stand:** `fleet/job-mxgs9sfu-8b3fbb` baut auf
  `fleet/job-mxgquljn-6c16ac` (Stage 4) auf; dieser enthält `b071064`
  (Stage 3, `fleet/job-mxgojlsz-159042`) vollständig. Die ältere Etappe ist
  also enthalten, nicht parallel neu gebaut. Weitere `fleet/*`-Branches des
  Repos sind keine Etappen dieser Welle: `fleet/job-mxg8oqdl-5ac87d`,
  `fleet/job-mxg9xsey-83d078` und `fleet/job-mxfzsa9u-467646` liegen in der
  Stage-4-Historie (ahead 0); `fleet/job-mxf7a21w-c563f7` trägt genau einen
  Commit aus dem Kundenpaket-Strang (`2121cb3`, Adressen für die
  Client-Ausrollung, 2026-12-08), der weder in `main` noch in dieser Welle
  liegt — er bleibt bewusst außerhalb (Release-/Paket-Strang, nicht dieser
  Auftrag).
- **Gates:** `tsc --noEmit` sauber, `eslint .` 0 Fehler (3 unveränderte
  Alt-Warnungen), Unit **71 Dateien / 491 Tests**, DB **28 Dateien /
  188 Tests**, E2E **24 bestanden, 1 Showcase-Skip** (25 Tests), Build grün.
- **PR-Text (Vorschlag, kein Merge ausgeführt):** „Wave 5 — Personensperre
  beim Einrichtungswort und Passkey-Reset, Einziehen offener Worte,
  `users-panel`-Split, partieller Index für die Geräteansicht der View
  `verbindung` (47,3 ms → 1,0 ms) und Gerätebestand als CSV/JSON mit
  Kettennachweis auf `/geraete`. Alle Suiten grün, Zero-Leak bestanden,
  keine Migration außer dem additiven Index, kein Deploy, kein Tag.“
- **Release-Gates unverändert:** kein Live-Deploy, kein Tag, kein Merge nach
  `main`, kein Publish. `v1.0.1`/`v1.0.2` und Upstream-Patch #17131 bleiben
  `waiting_go`.

## 9. Post-Wave-Discovery für Wave 6 (Kunden- und Wettbewerbssicht)

Aus dem Vergleich mit RustDesk Server Pro, Tactical RMM, Action1, Atera und
ScreenConnect — und aus dem eigenen Bedienweg — bleiben diese Lücken. Jede ist
als Endnutzer-Funktion formuliert, nicht als Doku-Punkt, und ist ohne
Schema-Bruch machbar.

1. **Sammel-Aktion für wartende Geräte** (höchster Wert für den Rollout): Ein
   Kunde mit 50 Geräten ordnet heute jedes einzeln einem Mandanten zu. Eine
   Auswahl mehrerer wartender Geräte und **ein** Mandant für alle (Regeln wie
   `assignDeviceTenant`, je Gerät ein Ketteneintrag) spart den größten
   Bedienaufwand. Abnahme: Auswahl von n Geräten ergibt n Einträge und n
   freigegebene Geräte; ein Gerät einer fremden Zone bleibt abgewiesen.
2. **Geräte-Detailseite** (`/geraete/<id>`): Heartbeat-Verlauf,
   Adresswechsel, Sperr-/Freigabe-Einträge und die Sitzungen des Geräts an
   einer Stelle. Heute führt nur die Sitzungsliste dorthin. Abnahme: eine
   Seite je Gerät mit den letzten n Ketteneinträgen und den Sitzungen, ohne
   neue Tabelle (die Kette trägt alles).
3. **Benachrichtigung bei Offline und Adresswechsel** (Betrieb): Die
   Kennzahlen zeigen die Fälle, gemeldet wird niemand. Ein Webhook oder eine
   Mail bei „Gerät seit x offline“ und „Adresse geändert“ ist der nächste
   Schritt; er braucht einen Zustellweg (SMTP/Webhook) und eine
   Wiederholungsregel, also eine eigene kleine Welle. Abnahme: ein Wechsel
   erzeugt genau eine Meldung je Gerät und Zeitfenster, mit Ketteneintrag.
4. **Selbstbedienung für die eigene Person**: eigene Passkeys ansehen und
   einen zusätzlichen anlegen, eigene Sitzungen beenden — heute geht das nur
   über Admin/Reset. Das ist Sicherheits-UX und senkt Supportlast. Abnahme:
   eine angemeldete Person sieht ihre Schlüssel (ohne Geheimnisse) und beendet
   eine fremde eigene Sitzung; die Rollenregeln der Admin-Wege bleiben
   unberührt.
5. **Geplanter Monatsnachweis je Kunde** (Wettbewerb): der Geräte- und
   Sitzungs-Export existiert, muss aber geklickt werden. Ein monatlicher Lauf,
   der beide Dateien je Mandant ablegt und den Ketteneintrag nennt, macht die
   Wartung abrechenbar. Setzt Punkt 3 (Zustellweg) voraus.
6. **Code-Hygiene als Mitnahme:** `devices-panel.tsx` ist mit 444 Zeilen unter
   der Blockgrenze, aber über der 300er-Marke; der nächste Anlass (Punkt 1
   oder 2) sollte die Zeile als `devices-row.tsx` ausziehen, wie es
   `users-row.tsx` in dieser Welle zeigt.

## 10. Was diese Welle nicht ist (Nachtrag Stage 5)

Kein Deploy, kein Tag, kein Merge nach `main`, kein Publish, keine neue
Migration, kein neues Feld, keine Änderung an der Ketten-Semantik. Die
Geräte-Datei ist ein Lesevorgang mit Nachweis, keine Datenänderung.
