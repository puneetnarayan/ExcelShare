<# PN Outlook DragDrop - per-user uninstaller. Removes the registry key, the helper and the extension files. #>
[CmdletBinding()]
param([string]$InstallDir = (Join-Path $env:LOCALAPPDATA 'PN Outlook DragDrop'))
$ErrorActionPreference = 'Continue'
$HostName = 'com.pn.outlook_dragdrop'
Get-Process PnDragHost -ErrorAction SilentlyContinue | Stop-Process -Force
Remove-Item "HKCU:\Software\Google\Chrome\NativeMessagingHosts\$HostName" -Recurse -Force -ErrorAction SilentlyContinue
if (Test-Path $InstallDir) { Remove-Item $InstallDir -Recurse -Force }
Write-Host 'Removed helper, registration and files.'
Write-Host 'Also remove the extension in chrome://extensions (Remove button) - Chrome keeps that entry itself.'
