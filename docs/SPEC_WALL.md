# SPEC_WALL — Wartungszentrale, Schnitt „Domänen-Verknüpfung entziehen und wiederherstellen“

Clean-Room-Funktionsspezifikation. Beschrieben ist ausschließlich beobachtbares
Verhalten des eigenen Produkts und öffentlich dokumentierter Referenzprodukte
(RustDesk Server Pro: Geräte-/Benutzerverwaltung mit Domänenanbindung; Microsoft
Entra ID Admin Center: Konto deaktivieren, Anmeldemethoden entziehen). Kein
Quellcode, keine internen Bezeichner und keine Gestaltungselemente dieser
Produkte werden übernommen.

Stand: Wave 5, Branch `fleet/job-mxgojlsz-159042` (Wave 4:
`fleet/job-mxgjdu1x-2a922f`). Geltungsbereich: der
Lebenszyklus einer Domänen-Verknüpfung im Enterprise-Betrieb der Konsole
(`/benutzer`). Die übrigen Fähigkeiten der Konsole (Geräte, Sitzungen, Audit,
Steuerpult) sind in `ROADMAP.md`, `docs/ARCHITECTURE.md` und
`docs/SSO_AND_ENTERPRISE_ADMIN.md` beschrieben.

**Schnitt zu Wave 6/7 (Stand `main` @ `7270bb1`).** Die Wellen 6
(Sammel-Freigabe, Geräte-Detailseite, Adresswechsel-Eintrag — Blueprint:
`docs/wave-6-blueprint.md`) und 7 (Zuordnung zurücknehmen — Plan:
`docs/wave-7-blueprint.md`) berühren den Lebenszyklus der Domänen-Verknüpfung
nicht; dieser Teil der Wand bleibt, wie er ist. Dieselbe Grundeigenschaft,
die dieser Spezifikation ihre Invarianten gibt, wird dort für Geräte
festgehalten: **Einträge der Protokollkette werden nie nachträglich
umgeschrieben** — die geplante Rücknahme (§4.2 des Wave-7-Blueprints)
verweigert sich deshalb jedem Gerät mit **Verbindungsnachweisen, die die
Sitzungsansicht liest** (das Wächter-Prädikat ist der Ansicht klauselgleich
gespiegelt — `action IN ('new','close')`, `conn_id IS NOT NULL` —, damit
kein Eintrag den Wächter trifft, den die Ansicht nie zeigt), dessen
Mandanten-Angabe sonst zur Lesenzeit leer würde.

---

## 1. Begriffe

| Begriff | Bedeutung |
| --- | --- |
| Person | Konto der Konsole. Rolle `owner`, `admin`, `technician`, `auditor`, `observer`; Zustand `invited`, `active`, `disabled`. |
| Domänen-Verknüpfung | Zeile in `sso_identity`: ein Paar aus Aussteller (`issuer`) und externem Subjekt (`external_subject`), das einer Person zugeordnet ist. Trägt Anbietername, E-Mail, gemappte Gruppen, letzten Login und den Entziehungszeitpunkt. |
| Aktive Verknüpfung | Verknüpfung ohne Entziehungszeitpunkt. Sie öffnet beim SSO-Callback eine Sitzung. |
| Entzogene Verknüpfung | Verknüpfung mit Entziehungszeitpunkt. Der SSO-Callback weist sie ab und schreibt die Ablehnung mit Grund `sso_revoked` in die Protokollkette. |
| Weg hinein | Ein aktiver Passkey, eine aktive Domänen-Verknüpfung oder ein offenes Einrichtungswort einer Person. |

## 2. Zustandsmodell

```
Verknüpfung:  aktiv  --entziehen-->  entzogen  --wiederherstellen-->  aktiv
Person:       invited / active / disabled  (unverändert durch dieses Feature)
Sitzung:      offen  --entziehen-->  beendet
```

- **Entziehen** setzt den Entziehungszeitpunkt, beendet alle offenen
  Konsolen-Sitzungen der Person und schreibt einen Eintrag `sso_link_revoke`
  in die Protokollkette.
- **Wiederherstellen** löscht den Entziehungszeitpunkt und schreibt einen
  Eintrag `sso_link_restore`. Sitzungen werden dabei nicht geöffnet.
- Der Zustand der Person ändert sich durch keine der beiden Aktionen.
  Insbesondere bleibt eine gesperrte Person gesperrt; eine wiederhergestellte
  Verknüpfung ist für sie ein Weg zurück, den ein Admin mit „Aktivieren“
  nutzen kann.

## 3. Abläufe

### 3.1 Entziehen (Weboberfläche, `/benutzer`)

1. Die Zeile einer Person listet **alle** Domänen-Verknüpfungen, aktive zuerst
   (die entzogenen danach, je Gruppe die neueste zuerst), entzogene mit dem
   Vermerk „entzogen am <Datum, Uhrzeit>“.
