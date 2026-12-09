# Wave 4 — RustDesk Wartungszentrale (Handover an Wave 5)

Fleet-Job `job-mxgjdu1x-2a922f`, Branch `fleet/job-mxgjdu1x-2a922f`, Stand 2026-12-09.

## Ziel dieser Welle

Der Auftrag verlangte eine echte Endnutzer-Funktion oder einen verifizierten
Funktions-Fix statt einer Meta-Welle. Das Roadmap-Ledger nannte drei Kandidaten:
View-Performance/Index auf `verbindung`, `sso_identity.revoked_at` oder eine
Audit-Export-Zusammenfassung.

## Gap-Analyse (vor dem ersten Code)

- **`sso_identity.revoked_at` war eine tote Regel.** Die Spalte existiert seit
  der SSO-Migration, wird aber nirgends geschrieben. Der SSO-Callback lehnt eine
  entzogene Verknüpfung bereits ab und schreibt `sso_login_denied` mit dem Grund
  `sso_revoked` — dieser Pfad war unerreichbar. Die Benutzerseite zeigte
  Domänen-Verknüpfungen nur an. Damit fehlte die Kernfunktion für den
  Enterprise-Alltag: **einen Austritt oder ein verlorenes Domänenkonto
  abschneiden, ohne die Person zu löschen oder zu sperren.**
- **View-Performance** hat keine gemessene Grundlage. Ein Index kann eine View
  mit Fensterfunktion nicht stützen; eine materialisierte Sicht bräche die
  Regel „die Kette ist die einzige Quelle“ und das Read-your-writes der Seite.
  Ohne Messung wäre jede Änderung geraten — deshalb bewusst nicht in dieser
  Welle (Messplan in den Restlücken).
- **Audit-Export-Zusammenfassung** ist bereits über den Sitzungs-Export
  abgedeckt; der rohe Audit-Export (ein Eintrag je Meldung) ist Absicht.

Gewählt wurde der **Lebenszyklus der Domänen-Verknüpfung**: entziehen und
wiederherstellen, mit Sackgassen-Schutz, Sitzungsende und Kettennachweis.

## Was Wave 4 geliefert hat

### Endnutzer-Feature: Domänen-Verknüpfung entziehen und wiederherstellen (`/benutzer`)

- **Datenschicht** `console/src/features/admin/ssoActions.ts`:
  `revokeSsoLink` setzt `revoked_at`, beendet alle offenen Konsolen-Sitzungen
  der Person und schreibt vorher `sso_link_revoke` in die Kette.
  `restoreSsoLink` löscht den Entziehungszeitpunkt (`sso_link_restore`).
  Beide Regeln liegen im Server, nicht nur in der Oberfläche.
- **API** `POST /api/admin/users` mit `revoke_sso` / `restore_sso`
  (`personId`, `linkId`); dieselbe Frisch-Bestätigung (`requireFresh`) wie
  Rollenwechsel und Passkey-Reset.
- **Oberfläche**: eigene Komponente `users-sso-cell.tsx`. Jede Zeile listet
  **alle** Verknüpfungen; aktive tragen „Entziehen“ mit Rückfrage, entzogene
  „entzogen am …“ und „Wiederherstellen“. Nach der Aktion steht die Meldung mit
  Protokolleintrag unter der Liste, der Fokus kehrt zum Auslöser zurück.
- **Audit-Log**: `sso_link_revoke` / `sso_link_restore` mit deutschen Namen und
  Beschreibung (Person, Anbieter, beendete Sitzungen); `sso_revoked` ist jetzt
  erstmals real auslösbar.
- **Ledger-Payload** nennt Person (id, Name, Rolle), Verknüpfung (id, Anbieter,
  Aussteller), Zahl der beendeten Sitzungen und den Akteur — **keine
  E-Mail-Adresse, kein externes Subjekt**.

### Regeln (Oberfläche und Server prüfen dieselben)

