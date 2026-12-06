#!/bin/sh
# Launcher: native Wayland under Hyprland, X11 elsewhere. The window class
# "strata" can be used in Hyprland window rules.
export CHROME_DESKTOP=strata.desktop
exec /opt/strata/chrome --ozone-platform-hint=auto --class=strata "$@"
