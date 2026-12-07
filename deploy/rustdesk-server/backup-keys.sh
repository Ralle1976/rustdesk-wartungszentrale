#!/usr/bin/env bash
# Archives the key pair of every RustDesk instance under /docker and keeps the last 10 archives
# per instance. Run on the Docker host. Usage: bash backup-keys.sh [instance ...]
set -euo pipefail
# The archive holds the private key in clear text. It may belong to the owner alone: the
# umask is set before the first file is written, so that no moment has a readable archive.
umask 077
BASE=${RUSTDESK_BASE:-/docker}
OUT=$BASE/backups/rustdesk-keys
KEEP=10
mkdir -p "$OUT" && chmod 700 "$OUT"
instances=("$@")
if [ ${#instances[@]} -eq 0 ]; then
  for dir in "$BASE"/rustdesk-*/; do
    [ -f "$dir/data/id_ed25519" ] && instances+=("$(basename "$dir")")
  done
fi
stamp=$(date -u +%Y%m%dT%H%M%SZ)
for name in "${instances[@]}"; do
  src="$BASE/$name/data"
  if [ ! -f "$src/id_ed25519" ]; then
    echo "$name: no key pair at $src, skipped" >&2
    continue
  fi
  archive="$OUT/$name-keys-$stamp.tar.gz"
  # The key file of the instance is read by the container as root. It may not belong to
  # the other users of the host.
  chmod 600 "$src/id_ed25519"
  # Only the two files, no ownership and no permissions from the archive.
  tar -C "$src" --no-same-owner --no-same-permissions -czf "$archive" id_ed25519 id_ed25519.pub
  chmod 600 "$archive"
  # The checksum goes next to the archive, so that the restore test can tell a
  # damaged archive from a wrong key. Only the file name is written, so that
  # the pair can be copied somewhere else.
  (cd "$OUT" && sha256sum "$(basename "$archive")" >"$(basename "$archive").sha256")
  chmod 600 "$archive.sha256"
  echo "$archive $(sha256sum "$archive" | cut -d' ' -f1)"
  ls -1t "$OUT/$name"-keys-*.tar.gz | tail -n +$((KEEP + 1)) | xargs -r rm -f
  ls -1t "$OUT/$name"-keys-*.tar.gz.sha256 | tail -n +$((KEEP + 1)) | xargs -r rm -f
done
