# ACCEPTANCE_TESTS — Schnitt „Domänen-Verknüpfung entziehen und wiederherstellen“

Deterministische, schwarzkastenfähige Abnahmekriterien zu `docs/SPEC_WALL.md`,
Stand Wave 5. Jede Zeile nennt den Nachweis, der sie prüft. „Unit“ = `npm test`,
„DB“ = `npm run test:db`, „E2E“ = `npm run test:e2e`.

## A. Verhalten der Datenschicht

| Nr. | Kriterium | Nachweis |
| --- | --- | --- |
| A1 | Entziehen setzt `revoked_at` der Verknüpfung auf den übergebenen Zeitpunkt; andere Verknüpfungen derselben Person bleiben unverändert. | DB |
| A2 | Entziehen beendet alle offenen Konsolen-Sitzungen der Person (`ended_at` gesetzt) und meldet deren Zahl. | DB |
| A3 | Entziehen schreibt einen ADMIN-Eintrag `sso_link_revoke` mit Person, Verknüpfung (id, Anbieter, Aussteller), Zahl der beendeten Sitzungen und Akteur; der Eintrag enthält weder E-Mail noch externes Subjekt. Die Reihenfolge Eintrag → Änderung ist Code-Reihenfolge (`appendLedger` vor dem Update); der Test prüft Inhalt und Kettenintegrität. | DB |
| A4 | Wiederherstellen löscht `revoked_at` und schreibt `sso_link_restore`; Sitzungen werden nicht geöffnet, eine von der Entziehung beendete Sitzung bleibt beendet. | DB |
| A5 | Entziehen einer bereits entzogenen Verknüpfung wird abgewiesen; Wiederherstellen einer aktiven ebenso. Zwei gleichzeitige Wiederherstellungen ergeben genau eine Wiederherstellung und einen Ketteneintrag. | DB |
| A6 | Verknüpfung und Person müssen zusammengehören: eine Verknüpfung einer anderen Person wird wie eine unbekannte abgewiesen (404). | DB |
| A7 | Nicht-UUID-Kennungen werden abgewiesen, ohne die Datenbank zu fragen. | DB |
| A8 | Der Eigentümer kann seine Verknüpfung nicht entziehen (403); Wiederherstellen bleibt erlaubt. | DB |
| A9 | Die eigene Person kann ihre Verknüpfung weder entziehen noch wiederherstellen (403). | DB |
| A10 | Entziehen wird abgewiesen, wenn danach kein Weg hinein bleibt (kein aktiver Passkey, keine andere aktive Verknüpfung, kein offenes Einrichtungswort). Mit einem offenen Einrichtungswort oder einer zweiten aktiven Verknüpfung ist es erlaubt; die andere Verknüpfung bleibt unverändert. | DB |
| A11 | Ein gesperrtes Konto darf seine letzte Verknüpfung entzogen bekommen, wenn ein offenes Einrichtungswort besteht; das Konto bleibt gesperrt. | DB |
| A12 | Zwei gleichzeitige Entziehungen der beiden letzten Verknüpfungen einer Person lassen genau einen Weg hinein übrig (eine Aktion erfolgreich, eine abgewiesen). | DB |
| A13 | Entziehen und Wiederherstellen laufen mit einem Ketten-Pool von genau einer Verbindung durch; die Personensperre hängt an der Transaktion und verbraucht keine zweite Pool-Verbindung. | DB (`callbackLock`) |

**Geschlossen in der Wave-4-Abnahme:** Der SSO-Callback nimmt dieselbe
Personensperre wie die Entziehung (`console/src/features/persons/lock.ts`) und
liest Verknüpfung und Person **unter** der Sperre erneut. Ein Login, der die
Sperre zuerst hat, öffnet die Sitzung, die eine wartende Entziehung danach
beendet; eine Entziehung, die zuerst abschließt, weist den Login mit
`sso_revoked` ab. Die beiden Fälle stehen als DB-Tests in
`callbackLock.db.test.ts` (B4, B5).

