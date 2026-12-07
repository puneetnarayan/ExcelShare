# Phase 4 - Master Workbook Engine

Admin-only creation and editing of Excel-style master workbooks. Vendor copies, synchronisation,
comparison, submission and exports are **not** part of this phase; the data model is ready for them.

## Data model (reused, one additive migration)

All tables already existed from Phase 1 (`master_workbooks`, `master_sheets`, `master_columns`, `master_rows`,
`master_cells`, `schema_versions`, `cell_change_history`). Phase 4 adds only migration
`drizzle/0003_master_workbook_column_types.sql`:

```sql
ALTER TYPE "public"."column_data_type" ADD VALUE 'CURRENCY';
ALTER TYPE "public"."column_data_type" ADD VALUE 'LONG_TEXT';
```

| Requirement | Where it lives |
|---|---|
| Text, Number, Date, Boolean, Dropdown | existing enum values `TEXT`, `NUMBER`, `DATE`, `BOOLEAN`, `SELECT` |
| Currency, Long text | the two new enum values |
| Dropdown options, default value, currency code | `master_columns.options` (jsonb): `{ choices, defaultValue, currency }` |
| "Editable by vendors" | `master_columns.owner` (`VENDOR` = vendors fill it in future phases, `MASTER` = Admin only) |
| Required | `master_columns.is_required` |
| Workbook name, description, category, status, dates | `master_workbooks` (`status` DRAFT/PUBLISHED/ARCHIVED, `created_at`, `updated_at`, `archived_at`) |

### Stable identity rules (what vendor workbooks will depend on)

- Every workbook, sheet, column, row and cell has a database-generated UUID that never changes or is reused.
  Names and headers are labels, order is an integer `position`: renaming and reordering touch only those fields.
- Nothing is deleted. "Remove" = archive (`archived_at`, plus `archived_version`). Foreign keys are `ON DELETE RESTRICT`.
- Cells are addressed by `(row id, column id)`; composite foreign keys guarantee both belong to the same sheet.
- Structural items record `introduced_version` / `archived_version`. Until a version is published (a later phase)
  every edit belongs to the **working version** `current_version + 1`; `current_version` stays 0.
- An item archived in a published version cannot be restored (it would rewrite history); items archived in the
  unpublished working version can.
- Every cell change appends to the append-only `cell_change_history` (scope `MASTER`), including default-value fills
  and type-change normalisations. Important operations are written to `activity_logs` (no cell contents).
- Each structural operation runs in one transaction that first locks the workbook row, so concurrent edits to one
  workbook are serialised. A cell save uses an optional `expectedVersion` (409 on conflict).

### Limits

50 worksheets per workbook, 100 columns and 2,000 rows per worksheet, 100 rows per "add rows" request,
1,000 characters per Text cell, 20,000 per Long text cell, 100 dropdown options.

## API (all `/api/admin/*`, ADMIN only; vendors get 403, anonymous 401)

| Method and path | Purpose |
|---|---|
| `GET /master-workbooks?q=&status=&categoryId=` | list (default hides archived; `status=ALL` shows everything) |
| `POST /master-workbooks` | create (name, description, category; also creates "Sheet 1") |
| `GET` / `PATCH /master-workbooks/:id` | detail with worksheets / rename, description, category, `archived: true|false` |
| `POST /master-workbooks/:id/sheets` | add worksheet |
| `POST /master-workbooks/:id/sheets/reorder` | `{ ids }` = the complete ordered list of active worksheet ids |
| `GET` / `PATCH /sheets/:id` | full grid (`?includeArchived=true`) / rename, archive, restore |
| `POST /sheets/:id/columns`, `POST /sheets/:id/columns/reorder` | add column / reorder |
| `PATCH /columns/:id` | header, type, owner, required, width, options, default, archive, restore |
| `POST /sheets/:id/rows`, `POST /sheets/:id/rows/reorder` | add 1-100 rows / reorder |
| `PATCH /rows/:id` | archive or restore |
| `PUT /rows/:rowId/cells/:columnId` | set one cell `{ value, expectedVersion? }` |