| Lage | Verhalten |
| --- | --- |
| Eigentümer | Verknüpfung wird nicht entzogen (Weg zurück: Wiederherstellungscodes); Wiederherstellen erlaubt. |
| Eigene Person | Entziehen und Wiederherstellen macht ein anderer Admin. |
| Letzter Weg hinein | Verweigert, wenn kein aktiver Passkey, keine andere aktive Verknüpfung und kein offenes Einrichtungswort bleibt; die Meldung nennt den Weg („Passkey zurücksetzen“). |
| Gesperrtes Konto | Entziehen erlaubt, solange ein Weg zurück bleibt; das Konto bleibt gesperrt. |
| Fremde/unbekannte Verknüpfung | 404, ohne etwas über andere Personen zu verraten. |
| Bereits entzogen / nicht entzogen | Klare Meldung statt stiller Wirkung. |
| Malformed Kennungen | Abgewiesen, bevor die Datenbank gefragt wird. |

### Spezifikation und Gestaltung

- `docs/SPEC_WALL.md` und `docs/ACCEPTANCE_TESTS.md` für diesen Schnitt
  (Clean-Room, öffentlich beobachtbares Verhalten, Referenzvergleich).
- `DESIGN.md` am Repo-Root: Tokens, Typografie, Layout- und Verbotsregeln der
  bestehenden Konsole (anti-slop-Designvertrag).
- `docs/SSO_AND_ENTERPRISE_ADMIN.md` §8 (Wirkung, Regeln, Nachweis),
  `docs/SUPPORT_HANDBUCH.md` §2 E (Austritt in vier Schritten), `README.md`,
  `CHANGELOG.md`.

### Tests

- **Unit** `users-labels.test.ts` (Regeln: Rückfrage, Eigentümer, eigene
  Person, letzter Weg, Wiederherstellen) und `auditLabels.test.ts` (Namen und
  Beschreibungen der neuen Aktionen) sowie Suche über den Anbieter.
- **DB** `ssoLinks.db.test.ts`: Entziehen → Sitzung endet → SSO-Login wird mit
  `sso_revoked` abgewiesen → Wiederherstellen → Login klappt; dazu Eigentümer-,
  Selbst-, Fremd-, Sackgassen- und Doppel-Regeln und die Kettenintegrität. Die
  SSO-Testbausteine liegen jetzt in `tests/db/sso-harness.ts` und werden von
  beiden SSO-Suiten geteilt.
- **E2E** `e2e/12-sso-verknuepfung.spec.ts`: Entziehen mit Rückfrage und
  Abbrechen, entzogener Zustand, Wiederherstellen, Kettenreihenfolge; belegt
  außerdem, dass die Eigentümerzeile keinen Knopf trägt und die Sackgassen-Zeile
  ihren Grund zeigt. Screenshots: `docs/qa_visual_proof/wave4_sso_verknuepfung/`
  (Desktop 1440, Telefon 390, jeweils mit Falz).

## Reflexion (4 Linsen)

**Experten-Linse.** Wiederherstellen ist nicht optional: ohne es wäre die
Entziehung eine Einbahnstraße, weil der Callback eine entzogene Verknüpfung
dauerhaft ablehnt. Das Schreibmodul liegt neben `userActions.ts`, damit beide
unter der 300-Zeilen-Grenze bleiben; die Regeln der Oberfläche sind eine reine
Funktion (testbar, kein React). Das CLI bleibt bewusst außen vor: Austritt ist
kein Ausfallfall, und `person lock` beendet die Sitzungen im Notfall ebenso.

**Blind-Spot-Scan.** Fehlerpfade: Eigentümer, eigene Person, letzter Weg,
fremde Verknüpfung, doppelte Aktion, malformed IDs — alle mit Test. Sicherheit:
Sitzungen enden mit dem Weg, der sie geöffnet hat; keine PII in der Kette.
Leistung: eine zusätzliche Zählabfrage je Aktion. Zustand: keine Migration, kein
neues Feld. Nebenläufigkeit: zwei Admins, die gleichzeitig zwei letzte
Verknüpfungen entziehen, können die Sackgassen-Prüfung gemeinsam unterlaufen —
bewusst akzeptiert (dieselbe Klasse wie bei `changeUserState`; der zweite
Eintrag bleibt als Zeugnis des Versuchs in der Kette). Betrieb: Doku und
Support-Handbuch erklären den Ablauf ohne SSH.

