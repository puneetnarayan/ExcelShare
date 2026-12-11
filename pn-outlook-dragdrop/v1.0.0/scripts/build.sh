#!/usr/bin/env bash
# Cross-builds the self-contained win-x64 helper on Linux/macOS (needs the .NET 8 SDK on the BUILD machine only) and assembles the ZIP.
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
ver=1.0.0
dist="$root/dist/PN-Outlook-DragDrop-$ver"
rm -rf "$dist" && mkdir -p "$dist/scripts"
dotnet publish "$root/host/PnDragHost/PnDragHost.csproj" -c Release -r win-x64 --self-contained -o "$dist"
rm -f "$dist"/*.pdb
cp -r "$root/extension" "$dist/extension"
rm -rf "$dist/extension/test-results"
cp "$root/scripts/install.ps1" "$root/scripts/uninstall.ps1" "$root/scripts/run-e2e.ps1" "$dist/scripts/"
cp "$root/README.md" "$dist/README.md"; cp -r "$root/docs" "$dist/docs"
(cd "$root/dist" && rm -f "PN-Outlook-DragDrop-$ver.zip" && python3 - <<PY
import zipfile, os
z = zipfile.ZipFile("PN-Outlook-DragDrop-$ver.zip", "w", zipfile.ZIP_DEFLATED, compresslevel=9)
base = "PN-Outlook-DragDrop-$ver"
for d, _, fs in os.walk(base):
    for f in fs:
        p = os.path.join(d, f); z.write(p, p)
z.close()
PY
)
sha256sum "$root/dist/PN-Outlook-DragDrop-$ver.zip"
