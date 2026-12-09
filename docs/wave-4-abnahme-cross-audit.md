# Wave-4-Abnahme, Cross-Audit und Backtrack-Prüfung

Fleet-Job `job-mxgkyuh3-4cbcd8`, Branch `fleet/job-mxgkyuh3-4cbcd8`, Stand
2026-12-09. Geprüfter Stand: `615e1ef` (Wave 4 aus
`fleet/job-mxgjdu1x-2a922f`) plus die Änderungen dieser Abnahme.

## 1. Was geprüft wurde

- Vollständige Build- und Test-Suite auf dem übernommenen Stand und nach den
  Änderungen dieser Abnahme.
- E2E-Smokes inklusive gerenderter Desktop-/Mobil-Nachweise; die Bilder wurden
  mit `read_file` angesehen (Desktop 1440, Telefon 390, jeweils mit Falz).
- Adversariales Gegen-Audit mit frischem Kontext und Ausführung der Suiten
  durch den Reviewer (§4).
- Zero-Leak-Gate über den Arbeitsbaum.
- Backtrack-Prüfung: jeder Befund ist als `local_patch`,
  `architectural_ripple` oder `phase_rollback` eingeordnet (§5).

## 2. Ergebnisse

**Baseline vor den Änderungen** (Stand `615e1ef`): `tsc --noEmit` sauber,
`eslint .` 0 Fehler / 3 Alt-Warnungen, Unit 479/479, DB 161/161 in 23 Dateien,
E2E 23 bestanden / 1 Showcase-Skip. Die Zahlen des Handovers stimmen.

**Nach den Änderungen:**

| Prüfung | Ergebnis |
| --- | --- |
| `tsc --noEmit` | 0 Fehler |
| `eslint .` | 0 Fehler, 3 unveränderte Alt-Warnungen (`window.location` in sign-in/sign-out/register) |
| Unit (`npm test`) | 479/479 in 69 Dateien |
| DB (`npm run test:db`) | **166/166 in 24 Dateien** (neu: `callbackLock.db.test.ts`, 5 Tests) |
| Build (`next build`, im E2E-Lauf) | erfolgreich |
| E2E (`playwright test`) | **23 bestanden, 1 Showcase-Skip** (24 Tests) |
| Zero-Leak (`scripts/zero-leak-check.mjs`) | bestanden, 0 Befunde (nach Entfernen des gitignorierten `console/test-results`) |
| Visual Proof | `docs/qa_visual_proof/wave4_sso_verknuepfung/` neu gerendert; Layout-Assertions (kein Überlauf, keine Überlappung, keine abgeschnittenen Wörter) bestanden |

Die E2E-Suite prüft die entzogene Zeile, die Rückfrage mit „Abbrechen“, die
Wiederherstellung, die Kettenreihenfolge, die Eigentümerzeile ohne Knopf, die
Sackgassen-Zeile mit Grund und den Auditor-403-Fall. Die Layout-Assertions
laufen auf jedem Screenshot-Pfad.

## 3. Der echte Produktfortschritt dieser Welle

### 3.1 Der Defekt

**Ein Domain-Login konnte eine gerade entzogene Verknüpfung passieren.** Das
war das im Wave-4-Review bewusst akzeptierte Restrisiko (Major 2): Der Callback
las die Verknüpfung als aktiv, eine gleichzeitige Entziehung setzte
`revoked_at`, beendete alle zu diesem Zeitpunkt sichtbaren Sitzungen und kehrte
zurück; erst danach öffnete der Callback seine Sitzung. Ergebnis: Der
Domänenweg blieb trotz Entziehung offen.

### 3.2 Was jetzt gilt

Entziehung, Wiederherstellung und Domain-Login laufen je in einer Transaktion,
die zuerst dieselbe Datenbank-Sperre auf die Person nimmt
(`console/src/features/persons/lock.ts`). Der Callback liest Verknüpfung und
Person **unter** der Sperre erneut (`console/src/features/sso/complete.ts`):