**Geschlossen in der PR-Bereitschaft:** Auch Sperren und Freischalten einer
Person, der Passkey-Reset und die Passkey-Anmeldung nehmen dieselbe
Personensperre; Sperren/Freischalten lesen Zustand und Sackgassen-Zahlen unter
der Sperre erneut und schreiben bedingt, die Passkey-Anmeldung liest Schlüssel
und Person unter der Sperre und antwortet auf einen inzwischen entzogenen
Schlüssel oder eine gesperrte Person wie auf eine falsche Signatur. Die Fälle
stehen als DB-Tests in `stateLock.db.test.ts`; mit entfernter Sperre scheitern
vier davon. Die Zahl `sessions_ended` des Sperrens ist damit keine
Momentaufnahme mehr, sondern genau, und die Audit-Seite zeigt sie.

**Geschlossen in Wave 5:** Auch die Einlösung eines Einrichtungsworts
(Erstanmeldung nach Einladung oder Reset, `setup.ts`) nimmt die Personensperre,
liest Person und Wort unter der Sperre erneut und öffnet ihre Sitzung in
derselben Transaktion. Eine Sperre, die während der Einlösung abschließt, weist
die Einlösung ab („unbekannt, schon benutzt oder abgelaufen“) und hinterlässt
weder Schlüssel noch Sitzung; eine Sperre danach beendet die Sitzung und nennt
sie in `sessions_ended`. Zwei Einlösungen desselben Worts ergeben genau eine
Sitzung und eine Absage. Dieselbe Sperre entscheidet die Rollenregel mit der
aktuellen Rolle: eine Beförderung während der Einlösung macht einen nicht
gebundenen Schlüssel ungültig, bevor er gespeichert wird (G9). Ein
Passkey-Reset zieht offene Einrichtungsworte mit den Schlüsseln ein; die
Kommandozeile (`person passkey-reset`) nimmt dafür dieselbe Sperre wie die
Konsole. Die Fälle stehen als DB-Tests in `setupLock.db.test.ts` (G1–G6) und
`setupReset.db.test.ts` (G7–G8); mit entfernter Sperre scheitern drei der sechs
Einlöse-Tests, ohne Wort-Einziehung und CLI-Sperre je einer der Reset-Tests.

## B. Wirkung auf die Anmeldung (Sicherheitskern)

| Nr. | Kriterium | Nachweis |
| --- | --- | --- |
| B1 | SSO-Callback mit entzogener Verknüpfung: Weiterleitung mit `sso_error=account_disabled`, Ledger-Eintrag `sso_login_denied` mit Grund `sso_revoked`, keine Sitzung, keine neue Person. | DB |
| B2 | Nach Wiederherstellen öffnet derselbe Aussteller/dasselbe Subjekt wieder eine Sitzung (`sso_login`), die Verknüpfung trägt einen neuen letzten Login. | DB |
| B3 | Eine aktive Verknüpfung einer gesperrten Person bleibt abgewiesen (`person_disabled`), das Konto bleibt gesperrt. | DB (`callbackLock`) |
| B4 | Ein Callback, der auf die Personensperre wartet, liest die Verknüpfung erneut: wird sie währenddessen entzogen, antwortet er mit `account_disabled`/`sso_revoked` und öffnet keine Sitzung. | DB (`callbackLock`) |
| B5 | Gleichzeitig gestartete Entziehung und Callback derselben Person lassen danach keine offene Sitzung übrig: gewinnt der Callback, endet die Entziehung genau seine Sitzung (`sessionsEnded = 1`); gewinnt die Entziehung, gibt es keinen `sso_login`-Eintrag. | DB (`callbackLock`) |

## C. Oberfläche (`/benutzer`)

