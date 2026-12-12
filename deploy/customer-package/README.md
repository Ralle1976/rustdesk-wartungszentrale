# RustDesk-Kundenpaket (Linux 1-Click & Skript-Fallback)

> **Windows-Empfehlung (ohne PowerShell):** Für Windows 10/11 bitte bevorzugt die nativen C++17 **1-Klick-Installer** unter [`deploy/one-click-builder/`](../one-click-builder/) (siehe [`docs/INSTALLATION_ONECLICK.md`](../../docs/INSTALLATION_ONECLICK.md)) nutzen — sie kapseln Server, Key und optional den Client direkt als `.exe` ohne PowerShell- oder Batch-Skripte.
> Dieses Verzeichnis enthält den produktiven **Linux-Installer (`install-rustdesk-linux.sh`)** sowie die skriptbasierten Windows-Installationsskripte als Fallback/Referenz für die Hardening-Vertragstests.

Richtet einen Windows-PC (Windows 10 oder 11, 64 Bit) oder einen Linux-Rechner (Ubuntu/Debian, Fedora/RHEL, openSUSE, Arch) ohne Klicks für den Fernzugriff über unseren eigenen RustDesk-Server ein.

## Inhalt

### Windows

- `Install-RustDesk.cmd`: Startpunkt für Arbeitsplätze, holt sich Administratorrechte.
- `Install-RustDesk-Server.cmd`: Startpunkt für Server.
- `install-rustdesk.ps1`: das eigentliche PowerShell-Skript.
- `password.ps1`: der Erzeuger des Passworts, in einer eigenen Datei, damit er ohne die Installation geprüft werden kann.
- `bin/rustdesk-1.5.3-x86_64.exe`: offizieller Installer 1.5.3. Seine Prüfsumme ist im Skript fest verankert. Fehlt er, lädt das Skript ihn herunter.

Trockenlauf ohne Änderungen (Windows): `powershell -ExecutionPolicy Bypass -File install-rustdesk.ps1 -DryRun`

### Linux

- `Install-RustDesk-Workstation-Linux.sh`: Startpunkt für Linux-Arbeitsplätze (holt sich bei Bedarf `sudo`).
- `Install-RustDesk-Server-Linux.sh`: Startpunkt für Linux-Server.
- `install-rustdesk-linux.sh`: das eigentliche Bash-Skript (unterstützt Ubuntu/Debian, Fedora/RHEL, openSUSE und Arch auf `x86_64` sowie `aarch64` außer Arch).
- Die beiden Wrapper legen den Gerätetyp fest und brechen bei `--type` ab; der andere Typ geht über `install-rustdesk-linux.sh --type <workstation|server>`.
- `bin/rustdesk-1.5.3-*`: offizielle Pakete der Version 1.5.3 (`.deb`, `.rpm`, `.pkg.tar.zst`). Alle Prüfsummen sind im Skript fest verankert; fehlt das Paket lokal, lädt das Skript es herunter und bricht bei jeder Abweichung hart ab.

Trockenlauf ohne Änderungen (Linux): `bash install-rustdesk-linux.sh --dry-run`

### Gemeinsam

- `RustDesk-LICENCE.txt`: der Lizenztext von RustDesk, siehe „Herkunft und Lizenz“.

## Was das Skript tut

1. Prüfsumme des Installers bzw. Linux-Pakets prüfen. Bei Abweichung bricht es sofort ab, ohne etwas zu installieren.
2. RustDesk unbeaufsichtigt installieren (unter Linux inklusive Aktivierung von `systemd` über `systemctl enable --now rustdesk.service`). Ist der Client schon installiert, wird die Paket-Installation übersprungen.
3. Server und Schlüssel eintragen.
4. Den Zustimmungs-Modus nach Gerätetyp setzen:
   - Arbeitsplatz: Jede Verbindung muss jemand am Gerät bestätigen. Das verlangt das BSI für den Zugriff auf einen Arbeitsplatz (OPS.1.2.5 A2).
   - Server: Verbindungen kommen mit Passwort durch, ohne Rückfrage (unter Linux zusätzlich `allow-linux-headless=Y`).
5. Das Gerät härten:
   - keine Suche im lokalen Netzwerk (ist standardmäßig an und meldet dort ID, Rechnername und Benutzername),
   - kein direkter Zugriff über die IP, nur über unseren Server,
   - Einstellungen lassen sich nicht aus einer laufenden Sitzung heraus ändern,
   - die Sitzung baut sich nach 10 Minuten Untätigkeit ab.
6. Ein zufälliges, 20-stelliges dauerhaftes Passwort setzen, pro Gerät ein anderes. Jedes Zeichen ist gleich wahrscheinlich (die Bytes, die die Verteilung sonst verbiegen würden, werden verworfen).
7. Die Einstellungen vom RustDesk-Dienst zurücklesen und bei Abweichung abbrechen.
8. Die ID auslesen. ID, Gerätetyp und Passwort werden angezeigt und nach `new-device.txt` geschrieben (unter Linux mit restriktiven Rechten `chmod 600` und `umask 077`, unter Windows nur für den aktuellen Benutzer, `SYSTEM` und Administratoren lesbar und nie mit den Rechten des Ordners angelegt).

Bricht der Windows-Lauf **nach** dem Setzen des Passworts ab, wird das Passwort trotzdem angezeigt und in `new-device.txt` geschrieben. Sonst wäre das Gerät für niemanden mehr erreichbar.

## Verwendung

### Windows

