<#
 PN Outlook DragDrop - per-user installer (no administrator rights needed).
   * copies the helper + extension to %LOCALAPPDATA%\PN Outlook DragDrop
   * registers the Chrome Native Messaging host for the current user (HKCU)
 Chrome cannot install an unpacked extension silently on an unmanaged PC: after this script, do the one-time
 "Load unpacked" step it prints. Extension ID is fixed by the manifest key.
#>
[CmdletBinding()]
param([string]$InstallDir = (Join-Path $env:LOCALAPPDATA 'PN Outlook DragDrop'))
$ErrorActionPreference = 'Stop'
$HostName = 'com.pn.outlook_dragdrop'
$ExtId    = 'cendopiifdhkoeapjcfeemcdmnlnggip'
$src      = Split-Path -Parent $MyInvocation.MyCommand.Path
$pkg      = if (Test-Path (Join-Path $src 'PnDragHost.exe')) { $src } else { Split-Path -Parent $src }
$exeSrc   = Join-Path $pkg 'PnDragHost.exe'
$extSrc   = Join-Path $pkg 'extension'
if (-not (Test-Path $exeSrc)) { throw "PnDragHost.exe not found next to the installer ($exeSrc)" }
if (-not (Test-Path $extSrc)) { throw "extension folder not found ($extSrc)" }

# Stop a running helper so the file can be replaced
Get-Process PnDragHost -ErrorAction SilentlyContinue | Where-Object { $_.Path -like "$InstallDir*" } | Stop-Process -Force -ErrorAction SilentlyContinue

New-Item -ItemType Directory -Force -Path $InstallDir | Out-Null
Copy-Item $exeSrc (Join-Path $InstallDir 'PnDragHost.exe') -Force
Unblock-File (Join-Path $InstallDir 'PnDragHost.exe')   # remove the Mark-of-the-Web a downloaded ZIP leaves behind
$extDst = Join-Path $InstallDir 'extension'
if (Test-Path $extDst) { Remove-Item $extDst -Recurse -Force }
Copy-Item $extSrc $extDst -Recurse -Force

$manifestPath = Join-Path $InstallDir "$HostName.json"
$manifest = [ordered]@{
  name            = $HostName
  description     = 'PN Outlook DragDrop native helper'
  path            = (Join-Path $InstallDir 'PnDragHost.exe')
  type            = 'stdio'
  allowed_origins = @("chrome-extension://$ExtId/")
}
# Chrome requires JSON without BOM
[IO.File]::WriteAllText($manifestPath, ($manifest | ConvertTo-Json), (New-Object Text.UTF8Encoding($false)))

$key = "HKCU:\Software\Google\Chrome\NativeMessagingHosts\$HostName"
New-Item -Path $key -Force | Out-Null
Set-ItemProperty -Path $key -Name '(default)' -Value $manifestPath

& (Join-Path $InstallDir 'PnDragHost.exe') --version | ForEach-Object { Write-Host "Helper OK, version $_" }
Write-Host ''
Write-Host 'Installed. One-time step in Chrome:' -ForegroundColor Green
Write-Host '  1. Open chrome://extensions and switch on Developer mode'
Write-Host '  2. Click "Load unpacked" and choose:'
Write-Host "       $extDst"
Write-Host "  3. The extension ID must read $ExtId"
Write-Host '  4. Reload your Outlook tab.'
Write-Host ''
Write-Host 'Verify with:  & "$InstallDir\PnDragHost.exe" --selftest-explorer'