| Nr. | Kriterium | Nachweis |
| --- | --- | --- |
| C1 | Die Zeile listet alle Verknüpfungen; aktive zeigen Anbieter, Gruppen, letzten Login und den Knopf „Entziehen“. | E2E |
| C2 | „Entziehen“ öffnet die Rückfrage mit Person und Anbieter; „Abbrechen“ lässt alles unverändert und setzt den Fokus zurück. | E2E |
| C3 | Die bestätigte Entziehung zeigt die Meldung mit Protokolleintrag; die Zeile zeigt „entzogen am …“ und „Wiederherstellen“. | E2E |
| C4 | „Wiederherstellen“ macht die Verknüpfung wieder aktiv; die Meldung nennt den Protokolleintrag. | E2E |
| C5 | Eigentümer- und eigene Zeile zeigen keine Entziehungs-/Wiederherstellungsknöpfe; der Schutz steht als Text in der Aktionsspalte („Geschützt (Recovery-Codes)“ bzw. „Aktuelle Sitzung“). | E2E |
| C6 | Die Regeln der Oberfläche (Knopf, Rückfrage, Grund) sind eine reine Funktion ohne React und decken Eigentümer, eigene Person, Sackgasse und entzogene Verknüpfung ab. | Unit |
| C7 | Ein Auditor ohne Schreibrecht sieht die Verknüpfungen, aber keine Knöpfe; ein direkter API-Aufruf wird mit 403 abgewiesen. | E2E (bestehendes Muster) |

## D. Audit-Log

| Nr. | Kriterium | Nachweis |
| --- | --- | --- |
| D1 | Beide neuen Aktionen haben deutsche Namen und eine Beschreibung mit Person und Anbieter. | Unit (`auditLabels`) |
| D2 | Die Filterliste des Audit-Logs kennt die neuen Aktionen (die Liste stammt aus den Daten, nicht aus einer festen Aufzählung) und die Kette bleibt nach beiden Aktionen verifizierbar. | DB (bestehend) + Unit |

## E. Gestaltung und Zugänglichkeit

| Nr. | Kriterium | Nachweis |
| --- | --- | --- |
| E1 | Desktop (1440×900) und Telefon (390×844): kein horizontaler Überlauf, keine abgeschnittenen Texte, Knöpfe mit sichtbarem Fokus. | visueller Nachweis |
| E2 | Die Rückfrage ist eine Gruppe mit `aria-label="Bestätigung erforderlich"`; der Bestätigungsknopf nimmt den Fokus. | E2E |
| E3 | Alle Texte deutsch, Datumsangaben in der Anzeigezeitzone (`tabular-nums`), keine Farbe allein als Bedeutung (Pill trägt Text). | visueller Nachweis + Unit |

## F. Hygiene

| Nr. | Kriterium | Nachweis |
| --- | --- | --- |
| F1 | `tsc --noEmit`, `eslint .`, Unit-, DB- und E2E-Suite grün. | Kommandoprotokoll |
| F2 | Zero-Leak: keine Secrets, keine absoluten lokalen Pfade, keine privaten IPs/Hostnamen, keine KI-Artefakte im Diff. | Scan |
| F3 | Wave 4: keine Migration, kein neues Feld (der Entziehungszeitpunkt ist bestehendes Schema). Wave 5: genau eine Migration, ein reiner Index ohne Feld- oder Sichtänderung (G6). | Diff-Prüfung |

## G. Wave 5 — Einrichtungswort unter der Sperre, Verbindungsliste

