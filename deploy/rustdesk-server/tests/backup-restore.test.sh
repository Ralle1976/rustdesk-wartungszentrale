#!/usr/bin/env bash
# Tests for the backup and the restore test of the key pairs. They run without
# a server: the instance directory is built in a temporary directory and
# pointed at through RUSTDESK_BASE.
# Run: bash deploy/rustdesk-server/tests/backup-restore.test.sh
set -uo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
BACKUP="$HERE/../backup-keys.sh"
RESTORE="$HERE/../restore-test.sh"
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT

passed=0
failed=0
skipped=0
ok() {
  passed=$((passed + 1))
  echo "  ok   $1"
}
fail() {
  failed=$((failed + 1))
  echo "  FAIL $1"
}
skip() {
  skipped=$((skipped + 1))
  echo "  skip $1"
}

# A file system without rights of its own shows every file as 644, whatever chmod says: the
# NTFS of a checkout under Git Bash. There the rights of the archive cannot be read, so their
# check is skipped instead of failing; on a file system with rights it stays a failure.
rights_readable=true
probe="$TMP/probe"
: >"$probe"
chmod 600 "$probe"
[ "$(stat -c '%a' "$probe")" = 600 ] || rights_readable=false

BASE="$TMP/docker"
INSTANCE="$BASE/rustdesk-test"
mkdir -p "$INSTANCE/data"
printf 'RUSTDESK_SERVER_IMAGE=rustdesk-server-local\nRUSTDESK_SERVER_VERSION=1.1.16\n' >"$INSTANCE/.env"
printf 'PRIVATEKEYMATERIAL' >"$INSTANCE/data/id_ed25519"
printf 'PUBLICKEYMATERIAL' >"$INSTANCE/data/id_ed25519.pub"

echo "the backup"
out=$(RUSTDESK_BASE="$BASE" bash "$BACKUP" 2>&1)
archive=$(ls -1 "$BASE"/backups/rustdesk-keys/rustdesk-test-keys-*.tar.gz 2>/dev/null | head -n 1)
if [ -n "$archive" ]; then ok "the archive is written"; else fail "the archive is written"; echo "$out" | sed 's/^/       /'; fi

if [ -n "$archive" ]; then
  mode=$(stat -c '%a' "$archive")
  if [ "$mode" = 600 ]; then
    ok "the archive has the rights 600"
  elif [ "$rights_readable" = false ]; then
    skip "the archive has the rights 600 (this file system shows every file as $mode)"
  else
    fail "the archive has the rights 600 (is $mode)"
  fi

  if [ -f "$archive.sha256" ]; then ok "the checksum is written next to the archive"; else fail "the checksum is written next to the archive"; fi

  members=$(tar -tzf "$archive" | sort | tr '\n' ' ')
  if [ "$members" = "id_ed25519 id_ed25519.pub " ]; then
    ok "the archive holds only the two key files"
  else
    fail "the archive holds only the two key files (holds: $members)"
  fi

  sum=$(sha256sum "$archive" | cut -d' ' -f1)
  if grep -qF "$sum" "$archive.sha256"; then ok "the checksum fits the archive"; else fail "the checksum fits the archive"; fi
fi

echo "the backup keeps the last ten archives"
# Twelve older archives with a fixed time, the backup adds a thirteenth.
for i in $(seq 1 12); do
  f="$BASE/backups/rustdesk-keys/rustdesk-test-keys-2026010${i}T000000Z.tar.gz"
  : >"$f"
  touch -t "$(printf '202601%02d0000' "$i")" "$f"
done
RUSTDESK_BASE="$BASE" bash "$BACKUP" >/dev/null 2>&1
count=$(ls -1 "$BASE"/backups/rustdesk-keys/rustdesk-test-keys-*.tar.gz 2>/dev/null | wc -l)
if [ "$count" -le 10 ]; then ok "at most ten archives are kept (are $count)"; else fail "at most ten archives are kept (are $count)"; fi

echo "the restore test"
if [ -n "$archive" ]; then
  # Without docker the test stops at the container. What matters here is that
  # it gets that far and does not stop earlier.
  restore_out=$(RUSTDESK_BASE="$BASE" bash "$RESTORE" "$archive" 2>&1)
  case "$restore_out" in
    *ABBRUCH*) fail "a good archive passes the checks" ;;
    *) ok "a good archive passes the checks" ;;
  esac
fi

# An archive with a file that does not belong to it must not be unpacked.
printf 'x' >"$INSTANCE/data/extra.txt"
evil="$TMP/rustdesk-test-keys-evil.tar.gz"
tar -C "$INSTANCE/data" -czf "$evil" id_ed25519 id_ed25519.pub extra.txt
evil_out=$(RUSTDESK_BASE="$BASE" bash "$RESTORE" "$evil" 2>&1)
case "$evil_out" in
  *"unerwarteter Eintrag"*) ok "an archive with a foreign file is refused" ;;
  *) fail "an archive with a foreign file is refused" ;;
esac

# A damaged archive must be noticed by the checksum.
if [ -n "$archive" ]; then
  damaged="$TMP/rustdesk-test-keys-damaged.tar.gz"
  cp "$archive" "$damaged"
  printf 'x' >>"$damaged"
  # The checksum of the untouched archive, so it does not fit anymore.
  cp "$archive.sha256" "$damaged.sha256"
  damaged_out=$(RUSTDESK_BASE="$BASE" bash "$RESTORE" "$damaged" 2>&1)
  case "$damaged_out" in
    *"Pruefsumme"*) ok "a damaged archive is refused" ;;
    *) fail "a damaged archive is refused" ;;
  esac
fi

# A floating tag must not be used for the throwaway relay.
printf 'RUSTDESK_SERVER_IMAGE=rustdesk/rustdesk-server\nRUSTDESK_SERVER_VERSION=latest\n' >"$INSTANCE/.env"
if [ -n "$archive" ]; then
  tag_out=$(RUSTDESK_BASE="$BASE" bash "$RESTORE" "$archive" 2>&1)
  case "$tag_out" in
    *"veraenderlicher Tag"*) ok "a floating image tag is refused" ;;
    *) fail "a floating image tag is refused" ;;
  esac
fi

# Without the image in the .env the relay must not run under an image of its own.
printf 'RUSTDESK_SERVER_VERSION=1.1.16\n' >"$INSTANCE/.env"
if [ -n "$archive" ]; then
  noimage_out=$(RUSTDESK_BASE="$BASE" bash "$RESTORE" "$archive" 2>&1)
  case "$noimage_out" in
    *"RESTORE_FAILED rustdesk-test: RUSTDESK_SERVER_IMAGE fehlt in"*) ok "a missing image is refused" ;;
    *) fail "a missing image is refused" ;;
  esac
fi

echo
echo "passed: $passed, failed: $failed, skipped: $skipped"
[ "$failed" -eq 0 ]