- Callback zuerst: Er öffnet die Sitzung noch in derselben Transaktion; eine
  wartende Entziehung zählt genau diese Sitzung und beendet sie
  (`sessionsEnded = 1`).
- Entziehung zuerst: Der Callback sieht `revoked_at` unter der Sperre und
  antwortet mit `sso_error=account_disabled`, Ledger `sso_login_denied` /
  `sso_revoked`, ohne Sitzung.

Drei weitere Punkte des Cross-Audits sind im selben Zug behoben:

1. **Wiederherstellen ist serialisiert und bedingt.** Es nimmt dieselbe Sperre
   und hebt nur den Zustand, den es gelesen hat (Vergleichs-Update auf
   `revoked_at`). Eine frische Entziehung kann nicht mehr still rückgängig
   gemacht werden; zwei gleichzeitige Wiederherstellungen ergeben genau einen
   Ketteneintrag und eine Wiederherstellung.
2. **Ein gesperrter Zugang bleibt gesperrt.** Der Callback schreibt den
   Personenzustand nicht mehr unbedingt auf `active`, sondern hebt nur eine
   Einladung (`invited → active`) und nur solange sie noch eingeladen ist. Die
   vollständige gemeinsame Sperre mit `changeUserState` bleibt Wave 5.
3. **Die Sperre kostet keine zweite Pool-Verbindung.** Sie hängt an der
   Transaktion des Logins (Interaktive Prisma-Transaktion), nicht an einer
   separat gehaltenen Verbindung; der Ledger-Append nutzt den freien
   Ketten-Pool. Der im Audit belegte Selbstblockade-Fall (10 gleichzeitige
   Logins, gehaltene Sperrverbindungen) ist damit beseitigt. Der Sperrschlüssel
   bleibt `sso-link:<id>` aus der ersten Fassung, damit ein Rolling Deploy
   zwischen alter und neuer Version dieselbe Sperre nimmt.

### 3.3 Program Design (vor der Umsetzung)

| Datei | Rolle |
| --- | --- |
| `console/src/features/persons/lock.ts` | `lockPerson(tx, personId)` – `SET LOCAL lock_timeout` + `pg_advisory_xact_lock(hashtext('sso-link:<id>'))` auf der Transaktion |
| `console/src/features/sso/complete.ts` | `completionResponse(token)`, `signInExistingLink(ctx, args)` – Transaktion, Sperre, Re-Read, Abweisung oder Login, bedingte Zustandsänderung |
| `console/src/features/sso/denial.ts` | `recordSsoDenial(ctx, args)` – ein Payload für alle drei Ablehnungsgründe |
| `console/src/features/sso/errors.ts` | `SsoErrorKey`, `SSO_ERROR_MESSAGES`, `redirectWithError` (aus `service.ts` gezogen; die Anmeldeseite importiert von hier) |
| `console/src/features/sso/service.ts` | Ablaufprüfung, Gruppen-Mapping, Delegation; Provisionierung in einer Transaktion mit Sperre; 284 statt 389 Zeilen |
| `console/src/features/admin/ssoLinkLookup.ts` | `readSsoLink(ctx, args)` – Zugehörigkeit, 404, UUID-Prüfung (aus `ssoActions.ts` gezogen) |
| `console/src/features/admin/ssoActions.ts` | Entziehung und Wiederherstellung je in einer Transaktion mit Sperre; CAS beim Wiederherstellen; 155 Zeilen |
| `console/tests/db/sso-harness.ts` | `signInThroughIdp(ctx, subject)` für beide SSO-Suiten |
| `console/src/features/sso/callbackLock.db.test.ts` | fünf DB-Tests: Re-Read, Wettlauf, gesperrte Person, doppelte Wiederherstellung, ein Ketten-Pool mit einer Verbindung |

Aufrufkette des Logins: `finishSsoCallback` → `signInExistingLink` →
`$transaction` → `lockPerson` → Re-Read → (Abweisung | Update → `sso_login` →
`openSession` im selben `tx`) → `completionResponse`.

### 3.4 Test-Plan und Anti-Fantasy-Nachweis

