#!/usr/bin/env bash
# Build the extensions Strata ships with into one folder per extension and zip them:
#   out/strata-extensions/{sidebar,home,soros,ubol}/  ->  out/strata-extensions.zip
# uBlock Origin Lite comes from its official GitHub releases (uBlockOrigin/uBOL-home).
# Needs node/npm, curl, unzip, zip, and gh (for the uBOL release lookup).
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
out="$root/out/strata-extensions"
rm -rf "$out" "$root/out/strata-extensions.zip"
mkdir -p "$out"

versions=()
for name in sidebar home soros; do
  (cd "$root/extensions/$name" && npm ci --silent && npm run -s build)
  cp -r "$root/extensions/$name/dist" "$out/$name"
  versions+=("$name $(node -p "require('$root/extensions/$name/static/manifest.json').version")")
done

# uBlock Origin Lite: the Chromium build from the latest uBOL-home release.
tag="${UBOL_TAG:-$(gh api repos/uBlockOrigin/uBOL-home/releases/latest --jq .tag_name)}"
asset="$(gh api "repos/uBlockOrigin/uBOL-home/releases/tags/$tag" --jq '.assets[].name' | grep -E 'chromium.*\.zip$' | head -n1)"
if [ -z "$asset" ]; then
  echo "No Chromium zip in uBOL-home release $tag" >&2
  exit 1
fi
tmp="$(mktemp -d)"
curl -fsSL -o "$tmp/ubol.zip" "https://github.com/uBlockOrigin/uBOL-home/releases/download/$tag/$asset"
unzip -q "$tmp/ubol.zip" -d "$tmp/ubol"
# The zip may hold the extension at its root or inside one folder.
manifest="$(find "$tmp/ubol" -maxdepth 2 -name manifest.json | head -n1)"
cp -r "$(dirname "$manifest")" "$out/ubol"
rm -rf "$tmp"
versions+=("ubol $tag ($asset)")

# Strata app icons for the installers (shortcuts, desktop entry). Not an extension: no manifest.
mkdir -p "$out/icons"
cp "$root"/design/icons/strata-{16,24,32,48,64,128,256,512}.png "$root/design/icons/strata.ico" "$root/design/icons/strata-512.svg" "$out/icons/"

printf '%s\n' "${versions[@]}" > "$out/VERSIONS.txt"
(cd "$out" && zip -qr ../strata-extensions.zip .)
echo "Built $root/out/strata-extensions.zip:"
cat "$out/VERSIONS.txt"
