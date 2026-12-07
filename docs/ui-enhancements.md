# UI enhancements, package connections, storage usage, Excel copy by e-mail

**Package = master workbook.** The Cc list is stored per vendor + package (the assignment).

## Behaviour
- **Sidebar** is always visible on dashboard pages. ☰ collapses it to an icon rail; 📌 pins it open. Unpinned, it is a rail that opens (overlay) on hover. The choice is remembered in the browser (`bhq.sidebar`). Workbook editor pages keep their single Menu button.
- **Links** look like links (blue, underlined; orange on hover) and open in a **new tab**, which the browser brings to the front. One switch: `OPEN_LINKS_IN_NEW_TAB` in `src/components/ui/AppLink.tsx`.
- **Buttons**: pastel at rest, dark orange on hover, darker orange while pressed (`.btn-*` in `src/index.css`).
- **Dates** everywhere: `dd-mmm-yyyy hh:mm:ss` (`shared/format-datetime.ts`); e-mails use the Admin time zone (`NOTIFICATION_TIMEZONE`, default Asia/Kolkata). Editor header dates use the date part.
- **Compact**: base font 14 px and tighter paddings.
- **Package connections** (`/admin/connections`): vendor-wise packages, e-mail-wise packages, package-wise vendors and e-mails (To = vendor's e-mail, Cc, portal users).
- **Storage usage (MB)** (`/admin/storage`): vendor-wise and package-wise MB (stored row data, via `pg_column_size`; indexes/free space/users/audit are not attributed), this database's size, and Neon capacity of all projects.

## Excel copy by e-mail
After a vendor submits (checkbox, on by default) or later via **E-mail Excel copy**, the server builds the `.xlsx` from the saved data and e-mails it: **To** = the vendor's configured e-mail, **Cc** = the Cc list (comma-separated, set per vendor in *Assign vendors*). Duplicates within a minute are suppressed; `.test` / reserved addresses are never mailed; failures are logged and shown, never retried automatically (the file is not stored).

## Needs your action
1. **Migration `0006_assignment_cc_emails.sql`** (adds `vendor_assignments.cc_emails`) — apply through the guarded plan → apply workflow. (0003–0005 are also still pending if not yet applied.)
2. **Vendor e-mail delivery**: with the `onboarding@resend.dev` test sender, Resend only delivers to the account owner's own address; mail to vendors/Cc needs a verified sending domain in Resend and changing the `SENDER` constant in `server/services/notifications.ts`. No domain is verified in the Resend account today.
3. **Neon capacity**: add `NEON_API_KEY` (and `NEON_ORG_ID` if needed) in Vercel. Until then the page says it is not configured.

## Menus, e-mail button, compact sheets, logs (latest batch)
- **Click-away**: the page Menu and the Tools / Freeze / Colour dropdowns close on any click elsewhere (including on the grid) or Escape (`src/lib/use-click-away.ts`, capture phase because the spreadsheet canvas swallows events).
- **Admin e-mail**: notifications about a vendor's workbook (e.g. submitted) carry a pastel-orange button with black text, "Open vendor's file", linking to `/admin/vendor-workbooks/<id>`. Base URL = `APP_BASE_URL` if set, else the production domain (production) or the deployment's branch URL (Preview) from Vercel's system variables.
- **Tint** marks a cell only when its text/value/formula changes; font, colour, size etc. do not.
- **Compact toggle** (sheet toolbar): shrinks column widths and row heights to show more content. **Everyone** can also drag column widths / row heights while a tab is open (including vendors and admin viewing a vendor file); this is view-only, is never saved or submitted, and reverts on reload/close. Only the Admin's resizing inside the master workbook editor remains the saved layout.
- **E-mail ids** of the persons allotted a file (To, Cc, portal users) are shown in the Vendors list, the vendor page and the Master workbooks list.
- **Packages**: the UI says "Packages" instead of "Procurement categories".
- **Logs**: the dashboard shows the newest 100 entries, vendor actions by default, with a "show all" toggle. Only the newest 1000 are retained: pruning runs when the dashboard log is read and in the daily scheduled job.

## Also needs your action (this batch)
- **Migration `0007_audit_log_retention.sql`** (allows pruning of `activity_logs` only through `prune_activity_logs()`): apply through the guarded plan → apply workflow. Until applied, pruning is silently skipped.
- Optional `APP_BASE_URL` (e.g. your production domain) to control the e-mail link target.

## Master changes, highlights and e-mail to self (batch 3)
- **Dashboard cards** (Vendors, Users, Packages, Master workbooks, Compare vendors) are links that open the related page in a new tab, with the same pastel / orange hover / darker orange press colours as buttons. *Users* opens Package connections (there is no separate users list).
- **Publishing a master** (Admin: "Publish changes") now records the new version in `schema_versions` with the net cell changes since the previous version and e-mails every connected vendor (To = contact e-mail, Cc = list) a table of *sheet · row · column: old → new* (max 40 listed) plus an "Open my file" button. Cells in columns/rows/cells hidden from vendors are never listed. Version 1 sends nothing. These mails are never auto-retried.
- **Bright yellow cells**: content changed in the master after the first publication (Admin view) / after this file was allotted (vendor view). Computed from `cell_change_history` (net change: an edit that was reverted is not shown). Files published before this release have no version-1 record, so they show no yellow until their next publish.
- **Frozen area**: light-yellow pastel with a bold boundary line (display only, never saved).
- **Edited-cell tint** colour: vendors' own changes use the colour the Admin picked when the file was first allotted (Assign vendors → "Vendor change colour", default light magenta); everyone else's (Admin) use light red.
- **Admin toggle "Changes: shown/hidden"** in the sheet toolbar hides/shows all change highlights in the Admin's own view only.
- **Vendor**: "E-mail me this file" sends the Excel of the saved answers to the signed-in user only.
- **Import**: no fixed file size limit; a worksheet whose data exceeds ~4.4 MB per request (Vercel Hobby limit ≈ 4.5 MB) is refused up front with a message naming the sheet.

## Also needs your action (batch 3)
- **Migration `0008_assignment_change_colour.sql`** (adds `vendor_assignments.change_colour`): apply via the guarded plan → apply workflow. Without it the Assign dialog, assignments list and vendor sheets will error on Preview/Production.

## Time untouched, vendor names per status (batch 4)
- **Time untouched** (sidebar, `/admin/idle`): per active vendor file, how long since anyone last touched it (`3 d 4 h`), plus when the vendor and the Admin last did (never = no record), longest untouched first; optional "hide submitted and approved". Vendor side = the file's activity stamp, vendor audit entries and vendor cell changes; Admin side = Admin audit entries about the file and Admin cell changes. Audit entries beyond the 1000-entry retention may be gone; the file's own activity stamp is kept.
- **Compare vendors** overview now lists vendor NAMES (linking to each file) under Vendors, Not started, In progress, Submitted, Approved and Changes requested instead of counts.

## Compare vendors: Excel view and matrix toggle (batch 5)
- Compare now shows an **Excel-style grid**: one tab per worksheet; the master's **frozen columns** (light yellow, bold divider; if a worksheet has none, its first column) identify each row, followed by **each vendor's last 3 cells with content** in that row (hover a cell to see its column name). Rows with nothing in them are hidden. No field column or row number.
- **Cards / Matrix toggle** switches the vendor summary between cards and a table. The previous per-field list (with differences / pending / lowest-highest colouring) is kept behind "Show detailed field list"; the Excel export is unchanged.

## Compare grid refinements (batch 6)
- Matrix is the default; every worksheet is a tab (switching shows that sheet's comparison).
- **Cells per vendor**: 1-5 (default 3), always the vendor's last cells with content, right-aligned so the last cell is the last column of its block.
- Vendor header cells have a different pastel colour each. A vendor's LAST cell is light green when its text is exactly "Point closed", "Noted" or "Noted for compliance" (case-insensitive), otherwise light red (slightly lighter than before; frozen cells are a lighter yellow too).
- Checkbox "Show rows that end in green" (default on). Off hides a row only when EVERY vendor that has content in it ends in green; a row where any vendor is not closed stays visible.

## Compare: full-screen view (batch 7)

- The overview "Compare" button opens `/admin/compare/view?workbook=<id>` in a **new tab**; the in-page comparison also has "Open full-screen view ↗".
- The view is a read-only Univer sheet (same engine as the vendor view): row/column highlight on the selected cell, frozen rows/columns with the bold boundary line, resizing, Compact toggle, search and Tools. Cell editing is blocked.
- Worksheet tabs at the bottom switch the comparison per worksheet; "+" is blocked as read-only.
- The sidebar is hidden; a ☰ button at top-left shows it as an overlay while the pointer is over it (not pinned).
- Controls: "Cells per vendor" (1–5, default 3) and "Show rows that end in green" (default on). Changing either rebuilds the sheet.
- Known limits: wrapped text in a fixed-height row can be clipped (e.g. "Noted for compliance"); column/row headers keep the vendor-mode locked styling.

## Compare: review rules and professional layout (batch 8)

- **Row complete** = the vendor's last cell says exactly "Point closed" **and** it was written by the Admin (or is master content). "Noted" / "Noted for compliance" stay green but do not complete a row. A vendor typing "Point closed" themselves does not count (decided from `cell_change_history.changed_by_role`).
- Only rows where the vendor has at least one visible, editable field count (`rowsTotal` / `rowsClosed` per vendor in the comparison).
- **Final approval** (the old "Approve") is enabled only when the file is Submitted and every row is closed; the server refuses it otherwise (409). **Request changes** (Reopen once approved) is enabled for Submitted/Approved files. Both buttons are always visible in the cards, the matrix (new Review column) and the full-screen view ("Review ▾" panel).
- Last cell colours: green (closed/noted) → light yellow when it was edited or added since the Admin's last decision on that file (or since allotment if never decided) → light red otherwise. Content the master changed after allotment stays bright yellow; the master's own cell formatting is kept.
- Full-screen layout: borders on every cell, bold line between vendor blocks, auto-fitted column widths, wrapped text with row heights to match, vendor header shows "rows closed x/y", neutral row/column headers (no lock colours).

### Update (batch 8b)
- Only "Point closed" is green. "Noted" / "Noted for compliance" typed by the vendor are light red; the Admin then adds "Point closed" in the next cell.
- The light-yellow "edited/added since the Admin's last decision (or allotment)" last-cell colour is on (replaces the light red); baseline wording is still to be confirmed.

## Compare: Admin review column (batch 9)

- "+ Add Admin column" in the full-screen Compare view adds a column (default "Admin review") to every worksheet of the master, once. It is stored as a normal read-only column (`master_columns.options.adminReview = true`, no migration). The worksheet revision is bumped so an open master editor must reload instead of archiving it; the flag survives master saves from the editor.
- In Compare each vendor block gets one Admin review cell per row (the only editable cells; everything else stays read-only). Typing a comment or "Point closed" autosaves after ~0.7 s per cell to that vendor's own `vendor_responses` (with `cell_change_history` as ADMIN) through the existing Admin edit endpoint, with optimistic versions. A conflict (409) asks to reload; other errors retry every 5 s and warn before leaving the page.
- Because the value is in that vendor's responses, it appears in that vendor's file/Excel as a read-only column.
- With a review column, a row is complete when its review cell says "Point closed" (the vendor's own last cell no longer decides completion); Final approval, the Review panel and "rows closed" use this. The review cell is green for "Point closed", light red otherwise.
- The in-page cards/matrix grid is still read-only; edit in the full-screen view.

## Worksheet display rules (batch 10)

- Every worksheet (master editor, vendor views, Compare) uses Calibri; the default size is 9. A size set in the master's own cell styles is kept (an imported Excel file that sets 11 everywhere therefore stays 11). The app's own screens (menus, buttons) are not changed.
- Only "Point closed" (any case) is light green (#dcfce7) and centred in every worksheet, also while typing; typing something else removes the green again. "Noted", "Agreed" etc. are not coloured. It overrides the "changed cell" tints.

## Batch 11: search bar and tab identity

- **Search bar on every signed-in screen** (page header; next to the Menu button on workbook pages; in the Compare view toolbar). Results appear as you type (150 ms pause), grouped as Vendors, Packages, Master workbooks, Vendor workbooks and E-mails. Arrow keys move, Enter opens the hit in a new tab, Esc clears. Admin searches on the server (`GET /api/admin/search?q=`, Admin only); a vendor searches their own workbooks in the browser. The demo build has no search (it must not touch the API).
- **E-mails searched**: vendor contact e-mails, vendor users' log-in e-mails and Cc lists. The Cc lists need migration 0006; until it is applied the search just leaves them out.
- **`/` jumps to the search bar.** Not while typing in a field, a cell or the formula bar; on a spreadsheet page it works when the grid merely has the focus (the keystroke is not passed to the grid, so it never starts a cell edit).
- **While the cursor is in the box the field turns pastel yellow.** The first four words are coloured cyan, pastel magenta, orange, light green; they blink slowly (off with "reduce motion") and the same colours mark the matches in the results.
- **Logic**: a space between words is AND; the word `OR` (any case, so `or` too) is OR, and AND binds tighter (`abb plc OR siemens` = (abb AND plc) OR siemens). Matching is case-insensitive "contains".
- **Tab title and favicon**: every screen sets the tab title from its link name (for example "Vendors · BHQ") and its own emoji favicon (SVG data URI, allowed by the CSP); workbook, vendor and compare pages put the real name in front ("ABB · Vendor · BHQ"). Emoji favicons render in current Chrome and Firefox; I have not verified Safari.

## Batch 12: Search page

- **Sidebar "Search"** (🔍, also in the workbook-page Menu and the Compare hover menu; vendors have it too) opens the Search page in a new tab like every link.
- **Shift+Alt+F** opens the Search page from any signed-in screen, also while typing in a field or the spreadsheet. On the Search page it just puts the cursor in the box. (Detected by the physical F key, so it also works where Alt changes the typed character, e.g. on a Mac.)
- The Search page has a large box (same `/` shortcut, pastel-yellow focus, coloured blinking words) and shows results as you type in **one table per kind**: Vendors, Packages, Master workbooks, Vendor workbooks, E-mails, up to 100 rows each (`GET /api/admin/search?q=&full=1`). The first column links to the record (new tab); matches are coloured in every cell. A vendor sees one table of their own workbooks.
- While the Search page is open the header search bar is hidden (it would duplicate the page's own box).

## Batch 13: pages keep opening before migrations; update banner

- **Read-only pages work before migrations 0006 / 0008 are applied.** Package connections, a master workbook's assignments list, the vendor sheet page, publish e-mails and the submission copy used to fail with "migration required" on Preview because they read `vendor_assignments.cc_emails` / `change_colour`. They now retry without those columns (Cc lists show empty, the default change colour is used). `orUntilMigrated` in `server/db/tolerant.ts`; test in `tests/pre-migration.test.ts` drops both columns and opens every list page. Assigning a vendor (a write) still needs the migrations.
- **"A newer version is available - Reload"** banner: a tab opened before a deploy keeps the old code (a new sidebar item looks "missing"). Every 5 minutes and when the tab gets focus the app compares its script file name with the one in a fresh `index.html`; it never reloads by itself.

## Batch 14: Compact by default, rows always auto-fit

- Workbook views (master, vendor, Admin's view of a vendor workbook, Compare) **open in Compact view**; the button reads **Uncompact** while compact is on and **Compact** when it is off. Compact is display only (columns at ~72 %, minimum 96 px); nothing is saved and the original widths come back when you press Uncompact.
- **Row heights always fit the content** (wrapped text included). A stored height or a hand-dragged row border is ignored: rows are fitted after load, after every column-width change (including Compact/Uncompact) and again right after a manual resize. Row heights are therefore no longer saved or treated as an edit. Compact no longer shrinks row heights (that would clip content).

## Batch 15: load time and Excel-style keys

- Admins see "⏱ Loaded in X.X s" in the workbook toolbar: time from pressing the link to the workbook being displayed
  (`src/lib/load-timer.ts`; a link opened in a new tab is measured from the tab's start, a same-tab link from the click).
- Ctrl+Home goes to A1 (and scrolls there). Ctrl+PageDown / Ctrl+PageUp activate the next / previous worksheet and stop
  at the ends, as Excel does. Ctrl+Alt+PageDown / PageUp do the same. Browsers reserve Ctrl+PageUp/PageDown for switching
  browser tabs, so in real Chrome/Edge/Firefox the page may never receive them; Ctrl+Alt is the fallback. Keys are ignored
  while a cell or the formula bar is being edited.

## Batch 16: shortcuts, compact rows, load log

- All the Excel-style keys are in (`controller.ts` `onKeyDownCapture`): Ctrl+End, Ctrl+Shift+Home/End, Ctrl+Space, Shift+Space,
  Ctrl+A, Ctrl+Backspace, Ctrl+G / F5 (asks for a cell address), Alt+PageDown/PageUp, Shift+F10, Ctrl+S. Ctrl+Arrow,
  Ctrl+Shift+Arrow, Ctrl+F, Ctrl+Z/Y, Ctrl+C/X/V, Ctrl+D/R, Delete and F2 already worked in the engine. Shift+Alt+C toggles Compact.
- "⌨ Shortcuts" button in the workbook toolbar lists them; the Shift+Alt ones are shown in their own purple.
- Compact now also shortens rows (one-line and empty rows 18 px, wrapped rows keep their full auto-fit height).
- Admin loads are written to the activity log as `workbook.loaded` with the file name and seconds (no migration; stored in
  `metadata`). They show under "Show all" on the dashboard log.

## Batch 17: fixed font size, plain edits, load times for everyone

- Worksheets are Calibri 9 everywhere except the frozen rows/columns (the header part), which keep the size the master gives
  them (this refines the "a size set in the master is kept" rule of batch 10). Cells outside the frozen part are always 9. It is applied before the baseline, so it is not an edit.
- Bold, italic, underline and strike-through are switched off (menu, toolbar, Ctrl+B/I/U). Anything typed or pasted is
  plain text: an edit made in a formatted cell is rewritten without the old formatting.
- Every workbook load is written to the activity log as `workbook.loaded` (file name, seconds, user): Admin master editor,
  Admin view of a vendor workbook, Compare view (`Compare: <master>`) and the vendors' own workbooks
  (`POST /api/vendor/workbooks/:id/load-time`). The log's "By" column shows the user.
- Activity log: "Show only rows with load times" and "Show all" are both checked by default; lists just `workbook.loaded` entries (filtered on the
  server, `?loads=1`). Untick it for the full log.
