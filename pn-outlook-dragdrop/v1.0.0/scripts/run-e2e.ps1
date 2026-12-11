<#
 Runs the real end-to-end checks against Windows Explorer (SendInput-driven, SHA-256 verified).
 Do not touch the mouse while it runs. Results are written to e2e-results.json next to this script.
   A  = native OLE drag from a plain window -> Explorer    (no Chrome; proves Explorer receives genuine files)
   B  = Chrome page gesture -> extension -> native host -> Explorer  (proves the process-boundary handoff)
 B needs the extension loaded in Chrome and install.ps1 run.
#>
[CmdletBinding()]
param([string]$InstallDir = (Join-Path $env:LOCALAPPDATA 'PN Outlook DragDrop'), [switch]$SkipChrome)
$exe = Join-Path $InstallDir 'PnDragHost.exe'
if (-not (Test-Path $exe)) { $exe = Join-Path (Split-Path -Parent $PSScriptRoot) 'PnDragHost.exe' }
$out = Join-Path $PSScriptRoot 'e2e-results.json'
$cases = @(
  @{ n='A1 virtual 1 file (xlsx)';  a=@('--selftest-explorer','--mode','virtual','--files','1') },
  @{ n='A2 virtual 2 files';        a=@('--selftest-explorer','--mode','virtual','--files','2') },
  @{ n='A3 virtual 1 file 150 MB';  a=@('--selftest-explorer','--mode','virtual','--files','1','--len','157286400') },
  @{ n='A4 CF_HDROP 1 file';        a=@('--selftest-explorer','--mode','hdrop','--files','1') }
)
if (-not $SkipChrome) { $cases += @(
  @{ n='B1 chrome 1 file';          a=@('--e2e-chrome','--files','1','--mode','hdrop') },
  @{ n='B2 chrome 2 files';         a=@('--e2e-chrome','--files','2','--mode','hdrop') },
  @{ n='B3 chrome duplicate names'; a=@('--e2e-chrome','--files','2','--dup','--mode','hdrop') },
  @{ n='B4 chrome 100 MB';          a=@('--e2e-chrome','--files','1','--len','104857600','--mode','hdrop') }
) }
$all = @()
foreach ($c in $cases) {
  Write-Host "== $($c.n)"
  $txt = & $exe @($c.a) 2>&1 | Out-String
  Write-Host $txt
  $all += [ordered]@{ case=$c.n; exitCode=$LASTEXITCODE; output=$txt }
  Start-Sleep -Seconds 2
}
$all | ConvertTo-Json -Depth 6 | Set-Content $out -Encoding UTF8
Write-Host "Saved $out"
$all | ForEach-Object { '{0,-4} {1}' -f ($(if ($_.exitCode -eq 0) {'PASS'} else {'FAIL'})), $_.case }
