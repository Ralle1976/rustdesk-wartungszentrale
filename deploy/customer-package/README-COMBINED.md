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
