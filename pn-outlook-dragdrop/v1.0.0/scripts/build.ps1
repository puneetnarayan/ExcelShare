# Builds on Windows (needs the .NET 8 SDK on the BUILD machine only). End users never need it.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot; $ver = '1.0.0'
$dist = Join-Path $root "dist\PN-Outlook-DragDrop-$ver"
Remove-Item $dist -Recurse -Force -ErrorAction SilentlyContinue
New-Item -ItemType Directory -Force "$dist\scripts" | Out-Null
dotnet publish "$root\host\PnDragHost\PnDragHost.csproj" -c Release -r win-x64 --self-contained -o $dist
Remove-Item "$dist\*.pdb" -ErrorAction SilentlyContinue
Copy-Item "$root\extension" "$dist\extension" -Recurse
Copy-Item "$root\scripts\install.ps1","$root\scripts\uninstall.ps1","$root\scripts\run-e2e.ps1" "$dist\scripts"
Copy-Item "$root\README.md" $dist; Copy-Item "$root\docs" "$dist\docs" -Recurse
Compress-Archive -Path $dist -DestinationPath "$root\dist\PN-Outlook-DragDrop-$ver.zip" -Force
Get-FileHash "$root\dist\PN-Outlook-DragDrop-$ver.zip"
