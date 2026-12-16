# One-time setup of a Windows 11 machine for building Strata.
# Run in an elevated PowerShell (Run as administrator):
#   powershell -ExecutionPolicy Bypass -File setup.ps1 [-BuildDir D:\sb] [-EnableSsh]
# Safe to run again: it only installs or changes what is missing.
#
# Installs what ungoogled-chromium-windows documents (Visual Studio 2022 with the
# C++ workload, Windows SDK 10.0.28000.0, Python, Git, 7-Zip), lifts the MAX_PATH
# limit, keeps Windows Defender out of the build folder (much faster builds) and,
# with -EnableSsh, starts the OpenSSH server so the build can be driven remotely.
# It does NOT install depot_tools: ungoogled-chromium builds without Google's tools.
param(
  [string]$BuildDir = 'C:\sb',
  [switch]$EnableSsh
)
$ErrorActionPreference = 'Stop'

function Say($msg) { Write-Host "==> $msg" -ForegroundColor Cyan }
function Warn($msg) { Write-Host "!!  $msg" -ForegroundColor Yellow }

$admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole(
  [Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $admin) { throw 'Run this from an elevated PowerShell (Run as administrator).' }

# ---- the machine
$ramGb = [math]::Round((Get-CimInstance Win32_ComputerSystem).TotalPhysicalMemory / 1GB)
$cores = (Get-CimInstance Win32_Processor | Measure-Object NumberOfLogicalProcessors -Sum).Sum
$drive = (Split-Path -Qualifier $BuildDir).TrimEnd(':')
$freeGb = [math]::Round((Get-PSDrive $drive).Free / 1GB)
Say "$cores logical CPUs, $ramGb GB RAM, $freeGb GB free on ${drive}:"
if ($ramGb -lt 16) { Warn 'Less than 16 GB RAM: the link steps may fail. Build with fewer jobs (build.ps1 -Jobs 4).' }
if ($freeGb -lt 150) { Warn "A build needs about 150 GB free on ${drive}: (source, objects, download cache)." }

# ---- packages (winget ships with Windows 11)
function Install-Winget($id, $extra = @()) {
  $listed = winget list --id $id --exact --accept-source-agreements 2>$null | Out-String
  if ($listed -match [regex]::Escape($id)) { Say "$id already installed"; return }
  Say "Installing $id"
  winget install --id $id --exact --silent --accept-package-agreements --accept-source-agreements @extra
  if ($LASTEXITCODE -ne 0) { throw "winget install $id failed ($LASTEXITCODE)" }
}
Install-Winget 'Git.Git'
Install-Winget '7zip.7zip'
Install-Winget 'Python.Python.3.12'
Install-Winget 'OpenJS.NodeJS.LTS'   # for the bundled extensions' tests and builds
# Components from Chromium's Windows build instructions.
$vsAdd = '--add Microsoft.VisualStudio.Workload.NativeDesktop --add Microsoft.VisualStudio.Component.VC.ATLMFC ' +
         '--add Microsoft.VisualStudio.Component.VC.Tools.ARM64 --add Microsoft.VisualStudio.Component.VC.MFC.ARM64 ' +
         '--includeRecommended --passive --wait --norestart'
Install-Winget 'Microsoft.VisualStudio.2022.Community' @('--override', $vsAdd)

# Refresh PATH for this session so the new tools are found.
$env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User')

# ---- Windows SDK (same version and installer as the CI build; re-check when bumping upstream/windows)
$sdk = 'C:\Program Files (x86)\Windows Kits\10\Include\10.0.28000.0'
if (Test-Path $sdk) { Say 'Windows SDK 10.0.28000.0 already installed' } else {
  Say 'Installing Windows SDK 10.0.28000.0'
  $installer = Join-Path $env:TEMP 'winsdksetup.exe'
  Invoke-WebRequest -Uri 'https://download.microsoft.com/download/38ab8f6d-3676-4860-ae84-3361308b9d7f/KIT_BUNDLE_WINDOWSSDK_MEDIACREATION/winsdksetup.exe' -OutFile $installer
  $features = '/features OptionId.DesktopCPPx64 OptionId.DesktopCPPx86 OptionId.DesktopCPPArm64 OptionId.WindowsDesktopDebuggers OptionId.UWPCPP OptionId.SigningTools /q /norestart /ceip off'
  $proc = Start-Process -FilePath $installer -ArgumentList $features -PassThru -Wait
  if ($proc.ExitCode -ne 0) { throw "winsdksetup.exe failed with code $($proc.ExitCode)" }
}

# ---- Python: a real python3.exe (not the Store alias) and the modules build.py needs
$py = Get-ChildItem "$env:ProgramFiles\Python312\python.exe", "$env:LOCALAPPDATA\Programs\Python\Python312\python.exe" -ErrorAction SilentlyContinue | Select-Object -First 1
if (-not $py) { throw 'Python 3.12 not found after install; open a new elevated PowerShell and run setup.ps1 again.' }
$py3 = Join-Path $py.DirectoryName 'python3.exe'
if (-not (Test-Path $py3)) { Copy-Item $py.FullName $py3; Say "Created $py3" }
& $py.FullName -m pip install --quiet --upgrade pip
& $py.FullName -m pip install --quiet 'httplib2==0.22.0' 'clang==21.1.7'
# The Store's "App Installer" python aliases shadow the real one; build.py breaks on them.
$alias = Join-Path $env:LOCALAPPDATA 'Microsoft\WindowsApps\python3.exe'
if (Test-Path $alias) {
  Warn 'Turn off the python.exe and python3.exe aliases: Settings > Apps > Advanced app settings > App execution aliases.'
}

# ---- long paths, git
New-ItemProperty -Path 'HKLM:\SYSTEM\CurrentControlSet\Control\FileSystem' -Name LongPathsEnabled -Value 1 -PropertyType DWord -Force | Out-Null
git config --global core.longpaths true
git config --global core.autocrlf false
Say 'Long paths enabled; git keeps line endings as they are'

# ---- build folder, kept out of Defender's real-time scan
New-Item -ItemType Directory -Force -Path $BuildDir | Out-Null
try {
  Add-MpPreference -ExclusionPath $BuildDir
  Add-MpPreference -ExclusionProcess 'ninja.exe', 'clang-cl.exe', 'lld-link.exe', 'python.exe'
  Say "Defender skips $BuildDir and the compiler processes"
} catch { Warn "Could not add Defender exclusions: $_" }

# ---- OpenSSH server (optional)
if ($EnableSsh) {
  $cap = Get-WindowsCapability -Online -Name 'OpenSSH.Server*'
  if ($cap.State -ne 'Installed') { Say 'Installing OpenSSH server'; Add-WindowsCapability -Online -Name $cap.Name | Out-Null }
  Set-Service sshd -StartupType Automatic
  Start-Service sshd
  # PowerShell as the login shell, so remote commands behave like the local ones.
  New-ItemProperty -Path 'HKLM:\SOFTWARE\OpenSSH' -Name DefaultShell -Value "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe" -PropertyType String -Force | Out-Null
  if (-not (Get-NetFirewallRule -Name 'OpenSSH-Server-In-TCP' -ErrorAction SilentlyContinue)) {
    New-NetFirewallRule -Name 'OpenSSH-Server-In-TCP' -DisplayName 'OpenSSH Server (sshd)' -Enabled True -Direction Inbound -Protocol TCP -Action Allow -LocalPort 22 | Out-Null
  }
  Say 'sshd is running on port 22. Add the agent''s public key as described in scripts/laptop/README.md.'
}

Say "Done. Next: powershell -ExecutionPolicy Bypass -File build.ps1 -BuildDir $BuildDir"