2. Jede aktive Verknüpfung trägt den Knopf **„Entziehen“**. Der Knopf öffnet in
   der Zeile die Rückfrage: „<Anbieter> von „<Person>“ entziehen? Alle Sitzungen
   werden beendet, eine Anmeldung über dieses Domänenkonto ist danach nicht mehr
   möglich.“ Zwei Antworten: **„Entziehen“** (führt aus) und **„Abbrechen“**
   (nichts ändert sich, der Fokus kehrt zum Knopf zurück).
3. Nach der Ausführung erscheint unter der Liste die Meldung mit dem
   Protokolleintrag; die Zeile zeigt die Verknüpfung als entzogen mit dem Knopf
   **„Wiederherstellen“**.
4. Der Server prüft alle Regeln aus Abschnitt 4 erneut; die Oberfläche zeigt
   eine Verweigerung als Fehlerzeile unter der Liste, ohne die Liste zu
   verändern.

### 3.2 Wiederherstellen

1. Eine entzogene Verknüpfung trägt den Knopf **„Wiederherstellen“**. Er fragt
   nicht zurück (die Aktion öffnet keinen Zugang ohne die Regeln des
   Identitätsanbieters; sie hebt nur eine Entziehung auf).
2. Nach der Ausführung gilt die Verknüpfung wieder als aktiv; ein SSO-Login mit
   demselben Aussteller und Subjekt öffnet wieder eine Sitzung und schreibt
   `sso_login`.

### 3.3 Wirkung auf die Anmeldung

- SSO-Callback mit entzogener Verknüpfung: Weiterleitung auf `/anmeldung` mit
  `sso_error=account_disabled`, Ledger-Eintrag `sso_login_denied` mit Grund
  `sso_revoked`. Es wird keine Sitzung geöffnet und keine Person angelegt.
- SSO-Callback mit aktiver Verknüpfung: unverändert (Gruppen-Mapping,
  Rollenregeln, Step-Up-Bestätigung wie bisher).

## 4. Regeln und Verweigerungen

| Regel | Verhalten |
| --- | --- |
| Nur Eigentümer und Admins entziehen/wiederherstellen | Die Route verlangt Rolle `owner`/`admin` **und** eine Bestätigung, die keine fünf Minuten alt ist (`requireFresh`): eine WebAuthn-Bestätigung, oder bei `SSO_STEP_UP_PASSKEY=0` der SSO-Login selbst. |
| Der Eigentümer ist geschützt | Seine Verknüpfung wird nicht entzogen („Der Zugang des Eigentümers wird nicht über die Konsole entzogen: Er kommt über Wiederherstellungscodes zurück.“). Seine Zeile bietet keine Verknüpfungs-Aktionen; die Schutzbegründung steht in der Aktionsspalte („Geschützt (Recovery-Codes)“). Wiederherstellen bleibt serverseitig erlaubt, falls eine Verknüpfung außerhalb der Konsole entzogen wurde. |
| Die eigene Person ist geschützt | Die eigene Verknüpfung entzieht und restauriert ein anderer Admin; die Zeile zeigt „Aktuelle Sitzung“. |
| Keine Sackgasse | Entziehen wird abgewiesen, wenn die Person danach keinen Weg hinein hätte: kein aktiver Passkey, keine andere aktive Verknüpfung und kein offenes Einrichtungswort. Die Meldung nennt den Weg: erst „Passkey zurücksetzen“ (neues Einrichtungswort) oder einen Passkey anlegen, dann entziehen. |
| Nur einmal entziehen | Eine bereits entzogene Verknüpfung wird nicht erneut entzogen; Wiederherstellen verlangt eine entzogene Verknüpfung. |
| Zugehörigkeit | Verknüpfung und Person müssen zusammengehören; eine fremde Kennung wird wie eine unbekannte behandelt (404). |
| Malformed Eingaben | Kennungen, die keine UUID sind, werden abgewiesen, bevor die Datenbank gefragt wird. |
| Keine personenbezogenen Daten in der Kette | Der Ledger-Eintrag nennt Person (id, Name, Rolle), Verknüpfung (id, Anbieter, Aussteller), Zahl der beendeten Sitzungen und den Akteur. **Nicht** in die Kette gehen die E-Mail-Adresse als eigenes Feld und das externe Subjekt. Der Anzeigename der Konsole steht im Eintrag und kann bei SSO-Personen die UPN sein (offengelegt, nicht versteckt). |

## 5. Invarianten

1. Die Protokollkette bleibt die einzige Quelle der Nachweise: jede Entziehung
   und jede Wiederherstellung steht vor der Änderung als ADMIN-Eintrag in der
   Kette. Scheitert die Änderung danach, bleibt der Eintrag als Zeugnis des
   Versuchs stehen.
2. Eine entzogene Verknüpfung öffnet keine neue Sitzung; eine aktive Verknüpfung
   öffnet nur nach den bestehenden Regeln (Gruppen-Mapping, fail-closed). Jede
   über den SSO-Callback geöffnete Sitzung, die im Moment der Entziehung offen
   ist, endet mit ihr. Jede Anmeldung — Passkey, Domänen-Login und
   Einrichtungswort — nimmt die Personensperre und kann deshalb keine Sitzung
   öffnen, die eine gleichzeitige Weg-Entscheidung nicht sieht.
