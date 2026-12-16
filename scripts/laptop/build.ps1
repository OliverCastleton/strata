# Build Strata for Windows on this machine, the same way the CI build does, but
# incremental: the first build takes many hours, later ones only recompile what
# Strata's patches change.
#   powershell -ExecutionPolicy Bypass -File scripts\laptop\build.ps1 [-BuildDir C:\sb] [-Jobs N] [-Fresh] [-Install] [-NoPackage]
#
# - No build yet, or the pinned upstream/windows changed (a Chromium update), or -Fresh:
#   copies upstream/windows to <BuildDir>\ucw, overlays Strata's patches and flags
#   (scripts/overlay.py) and runs upstream's build.py: download, prune, patch, compile.
#   The download cache is kept between fresh builds.
# - Otherwise: brings the built tree onto this repo's current patches
#   (scripts/strata_dev.py sync, which rewrites only the files that differ) and runs ninja.
# Then packages a zip and an installer into <BuildDir>\out (skip with -NoPackage)
# and, with -Install, runs the installer (per-user, like a release).
# Works in Windows PowerShell 5.1 and PowerShell 7. Run setup.ps1 once first.
param(
  [string]$BuildDir = 'C:\sb',
  [int]$Jobs = 0,
  [switch]$Fresh,
  [switch]$Install,
  [switch]$NoPackage
)
$ErrorActionPreference = 'Stop'
function Say($msg) { Write-Host "==> $msg" -ForegroundColor Cyan }
function Run($exe) {
  # Runs a native command with the remaining arguments and stops on failure.
  $rest = $args
  & $exe @rest
  if ($LASTEXITCODE -ne 0) { throw "$exe $($rest -join ' ') failed with exit code $LASTEXITCODE" }
}

$repo = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$ucw = Join-Path $BuildDir 'ucw'
$src = Join-Path $ucw 'build\src'
$stamp = Join-Path $BuildDir 'prepared-upstream.txt'
$cache = Join-Path $BuildDir 'download_cache'
$dev = Join-Path $repo 'scripts\strata_dev.py'
$started = Get-Date

Run git -C $repo submodule update --init --recursive upstream/windows
$upstream = (git -C $repo rev-parse HEAD:upstream/windows).Trim()
$chromium = (Get-Content (Join-Path $repo 'upstream\windows\ungoogled-chromium\chromium_version.txt')).Trim()
$prepared = (Test-Path $stamp) -and (Test-Path (Join-Path $src 'out\Default\gn.exe'))
if ($prepared -and ((Get-Content $stamp).Trim() -ne $upstream)) {
  Say "upstream/windows moved (now Chromium $chromium): starting a fresh build"
  $prepared = $false
}

New-Item -ItemType Directory -Force -Path $BuildDir | Out-Null
if ($Fresh -or -not $prepared) {
  if (Test-Path $ucw) {
    $oldCache = Join-Path $ucw 'build\download_cache'
    if (Test-Path $oldCache) {
      if (Test-Path $cache) { Remove-Item $cache -Recurse -Force }
      Move-Item $oldCache $cache
    }
    Say "Removing the old build tree $ucw (this takes a while)"
    Remove-Item $ucw -Recurse -Force
  }
  if (Test-Path $stamp) { Remove-Item $stamp -Force }
  Say "Copying upstream/windows to $ucw"
  robocopy (Join-Path $repo 'upstream\windows') $ucw /E /NFL /NDL /NJH /NJS /NP | Out-Null
  if ($LASTEXITCODE -ge 8) { throw "robocopy failed ($LASTEXITCODE)" }
  Run python3 (Join-Path $repo 'scripts\overlay.py') windows $ucw
  if (Test-Path $cache) {
    New-Item -ItemType Directory -Force -Path (Join-Path $ucw 'build') | Out-Null
    Move-Item $cache (Join-Path $ucw 'build\download_cache')
  }
  Say "Full build of Strata on Chromium $chromium (many hours; ninja output follows)"
  Push-Location $ucw
  try {
    $buildArgs = @('build.py')
    if ($Jobs -gt 0) { $buildArgs += @('-j', "$Jobs") }
    & python3 @buildArgs
    $code = $LASTEXITCODE
  } finally { Pop-Location }
  # Once gn and the Rust tools exist, preparation is done: a compile error (in a Strata
  # patch, most likely) is then fixed with the fast path below, not a fresh build.
  if ((Test-Path (Join-Path $src 'out\Default\gn.exe')) -and
      (Test-Path (Join-Path $src 'third_party\rust-toolchain\crubit\bin\cc_bindings_from_rs.exe'))) {
    Set-Content -Path $stamp -Value $upstream
    if (-not (Test-Path (Join-Path $ucw 'build\strata-dev.git'))) { Run python3 $dev --src $src init }
  }
  if ($code -ne 0) {
    throw "build.py failed ($code). If it failed while compiling, fix the patch (scripts\laptop\README.md) and run build.ps1 again; it will not start over."
  }
} else {
  Say "Incremental build on Chromium $chromium"
  if (-not (Test-Path (Join-Path $ucw 'build\strata-dev.git'))) { Run python3 $dev --src $src init }
  Run python3 $dev --src $src sync
  # A fresh build copies Strata's logo after the patches (overlay.py); keep it current here too.
  Run python3 (Join-Path $repo 'scripts\brand_icons.py') install $src
  # overlay.py also appends flags.strata.gn; a flags change needs a fresh build.
  Push-Location $src
  try {
    $ninja = @('-C', 'out\Default', 'chrome', 'chromedriver', 'mini_installer')
    if ($Jobs -gt 0) { $ninja = @('-j', "$Jobs") + $ninja }
    Run 'third_party\ninja\ninja.exe' @ninja
  } finally { Pop-Location }
}

if (-not $NoPackage) {
  Say 'Packaging'
  Push-Location $ucw
  try { Run python3 package.py } finally { Pop-Location }
  $out = Join-Path $BuildDir 'out'
  New-Item -ItemType Directory -Force -Path $out | Out-Null
  $rev = (git -C $repo rev-parse --short HEAD).Trim()
  $version = "$chromium-local-$rev"
  $zip = Get-ChildItem (Join-Path $ucw 'build') -Filter '*_windows_x64.zip' | Sort-Object LastWriteTime | Select-Object -Last 1
  $exe = Get-ChildItem (Join-Path $ucw 'build') -Filter '*_installer_x64.exe' | Sort-Object LastWriteTime | Select-Object -Last 1
  if (-not $zip -or -not $exe) { throw 'package.py did not produce the zip and installer' }
  $zipOut = Join-Path $out "strata-$version-windows-x64.zip"
  $exeOut = Join-Path $out "strata-$version-windows-x64-installer.exe"
  Copy-Item $zip.FullName $zipOut -Force
  Copy-Item $exe.FullName $exeOut -Force
  Say "Built $zipOut"
  Say "Built $exeOut"
  if ($Install) {
    Say 'Running the installer'
    Start-Process -FilePath $exeOut -Wait
    Say 'Installed. For the bundled extensions run packaging\windows\update.ps1 -ExtensionsOnly'
  }
}
Say ("Done in {0:hh\:mm\:ss}" -f ((Get-Date) - $started))
