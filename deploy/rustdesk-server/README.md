# RustDesk-Server (OSS), selbst gehostet

Produktions-Runbook für den selbstgehosteten Betrieb von `hbbs` / `hbbr` (`v1.1.16`, kompiliert aus dem unveränderten öffentlichen Quellcode nach `build/pins.txt`).
Zweck: Fernwartung von Kunden-PCs mit eigenem ID-/Relay-Server statt öffentlicher RustDesk-Server, dazu ein getrennter Server für eigene Geräte.

> **Sicherheitshinweis:** Niemals echte Server-IPs und private Schlüssel (`data/id_ed25519`) zusammen in Repositories, Issues oder Logs veröffentlichen. `.env*` und `data/` bleiben stets nur auf dem Host (siehe `.gitignore`).

## Die zwei Instanzen

| Instanz | Verzeichnis auf dem Server | Container | Ports | Für |
|---|---|---|---|---|
| `kunden` | `/docker/rustdesk-server` | `rustdesk-hbbs`, `rustdesk-hbbr` | TCP 21115, TCP+UDP 21116, TCP 21117 | Kundengeräte, Techniker-Geräte |
| `intern` | `/docker/rustdesk-intern` | `rustdesk-intern-hbbs`, `rustdesk-intern-hbbr` | TCP 21125, TCP+UDP 21126, TCP 21127 | eigene Geräte, Admin-Geräte |

Beide nutzen dieselbe Compose-Vorlage `docker-compose.yml` mit je einer `.env` (Muster: `.env.example` und `env/intern.env.example`). Jede Instanz hat ein eigenes Schlüsselpaar in `data/`. Ein Vorfall bei der einen Instanz berührt die andere nicht.

Nicht veröffentlicht: 21118/21119 (WebSocket, nur Web-Client) und 21114 (nur Pro).

| Teil | Aufgabe |
|---|---|
| `hbbs` | ID-/Rendezvous-Server (Registrierung, Verbindungsaufbau) |
| `hbbr` | Relay für Sessions ohne Direktverbindung |
| `data/` | Schlüsselpaar `id_ed25519` (privat, bleibt auf dem Server; Rechte 600 erst nach `chmod 600` oder dem ersten Backup, vorher schützt nur das Verzeichnis, siehe „Härtung der Container”) und `id_ed25519.pub` (öffentlich, gehört in jeden Client), SQLite-Datenbank |

⚠️ Fehlt das Schlüsselpaar, erzeugen die Container beim Start automatisch ein neues. Container daher erst starten, wenn `data/id_ed25519` vorhanden ist; allein der erste Start einer neuen Instanz erzeugt es (siehe „Härtung der Container”).

## Image-Herkunft

Beide Instanzen laufen mit dem Image `rustdesk-server-local:1.1.16`. Es wurde auf dem VPS aus dem öffentlichen Quellcode des Tags 1.1.16 gebaut (Server-Commit `73523b31`, `hbb_common` `83419b65`), siehe `build/`.

