# Lastenheft & Roadmap: Abbruchsicherer P2P-Datentransfer, Drag & Drop, Mobile-App & Server-Policy

> **Architektur- & Security-Spezifikation** auf Basis von RustDesk Upstream (`1.5.3`, Commit `51f94394`) und `rustdesk-wartungszentrale`.
> **Lizenzgrenze:** Verwaltungskonsole (`console/`) und 1-Klick-Ausrollung in `rustdesk-wartungszentrale` stehen unter **Apache-2.0**; Client-Erweiterungen laufen im separaten öffentlichen **AGPL-3.0**-Client-Fork ([`Ralle1976/rustdesk`](https://github.com/Ralle1976/rustdesk), Branch `wartungsclient/main`).

---

## 1. Client-zu-Client-Transfer (P2P vs. Relay vs. Datenschutz)

```mermaid
flowchart LR
    A["Techniker-Client (Desktop / Mobile)"] -->|"1. Lookup & Trickle-ICE Signaling"| H["hbbs (Rendezvous-Server)"]
    B["Ziel-Client (Kunde / Intern)"] -->|"1. Registrierung & Hole-Punch"| H
    A <-->|"2a. Direkter E2E-Tunnel (UDP/TCP/WebRTC Hole Punch)"| B
    A -.->|"2b. Fallback bei striktem NAT/Firewall: RAM-only Ciphertext"| R["hbbr (Relay-Server, kein Disk-Speicher)"]
    R <-.-> B
```

- **Signaling vs. Nutzdaten:** Zunächst vermittelt `hbbs` die Peer-Adressen und koordiniert Hole Punching für direkten **P2P-Datenverkehr (`2a`)** (`src/client.rs`). Nur bei strikten Firewalls/CGNAT greift der verschlüsselte Relay-Pfad über **`hbbr` (`2b`)** im RAM ohne Festplattenspeicher.
- **Identifizierte Lücken im Upstream-Client `1.5.3`:**
  1. **Silent Plaintext Fallback (`src/client.rs:1690-1701`):** Schlägt die Peer-Signaturprüfung fehl oder wird direkt per IP verbunden, bricht die Verbindung nicht zwingend ab (`is_secured() == false`).
  2. **WebSocket-TLS-Downgrade (`libs/hbb_common/src/websocket.rs:225-278`):** Bei `wss://`-Verbindungen schaltet der Client nach Zertifikatsfehlern auf `danger_accept_invalid_certs = Some(true)` zurück.
  3. **Metadaten & Audit:** `hbbs`/`hbbr` sehen Quell-/Ziel-IPs, Peer-IDs, Verbindungstyp und Byte-Volumen; ein aktiver API-Server erhält Dateipfade über `/api/audit/file` (`src/server/connection.rs:3845-3850`).

---

## 2. Ist-Stand `1.5.3` vs. offene technische Blocker

| Baustein | Ist-Zustand im Code (`1.5.3`) | Blocker / Defekt |
| --- | --- | --- |
| **Transfer-UI Desktop** | Two-Pane `FileManagerPage` inkl. `DropTarget` (`flutter/lib/desktop/pages/file_manager_page.dart:190`) | **Kein** `DropTarget` direkt auf dem Remote-Desktop-Viewport (`remote_page.dart`) |
| **Dateitransfer-Resume** | `.download` / `.digest`, `ResumeJob` (`src/client/io_loop.rs:1046`), `offset_blk` | **> 4 GiB Truncation-Bug:** `offset_blk` ist `uint32` (`libs/base/protos/message.proto:484`), enthält aber Bytes → bricht Downloads ab und korrumpiert Uploads > 4 GiB still (`libs/base/src/fs.rs:1243`). Zudem überschreibt `File::create` (`libs/base/src/fs.rs:893`) die `.download`-Datei und Session-Job-IDs (`NEXT_JOB_ID`) überleben keinen Reconnect. |
| **Integrität & Sicherheit** | `FileDigest` prüft nur `(file_size, last_modified_sec)` (`libs/base/src/fs.rs:422`) | **Kein Block-/BLAKE3-Hash:** Dateiänderungen innerhalb derselben Sekunde erzeugen stille Korruption. Offenes TOCTOU-Symlink-Fenster (`libs/base/src/fs.rs:875`), fehlende `nlink == 1`-Prüfung und unbegrenzte zstd-Dekompressionsgröße. |
| **Mobile (`flutter/lib/mobile/`)** | Android (Kotlin) + iOS (Swift) im Upstream-Baum vorhanden | (1) `file_model.dart:1373` blendet Job-Liste/Resume auf Mobile aus; (2) Android SAF blockt `OffsetBlk > 0` (`libs/base/src/fs/android_transfer.rs:38`) und dupliziert Importe als `.tmp`; (3) iOS `Info.plist` fehlen `UIBackgroundModes` und Android `MainService.kt:272` beendet Sessions beim Wischen aus Recents. |

---

## 3. Erweitertes Lastenheft

### A. Transport- & Datenschutz-Härtung (Client-Fork + Konsole)
- **LH-SEC-01 (Fail-Closed Crypto):** `is_secured() == false`, `kx_version == 0` und automatisches `danger_accept_invalid_certs` (`websocket.rs`) für verwaltete Sessions hart unterbinden.
- **LH-SEC-02 (Zero-Storage-Server & `p2p_only`-Policy):** `hbbr` bleibt zustandsloser RAM-Forwarder. Signierte Mandanten-Policy aus `console/` steuert `auto_p2p_first` vs. `p2p_only` (Abbruch mit `ERR_P2P_REQUIRED_NAT_BLOCKED` ohne Direktverbindung).
- **LH-SEC-03 (Pseudonymisierter Transfer-Audit):** `/api/audit/file-transfer` protokolliert Job-ID, Richtung, Transportweg (`p2p`/`relay`), Gesamtbytes, BLAKE3-Manifest-Hash, Dauer, Status und `client_build_hash` (Dateinamen standardmäßig als `path_sha256`).

### B. Abbruchsicherer P2P-Datentransfer > 4 GiB & Desktop-UX
- **LH-XFER-01 (`u64` Block-Resume > 4 GiB):** `uint32 offset_blk` abwärtskompatibel durch `uint64 offset_bytes` + block-aligned Chunks (`256 KiB` Mobile / `1 MiB` Desktop), `OpenOptions::write(true)` ohne Truncate + `seek` ersetzen.
- **LH-XFER-02 (Kryptografischer Fingerprint & Integrität):** `<target>.resume.json` mit `(file_size, mtime, head_blake3_64k, tail_blake3_64k, chunk_bitmap)` und finaler BLAKE3-Verifikation vor atomarem `rename`, plus TTL-Cleanup verwaister `.download`/`.resume.json`-Reste.
- **LH-XFER-03 (Härtung & DoS-Schutz):** `O_NOFOLLOW` / `FILE_FLAG_OPEN_REPARSE_POINT` auf Upload **und** Download gegen TOCTOU-Symlinks, `nlink == 1`, sowie `decompress_bound` gegen zstd-Bomben.
- **LH-XFER-04 (Persistente Queue & Auto-Reconnect):** Session-unabhängige Queue (`transfers.sqlite`/JSON-Manifest mit UUID-Job-IDs), exponentieller Backoff-Reconnect und Token-Bucket-Bandbreitenlimit (`MB/s`).
- **LH-UX-01 (Techniker-Komfort):** `DropTarget` direkt auf dem Remote-Desktop-Viewport (`remote_page.dart`), Reboot & Auto-Reconnect in denselben Tab, Pre-Flight-Check vor Verbindungsstart sowie signiertes Build-Hash-Gate im Heartbeat.

### C. Mobile App (`flutter/lib/mobile/` — Android & iOS)
- **LH-MOB-01 (Job-Liste & Resume auf Mobile):** UI-Sperre in `file_model.dart:1373` aufheben, sichtbare Transfer-Queue mit Pause/Resume/Retry.
- **LH-MOB-02 (Android Foreground-Service & SAF):** Dedizierter `foregroundServiceType="dataSync"`-Service (kein Abbruch laufender Transfers in `onTaskRemoved`) + SAF-Chunk-Streaming ohne volle `.tmp`-Kopie.
- **LH-MOB-03 (iOS Background-Resume):** `beginBackgroundTask` / `BGProcessingTask` + automatisches UI-Resume bei App-Rückkehr sowie GitHub-macOS-Runner-Builds (`--no-codesign` für CI-Tests).
- **LH-MOB-04 (Zero-Secret-QR & Light-AR-Kamera):** Zonen-QR (`kunden`/`intern`) ohne Klartext-Passwörter; optional „Kamera-Live-Assist“ (Handy-Rückkamera + Standbild-Markierungen).

---

## 4. Verteilte Architektur & Roadmap

- **Alternativ-Pfad ohne Protokollzwang:** Für Browser-basierte Massentransfers direkt über `<your-console-domain>` ergänzt perspektivisch eine `tus.io`-Dropzone die Konsole plattformunabhängig.
- **Fork + Upstream-Roadmap:** Vollständige 4-Phasen-Übersicht siehe [`ROADMAP.md`](../ROADMAP.md).
