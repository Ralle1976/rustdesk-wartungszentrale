# Contributing to RustDesk Wartungszentrale

Thank you for contributing to **RustDesk Wartungszentrale** by **@Ralle1976**.

## Ground Rules

1. **One Issue = One Focused Pull Request:** Keep changes small, single-purpose, and easy to review. Open an issue first for larger architectural proposals.
2. **DCO Sign-Off Required:** Every commit must include a Developer Certificate of Origin sign-off (`git commit -s`).
3. **No Modified RustDesk Binaries or Sources:** Upstream RustDesk (`1.5.3`) and `rustdesk-server` (`1.1.16`) remain unmodified external components under AGPL-3.0. Never commit binaries (`.exe`, `.zip`, `.deb`, etc.) into Git.
4. **Zero-Leak Hygiene:** Never include secrets, tokens, `.env` files, personal hostnames, private IP addresses, or absolute local machine paths in code, tests, docs, or commit messages.
5. **Preserve Hardening Defaults:** Changes to `workstation` or `server` profiles must not weaken the 8-point BSI/hardening baseline without explicit justification and updated tests.

## Required Local Verification Before Opening a PR

Run all relevant test suites plus the zero-leak check:

```bash
node scripts/zero-leak-check.mjs --worktree --history
node --test deploy/customer-package/tests/*.test.mjs
node --test deploy/one-click-builder/tests/*.test.mjs
npm --prefix deploy/client-setup test

# Console suites (the CI job "verify-console" runs the same five commands):
npm --prefix console ci
npm --prefix console run lint
npm --prefix console test          # unit suites, no database needed
npm --prefix console run test:db   # database suites on a throwaway PostgreSQL
npm --prefix console run build     # production build
```

On Windows with MSVC / CMake:

```powershell
cmake -S deploy/one-click-windows -B build/one-click -A x64
cmake --build build/one-click --config Release
.\build\one-click\Release\test_oneclick_core.exe
```

## Coding Style

- Source code identifiers and comments in English; user-facing German installer/operator UI strings preserved with UTF-8 umlauts.
- Keep functions modular and verify cross-platform behavior where applicable.