| Nr. | Kriterium | Nachweis |
| --- | --- | --- |
| G1 | Eine Einlösung, die auf die Personensperre trifft, wartet nachweislich (ein zweiter Prozess hält die Sperre; der Test sieht den Wartenden in `pg_locks`) und schließt nach dem Commit mit Sitzung, gespeichertem Schlüssel, verbrauchtem Wort und wacher Person ab. | DB (`setupLock`) |
| G2 | Sperrt eine gleichzeitige Entscheidung die Person, während die Einlösung wartet, wird die Einlösung abgewiesen (gleicher Text wie ein unbekanntes Wort), ohne Schlüssel, ohne Sitzung, ohne verbrauchtes Wort. | DB (`setupLock`) |
| G3 | Zwei Einlösungen desselben Worts ergeben genau eine Sitzung und einen Schlüssel; die zweite bekommt die Wort-Absage, keinen Serverfehler. | DB (`setupLock`) |
| G4 | Die Einlösung läuft mit einem Ketten-Pool von genau einer Verbindung durch (die Sperre hängt an der Transaktion, nicht am Pool). | DB (`setupLock`) |
| G5 | Eine Sperre unmittelbar nach der Einlösung beendet deren Sitzung und nennt sie in `sessions_ended`; die Kette trägt `passkey_add` und `person_enable`. | DB (`setupLock`) |
| G6 | Der Filter der View `verbindung` nach RustDesk-ID steht in der Reihenfolge der Fenster-Partition als partieller Index (`ledger_entry_connection_ordnung`); die Definition nennt alle vier Partitionsteile in dieser Reihenfolge und den Ketten-Teil. Gemessen an 50 000 Meldungen: Geräteansicht 47,3 ms → 1,0 ms. | DB (`connections`) + Messprotokoll |
| G7 | Ein Passkey-Reset (Weboberfläche) zieht offene Einrichtungsworte ein: eine Einlösung, deren Ablauf vor dem Reset begann, wird danach mit der Wort-Absage abgewiesen; kein Schlüssel, keine Sitzung; nur das neue Wort des Resets ist offen. | DB (`setupReset`) |
| G8 | Dasselbe über `person passkey-reset`, und die Kommandozeile wartet dabei nachweislich auf dieselbe Personensperre wie die Konsole. | DB (`setupReset`) |
| G9 | Die Rollenregel der Einlösung wird unter der Sperre mit der aktuellen Rolle entschieden: eine Beförderung (Techniker → Admin), die während der Einlösung abschließt, weist einen nicht gebundenen Schlüssel mit `HARDWARE_KEY_NEEDED` ab, bevor er gespeichert wird; kein Schlüssel, keine Sitzung, Wort unverbraucht, Person bleibt eingeladen. | DB (`setupLock`) |

## H. Wave 5 (Stage 5) — Gerätebestand als Datei (`/geraete`)

| Nr. | Kriterium | Nachweis |
| --- | --- | --- |
| H1 | CSV und JSON des Gerätebestands sind für Eigentümer, Admins und die Auditor-Rolle mit Export freigegeben; Techniker und die Auditor-Rolle ohne Export erhalten 403, und ein abgewiesener Export hinterlässt keinen Ketteneintrag. | DB (`deviceExport`) |
| H2 | Die Datei trägt genau die Zeilen der Liste: Suche (über Hostname, RustDesk-ID, Mandant, Betriebssystem, Benutzer, Zone, Geräte-UUID, ohne Groß-/Kleinschreibung), Zone und Status werden mit derselben Regel geprüft, die die Liste auf dem Bildschirm filtert (`src/features/devices/deviceList.ts`). Eine Datei mit Filter `berlin` enthält kein Gerät `HAUS-01`. | Unit (`deviceList`) + DB (`deviceExport`) |
| H3 | Je Gerät eine Zeile in den Worten der Seite: RustDesk-ID, Hostname, Zone („Kunden-Zone“/„Interne Zone“), Mandant, Zustand („online“, „offline“, „inaktiv“, „wartend“, „gesperrt“), letzter Heartbeat, Erstkontakt, Betriebssystem, RustDesk-Version, Benutzer, CPU, Arbeitsspeicher, Geräte-UUID und „ja“ bei geänderter Adresse; nicht gemeldete Felder bleiben leer. Die CSV beginnt mit einem Byte Order Mark, und eine Zelle, die wie eine Formel beginnt, wird entschärft. | Unit (`deviceExport`) |
| H4 | Jeder Export schreibt einen ADMIN-Eintrag `device_export` mit Format, Zeilenzahl, Filter (Suche, Zone, Status) und Akteur; die Kette bleibt intakt. Der Eintrag nennt keine Meldungsinhalte und keine Adresse. | DB (`deviceExport`) + `verifyLedger` |
| H5 | Die Seite `/geraete` zeigt die beiden Knöpfe nur den Export-Rollen; ein Klick lädt eine Datei `wartungszentrale-geraete-<Zeitstempel>.csv` herunter und meldet den Ketteneintrag; das Audit-Log führt die Aktion als „Gerätebestand exportiert“. Desktop 1440×900 und Telefon 390×844 ohne Überlauf. | E2E (`13-geraete-export`) + visueller Nachweis |

