# Kombiniertes Windows + Linux RustDesk 1.5.3 Kundenpaket (Skript-Archiv)

> **Hinweis:** Für eine reine Windows-Auslieferung ohne PowerShell/CMD siehe den nativen Builder [`deploy/one-click-builder/`](../one-click-builder/) (`Wartung-Spontan.exe`, `Wartung-Festzugang-Arbeitsplatz.exe`, `Wartung-Festzugang-Server.exe`). Dieser Builder erzeugt zusätzlich ein plattformübergreifendes ZIP-Archiv für Linux + Skript-Fallback.

Dieses Verzeichnis enthaelt einen reproduzierbaren, abhaengigkeitsfreien Paket-Builder (`build-combined-package.mjs` sowie den Windows-PowerShell-Wrapper `build-combined-package.ps1`), der ein gemeinsames Kundenarchiv fuer Windows und Linux erzeugt:

- `dist/RustDesk-Kundenpaket-Win-Linux-1.5.3.zip`
- `dist/RustDesk-Kundenpaket-Win-Linux-1.5.3.zip.sha256`

## Voraussetzungen

- **Node.js** (ab Version 20, ohne externe `npm`-Pakete)
- Optional unter Windows: PowerShell fuer `build-combined-package.ps1`
- Offizieller Windows-Installer `rustdesk-1.5.3-x86_64.exe` (SHA-256: `523ba0efbf62a21739961b62c7daaffb44d3da86139c546b364fd4e1333ed249`), lokal unter `deploy/customer-package/bin/rustdesk-1.5.3-x86_64.exe` oder explizit per `--win-binary` bzw. `--allow-download`.

## Verwendung

### Trockenlauf (prueft alle Qualitaets-Gates ohne ZIP-Ausgabe)

```bash
node deploy/customer-package/build-combined-package.mjs --dry-run
```

Unter Windows PowerShell:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File deploy/customer-package/build-combined-package.ps1 -DryRun
```

### Paket bauen

Mit lokal abgelegter `rustdesk-1.5.3-x86_64.exe`:

```bash
node deploy/customer-package/build-combined-package.mjs
```

Mit explizitem Binaerpfad und benutzerdefiniertem Zielordner:

```bash
node deploy/customer-package/build-combined-package.mjs --win-binary /pfad/zu/rustdesk-1.5.3-x86_64.exe --out-dir ./dist
```

Mit kontrolliertem Download (inkl. harter SHA-256-Pruefung vor dem Packen):

```bash
node deploy/customer-package/build-combined-package.mjs --allow-download
```

### Optionale API- und Relay-Server-Adressen

Ohne diese Adressen leitet der Client Konsolen- (API) und Relay-Server selbst vom
Rendezvous-Host ab — das ist der Single-Host-Betrieb. Laeuft die Wartungszentrale
(API-Server) auf einem eigenen Host, muss die Adresse beim Bau mitgegeben werden,
sonst erscheinen die Geraete nie in der Konsole (der Client baut aus einem nackten
Hostnamen keine Heartbeat-URL):

```bash
node deploy/customer-package/build-combined-package.mjs \
  --api-server https://konsolen-host.example.com:21114 \
  --relay-server relay-host.example.com:21117
```

- `--api-server` (bzw. `RUSTDESK_API_SERVER`): **vollstaendige https-Adresse**
  (`https://host[:port]`, auch `https://[IPv6]:port`) — der Client nutzt den Wert
  unveraendert als Basis seiner Heartbeat-/Sysinfo-URLs.
- `--relay-server` (bzw. `RUSTDESK_RELAY_SERVER`): Hostname oder IP-Adresse,
  optional mit Port (`host[:port]`, `[IPv6]:port`) — kein Schema, kein Pfad.
- Fehlt nur der Relay-Eintrag, bleibt der Relay-Pfad beim Rendezvous-Host. Fehlt
  der API-Eintrag, warnt der Builder laut, weil Geraete dann nur in der Konsole
  erscheinen, wenn deren API genau unter dem Rendezvous-Host laeuft.
- Beide Werte landen nach dem `--config`-Schritt in den Clients (`--option
  api-server` / `--option relay-server`), da `--config` nicht gesetzte
  Server-Felder im Client zuruecksetzt. Die Installer lesen beide Werte danach
  zurueck und nehmen sie in `new-device.txt` auf.

