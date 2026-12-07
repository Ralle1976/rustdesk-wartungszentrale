# RustDesk Wartungszentrale

> **Eigenentwicklung von [@Ralle1976](https://github.com/Ralle1976)** (Apache-2.0) — auf Basis des **unveränderten** Open-Source-Clients und -Servers von [RustDesk](https://github.com/rustdesk/rustdesk) (AGPL-3.0).

Selbstgehostete Fernwartungs-Suite rund um **RustDesk OSS (`hbbs`/`hbbr`)**:
- **Native Windows 1-Klick-Installer ohne PowerShell-Skripte** (**Variante 1: Spontan-Support** ohne Adminrechte & **Variante 2: Festzugang** für BSI-Arbeitsplätze oder unbeaufsichtigte Server mit 1× UAC)
- **Linux 1-Klick-Installer** (`.deb` / `.rpm` / `.pkg.tar.zst` inkl. SHA-256-Prüfung)
- **Mobile 1-Scan-Setup** (Offline-QR-Code für Android & iOS mit automatischer Server-/Key-Übernahme)
- **Wartungszentrale-Konsole** (Geräteverwaltung, Freigabefluss, Audit-Logs & Deployment-Status)
- **Self-Hosted Server-Stack** (`hbbs`/`hbbr` 1.1.16 mit verschlüsselter Relay-Pflicht und Firewall-Vorlagen)

---

## Eigenentwicklung & Lizenzabgrenzung (AGPL-3.0 / Apache-2.0)

Dieses Repository ist eine **Eigenentwicklung von Ralf (`@Ralle1976`)**. Alle eigenen Komponenten (native C++17-Windows-Installer, Builder, Hardening-Profile, Konsole, QR-/Linux-Setup, Server-Wrapper und Dokumentation) stehen unter der **Apache License 2.0** (`LICENSE`).

Der eingebundene bzw. heruntergeladene **RustDesk-Client (`v1.5.3`)** sowie **RustDesk Server (`v1.1.16`)** stammen **unverändert** aus den offiziellen Upstream-Projekten und stehen unter der **GNU AGPL-3.0** (`NOTICE`, `THIRD_PARTY_LICENSES.md`, `THIRD_PARTY_LICENSES/RustDesk-AGPL-3.0.txt`). In Git werden keine RustDesk-Binaries eingecheckt; zur Laufzeit bzw. beim Bauen prüft das System den exakten SHA-256-Hash (`523ba0efbf62a21739961b62c7daaffb44d3da86139c546b364fd4e1333ed249`).

---

## Client-Varianten im Überblick

| Variante | Zielsystem | Admin / UAC | Technik | Verhalten & Härtung |
| --- | --- | --- | --- | --- |
| **Variante 1: `Wartung-Spontan.exe`** | Windows 10/11 | **Keine Adminrechte** | Native C++17 Win32 GUI + `rustdesk--<cfg>.exe` | Kein PowerShell, keine Installation; Kunde muss eingehende Sitzung aktiv bestätigen; entfernt temporäre Laufzeit-EXE beim Beenden |
| **Variante 2a: `Wartung-Festzugang-Arbeitsplatz.exe`** | Windows 10/11 | **1× UAC** (manifestiert) | Native C++17 Win32 GUI + MSI/EXE-Install & Service | Kein PowerShell; Systemdienst + **BSI-Arbeitsplatz-Härtung** (Bestätigung am Bildschirm erforderlich, kein unbeaufsichtigtes Dauerpasswort, Direct-IP aus, LAN-Discovery aus, Whitelist auf eigenen Server) |
| **Variante 2b: `Wartung-Festzugang-Server.exe`** | Windows Server / Headless | **1× UAC** (manifestiert) | Native C++17 Win32 GUI + Service + 20-Char-CNG-Passwort | Unbeaufsichtigter Festzugang mit 20-stelligem Zufallspasswort (`BCryptGenRandom`), schreibgeschützter `new-device.txt` (SDDL `SYSTEM` + `Administrators`), optionalem HTTPS-Enrollment |
| **Linux 1-Klick** | Ubuntu/Debian/Fedora/Arch | `sudo` | `deploy/client-setup/install-linux.sh` | SHA-256-geprüftes Systempaket, Systemdienst, Server-Konfiguration & Readback |
| **Mobile 1-Scan QR** | Android / iOS | Keine | `deploy/client-setup/make-setup-qr.mjs` | Generiert Offline-QR-Code (`config://...`) für direkte Übernahme von Relay-Host & Ed25519-Key |

---

## Schnellstart: Native Windows 1-Klick-EXEs bauen

Ausführliche Schritt-für-Schritt-Anleitung (inkl. Authenticode-Signatur mit `signtool.exe` und Härtungsmatrix): **[`docs/INSTALLATION_ONECLICK.md`](docs/INSTALLATION_ONECLICK.md)**.

### 1. Native C++17-Stubs mit MSVC / CMake kompilieren (Windows)

```powershell
cmake -S deploy/one-click-windows -B build/one-click -A x64
cmake --build build/one-click --config Release
.\build\one-click\Release\test_oneclick_core.exe
```

Erzeugt unter `build/one-click/Release/`:
- `Wartung-Spontan.exe` (`asInvoker` Manifest)
- `Wartung-Festzugang-Setup.exe` (`requireAdministrator` Manifest)
- `wartung-pack.exe` (PE-Resource-Packer für Konfiguration + optional embedded Binary)
- `test_oneclick_core.exe` (Native Unit-Tests)

### 2. Vorkonfigurierte Kunden-EXEs erzeugen

```powershell
# Variante A: Schlanke Downloader-EXEs (laden rustdesk-1.5.3 bei Bedarf SHA-256-geprüft von GitHub)
node deploy/one-click-builder/build-oneclick.mjs `
  --server "wartung.example.com" `
  --key "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=" `
  --operator "Beispiel IT GmbH"

# Variante B: Echte Offline-All-in-One-EXEs (unveränderter RustDesk 1.5.3 Client direkt eingebettet)
node deploy/one-click-builder/build-oneclick.mjs `
  --server "wartung.example.com" `
  --key "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=" `
  --operator "Beispiel IT GmbH" `
  --embed-binary ".\downloads\rustdesk-1.5.3-x86_64.exe"
```

Ausgabe unter `dist/one-click/`:
- `Wartung-Spontan.exe` (Variante 1)
- `Wartung-Festzugang-Arbeitsplatz.exe` (Variante 2a — BSI-konform)
- `Wartung-Festzugang-Server.exe` (Variante 2b — unbeaufsichtigt)
- `SHA256SUMS.txt`

---

## Tests & Zero-Leak-Gate

```powershell
# 1. Native C++17 Installer-Kern-Tests (Windows)
.\build\one-click\Release\test_oneclick_core.exe

# 2. 1-Click Builder Tests
node --test deploy/one-click-builder/tests/*.test.mjs

# 3. Kundenpaket- & Hardening-Tests
node --test deploy/customer-package/tests/*.test.mjs

# 4. QR-Setup Tests
npm --prefix deploy/client-setup ci
npm --prefix deploy/client-setup test

# 5. Öffentliches Zero-Leak-Gate (Working Tree & Git-Historie)
node scripts/zero-leak-check.mjs --worktree --history
```

---

## Projektstruktur

- [`deploy/one-click-windows/`](deploy/one-click-windows/) — Native C++17 Win32 1-Klick-Installer (Variante 1 & Variante 2) + PE-Packer + CMake-Tests
- [`deploy/one-click-builder/`](deploy/one-click-builder/) — Einheitlicher Node-Builder für vorkonfigurierte Kunden-EXEs
- [`deploy/customer-package/`](deploy/customer-package/) — Klassisches Kundenpaket (Referenz & Hardening-Tests)
- [`deploy/client-setup/`](deploy/client-setup/) — Linux-Setup & Offline-QR-Generator für Android/iOS
- [`deploy/rustdesk-server/`](deploy/rustdesk-server/) — Gehärteter Docker-Compose-Stack für `hbbs` / `hbbr`
- [`console/`](console/) — Next.js Wartungszentrale (Geräteverwaltung, Audit-Protokoll & Konfigurationsportal)
- [`docs/INSTALLATION_ONECLICK.md`](docs/INSTALLATION_ONECLICK.md) — Detaillierte Betriebs-, Signatur- und Distributionsdoku
- [`THIRD_PARTY_LICENSES.md`](THIRD_PARTY_LICENSES.md) & [`NOTICE`](NOTICE) — Lizenz- und Urheberrechtshinweise (Apache-2.0 / AGPL-3.0)
