# Ausfallplan & Notfall-Runbook

Verbindliches Notfall-Handbuch für Betrieb und Support der **RustDesk Wartungszentrale** (Konsole + selbstgehostete `hbbs`/`hbbr`-Server + Kunden-Clients).

---

## Grundregeln im Störungsfall

1. **Zuerst beobachten & protokollieren:** Uhrzeit, betroffene Komponente (`Konsole`, `hbbs`/`hbbr`, Zone `kunden` oder `intern`), exakte Fehlermeldung notieren.
2. **Nichts ungesichert löschen oder neu initialisieren:** Insbesondere niemals das `data/`-Verzeichnis von `hbbs`/`hbbr` entfernen, solange kein verifiziertes Key-Backup bereitliegt — ein Neustart ohne `id_ed25519` erzeugt neue Keys und sperrt alle bestehenden Clients aus.
3. **Keine Geheimnisse in Tickets/Screenshots:** Niemals private Keys, `.env`-Dateien, Passwort-Tresor-Inhalte oder Kunden-Passwörter weitergeben.

---

## Fall 1: Wartungszentrale-Konsole oder Datenbank ausgefallen

- **Woran man es merkt:** Die Weboberfläche (`https://wartung.<domain>`) ist nicht erreichbar; Geräte melden Heartbeats vergeblich.
- **Was weiterläuft:** **Die Fernwartung selbst läuft vollständig weiter!** `hbbs` und `hbbr` arbeiten unabhängig von der Web-Konsole, und jedes Gerät behält seine lokalen Härtungs- und Zustimmungsregeln (`confirm` / `password`).
- **Wiederherstellung:**
  ```bash
  cd deploy/console-stack
  docker compose ps
  docker compose logs --tail 80 console postgres
  docker compose up -d
  ```
- **Nach einem DB-Backup-Restore:** Immer zuerst die Nachweis-Kette gegen das externe Anker-Volume prüfen:
  ```bash
  docker compose run --rm cli npm run cli -- anchor create
  ```
  *(Schlägt fehl, falls die Datenbank auf einen Stand vor dem letzten externen Anker zurückgespielt wurde — so wird Manipulation oder Datenverlust sofort sichtbar.)*
- **Aktionen ohne Weboberfläche (Datenbank läuft):** Gerät sperren oder freigeben, ohne auf die Konsole zu warten:
  ```bash
  docker compose run --rm cli npm run cli -- device lock <rustdeskId> --by <adminName> [--uuid <anfangDerUuid>]
  docker compose run --rm cli npm run cli -- device unlock <rustdeskId> --by <adminName> [--uuid <anfangDerUuid>]
  ```
  Dieselben Wege gibt es für Personen (`person list`, `person lock`, `person unlock`, `person passkey-reset`, siehe Fall 4). Jede Aktion steht in der Protokollkette, getragen von der Person aus `--by` und dem Konto des Betriebssystems.
- **Die Fernwartungs-Sitzungen ohne Weboberfläche lesen:** Die Sitzungen stehen sonst unter `/sitzungen` im Browser (Gerät, Mandant, Zone, Beginn, Ende, Dauer, Nachweis im Audit-Log). Ohne Weboberfläche liest dieselbe View die Kommandozeile, von Anfang an und seitenweise:
  ```bash
  docker compose run --rm cli npm run cli -- connection list --device <rustdeskId>
  ```

---

## Fall 2: RustDesk Server (`hbbs` / `hbbr`) oder Host ausgefallen

- **Woran man es merkt:** Clients zeigen „Nicht bereit / Verbindung fehlgeschlagen“; Ports `21115–21117` (TCP) oder `21116` (UDP) antworten nicht.
- **Was weiterläuft:** Ist die Zone `intern` (`21125–21127`) auf einem separaten Host betrieben, bleibt der interne Admin-Notzugang unberührt.
- **Diagnose & Wiederherstellung:**
  1. Port-Erreichbarkeit testen: `Test-NetConnection <SERVER_HOST> -Port 21116`
  2. Container prüfen:
     ```bash
     cd /docker/rustdesk-server   # bzw. /docker/rustdesk-intern
     docker compose ps
     docker compose logs --tail 50
     docker compose restart
     ```
  3. **Key-Verlust / Server-Umzug:** Auf dem Ersatzsystem zuerst das verschlüsselte Backup aus `backup-keys.sh` in `data/` wiederherstellen (`chmod 600 data/id_ed25519`), **bevor** `hbbs`/`hbbr` gestartet werden. Dadurch behalten alle ausgerollten Kundenpakete und 1-Klick-EXEs sofort wieder ihre Gültigkeit.

---

