# Roadmap: RustDesk Wartungszentrale & Client-Fork

Diese Roadmap koordiniert zwei sauber getrennte Open-Source-Repositories unter gemeinsamer Betriebs- und Sicherheitsarchitektur:

- **Verwaltungskonsole, Audit-Ledger & native Ausrollung (Apache-2.0):** `Ralle1976/rustdesk-wartungszentrale` (dieses Repo)
- **Öffentlicher Client-Fork (AGPL-3.0):** [`Ralle1976/rustdesk`](https://github.com/Ralle1976/rustdesk) (Branch `wartungsclient/main`; `master` bleibt sauber für Upstream-PRs an `rustdesk/rustdesk`)

Technisches Detail-Lastenheft: [`docs/LASTENHEFT_TRANSFER_MOBILE.md`](docs/LASTENHEFT_TRANSFER_MOBILE.md)

---

## A. Upstream-Beiträge an `rustdesk/rustdesk` (`master`)

Kleine, eigenständige und DCO-signierte (`git commit -s`) Bugfix-PRs mit Nutzen für alle RustDesk-Nutzer:

1. **Resume-Überschreiben & TOCTOU-Symlink-Fix (`libs/base/src/fs.rs`):** Verhindert versehentliches Truncate durch `File::create` beim Fortsetzen und härtet das Öffnen gegen Symlink-Races.
2. **> 4 GiB Schutz (`libs/base/src/fs.rs`, `libs/base/protos/message.proto`):** Fängt `uint32 offset_blk`-Überläufe oberhalb 4 GiB sauber ab statt stiller Datenkorruption.
3. **Fail-Closed WebSocket-TLS-Option (`libs/hbb_common/src/websocket.rs`):** Unterbindet stillen Rückfall auf `danger_accept_invalid_certs = Some(true)` bei `wss://`, mindestens per explizitem Strict-Opt-in.
4. **Desktop Remote-Viewport Drag & Drop + Android-SAF-Resume (`flutter/lib/desktop/pages/remote_page.dart`, `libs/base/src/fs/android_transfer.rs`):** `DropTarget` im Remote-Fenster und sauberer `OffsetBlk > 0`-Pfad auf Android.

---

## B. 4-Phasen-Produkt-Roadmap (Wartungszentrale + Fork `wartungsclient/main`)

| Phase | Fokus | Komponenten | Kern-Abnahme / Status |
| --- | --- | --- | --- |
| **Phase 0 (Foundation)** | Selbstgehostete Konsole (`Passkey`, `OIDC SSO`, Hash-Audit-Ledger, Sitzungs-Verlauf `/sitzungen`, WebXR `/steuerpult`), gehärteter Server-Wrapper, native C++17 1-Klick-EXEs, QR-Provisioning, `v1.0.0` Public Release + öffentlicher Client-Fork (`AGPL-3.0`) | `console/`, `deploy/`, `Ralle1976/rustdesk` | **Release `v1.0.0` live**, Fork eingerichtet |
| **Phase 1 (Quick Wins ohne Protokollbruch)** | GitHub Actions Client-CI (Windows / Linux / Android), `DropTarget` auf `remote_page.dart`, Fail-Closed-Crypto (`websocket.rs` / `client.rs`), Build-Hash-Reporting im Heartbeat, kombinierter Win+Linux-Installer-Backport | `wartungsclient/main` + `console/` | Läuft kompatibel gegen `1.5.3`-Clients |
| **Phase 2 (Protokoll- & Resume-Kern > 4 GiB)** | `u64 offset_bytes`, BLAKE3-`file_fingerprint`, `chunk_bitmap`, `OpenOptions` ohne Truncate, TOCTOU-/zstd-Härtung, persistente Transfer-Queue + Auto-Reconnect & Bandbreitenlimit | Client Rust-Core + Desktop-UI | Mit Abwärtskompatibilitäts-Fallback auf `1.5.3` |
| **Phase 3 (Mobile-Resilienz & Server-Policy)** | Android `dataSync` Foreground-Service + SAF-Streaming + Mobile Transfer-Queue; Console `p2p_only`-Policy & `/api/audit/file-transfer`; iOS Background-Resume (`--no-codesign` CI) | `flutter/lib/mobile/`, `android/`, `ios/`, `console/` | Reale Android-/iOS-Geräteprüfung |
| **Phase 4 (Komfort & Browser-Ergänzung)** | Reboot & Auto-Reconnect in denselben Tab, Mobile Kamera-Live-Assist, optional `tus.io`-Browser-Dropzone in `console/` | `console/` + `wartungsclient/main` | Plattformunabhängige Massentransfer-Ergänzung |
