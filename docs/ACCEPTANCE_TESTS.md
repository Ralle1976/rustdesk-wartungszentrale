# ACCEPTANCE_TESTS — Schnitt „Domänen-Verknüpfung entziehen und wiederherstellen“

Deterministische, schwarzkastenfähige Abnahmekriterien zu `docs/SPEC_WALL.md`,
Stand Wave 5. Jede Zeile nennt den Nachweis, der sie prüft. „Unit“ = `npm test`,
„DB“ = `npm run test:db`, „E2E“ = `npm run test:e2e`.

**Teil I (unten)** ist die **Planung** für Wave 6 (Stage 1, Zero-Code) und
noch nicht umgesetzt; die Abschnitte A–H bleiben der Stand Wave 5.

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

## I. Wave 6 — Planung (Stage 1, Zero-Code): Sammel-Freigabe und Geräte-Detailseite

> **Status:** geplant, nicht umgesetzt. Dieser Teil ist die Abnahmeliste für die
> Wave-6-Umsetzung (Blueprint: `docs/wave-6-blueprint.md`). In der Zero-Code-
> Stage wurden keine Tests ausgeführt; jede Zeile nennt den Nachweis und die
> **Falsifikations-Pflicht** der Umsetzung. „Unit“ = `npm test`, „DB“ =
> `npm run test:db`, „E2E“ = `npm run test:e2e`, „Messung“ = dokumentiertes
> Messprotokoll, „visuell“ = Screenshot in `docs/qa_visual_proof/` mit den
> Viewports 1440×900, 1280×800 und 390×844.

### I.1 Sammel-Freigabe wartender Geräte (`POST /api/admin/devices`, `assign_batch`)

