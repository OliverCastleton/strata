# Strata

A fast, Google-free personal browser for Windows 11 and Omarchy (Arch + Hyprland),
built on [ungoogled-chromium](https://github.com/ungoogled-software/ungoogled-chromium).
macOS and Android come later.

Spec and plan: [Strata browser: spec and plan](https://claude.ai/artifact/FW4mQ1JmikhDXSPXwXAnZ1).

## How it's built

This repo holds no Chromium source. It pins ungoogled-chromium's platform repos as
submodules and layers Strata's changes on top:

| Path | What it is |
| --- | --- |
| `upstream/windows`, `upstream/linux` | ungoogled-chromium-windows and ungoogled-chromium-portablelinux, pinned to the same Chromium version |
| `patches/series`, `patches/strata/` | Strata's C++ patches, applied after ungoogled-chromium's own |
| `flags.strata.gn` | Extra GN build args |
| `scripts/overlay.py` | Copies the patches and flags into a platform repo before a build |
| `tests/` | Fast checks: every patch applies to pristine copies of the files it touches |
| `packaging/` | Omarchy PKGBUILD and launcher, Windows update script |
| `extensions/sidebar/` | The vertical tab sidebar (nested groups, renamed tabs, saved groups), usable today as a Chromium extension |

Most Strata features (the tab sidebar, workspaces, the Soros extension) will live in
web code and bundled extensions, so the C++ patch set stays small.

The C++ patches (`patches/series`):

- **branding**: the browser is called Strata and keeps its data in `~/.config/strata`
  (Linux) and `%LOCALAPPDATA%\Strata` (Windows), separate from any Chromium install.
- **defaults**: Chromium's own vertical tabs are on, collapsed to icons and expanding on
  hover (right-click the tab strip to switch back to horizontal tabs), and DuckDuckGo is the
  default search engine. They only change defaults, so settings you change still stick.

## Automatic builds

- **check** runs on every push and PR in under a minute.
- **build** runs when `upstream/`, `patches/` or the flags change on `main`, or by hand
  (Actions > build > Run workflow). It builds Windows and Linux as chains of jobs,
  because free runners stop a job after 6 hours, and publishes a GitHub release.
  A full build takes roughly 10 to 20 hours of runner time per platform, which is
  free on a public repo.
- **upstream-update** checks daily for a new ungoogled-chromium release on both
  platforms and opens a PR that bumps the submodules. Merging it starts a build.
  It needs Settings > Actions > General > "Allow GitHub Actions to create and approve
  pull requests" turned on.

## Installing

**Omarchy / Arch:** `packaging/arch/install.sh` downloads the latest release and the bundled
extensions and installs them with pacman. Run it again to update. Launch with `strata`.

**Windows:** run `packaging/windows/update.ps1` (add `-ExtensionsOnly` to update just the
extensions). The installer from the release alone gives the browser without the extensions.

### Bundled extensions

Strata ships with Strata Sidebar, Strata Home (new tab page), Soros for Strata, Strata
Picture-in-Picture (toolbar button, Alt+P), uBlock Origin Lite and Chromium Web Store (adds
"Add to Chromium" to the Chrome Web Store; the launchers pass
`--extension-mime-request-handling=always-prompt-for-install` so it can install). `.github/workflows/extensions.yml` builds them (`scripts/bundle_extensions.sh`,
uBlock Origin Lite from its official releases) into `strata-extensions.zip` on the
`extensions-latest` release, weekly and whenever an extension changes, so they update without a
browser rebuild. The launcher (`strata` on Linux; the shortcuts and link handlers that
`update.ps1` sets up on Windows) starts Strata with `--load-extension` for each of them.
Their IDs are fixed by the `key` in each manifest, so settings survive updates:

| Extension | ID |
|---|---|
| Strata Sidebar | `dbfeglhhacjlleaobblehlgidplpjdfg` |
| Strata Home | `hbmmfcklpgpdbfknjhgileofcmefanhp` |
| Soros for Strata | `hecgimlechlkknoemokhdjidaajaddia` |
| Strata Picture-in-Picture | `phmhflkkkkhmapogjjdecdkcpicbmklp` |
| Chromium Web Store | `cfapkdmfmeodanleikbgmkkecmeedkkk` (Strata's own key, added by `bundle_extensions.sh`) |
| uBlock Origin Lite | `ajoibhlkgbpidobfedbbdddbicmeialo` (Strata's own key, added by `bundle_extensions.sh`) |

## Building locally

On Windows 11, `scripts/laptop/` sets up the machine, builds the way CI does, and keeps the built
tree for quick rebuilds while working on C++ patches (`scripts/strata_dev.py`). See
[scripts/laptop/README.md](scripts/laptop/README.md).

Otherwise follow the platform repo's own instructions inside `upstream/windows` or `upstream/linux`,
after running `python3 scripts/overlay.py <windows|linux> upstream/<platform>`.
A first build needs about 150 GB of disk and several hours; later builds are incremental.

## Updating a patch

1. Edit the file in a Chromium checkout and regenerate the patch with `git diff`
   (paths `a/...` and `b/...`), or edit the fixtures in `tests/fixtures/src`.
2. List new patches in `patches/series`.
3. Run `python3 scripts/check_patches.py && python3 -m pytest -q tests`.
