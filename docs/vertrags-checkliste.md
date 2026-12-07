# Vertrags-Checkliste vor dem ersten Kunden

Stand: 2026-11-24 · Stufe 0 „Härten und Organisation" · Grundlage: Design, Abschnitt 14 und 13.1 Nr. 3

> **KEINE RECHTSBERATUNG.** Diese Liste ist nur eine Arbeitshilfe und ersetzt keine Rechtsberatung. Eine Anwältin oder ein Anwalt und, soweit vorhanden, eine Datenschutzbeauftragte oder ein Datenschutzbeauftragter (DSB) müssen jeden Punkt geprüft haben, bevor zum ersten Mal ein Kundengerät ferngewartet wird.

**Arbeiten mit der Liste:** `[ ]` heißt offen, `[x]` heißt erledigt und belegbar. Am Ende jedes Punkts steht, wer ihn erledigt und wer ihn prüft. Der Eigentümer bereitet vor, entscheidet und unterschreibt. Der Anwalt prüft die Rechtstexte. Der DSB berät und überwacht den Datenschutz; entschieden wird vom Eigentümer. Was hier **NICHT VERIFIZIERT** oder **offen** steht, ist nicht geklärt.

## 1. Rolle unter der DSGVO

- [ ] **Datenschutzbeauftragter:** Ob das Unternehmen einen DSB braucht, hängt von Größe und Tätigkeit ab (Art. 37 DSGVO); wer es ist, ist offen. — Eigentümer · prüft: Anwalt
- [ ] **Rolle je Tätigkeit festlegen:** Wer nur nach Weisung des Kunden wartet, ist in der Regel Auftragsverarbeiter (Art. 28 DSGVO); wer selbst über Zweck und Mittel entscheidet, ist verantwortliche Stelle (Art. 4 Nr. 7 DSGVO). — Eigentümer · prüft: Anwalt
- [ ] **Eigene Zwecke abtrennen:** Ein Sitzungsprotokoll, das wir für eigene Zwecke führen, unterliegt nicht der Weisung des Kunden und braucht einen eigenen Rechtsgrund. — Anwalt · berät: DSB
- [ ] **Sichtbare Daten je Kunde:** Bei einer Sitzung können Daten der Beschäftigten sichtbar werden, auch besonders geschützte (Art. 9 DSGVO); ob das zu erwarten ist, wird je Kunde festgehalten. — Eigentümer · prüft: DSB
- [ ] **Datenpanne:** Als Auftragsverarbeiter müssen wir den Kunden ohne unnötige Verzögerung unterrichten, sobald wir eine Verletzung bemerken (Art. 33 Abs. 2 DSGVO); wer den Kunden wie unterrichtet, wird festgelegt, und eine Zeitvorgabe nennt der Anwalt. — Anwalt
- [ ] **Zuständige Aufsichtsbehörde:** Sie hängt vom Sitz des Unternehmens ab und wird hier eingetragen: ______ (offen). — DSB

## 2. Auftragsverarbeitungsvertrag (AVV)

