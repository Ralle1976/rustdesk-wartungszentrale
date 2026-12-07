# Ausfallplan Fernwartung

Stand: 2026-11-24 · Stufe 0 · Grundlage: Design, Abschnitt 10 und 13.1 Nr. 4, und das Runbook des RustDesk-Servers (`deploy/rustdesk-server/README.md`)

## Zuerst immer

1. Uhrzeit notieren und dazu, was zu sehen ist: Fehlermeldung, Gerät, Kunde. Nicht raten.
2. Den Fall unten suchen und die Schritte von oben nach unten abarbeiten.
3. Den Eigentümer informieren. Erreichbarkeiten stehen bewusst nicht in diesem Plan; sie gehören in ein Kontaktblatt (gibt es noch nicht).
4. Nichts löschen, nichts neu aufsetzen, keine Einstellung lockern, bevor der Fall feststeht.
5. Keine Schlüssel, Passwörter oder Adressen in Chat, Ticket oder Screenshot.
6. Steht der Fall nicht hier: nur den Eigentümer informieren und warten. Fehlt eine Sitzungsmeldung, bleibt die Sitzung „unvollständig" und wird nicht ergänzt.

## Was heute existiert

| Baustein | Stand | Was es heute ersetzt |
|---|---|---|
| RustDesk-Server „kunden" (`rustdesk-hbbs`, `rustdesk-hbbr`) | läuft im Test-Betrieb auf dem VPS | nichts |
| Instanz „intern" mit eigenem Schlüssel | läuft seit 2026-11-24 im Test-Betrieb auf dem VPS (`/docker/rustdesk-intern`, Ports 21125 bis 21127) | eigene Geräte sind noch nicht dorthin umgezogen |
| Wartungszentrale: Konsole, Nachweis-Kette, Passwort-Tresor, Kundenportal | gibt es noch nicht | Fernwartung direkt über den RustDesk-Client, Sitzungsprotokoll von Hand |
| Zeitfenster und Freigaben | gibt es noch nicht (Stufe 4) | Zustimmung am Gerät oder dauerhaftes Passwort, am Gerät gesetzt |
| Alarm bei abgewiesenen Relay-Anmeldungen, blockierten Adressen und doppelten Geräte-IDs | läuft seit 2026-11-24 (Timer auf dem VPS, Protokoll `/var/log/rustdesk-alerts.log`). Die Meldung an den Eigentümer ist noch nicht eingerichtet | niemand liest das Alarmprotokoll von selbst |
| VPN zu eigenen Geräten | gibt es noch nicht (Stufe 3) | nicht belegt |
| Sicherung der Serverschlüssel mit Restore-Test | erledigt am 2026-11-24 für beide Instanzen (`bash /docker/rustdesk-tools/backup-keys.sh`, Restore-Test bestanden). Die Kopie außerhalb des Servers fehlt | ohne diese Kopie gilt die Sicherung bei einem Verlust des VPS als fehlend |

Die Fälle 3 bis 5 setzen die drei Zonen aus Abschnitt 6 des Designs voraus. Dieser Vorschlag wartet laut Kopf des Designs noch auf die Bestätigung des Eigentümers.

### Fall 1: Wartungszentrale ausgefallen
- **Woran man es merkt:** Laut Design durch einen Alarm an den Eigentümer, ausgelöst von einer externen Überwachung. Beides gibt es noch nicht, deshalb kann dieser Fall heute nicht auftreten.
- **Was weiterläuft:** Die Fernwartung vollständig. Jedes Gerät behält seine Einstellungen.
- **Schritte:**
1. Ausfall notieren: Uhrzeit, Fehlermeldung.
2. Eigentümer informieren.
3. Weiterarbeiten wie gewohnt direkt über den RustDesk-Client.
4. Freigaben und Anfragen aus dem Kundenportal gibt es während des Ausfalls nicht. Es gilt, was am Gerät eingestellt ist: Bestätigung am Gerät oder Passwort.
5. Nicht an der Konsole vorbei in ihrer Datenbank arbeiten.
- **Wiederherstellen:** Konsole neu starten; das Verfahren gehört ins Runbook der Konsole (gibt es noch nicht). Beim Start beendet die Konsole zuerst alle abgelaufenen Zeitfenster.
- **Übung:** Vierteljährlich Konsole anhalten, Fernwartung an zwei Geräten prüfen, Alarm prüfen, Konsole neu starten (ab Stufe 2).

