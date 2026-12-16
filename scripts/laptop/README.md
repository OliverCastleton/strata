# Building Strata on a Windows 11 machine

CI builds every release, but a Windows build there takes more than a day of chained jobs, which is too
slow for working on C++ patches. A local machine builds the first time in several hours and afterwards
recompiles only what a patch changes (minutes). These scripts set that up. Releases still come from CI.

What the machine needs: Windows 11 x64, 16 GB RAM (32 GB is better), 8+ cores, about 150 GB free on a
fast SSD.

## Once

In an elevated PowerShell (Run as administrator):

```powershell
winget install --id Git.Git --exact
git clone https://github.com/OliverCastleton/strata.git C:\strata
cd C:\strata
powershell -ExecutionPolicy Bypass -File scripts\laptop\setup.ps1 -EnableSsh
```

`setup.ps1` installs Visual Studio 2022 (C++ workload), Windows SDK 10.0.28000.0, Python 3.12 with the
modules upstream needs, 7-Zip and Node, turns on long paths, and keeps Windows Defender out of the build
folder (`C:\sb`). `-EnableSsh` starts the OpenSSH server. It prints a warning for anything left
to do by hand, such as turning off the Store's python aliases. Run it again until it prints no warnings.

### Remote access for a build agent

1. Put the agent's public key (one line, `ssh-ed25519 ...`) in `C:\ProgramData\ssh\administrators_authorized_keys`
   if the Windows account is an administrator (otherwise in `C:\Users\<you>\.ssh\authorized_keys`), then:
   ```powershell
   icacls C:\ProgramData\ssh\administrators_authorized_keys /inheritance:r /grant "Administrators:F" /grant "SYSTEM:F"
   ```
2. Give the agent the machine's address and the Windows user name. Turn off sleep while plugged in
   (Settings > System > Power), or long builds stop overnight.

## Build

```powershell
cd C:\strata
git pull
powershell -ExecutionPolicy Bypass -File scripts\laptop\build.ps1 -Install
```

- **First run** (or after a Chromium update changes `upstream/windows`): copies the platform repo to
  `C:\sb\ucw`, applies Strata's patches and flags, downloads Chromium and compiles all of it. This takes
  many hours. The download cache is kept for the next fresh build.
- **Later runs**: put the built tree onto the current patches and recompile only what changed.
- The zip and installer go to `C:\sb\out\strata-<chromium>-local-<commit>-windows-x64*.{zip,exe}`.
  `-Install` runs the installer. For the bundled extensions, run `packaging\windows\update.ps1 -ExtensionsOnly`.
- `-Jobs 4` limits parallel compiles if the machine runs out of memory. `-Fresh` starts over, and a
  change to `flags.strata.gn` needs it. `-NoPackage` skips the zip and installer.
- If the first build fails while compiling, fix the patch (below) and run `build.ps1` again. It continues
  from where it stopped instead of starting over.
- `scripts\laptop\test.ps1` then runs the extensions' end-to-end tests headless against that build
  (`out\Default\chrome.exe`), also over SSH. Arguments go to Playwright (`test.ps1 strata-build`). The
  windowed tests need Linux (xdotool) and skip.

## Working on a C++ patch

`scripts/strata_dev.py` keeps a small git repository beside the source tree (`C:\sb\ucw\build\strata-dev.git`).
It tracks only the files Strata patches: `base` is the file as ungoogled-chromium left it, then there is
one commit per patch. `build.ps1` sets it up after the first build.

```powershell
$env:STRATA_SRC = 'C:\sb\ucw\build\src'
python3 scripts\strata_dev.py track chrome\browser\ui\views\frame\browser_view.cc   # before editing a file no patch touches yet
# ...edit files under C:\sb\ucw\build\src...
cd C:\sb\ucw\build\src; third_party\ninja\ninja.exe -C out\Default chrome; out\Default\chrome.exe --user-data-dir=C:\sb\profile
cd C:\strata
python3 scripts\strata_dev.py commit strata/sidebar/host-sidebar.patch --new chrome\browser\ui\views\strata\host.cc
python3 scripts\strata_dev.py export     # writes patches\... and patches\series in C:\strata
python3 scripts\check_patches.py
```

`commit` folds the changes into that patch's commit; a name not in the series becomes a new patch at the end.
`--new` lists files the patch creates. `status` shows where things stand. After `git pull`,
`build.ps1` runs `sync`, which moves the tree onto the new patches and rewrites only files that differ.

Patches are applied before ungoogled-chromium replaces Google domains in the tree, so `export` warns if a
changed line contains a replaced domain (`*.qjz9zk`): write the original domain in the patch instead.

The C:\strata clone is a build copy. Exported patches are committed from the agent's own worktree,
not here. A build agent copies its patches over (`scp -r patches <host>:C:/strata/`), builds, and
copies exported ones back.

### Building a branch that is not on GitHub yet

Patches that have never been compiled wait on an agent's local branch, so a broken one never starts a
day-long CI build. The agent sends such a branch as a git bundle, and the build copy checks it out:

```sh
# on the agent's machine
git bundle create first-build.bundle origin/main..a1/first-build
scp first-build.bundle <host>:C:/strata/
```
```powershell
cd C:\strata
git fetch first-build.bundle a1/first-build:a1/first-build
git checkout a1/first-build
powershell -ExecutionPolicy Bypass -File scripts\laptop\build.ps1
```

When it builds and works, the agent lands the branch and the build copy goes back to `main`.

## Omarchy (Linux)

CI builds the Linux release. Most of Strata's C++ is shared, so patches tried on Windows usually
build on Linux too. If a Linux-only problem needs a local build, the same machine can run upstream's
portablelinux build inside WSL2 (Ubuntu): `wsl --install`, then follow `upstream/linux/README.md`
with `scripts/overlay.py linux` applied first.
