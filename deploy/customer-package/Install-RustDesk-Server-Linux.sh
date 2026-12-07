#!/usr/bin/env bash
# Wrapper for Linux servers (unattended access with permanent password + headless support).
set -euo pipefail

if [[ "${RUSTDESK_WRAPPER_ACTIVE:-0}" == "1" ]]; then
  printf 'ABGEBROCHEN: Selbst-Rekursion im Wrapper erkannt.\n' >&2
  exit 1
fi

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
TARGET="${SCRIPT_DIR}/install-rustdesk-linux.sh"

if [[ ! -f "$TARGET" ]]; then
  printf 'ABGEBROCHEN: Zielskript nicht gefunden: %s\n' "$TARGET" >&2
  exit 1
fi
if [[ "$(basename -- "$TARGET")" == "$(basename -- "${BASH_SOURCE[0]}")" ]]; then
  printf 'ABGEBROCHEN: Ungueltiges Zielskript (identisch mit Wrapper): %s\n' "$TARGET" >&2
  exit 1
fi

needs_root=true
for arg in "$@"; do
  case "$arg" in
    --type)
      # The installer takes the last --type on its command line. One that is forwarded here
      # stands behind the fixed type and overrides it.
      printf 'ABGEBROCHEN: Dieser Wrapper legt den Typ Server fest und leitet --type nicht weiter. Fuer einen Arbeitsplatz direkt install-rustdesk-linux.sh --type workstation aufrufen.\n' >&2
      exit 1
      ;;
    --dry-run|-h|--help)
      needs_root=false
      ;;
  esac
done

export RUSTDESK_WRAPPER_ACTIVE=1

if [[ "$needs_root" == "true" ]] && [[ "${RUSTDESK_SKIP_ROOT_CHECK:-0}" != "1" ]] && [[ "${EUID:-$(id -u)}" -ne 0 ]]; then
  if command -v sudo >/dev/null 2>&1; then
    exec sudo bash "$TARGET" --type server "$@"
  fi
  printf 'ABGEBROCHEN: Root-Rechte erforderlich und sudo nicht gefunden.\n' >&2
  exit 1
fi

exec bash "$TARGET" --type server "$@"
