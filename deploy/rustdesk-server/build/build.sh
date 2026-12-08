#!/usr/bin/env bash
# Builds the local image rustdesk-server-local:<tag> from the public source of a
# rustdesk-server release tag. Run on the Docker host:
#   bash build.sh 1.1.16
set -euo pipefail
TAG="${1:?usage: build.sh <release tag>}"
HERE="$(cd "$(dirname "$0")" && pwd)"
B="$HERE/work"
PINS="$HERE/pins.txt"
mkdir -p "$B" && cd "$B"
rm -rf src
git clone --quiet --branch "$TAG" --depth 1 https://github.com/rustdesk/rustdesk-server.git src
# The submodule must be the commit that the release records. With --depth 1 the
# head of the branch would be taken instead, and the build would no longer be
# the build of this release.
git -C src submodule update --quiet --init libs/hbb_common
server_commit=$(git -C src rev-parse HEAD)
hbb_commit=$(git -C src -C libs/hbb_common rev-parse HEAD)
echo "server_commit=$server_commit"
echo "hbb_common_commit=$hbb_commit"
# The commits must be the ones that build/pins.txt records.
if [ -f "$PINS" ]; then
  expected=$(awk -v tag="$TAG" '$1 == tag { print $2 " " $3 }' "$PINS")
  if [ -z "$expected" ]; then
    echo "ABBRUCH: $TAG steht nicht in $PINS" >&2
    exit 1
  fi
  if [ "$expected" != "$server_commit $hbb_commit" ]; then
    echo "ABBRUCH: die Commits von $TAG weichen von $PINS ab" >&2
    echo "  erwartet: $expected" >&2
    echo "  gefunden: $server_commit $hbb_commit" >&2
    exit 1
  fi
fi
printf 'target\n**/target\n.git\n' >.dockerignore
cp ../Dockerfile .
# The licence and the source of this build belong into the image (AGPL-3.0).
mkdir -p licenses
cp src/LICENSE licenses/AGPL-3.0.txt
{
  echo "rustdesk-server $TAG"
  echo "server_commit=$server_commit"
  echo "hbb_common_commit=$hbb_commit"
  echo "source: https://github.com/rustdesk/rustdesk-server/archive/refs/tags/$TAG.zip"
  echo "built: $(date -u +%Y-%m-%dT%H:%M:%SZ)"
} >licenses/SOURCE.txt
# The same source gives the same binary.
export SOURCE_DATE_EPOCH
SOURCE_DATE_EPOCH=$(git -C src log -1 --format=%ct)
nice -n 10 docker build --build-arg SOURCE_DATE_EPOCH="$SOURCE_DATE_EPOCH" -t "rustdesk-server-local:$TAG" .
echo "BUILD_DONE rustdesk-server-local:$TAG"
