# RustDesk Wartungszentrale

> **Eigenentwicklung von [@Ralle1976](https://github.com/Ralle1976)** (Apache-2.0) — selbstgehostete Open-Source-Alternative zu RustDesk Server Pro inkl. nativer 1-Klick-Ausrollung, BSI-Härtung, Audit-Ledger und QR-Setup auf Basis der **unveränderten** AGPL-3.0-Kerne von [RustDesk](https://github.com/rustdesk/rustdesk) und [RustDesk Server](https://github.com/rustdesk/rustdesk-server).

---

## Hintergrund & Warum alle Teile zusammengehören

Der quelloffene **RustDesk-Server (`hbbs`/`hbbr`, AGPL-3.0)** liefert im Original nur ID-Vermittlung und Relay — Mandantentrennung, Audit-Protokoll, Geräteverwaltung, Passkey-/SSO-Anmeldung und vorkonfigurierte Kundenpakete sind dort der kostenpflichtigen Pro-Edition vorbehalten.

Dieses Repository liefert die **vollständige, selbstgehostete Verwaltungsschicht („eigene Pro-Alternative“) plus Ausrollungswerkzeuge aus einem Guss**:

1. **Eigene „Pro“-Konsole & Geräte-API ([console/](console/) & [deploy/console-stack/](deploy/console-stack/)):**
   - Implementiert die HTTP-Geräteschnittstellen des RustDesk-Clients (`/api/heartbeat`, `/api/sysinfo`, `/api/audit/conn`, `/api/audit/file`, `/api/audit/alarm`, `/api/herkunft`).
   - **Passkey-Anmeldung (WebAuthn) & OIDC Domain-SSO**, Mandantentrennung (`kunden` / `intern`), Rollenmodell (`owner`, `admin`, `technician`, `observer`); Domänen-Verknüpfungen lassen sich unter `/benutzer` entziehen und wiederherstellen (Austritt, verlorenes Domänenkonto) — jede Entziehung beendet die Sitzungen und steht in der Protokollkette.
   - **Manipulationssicher hash-verkettetes PostgreSQL-Audit-Ledger** (`ledger_entry`) mit externem Anker-Volume.
   - **Fernwartungs-Verlauf (`/sitzungen`)**: die Sitzungen aus der Protokollkette im Browser — Sitzungs-Nr., Gerät, Mandant, Zone, Beginn, Ende und Dauer; der Nachweis einer Sitzung führt in das Audit-Log des Geräts. Die gefilterte Liste lässt sich als CSV oder JSON als Nachweis exportieren; jeder Export steht selbst in der Kette.
   - **Gerätebestand als Nachweis (`/geraete`)**: die gefilterte Geräteliste (Suche, Zone, Status) als CSV (öffnet in Excel) oder JSON für Kundenübergabe, Inventur und Vertragsprüfung — je Gerät RustDesk-ID, Hostname, Zone, Mandant, Zustand, Heartbeat, Inventar und das Zeichen der geänderten Adresse. Jeder Export steht mit Format, Zeilenzahl und Filter selbst in der Kette; exportieren dürfen Eigentümer, Admins und Auditoren.
   - **Sammel-Freigabe & Geräte-Detailseite (`/geraete`)**: wartende Geräte lassen sich in einem Zug (bis 100) einem Mandanten freigeben — mit Rückfrage, sechs Ergebniszählern (inklusive „Ergebnis unbekannt“, wenn ein gleichzeitiger Vorgang schneller war) und einer Wirksamkeits-Zeile je Batch in der Protokollkette; die RustDesk-ID führt auf die Detailseite des Geräts mit Inventar, Zustand, Heartbeat und dem vollständigen Verlauf aus Protokollkette und Sitzungen. Die Zuordnung eines Geräts lässt sich in der Liste zurücknehmen (Rückfrage, eigener Ketteneintrag, eine Sperre fällt mit); steht eine Sitzung des Geräts in der Protokollkette, verweigert der Schritt und weist aufs Sperren — auch per CLI (`device unassign`), im Audit-Log als „Zuordnung zurückgenommen“.
   - **WebXR-3D-VR-Steuerpult (`/steuerpult`)** mit deutscher QWERTZ-Tastatur, Trackpad und RustDesk-Protokoll-Transport.
2. **Gehärteter Self-Hosted Server-Stack ([deploy/rustdesk-server/](deploy/rustdesk-server/)):**
   - Baut `hbbs` / `hbbr` (`v1.1.16`) **aus dem öffentlichen Quellcode ohne Build-Time-Secret-Patches** (gegen das offizielle Docker-Hub-Image, das bei Build ein nicht einsehbares `COMMON_PATCH`-Secret einspielt), ergänzt um Zwei-Zonen-Trennung, automatisierte Key-Backups/Restore-Tests und Relay-Missbrauchs-Alarme.
3. **Native Windows 1-Klick-Installer ohne PowerShell ([deploy/one-click-windows/](deploy/one-click-windows/) & [deploy/one-click-builder/](deploy/one-click-builder/)):**
   - Kapseln Server-Host, Ed25519-Key, Profil und optional den Client selbst in PE-Ressourcen (`RT_RCDATA`), sodass Endkunden **keine Skripte ausführen und keine Server-Keys oder Zugangsdaten im Klartext abtippen** müssen.
   - **Variante 1 (`Wartung-Spontan.exe`)** und **Variante 2 (`Wartung-Festzugang-Arbeitsplatz.exe` / `-Server.exe`)** inkl. BSI-OPS.1.2.5-Härtung, 20-stelligem CNG-Passwort und Readback-Prüfung.
4. **QR-Provisioning ohne Klartext-Übergabe ([deploy/client-setup/](deploy/client-setup/)) & Linux-1-Klick ([deploy/customer-package/](deploy/customer-package/)):**
   - Unser QR-Generator (`make-setup-qr.mjs`) wurde exakt gegen den internen QR-Scanner des offiziellen Clients/Mobile-Clients (`config=<reversed URL-safe base64 JSON>` mit Padding) abgestimmt und getestet, damit Android & iOS per **1 Scan** auf den eigenen Server + die eigene Wartungszentrale-API gebogen werden — ganz ohne Klartext-Eingabe.

---

## Klare Abgrenzung: Eigenentwicklung vs. Original vs. Konzept

| Bestandteil | Status & Herkunft | Lizenz |
| --- | --- | --- |
| Konsole (`/geraete`, `/sitzungen`, `/audit`, `/benutzer`, `/server`, `/steuerpult`), Geräte-API, Hash-Ledger, Passkey/OIDC-SSO | **Eigenentwicklung (`@Ralle1976`)** | Apache-2.0 (`LICENSE`) |
| Native Windows C++17 1-Klick-EXEs (`Wartung-Spontan.exe`, `Wartung-Festzugang-Setup.exe`, `wartung-pack.exe`) & Builder | **Eigenentwicklung (`@Ralle1976`)** | Apache-2.0 (`LICENSE`) |
| Server-Wrapper (`build/`, `alerts/`, `backup-keys.sh`), Linux 1-Click, Mobile QR-Contract (`make-setup-qr.mjs`) | **Eigenentwicklung (`@Ralle1976`)** | Apache-2.0 (`LICENSE`) |
| RustDesk Client (`v1.5.3` Desktop & Mobile) | **Unverändertes Upstream-Original** (kein Client-Code-Fork; Ansteuerung über offizielle Protokolle, CLI, Quick-Support-Schema & QR-Contract), SHA-256 geprüft | AGPL-3.0 (`THIRD_PARTY_LICENSES/`) |
| RustDesk Server Core (`hbbs`/`hbbr` `v1.1.16`, inkl. Public Mirror `Ralle1976/rustdesk-server`) | **Unverändertes Upstream-Original** (0 Code-Patches, from source nach `pins.txt` gebaut) | AGPL-3.0 (`THIRD_PARTY_LICENSES/`) |

*(Hinweis: Das frühere Gedankenexperiment `rustdesk-vr-konzept` zu nativen Headset-Clients ist eine separate, unumgesetzte Studie; die tatsächlich entwickelte VR-Fernsteuerung ist das WebXR-Steuerpult `/steuerpult` innerhalb von `console/`.)*

*(Namenslogik bei den Festzugang-EXEs: `Wartung-Festzugang-Setup.exe` ist der unbehandelte C++-Stub aus dem CMake-Bau; die ausgerollten Dateien heißen `Wartung-Festzugang-Arbeitsplatz.exe` bzw. `-Server.exe`, weil der Builder Profil und Konfiguration einprägt.)*

---

## Client-Varianten im Überblick

| Variante | Zielsystem | Admin / UAC | Technik | Verhalten & Härtung |
| --- | --- | --- | --- | --- |
| **Variante 1: `Wartung-Spontan.exe`** | Windows 10/11 | **Keine Adminrechte** | Native C++17 Win32 GUI + `rustdesk--<cfg>.exe` | Kein PowerShell, keine Installation; jede eingehende Sitzung muss aktiv bestätigt werden; räumt temporäre Laufzeit-EXE beim Beenden auf |
| **Variante 2a: `Wartung-Festzugang-Arbeitsplatz.exe`** | Windows 10/11 | **1× UAC** | Native C++17 Win32 GUI + Service | Kein PowerShell; Systemdienst + **BSI-Arbeitsplatz-Härtung** (Sitzungsbestätigung erforderlich, Direct-IP aus, LAN-Discovery aus, Whitelist, `RustDesk2.toml` Readback) |
| **Variante 2b: `Wartung-Festzugang-Server.exe`** | Windows Server / Headless | **1× UAC** | Native C++17 Win32 GUI + Service | Unbeaufsichtigter Festzugang mit 20-stelligem Zufallspasswort (`BCryptGenRandom`), schreibgeschützter `new-device.txt` (SDDL `SYSTEM` + `Administrators`) |
| **Linux 1-Klick** | Ubuntu/Debian/Fedora/Arch | `sudo` | `deploy/customer-package/install-rustdesk-linux.sh` | SHA-256-geprüftes Systempaket, Systemdienst, Härtung & Readback |
| **Mobile 1-Scan QR** | Android / iOS | Keine | `deploy/client-setup/make-setup-qr.mjs` | Offline-QR-Code (`config=<reversed URL-safe base64 JSON>`) für direkte Übernahme von Server, Relay, API & Ed25519-Key |

---

## Schnellstart: Gesamtsystem betreiben & bauen

### A. Server & Konsole per Docker Compose betreiben
- **RustDesk Server (`hbbs`/`hbbr` `1.1.16`):** siehe [`deploy/rustdesk-server/README.md`](deploy/rustdesk-server/README.md)
- **Wartungszentrale-Konsole (`console/` + PostgreSQL):** siehe [`deploy/console-stack/README.md`](deploy/console-stack/README.md)

### B. Native Windows 1-Klick-EXEs bauen
Ausführliche Schritt-für-Schritt-Anleitung (inkl. Authenticode-Signatur mit `signtool.exe`): **[`docs/INSTALLATION_ONECLICK.md`](docs/INSTALLATION_ONECLICK.md)**.

```powershell
# 1. Native C++17-Stubs mit MSVC / CMake kompilieren (Windows)
cmake -S deploy/one-click-windows -B build/one-click -A x64
cmake --build build/one-click --config Release
.\build\one-click\Release\test_oneclick_core.exe

# 2. Vorkonfigurierte Kunden-EXEs + SHA256SUMS.txt erzeugen (Offline All-in-One mit --embed-binary)
node deploy/one-click-builder/build-oneclick.mjs `
  --server "wartung.example.com" `
  --key "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=" `
  --operator "Beispiel IT GmbH" `
  --embed-binary ".\downloads\rustdesk-1.5.3-x86_64.exe"
```

---

## Tests & Zero-Leak-Gate

```powershell
# 1. Native C++17 Installer-Kern-Tests (Windows)
.\build\one-click\Release\test_oneclick_core.exe

# 2. 1-Click Builder Tests
node --test deploy/one-click-builder/tests/*.test.mjs

# 3. Kundenpaket- & Hardening-Tests
node --test `
  deploy/customer-package/tests/install-script.test.mjs `
  deploy/customer-package/tests/test-combined-package.mjs `
  deploy/customer-package/tests/test-linux-installer.mjs

# 4. QR-Setup Tests
npm --prefix deploy/client-setup ci
npm --prefix deploy/client-setup test

# 5. Öffentliches Zero-Leak-Gate (Working Tree & Git-Historie)
node scripts/zero-leak-check.mjs --worktree --history

# 6. Konsole: Lint, Unit-Suiten, Datenbank-Suiten (wegwerfbares PostgreSQL)
#    und Production-Build — derselbe Fünfschritt läuft im CI-Job "verify-console"
npm --prefix console ci
npm --prefix console run lint
npm --prefix console test
npm --prefix console run test:db
npm --prefix console run build
```

> **Hinweis zu Windows:** `test-linux-installer.mjs` läuft großenteils auch mit Git Bash. Der eine Test, der einen nachgebauten `sha256sum` vor den echten legen muss, wird auf Windows übersprungen: Git Bash stellt `/usr/bin` bei jedem Start vor jeden PATH, ein Mock kommt dort nicht zum Zug. Dieser Test läuft im Linux-Job der CI (`verify-linux`).

---

## Projektstruktur & Dokumentation

### Dokumentation für Betrieb & Support
- **[`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)** — Gesamtarchitektur (Mermaid-Diagramm, Zwei-Host-Trennung, Zonen & Hash-Ledger)
- **[`docs/SUPPORT_HANDBUCH.md`](docs/SUPPORT_HANDBUCH.md)** — Entscheidungsmatrix für Kundenpakete, Support-Alltag & Troubleshooting-Playbook
- **[`docs/INSTALLATION_ONECLICK.md`](docs/INSTALLATION_ONECLICK.md)** — Build-, Härtungs- und Signatur-Handbuch (`Wartung-Spontan.exe` & `Wartung-Festzugang-*.exe`)
- **[`docs/SSO_AND_ENTERPRISE_ADMIN.md`](docs/SSO_AND_ENTERPRISE_ADMIN.md)** — RBAC-Rollen & OIDC Domain-SSO (Entra ID, ADFS, Keycloak)
- **[`docs/ausfallplan.md`](docs/ausfallplan.md)** — Notfall- & Wiederherstellungs-Runbook (Server, Konsole, Key-Rotation, Passkey)
- **[`docs/vertrags-checkliste.md`](docs/vertrags-checkliste.md)** — DSGVO-/TOM-/AVV-Checkliste (Arbeitshilfe vor Produktivbetrieb)
- **[`docs/upstream-client-audit.md`](docs/upstream-client-audit.md)** — Lese-Audit des offiziellen Clients `1.5.3` (Bug #17131, Härtungs- und Enrollment-Flags)
- **[`THIRD_PARTY_LICENSES.md`](THIRD_PARTY_LICENSES.md)** & **[`NOTICE`](NOTICE)** — Urheberschaft (`@Ralle1976`, Apache-2.0) & RustDesk AGPL-3.0

### Code & Deployment
- [`console/`](console/) — Next.js Wartungszentrale (Pro-API `/api/*`, Passkeys/OIDC-SSO, Audit-Ledger, Sitzungs-Verlauf `/sitzungen`, 3D-WebXR-VR-Steuerpult `/steuerpult`)
- [`deploy/console-stack/`](deploy/console-stack/) — Produktions-Docker-Compose-Stack für die Konsole + PostgreSQL
- [`deploy/rustdesk-server/`](deploy/rustdesk-server/) — From-Source-Docker-Stack für `hbbs` / `hbbr` (`1.1.16`), Key-Backups & Relay-Alarme
- [`deploy/one-click-windows/`](deploy/one-click-windows/) — Native C++17 Win32 1-Klick-Installer (Variante 1 & Variante 2) + PE-Packer + CMake-Tests
- [`deploy/one-click-builder/`](deploy/one-click-builder/) — Einheitlicher Node-Builder für vorkonfigurierte Kunden-EXEs
- [`deploy/customer-package/`](deploy/customer-package/) — Produktiver Linux-1-Klick-Installer & Skript-Fallback
- [`deploy/client-setup/`](deploy/client-setup/) — Offline-QR-Generator (`config=...`) für die RustDesk Mobile/Desktop-Apps
