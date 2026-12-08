#!/bin/sh
# Launcher: native Wayland under Hyprland, X11 elsewhere. The window class
# "strata" can be used in Hyprland window rules.
#
# Loads the bundled extensions in /opt/strata/extensions (Sidebar, Home,
# Soros for Strata, Picture-in-Picture, uBlock Origin Lite, Chromium Web Store), and
# lets Chromium Web Store install .crx files. Extra flags, one per line, can go in
# ~/.config/strata-flags.conf (lines starting with # are ignored).
export CHROME_DESKTOP=strata.desktop

exts=""
for d in /opt/strata/extensions/*/; do
  [ -f "${d}manifest.json" ] || continue
  exts="${exts:+$exts,}${d%/}"
done

conf="${XDG_CONFIG_HOME:-$HOME/.config}/strata-flags.conf"
if [ -f "$conf" ]; then
  # shellcheck disable=SC2046
  set -- $(grep -v '^[[:space:]]*#' "$conf") "$@"
fi

exec /opt/strata/chrome --ozone-platform-hint=auto --class=strata \
  --extension-mime-request-handling=always-prompt-for-install \
  ${exts:+"--load-extension=$exts"} "$@"
