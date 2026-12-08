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
# uBOL's release zip has no "key", so Chromium would derive its id from the install
# folder. Pin it with a Strata key (id ajoibhlkgbpidobfedbbdddbicmeialo) so its
# settings stay put whatever folder it is installed in.
UBOL_KEY="MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAsvuOlG+f8Aq9W7PGOc6o3onb6nXTCkiMdeQgBm+P1tVc4dluGfJ7g4+ciYJddSqwp+QJ18mYaXjvwWNduNuJWn6hG98/v/NnL/qRWL+tHgju5wZZ5AFTriy/ZRz17tGrNWZa96NIjirGZPo1CqA853/Up3+goXjbELyhhxd5Is2khbW+zMVwwzN2d7+XJCiCjWYOrBmWyWZNLg5gYmIuMuXRKCXgKZuYWdtab15DpUFH8Nk0fu4s9XSSsMzUycQzpM8reURMxvWENgcEzBtPLj1jeFHWcdudgw51UUriWoIfCvJrNtTDySQtmaINkpgQNKxQYq7mOzFrRhktBUZMowIDAQAB" node -e '
  const fs = require("fs"), f = process.argv[1];
  const m = JSON.parse(fs.readFileSync(f, "utf8"));
  m.key = process.env.UBOL_KEY;
  fs.writeFileSync(f, JSON.stringify(m, null, 2) + "\n");
' "$out/ubol/manifest.json"
rm -rf "$tmp"
versions+=("ubol $tag ($asset)")

# Strata app icons for the installers (shortcuts, desktop entry). Not an extension: no manifest.
mkdir -p "$out/icons"
cp "$root"/design/icons/strata-{16,24,32,48,64,128,256,512}.png "$root/design/icons/strata.ico" "$root/design/icons/strata-512.svg" "$out/icons/"

printf '%s\n' "${versions[@]}" > "$out/VERSIONS.txt"
(cd "$out" && zip -qr ../strata-extensions.zip .)
echo "Built $root/out/strata-extensions.zip:"
cat "$out/VERSIONS.txt"