1. *Callback wartet, Verknüpfung wird währenddessen entzogen*: Der Test hält
   die Personensperre, startet den Callback, wartet über `pg_locks` auf den
   wartenden Backend, setzt `revoked_at` und gibt die Sperre frei. Erwartung:
   `account_disabled`, `sso_revoked`, keine Sitzung.
2. *Wettlauf in beide Richtungen*: Callback und echte `revokeSsoLink` warten
   gleichzeitig auf die Sperre. Erwartung: beide laufen durch, die Verknüpfung
   ist entzogen, keine Sitzung bleibt offen; gewinnt der Login, endet die
   Entziehung genau eine Sitzung (`sessionsEnded = 1`), sonst gibt es keinen
   `sso_login`-Eintrag.
3. *Gesperrte Person*: aktive Verknüpfung, `state = disabled` → 
   `person_disabled`, keine Sitzung, das Konto bleibt gesperrt.
4. *Zwei gleichzeitige Wiederherstellungen*: genau eine gewinnt, genau ein
   `sso_link_restore`-Eintrag, die andere erhält „nicht entzogen“.
5. *Ein Ketten-Pool mit genau einer Verbindung*: Entziehen und Wiederherstellen
   laufen durch. Mit einer Sperre, die eine Pool-Verbindung hält, müsste der
   Ledger-Append hier auf eine zweite warten und in den Timeout laufen — der
   Test belegt den behobenen F1-Fall.

**Anti-Fantasy:** Mit vorübergehend entfernter Sperre schlugen die Tests 1 und
2 fehl (`the callback never waited for the person lock`); danach wurde die
Sperre byte-identisch wiederhergestellt. Die Tests sind nicht leerlaufend.

### 3.5 Reflexion (4 Linsen, verdichtet)

- **Experten-Linse.** Kein neues Muster: Die Sperre ist dieselbe wie zuvor,
  jetzt aber an der Transaktion statt an einer zweiten Verbindung; das ist
  zugleich einfacher und sicherer. `service.ts` wird kleiner, weil Fehlertexte,
  Ablehnung und Abschlussdokument eigene, klar benannte Module bekommen.
- **Blind-Spot-Scan.** Fehlerpfade: `lock_timeout` 5 s, Transaktions-Timeout
  10 s, ROLLBACK durch Prisma; Re-Read unter der Sperre; gelöschter Link
  (laut Spezifikation unmöglich) wie ein gesperrtes Konto. Sicherheit: kein
  neues Feld, keine neue PII. Leistung: ein Roundtrip und eine
  Prisma-Verbindung je Login, kein zusätzlicher Pool-Verbrauch. Zustand: keine
  Migration. Nebenläufigkeit: Lock-Reihenfolge überall Person → Ledger;
  niemand nimmt den Ledger-Lock vor dem Person-Lock.
- **3D-Blick.** [nah] Produktdateien 19–284 Zeilen, deutsche Kommentare, keine
  React-Abhängigkeit. [mitte] `persons/lock.ts` ist von `admin` und `sso`
  importierbar, ohne Zyklus; `readSsoLink` hat eine Verantwortung.
  [fern] Die Zusage „eine Entziehung schneidet den Domänenweg sofort ab“ gilt
  jetzt auch unter Last und bei gleichzeitiger Wiederherstellung.
- **Advocatus Diaboli.** *Die Sperre erzeugt einen Deadlock*: nein — die
  Reihenfolge ist in allen vier Pfaden Person → Ledger, und der Ledger-Lock
  wird nur für einen Append gehalten. *Der Login wird langsamer*: ein
  zusätzlicher Roundtrip, nur für Domänen-Logins. *Ein Fehler nach dem Ledger
  lässt einen Eintrag ohne Sitzung stehen*: unverändert gegenüber vorher (der
  Eintrag ist Zeugnis des Versuchs). *Die Transaktion hält eine
  Prisma-Verbindung länger*: sie ist nach Millisekunden fertig; der elfte
  gleichzeitige Login wartet kurz (Prisma-Standardverhalten).

## 4. Cross-Audit

