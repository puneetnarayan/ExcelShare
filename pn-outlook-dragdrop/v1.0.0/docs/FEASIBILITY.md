# Feasibility report — PN Outlook DragDrop 1.0.0

**Status of evidence.** This report was written in a Linux container with no Windows, Explorer, Chrome or Outlook.
Nothing below marked *UNVERIFIED* has been executed. "Known" means a documented Windows/Chromium behaviour I am
reasonably but not 100 % sure of; verify against current docs. The tests that decide the open questions are
`PnDragHost.exe --selftest-explorer` (Test A) and `--e2e-chrome` (Test B); see `TEST-RESULTS.md`.

## The core problem: process boundary

A page's mouse gesture belongs to Chrome's browser/renderer processes. A native OLE drag (`DoDragDrop`) must be run by a
thread of the process that owns the data object, while the left button is down. A content script and a native helper are
different processes, so there are only two ways to a genuine file drop:

1. **Chrome starts the OS drag itself** (HTML5 `dragstart` + `DataTransfer`). The extension can only influence what
   Chrome offers: `DownloadURL`, files (`DataTransfer.items.add(File)`, which Chrome does **not** expose to the OS as files
   on drag-out as far as I know — UNVERIFIED), text/URI. Chrome's `DownloadURL` drag-out makes Chrome *download the URL
   at drop time* and write the file; Chrome supports `http(s)` and (I believe, UNVERIFIED for your build) `data:`/`blob:`.
   0.7–0.9 used this path and the drop produced no file; I could not inspect why (source not available).
2. **A native helper starts its own OLE drag while the button is physically held** and Chrome's own drag is suppressed.
   `DoDragDrop` is not tied to the window that received `WM_LBUTTONDOWN`: it needs the button to be down (it polls the key
   state via `IDropSource::QueryContinueDrag`) and it takes mouse capture itself. Documented `SetCapture` semantics say
   a thread may capture the mouse across threads *when a mouse button is down*. Whether this works across processes with
   Chrome holding capture is exactly what **Test B** measures. **UNVERIFIED — this is the single risk of the project.**

The design in this package is option 2 (approaches C/D/E combined). It is the only design that can drag multiple real
files without a second authenticated request.

## Approach comparison

| | Card is drag origin | Explorer gets real file | No 2nd authenticated request | Original name | Multi-file | No admin | Stock Chrome, no flags |
|---|---|---|---|---|---|---|---|
| **A** DownloadURL (http) | yes | yes *if* Chrome downloads OK | **no** – Chrome re-requests URL, outside the page's session context; Outlook URL not in DOM | via URL header | **no** (one DownloadURL per drag, as far as known) | yes | yes |
| **B** DownloadURL (data:/blob:) | yes | UNVERIFIED (0.9 failed; cause unknown) | yes | yes | no | yes | yes |
| **C** OLE `CF_HDROP` (host) | yes, via handoff | yes (standard) | yes | yes | yes | yes | yes — but writes temp files to disk |
| **D** OLE virtual files (host) | yes, via handoff | yes (standard for browsers/Outlook desktop) | yes | yes | yes | yes | yes — no disk writes by us |
| **E** Native Messaging | transport only | — | yes (bytes are staged in host RAM) | yes | yes | yes (HKCU) | yes |
| **F** other (shell ext, hook, UIA automation, Chrome flags) | — | — | — | — | — | shell extension/DLL injection need elevation or are fragile; `--load-extension`-style flags are removed/forbidden in branded Chrome; rejected | — |

"Yes" for C/D/E means: supported by Windows/Chrome documentation, *not* demonstrated here.

## Chosen architecture (D with C as fallback, over E)

* Extension captures bytes from Outlook's own `GetFileAttachment` responses (MAIN-world fetch/XHR wrap) — no tokens or
  cookies leave the page.
* Bytes are staged in the host's memory *before* the drag (on capture / hover prefetch) so the drag request is a few
  bytes and the left button is still down when it arrives.
* On pointer movement ≥ 3 px with button 1 down the content script (a) cancels Chrome's own `dragstart`, (b) sends
  `drag.start` through the service worker to the already-running host (`connectNative` stays open → no process launch
  latency in the gesture).
* Host thread (STA, message loop) calls `DoDragDrop` with an `IDataObject` offering `FileGroupDescriptorW` +
  `FileContents` (`TYMED_ISTREAM`) — a virtual file: Explorer pulls bytes from our memory on drop.
* The host refuses to start a drag if the left button is already up (`button_not_down`), so a late message can never
  start a drag from a stale gesture.

## Risks that remain open (each has a test)

| Risk | Why it might fail | Test |
|---|---|---|
| Cross-process capture hand-off | Chrome holds mouse capture; `DoDragDrop` in another process may not receive moves/up | B1 |
| Chrome's own drag starts first | Outlook cards may be `draggable`; if `dragstart` precedes our pointermove the browser's modal drag wins | B1 (card has `draggable=true`) |
| Explorer reads after DoDragDrop returned | async copy needs our STA thread to keep pumping — implemented (message loop, 120 s linger) | A1–A3 |
| Large files | whole file in RAM (limit 256 MiB/item, 512 MiB total) | A3, B4 |
| Outlook DOM / URL shape | card selectors are heuristics; I had no access to the 0.9 matching code or a live Outlook | field test, `Ctrl+Alt+D` diagnostics |
| Hover prefetch URL substitution | assumes the attachment URL differs only in `id=`; **UNVERIFIED** | field test |
| Multi-select | assumes Outlook marks selected cards with `aria-selected`/`aria-checked`; **UNVERIFIED** | field test |
| Chrome keeps the service worker (and native port) alive | I believe an open native port keeps an MV3 worker alive; verify | idle > 5 min test |

## If Test B fails

Then a stock-Chrome, flag-free, single-gesture direct drop from the card is not achievable with this design, and I will
not disguise a workaround as one. Closest alternatives, clearly *not* the requested UX:
(1) single-file `DownloadURL` with `data:` URL (approach B) if it works in your Chrome build;
(2) an Outlook-card button/hotkey that downloads and then opens a native window you drag from (a second drag — excluded
by your rules);
(3) a small always-on-top native "grab tray" the card is dropped onto first (also a second drag).
