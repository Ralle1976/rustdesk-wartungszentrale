# Support- & Betriebshandbuch

Praxisleitfaden für Support-Mitarbeiter und Administratoren: Welches Paket bekommt welcher Kunde, wie läuft der Alltag in der Konsole und wie löst man die häufigsten Störungen in unter zwei Minuten?

---

## 1. Welches Paket bekommt welcher Kunde? (Entscheidungsmatrix)

| Situation beim Kunden | Empfohlenes Artefakt | Adminrechte beim Kunden | Verhalten |
| --- | --- | --- | --- |
| **Einmalige Schnellhilfe / kein Dauerservice** | **`Wartung-Spontan.exe`** *(Variante 1)* | **Nein** | Startet ohne Installation und ohne PowerShell. Kunde muss eingehende Sitzung aktiv am Bildschirm bestätigen. Beim Schließen bleiben keine Dienste zurück. |
| **Betreuter Büro-Arbeitsplatz (DSGVO / BSI)** | **`Wartung-Festzugang-Arbeitsplatz.exe`** *(Variante 2a)* | **1× UAC** | Installiert den Dienst dauerhaft und härtet ihn nach BSI OPS.1.2.5 (Bestätigung am Bildschirm erforderlich, Direct-IP aus, LAN-Suche aus, Whitelist auf eigenen Server). |
| **Unbeaufsichtigter Server / Kiosk / Headless** | **`Wartung-Festzugang-Server.exe`** *(Variante 2b)* | **1× UAC** | Wie Arbeitsplatz, setzt aber `approve-mode=password` mit einem lokal per Windows CNG erzeugten 20-stelligen Zufallspasswort und schützt `new-device.txt` per SDDL (`SYSTEM` + `Administrators`). |
| **Linux-Arbeitsplatz oder -Server** | **`install-rustdesk-linux.sh`** *(mit `--type workstation` oder `server`)* | **`sudo`** | SHA-256-verifiziertes Systempaket, Systemdienst + dieselben Hardening-Regeln. |
| **Smartphone / Tablet (Android & iOS)** | **Offline-QR aus `make-setup-qr.mjs`** | **Nein** | Kunde scannt 1× den QR-Code in der RustDesk-App → Server, Public Key und `https://wartung-api...` werden sofort übernommen. |

> **Wichtige Support-Regel:** Geben Sie Kunden bei Variante 1 & 2a niemals pauschale Server-Schlüssel im Klartext zum Abtippen mit. Die native 1-Klick-EXE und der QR-Code tragen Server und Public Key bereits gekapselt mit.

---

## 2. Tagesablauf im Support

### A. Neues Gerät in der Konsole annehmen
1. Kunde startet die 1-Klick-EXE bzw. scannt den QR-Code (`--api https://wartung-api.<ihre-domain>`).
2. Alle 15–18 Sekunden meldet sich der Client per `/api/heartbeat` + `/api/sysinfo` bei der Konsole.
3. Unter `/geraete` erscheint das neue Gerät zunächst im Zustand **`pending`** (unbekannt).
4. Admin (`owner`/`admin`) ordnet das Gerät einem Mandanten zu → Status wechselt auf **`active`**, alle künftigen Sitzungen landen mandantensauber im Audit-Ledger (`/audit`).
5. Mehrere wartende Geräte lassen sich in einem Zug freigeben (**Sammel-Freigabe**, bis 100 je Durchgang) — mit Rückfrage und Teilergebnissen (zugeordnet / abgelehnt / „Ergebnis unbekannt“); die RustDesk-ID in der Liste führt auf die **Geräte-Detailseite** des Geräts (Inventar, Zustand, Heartbeat, Verwaltungsverlauf, Sitzungsmeldungen).

### B. Spontan-Hilfe leisten
1. Kunde lädt `Wartung-Spontan.exe` herunter und klickt **„Fernwartung starten“**.
2. Kunde nennt am Telefon seine **RustDesk-ID** und bestätigt das Einmal-Fenster.
3. Nach Beenden der Sitzung werden temporäre Startdateien sauber aufgeräumt.

### C. Nachweis & Audit prüfen
1. Unter `/sitzungen` stehen die Fernwartungs-Sitzungen: Gerät, Mandant, Zone, Beginn, Ende und Dauer. Filter nach RustDesk-ID, Zone und Zeitraum; von dort führt „Protokoll“ in das Audit-Log des Geräts. Die gefilterte Liste lässt sich oben als **CSV** (öffnet direkt in Excel) oder **JSON** exportieren — als Nachweis für den Kunden; jeder Export wird selbst protokolliert.
2. Unter `/audit` nach Mandant, Gerät oder Zeitraum (MEZ/MESZ) filtern.
3. Mit **„Integrität prüfen“** die komplette SHA-256-Kette gegen den externen Anker verifizieren.
4. Monatsbericht bei Bedarf als CSV oder JSON exportieren (jeder Export wird selbst protokolliert).