### Fall 2: Ausfall während eines Zeitfensters
- **Woran man es merkt:** Die Konsole ist weg oder erreicht das Gerät nicht mehr. Das Gerät merkt nichts davon.
- **Was weiterläuft:** Der Arbeitsplatz bleibt bis zum nächsten Kontakt mit der Konsole im Modus `password`, also mit Passwort erreichbar. Die laufende Sitzung läuft weiter. Ein Zeitfenster dauert höchstens 4 Stunden.
- **Schritte:**
1. Sitzung ordentlich beenden. Die Uhrzeit des Fensterendes notieren.
2. Nach dem Fensterende nicht noch einmal verbinden, auch wenn das Passwort noch geht.
3. Konsole wiederherstellen (Fall 1). Beim Start beendet sie zuerst alle abgelaufenen Zeitfenster.
4. Prüfen, ob der Arbeitsplatz wieder auf `confirm` steht: Eine neue Verbindung muss auf eine Bestätigung am Gerät warten. Eine Anzeige dafür in der Konsole gibt es noch nicht.
5. Bleibt die Konsole länger weg: den Ansprechpartner des Kunden informieren. Den Modus nur am Gerät selbst zurücksetzen (`rustdesk.exe --option approve-mode click`, als Administrator, wie im Runbook beschrieben). Ob derselbe Befehl über das Terminal einer laufenden Sitzung wirkt, ist NICHT VERIFIZIERT.
- **Wiederherstellen:** Erst mit dem nächsten Kontakt des Geräts zur Konsole. Bis dahin bleibt der Arbeitsplatz unbeaufsichtigt erreichbar.
- **Übung:** Vierteljährlich an einem Testgerät: Zeitfenster öffnen, Konsole anhalten, Fenster ablaufen lassen, Zustand prüfen, Konsole starten, Zurücksetzen prüfen (ab Stufe 4).

