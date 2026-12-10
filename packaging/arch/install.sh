#!/usr/bin/env bash
# Download the latest Strata release and its bundled extensions, and install or
# upgrade them with pacman. Run it again to pick up new extension versions.
# Needs the GitHub CLI (gh) signed in if the repo is private.
set -euo pipefail
cd "$(dirname "$0")"
repo="OliverCastleton/strata"
tag="$(gh release view --repo "$repo" --json tagName -q .tagName)"
version="${tag#v}"
rm -f strata-*-x86_64-linux.tar.xz
gh release download "$tag" --repo "$repo" --pattern "strata-${version}-x86_64-linux.tar.xz"
gh release download "$tag" --repo "$repo" --pattern SHA256SUMS --output - | grep x86_64-linux | sha256sum -c -
# The bundled extensions are released separately, so they can update without a browser rebuild.
rm -f strata-extensions.zip
gh release download extensions-latest --repo "$repo" --pattern strata-extensions.zip
gh release download extensions-latest --repo "$repo" --pattern SHA256SUMS --output - | sha256sum -c -
# pkgver can't contain '-', so 158.0.8127.107-r12 becomes 158.0.8127.107_r12.
sed -i "s/^pkgver=.*/pkgver=${version//-/_}/" PKGBUILD
makepkg -sif --noconfirm

# On Omarchy: refresh a running Strata when the theme changes (see omarchy-theme-hook).
if [ -d "$HOME/.config/omarchy" ]; then
  mkdir -p "$HOME/.config/omarchy/hooks/theme-set.d"
  ln -sf /opt/strata/omarchy-theme-hook "$HOME/.config/omarchy/hooks/theme-set.d/strata"
fi
