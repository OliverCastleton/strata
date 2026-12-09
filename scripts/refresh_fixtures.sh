#!/usr/bin/env bash
# Re-download the pristine Chromium files that Strata patches, at the Chromium
# version pinned by upstream/linux (both submodules must pin the same version).
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
version="$(cat "$root/upstream/linux/ungoogled-chromium/chromium_version.txt")"
win_version="$(cat "$root/upstream/windows/ungoogled-chromium/chromium_version.txt")"
if [ "$version" != "$win_version" ]; then
  echo "upstream/linux ($version) and upstream/windows ($win_version) pin different Chromium versions" >&2
  exit 1
fi
dest="$root/tests/fixtures/src"
# Files a patch creates (--- /dev/null) have no pristine copy to fetch, also when a later patch changes them.
awk '/^--- /{new=($2=="/dev/null")} /^\+\+\+ b\//{f=$2; sub(/^b\//,"",f); if(new) made[f]=1; else seen[f]=1}
     END{for(f in seen) if(!(f in made)) print f}' \
  "$root"/patches/strata/*/*.patch | sort -u | while read -r f; do
  mkdir -p "$dest/$(dirname "$f")"
  curl -fsSL --retry 5 --retry-all-errors --retry-delay 2 "https://chromium.googlesource.com/chromium/src/+/refs/tags/$version/$f?format=TEXT" | base64 -d > "$dest/$f"
  echo "fetched $f"
done