Grund: Das offizielle Image `rustdesk/rustdesk-server` wird laut eigenen Labels aus dem Fork `rustdesk-org/rustdesk-server` gebaut. Dessen Build-Workflow ersetzt vor dem Kompilieren `src/common.rs` durch den Inhalt eines GitHub-Geheimnisses (`.github/workflows/build.yaml`, Schritt „Write src/common.rs from COMMON_PATCH”). Was dieser Teil tut, ist nicht einsehbar. Eine Anfrage dazu ist unbeantwortet (rustdesk-server-Diskussion #685 vom 2026-07-23).

Der Bau holt das Modul `hbb_common` in der Fassung, die das Release festhält, und prüft sie gegen `build/pins.txt`. Vorher wurde der Kopf des Branch geladen — der gebaute Server war damit nicht mehr der Server dieser Release. Das offizielle Image ist deshalb **kein Rollback-Ziel**: der Rollback ist das vorher selbst gebaute Image, mit festgehaltenem Digest.

## Lizenz und Quelltext

RustDesk-Server steht unter der GNU Affero General Public License, Version 3 (AGPL-3.0).

Das Image `rustdesk-server-local:1.1.16` ist aus dem **unveränderten** öffentlichen Quellcode gebaut, ohne Patch. Belege:

- Release-Tag: `1.1.16`
- Server-Commit: `73523b31cfd25d77dee862e6fc9f5e1fb5e485ef`
- `hbb_common`-Commit: `83419b6549636ee39dacef7776c473f5802e08d6`
- Bauweg: `build/build.sh` (klont das Tag, prüft die Commits gegen `build/pins.txt`, baut ohne Patch)

Quelltext zu genau dieser Fassung:

- https://github.com/rustdesk/rustdesk-server/tree/1.1.16
- als Archiv: https://github.com/rustdesk/rustdesk-server/archive/refs/tags/1.1.16.zip

Weil die Fassung unverändert ist, greift die Quelltext-Pflicht für modifizierte Fassungen (AGPL-3.0 §13) derzeit nicht. **Sobald am Quellcode etwas geändert wird** (auch ein Patch), muss den Nutzern, die das Programm über das Netz nutzen, der entsprechende Quelltext angeboten werden. Der Lizenztext und die Herkunftsangaben liegen im Image unter `/licenses/`.

Ob für den Netzbetrieb gegenüber Kunden ein Quelltextangebot nötig ist, klärt der Anwalt, siehe `docs/vertrags-checkliste.md`.

## Betrieb

```bash
ssh <vps-host>
cd /docker/rustdesk-server     # oder /docker/rustdesk-intern
docker compose ps
docker compose logs --tail 50 -f
docker compose restart
```

- Update auf ein neues Release: `bash build/build.sh <tag>` auf dem Server ausführen, dann in beiden Instanzen `RUSTDESK_SERVER_VERSION` in `.env` anpassen und `docker compose up -d`.
- Rollback: Das offizielle Image ist **kein Rollback-Ziel** (siehe „Image-Herkunft”). Ziel ist das vorher selbst gebaute Image. Dessen Digest vor jedem Update festhalten, `build/build.sh` hält ihn nicht fest: `docker image inspect rustdesk-server-local:<version> --format '{{.Id}}'`. Ein Image, dessen Tag neu gebaut wurde, ist nur über diesen Digest noch zu fassen: `docker tag <digest> rustdesk-server-local:rollback-<version>`, dann in beiden Instanzen `RUSTDESK_SERVER_VERSION=rollback-<version>` in `.env` eintragen und `docker compose up -d`. Im Notfall bleibt das offizielle Image der letzte Ausweg, nur mit dem Eigentümer (`docs/ausfallplan.md`, Fall 3, Schritt 6).
- Entfernen: `docker compose down && rm -rf /docker/<instanz>`.
- Beide Dienste laufen mit `-k _`: Clients ohne den öffentlichen Schlüssel werden abgewiesen.
- Grenzen für das Relay, eingestellt am 2026-11-24: 16 MB/s je Verbindung, höchstens 32 MB/s je Verbindung, 100 MB/s insgesamt. Werte in `.env` (`LIMIT_SPEED`, `SINGLE_BANDWIDTH`, `TOTAL_BANDWIDTH`), Vorgaben stehen in der Compose-Vorlage. Die Einheit ist Megabyte pro Sekunde: der Server rechnet den Wert mit 1024 × 1024, „Mb/s" wäre um den Faktor 8 zu klein.

## Härtung der Container

Beide Container laufen ohne Rechte (`cap_drop: ALL`), ohne neue Privilegien, mit einer Grenze für Prozesse und offenen Dateien und mit einem beschreibbaren `/tmp` im Arbeitsspeicher. Die Ports liegen alle über 1024, ein Recht zum Binden ist nicht nötig.

Zwei Schritte sind bewusst **noch nicht** gesetzt, weil sie einen Neustart brauchen und zuerst am Testserver geprüft werden müssen:

| Schritt | Wirkung | Vorbedingung |
|---|---|---|
| `read_only: true` | Das Dateisystem des Containers wird schreibgeschützt. Der Schlüsselordner `./data` bleibt beschreibbar. | Prüfen, ob SQLite Temp-Dateien außerhalb von `/root` schreibt |
| `user: "1000:1000"` | Die Container laufen nicht als root. | `chown -R 1000:1000 data/` auf dem Host, danach die Rechte von `data/id_ed25519` prüfen und nötigenfalls auf 600 setzen (`chmod 600`) |

⚠️ Fehlt `data/id_ed25519`, erzeugen die Container beim Start ein **neues** Schlüsselpaar. Dann passen alle Clients dieses Servers nicht mehr. Vor jedem Start nach dem ersten prüfen:

```bash
test -s data/id_ed25519 || { echo "ABBRUCH: data/id_ed25519 fehlt"; exit 1; }
docker compose up -d
```

Der Server legt `id_ed25519` nicht mit den Rechten 600 an. 600 hat die Datei erst, wenn `backup-keys.sh` gelaufen ist (er setzt die Rechte) oder sie von Hand gesetzt wurden. Bis dahin schützt nur das Verzeichnis. Bei einer neuen Instanz daher vor dem ersten Start das Verzeichnis anlegen und nach dem ersten Start die Rechte setzen:

```bash
install -d -m 700 -o 1000 -g 1000 data   # nur für seinen Besitzer lesbar, gehört dem Benutzer 1000, unter dem die Container nach dem Härtungsschritt `user: "1000:1000"` laufen
docker compose up -d                    # erster Start, erzeugt das Schlüsselpaar
chmod 600 data/id_ed25519               # nach dem ersten Start
```

Ein Healthcheck ist in diesem Image nicht möglich: es ist `FROM scratch` und enthält nur `hbbs` und `hbbr`, also keine Shell und kein `curl`. Die Erreichbarkeit prüft der Alarm (`liveness`).

`PORT_RELAY` (Port auf dem Host) und `RELAY_PORT` (Port, den die Clients bekommen) müssen **gleich** sein. Der Relay lauscht im Container immer auf 21117.

## Schlüssel sichern

```bash
ssh <vps-host>
bash /docker/rustdesk-tools/backup-keys.sh                          # archiviert beide Schlüsselpaare nach /docker/backups/rustdesk-keys
bash /docker/rustdesk-tools/restore-test.sh <archiv.tar.gz>        # startet ein Wegwerf-Relay mit dem Archiv, muss denselben Schlüssel melden
```

Am 2026-11-24 erstellt und für beide Instanzen mit `RESTORE_OK` bestanden. Es werden die letzten zehn Archive je Instanz behalten. Die Archive stehen nur auf dem Testserver; die verschlüsselte oder offline aufbewahrte Kopie außerhalb fehlt noch (Eigentümer):

```bash
scp <vps-host>:/docker/backups/rustdesk-keys/<instanz>-keys-<zeitstempel>.tar.gz <sicherer ort>/
```

`backup-keys.sh` legt neben dem Archiv eine Prüfsummendatei mit dem gleichen Namen und der Endung `.sha256` ab. `restore-test.sh` prüft sie, bevor er das Archiv auspackt, und lehnt ein Archiv ab, das etwas anderes als die beiden Schlüsseldateien enthält. Der Wegwerf-Relay läuft ohne Netz und wird im Fehlerfall abgeräumt, damit er nicht mit dem privaten Schlüssel des Servers weiterläuft.

## Die Skripte prüfen

Die Skripte des Ordners haben Tests, die ohne Server laufen:

```bash
bash tests/rustdesk-alerts.test.sh     # Alarmregeln gegen Beispieldaten aus den Quellen von 1.1.16
bash tests/backup-restore.test.sh       # Backup, Rechte, Prüfsumme, abgelehnte Archive
```

`rustdesk-alerts.sh --input <datei>` wertet eine Logdatei aus, ohne Docker. Das ist der Weg, über den die Tests die Regeln prüfen; im Betrieb liest das Skript die Container-Protokolle.

## Alarm bei auffälligem Verhalten

Ein systemd-Timer (`rustdesk-alerts.timer`) prüft alle fünf Minuten die Container-Protokolle der letzten sechs Minuten (`alerts/rustdesk-alerts.sh`). Im Alarmprotokoll `/var/log/rustdesk-alerts.log` steht jede Fundstelle:

| Art | Auslöser |
|---|---|
| `relay` | mindestens fünf abgewiesene Relay-Anmeldungen (falscher Schlüssel) |
| `blocked` | mindestens zehn vom Server blockierte Adressen |
| `id_hijack` | eine Geräte-ID registriert sich im Fenster von mehreren Adressen |
| `id_hijack` | der Server meldet `ip/pk mismatch` oder `uuid mismatch`: ein Gerät meldet sich mit einem anderen Schlüssel oder einer anderen UUID |
| `id_change` | der Server meldet `IP change of`: eine Geräte-ID wechselt die Adresse |
| `keypair` | der Server hat ein neues Schlüsselpaar erzeugt, alle Clients dieses Servers passen nicht mehr |
| `liveness` | ein Container läuft nicht (Absturz oder absichtlich gestoppt) |

Die Logmuster stammen aus den Quellen von rustdesk-server 1.1.16: `Relay authentication failed` (`src/relay_server.rs:431`), `<ip> blocked` (`src/relay_server.rs:383`), `update_pk <id> <addr> <uuid> <pk>` (`src/peer.rs:102`), `ip/pk mismatch` (`src/rendezvous_server.rs:361`), `uuid mismatch` (`src/rendezvous_server.rs:373`), `IP change of` (`src/rendezvous_server.rs:597`), `Private/public key written to` (`src/common.rs:146`). Vor der Fassung vom 2026-11-29 suchte das Skript nach `update_pk <id> [<addr>]` — dieses Muster gibt der Server nie aus, die Regel `id_hijack` ist also nie ausgelöst worden.

Jede Meldung nennt die Instanz, zu der sie gehört (`rustdesk-kunden`, `rustdesk-intern`). Die Instanzen werden getrennt gezählt: ein Vorfall in der Kunden-Zone erscheint nicht als Vorfall der internen Zone. Die Erkennung der Übernahme einer Geräte-ID liest die Protokollzeile `update_pk <id> SocketAddr { ip: <adresse>, port: … }` des Servers und vergleicht, ob eine ID im Fenster von mehreren Adressen kommt.

Die Meldung an den Eigentümer per Webhook ist noch nicht eingerichtet. Dafür `/etc/default/rustdesk-alerts` anlegen mit `ALERT_WEBHOOK_URL='…'` und optional `ALERT_WEBHOOK_FIELD` (Vorgabe `text`, für Discord `content`). Nach einer Meldung wird eine Stunde lang keine weitere gesendet; das Protokoll führt jeden Fund.

Den Alarm auslösen zum Üben (von einem Rechner mit Bash):

```bash
bash alerts/send-bad-relay-request.sh <server-adresse> 6
ssh <vps-host> 'systemctl start rustdesk-alerts.service; tail -n 3 /var/log/rustdesk-alerts.log'
```

## Client einrichten

Im Client unter Einstellungen → Netzwerk:

| Feld | Instanz `kunden` | Instanz `intern` |
|---|---|---|
| ID-Server | `<server-adresse>` | `<server-adresse>:21126` |
| Key | `<kunden-key>` | `<intern-key>` |
| Relay-Server | leer lassen (meldet `hbbs`) | leer lassen (meldet `hbbs`, Port 21127) |

Serveradresse und Schlüssel stehen nicht in diesem Repository, sondern in der `.env` der Instanz auf dem Server und in `data/id_ed25519.pub`. Sie sind Betriebsdaten: wer sie kennt, kann sich als Server ausgeben oder die ID eines Geräts übernehmen.

Ein Client gehört zu genau einer Instanz. Ein Admin-Gerät auf `kunden` erreicht ein Gerät auf `intern` über die Adresse `<id>@<server-adresse>:21126?key=<intern-key>` (so steht es im Hinweistext des Clients und im Client-Code; am 2026-11-24 mit einem Linux-Client als Ziel getestet, siehe Bericht zur Stufe 1, Abschnitt 3.5). Techniker-Geräte erhalten den Schlüssel von `intern` nicht.

### Handy einrichten: QR-Code scannen

Am Handy trägt man die Einstellungen als QR-Code ein: RustDesk → Einstellungen → ID/Relay Server → scannen. Der Scanner der App nimmt nur Codes an, die mit `config=` beginnen. Darauf folgt die Kurzform, die der Client unter „Konfiguration exportieren" selbst erzeugt: die Einstellungen als JSON (`host`, `relay`, `api`, `key`), Base64-kodiert und rückwärts. Nach dem Scannen öffnet die App das Fenster „ID/Relay Server" mit ausgefüllten Feldern, mit OK werden sie übernommen. Ohne `config=` meldet der Scanner „Invalid QR code" (am 2026-11-25 an einem iPhone so gesehen). Das Einfügen über die Zwischenablage am Desktop („Konfiguration importieren") und der Link `rustdesk://config/…` nehmen die Kurzform ohne `config=`.

