# Run the extensions' end-to-end tests (extensions/e2e) against the browser built on this machine, as
# scripts/test_release.sh does on Linux. The tests run headless, so they also work over SSH; the
# windowed ones (real shortcuts, the hosted sidebar's hover) need xdotool on Linux and skip here.
#
#   powershell -ExecutionPolicy Bypass -File scripts\laptop\test.ps1                 # every test
#   powershell -ExecutionPolicy Bypass -File scripts\laptop\test.ps1 strata-build    # Playwright arguments
#
# -Binary picks another chrome.exe (default: the last build.ps1 output). Works in Windows PowerShell 5.1
# and PowerShell 7. Needs Node.js (setup.ps1 installs it).
param(
  [string]$BuildDir = 'C:\sb',
  [string]$Binary = '',
  [Parameter(ValueFromRemainingArguments = $true)][string[]]$PlaywrightArgs = @()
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
if (-not $Binary) { $Binary = Join-Path $BuildDir 'ucw\build\src\out\Default\chrome.exe' }
if (-not (Test-Path $Binary)) { throw "No browser at ${Binary}: run build.ps1 first, or pass -Binary" }
Say "Browser: $Binary"

# Strata's own extensions, built from this checkout (uBlock Origin Lite and the Web Store add-on need no tests).
$ext = Join-Path $repo 'out\e2e-extensions'
if (Test-Path $ext) { Remove-Item $ext -Recurse -Force }
New-Item -ItemType Directory -Force -Path $ext | Out-Null
foreach ($name in 'sidebar', 'home', 'soros') {
  $dir = Join-Path $repo "extensions\$name"
  Push-Location $dir
  try {
    if (-not (Test-Path 'node_modules')) { Run npm.cmd ci --silent }
    Run npm.cmd run -s build
  } finally { Pop-Location }
  Copy-Item (Join-Path $dir 'dist') (Join-Path $ext $name) -Recurse
}
Copy-Item (Join-Path $repo 'extensions\pip') (Join-Path $ext 'pip') -Recurse

$e2e = Join-Path $repo 'extensions\e2e'
Push-Location $e2e
try {
  if (-not (Test-Path 'node_modules')) { Run npm.cmd ci --silent }
  $env:CHROMIUM_PATH = $Binary
  $env:STRATA_EXTENSIONS = $ext
  Say "Playwright $($PlaywrightArgs -join ' ')"
  & npx.cmd playwright test @PlaywrightArgs
  $code = $LASTEXITCODE
} finally {
  Pop-Location
  Remove-Item Env:CHROMIUM_PATH, Env:STRATA_EXTENSIONS -ErrorAction SilentlyContinue
}
if ($code -ne 0) { throw "Some tests failed (exit code $code)" }
Say 'All tests passed'