## Fall 3: Zonen-Schlüssel (`id_ed25519.pub` oder Server-Key) kompromittiert

- **Woran man es merkt:** Private Server-Keys aus `data/` wurden offengelegt oder unbefugte Registrierungen/Relay-Alarme tauchen in `/var/log/rustdesk-alerts.log` auf.
- **Wichtig:** Ein bekannter Public Key erlaubt noch keinen Bildschirmzugriff auf geschützte Geräte (`Arbeitsplatz` verlangt Bildschirm-Bestätigung; `Server` verlangt das 20-stellige Zufallspasswort), erlaubt aber Anklopfen bei der Instanz. Bei geleaktem **Private Key (`id_ed25519`)** muss sofort rotiert werden.
- **Schritte:**
  1. Nur die betroffene Zone (`kunden` **oder** `intern`) rotieren — die jeweils andere Zone bleibt unberührt.
  2. Server stoppen, altes `data/`-Schlüsselpaar sichern & ersetzen, Container neu starten (`-k _` lehnt fortan alte Keys ab).
  3. Neue 1-Klick-EXEs (`build-oneclick.mjs`) und QR-Codes (`make-setup-qr.mjs`) mit dem neuen Public Key erzeugen und auf die betroffenen Geräte ausrollen.
  4. Vorfall und Zeitstempel dokumentieren; Server-Logs und Audit-Kette (`/audit`) auf fremde Anmeldungen prüfen.

---

## Fall 4: Passkey verloren oder Mitarbeiter-Austritt

### Passkey verloren (Eigentümer oder Admin)
1. Bei Verdacht auf Diebstahl: Konto sofort durch einen anderen Admin unter `/benutzer` sperren lassen.
2. Eigentümer (`owner`): Die Web-Wiederherstellung ist standardmäßig geschlossen (`ALLOW_WEB_RECOVERY=0` → `/wiederherstellung` antwortet mit 404). Kurzzeitig freischalten: per SSH in `deploy/console-stack/.env` `ALLOW_WEB_RECOVERY=1` setzen und die Konsole neu starten. Dann einen der beim Bootstrap gesicherten Einmal-Wiederherstellungscodes unter `/wiederherstellung` eingeben, sofort einen neuen Passkey unter `/einrichtung` registrieren und danach den Wert wieder auf `0` schließen.
3. Andere Rollen (`admin`, `technician`, `observer`): Ein Admin setzt die Passkeys unter `/benutzer` zurück und händigt ein neues 15-Minuten-Einrichtungswort aus. Ohne Weboberfläche per CLI: `person passkey-reset <name> --by <adminName>` druckt das neue Wort, danach `person unlock <name> --by <adminName>`.

### Mitarbeiter-Austritt (Checkliste)
1. Konto sofort sperren — über `/benutzer` oder, wenn die Konsole ausfällt, per CLI: `npm run cli -- person lock <name> --by <adminName>` (bei OIDC Domain-SSO zusätzlich AD/Entra-Gruppe entziehen).
2. Liste der betroffenen Mandanten und genutzten Server-Zugänge im Audit-Log (`/audit`) prüfen.
3. Geräte-Passwörter von Servern (`Variante 2b`), auf denen die Person Vollzugriff hatte, rotieren.

---

## Fall 5: Missbrauchs- oder Dauer-Offline-Alarme

- **Relay-Alarme:** Der Timer `rustdesk-alerts.timer` wertet Ablehnungen (`Relay authentication failed`) und blockierte Adressen aus und loggt nach `/var/log/rustdesk-alerts.log`. Bei auffälligen Spitzen Firewall-Regeln/IP-Rate-Limits prüfen.
- **Stumme Geräte:** Geräte ohne Lebenszeichen über 24 Stunden werden in `/geraete` als auffällig/offline markiert (prüfen: Gerät aus, Firewall auf Port `443` für `wartung-api.*`, oder `api-server`-URL am Client veraltet).

---

## Empfohlener Übungsplan (Regelbetrieb)

| Intervall | Übung | Erwartetes Ergebnis |
| --- | --- | --- |
| Monatlich | `restore-test.sh` für `hbbs`/`hbbr`-Key-Backups + PostgreSQL-Restore-Probe | Ausgabe `RESTORE_OK` und saubere Ketten-Prüfung auf `/audit` |
| Vierteljährlich | Konsole kurz anhalten (`docker compose stop console`) & laufende RustDesk-Sitzung prüfen | Bestehende Fernwartung bleibt aktiv; Konsole startet nachher sauber mit intakter Kette |
| Vierteljährlich | `/wiederherstellung` / Passkey-Reset testen | Wiederherstellungs-Codes funktionieren und stehen vollständig im Ledger |
