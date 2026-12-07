# Ein-Klick-Installation (Variante 1 & Variante 2) — Betriebs- und Build-Handbuch

Diese Anleitung beschreibt Aufbau, Bedienung, Härtung und Signierung der nativen **Windows-1-Klick-Installer** der **RustDesk Wartungszentrale** (Eigenentwicklung von **@Ralle1976**, Apache-2.0) auf Basis des **unveränderten RustDesk-Clients v1.5.3** (AGPL-3.0).

---

## Warum native C++17-EXEs statt PowerShell?

- **Kein PowerShell-Fenster, kein ExecutionPolicy-Konflikt:** Endanwender starten direkt eine native Win32-EXE mit High-DPI-Oberfläche (`PerMonitorV2`).
- **Echte 1-Klick-Bedienung:** Server-Hostname, Ed25519-Public-Key, Betreibername und Standard-Modus sind als Win32-Ressource (`RT_RCDATA` `WARTUNG_CFG`) direkt in die `.exe` gepackt — ohne begleitende `.json`- oder `.ps1`-Dateien.
- **Offline-fähig mit `--embed-binary`:** Optional wird der SHA-256-verifizierte unveränderte RustDesk-Client (`1.5.3`) direkt als Ressource (`RUSTDESK_BIN`) mitgeführt, sodass beim Kunden kein GitHub-Download mehr nötig ist.
- **Unveränderter RustDesk-Client:** Es wird keine eigene RustDesk-Fork kompiliert. Beide Installer verifizieren vor dem Start hart den SHA-256-Hash `523ba0efbf62a21739961b62c7daaffb44d3da86139c546b364fd4e1333ed249`.

---

## Variante 1: Spontan-Fernwartung (`Wartung-Spontan.exe`)

- **Manifest:** `asInvoker` (keine Adminrechte, kein UAC-Dialog)
- **Ablauf nach Doppelklick auf „Fernwartung starten“:**
  1. Liest `WARTUNG_CFG` aus der eigenen PE-Ressource und validiert Host und Ed25519-Key.
  2. Prüft zuerst eingebettete Ressource `RUSTDESK_BIN` (oder lädt bei Fehlen über WinHTTP HTTPS die pinned GitHub-Release-EXE herunter) und verifiziert den SHA-256-Hash.
  3. Kodiert Server + Ed25519-Key exakt nach dem nativen RustDesk-Quick-Support-Schema `rustdesk--<reversed_URL_SAFE_base64(json)>.exe` in `%LOCALAPPDATA%\Wartungszentrale\spontan\` (URL-Safe Base64 verhindert ungültige Pfadzeichen wie `/` in Keys).
  4. Startet den Client im Vordergrund ohne Dienstinstallation. Jede eingehende Sitzung muss vom Benutzer am Bildschirm bestätigt werden.
  5. Räumt temporäre Startdateien beim Beenden wieder auf.

---

## Variante 2: Festzugang (`Wartung-Festzugang-Arbeitsplatz.exe` & `Wartung-Festzugang-Server.exe`)

- **Manifest:** `requireAdministrator` (genau 1× UAC beim Start der Setup-EXE)
- **Zwei vorkonfigurierte Profile:**
  - **`workstation` (BSI-konformer Arbeitsplatz):** Systemdienst wird eingerichtet, jedoch bleiben direkte IP-Verbindungen, LAN-Suche und **unbeaufsichtigter Passwortzugang deaktiviert** (`--config`/`RustDesk2.toml`). Jede Sitzung erfordert aktive Zustimmung am Bildschirm.
  - **`server` (Unbeaufsichtigter Festzugang):** Generiert ein kryptografisch zufälliges **20-stelliges Gerätepasswort** mittels Windows CNG `BCryptGenRandom` mit Rejection-Sampling (ohne Modulo-Bias) aus einem eindeutigen Zeichensatz und hinterlegt es über `--password`.
- **Verpflichtende Härtungsmatrix (automatisch angewendet & zurückgelesen):**
  1. `custom-rendezvous-server` = konfigurierter Server
  2. `relay-server` = konfigurierter Server
  3. `key` = konfigurierter Ed25519 Public Key
  4. `direct-server` = `N` (Direct-IP-Zugriff gesperrt)
  5. `enable-lan-discovery` = `N`
  6. `whitelist` = Server-gebunden / abgesichert
  7. `approve-mode` = `click` (Arbeitsplatz) bzw. `password` (Server)
  8. Nach dem Schreiben erfolgt ein **Readback-Verify** der `RustDesk2.toml` in `%ProgramData%\RustDesk` / Dienstprofil.
- **Sichere Zugangsdaten-Ablage:**
  - **Fail-Safe:** Falls ein optionales HTTPS-Enrollment (`--enrollment-url`) fehlschlägt, bleibt die Setup-App erfolgreich bedienbar und hält ID + Einmalpasswort im Dialog sowie in Clipboard / geschützter Datei bereit.
  - **Geschützte Datei (`Speichern...`):** Schreibt `new-device.txt` mit restriktiver Windows-SDDL-ACL (`O:SYG:BAD:(A;;FA;;;SY)(A;;FA;;;BA)` — ausschließlich `SYSTEM` und `Administrators`).

---

## Build, Test & Authenticode-Signatur

### Voraussetzungen (Windows Build-Host)

- Visual Studio 2022 BuildTools oder MSVC C++17 Toolset + Windows 10/11 SDK
- CMake `>= 3.20`
- Node.js `>= 20`

### Kompilieren & Einheitlich Paketieren

```powershell
# 1. Native Stubs kompilieren
cmake -S deploy/one-click-windows -B build/one-click -A x64
cmake --build build/one-click --config Release