- [ ] **Rechtzeitig und schriftlich:** Der AVV muss vor der ersten Verarbeitung vorliegen, auch in elektronischer Form (Art. 28 Abs. 9 DSGVO); bringt der Kunde ein eigenes Muster mit, wird geprüft, ob es zu unserem Aufbau passt. — Eigentümer · prüft: Anwalt
- [ ] **Pflichtangaben:** Der AVV nennt Gegenstand und Dauer, Art und Zweck, Arten der personenbezogenen Daten, Kategorien betroffener Personen sowie die Pflichten und Rechte des Kunden (Art. 28 Abs. 3 DSGVO). — Anwalt
- [ ] **Weisung:** Wir verarbeiten nur nach dokumentierter Weisung des Kunden und müssen ihn sofort unterrichten, wenn eine Weisung unseres Erachtens gegen Datenschutzrecht verstößt (Art. 28 Abs. 3 DSGVO); festgelegt wird, dass der Wartungsvertrag diese Weisung ist. — Anwalt
- [ ] **Vertraulichkeit:** Jede Person, die zugreifen darf, verpflichtet sich schriftlich zur Vertraulichkeit (Art. 28 Abs. 3 lit. b DSGVO). — Eigentümer · prüft: Anwalt
- [ ] **Technische und organisatorische Maßnahmen (TOM):** Sie gehören als Anlage zum AVV und beschreiben den Aufbau so, wie er bei der Unterzeichnung wirklich ist (Art. 28 Abs. 3 lit. c und Art. 32 DSGVO). — Eigentümer · prüft: DSB
- [ ] **TOM: heutiger Zustand ehrlich:** Heute gilt ein gemeinsamer Serverschlüssel für alle Techniker und es gibt kein zentrales Sitzungsprotokoll (Design, Abschnitt 1); das steht so in der Anlage. — Eigentümer · prüft: DSB
- [ ] **TOM: nichts versprechen, was fehlt:** Konsole, Nachweis-Kette, Passwort-Tresor und Instanz „intern" gibt es noch nicht und stehen deshalb nicht in der Anlage; nach jeder Stufe wird sie angepasst. — Eigentümer · prüft: DSB
- [ ] **TOM: Verschlüsselung belegen:** Sitzungsinhalte sind Ende-zu-Ende zwischen den Geräten verschlüsselt, das Relay leitet nur weiter (belegt am 2026-11-24 im Client-Code, `src/common.rs`: der Sitzungsschlüssel wird mit dem öffentlichen Schlüssel der Gegenstelle versiegelt). Der Eigentümer hält den Beleg für die Anlage bereit. Maßstab laut Design ist der BSI-Baustein „Fernwartung" (OPS.1.2.5), Fassung Edition 2022, am 2026-11-24 im Wortlaut gelesen. — Eigentümer · prüft: DSB
- [ ] **Hosting als Unterauftragsverarbeitung:** Der VPS läuft bei einem externen Anbieter (Hostinger); ob er Unterauftragsverarbeiter ist, prüft der DSB, und Name und Leistung gehören in den AVV. — Eigentümer · prüft: DSB
- [ ] **Weitere Unterauftragsverarbeiter:** Ablage der Backups, Benachrichtigungsdienst und später die Konsole werden in eine Liste eingetragen, weil der Kunde zustimmen und widersprechen kann (Art. 28 Abs. 2 und 4 DSGVO). — Eigentümer · prüft: Anwalt
- [ ] **Serverstandort:** Der VPS steht laut öffentlichem Geo-Dienst in Frankfurt am Main (ermittelt am 2026-11-24 über die öffentliche Adresse, Anbieter Hostinger). Der Eigentümer lässt den Standort vom Hoster bestätigen und klärt, wo später Backups liegen; liegen sie außerhalb der EU, gelten die Regeln für Drittländer (Art. 44 ff. DSGVO). — Eigentümer fragt den Hoster · prüft: Anwalt
- [ ] **Datenbestand des Servers:** Geprüft am 2026-11-24: Die Datenbank auf dem Server speichert je Gerät die RustDesk-ID, die Geräte-UUID, den öffentlichen Geräteschlüssel, die IP-Adresse und den Zeitpunkt der Registrierung. Benutzer- oder Rechnernamen stehen dort nicht. Das kommt in AVV und Verzeichnis. — Eigentümer · prüft: DSB
- [ ] **Mithilfe:** Wir helfen dem Kunden bei Auskünften an Betroffene und bei seinen Pflichten zu Sicherheit, Datenpannen und Datenschutz-Folgenabschätzung (Art. 28 Abs. 3 lit. e und f DSGVO); wer das wie liefert, ist offen. — Anwalt · berät: DSB
- [ ] **Ende der Zusammenarbeit:** Der Kunde wählt, ob seine Daten gelöscht oder herausgegeben werden (Art. 28 Abs. 3 lit. g DSGVO), und was das für Geräte-Einträge und Protokolle heißt, wird festgelegt. — Anwalt
- [ ] **Kontrollen:** Der Kunde darf uns prüfen (Art. 28 Abs. 3 lit. h DSGVO); angeboten werden Bericht, Restore-Test und Einsicht in die TOM statt eines Vor-Ort-Termins. — Eigentümer · prüft: Anwalt

