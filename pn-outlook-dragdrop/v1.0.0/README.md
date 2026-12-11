# PN Outlook DragDrop 1.0.0

Drag an attachment from an Outlook-on-the-web attachment card straight into a Windows File Explorer folder.

> **Honest status.** Built and unit-tested on Linux. The Windows pieces (OLE drag, Chrome handoff, Explorer drop) compile
> but have **not been executed yet**. Do not treat this as working until `scripts\run-e2e.ps1` passes on your PC (see below).

## Install (per user, no admin)
1. Unzip `PN-Outlook-DragDrop-1.0.0.zip` anywhere.
2. In PowerShell: `powershell -ExecutionPolicy Bypass -File scripts\install.ps1`
3. Chrome → `chrome://extensions` → Developer mode → **Load unpacked** → `%LOCALAPPDATA%\PN Outlook DragDrop\extension`.
   The ID must be `cendopiifdhkoeapjcfeemcdmnlnggip`. (Unmanaged Chrome cannot install an unpacked extension silently.)
4. Reload the Outlook tab. Open a mail, press and hold on an attachment card, drag into Explorer.

Uninstall: `scripts\uninstall.ps1`, then remove the extension in Chrome.

## Verify on your PC (≈ 2 minutes, don't touch the mouse)
```powershell
# from the unzipped package folder (add -SkipChrome to run only Test A):
powershell -ExecutionPolicy Bypass -File scripts\run-e2e.ps1
```
It opens real Explorer and Chrome windows, drives the mouse with `SendInput`, and compares SHA-256 of what landed in the
folder. Please send me `scripts\e2e-results.json`. **A** proves Explorer accepts the file; **B** proves the Chrome → helper gesture handoff.

## Using it
* Drag one card, or select several cards first (Outlook selection state is read from `aria-selected`; UNVERIFIED) and drag one.
* `Ctrl+Alt+D` in Outlook prints what the extension detected (cards, known attachments, cached bytes) to the console.
* Messages appear in a small toast at the bottom right when something prevents the drag.

## Known limitations
See `docs/FEASIBILITY.md`. Notably: card detection and URL prefetch are heuristics validated only against your description
of Outlook; 256 MiB per attachment; Chrome flags no unmanaged auto-install.

## Build (only on a developer machine)
`scripts/build.sh` (Linux/macOS/WSL, .NET 8 SDK) or `scripts/build.ps1`; unit tests: `tests/run-tests.sh`.