Erzeugen, lokal (die Einstellungen verlassen den Rechner nicht):

```bat
cd deploy\client-setup
npm install
node make-setup-qr.mjs --host <server-adresse> --key <kunden-key> --api <api-adresse> --out server-api-config.png
```

Das Skript liest das Bild nach dem Erzeugen wieder ein und geht es mit den Schritten des Scanners durch. Weicht es ab, schreibt es nichts. `--api` ist die Adresse, an der sich der Client für die Wartungszentrale anmeldet. Ohne `--api` bleibt das Feld leer.

Am Desktop-Client gibt es keinen Scanner. Dort das Kundenpaket benutzen.

### Kunden-PC einrichten

Dafür das Kundenpaket nutzen: `../customer-package/`. Es installiert, trägt Server und Schlüssel ein, härtet das Gerät und setzt ein zufälliges dauerhaftes Passwort. `Install-RustDesk.cmd` richtet einen Arbeitsplatz ein (jede Verbindung wird am Gerät bestätigt), `Install-RustDesk-Server.cmd` einen Server (unbeaufsichtigt mit Passwort).

Die Schritte einzeln von Hand (als Administrator, für einen Server):

```bat
rustdesk.exe --silent-install
cd "C:\Program Files\RustDesk"
rustdesk.exe --config "host=<server-adresse>,key=<kunden-key>"
rustdesk.exe --option approve-mode password
rustdesk.exe --option verification-method use-permanent-password
rustdesk.exe --password <zufaelliges-passwort>
rustdesk.exe --get-id
```

## Umziehen auf einen anderen Server

1. Alt: `docker compose down`, dann das Instanzverzeichnis komplett samt `data/` kopieren.
2. Neu: das Image mit `bash build/build.sh 1.1.16` neu bauen oder per `docker save`/`docker load` kopieren, `RELAY_HOST` in `.env` anpassen, die Ports der Instanz öffnen (TCP und UDP), `docker compose up -d`.
3. Clients auf die neue Adresse umstellen. Mit einem DNS-Namen statt der IP bleibt dieser Schritt bei einem späteren Umzug erspart.