**Verfügbarkeit einer fremden Modellfamilie.** `ListModels` auf diesem Node
nennt nur `deepseek/deepseek-flash` (der Builder) und
`deepseek/deepseek-v4-pro`; die SubQ-Werkzeuge (`subq_analyze_paths`,
`subq-savant-1.4`) sind hier nicht verfügbar. Der Versuch, den
fremdfamiliären Reviewer-Agenten (`minimax-critic`) zu starten, scheiterte mit
„Provider Registry 中不存在 Provider: minimax“. Es wurde deshalb kein
unregistrierter Modellname geraten. Das Gegen-Audit lief als separater Agent
mit **frischem Kontext** (`deepseek-analyst`) und hat die Suiten selbst
ausgeführt: `tsc`, `eslint` auf den geänderten Dateien, Unit 479/479 und die
drei SSO-DB-Suiten. Das ist **keine** fremde Modellfamilie; dieser Umstand
wird hier ehrlich benannt und nicht als Cross-Family verkauft.

**Urteil des Reviewers:** ACCEPT WITH FIXES. Die Kernbehauptung (gemeinsame
Sperre, Re-Read, aussagekräftige Tests) hielt er für gedeckt; er fand 12
Befunde, darunter drei major:

- **F1 (major, neu durch die Welle):** Die Sperre hielt eine Verbindung des
  Anwendungspools, während der Ledger-Append eine zweite brauchte; bei zehn
  gleichzeitigen Logins blockiert sich der Pool selbst. → behoben (§3.2.3).
- **F2 (major):** Ein Callback konnte eine zwischenzeitlich gesperrte Person
  wieder auf `active` setzen. → gemildert; die vollständige Sperre in
  `changeUserState` bleibt Wave 5.
- **F3 (major):** Wiederherstellen war weder serialisiert noch bedingt und
  konnte eine frische Entziehung still rückgängig machen. → behoben (§3.2.1).

Die übrigen Befunde (F4–F12) sind minor/nit: überzogene
Datenschutz-Formulierungen, zwei nicht gedeckte Abnahmekriterien, fehlender
`lock_timeout`, die falsche Zeilenbeschriftung „Nur Passkey“, die
Provisionierungs-Sperre bei doppelten Erst-Logins, der Schlüsselwechsel beim
Rolling Deploy und tote Kommentare. Ihre Behandlung steht in §5.

## 5. Befundklassifikation und Backtrack

| ID | Schwere | Befund | Klassifikation | Behandlung |
| --- | --- | --- | --- | --- |
| F1 | major | Pool-Selbstblockade durch gehaltene Sperrverbindung + Ledger-Append | (ii) architectural_ripple, lokal behebbar | **behoben**: Sperre hängt an der Login-Transaktion; Test mit Wettlauf belegt das Verhalten |
| F2 | major | Callback weckt eine gleichzeitig gesperrte Person | (ii) architectural_ripple | **gemildert**: Zustand nur bedingt `invited → active`; gemeinsame Sperre in `changeUserState` = Wave 5 |
| F3 | major | Wiederherstellen ohne Sperre/CAS | (i) local_patch | **behoben**: Sperre + Vergleichs-Update; DB-Test für doppelte Wiederherstellung |
| F4 | minor | „Kette ohne externes Subjekt“ pauschal falsch | (i) local_patch (Doku) | **präzisiert**: gilt für die beiden neuen Einträge; ältere Login-Einträge benannt |
| F5 | minor | Passkey-/Wort-Sitzung kann das Update überleben; Invariante 2 zu weit | (i) local_patch (Doku) | **korrigiert**: Invariante auf den SSO-Callback eingegrenzt, READ COMMITTED benannt |
| F6 | minor | Anzeigename kann die UPN/E-Mail sein | (i) local_patch (Doku) | **offengelegt** in Spec und SSO-Doku |
| F7 | minor | Zwei Abnahmekriterien ohne echten Test | (i) local_patch | **behoben**: Tests für `person_disabled`, doppelte Wiederherstellung, `sessionsEnded`; A4-Assertion ergänzt |
| F8 | minor | Sperrverbindung konnte am Idle-in-Transaction-Timeout sterben | (i) local_patch | **entfällt** mit der Transaktions-Sperre; `lock_timeout` 5 s ergänzt |
| F9 | minor | „Nur Passkey“ bei eingeladenen/reseteten Personen falsch | (i) local_patch | **behoben**: Beschriftung nach Passkey/Einrichtungswort |
| F10 | minor | Provisionierungs-Sperre serialisiert keine doppelten Erst-Logins | (i) local_patch | **dokumentiert** als vorbestehend (§6.5), Wave 5 |
| F11 | minor | Schlüsselumbenennung öffnet Rolling-Deploy-Fenster | (ii) operativ | **behoben**: alter Schlüssel `sso-link:` bleibt |
| F12 | nit | Toter Kommentar, fehlende Doku-Datei, unvollständige Panel-Beschreibung | (i) local_patch | **behoben**: Kommentar korrigiert, diese Datei angelegt, Beschreibung erweitert; die unsichtbare Selbst-Begründung in der UI bleibt bestehendes Verhalten |