| Nr. | Kriterium | Nachweis | Falsifikation (Pflicht) |
| --- | --- | --- | --- |
| AT-W6-1 | `assign_batch` ist ausschließlich für `owner` und `admin` freigegeben. Techniker, beide Auditor-Rollen und eine abgelaufene Sitzung erhalten 403; es entsteht **kein** Ledger-Eintrag, und kein Gerät ändert Zustand oder Mandant. | DB | Ohne die Rollenprüfung (`requireFresh`) antwortet die Route 200 und schreibt Einträge — der Test scheitert. |
| AT-W6-2 | Eine Sitzung ohne WebAuthn-Bestätigung innerhalb von fünf Minuten erhält `403` mit `code = "confirmation_required"`; es entsteht kein Eintrag. Nach dem Passkey-Flow und **einer** Wiederholung ist die Aktion erlaubt. Der Client (`clientAction`) führt den Flow aus und wiederholt genau einmal. | DB + Unit (`guard`) | Ohne `isFresh`-Prüfung läuft die Aktion ohne Bestätigung durch; ohne die Wiederholung im Client bleibt der zweite Versuch aus. |
| AT-W6-3 | Drei wartende Geräte derselben Kunden-Zone und ein Kunden-Mandant ergeben `summary.assigned = 3`, drei `device_assign`-Einträge mit `batch {id, index, size}` und drei Geräte mit `state = active` und dem Mandanten. `verifyLedger` ist grün; die Antwort nennt je Gerät eine `ledgerSeq`. | DB | Ohne `appendLedger` fehlen die Einträge; ohne das bedingte Update bleiben die Geräte `pending`; ohne Batch-Metadaten schlägt die Payload-Prüfung fehl. |
| AT-W6-4 | Ein Gerät der internen Zone in einer Auswahl mit Kunden-Mandant wird mit Grund `zone` abgewiesen und erhält **keinen** Eintrag; die übrigen Geräte werden zugeordnet. Umgekehrt (Kundengerät, interner Mandant) ebenso. | DB | Ohne die Zonen-Prüfung wird das interne Gerät dem Kunden zugeordnet und der Test scheitert. |
| AT-W6-5 | Ein bereits aktives oder gesperrtes Gerät in der Auswahl wird mit Grund `state` abgewiesen und erhält keinen Eintrag; wartende Geräte derselben Auswahl werden zugeordnet. | DB | Ohne die `pending`-Prüfung wird ein aktives Gerät erneut beschrieben und der Test scheitert. |
| AT-W6-6 | Unbekannte Geräte-UUID → `not_found`; keine UUID-Form → `invalid`; beides ohne Eintrag. Leerer Körper, mehr als 100 IDs, keine UUID im Mandantenfeld → 400; unbekannter Mandant → 404; in allen Fällen kein Eintrag und keine Geräteänderung. | DB + Unit (Körperregeln) | Ohne UUID-Formprüfung erreicht eine ungültige ID die Datenbank (500); ohne Obergrenze werden mehr als 100 Geräte verarbeitet. |
| AT-W6-7 | Wiederholte Geräte-IDs in einer Anfrage werden entdoppelt: drei Nennungen desselben Geräts plus ein zweites Gerät ergeben `unique = 2`, genau zwei Einträge und zwei Zuordnungen; die Antwort folgt der ersten Position. | DB | Ohne Entdopplung entstehen drei Einträge bzw. ein `refused(state)` für die Wiederholung; `unique` und die Eintragszahl weichen ab. |
| AT-W6-8 | Zwei gleichzeitig gestartete Batches auf dasselbe wartende Gerät (zwei Verbindungen, zwei Mandanten derselben Zone): genau einer meldet `assigned`; der andere meldet `conflict` (wenn er vor dem Update anketten konnte) oder `refused(state)` (wenn er das Update schon sah). Das Gerät ist einmal `active` mit dem Mandanten des Gewinners; es gibt kein zweites `assigned`. Die Kette trägt einen Eintrag je tatsächlich begonnenem Versuch (einer oder zwei), jeweils `previous_state = pending`. | DB (zwei Verbindungen) | Ohne die Bedingung `state = 'pending'` im Update melden beide `assigned`, das Gerät wird zweimal beschrieben und der Test scheitert. |
| AT-W6-9 | Schlägt das Anketten fehl (Ankerquelle antwortet nicht oder liefert einen ungültigen Anker), erhält das betroffene Gerät `ledger_failed`; der Rest der Auswahl erhält `not_attempted`; **kein** weiteres Gerät wird geändert oder angekettet. Die Antwort ist 200 mit `summary.failed > 0`, kein stiller Erfolg. Scheitert dagegen nur das Geräte-Update nach einem erfolgreichen Eintrag (DB-Fehler), lautet das Ergebnis `update_failed`; der Eintrag bleibt als Versuch, das Gerät ist unverändert, und die übrigen Geräte laufen weiter. | DB (fehlschlagende Ankerquelle; Update-Fehler) | Ohne den Abbruch werden die restlichen Geräte trotz nicht schreibbarer Kette weiter verarbeitet; ohne die Trennung der Fehlerklassen wird ein Kettenfehler als Update-Fehler gemeldet und der Abbruch unterbleibt. |
| AT-W6-10 | Jeder Batch-Eintrag trägt `device {id, rustdesk_id, device_uuid, zone}`, `tenant {id, name, kind}`, `previous_state`, `previous_tenant_id`, `batch {id, index, size}`, `by` und `by_role`. Er enthält **keine** IP, keinen Peer-Namen, keine E-Mail, kein Token und keinen Dateinamen. Die Kette bleibt verifizierbar; die Audit-Beschriftung bleibt „Gerät zugeordnet“; ein Filter auf die Batch-ID findet genau die Einträge der Anfrage. | DB + Unit (`auditLabels`) | Ohne Batch-Metadaten ist keine Gruppierung möglich; ein verbotenes Feld lässt den Zero-Leak-Test scheitern. |
| AT-W6-11 | Die Oberfläche wählt nur wartende Geräte; die Rückfrage nennt Zahl und Mandanten. Nach einem Teil-Erfolg nennt die Meldung Zähler, Eintragsnummern und je abgewiesenem Gerät den Grund; erfolgreiche Geräte verlassen die Auswahl, abgewiesene bleiben ausgewählt; die Liste wird neu geladen. Ein `refused > 0` wird nicht als voller Erfolg dargestellt. | E2E | Ohne die Ergebnisverarbeitung wird die Auswahl komplett geleert und die Gründe fehlen; der Test scheitert. |
| AT-W6-12 | Nur wartende Zeilen tragen ein Kontrollkästchen; das Kopf-Kästchen wählt alle **sichtbaren** wartenden Geräte des Filters (mit unbestimmtem Zustand, wenn nicht alle gewählt sind). Eine gemischte Zonen-Auswahl deaktiviert die Mandanten-Auswahl mit Hinweis; ohne wartende Geräte ist die Sammelleiste ausgeblendet; ohne Mandant ist der Knopf aus. Tastatur: Kästchen haben `aria-label`, die Rückfrage ist eine Gruppe mit `aria-label="Bestätigung erforderlich"`, der Fokus kehrt nach Abbruch zum Auslöser zurück. 1440×900, 1280×800 und 390×844 ohne horizontalen Überlauf. | E2E + visuell | Ohne Zonen-Hinweis bietet die Auswahl bei gemischten Zonen Mandanten an; ohne Labels schlägt die Zugänglichkeitsprüfung fehl; ohne responsive Styles entsteht Überlauf. |

