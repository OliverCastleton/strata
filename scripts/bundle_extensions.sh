#!/usr/bin/env bash
# Build the extensions Strata ships with into one folder per extension and zip them:
#   out/strata-extensions/{sidebar,home,soros,pip,ubol,webstore}/  ->  out/strata-extensions.zip
# uBlock Origin Lite comes from its official GitHub releases (uBlockOrigin/uBOL-home),
# Chromium Web Store (installs from the Chrome Web Store) from NeverDecaf/chromium-web-store.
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

# Picture-in-picture: plain files, no build step.
cp -r "$root/extensions/pip" "$out/pip"
versions+=("pip $(node -p "require('$root/extensions/pip/manifest.json').version")")

# Pin an id on a third-party extension that ships without a "key", so Chromium does
# not derive it from the install folder and its settings stay put.
pin_key() {
  KEY="$2" node -e '
    const fs = require("fs"), f = process.argv[1];
    const m = JSON.parse(fs.readFileSync(f, "utf8"));
    m.key = process.env.KEY;
    delete m.update_url;
    fs.writeFileSync(f, JSON.stringify(m, null, 2) + "\n");
  ' "$1/manifest.json"
}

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
# Strata key: id ajoibhlkgbpidobfedbbdddbicmeialo.
pin_key "$out/ubol" "MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAsvuOlG+f8Aq9W7PGOc6o3onb6nXTCkiMdeQgBm+P1tVc4dluGfJ7g4+ciYJddSqwp+QJ18mYaXjvwWNduNuJWn6hG98/v/NnL/qRWL+tHgju5wZZ5AFTriy/ZRz17tGrNWZa96NIjirGZPo1CqA853/Up3+goXjbELyhhxd5Is2khbW+zMVwwzN2d7+XJCiCjWYOrBmWyWZNLg5gYmIuMuXRKCXgKZuYWdtab15DpUFH8Nk0fu4s9XSSsMzUycQzpM8reURMxvWENgcEzBtPLj1jeFHWcdudgw51UUriWoIfCvJrNtTDySQtmaINkpgQNKxQYq7mOzFrRhktBUZMowIDAQAB"
rm -rf "$tmp"
versions+=("ubol $tag ($asset)")

# Chromium Web Store: adds "Add to Chromium" to the Chrome Web Store and keeps those
# extensions updated (the launchers pass --extension-mime-request-handling).
cws_tag="${CWS_TAG:-$(gh api repos/NeverDecaf/chromium-web-store/releases/latest --jq .tag_name)}"
cws_asset="$(gh api "repos/NeverDecaf/chromium-web-store/releases/tags/$cws_tag" --jq '.assets[].name' | grep -E '\.crx$' | head -n1)"
if [ -z "$cws_asset" ]; then
  echo "No .crx in chromium-web-store release $cws_tag" >&2
  exit 1
fi
tmp="$(mktemp -d)"
curl -fsSL -o "$tmp/cws.crx" "https://github.com/NeverDecaf/chromium-web-store/releases/download/$cws_tag/${cws_asset// /%20}"
# A .crx is a zip with a header in front; unzip skips the header but exits 1 to warn.
unzip -q "$tmp/cws.crx" -d "$out/webstore" || [ -f "$out/webstore/manifest.json" ]
rm -rf "$tmp"
# Strata key: id cfapkdmfmeodanleikbgmkkecmeedkkk. Its update_url is dropped: Strata updates it with the bundle.
pin_key "$out/webstore" "MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAwIyZQ361vJ32UlJtLlXOJ/RvQl9zIVvvElYRh58ITMiBzCY5ogbuhZtg4EJiSvaAZKg5OB+uOCzPX5GeVupNYQQcziE8JmZC+/jBUxa9MyCZbppstJKA3F/O0r3iIrCFdH9f8bPnoJg7mI3K1WbEE4xpkGa8gHTuVZ/4rIocHerDxTII+9Q3Peu/FeTP9nXbel0evsrXL+lDP2Hj6c8MBshgzv1h7hU/mbn/K4BJubVV5KUxxLmZ2280whR10b9X7EXstqsyFrA9PUDdoFjTwyUXKTMWKHTCwmbbeYcOAg9hjtBfDK7+P7kkJxS1YKJvcvwhDC/3AhBriVqMCwx6HwIDAQAB"
versions+=("webstore $cws_tag ($cws_asset)")

# Strata app icons for the installers (shortcuts, desktop entry). Not an extension: no manifest.
mkdir -p "$out/icons"
cp "$root"/design/icons/strata-{16,24,32,48,64,128,256,512}.png "$root/design/icons/strata.ico" "$root/design/icons/strata-512.svg" "$out/icons/"

printf '%s\n' "${versions[@]}" > "$out/VERSIONS.txt"
(cd "$out" && zip -qr ../strata-extensions.zip .)
echo "Built $root/out/strata-extensions.zip:"
cat "$out/VERSIONS.txt"