Changing a column's type or dropdown options is refused (409) if any stored value would become invalid; compatible
values are normalised (text "12" becomes number 12) with a version bump and a history entry.

## Preview safeguards (shared Neon database)

Unchanged and enforced here too: in Vercel Preview a new workbook code is forced to start with `TEST_`, and existing
non-`TEST_` workbooks cannot be changed (403 `test_records_only`). Reading stays allowed. Opt-out is the existing
`PREVIEW_ALLOW_NON_TEST_RECORDS=true`. Production behaves exactly as before.

## Applying migration 0003 (guarded workflows, nothing runs automatically)

Migration 0003 is additive and touches no data. Impact: two enum values are added to `column_data_type`. Existing
tables, rows and the Phase 1/2 Production code are unaffected (they never use the new values).

1. Make the plan workflow available (default-branch step from `docs/cloud-setup.md`) and run
   **Database migration PLAN (read-only)** from the branch that contains 0003. Expected: `Pending: 0003_master_workbook_column_types`.
2. After you approve: create a Neon restore point, then run **Database migration APPLY** with the same endpoint and
   database and `confirm = apply-migrations`.
3. Run the plan again: expect `Pending: none`.

Until 0003 is applied, creating **Currency** or **Long text** columns fails with a database error; every other
Phase 4 feature works on the schema that is already live.

## Phase 4B - Excel-style editor, XLSX import, vendor editor, status bar