### Fall 3: RustDesk-Server „kunden" oder VPS ausgefallen
- **Woran man es merkt:** Verbindungen zu mehreren Geräten scheitern oder die Geräte stehen auf offline (genaue Anzeige NICHT VERIFIZIERT). Eine Überwachung, die alarmiert, gibt es noch nicht.
- **Was weiterläuft:** Die Instanz „intern" bleibt unberührt (Design). Steht sie noch auf demselben VPS, fällt sie mit aus. Laufende Direktverbindungen bleiben vermutlich bestehen, Relay-Sitzungen brechen beim Ausfall von `rustdesk-hbbr` ab (NICHT VERIFIZIERT).
- **Schritte:**
1. An zwei Geräten verschiedener Kunden testen. Betrifft es nur eines: Fall 7.
2. Die Ports 21115 bis 21117 (TCP) von außen testen, zum Beispiel mit `Test-NetConnection <Adresse> -Port 21116` in PowerShell. Die Adresse steht im Runbook.
3. Per SSH auf den VPS (`ssh <vps-host>`, dann `cd /docker/rustdesk-server`) und mit `docker compose ps` prüfen, ob `rustdesk-hbbs` und `rustdesk-hbbr` laufen.
4. `docker compose logs --tail 50` lesen. Freien Platz mit `df -h` prüfen.
5. `docker compose restart`. Warten, dann erneut an zwei Geräten testen.
6. Läuft es noch nicht und gab kurz vorher ein Update oder eine Änderung an `.env` oder Firewall: Rollback nach Runbook (`deploy/rustdesk-server/README.md`, Abschnitt „Betrieb": das vorher selbst gebaute Image über seinen Digest, dann `docker compose up -d`). Reicht das nicht, bleibt das offizielle Image der letzte Ausweg (`RUSTDESK_SERVER_IMAGE=rustdesk/rustdesk-server` in `.env`). Nur mit dem Eigentümer, weil das Team das offizielle Image bewusst verlassen hat. Das offizielle Image kam am 2026-11-24 mit denselben Schlüsseln aus `data/` zurecht.
7. Fehlt `data/` mit dem Schlüsselpaar: Container mit `docker compose stop` anhalten und erst starten, wenn die Sicherung zurückgespielt ist. Sonst erzeugen die Container beim Start automatisch ein neues Schlüsselpaar (am 2026-11-24 im Protokoll des ersten Starts gesehen), und dann müssen alle Clients neu eingerichtet werden.
8. SSH geht nicht: Der VPS ist weg. Im Kundenkonto des Hosters (Hostinger) den Zustand ansehen und neu starten. Der Weg dort ist NICHT VERIFIZIERT: einmal bei Tag durchgehen und hier eintragen. Den VPS nicht neu installieren lassen, solange `data/` keine Sicherung hat.
9. Bleibt der VPS tot: nach dem Runbook-Abschnitt „Umziehen auf einen anderen Server" umziehen. Das kostet Geld und entscheidet der Eigentümer. Steht im Client eine feste Adresse, müssen alle Clients umgestellt werden; heute ist das so.
- **Wiederherstellen:** Sobald zwei Geräte wieder erreichbar sind. Danach den Vorfall notieren: Ursache, Dauer, Maßnahmen. Vereinbarte Termine, die nicht gehalten werden können, dem Kunden sagen.
- **Heute ersetzt durch:** nichts. Ohne den VPS gibt es keine Fernwartung über RustDesk, dann bleibt das Telefon mit jemandem vor Ort.
- **Übung:** Vierteljährlich Container stoppen und starten und die Dauer messen. Den Umzug einmal an einem Wegwerf-VPS probieren (kostet Geld, entscheidet der Eigentümer).

### Fall 4: VPN zu eigenen Geräten ausgefallen
- **Woran man es merkt:** Der VPN-Client baut keine Verbindung. RDP oder SSH auf eigene Geräte scheitert.
- **Was weiterläuft:** Alles, was Kunden betrifft. Die Zonen sind getrennt (Design).
- **Schritte:**
1. Fehlermeldung und Uhrzeit notieren, einmal neu verbinden. Dann aufhören.
2. Notnagel: vom Admin-Gerät aus über RustDesk „intern" auf das eigene Gerät, für eigene Server mit der Offline-Notfallmappe (Design).
3. Kein Admin-Gerät zur Hand: den Eigentümer oder eine andere Person mit Admin-Gerät unterrichten. Techniker-Geräte tragen den Schlüssel der Zone Intern nicht.
4. Hilft auch das nicht: den Eigentümer informieren. Übrig bleiben jemand vor Ort und, bei eigenen virtuellen Servern, der Zugang über den Hoster (ob es den gibt: NICHT VERIFIZIERT).
- **Wiederherstellen:** Das VPN reparieren. Ein Runbook dafür gibt es noch nicht.
- **Geklärt im Design (2026-11-24):** Der Notnagel hängt nicht mehr von der Konsole ab. Für eigene Server steht das Passwort in der Offline-Notfallmappe des Eigentümers. Für eigene Arbeitsplätze geht der Notnagel nur mit Bestätigung am Gerät oder in einem Zeitfenster. Die Offline-Notfallmappe gibt es noch nicht (Stufe 3). Die Querverbindung (`<id>@<server>?key=<key>`) ist nur im Client-Code belegt und NICHT VERIFIZIERT.
- **Übung:** Vierteljährlich vom Admin-Gerät aus jedes eigene Gerät über „intern" erreichen und die Dauer notieren (ab Stufe 3).

### Fall 5: Schlüssel einer Zone geleakt
- **Woran man es merkt:** Meist spät. Adresse und öffentlicher Schlüssel stehen zum Beispiel in einem öffentlichen Repo, einem Issue oder einem Screenshot, oder jemand meldet es. Ein Alarm für ungewöhnliche Registrierungen gibt es noch nicht.
- **Was weiterläuft:** Die andere Zone bleibt unberührt (Design). Die Geräte der Zone laufen weiter. Aber wer den Schlüssel hat, kann sich an der Instanz anmelden und bei jedem Gerät der Zone anklopfen. Arbeitsplätze mit `confirm` bleiben geschützt, Geräte mit `password` hängen nur noch am Passwort.
- **Schritte:**
1. Fundstelle sichern: Link, Screenshot, Uhrzeit. Nichts weiterverbreiten.
2. Leck schließen lassen. Es gilt trotzdem als geleakt, weil Kopien bleiben können.
3. Eigentümer sofort informieren. Er entscheidet über den Tausch und über die Information der Kunden.
4. Ausmaß bestimmen: Nur Adresse und öffentlicher Schlüssel? Oder auch der private Schlüssel aus `data/` oder Geräte-Passwörter? Im zweiten Fall Kunden sofort informieren und Passwörter tauschen.
5. Tauschen nur in dieser Zone. Nach dem Tausch werden Geräte mit dem alten Schlüssel abgewiesen (`-k _`). Es ist also ein geplanter Ausfall und braucht einen Weg zu jedem Gerät der Zone.
6. Wie das Schlüsselpaar am Server getauscht wird, ist NICHT VERIFIZIERT. Zuerst an der Instanz „intern" üben, nicht an der Instanz „kunden".
7. Danach: Logs auf fremde Anmeldungen prüfen, alte Sicherungskopien vernichten, neuen Schlüssel sichern (Tabelle unten), Vorfall dokumentieren.
- **Wiederherstellen:** Erst, wenn alle Geräte der Zone den neuen Schlüssel tragen.
- **Heute ersetzt durch:** nichts. Es gibt nur eine Instanz, ein Leck träfe alle Kundengeräte.
- **Übung:** Den Tausch einmal an einem Testgerät vollständig durchspielen und die Zeit je Gerät notieren.

### Fall 6: Passkey verloren
- **Woran man es merkt:** Die Person kommt nicht mehr in die Konsole.
- **Was weiterläuft:** Alles andere. Die Fernwartung hängt nicht an der Konsole.
- **Schritte:**
1. Könnte der Passkey in fremden Händen sein: zuerst sperren lassen.
2. Eigentümer: mit einem Wiederherstellungscode anmelden (Ablage in der Tabelle unten), neuen Passkey setzen, verbrauchten Code streichen (ob die Codes einmalig sind, ist offen).
3. Andere Personen: zwei Admins setzen gemeinsam den neuen Passkey (Design). Bis dahin hat die Person keinen Zugang zur Konsole.
4. Sind auch die Wiederherstellungscodes weg: Einen vorgesehenen Weg gibt es noch nicht. Der Eigentümer entscheidet; die Klärung ist offen.
- **Wiederherstellen:** Mit dem neuen Passkey. Danach prüfen, ob die Rechte der Person noch stimmen.
- **Heute ersetzt durch:** nichts. Passkeys gibt es noch nicht, weil es die Konsole noch nicht gibt.
- **Übung:** Vierteljährlich mit einer Testperson: Passkey sperren, zwei Admins setzen neu. Beim Eigentümer nur prüfen, dass die Codes vorhanden und unbenutzt sind.

### Fall 7: Stummes Gerät
- **Woran man es merkt:** Laut Design nach 2 Minuten „offline", nach 24 Stunden in der Liste „stumme Geräte". Die Liste gibt es noch nicht. Heute steht das Gerät im Client auf offline.
- **Was weiterläuft:** Alle anderen Geräte.
- **Schritte:**
1. Sind mehrere Geräte stumm: Fall 3.
2. Letzten Kontakt notieren. Den Ansprechpartner des Kunden anrufen: Ist das Gerät an und im Netz?
3. Am Gerät prüfen: Läuft der RustDesk-Dienst? Zeigt die Konfiguration noch auf unseren Server? Ist der Client noch da?
4. Dienst steht: starten. Client weg: mit dem Kundenpaket neu einrichten. Es setzt ein neues Passwort, das ist festzuhalten.
5. Gerät neu aufgesetzt: Es gilt als unbekannt und muss neu zugeordnet werden (Design).
6. Gerät nur ausgeschaltet: erledigt. Ein Arbeitsplatz ohne Erklärung stumm: dem Eigentümer melden, denn ein entfernter Client kann auch vertuschen.
- **Wiederherstellen:** Von selbst, sobald das Gerät wieder meldet. Danach prüfen, ob die Härte-Einstellungen noch stimmen.
- **Übung:** Vierteljährlich an einem Testgerät den Dienst stoppen, die Zeit bis „offline" notieren, wieder starten.

## Vierteljährliche Übung

Jede Übung mit Datum, ausführender Person und Dauer eintragen. Danach das Kontaktblatt prüfen und jede Abweichung als Aufgabe eintragen; was nicht funktioniert hat, wird am nächsten Tag in diesem Plan berichtigt.

- [ ] Notnagel: vom Admin-Gerät über RustDesk „intern" jedes eigene Gerät erreichen (gibt es noch nicht, ab Stufe 3)
- [ ] RustDesk-Server: Container stoppen und starten, zwei Geräte testen, Dauer notieren
- [ ] Konsole: anhalten, Fernwartung testen, Alarm prüfen, neu starten (gibt es noch nicht, ab Stufe 2)
- [ ] Zeitfenster: Konsole während eines Fensters anhalten, Zustand des Geräts danach prüfen (ab Stufe 4)
- [ ] Stummes Gerät: an einem Testgerät den Dienst stoppen, Dauer bis „offline" notieren
- [ ] Schlüsseltausch: an einem Testgerät neu einrichten, Zeit je Gerät notieren (sobald die Instanz „intern" steht)
- [ ] Passkey verloren: Testperson sperren, zwei Admins setzen neu (ab Stufe 2)
- [ ] Restore: Backups zurückspielen (Design: monatlich ein Restore-Test, vierteljährlich Teil der Notfall-Übung). Backups der Konsole gibt es noch nicht; bis dahin die Serverschlüssel aus der Sicherung in ein Wegwerf-Verzeichnis zurückspielen.

## Was ist wo gesichert

In dieser Tabelle stehen keine Adressen und keine Geheimnisse. Der Eigentümer nennt die Orte mündlich oder über ein versiegeltes Blatt. Eine Sicherung, die nie zurückgespielt wurde, gilt als fehlend.

| Was | Original | Sicherung | Zurückspielen geübt |
|---|---|---|---|
| Schlüsselpaar der Instanz „kunden" | `/docker/rustdesk-server/data/` auf dem VPS | Archiv auf dem VPS: `/docker/backups/rustdesk-keys/`, erstellt mit `bash /docker/rustdesk-tools/backup-keys.sh`. Kopie außerhalb des Servers fehlt (Eigentümer). Fällt `data/` weg, müssen alle Clients neu eingerichtet werden | ja, am 2026-11-24 |
| Schlüsselpaar der Instanz „intern" | `/docker/rustdesk-intern/data/` auf dem VPS | wie „kunden". Kopie außerhalb des Servers fehlt (Eigentümer) | ja, am 2026-11-24 |
| SQLite-Datenbank der RustDesk-Server (`data/`) | beide Instanzverzeichnisse auf dem VPS | nicht gesichert. Inhalt: Geräte-ID, UUID, öffentlicher Geräteschlüssel, IP-Adresse, Zeitpunkt der Registrierung. Sie wird beim Betrieb neu aufgebaut | nein |
| Compose-Datei, `build/`, Runbook | VPS und Projekt-Repository (`deploy/rustdesk-server`) | Projekt-Repository, lokal, ohne Remote (Stand 2026-11-24). Die `.env` liegt nur auf dem VPS; sie enthält weder Passwort noch Schlüssel | nein |
| Datenbank der Wartungszentrale mit Nachweis-Kette | gibt es noch nicht | geplant (Design): täglich verschlüsselt, Restore-Test monatlich, Tages-Stand der Kette außerhalb | nein |
| Hauptschlüssel des Passwort-Tresors | gibt es noch nicht | geplant (Design): Server-Umgebung. Ohne Notfall-Kopie sind alle Geräte-Passwörter verloren | nein |
| Wiederherstellungscodes für Passkeys | gibt es noch nicht | geplant (Design): hinterlegt, offline beim Eigentümer. Empfehlung dieses Plans: getrennt vom Passkey-Gerät | nein |
| Runbook, Ausfallplan, Vertrags-Checkliste | Projekt-Repository (`docs/`) | Projekt-Repository, lokal, ohne Remote (Stand 2026-11-24) | nein |
| Kundenakten | Ablage noch offen (Vertrags-Checkliste, Abschnitt 10) | offen | nein |
