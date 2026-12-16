# Download the latest Strata release and run its installer (per-user install,
# no admin needed), then install the bundled extensions (Sidebar, Home, Soros
# for Strata, uBlock Origin Lite) and make every way of starting Strata load
# them. Run it again to update the browser or just the extensions.
# Needs the GitHub CLI (gh); signed in if the repo is private.
param([switch]$ExtensionsOnly)
$ErrorActionPreference = 'Stop'
$repo = 'OliverCastleton/strata'
$root = Join-Path $env:LOCALAPPDATA 'Strata'
$exe = Join-Path $root 'Application\chrome.exe'

if (-not $ExtensionsOnly) {
  $tag = gh release view --repo $repo --json tagName -q .tagName
  $dir = Join-Path $env:TEMP "strata-$tag"
  New-Item -ItemType Directory -Force -Path $dir | Out-Null
  gh release download $tag --repo $repo --pattern '*windows-x64-installer.exe' --pattern 'SHA256SUMS' --dir $dir --clobber
  $installer = Get-ChildItem $dir -Filter '*installer.exe' | Select-Object -First 1
  if (-not $installer) { throw "Could not download the installer of $tag" }
  # Same check as the extensions below and install.sh on Linux: never run a damaged download.
  $line = Get-Content (Join-Path $dir 'SHA256SUMS') | Where-Object { $_ -match ('\s\*?' + [regex]::Escape($installer.Name) + '$') } | Select-Object -First 1
  if (-not $line) { throw "SHA256SUMS of $tag has no line for $($installer.Name)" }
  $want = ($line -split '\s+')[0].ToLower()
  if ((Get-FileHash $installer.FullName -Algorithm SHA256).Hash.ToLower() -ne $want) { throw "$($installer.Name) checksum mismatch" }
  Write-Host "Installing Strata $tag"
  Start-Process -FilePath $installer.FullName -Wait
}

# ---- bundled extensions
$dl = Join-Path $env:TEMP 'strata-extensions'
New-Item -ItemType Directory -Force -Path $dl | Out-Null
gh release download extensions-latest --repo $repo --pattern 'strata-extensions.zip' --pattern 'SHA256SUMS' --dir $dl --clobber
$zip = Join-Path $dl 'strata-extensions.zip'
$want = ((Get-Content (Join-Path $dl 'SHA256SUMS')) -split '\s+')[0].ToLower()
$got = (Get-FileHash $zip -Algorithm SHA256).Hash.ToLower()
if ($want -ne $got) { throw "strata-extensions.zip checksum mismatch" }
$extDir = Join-Path $root 'Extensions'
if (Test-Path $extDir) { Remove-Item $extDir -Recurse -Force }
Expand-Archive -Path $zip -DestinationPath $extDir
$list = (Get-ChildItem $extDir -Directory | Where-Object { Test-Path (Join-Path $_.FullName 'manifest.json') } |
  ForEach-Object { $_.FullName }) -join ','
# --extension-mime-request-handling lets the bundled Chromium Web Store install extensions.
$flag = "--extension-mime-request-handling=always-prompt-for-install --load-extension=`"$list`""
$ico = Join-Path $root 'strata.ico'
Copy-Item (Join-Path $extDir 'icons\strata.ico') $ico -Force
Write-Host "Bundled extensions: $((Get-Content (Join-Path $extDir 'VERSIONS.txt')) -join '; ')"

# Chromium loads command-line extensions only when started with the flag, so add it
# to the shortcuts and to the commands Windows uses to open links and files.
$strip = '\s*--(load-extension|extension-mime-request-handling)=("[^"]*"|\S+)'

$shell = New-Object -ComObject WScript.Shell
$places = @([Environment]::GetFolderPath('Desktop'), [Environment]::GetFolderPath('Programs'),
  (Join-Path $env:APPDATA 'Microsoft\Internet Explorer\Quick Launch\User Pinned\TaskBar'))
foreach ($place in $places) {
  if (-not (Test-Path $place)) { continue }
  # Releases before r2 named the shortcuts "Chromium". Once the installer has made the
  # "Strata" one, drop the old one so there aren't two (a pinned taskbar one is kept).
  $old = Join-Path $place 'Chromium.lnk'
  if ((Test-Path $old) -and (Test-Path (Join-Path $place 'Strata.lnk')) -and ($place -notlike '*User Pinned*') -and
      ($shell.CreateShortcut($old).TargetPath -ieq $exe)) {
    Remove-Item $old -Force
    Write-Host "Removed old shortcut $old"
  }
  Get-ChildItem $place -Filter '*.lnk' -Recurse -ErrorAction SilentlyContinue | ForEach-Object {
    $lnk = $shell.CreateShortcut($_.FullName)
    if ($lnk.TargetPath -ieq $exe) {
      $lnkArgs = ($lnk.Arguments -replace $strip, '').Trim()
      $lnk.Arguments = ("$flag $lnkArgs").Trim()
      $lnk.IconLocation = "$ico,0"
      $lnk.Save()
      Write-Host "Updated shortcut $($_.FullName)"
    }
  }
}

$keys = @()
$keys += Get-ChildItem 'HKCU:\Software\Classes' -ErrorAction SilentlyContinue |
  Where-Object { $_.PSChildName -like 'Strata*' } |
  ForEach-Object { Join-Path $_.PSPath 'shell\open\command' }
$keys += Get-ChildItem 'HKCU:\Software\Clients\StartMenuInternet' -ErrorAction SilentlyContinue |
  Where-Object { $_.PSChildName -like 'Strata*' } |
  ForEach-Object { Join-Path $_.PSPath 'shell\open\command' }
foreach ($key in $keys) {
  if (-not (Test-Path $key)) { continue }
  $cmd = (Get-ItemProperty $key).'(default)'
  if (-not $cmd -or $cmd -notmatch '^"([^"]+)"(.*)$') { continue }
  if ($Matches[1] -ine $exe) { continue }
  $rest = ($Matches[2] -replace $strip, '').Trim()
  Set-ItemProperty $key -Name '(default)' -Value "`"$exe`" $flag $rest"
  Write-Host "Updated $key"
}
Write-Host "Done. Restart Strata to load the extensions."