### I.2 Geräte-Detailseite `/geraete/<id>`

| Nr. | Kriterium | Nachweis | Falsifikation (Pflicht) |
| --- | --- | --- | --- |
| AT-W6-13 | `<id>` ist die Geräte-UUID. `owner`, `admin`, `technician`, `observer` und `auditor` erhalten die Seite lesend; eine unbekannte UUID und eine Nicht-UUID ergeben 404 (ohne Datenbankfehler). Die Seite enthält **keine** Schreibknöpfe und keinen POST. | E2E + Unit (UUID-Form) | Ohne Formprüfung erreicht eine Nicht-UUID die Datenbank (500); ein Schreibknopf würde die Rollenprüfung verletzen. |
| AT-W6-14 | Die Seite zeigt Hostname, RustDesk-ID, Zone, Zustand, Mandant, Betriebssystem, RustDesk-Version, Benutzer, CPU, Arbeitsspeicher, Erstkontakt und letzten Heartbeat. Ein „Adresse geändert“-Fall erscheint als Pille **mit Text**. Die Seite spricht von „letztem Heartbeat“, nicht von einem Heartbeat-Verlauf; die Geräte-UUID ist sichtbar. | E2E | Ohne Geräteabfrage fehlen die Fakten; ein erfundener Verlauf würde die ehrliche Grenze verletzen. |
| AT-W6-15 | Zwei Geräte mit **derselben RustDesk-ID**, aber unterschiedlicher UUID, haben getrennte Verwaltungs- und Sitzungsberichte. Die Seite von Gerät A zeigt nur Einträge mit `device.id = A` bzw. `device.device_uuid = A` und `reported.id = A.id` **und** `reported.uuid = A.uuid`; Einträge von B erscheinen nicht. Batch-Einträge zeigen „Sammelzuordnung“ mit Batch-Bezug. | DB + E2E | Ohne die exakte Nachfilterung erscheinen die Einträge von B; der Test scheitert. |
| AT-W6-16 | Die Sitzungsliste der Detailseite filtert nach `rustdesk_id`, `zone` **und** `device_uuid`; Sitzungen von B (gleiche ID, andere UUID) erscheinen nicht. Ohne Sitzungen steht der Leerzustand „Noch keine Sitzungen für dieses Gerät.“ | DB + E2E | Ohne den UUID-Filter erscheinen fremde Sitzungen; ohne Leerzustand bleibt die Liste leer ohne Erklärung. |
| AT-W6-17 | Das ausgelieferte HTML der Detailseite enthält keine Klartext-IP, keinen Peer-Namen, kein Token, keinen öffentlichen Schlüssel und keine E-Mail-Adresse. Ein Sitzungsbericht mit Testadresse `203.0.113.10` erscheint nur als Adress-Tag/Flag; das Payload-JSON ist escapt und führt kein Skript aus. | E2E (DOM-Scan) | Wird ein Roh-IP-Feld gerendert, findet der Scan die Testadresse und der Test scheitert. |
| AT-W6-18 | Die Seite verlinkt auf `/audit?device=<RustDesk-ID>` und `/sitzungen?device=<RustDesk-ID>` sowie zurück auf `/geraete`; die Navigation bleibt auf „Geräte“. Ein Lesefehler der Kette zeigt eine Warnung (`role="alert"`), **keine** leere Liste; ein unbekanntes Gerät zeigt 404. | E2E + Unit | Wird der Lesefehler als leere Liste gerendert, ist „keine Einträge“ nicht mehr von „nicht lesbar“ zu unterscheiden; der Test scheitert. |
| AT-W6-19 | 1440×900, 1280×800 und 390×844: kein horizontaler Überlauf, keine abgeschnittenen Texte, sichtbarer Fokus; die Tabellen scrollen bei Bedarf seitlich, auf dem Telefon erscheint die Blockansicht; Zustand ist nie nur Farbe. | visuell + E2E | Ohne die bestehenden Layout-Assertions (`assertCleanLayout`) wäre der Überlauf unentdeckt. |

