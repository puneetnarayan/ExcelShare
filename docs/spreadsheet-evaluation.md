# Spreadsheet / grid library evaluation (Phase 1 desk research)

**Status: nothing is installed and nothing was benchmarked.** Phase 1 ships only a static
layout shell (`src/components/spreadsheet/SheetShell.tsx`). This document records what
was checked so the Phase 2 decision is made deliberately, with a short spike, instead of
by assumption. Feature claims marked *verify* come from general knowledge, not from
testing, and must be confirmed against current vendor docs.

## Requirements (from the brief)
Cell editing, keyboard navigation, column resizing, row operations, large datasets,
Excel-like feel. Plus project-specific needs: per-column read-only (MASTER vs VENDOR
ownership), per-cell change events (for `cell_change_history` and autosave), stable
row/column ids (our UUIDs), commercial-use-friendly licence, React 19 compatibility.

## Facts gathered from the npm registry (2026-12-04)

| Library | Version | Licence field | React peer | Notes |
|---|---|---|---|---|
| `@univerjs/presets` (Univer) | 1.6.2 | Apache-2.0 | n/a (framework-agnostic) | Full spreadsheet incl. formulas; actively published (modified 2026-12-02) |
| `ag-grid-community` | 36.3.0 | MIT | not declared in output | Data grid. *Verify*: range selection, clipboard ranges and fill handle are, to my knowledge, Enterprise-only features |
| `react-datasheet-grid` | 4.11.6 | MIT | React 15-19 | Lightweight Excel-like editable grid; *verify* virtualization and large-data behaviour |
| `@glideapps/glide-data-grid` | 6.0.3 | MIT | **React ≤ 18** | Canvas grid, built for very large data; peer range excludes React 19, so it conflicts with this project today |
| `handsontable` | 19.0.0 | **Custom (`SEE LICENSE IN LICENSE.txt`)** | - | Most Excel-like; read the licence: commercial use may require a paid licence |
| `hyperformula` | 4.0.0 | **Custom (`SEE LICENSE IN LICENSE.txt`)** | - | Formula engine only; same licence caveat |
| `@fortune-sheet/react` | 1.0.4 | MIT | React ≥ 18.2 | Excel-like sheet; last published 2025-11 (less recent activity) |
| `jspreadsheet-ce` | 5.0.4 | (none shown) | - | Licence unclear from registry; not considered further |

## Preliminary assessment
* **Univer** is the only candidate that is both permissively licensed and a *complete*
  spreadsheet (formulas, rich formatting, import/export hooks). Cost: bundle size and a
  larger integration surface; its data model must be mapped onto our row/column UUIDs.
* **AG Grid Community** is a robust grid with excellent large-data behaviour but may lack
  the Excel-style range/clipboard features unless the paid edition is used (*verify*).
* **react-datasheet-grid** is the lowest-risk "good enough" editable grid if vendors only
  need to fill cells (no formulas) - likely sufficient for questionnaire-style sheets.
* **Glide Data Grid** is excluded unless it adds React 19 support.
* **Handsontable / HyperFormula**: only if the licence terms are acceptable to JSW Steel.

## Recommended Phase 2 spike (1-2 days)
Build the same vertical slice in the top two candidates (suggest **Univer** and
**react-datasheet-grid**, with AG Grid Community as the alternate):
1. 5,000 rows x 30 columns, MASTER columns read-only, VENDOR columns editable.
2. Keyboard navigation, copy/paste from Excel, column resize, insert/archive row.
3. A per-cell `onChange(rowId, columnId, old, new)` hook wired to a debounced autosave.
4. Measure bundle size, scroll performance, and effort to map our UUID ids.

**Decision rule:** if vendors need formulas or heavy Excel formatting → Univer; if sheets
are structured questionnaires → react-datasheet-grid. Decide with the spike's numbers.