3. Kein Konto der Konsole wird durch dieses Feature unerreichbar: die
   Sackgassen-Regel gilt für jede Entziehung, und Entziehungen derselben Person
   sind serialisiert (Datenbank-Sperre), damit zwei gleichzeitige Entziehungen
   nicht gemeinsam die letzten zwei Wege nehmen.
4. Der Eigentümer bleibt durch die Konsole unerreichbar für eine Entziehung.
5. Kein neues Datenfeld, keine neue Tabelle: der Entziehungszeitpunkt existiert
   seit der SSO-Migration und wird erstmals geschrieben.

**Personensperre (Wave-4-Abnahme, Wave 5 vollständig).** Entziehung,
Wiederherstellung, SSO-Callback, Sperren und Freischalten einer Person,
Passkey-Reset (Konsole und `person passkey-reset`), Passkey-Anmeldung und die
Einlösung eines Einrichtungsworts (`finishSetup`) laufen jeweils in einer
Transaktion, die zuerst dieselbe Datenbank-Sperre auf die Person nimmt
(`console/src/features/persons/lock.ts`); der Callback, die Passkey-Anmeldung
und die Einrichtung lesen Schlüssel bzw. Verknüpfung, Person und Wort unter der
Sperre erneut. Ein Login, der die Sperre
zuerst hält, öffnet seine Sitzung, die eine wartende Sperre oder Entziehung
danach beendet; eine Entscheidung, die zuerst abschließt, weist den Login ab
(Passkey mit der üblichen Antwort wie auf eine falsche Signatur, Domänen-Login
mit `sso_revoked`/`person_disabled`, Einrichtungswort mit „unbekannt, schon
benutzt oder abgelaufen“). Damit legt keine Anmeldung mehr eine Sitzung an,
die eine gleichzeitige Weg-Entscheidung nicht sieht (Nachweis:
`callbackLock.db.test.ts`, `stateLock.db.test.ts`, `setupLock.db.test.ts`). Die
Sperre hängt an der Transaktion des Logins, nicht an einer zweiten
Pool-Verbindung; sie wirkt clusterweit und wartet höchstens fünf Sekunden
(`lock_timeout`).

**Kein Restrisiko mehr im Einrichtungswort (Wave 5).** Das in Wave 4
dokumentierte Fenster ist geschlossen: die Einlösung öffnet ihre Sitzung in
derselben Transaktion, in der sie die Sperre hält, und ein zweites Rennen um
dasselbe Wort bekommt die übliche Absage statt eines Serverfehlers. Ein
Passkey-Reset zieht offene Einrichtungsworte mit den Schlüsseln ein — in der
Konsole und über `person passkey-reset` —, sodass ein altes Wort nach einem
Reset keine neue Sitzung und keinen neuen Schlüssel mehr öffnet. Der
Wiederherstellungscode bleibt der Weg des Eigentümers; die Konsole sperrt und
entzieht ihn nicht, deshalb entsteht dort im Konsolenbetrieb kein Fenster.

## 6. Nicht-Ziele

- Kein Löschen von Verknüpfungen (die Zeile bleibt als Nachweis).
- Kein nachträgliches Verknüpfen einer zweiten Domänen-Identität an dieselbe
  Person über die Konsole (bestehendes Verhalten: ein neues Subjekt legt eine
  neue Person an).
- Kein Massen-Entzug, kein Import, keine Gruppenpflege.
- Keine Änderung am Notfall-CLI: eine Entziehung ist kein Ausfallfall; die
  Sperre der Person (`person lock`) bleibt der Notfallweg und beendet die
  Sitzungen ebenfalls.
- Keine Änderung an der Sitzungs-View `verbindung` oder am Audit-Export. (Der
  Wave-5-Index `ledger_entry_connection_ordnung` beschleunigt den Filter der
  View; die Sicht selbst bleibt unverändert — siehe `CHANGELOG.md` und
  `docs/wave-5-rustdesk-wartungszentrale.md`.)

## 7. Referenzvergleich (öffentlich beobachtbares Verhalten)

| Referenzprodukt | Beobachtbares Verhalten | Unser Schnitt |
| --- | --- | --- |
| Microsoft Entra ID Admin Center | Anmeldemethoden eines Kontos lassen sich entziehen; das Konto bleibt bestehen; ein Protokolleintrag hält den Vorgang fest. | Verknüpfung entziehen, Person bleibt, Ledger-Eintrag. |
| RustDesk Server Pro | Benutzer mit Domänenanbindung lassen sich deaktivieren, ohne die Gerätezuordnung zu verlieren. | Personenzustand und Verknüpfung sind getrennt: Sperren und Entziehen sind zwei Vorgänge. |

Der Unterschied zu beiden Referenzen ist gewollt: die Entziehung ist
rückholbar (Wiederherstellen) und durch die Sackgassen-Regel abgesichert.