1. Den Ordner auf den Ziel-PC kopieren (USB-Stick oder Download).
2. Für einen Arbeitsplatz `Install-RustDesk.cmd` doppelklicken, für einen Server `Install-RustDesk-Server.cmd`. Die Windows-Abfrage zu Administratorrechten bestätigen.
3. ID und Passwort aus dem Fenster abtippen, im Passwortmanager eintragen und `new-device.txt` löschen.

### Linux

1. Den Ordner auf den Ziel-Rechner kopieren (USB-Stick oder Download).
2. Im Terminal ausführen:
   - Arbeitsplatz: `bash Install-RustDesk-Workstation-Linux.sh`
   - Server: `bash Install-RustDesk-Server-Linux.sh`
3. Hinweis zu **X11 vs. Wayland / DRM-Capture**:
   - Unter **X11** funktioniert der Zugriff (inklusive unbeaufsichtigtem Server-Zugriff) direkt.
   - Unter **Wayland** erfordert unbeaufsichtigter Zugriff je nach Desktop DRM/KMS-Capture oder auf Debian/Ubuntu (`x86_64`) das spezielle Paket über `--wayland-unattended` (`rustdesk-unattended-wayland-1.5.3-x86_64.deb`). Das Skript prüft `XDG_SESSION_TYPE` und gibt bei Wayland oder Headless-Umgebungen einen entsprechenden Hinweis aus.
4. ID und Passwort aus dem Terminal ablesen, im Passwortmanager eintragen und `new-device.txt` löschen.

## Wichtige Hinweise

- Nur auf Geräten installieren, deren Besitzer zugestimmt hat. Den Kunden schriftlich informieren: Fernwartungssoftware, eigener Server, Weg zum Abschalten und Deinstallieren.
- Virenschutz (Windows): Manche Hersteller, zum Beispiel ESET, stufen RustDesk als „potenziell unerwünschtes Fernwartungsprogramm“ ein. Bei einer Blockade muss der Installer als Ausnahme freigegeben werden.
- Das Paket enthält Serveradresse und öffentlichen Schlüssel. Es ist nicht zu veröffentlichen.
- Entfernen:
  - Windows: Systemsteuerung → Apps → RustDesk deinstallieren.
  - Ubuntu / Debian: `sudo apt remove rustdesk`
  - Fedora / RHEL: `sudo dnf remove rustdesk`
  - openSUSE: `sudo zypper remove rustdesk`
  - Arch Linux: `sudo pacman -R rustdesk`

## Herkunft und Lizenz

- `bin/rustdesk-1.5.3-x86_64.exe` sowie die unterstützten Linux-Pakete (`rustdesk-1.5.3-x86_64.deb`, `rustdesk-1.5.3-aarch64.deb`, `rustdesk-unattended-wayland-1.5.3-x86_64.deb`, `rustdesk-1.5.3-0.x86_64.rpm`, `rustdesk-1.5.3-0.aarch64.rpm`, `rustdesk-1.5.3-0.x86_64-suse.rpm`, `rustdesk-1.5.3-0.aarch64-suse.rpm`, `rustdesk-1.5.3-0-x86_64.pkg.tar.zst`) sind die unveränderten, offiziellen Pakete von RustDesk, Version 1.5.3 (veröffentlicht am 9. November 2026), von https://github.com/rustdesk/rustdesk/releases/tag/1.5.3. Die in den Skripten fest verankerten SHA-256-Prüfsummen belegen, dass es exakt diese Pakete sind.
- RustDesk ist freie Software unter der GNU Affero General Public License, Version 3 (AGPL-3.0). Der vollständige Lizenztext liegt als `RustDesk-LICENCE.txt` bei.
- Wer den Installer oder die Linux-Pakete weitergibt, muss auch den Zugang zum Quelltext derselben Version anbieten. Der Quelltext zu genau dieser Version:
  - https://github.com/rustdesk/rustdesk/tree/1.5.3
  - als Archiv: https://github.com/rustdesk/rustdesk/archive/refs/tags/1.5.3.zip

## Was geprüft ist

Geprüft am 2026-11-24 auf Windows 11 mit bereits installiertem Client 1.5.3: Das Windows-Skript lief als Arbeitsplatz und als Server. Nach jedem Lauf hat der RustDesk-Dienst alle acht Einstellungen zurückgemeldet, auch den Zustimmungs-Modus und die vier Härte-Einstellungen. Der Rückbau auf einen vorherigen Zustand ist geprüft.

Am 2026-12-02 gefunden und behoben: Seit dem 2026-11-29 (Härtung der Rechte von `new-device.txt`) lehnte der Parser von Windows PowerShell das Windows-Skript ab, es startete nicht. Seitdem liest der Parser von Windows PowerShell die Skripte des Pakets in jedem Test (`tests/install-script.test.mjs`), die Rechteregel ist an einer Wegwerfdatei geprüft, und der Trockenlauf (`-DryRun`) lief als Arbeitsplatz und als Server durch.

Für Linux offline geprüft am 2026-11-27: Syntax-Check (`bash -n`), `--dry-run`-Durchläufe und deterministische Mock-Testsuite (`node --test deploy/customer-package/tests/test-linux-installer.mjs`) gegen simulierte Systemwerkzeuge (`rustdesk`, `systemctl`, Paketmanager, `curl`, `sha256sum`, `chmod`).

Nicht geprüft:

- die Neuinstallation auf einem frischen Windows-PC mit diesem Skript (einzelne Schritte dafür sind von Hand durchgelaufen),
- die Bestätigung am Arbeitsplatz in einer echten Sitzung,
- die Einstellungen am RustDesk-Dienst mit der Fassung seit dem 2026-11-29 (der Trockenlauf prüft den Ablauf, nicht die Schritte am Gerät),
- der Live-Test der Linux-Skripte auf einem physischen Linux-PC steht noch aus.
