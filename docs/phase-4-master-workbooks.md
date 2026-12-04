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