## 3. Verzeichnis von Verarbeitungen (Art. 30 DSGVO)

- [ ] **Als Auftragsverarbeiter:** Das Verzeichnis nennt Name und Kontakt, die Kunden, für die wir tätig sind, den DSB, die Arten der Verarbeitungen je Kunde, Übermittlungen in Drittländer und eine allgemeine Beschreibung der TOM (Art. 30 Abs. 2 DSGVO). — Eigentümer · prüft: DSB
- [ ] **Als verantwortliche Stelle:** Ein zweites Verzeichnis deckt Kundenstammdaten, Verträge, Abrechnung und eigene Protokolle ab (Art. 30 Abs. 1 DSGVO). — Eigentümer · prüft: DSB
- [ ] **Keine Ausnahme für kleine Unternehmen:** Die Erleichterung für Unternehmen mit weniger als 250 Beschäftigten greift voraussichtlich nicht, weil die Verarbeitung nicht nur gelegentlich erfolgt (Art. 30 Abs. 5 DSGVO). — Anwalt
- [ ] **Form und Pflege:** Das Verzeichnis ist elektronisch zu führen und der Aufsichtsbehörde auf Verlangen vorzuzeigen (Art. 30 Abs. 5 DSGVO); wo es liegt, ist offen, und es wird bei jedem neuen Kunden nachgeführt. — Eigentümer · prüft: DSB

## 4. Information an die Beschäftigten des Kunden

- [ ] **Vor dem ersten Fernzugriff:** Der Kunde ist Arbeitgeber und muss seine Beschäftigten informieren, bevor jemand zum ersten Mal auf ein Gerät zugreift (Art. 13 und 14 DSGVO); das stellt der Eigentümer sicher. — Eigentümer · prüft: Anwalt
- [ ] **Form:** Schriftliche Information, Aushang oder Intranet sind möglich, und ob eine Betriebsvereinbarung nötig ist, klärt der Kunde mit seinem Betriebsrat. — Eigentümer · prüft: Anwalt
- [ ] **Bestätigung am Gerät genügt nicht:** Das Klicken auf „Zustimmen" in RustDesk ist keine Einwilligung nach der DSGVO und ersetzt die Information nicht (einschätzen: Anwalt). — Anwalt
- [ ] **Nachweis:** Der Kunde bestätigt Datum und Form der Information schriftlich, und die Bestätigung kommt in die Kundenakte. — Eigentümer
- [ ] **Textvorlage anpassen:** Der Baustein unten wird so geändert, dass jede Aussage für diesen Kunden stimmt, bevor der Text verteilt wird. — Eigentümer · prüft: DSB

```
Information zur Fernwartung unserer IT

Liebe Kolleginnen und Kollegen,
ab dem <Datum> wird unsere IT auch ferngewartet. Dafür arbeitet <Firma>
mit dem Dienstleister <Name>. Er nutzt das Programm RustDesk und einen
eigenen Server.
Was passiert: Eine Technikerin oder ein Techniker verbindet sich mit
einem unserer Geräte, sieht den Bildschirm und bedient es. Dabei kann
sie oder er Daten sehen, die gerade geöffnet sind.
Wann: [Eine Variante behalten.]
A. Nur, wenn Sie die Verbindung am Gerät bestätigen.
B. Auf Geräten ohne feste Nutzer (zum Beispiel Server) auch ohne
   Bestätigung, mit Passwort. Betroffen: <Geräte>. Alle anderen Geräte
   nur nach Ihrer Bestätigung.
Was gespeichert wird: wer wann wie lange mit welchem Gerät verbunden
war. Den Inhalt der Sitzung speichert der Dienstleister nicht. Eine
Aufzeichnung entsteht nur, wenn <Firma> sie ausdrücklich erlaubt hat.
Bitte beachten: Bildschirm sperren, wenn Sie den Arbeitsplatz
verlassen. Vor einer Sitzung Programme schließen, die dafür nicht
nötig sind. Eine unerwartete Verbindung melden bei <Ansprechpartner>.
Fragen zum Datenschutz: <Datenschutzkontakt>.
```

