#!/usr/bin/env bash
# Proves that a key archive can be restored: it extracts the archive and starts a throwaway
# relay that must log the same public key as the live instance.
# Run on the Docker host. Usage: bash restore-test.sh <archive.tar.gz>
set -euo pipefail
archive=${1:?usage: restore-test.sh <archive.tar.gz>}
name=$(basename "$archive"); name=${name%-keys-*}
BASE=${RUSTDESK_BASE:-/docker}
dir="$BASE/$name"

# The archive holds the private key of the server. It must not be unpacked
# somewhere that other users can read.
umask 077

# The checksum that backup-keys.sh wrote next to the archive. Without it a
# damaged archive is only noticed when the key does not match.
if [ -f "$archive.sha256" ]; then
  (cd "$(dirname "$archive")" && sha256sum -c --status "$(basename "$archive").sha256") \
    || { echo "ABBRUCH: die Pruefsumme von $archive stimmt nicht" >&2; exit 1; }
fi

read_env() {
  [ -f "$dir/.env" ] || { echo "ABBRUCH: $dir/.env fehlt" >&2; exit 1; }
  sed -n "s/^$1=//p" "$dir/.env" | head -n 1 | tr -d '"'"'"''
}
# No default image: the relay has to run under the image of the live instance,
# and only its .env names that image.
image=$(read_env RUSTDESK_SERVER_IMAGE)
if [ -z "$image" ]; then
  echo "RESTORE_FAILED $name: RUSTDESK_SERVER_IMAGE fehlt in $dir/.env" >&2
  exit 1
fi
version=$(read_env RUSTDESK_SERVER_VERSION)
if [ -z "$version" ]; then
  echo "RESTORE_FAILED $name: RUSTDESK_SERVER_VERSION fehlt in $dir/.env" >&2
  exit 1
fi
case "$image:$version" in
  *:latest) echo "ABBRUCH: $image:$version ist ein veraenderlicher Tag" >&2; exit 1 ;;
esac

tmp=$(mktemp -d)
cid=""
cleanup() {
  # The container carries the private key of the server. It must not stay
  # behind when the script breaks off between the start and the stop.
  if [ -n "$cid" ]; then docker rm -f "$cid" >/dev/null 2>&1 || true; fi
  rm -rf "$tmp"
}
trap cleanup EXIT

# Only the two key files may be in the archive. A path outside of the
# directory would be written outside of it while unpacking.
members=$(tar -tzf "$archive")
for member in $members; do
  case "$member" in
    id_ed25519 | id_ed25519.pub) ;;
    *) echo "ABBRUCH: unerwarteter Eintrag im Archiv: $member" >&2; exit 1 ;;
  esac
done
tar -C "$tmp" --no-same-owner --no-same-permissions -xzf "$archive"

expected=$(cat "$dir/data/id_ed25519.pub")
# Without a network the relay cannot be reached from anywhere.
cid=$(docker run -d --rm --network none --read-only --cap-drop ALL \
  --security-opt no-new-privileges --pids-limit 128 --memory 128m \
  -v "$tmp:/root:ro" "$image:$version" hbbr -k _)

# The relay writes the key when it starts. Wait for it instead of guessing.
got=''
for _ in $(seq 1 30); do
  got=$(docker logs "$cid" 2>&1 | sed -n 's/.*Key: //p' | head -n 1)
  [ -n "$got" ] && break
  sleep 1
done

docker stop "$cid" >/dev/null 2>&1 || true
cid=""

if [ -n "$got" ] && [ "$got" = "$expected" ]; then
  echo "RESTORE_OK $name"
else
  echo "RESTORE_FAILED $name" >&2
  exit 1
fi
