# Third-Party Licenses & Attribution

## 1. Own Creation Notice (`@Ralle1976`)

All original code and documentation in **RustDesk Wartungszentrale** — including the native C++17 Win32 1-Click installers (`deploy/one-click-windows`), 1-Click PE packer & Node builder (`deploy/one-click-builder`), customer provisioning scripts (`deploy/customer-package`), QR setup & Linux scripts (`deploy/client-setup`), Next.js Wartungszentrale Console (`console`), and server hardening wrappers (`deploy/rustdesk-server`) — are original creations authored by **Ralf (`@Ralle1976`)** and released under the **Apache License 2.0** (`LICENSE`).

---

## 2. Upstream RustDesk Components (AGPL-3.0)

No upstream RustDesk source code is modified or forked inside this repository, and no RustDesk binaries are checked into Git. All installers pin and verify the **unmodified** upstream binaries via SHA-256:

| Component | Version | License | Upstream Repository |
| --- | --- | --- | --- |
| RustDesk Desktop Client | `1.5.3` | AGPL-3.0 | <https://github.com/rustdesk/rustdesk> |
| RustDesk OSS Server (`hbbs` / `hbbr`) | `1.1.16` | AGPL-3.0 | <https://github.com/rustdesk/rustdesk-server> |

- Pinned Windows x86_64 client SHA-256 (`rustdesk-1.5.3-x86_64.exe`):
  `523ba0efbf62a21739961b62c7daaffb44d3da86139c546b364fd4e1333ed249`
- Full AGPL-3.0 license copy in this repository:
  [`THIRD_PARTY_LICENSES/RustDesk-AGPL-3.0.txt`](THIRD_PARTY_LICENSES/RustDesk-AGPL-3.0.txt)

### Compliance Notes for Distributions

1. **Downloader Mode (default without `--embed-binary`):** The 1-Click `.exe` downloads the unmodified `rustdesk-1.5.3-x86_64.exe` from the official GitHub release URL and verifies its SHA-256 hash prior to execution.
2. **All-in-One Embedded Mode (`--embed-binary`):** The 1-Click `.exe` embeds the unmodified `rustdesk-1.5.3-x86_64.exe` inside a Win32 resource (`RT_RCDATA`) and checks its SHA-256 hash before extracting and running it. Both GUI windows display the AGPL-3.0 attribution notice; when sharing customer bundles, keep `NOTICE` and `THIRD_PARTY_LICENSES/RustDesk-AGPL-3.0.txt` alongside the bundle or host page.

---

## 3. Companion OSS Dependencies

Standard build/runtime dependencies declared in `console/package.json` and `deploy/client-setup/package.json` (Next.js, React, Playwright, qrcode, etc.) are installed cleanly from npm with their respective MIT / Apache-2.0 / ISC licenses.

## 4. Non-Affiliation

`RustDesk` is a trademark of its respective owner. **RustDesk Wartungszentrale** is an independent open-source project by **Ralf (`@Ralle1976`)** and is not affiliated with or endorsed by RustDesk.