## 5. Sitzungsprotokolle und Aufzeichnungen: Rechtsgrund und Aufbewahrung

- [ ] **Rechtsgrund für Sitzungsprotokolle:** Ein Protokoll enthält, wer wann wie lange auf welchem Gerät war, also personenbezogene Daten der Techniker und oft auch der Nutzer am Gerät; im Auftrag des Kunden gilt dessen Weisung, für eigene Zwecke braucht es einen eigenen Rechtsgrund. — Anwalt · berät: DSB
- [ ] **Aufbewahrungsfrist für Protokolle:** Sie ist noch nicht festgelegt; der Anwalt benennt Frist und Grund, und beides kommt in den AVV und als Löschaufgabe in die Technik. — Anwalt · setzt um: Eigentümer
- [ ] **Nicht löschbare Nachweis-Kette:** Das Design sieht vor, dass Einträge der Kette nie geändert oder gelöscht werden, was einer Löschfrist oder einem Auslöschanspruch widersprechen kann. — Anwalt · berät: DSB (vor Stufe 2)
- [ ] **Was heute protokolliert wird:** Zentral nichts, weil die Konsole fehlt; bis dahin führt jede Person ein Sitzungsprotokoll von Hand (Datum, Techniker, Gerät, Beginn, Ende, Grund), Die Server-Container protokollieren in die Docker-Protokolle (höchstens drei Dateien zu je 10 MB je Container, danach werden die ältesten verworfen): Registrierungen mit Gerät-ID und IP-Adresse sowie Relay-Sitzungen mit IP-Adresse und Uhrzeit, keine Sitzungsinhalte (Stand 2026-11-24). — Eigentümer
- [ ] **Dateipfade:** Sie werden nicht gespeichert, bis der Kunde es einschaltet (Design). — Eigentümer
- [ ] **Aufzeichnung einer Sitzung:** Sie ist standardmäßig aus, der Techniker zeichnet nur mit Zustimmung des Kunden auf, und die Datei bleibt bei ihm, weil es keinen zentralen Speicher gibt. — Eigentümer
- [ ] **Aufzeichnungen regeln:** Rechtsgrund, Ablageort, Zugriff, Löschfrist und Übergabe an den Kunden sind offen, obwohl die Aufzeichnung für Kunden mit höherem Schutzbedarf die zusätzliche Absicherung sein soll (Design, Abschnitt 10). — Anwalt · berät: DSB

## 6. Eigene Beschäftigte (§ 26 BDSG, Betriebsrat)

- [ ] **Rechtsgrund für die Protokollierung:** Die Nachweis-Kette erfasst auch, wann die Techniker arbeiten, etwa nachts, und dafür braucht es eine Rechtsgrundlage nach § 26 BDSG, wobei eine Einwilligung der Beschäftigten wegen des Abhängigkeitsverhältnisses als Rechtsgrund umstritten ist. — Anwalt
- [ ] **Betriebsrat:** Ob das Unternehmen einen hat, ist offen, und falls ja, wird geklärt, ob er bei der Protokollierung mitbestimmt (§ 87 Abs. 1 Nr. 6 BetrVG, ob die Vorschrift passt: offen). — Eigentümer · prüft: Anwalt
- [ ] **Interne Richtlinie Fernwartung:** Wer darf von welchem Gerät aus zugreifen, was wird protokolliert, was passiert bei Verstößen; jede Person unterschreibt. — Eigentümer
- [ ] **Techniker-Geräte:** Ob sie verwaltet oder privat sind und was darauf erlaubt ist, ist offen. — Eigentümer
- [ ] **Schulung:** Datenschutz, Umgang mit sichtbaren Daten, keine Aufzeichnung ohne Zustimmung; die Teilnahme wird dokumentiert. — Eigentümer
- [ ] **Austritt:** Passkey sperren, Rechte entziehen, bekannte Geräte-Passwörter tauschen (Design); als Vorgang gibt es das noch nicht und bis dahin läuft es von Hand. — Eigentümer

## 7. NIS2

