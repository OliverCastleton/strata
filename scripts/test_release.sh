#!/usr/bin/env bash
# Run the extensions' end-to-end tests (extensions/e2e) in a real Strata release for Linux: the browser
# from GitHub, the extensions from this checkout. Tests that need Strata's patches (strata-build.spec.ts)
# only run here, not in CI's plain Chromium. Headless, so it works on a server.
#
#   scripts/test_release.sh                      # latest release
#   scripts/test_release.sh v159.0.8154.58-r9    # a given release
#   scripts/test_release.sh --binary /path/to/chrome   # a build of your own
#   any further arguments go to Playwright, e.g. scripts/test_release.sh -- strata-build
#
# Downloads go to ${XDG_CACHE_HOME:-~/.cache}/strata-releases/<tag>/ and are checked against the release's
# SHA256SUMS. The extensions are built into out/e2e-extensions/ (Strata's own; uBlock Origin Lite and the
# Web Store add-on are left out: they need no tests here). Needs curl, tar, node/npm, python3; for the
# windowed tests (keyboard shortcuts) also Xvfb and xdotool (Debian: xvfb xdotool), or a display.
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
repo="OliverCastleton/strata"

tag="" binary=""
while [ $# -gt 0 ]; do
  case "$1" in
    --binary) binary="$2"; shift 2 ;;
    --) shift; break ;;
    v*) tag="$1"; shift ;;
    *) break ;;
  esac
done

if [ -z "$binary" ]; then
  if [ -z "$tag" ]; then
    tag="$(curl -fsSL "https://api.github.com/repos/$repo/releases?per_page=20" | python3 -c '
import json, sys
for r in json.load(sys.stdin):
    if r["tag_name"].startswith("v") and not r["draft"] and not r["prerelease"]:
        print(r["tag_name"]); break')"
    [ -n "$tag" ] || { echo "No release found" >&2; exit 1; }
  fi
  cache="${XDG_CACHE_HOME:-$HOME/.cache}/strata-releases/$tag"
  mkdir -p "$cache"
  base="https://github.com/$repo/releases/download/$tag"
  curl -fsSL -o "$cache/SHA256SUMS" "$base/SHA256SUMS"
  asset="$(awk '/x86_64-linux\.tar\.xz$/ {print $2}' "$cache/SHA256SUMS" | tr -d '*')"
  [ -n "$asset" ] || { echo "Release $tag has no Linux build" >&2; exit 1; }
  if ! (cd "$cache" && grep " \*\?$asset\$" SHA256SUMS | sha256sum -c --status - 2>/dev/null); then
    echo "Downloading $asset"
    curl -fL --progress-bar -o "$cache/$asset" "$base/$asset"
    (cd "$cache" && grep " \*\?$asset\$" SHA256SUMS | sha256sum -c -)
  fi
  if [ ! -d "$cache/browser" ]; then
    mkdir -p "$cache/unpack"
    tar -xJf "$cache/$asset" -C "$cache/unpack"
    mv "$cache/unpack/"* "$cache/browser"
    rmdir "$cache/unpack"
  fi
  binary="$cache/browser/chrome"
fi
[ -x "$binary" ] || { echo "No browser at $binary" >&2; exit 1; }
echo "Browser: $("$binary" --version 2>/dev/null || echo "$binary")"

ext="$root/out/e2e-extensions"
rm -rf "$ext"
mkdir -p "$ext"
for name in sidebar home soros; do
  (cd "$root/extensions/$name" && { [ -d node_modules ] || npm ci --silent; } && npm run -s build)
  cp -r "$root/extensions/$name/dist" "$ext/$name"
done
cp -r "$root/extensions/pip" "$ext/pip"

# The windowed tests (shortcuts) need a display and xdotool: start a virtual display if there is none.
xvfb_pid=""
if [ -z "${DISPLAY:-}" ] && command -v Xvfb >/dev/null && command -v xdotool >/dev/null; then
  for n in $(seq 90 120); do
    [ -e "/tmp/.X11-unix/X$n" ] || [ -e "/tmp/.X$n-lock" ] || { display=":$n"; break; }
  done
  Xvfb "$display" -screen 0 1440x900x24 -nolisten tcp >/dev/null 2>&1 &
  xvfb_pid=$!
  trap 'kill "$xvfb_pid" 2>/dev/null' EXIT
  export DISPLAY="$display"
  sleep 1
fi
[ -n "${DISPLAY:-}" ] || echo "No display (install xvfb and xdotool): the windowed tests will skip."

cd "$root/extensions/e2e"
[ -d node_modules ] || npm ci --silent
CHROMIUM_PATH="$binary" STRATA_EXTENSIONS="$ext" npx playwright test "$@"
