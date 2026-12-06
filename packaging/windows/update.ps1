# Download the latest Strata release and run its installer (per-user install,
# no admin needed). Needs the GitHub CLI (gh) signed in if the repo is private.
$ErrorActionPreference = 'Stop'
$repo = 'OliverCastleton/strata'
$tag = gh release view --repo $repo --json tagName -q .tagName
$dir = Join-Path $env:TEMP "strata-$tag"
New-Item -ItemType Directory -Force -Path $dir | Out-Null
gh release download $tag --repo $repo --pattern '*windows-x64-installer.exe' --dir $dir --clobber
$installer = Get-ChildItem $dir -Filter '*installer.exe' | Select-Object -First 1
Write-Host "Installing Strata $tag"
Start-Process -FilePath $installer.FullName -Wait