- [ ] **Erfassung prüfen:** Ob ein Kleinstanbieter als Dienstleister unter NIS2 fällt, ist laut Design ungeklärt, und das Ergebnis der Prüfung kommt mit Datum und Prüfer hierher: ______. — Eigentümer beauftragt · prüft: Anwalt
- [ ] **Rechtsstand:** Umsetzung in deutsches Recht und Stand am Prüftag sind NICHT VERIFIZIERT. — Anwalt
- [ ] **Kunden, die unter NIS2 fallen:** Sie können Anforderungen an ihre Dienstleister weitergeben, was je Kunde geprüft und im Wartungsvertrag aufgefangen wird. — Eigentümer · prüft: Anwalt
- [ ] **Folgen einer Erfassung:** Welche Pflichten dann gelten, ist NICHT VERIFIZIERT und kommt aus der Prüfung. — Anwalt

## 8. Wartungsvertrag

- [ ] **Umfang:** Welche Geräte und Standorte, zu welchen Zeiten, und was nicht dazugehört (Vor-Ort-Einsatz, Hardware, Updates). — Eigentümer · prüft: Anwalt
- [ ] **Berechtigungen:** Die Techniker brauchen administrative Rechte am Gerät, der Kunde behält seinen eigenen Admin-Zugang, und je Gerät wird festgehalten: Bestätigung am Gerät oder dauerhaftes Passwort. — Eigentümer
- [ ] **Abweichungen vom Standard:** Ein Arbeitsplatz mit dauerhaftem Passwort weicht vom Standard des Designs ab und wird nur mit Grund und Unterschrift des Kunden eingerichtet. — Eigentümer · prüft: Anwalt
- [ ] **Protokollierung:** Was wird protokolliert, wer sieht es, und wie bekommt der Kunde den Monatsbericht. — Eigentümer
- [ ] **Wenn Fernzugriff nicht geht:** Wenn ein Gerät offline ist oder niemand bestätigt, wird festgelegt, wer was macht und wer den Aufwand trägt. — Eigentümer · prüft: Anwalt
- [ ] **Haftung:** Höhe, Ausschlüsse und das Verhalten bei Datenverlust legt der Anwalt fest, und ob wir eine Erreichbarkeit des RustDesk-Servers zusichern, entscheidet der Eigentümer. — Anwalt
- [ ] **Pflichten des Kunden:** Client und Einstellungen nicht entfernen, Ansprechpartner nennen, Beschäftigte informieren, Geräte aktualisieren. — Eigentümer · prüft: Anwalt
- [ ] **Unteraufträge:** Der Vertrag muss erlauben, dass das Hosting eines dritten Anbieters dazwischengeschaltet ist. — Anwalt
- [ ] **Vertragsende:** Die Client-Konfiguration wird am Gerät entfernt, das Gerät abgemeldet und die Daten gelöscht oder herausgegeben. — Eigentümer · prüft: Anwalt
- [ ] **Information bei Ausfall:** Ab wann und wie der Kunde von einem Ausfall erfährt, und umgekehrt bei einer Störung beim Kunden. — Eigentümer · prüft: Anwalt
- [ ] **Weitergabe des RustDesk-Installers:** Das Kundenpaket enthält den unveränderten offiziellen Installer von RustDesk 1.5.3. RustDesk steht unter der AGPL-3.0; der Lizenztext und die Quelltext-Stelle derselben Version liegen seit dem 2026-11-25 bei (README des Pakets, Abschnitt „Herkunft und Lizenz"). Ob auf dem Weg der Übergabe (USB-Stick oder Download) zusätzlich das Quelltext-Archiv mitgegeben werden muss, ist NICHT VERIFIZIERT und klärt der Anwalt. — Eigentümer · prüft: Anwalt
- [ ] **Betrieb des eigenen RustDesk-Servers:** Der Server (rustdesk-server 1.1.16) steht unter der AGPL-3.0 und wird unverändert aus dem öffentlichen Quellcode gebaut; die Commits sind in `build/pins.txt` festgehalten, der Lizenztext und die Herkunftsangaben liegen im Image. Die Quelltext-Pflicht für modifizierte Fassungen (AGPL-3.0 §13) greift heute nicht, weil nichts geändert wurde. Ob für den Netzbetrieb (Fernwartung über den eigenen Server) gegenüber Kunden ein Quelltextangebot nötig ist, ist NICHT VERIFIZIERT und klärt der Anwalt. — Eigentümer · prüft: Anwalt

## 9. Cyber-Versicherung (Fragebogen)

- [ ] **Wahrheit mit Belegen:** Nur mit „ja" geantwortet wird, was heute stimmt und belegt ist, und geplante Dinge (Konsole, Passkeys, zweite Instanz) werden nicht als vorhanden angegeben. — Eigentümer
- [ ] **Belege bereitlegen:** Runbook des Servers, Ausfallplan, Restore-Test, Liste der Berechtigungen, Schulungsnachweise. — Eigentümer
- [ ] **Zu erwartende Themen:** Mehr-Faktor-Authentisierung, Admin-Rechte, Updates, Backups mit Restore-Test, Reaktion auf Vorfälle, Schulung; die echten Fragen stehen im Fragebogen des Versicherers, und diese Aufzählung ist NICHT VERIFIZIERT. — Eigentümer
- [ ] **Lücken:** Was der Fragebogen verlangt und heute fehlt, wird offen hingeschrieben und als Aufgabe in die Stufen des Designs übernommen. — Eigentümer
- [ ] **Deckung, Ausschlüsse, Selbstbehalt:** Zahlen dazu stehen nur im Angebot der Versicherung. — Eigentümer
- [ ] **Vorfall und Änderungen:** Wen wir im Versicherungsfall wie informieren und was wir bei Änderungen melden müssen, wird aus den Vertragsunterlagen abgeschrieben und gehört in den Ausfallplan. — Eigentümer

## 10. Dokumentation je Kunde (Kundenakte)

Die Kundenakte in der Konsole gibt es noch nicht. Bis dahin liegt der Inhalt je Kunde in einer verschlüsselten Ablage; welchen, legt der Eigentümer fest (offen).

- [ ] **Stammblatt:** Name, Standorte und Ansprechpartner für Technik, Fachfragen, Datenschutz und Notfall, mit Erreichbarkeit. — Eigentümer
- [ ] **Verträge:** Wartungsvertrag und AVV mit Status: Entwurf oder unterschrieben, Datum, eigene Vorgaben des Kunden. — Eigentümer
- [ ] **Geräte:** RustDesk-ID, Typ (Arbeitsplatz oder Server), Standort, und wer das Gerät wann eingerichtet hat. — Eigentümer
- [ ] **Zustimmungs-Einstellungen je Gerät:** Der eingestellte Modus und bei Abweichung vom Standard Grund und Datum der Zustimmung des Kunden. — Eigentümer
- [ ] **Berechtigungen:** Welche Techniker dem Kunden zugewiesen sind, seit wann. — Eigentümer
- [ ] **Zugangszeiten:** Wann Fernzugriff erlaubt ist und ob es eine Rahmen-Freigabe gibt; die Verwaltung in der Konsole gibt es noch nicht. — Eigentümer
- [ ] **Information der Beschäftigten:** Datum, Form, Beleg. — Eigentümer
- [ ] **Besonderheiten:** Besonders geschützte Daten zu erwarten, eigene Richtlinien des Kunden, Betriebsvereinbarungen. — Eigentümer · prüft: DSB
- [ ] **Geräte-Passwörter:** Sie gehören nicht in die Kundenakte, der Passwort-Tresor gibt es noch nicht, und wo sie bis dahin liegen, ist offen. — Eigentümer
- [ ] **Sitzungsprotokoll:** Von Hand geführt, bis die Konsole es übernimmt. — Eigentümer
- [ ] **Vertragsende:** Gerät aus der Verwaltung entfernen und den Abschluss dokumentieren. — Eigentümer

**Abschluss:** Ist jeder Punkt `[x]`, unterschreibt der Eigentümer die Liste mit Datum. Sie kommt in die Ablage und wird bei jeder neuen Stufe des Designs erneut geprüft.
