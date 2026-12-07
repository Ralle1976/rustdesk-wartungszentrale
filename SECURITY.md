# Security Policy

## Supported Versions

| Component | Supported Version |
| --- | --- |
| Native 1-Click Installers (`deploy/one-click-windows`) | `main` branch (`RustDesk 1.5.3` pinned) |
| Customer Package & Builder | `main` branch |
| Wartungszentrale Console | `main` branch |

## Security Guarantees

- **Strict SHA-256 Binary Verification:** The native C++17 installers verify the embedded or downloaded RustDesk `1.5.3` binary against `523ba0efbf62a21739961b62c7daaffb44d3da86139c546b364fd4e1333ed249` before launching.
- **Unattended Access Disabled by Default (`workstation`):** Workstation setups keep direct-IP access, LAN discovery, and unattended password login disabled.
- **Unbiased 20-Character CSPRNG Passwords (`server`):** Generated via Windows CNG `BCryptGenRandom` using rejection sampling.
- **Restricted Credential Output:** Saved `new-device.txt` files apply an explicit Windows SDDL DACL granting full access solely to `SYSTEM` and `Administrators`.

## Reporting a Vulnerability

Please do **not** open public GitHub issues for security vulnerabilities or leaked credentials.

Report vulnerabilities privately via **GitHub Security Advisories** (`Security` -> `Advisories` -> `Report a vulnerability` on this repository). Include:

- Affected component (`spontan`, `festzugang`, `wartung-pack`, `console`, or `rustdesk-server`)
- Steps to reproduce
- Impact assessment and suggested remediation (if available)

You will receive an acknowledgment as soon as possible, and verified fixes will be coordinated before public disclosure.