**3D-Blick.** [nah] Neue Dateien unter 300 Zeilen, deutsche Texte, keine
Kommentare für Offensichtliches. [mitte] Richtung Seite → Feature → Datenbank,
keine Zyklen; `SsoCell` kapselt Aktion, Rückfrage und Fokus, das Panel bleibt
unverändert groß. [fern] Die häufigste Enterprise-Frage nach einem Austritt
(„ist der Domänenweg zu?“) ist jetzt ein Klick und ein Ketteneintrag statt
Datenbankarbeit; der Kunde kann den Nachweis exportieren.

**Advocatus Diaboli.** *Die Zeile wird zu voll*: die SSO-Zelle ist eine eigene
Komponente, die Bestätigung ersetzt den Knopf an Ort und Stelle. *Ein Admin
sperrt den letzten Weg aus*: die Sackgassen-Regel prüft Passkey, andere
Verknüpfung und offenes Wort; der Server prüft erneut. *Die Entziehung wird
nicht sofort wirksam*: alle offenen Sitzungen enden in derselben Transaktion.
*Nach einem IdP-Umzug bleibt die alte Verknüpfung für immer zu*: Wiederherstellen
gibt genau dieselbe Aussteller-/Subjekt-Zeile frei; ein neues Subjekt legt wie
bisher eine neue Person an (kein Teil dieser Welle).

## Unabhängiges Review (frischer Kontext, nach der Implementierung)

Ein separater Reviewer-Agent prüfte den Diff gegen Code und Spezifikation:
**kein Blocker**, zwei Major (beide Nebenläufigkeit), mehrere Minor/Nits.

- **Behoben (Major 1):** Prüfung und Schreiben der Entziehung waren nicht
  serialisiert; zwei Admins konnten gleichzeitig die beiden letzten
  Verknüpfungen einer Person entziehen. Jetzt nimmt `revokeSsoLink` eine
  Advisory-Sperre auf die Person (clusterweit, bis COMMIT), und das Update ist
  konditional auf `revoked_at IS NULL`; ein DB-Test erzwingt den Wettlauf und
  belegt, dass genau ein Weg hinein bleibt.
- **Behoben (Minor):** „aktive zuerst“ ist umgesetzt; ein fehlgeschlagenes
  Neuladen der Liste wird als Fehler gemeldet statt verschluckt; das
  `aria-label` nennt zusätzlich die E-Mail, die Begründung ist per
  `aria-describedby` verknüpft; A11 (gesperrtes Konto), A1/A10
  (Mehrfachverknüpfung) und der Auditor-403-Fall sind getestet; die
  Doku-Widersprüche (Eigentümerzeile, Step-Up-Bestätigung,
  Selbst-Wiederherstellung, Sortierung) sind bereinigt.
- **Bewusst akzeptiert (Major 2):** Ein SSO-Callback kann in einem schmalen
  Fenster zwischen Prüfung und Sitzungseröffnung eine Sitzung anlegen, die eine
  gleichzeitige Entziehung nicht mehr sieht — dieselbe Klasse wie beim Sperren
  einer Person. Ein gemeinsamer Personen-Lock über Anmeldung und Admin-Aktion
  ändert die Login-Latenz und ist eine eigene Architekturentscheidung; er steht
  als Wave-5-Punkt in `docs/SPEC_WALL.md` §5. Ebenso bleibt `sessions_ended`
  eine Momentaufnahme vor der Änderung (im Code benannt).

## Nachweise

- `tsc --noEmit`: sauber.
- `eslint .`: 0 Fehler, 3 Alt-Warnungen (`window.location` in
  sign-in/sign-out/register), unverändert aus früheren Wellen.
- Unit: 479/479.
- DB: 161/161 (23 Dateien), darunter die drei Fälle der neuen
  `ssoLinks.db.test.ts` inklusive Wettlauf.
- E2E: 23/23 bestanden, 1 Showcase-Lauf übersprungen (22 bestehende Specs + die
  neue Verknüpfungs-Spec). Zahlen aus dem Schlusslauf, siehe Job-Protokoll.