PowerShell-Wrapper:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File deploy/customer-package/build-combined-package.ps1 -AllowDownload
```

## Inhalt des erzeugten ZIP-Archivs

Das Archiv enthaelt genau 10 Eintraege ohne Test-Artefakte, ohne `.env` und ohne `new-device.txt`:

1. `LIESMICH.txt` — deutsche Einstiegs-Kurzanleitung fuer Windows & Linux inkl. AGPL-3.0-Quelltext-Verweis
2. `RustDesk-LICENCE.txt` — AGPL-3.0-Lizenztext
3. `windows/Install-RustDesk.cmd` — Windows-Arbeitsplatz (CRLF)
4. `windows/Install-RustDesk-Server.cmd` — Windows-Server (CRLF)
5. `windows/install-rustdesk.ps1` — PowerShell-Installationsskript (CRLF)
6. `windows/password.ps1` — CSPRNG-Passwortgenerator fuer `install-rustdesk.ps1` (CRLF)
7. `windows/bin/rustdesk-1.5.3-x86_64.exe` — SHA-256-gepruefter offizieller Windows-Installer `1.5.3`
8. `linux/install-rustdesk-linux.sh` — Linux-Installationsskript (LF, POSIX-Mode `0100755`)
9. `linux/Install-RustDesk-Workstation-Linux.sh` — Linux-Arbeitsplatz (LF, POSIX-Mode `0100755`)
10. `linux/Install-RustDesk-Server-Linux.sh` — Linux-Server (LF, POSIX-Mode `0100755`)

## Eingebaute Qualitaets-Gates & Reproduzierbarkeit

Der Builder bricht hart mit Exit-Code ungleich `0` ab, sobald eine der folgenden Pruefungen fehlschlaegt:

- **LF-Check** fuer alle `.sh`-Dateien (`0` CR-Bytes)
- **CRLF-Check** fuer alle `.cmd`- und `.ps1`-Dateien (keine losen `\n` oder `\r`)
- **NTFS-Case-Konflikt-Pruefung** ueber alle ZIP-Zielpfade
- **Clean-Manifest-Pruefung**: keine `new-device.txt`, keine `.env`, keine Test-Dateien im ZIP
- **Server-Werte-Pruefung**: Serveradresse und oeffentlicher Schluessel muessen gesetzt sein und die Form haben, die die Installer akzeptieren (Hostname oder IP-Adresse, optional mit Port; 44 Zeichen Base64)
- **API-/Relay-Adress-Pruefung**: `--api-server` nur als vollstaendige https-Adresse, `--relay-server` nur als Host/IP mit optionalem Port; ein fehlender API-Eintrag erzeugt eine laute Warnung
- **SHA-256-Verifikation** von `rustdesk-1.5.3-x86_64.exe` gegen `523ba0efbf62a21739961b62c7daaffb44d3da86139c546b364fd4e1333ed249`
- **Deterministischer ZIP-Writer**: feste Zeitstempel und konsistente Kompression erzeugen bei identischen Eingaben einen byte-identischen SHA-256-Hash auf Windows, Linux und macOS.

## Pruefsumme beim Verteilen verifizieren

Unter Linux / macOS:

```bash
cd dist && sha256sum -c RustDesk-Kundenpaket-Win-Linux-1.5.3.zip.sha256
```

Unter Windows PowerShell:

```powershell
Get-FileHash dist\RustDesk-Kundenpaket-Win-Linux-1.5.3.zip -Algorithm SHA256
Get-Content dist\RustDesk-Kundenpaket-Win-Linux-1.5.3.zip.sha256
```

## Sicherheit, Geheimnisse & Lizenz

- Der Builder und diese Dokumentation enthalten **0 Secrets, 0 Keys, 0 IP-Adressen und 0 Zugangsdaten**.
- Erzeugte Archive (`dist/`, `*.zip`, `*.sha256`) sowie heruntergeladene Installer (`deploy/customer-package/bin/*`) und `new-device.txt` sind ueber `.gitignore` ausgeschlossen.
- RustDesk `1.5.3` steht unter der **AGPL-3.0**. Der Quelltext zu genau dieser Version ist ueber `https://github.com/rustdesk/rustdesk/tree/1.5.3` verfuegbar.

## Pruefstand

- **Offline geprueft:** Automatisierte `node --test`-Suite (`deploy/customer-package/tests/test-combined-package.mjs`) mit Dummy-Binary-Dry-Run, Checksum-Abbruch, echtem ZIP-Central-Directory- und Reproduzierbarkeits-Nachweis, Line-Ending-Negativtests, `bash -n`-Syntaxpruefung, Secret-Guard, `.gitignore`-Pruefung und PowerShell-Wrapper-Check.
- **Offen:** Der Live-End-to-End-Test des entpackten Kundenpakets auf einem echten Linux-Zielrechner steht noch aus.
