#!/usr/bin/env bash
# Download the latest Strata release and install or upgrade it with pacman.
# Needs the GitHub CLI (gh) signed in if the repo is private.
set -euo pipefail
cd "$(dirname "$0")"
repo="OliverCastleton/strata"
tag="$(gh release view --repo "$repo" --json tagName -q .tagName)"
version="${tag#v}"
rm -f strata-*-x86_64-linux.tar.xz
gh release download "$tag" --repo "$repo" --pattern "strata-${version}-x86_64-linux.tar.xz"
gh release download "$tag" --repo "$repo" --pattern SHA256SUMS --output - | grep x86_64-linux | sha256sum -c -
# pkgver can't contain '-', so 158.0.8127.107-r12 becomes 158.0.8127.107_r12.
sed -i "s/^pkgver=.*/pkgver=${version//-/_}/" PKGBUILD
makepkg -si --noconfirm