- Zero-Leak über alle geänderten und neuen Dateien: keine Secrets, keine
  absoluten Pfade, keine privaten IPs/Hostnamen, keine KI-Artefakte; die
  einzigen Adressen sind reservierte Testdomains (`.test`, `example.com`).

## Restlücken für Wave 5

*(Punkte 4 und 5 sind durch den Nachtrag „PR-Bereitschaft“ unten geschlossen;
die Liste hier ist der Stand der ersten Etappe.)*

1. **View `verbindung` messen, dann entscheiden.** Vor einer Änderung
   `EXPLAIN (ANALYZE, BUFFERS)` auf einer Kette mit z. B. 50 000
   Verbindungsmeldungen; erst danach materialisierte Sicht (mit
   Refresh-Strategie und Read-your-writes) oder Umbau der View. Ohne Messung
   keine Optimierung.
2. **Audit-Export-Zusammenfassung** (ein Eintrag je Sitzung statt je Meldung)
   bleibt optional; der Sitzungs-Export deckt den Nachweis bereits ab.
3. **`users-panel.tsx` 383 Zeilen** (vor dieser Welle 388): nächster
   Refactor-Kandidat ist die Zeilen-Darstellung (`<tr>`-Block) als eigene
   Komponente; die SSO-Zelle ist bereits ausgezogen.
4. **Personen-Lock über Anmeldung und Admin-Aktion** (Review-Major 2): für
   Entziehung und Domain-Login in der Wave-4-Abnahme umgesetzt
   (`console/src/features/persons/lock.ts`, `callbackLock.db.test.ts`). Offen
   bleibt derselbe Lock in `changeUserState` (Sperren/Freischalten einer
   Person); dort besteht der Wettlauf mit einem laufenden Callback weiterhin.
5. **`sessions_ended` bleibt eine Momentaufnahme** vor der Änderung. Nach dem
   Callback-Lock betrifft das nur noch eine gleichzeitige **Passkey**-Anmeldung:
   sie nimmt die Personensperre nicht; das Update beendet ihre Sitzung, die
   gemeldete Zahl nennt sie aber möglicherweise nicht.
6. **Release-Gates unverändert**: v1.0.1/v1.0.2 Tag & Release nach Tangos Go
   (`waiting_go`); Upstream-Patch #17131 bleibt `waiting_go`.
7. **Zweitmeinung**: Die externen Zweitmeinungs-Provider (MiniMax/Qwen) sind auf
   diesem Node nicht registriert. Stattdessen prüfte ein separater
   Reviewer-Agent mit eigenem Kontext den Diff (Ergebnis oben). Das ist keine
   fremde Modellfamilie und wird hier ehrlich so benannt.

## Nachtrag: Wave-4-Abnahme (`job-mxgkyuh3-4cbcd8`)

Der Abnahme-Job hat diesen Stand vollständig nachgeprüft und das im Review
akzeptierte Restrisiko (Major 2) geschlossen: Entziehung, Wiederherstellung und
SSO-Callback nehmen jetzt dieselbe Personensperre
(`console/src/features/persons/lock.ts`, an der jeweiligen Transaktion); der
Callback liest Verknüpfung und Person unter der Sperre erneut
(`console/src/features/sso/complete.ts`). Fünf DB-Tests in
`callbackLock.db.test.ts` decken den Wettlauf in beide Richtungen, die
gesperrte Person und die doppelte Wiederherstellung. Die Nachweise, die
Befundklassifikation des Cross-Audits und die verbleibenden Fenster stehen in
`docs/wave-4-abnahme-cross-audit.md`.

## Nachtrag: PR-Bereitschaft (`job-mxgm7vwg-bd3488`)

Der Bereitschafts-Job hat die letzten beiden offenen Punkte der Liste oben
geschlossen — beides verifizierte Funktions-Fixes, keine Meta-Arbeit:

- **Die Sperre gilt jetzt für jede Weg-Entscheidung** (ehemalige Restlücken 4
  und 5): Sperren und Freischalten einer Person (`changeUserState`, jetzt in
  `console/src/features/admin/userState.ts`), Passkey-Reset
  (`resetUserPasskeys`) und die Passkey-Anmeldung (`finishSignIn`) nehmen
  dieselbe Personensperre wie Entziehung, Wiederherstellung und SSO-Callback.
  Sperren/Freischalten lesen Zustand und Sackgassen-Zahlen unter der Sperre
  erneut und schreiben bedingt; die Passkey-Anmeldung liest Schlüssel und
  Person unter der Sperre und weist einen inzwischen entzogenen Schlüssel oder
  eine gesperrte Person wie auf eine falsche Signatur ab. Damit ist die echte
  Sicherheitslücke zu: Eine Passkey-Anmeldung, die während eines Resets
  unterwegs war, öffnete vorher eine **weitergültige** Sitzung, die der Reset
  nicht sah (die Konsole prüft je Anfrage nur den Personen-Zustand, nicht den
  Schlüssel). Die Sperre beendet außerdem die Rennklasse „die gemeldete Zahl
  `sessions_ended` vergisst eine gleichzeitige Anmeldung“ — der
  `person_disable`-Eintrag nennt die genaue Zahl, und die Audit-Seite zeigt
  sie als eigene Zeile.
- **Sieben DB-Tests** in `console/src/features/admin/stateLock.db.test.ts`
  erzwingen das: Warte-Nachweis an derselben Sperre, Wettlauf Sperrung ↔
  Domänen-Login mit nur einem Ausgang, Sackgassen-Zählung unter der Sperre,
  Wettlauf Passkey-Anmeldung ↔ Reset in beide Richtungen, Kettennachweis und
  der Schmal-Pool-Beweis (die Sperre hängt an der Transaktion, nicht am Pool).
  Mit entfernter Sperre scheitern vier Tests („never waited for the person
  lock“); mit Sperre sind es grün. Unit-seitig nennt das Audit-Label des
  Sperrens jetzt die beendeten Sitzungen.

### Ehrliche Restlücken für Wave 5

1. **Einrichtungswort ohne Sperre** (`setup.ts`): die Erstanmeldung nach
   Einladung oder Reset nimmt die Personensperre nicht. Im schmalen Fenster
   hinterlässt eine gleichzeitige Sperre eine **wertlose** Sitzung (jede
   Anfrage lehnt eine nicht aktive Person ab), die bis zum Idle-Ablauf in der
   Liste steht. Dasselbe Muster wie oben anwenden: Sperre an die
   Abschlusstransaktion der Einlösung.
2. **`users-panel.tsx` 381 Zeilen**, `userActions.ts` nach dem Umzug 119
   Zeilen, `userState.ts` 150 Zeilen: der Zeilen-Block (`<tr>`) der
   Benutzerliste ist der nächste Auszugskandidat; die Feature-Dateien sind
   damit wieder unter der 300er-Marke (die neue `stateLock.db.test.ts` liegt
   mit 303 Zeilen knapp darüber — bei weiteren Sperren-Tests teilen).
3. **View `verbindung` messen, dann entscheiden** (unverändert aus Welle 4):
   `EXPLAIN (ANALYZE, BUFFERS)` auf ~50 000 Meldungen, erst danach
   materialisierte Sicht oder Umbau.
4. **Audit-Export-Zusammenfassung** (unverändert, optional).
5. **Release-Gates unverändert**: v1.0.1/v1.0.2 Tag & Release nach Tangos Go
   (`waiting_go`); Upstream-Patch #17131 bleibt `waiting_go`.
6. **Zweitmeinung**: Die externen Zweitmeinungs-Provider (MiniMax/Qwen) sind
   auf diesem Node nicht registriert (ListModels: nur Z.ai); geprüft wurde
   stattdessen mit einem separaten Reviewer-Agent mit eigenem Kontext. Sein
   Urteil: **merge-ready, kein Blocker, kein Major**; seine vier machbaren
   Befunde (Race-Test-Asserts, ACCEPTANCE_TESTS-Drift, fehlender Zeilenumbruch,
   doppelter Kommentar) sind im selben Zug behoben. Keine fremde Modellfamilie —
   ehrlich benannt.