### I.3 Hygiene, Regression und Gates

| Nr. | Kriterium | Nachweis | Falsifikation (Pflicht) |
| --- | --- | --- | --- |
| AT-W6-20 | `devices-panel.tsx` ≤ 290 Zeilen, `devices-row.tsx` ≤ 220, `devices-batch-bar.tsx` ≤ 160; die Zonen-/Zustandsregel existiert **einmal** (`assignRule.ts`) und wird von Einzel- und Sammelweg genutzt. `tsc --noEmit`, `eslint .`, Unit, DB, E2E und Build sind grün. | Kommandoprotokoll + `wc -l` | Eine zweite Kopie der Regel oder ein Panel über 300 Zeilen lässt die Prüfung scheitern. |
| AT-W6-21 | `node scripts/zero-leak-check.mjs` meldet 0 Befunde. Die Umsetzung enthält **keine** Migration, keine neue Tabelle, kein neues Feld und keine Änderung an `package.json`; die Sicht `verbindung` bleibt unverändert. Der Diff dieser Zero-Code-Stage liegt ausschließlich unter `docs/` (und ggf. `ROADMAP.md`). | Scan + `git diff --name-only` | Eine Migration oder ein Diff außerhalb der erlaubten Pfade lässt das Gate scheitern. |
| AT-W6-22 | Ein Batch über 50 wartende Geräte ist lokal in ≤ 2 s verarbeitet (p95, dokumentiertes Messprotokoll); die Detailseite liest bei 50 000 Ledger-Einträgen in ≤ 500 ms (Serverzeit, gemessen). Der globale Ketten-Lock wird nicht über den ganzen Batch gehalten. | Messung | Wird der Lock über den Batch gehalten, warten andere Schreiber; ohne Cap steigt die Laufzeit über die Grenze. |
| AT-W6-23 | Die Einzelwege bleiben unverändert: Einzelzuordnung, Sperren/Freigeben und Export verhalten sich wie vor Wave 6; die bestehenden E2E-Specs `07`, `08` und `13` bleiben grün; die Audit-Beschriftung von `device_assign` bleibt „Gerät zugeordnet“. | E2E (Regression) | Eine Semantikänderung am Einzelweg lässt die bestehenden Tests scheitern. |
| AT-W6-24 | Das Audit-Log findet die Batch-Einträge über die Aktion `device_assign` und, wenn der Filter umgesetzt ist, über die Batch-ID; die Zahl der gefundenen Einträge entspricht der Zahl der zugeordneten Geräte. Der Audit-Export bleibt unverändert und schreibt weiterhin seinen eigenen `audit_export`-Eintrag. | DB + E2E | Ohne Batch-Bezug ist eine Anfrage nicht mehr als Gruppe auffindbar; der Test scheitert. |