# 2. C++ Unit-Tests ausführen
.\build\one-click\Release\test_oneclick_core.exe

# 3. Unveränderten RustDesk 1.5.3 Client lokal laden & SHA-256 prüfen (optional für Offline-Bundle)
mkdir downloads -Force
Invoke-WebRequest -Uri "https://github.com/rustdesk/rustdesk/releases/download/1.5.3/rustdesk-1.5.3-x86_64.exe" -OutFile "downloads\rustdesk-1.5.3-x86_64.exe"
(Get-FileHash "downloads\rustdesk-1.5.3-x86_64.exe" -Algorithm SHA256).Hash.ToLower()
# Erwartet: 523ba0efbf62a21739961b62c7daaffb44d3da86139c546b364fd4e1333ed249

# 4. Alle 3 vorkonfigurierten 1-Klick-EXEs + SHA256SUMS.txt bauen (Zone kunden)
node deploy/one-click-builder/build-oneclick.mjs `
  --server "wartung.example.com" `
  --api-server "https://wartung-api.example.com" `
  --key "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=" `
  --operator "Beispiel IT GmbH" `
  --embed-binary "downloads\rustdesk-1.5.3-x86_64.exe"

# Optional: Eigenes Paket für Zone intern (Ports 21126/21127 + intern-api)
node deploy/one-click-builder/build-oneclick.mjs `
  --server "wartung.example.com:21126" `
  --relay "wartung.example.com:21127" `
  --api-server "https://intern-api.example.com" `
  --key "BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB=" `
  --operator "Intern-IT" `
  --out-dir "dist\one-click-intern" `
  --embed-binary "downloads\rustdesk-1.5.3-x86_64.exe"
```

### SmartScreen-Hinweis: Authenticode-Signatur

`wartung-pack.exe` fügt Konfigurations- und Client-Ressourcen per `UpdateResourceW` **vor** der Authenticode-Signatur ein. Um Windows SmartScreen-Warnungen beim Endkunden zu vermeiden, die fertigen Dateien unter `dist/one-click/*.exe` direkt im Anschluss mit eurem Code-Signing-Zertifikat signieren:

```powershell
signtool.exe sign /fd SHA256 /tr http://timestamp.digicert.com /td SHA256 /a dist\one-click\Wartung-*.exe
```

*(Zertifikate und Token niemals im Repository ablegen.)*

---

## Mobile 1-Scan-Setup (Android & iOS) & Linux

```powershell
# Offline-QR-Code (PNG/Terminal) für RustDesk Mobile App erzeugen
node deploy/client-setup/make-setup-qr.mjs --server "wartung.example.com" --key "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA="
```

Für Linux-Clients steht `deploy/client-setup/install-linux.sh` bereit (prüft Paketsignatur/SHA-256, richtet den Systemdienst ein und setzt dieselben Hardening-Regeln).

---

## AGPL-3.0-Hinweise bei der Weitergabe

Bei der Auslieferung der `Wartung-*.exe`-Dateien (insbesondere im `--embed-binary`-Modus) müssen gemäß GNU AGPL-3.0 folgende Dateien oder Links für Empfänger zugänglich mitgegeben bzw. im Downloadportal verlinkt werden:
- `NOTICE` (Urheberrecht `@Ralle1976` & AGPL-3.0-Abgrenzung)
- `THIRD_PARTY_LICENSES/RustDesk-AGPL-3.0.txt` (Volltext AGPL-3.0)
- Hinweis auf den unveränderten Upstream-Quellcode unter <https://github.com/rustdesk/rustdesk> (`v1.5.3`)
