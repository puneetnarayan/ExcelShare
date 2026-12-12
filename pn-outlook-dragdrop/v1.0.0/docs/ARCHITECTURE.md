# Architecture — PN Outlook DragDrop 1.0.0

```
Outlook tab (outlook.office.com)
 ├─ content-main.js  (MAIN world)   wraps fetch/XHR: copies GetFileAttachment responses + attachment metadata
 │        │ window.postMessage (same origin, transferable ArrayBuffer)
 ├─ content-isolated.js            card detection, byte cache (≤300 MB), staging, gesture → drag request
 │        │ chrome.runtime.sendMessage {kind:'native', msg}
 ├─ background.js (service worker) one connectNative port, request/reply by `req`, timeouts, epoch counter
 │        │ stdin/stdout, 4-byte LE length + UTF-8 JSON
 └─ PnDragHost.exe (self-contained win-x64, .NET 8)
      ├─ Store          in-memory staging, size/hash checks, TTL 10 min (timer only runs while data is staged)
      ├─ DragEngine     STA thread + message loop → DoDragDrop; keeps pumping 120 s after drop for async shell reads
      └─ FileDataObject IDataObject: FileGroupDescriptorW + FileContents(ISTREAM) [virtual] | CF_HDROP [fallback]
```

## Messages (JSON; every request carries `req`, replies echo it)

| Request | Fields | Reply |
|---|---|---|
| `hello` | | `hello {version,pid,maxItemBytes,maxTotalBytes}` |
| `stage.begin` | `id,name,mime,size` | `stage.ready` |
| `stage.chunk` | `id,data(base64, ≤1 MiB raw)` | `stage.ack` |
| `stage.end` | `id,sha256` | `staged {size}` (host verified length and SHA-256) |
| `drag.start` | `ids[], mode: virtual|hdrop` | `drag.result {status,effect,ms,contentReads,contentBytes,performedEffect,names[]}` after the drag ends |
| `release` / `clear` | `id` | `released` / `cleared` |
| any failure | | `error {code,message}`: `too_large, size_mismatch, hash_mismatch, unknown_id, not_ready, bad_request, internal` |

Extension-side error codes: `host_unavailable` (not installed), `host_disconnected`, `timeout` (30 s; drag 10 min),
`not_available` (bytes could not be obtained), `expired`.

`drag.result.status`: `dropped` (target accepted), `dropped_rejected`, `cancelled`, `button_not_down`, `error`.
`contentReads/contentBytes` show how many bytes the shell actually pulled — a diagnostic only; **the success criterion is the file on disk**.

## Limits and lifecycle

* 256 MiB per attachment, 512 MiB staged in total (constants in `Store.cs`). Native messaging allows 4 GB to the host and
  1 MB from the host (the host only sends small replies).
* No attachment is written to disk in `virtual` mode. `hdrop` mode writes to `%TEMP%\PnDragHost-<guid>` and deletes after 120 s / exit.
* Staged data: released when evicted from the page cache, on TTL, on `clear`, or when Chrome closes the pipe (host exits).
* Host disconnect: pending requests fail with `host_disconnected`; the next request reconnects (new `epoch`) and the content
  script restages from its cache (`stagedEpoch` ≠ `epoch`).
* Duplicate names: `a.xlsx, a.xlsx` → `a.xlsx`, `a (2).xlsx`. Names are sanitised (illegal chars, reserved device names, length).
* Rerendering: cards are resolved at gesture time from the live DOM (`aria-label`/text vs known names), never cached by element.
* Security: the helper only exposes the pipe Chrome gives it; `allowed_origins` limits it to the extension ID; the
  extension only runs on `outlook.office.com`, and bytes are read only from responses Outlook already made (or, for
  hover prefetch, a request the page makes with the browser's own session). No cookies/tokens are read or forwarded.
* Unrequested background work: none. Hover prefetch is one request per hovered card; the only timers are the store TTL timer
  (while data is staged) and a 50 ms poll that exists only while a pressed mouse is waiting for bytes.

## Reused vs new
No 0.6–0.9 source was available in this session, so all code is new. The interception design follows the findings you described.