**Backtrack-Entscheidung:** kein `phase_rollback`. Es gibt keinen AI-Slop und
keine verrannte Architektur; die beiden architectural_ripple-Befunde sind
lokal behebbar bzw. als Wave-5-Folgeschritt ausgewiesen. Die Welle bleibt
`local_patch` plus dokumentierte Restrisiken.

## 6. Verbleibende Risiken (ehrlich)

1. **Passkey- und Einrichtungswort-Anmeldung.** Beide nehmen die Personensperre
   nicht. Sie können eine Sitzung öffnen, die das Update einer Entziehung nicht
   mehr sieht (READ COMMITTED); sie bleibt bis zum Idle-/Zwölf-Stunden-Ablauf
   offen, und `sessions_ended` nennt sie nicht. Ein gemeinsamer Lock für alle
   Anmeldewege ist ein Wave-5-Punkt.
2. **Sperren einer Person.** `changeUserState` nimmt die Sperre nicht. Der
   Callback weckt eine gesperrte Person nicht mehr (bedingter Zustandswechsel),
   aber ein Fenster zwischen seiner Prüfung und dem Sitzungsinsert bleibt, bis
   auch `changeUserState` die Personensperre nimmt (Wave 5).
3. **Prisma-Verbindungsbudget.** Jeder Login hält eine Prisma-Verbindung für
   die Dauer der Transaktion (Millisekunden). Der elfte gleichzeitige Login
   wartet kurz und kann am Prisma-`maxWait` scheitern; das ist das
   Standardverhalten des Clients, kein Selbstblockade-Fall mehr.
4. **View `verbindung`.** Unverändert: vor einer Optimierung wird gemessen
   (`EXPLAIN (ANALYZE, BUFFERS)` mit ~50 000 Verbindungsmeldungen). Ohne
   Messung keine Änderung.
5. **Vorbestehend, nicht durch diese Welle verändert:** Zwei gleichzeitige
   Callbacks mit demselben **neuen** Subjekt legen beide eine Person an; einer
   verliert gegen die Unique-Regel `(issuer, external_subject)` und antwortet
   mit 500, sein `sso_person_provisioned`-Eintrag bleibt als Zeugnis des
   Versuchs stehen. Eigener Wave-5-Punkt (Verlierer als bestehenden Login
   weiterführen).
6. **Release-Gates.** v1.0.1/v1.0.2 Tag & Release und Upstream-Patch #17131
   bleiben `waiting_go`. Diese Welle hat nichts deployed und nichts
   veröffentlicht.

## 7. Was diese Welle nicht ist

Keine Meta-Doku-Welle: Der Produktcode ändert sich (gemeinsame Sperre,
Re-Read, bedingte Zustandsänderung, CAS beim Wiederherstellen, UI-Beschriftung),
und fünf DB-Tests erzwingen das neue Verhalten. Die Dokumentation beschreibt
nur, was der Code tut.