### D. Fernsteuerung über das 3D-VR-Steuerpult (`/steuerpult`)
- Ab `1200 px` Viewport-Breite steht neben dem Bedienfeld der **WebXR-3D-Raum** mit deutscher QWERTZ-Tastatur, Trackpad und Monitorwahl bereit (benötigt `RUSTDESK_GATEWAY_URL=wss://...` für Live-Übertragung; ohne gesetztes Gateway läuft der Raum im sicheren Vorschau-/Protokollmodus).
- Rollen mit reinem Leserecht (`auditor`, `observer`) sehen das Raum-Interface im Read-Only-Modus und erhalten aus Sicherheitsgründen **keine** Gateway-Adresse.

### E. Mitarbeiter-Austritt oder Domänenkonto verloren
1. Unter `/benutzer` in der Zeile der Person, Spalte **„Domänen-SSO“**, beim Anbieter **„Entziehen“** wählen und die Rückfrage bestätigen. Alle offenen Sitzungen der Person enden sofort; jeder spätere SSO-Login wird abgewiesen und im Audit-Log als `sso_login_denied` mit dem Grund „der Zugang über das Domänenkonto wurde entzogen“ geführt.
2. Der Passkey der Person bleibt gültig. Soll auch dieser Weg enden, zusätzlich **„Sperren“** oder **„Passkey zurücksetzen“** wählen.
3. Kommt die Person zurück (oder war die Entziehung ein Irrtum), beim selben Eintrag **„Wiederherstellen“** wählen. Der nächste SSO-Login funktioniert dann wieder; eine zwischenzeitliche Kontosperre bleibt bestehen und wird separat über **„Aktivieren“** aufgehoben.
4. Hätte die Person danach keinen Weg mehr hinein (kein Passkey, keine andere Verknüpfung, kein offenes Einrichtungswort), verweigert die Konsole die Entziehung und nennt den Weg: erst **„Passkey zurücksetzen“** (neues Einrichtungswort), dann entziehen. Der Eigentümer ist von der Entziehung ausgenommen; sein Weg zurück sind die Wiederherstellungscodes.

---

## 3. Troubleshooting-Playbook (Support-Kurzcheck)

| Symptom | Ursache | Sofortlösung |
| --- | --- | --- |
| **Konsole antwortet unter Browser-URL mit `404`** | `CONSOLE_HOST` und `DEVICE_API_HOST` wurden versehentlich auf denselben Hostnamen gesetzt (`proxy.ts` blockt UI-Routen auf API-Hosts). | Zwei getrennte Hostnamen setzen, z. B. `wartung.example.com` (UI) und `wartung-api.example.com` (Geräte-API) + `console` neu starten. |
| **Client verbindet zum Server, erscheint aber nicht in `/geraete`** | `api-server` am Client fehlt oder `DEVICE_ZONES` enthält den API-Hostnamen nicht exakt. | In `deploy/console-stack/.env` prüfen: `DEVICE_ZONES=wartung-api.<domain>=kunden`. Am Client `api-server` über QR oder `build-oneclick.mjs` setzen. |
| **Mobile App meldet „Invalid QR code“** | QR-Code wurde extern ohne `config=`-Prefix oder Standard-Base64 statt URL-safe reversed Base64 erzeugt. | Ausschließlich `node deploy/client-setup/make-setup-qr.mjs --host ... --key ... --api https://... --out ...` verwenden (verifiziert sich selbst via `jsQR`). |
| **Verbindung scheitert / Timeout bei „Verbunden mit Relay…“** | Firewall blockiert RustDesk-Ports am Server oder auf Kundenseite. | Am Server TCP `21115`, `21116`, `21117` und **UDP `21116`** öffnen (für `intern` zusätzlich `21125–21127`). Ausgehend beim Kunden reicht meist TCP `443` / `21116–21117`. |
| **Windows SmartScreen warnt beim Start der `Wartung-*.exe`** | Die erzeugten Kunden-EXEs wurden nach `wartung-pack.exe` noch nicht Authenticode-signiert. | Nach `build-oneclick.mjs` immer `signtool.exe sign /fd SHA256 /tr http://timestamp.digicert.com /td SHA256 /a dist\one-click\Wartung-*.exe` ausführen. |
| **Administrator-Passkey verloren** | Browser-/Geräte-Passkey gelöscht oder neues Gerät. | `ALLOW_WEB_RECOVERY` ist standardmäßig geschlossen (`0` → `HTTP 404` auf `/wiederherstellung`, auf `/anmeldung` bewusst verdeckt). Per SSH in `deploy/console-stack/.env` kurzzeitig `ALLOW_WEB_RECOVERY=1` setzen, `console` neu starten, unter `/wiederherstellung` Einmal-Code einlösen und danach sofort wieder auf `0` schließen. |
| **`CLI`-Start meldet fehlenden Ketten-Anker** | Erststart ohne initialen `anchor create` oder Volume-Mount-Rechte. | `docker compose run --rm cli npm run cli -- anchor create` ausführen; das Anker-Volume muss für den Web-Container (`UID 1001`) lesbar (`0644`/`0755`) sein. |