### Editor (Univer, Apache-2.0)
The grid is [Univer](https://github.com/dream-num/univer) (`@univerjs/presets`, sheets core, data validation, find/replace), loaded lazily
so only people who open a worksheet download it. Its own XLSX import/export is a paid "Pro" feature and is **not** used; import is done
with ExcelJS (MIT) in the browser. See `docs/spreadsheet-evaluation.md` for the library comparison and licensing.

### Where things live
- `shared/sheet-document.ts` - the document model, permission precedence (`effectiveCellAccess`) and validation rules. Used by the browser **and** the server.
- `server/services/sheet-document.ts` - Admin load/save of a whole sheet in one transaction (row-locked, optimistic `baseRevision`, 409 on conflict). Rows/columns that disappear are archived, never deleted.
- `server/services/vendor-sheets.ts` + `server/routes/vendor-sheets.ts` - vendor read/write/submit (`/api/vendor/workbooks/...`). Hidden columns/cells are removed server-side, master formulas are not sent, every write is re-checked cell by cell, vendor data goes only to `vendor_responses`.
- `src/live/sheet/*` - adapter (document <-> Univer), controller (autosave, vendor guard, config), config panel, XLSX import.
- `src/components/layout/StatusBar.tsx` + `GET /api/health/db` - the persistent status bar.

### Permissions (selection-based, stored in the database)
Cell > Row > Column. Hidden always wins; a locked row is never editable; otherwise
`cell.vendorEditable ?? row.vendorEditable ?? (column.owner === 'VENDOR')`. Required = editable and (`cell.required ?? (row.isRequired || column.isRequired)`).
Validation: cell rule, else column rule, else the column's dropdown choices. All of this is enforced by the API as well as the UI.

### Saving
Edits are debounced (1.5 s) and only changed cells are sent. States: *Unsaved changes*, *Saving…*, *All changes saved*, *Not saved* (retry) and *Reload needed* (another editor saved first).
Leaving the page with unsaved changes prompts (in-app navigation and tab close; the browser Back button is not intercepted).

### XLSX import
Admin > Master workbooks > **Upload .xlsx** (drag and drop or file picker). The file is parsed locally, a preview lists each sheet's size, formulas, merges, formatted cells and dropdowns,
plus *unsupported* features (charts, pivots, images, comments, macros, external links, conditional formatting, sheet protection, named ranges...) and *approximate* items. Nothing is saved until
**Import workbook** is pressed. There is no fixed file-size limit (the file is read in the browser); a worksheet whose data exceeds about 4.4 MB per server request (Vercel Hobby limit is about 4.5 MB), or the row/column/cell limits, is refused with a message, never truncated. Imported columns start Master-owned (vendors cannot edit anything until opened up).

### Migrations
`0003` (CURRENCY / LONG_TEXT enum values) and `0004` (additive columns for the engine) are **not** applied by anything automatically. Use the guarded plan -> apply workflows.

### Known limits
Vendor row deletion (`allowVendorDelete`) is stored but there is no vendor delete endpoint yet. Univer's own Data Validation dialog rules are not persisted (use the config panel).
Rich-text runs are flattened to plain text. Date validation rules are not imported. Merges/freeze are stored as indexes within an atomic save.

## Phase 4C - Settings drawer, column lock toggle, local cache and controlled sync

### Settings panel
The cell/row/column settings panel is closed by default and opens from the **Settings** button above the grid (close with the button again or the x in the panel). The grid takes the full width when it is closed and no space is reserved. The choice is remembered for the browser session (`sessionStorage`).

### Column lock toggle (Admin)
Double-clicking a column header toggles that column between *editable by vendors* (owner VENDOR) and *locked* (owner MASTER). Headers show a lock / open-lock badge (green tint when open) and a short notice confirms the change. It uses the existing column setting, so the precedence is unchanged: **hidden > locked row > cell override > row override > column**. A cell with its own explicit setting keeps it; the notice says how many such cells the column has. The vendor API checks the current setting on every write, so a change made while a vendor has the sheet open applies to their next save (403). Presses on a column border (resize / auto-fit) never toggle. The same setting is available in the panel ("Vendors can edit this column").

### Local cache and sync
1. Every edit updates the grid immediately.
2. Within ~250 ms (at most every 2 s while typing continues) the pending **diff** is written to IndexedDB (`bhq-sheet-drafts`).
3. After 15 s without edits the diff is sent to the server in one request; no unsynced change waits longer than **10 minutes**. *Save now* syncs immediately. Leaving the tab/page, and coming back online, also trigger a sync (best effort; the change is already on the device).
4. Failures keep the draft and retry with growing delays (5 s, 15 s, 45 s ... up to 5 min); *Retry now* resets the delay. Offline, nothing is sent and the status says so.
5. Only what was actually synced is removed from the cache; edits made while a request is in flight stay.

Status text: *Saving locally…* -> *Saved on this device · syncing soon* -> *Syncing…* -> *All changes saved*, or *Sync failed* (with Retry).

**Integrity.** The server's revision check (admin) and per-answer version check (vendor) are unchanged. A draft is re-applied after a reload only if the sheet's revision is the one it was made against (vendor: each answer's version still matches and the cell is still editable). Otherwise it is **not applied**: the editor shows the server data and offers to discard the old draft. A sync whose reply was lost is recognised on retry (the server already holds the same content) and is not reported as a conflict. Admin master data and vendor responses use separate cache keys (`admin:<user>:...` / `vendor:<user>:<vendor workbook>:...`) and separate endpoints.

**Security.** Drafts contain only unsynced cell edits. IndexedDB is not encrypted: anyone with access to the signed-in browser profile can read it, so it is emptied at sign-out (after trying to sync; if something could not be sent you are asked first), other users' drafts are purged at sign-in, and drafts older than 30 days are ignored.

**Limits.** New/renamed/archived/reordered worksheet *tabs* are not part of a draft and are sent within ~1.5 s instead. Browsers do not guarantee code runs on shutdown (keepalive requests are capped at ~64 KB, larger changes rely on the local copy). Two people editing the same sheet is still "first save wins": the second gets *Reload needed*, their edits stay in the cache and are offered back only if the sheet is unchanged.

### Main menu
The left menu is collapsed on every page; the ☰ button in the header opens/closes it. Workbook editor pages use almost the full window width.

## Phase 5 - Vendor assignment and workbook generation

**No database change.** Phase 1 already has `vendor_assignments` (one per master + vendor), `vendor_workbooks` and `vendor_sheets`; Phase 5 only writes to them.

- Master workbook page: **Menu -> Assign vendors**. Lists every ACTIVE vendor not yet assigned (filterable, multi-select) and a table of assigned vendors with assignment status, workbook status (Not started / In progress / Submitted / ...), latest submission round and date, and last activity.
- `GET /api/admin/master-workbooks/:id/assignments` (overview) and `POST` with `{ vendorIds }` (assign; ADMIN only, 50 vendors max).
- One transaction per request: the master row is locked, every vendor is checked (exists, ACTIVE), and for each vendor an assignment, a vendor workbook and one vendor sheet per active master worksheet are created. Any failure rolls back everything.
- Workbook code = master **category code** + `_` + vendor code (`BHQ_PLC_ABB`, file `BHQ_PLC_ABB.xlsx`). If another master of the same category already used it for that vendor, `_2`, `_3` ... is appended. One vendor can hold workbooks from any number of categories.
- Idempotent: assigning again creates nothing; it only adds worksheets that were added to the master afterwards, and re-activates a revoked assignment.
- Independence: the structure (columns, rows, cell permissions, validations, formatting) is read from the master by stable ids when the vendor opens the workbook, so permissions and restrictions are exactly the master's. Vendor answers go only to `vendor_responses` of that vendor's own `vendor_sheet`; there is no write path into `master_*` tables or another vendor's rows (tests assert both).
- Preview safeguard: in Preview the master and every selected vendor must be TEST_ records (403 `test_records_only`).
- Not included: revoking an assignment, publishing master versions and syncing structure changes to vendors (a later phase). Adding a worksheet to the master reaches vendors by assigning again.

## Phase 6 - Vendor editing, submission and review

**No database change.** Uses `vendor_responses`, `submissions` (one row per round), `vendor_workbooks.status` and `activity_logs` as designed in Phase 1.

**Vendor** (`/vendor`, `/vendor/workbooks/:id`): sees only its own workbooks (status: Not started / Draft saved / Submitted / Changes requested / Approved), opens the same Univer editor, edits only the cells the Admin opened (locked, hidden and master cells are refused by the server on every write), mandatory fields block *Submit* (listed by sheet, row and column) and dropdown / number / date rules are enforced client- and server-side. **Save draft** writes immediately (the editor also saves automatically); drafts survive logout and reload. **Submit** (Menu) creates a submission round and makes the workbook read-only; further writes get 409.

**Admin review** (master workbook -> Menu -> Assign vendors, per vendor): *Open*, *Approve*, *Request changes* (comment required) and, for an approved workbook, *Reopen*. `POST /api/admin/vendor-workbooks/:id/review { action: approve | reopen, comment }`. Request changes / Reopen put the workbook in REOPENED, show the vendor the comment, and keep every earlier answer; the next submission is round N+1. History (rounds, reviewer comments, reopen reasons, dates) is kept and shown in the workbook's Menu; nothing is deleted.

**Admin edits of a vendor workbook** (`/admin/vendor-workbooks/:id`, `GET/PUT /api/admin/vendor-workbooks/:id/sheets/:sheetId/document|responses`): the Admin sees every column (including ones hidden from the vendor), master formulas and the vendor's answers, and may edit every cell, including cells locked for vendors, in any status. Value type and validation rules still apply. Edits are stored only in that vendor workbook's `vendor_responses` (never `master_*`, never another vendor's rows) and are shown to the vendor as read-only values on locked cells; hidden cells are never sent to the vendor. A vendor's own earlier answer in a cell that is locked afterwards is not displayed. Formatting and structure are not editable here (they come from the master). Changes are recorded in `cell_change_history` (author = Admin) and `activity_logs` (`vendor_responses.admin_saved`).

**Audit trail**: `vendor_responses.saved`, `vendor_responses.admin_saved`, `vendor_workbook.submitted`, `vendor_workbook.approved`, `vendor_workbook.reopened`, each with vendor, vendor workbook and master ids (no cell contents). Preview: Admin edits and reviews of non-`TEST_` vendor workbooks are refused (403).

## Publishing and the Vendors tab

- **Publish**: the master editor's menu has *Publish workbook* (*Publish changes* once published). It sends `PATCH /api/admin/master-workbooks/:id { publish: true }`, sets status `PUBLISHED` and `currentVersion = workingVersion` (so v1, v2, ...), and writes a `master_workbook.published` audit entry. Archived workbooks cannot be published; the Preview TEST_ guard applies. Only content saved before publishing is included.
- **Vendors tab**: the vendors list shows a Workbooks count; the vendor page lists every workbook generated for that vendor (category, master, status, latest submission, Open, and approve / request changes / reopen). `GET /api/admin/vendors/:id` returns `workbooks`.

## Editable codes, delete icons, vendor passwords, colour and unfreeze

- **Codes are editable** for categories, vendors and master workbooks. Changing a category or vendor code renames the vendor workbooks built from it (`<category>_<vendor>`, `_2` on collision); all links use ids, so nothing breaks. Duplicates return 409; Preview still requires `TEST_` codes.
- **Delete icon** (trash) on categories, workbooks, vendors and vendor users. It archives / deactivates after a confirmation: every foreign key and the audit log are `restrict`, so nothing is physically erased. Restore with Activate / Restore.
- **Vendor users**: Admin creates them on the vendor page (Add user). The Admin may type the first password or leave it blank for a generated one; it is shown once, never emailed, and the user must change it at first sign-in.
- **Sheet (Admin)**: Freeze menu has Unfreeze rows / Unfreeze columns; a Colour menu fills selected cells, rows or columns with a pastel (column names are not coloured) or clears the fill.

## Phase 7: vendor comparison dashboard

- **Where**: Admin menu > *Compare vendors* (`/admin/compare`). Filters: category, workbook, vendor (overview), plus vendor tick-boxes and worksheet inside a comparison. State is kept in the URL (`?workbook=&vendors=&sheet=`).
- **API** (Admin only, read-only, permission `comparison:read`): `GET /api/admin/comparison?categoryId=&vendorId=` (workbooks with assigned vendors and status counts) and `GET /api/admin/comparison/:masterId?vendorIds=a,b&sheetId=`.
- **What is compared**: every field a vendor can fill (visible + vendor-editable per `effectiveCellAccess`), one line per row x field, with the master row's values as context. Master-only, locked and hidden cells are never included. A default value counts as answered (same rule as Submit).
- **Per vendor**: status, latest submission round, completion % (answered / fillable fields), mandatory fields still pending, Open workbook (`/admin/vendor-workbooks/:id`) and approve / request changes / reopen.
- **Differences**: lines are marked *different* (>=2 distinct answers, case-insensitive), *partial* (some vendors have not answered), *same* or *empty*; for number / currency fields the lowest and highest values are highlighted. Views: all / differences only / pending answers.
- **Correctness**: vendors come only from ACTIVE assignments of that master; answers are read through each vendor's own `vendor_sheets`, so values cannot cross vendors or workbooks. Revoked assignments are excluded. Capped at 5 000 lines per request (pick one worksheet for more).
- Admin-entered overrides in cells that are locked for vendors are not part of the comparison (those fields are not vendor-fillable).

## Phase 8 – Excel & PDF export (Admin only)

Admin can export from three places via **Export to Excel / PDF** (master editor, admin vendor-workbook page) or **Export report** (comparison page). Files are generated in the browser (ExcelJS; jsPDF + jspdf-autotable, both lazy-loaded) from the **saved** version, then an audit entry (`export.<kind>`) is posted to `POST /api/admin/exports`.

File names: `<CODE>_<NAME>_<master|vendor_comparison>_<YYYY-MM-DD>.<xlsx|pdf>`; vendor workbooks use their code (e.g. `BHQ_PLC_ABB_2026-12-05.xlsx`).

- **Workbook Excel**: sheet names, values, formulas (with cached result), fonts/fills/borders/alignment/wrap, number formats, merges, column widths, row heights, frozen panes, list/number validation, optional "Export info" sheet.
- **Workbook PDF**: landscape A4, merges, fills, text styles, page footers.
- **Comparison**: options for Summary, lines (all / differences only / none) and Pending fields. Excel has Summary, Comparison (highlighted differences, lowest/highest) and Pending fields sheets.

Known limitations: list validation is skipped if options contain commas/quotes or exceed 250 chars; text-length/date validation, charts, images, conditional formats and named ranges are not stored by the editor so are not exported; PDF uses Latin-1 fonts (non-Latin characters become `?`, ₹ becomes `Rs.`) and limited number formats; unsaved editor changes are not exported; comparison export reflects the on-screen filters.
