import { useEffect, useState, type MutableRefObject } from 'react';
import { checkCellValue } from '@shared/cell-values';
import type { MasterCell, MasterColumn, MasterRow } from '@shared/schemas/master-workbook';
import { Button } from '@/components/ui/Button';
import { Spinner } from '@/components/ui/Spinner';
import { adminApi } from '@/lib/admin-api';
import { errorMessage, useLoad } from '@/lib/use-load';
import { ErrorNote } from '../ui';
import { ColumnDialog } from './ColumnDialog';
import { ConfirmDialog } from './ConfirmDialog';
import { COLUMN_TYPE_LABELS, toInputText } from './labels';
import { useUnsavedGuard } from './use-unsaved-guard';

type CellState = { state: 'saving' } | { state: 'error'; message: string };
const cellKey = (rowId: string, columnId: string) => `${rowId}:${columnId}`;
const without = <T,>(o: Record<string, T>, k: string) => {
  const { [k]: _removed, ...rest } = o;
  void _removed;
  return rest;
};

const iconBtn =
  'inline-flex size-6 items-center justify-center rounded text-xs text-navy-600 hover:bg-navy-200 disabled:cursor-not-allowed disabled:text-navy-300 disabled:hover:bg-transparent';

/**
 * The spreadsheet-style editor for ONE worksheet. Cells save when you leave them (blur / Enter /
 * picking a value), one request per cell, so the unsaved window is a few seconds at most.
 * Rows and columns are always addressed by their stable ids, never by their index.
 */
export function SheetEditor({
  sheetId,
  readOnly,
  dirtyRef,
  notify,
  onStructureChange,
}: {
  sheetId: string;
  readOnly: boolean;
  dirtyRef: MutableRefObject<boolean>;
  notify: (tone: 'success' | 'error', text: string) => void;
  onStructureChange: () => void;
}) {
  const [showArchived, setShowArchived] = useState(false);
  const grid = useLoad(() => adminApi.getSheet(sheetId, showArchived), [sheetId, showArchived]);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [cellStates, setCellStates] = useState<Record<string, CellState>>({});
  const [local, setLocal] = useState<Record<string, MasterCell>>({});
  const [columnDialog, setColumnDialog] = useState<{ column?: MasterColumn } | null>(null);
  const [confirm, setConfirm] = useState<{ kind: 'column' | 'row'; id: string; label: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [lastSavedAt, setLastSavedAt] = useState<Date | null>(null);

  const savingCount = Object.values(cellStates).filter((s) => s.state === 'saving').length;
  const errorCount = Object.values(cellStates).filter((s) => s.state === 'error').length;
  const unsaved = Object.keys(drafts).length;
  const dirty = unsaved > 0 || savingCount > 0;
  useUnsavedGuard(dirty);
  useEffect(() => {
    dirtyRef.current = dirty;
    return () => {
      dirtyRef.current = false;
    };
  }, [dirty, dirtyRef]);

  const data = grid.data;
  const columns = data?.columns ?? [];
  const rows = data?.rows ?? [];
  const activeColumns = columns.filter((c) => !c.archived);
  const activeRows = rows.filter((r) => !r.archived);
  const editable = !readOnly;

  const currentCell = (row: MasterRow, columnId: string): MasterCell | undefined => local[cellKey(row.id, columnId)] ?? row.cells[columnId];
  const shownValue = (row: MasterRow, col: MasterColumn): string => {
    const k = cellKey(row.id, col.id);
    return k in drafts ? drafts[k]! : toInputText(currentCell(row, col.id)?.value ?? null);
  };

  function refresh() {
    setLocal({});
    grid.reload();
    onStructureChange();
  }

  /** Runs a structural change; reports failures and reloads the grid on success. */
  async function run(fn: () => Promise<unknown>, success?: string): Promise<boolean> {
    setBusy(true);
    try {
      await fn();
      if (success) notify('success', success);
      refresh();
      return true;
    } catch (e) {
      notify('error', errorMessage(e));
      refresh(); // the list may be out of date (e.g. a conflict): show the truth
      return false;
    } finally {
      setBusy(false);
    }
  }

  function edit(row: MasterRow, col: MasterColumn, value: string) {
    const k = cellKey(row.id, col.id);
    setDrafts((d) => ({ ...d, [k]: value }));
    setCellStates((s) => (s[k]?.state === 'error' ? without(s, k) : s));
  }

  async function commit(row: MasterRow, col: MasterColumn, valueOverride?: string) {
    const k = cellKey(row.id, col.id);
    const draft = valueOverride ?? drafts[k];
    if (draft === undefined) return;
    const cell = currentCell(row, col.id);
    const check = checkCellValue({ dataType: col.dataType, choices: col.choices }, draft);
    if (!check.ok) {
      setCellStates((s) => ({ ...s, [k]: { state: 'error', message: check.message } }));
      return;
    }
    const clear = () => setDrafts((d) => (d[k] === draft ? without(d, k) : d));
    if ((cell?.value ?? null) === check.value) {
      clear();
      setCellStates((s) => without(s, k));
      return;
    }
    setCellStates((s) => ({ ...s, [k]: { state: 'saving' } }));
    try {
      const res = await adminApi.setCell(row.id, col.id, check.value, cell?.version ?? 0);
      setLocal((l) => ({ ...l, [k]: { value: res.cell.value, version: res.cell.version } }));
      clear();
      setCellStates((s) => without(s, k));
      setLastSavedAt(new Date());
    } catch (e) {
      setCellStates((s) => ({ ...s, [k]: { state: 'error', message: errorMessage(e) } }));
    }
  }

  const move = (kind: 'column' | 'row', id: string, delta: -1 | 1) => {
    const ids = (kind === 'column' ? activeColumns : activeRows).map((x) => x.id);
    const i = ids.indexOf(id);
    const j = i + delta;
    if (i < 0 || j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j]!, ids[i]!];
    void run(() => (kind === 'column' ? adminApi.reorderColumns(sheetId, ids) : adminApi.reorderRows(sheetId, ids)));
  };

  if (grid.error && !data) return <ErrorNote message={grid.error} />;
  if (!data) return <Spinner label="Loading worksheet" />;

  const saveStatus =
    errorCount > 0
      ? { text: `${errorCount} cell${errorCount > 1 ? 's' : ''} not saved`, tone: 'text-red-700' }
      : savingCount > 0
        ? { text: 'Saving…', tone: 'text-navy-600' }
        : unsaved > 0
          ? { text: 'Unsaved changes', tone: 'text-amber-700' }
          : { text: lastSavedAt ? `All changes saved at ${lastSavedAt.toLocaleTimeString()}` : 'All changes saved', tone: 'text-emerald-700' };

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        {editable && (
          <>
            <Button onClick={() => setColumnDialog({})} disabled={busy || activeColumns.length >= data.limits.columns}>
              Add column
            </Button>
            <Button variant="secondary" onClick={() => void run(() => adminApi.createRows(sheetId, 1))} disabled={busy || activeColumns.length === 0 || activeRows.length >= data.limits.rows}>
              Add row
            </Button>
            <Button variant="secondary" onClick={() => void run(() => adminApi.createRows(sheetId, 10), '10 rows added')} disabled={busy || activeColumns.length === 0 || activeRows.length + 10 > data.limits.rows}>
              Add 10 rows
            </Button>
          </>
        )}
        <label className="flex items-center gap-1.5 text-sm text-navy-700">
          <input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} />
          Show archived columns and rows
        </label>
        <span role="status" aria-live="polite" className={`ml-auto text-sm font-medium ${saveStatus.tone}`}>
          {saveStatus.text}
        </span>
      </div>
      <ErrorNote message={grid.error} />

      {activeColumns.length === 0 && !columns.some((c) => c.archived) ? (
        <div className="rounded-lg border border-dashed border-navy-300 bg-white px-6 py-12 text-center">
          <p className="font-medium text-navy-900">This worksheet has no columns yet.</p>
          <p className="mt-1 text-sm text-navy-600">Columns are the fields of your template, e.g. “Make”, “Model”, “Unit price”. Add the first one to start building.</p>
          {editable && (
            <Button className="mt-4" onClick={() => setColumnDialog({})}>
              Add the first column
            </Button>
          )}
        </div>
      ) : (
        <div className="max-h-[70vh] overflow-auto rounded-lg border border-navy-200 bg-white">
          <table className="border-separate border-spacing-0 text-sm">
            <thead>
              <tr>
                <th scope="col" className="sticky left-0 top-0 z-30 w-28 min-w-28 border-b border-r border-navy-200 bg-navy-100 px-2 py-2 text-left text-xs font-semibold uppercase tracking-wide text-navy-600">
                  Row
                </th>
                {columns.map((col, i) => (
                  <th
                    key={col.id}
                    scope="col"
                    style={{ minWidth: col.width, width: col.width }}
                    className={`sticky top-0 z-20 border-b border-r border-navy-200 px-2 py-2 text-left align-top ${col.owner === 'VENDOR' ? 'bg-sky-100' : 'bg-navy-100'} ${col.archived ? 'opacity-50' : ''}`}
                  >
                    <div className="flex items-start justify-between gap-1">
                      <div className="min-w-0">
                        <p className="truncate font-semibold text-navy-900" title={col.header}>
                          {col.header}
                          {col.isRequired && <span className="ml-0.5 text-red-600" title="Required">*</span>}
                        </p>
                        <p className="text-[11px] font-normal text-navy-600">
                          {COLUMN_TYPE_LABELS[col.dataType]}
                          {col.dataType === 'CURRENCY' && col.currency ? ` · ${col.currency}` : ''}
                          {col.owner === 'VENDOR' ? ' · vendors fill' : ''}
                          {col.archived ? ' · archived' : ''}
                        </p>
                      </div>
                      {editable && (
                        <div className="flex shrink-0 items-center">
                          {col.archived ? (
                            <button type="button" className={`${iconBtn} w-auto px-1.5`} onClick={() => void run(() => adminApi.updateColumn(col.id, { archived: false }), `Column “${col.header}” restored`)}>
                              Restore
                            </button>
                          ) : (
                            <>
                              <button type="button" aria-label={`Move column ${col.header} left`} className={iconBtn} disabled={busy || activeColumns[0]?.id === col.id} onClick={() => move('column', col.id, -1)}>
                                ◀
                              </button>
                              <button type="button" aria-label={`Move column ${col.header} right`} className={iconBtn} disabled={busy || activeColumns[activeColumns.length - 1]?.id === col.id} onClick={() => move('column', col.id, 1)}>
                                ▶
                              </button>
                              <button type="button" aria-label={`Edit column ${col.header}`} className={iconBtn} onClick={() => setColumnDialog({ column: col })}>
                                ✎
                              </button>
                              <button type="button" aria-label={`Archive column ${col.header}`} className={iconBtn} onClick={() => setConfirm({ kind: 'column', id: col.id, label: col.header })}>
                                ✕
                              </button>
                            </>
                          )}
                        </div>
                      )}
                    </div>
                    <span className="sr-only">column {i + 1}</span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 && (
                <tr>
                  <td colSpan={columns.length + 1} className="px-6 py-10 text-center text-navy-600">
                    No rows yet. {editable ? 'Use “Add row” to create the first one.' : ''}
                  </td>
                </tr>
              )}
              {rows.map((row) => {
                const index = activeRows.findIndex((r) => r.id === row.id);
                return (
                  <tr key={row.id} className={row.archived ? 'opacity-50' : ''}>
                    <th scope="row" className="sticky left-0 z-10 border-b border-r border-navy-200 bg-navy-50 px-2 py-1 text-left font-normal text-navy-700">
                      <div className="flex items-center justify-between gap-1">
                        <span className="w-6 text-xs tabular-nums">{row.archived ? '—' : index + 1}</span>
                        {editable &&
                          (row.archived ? (
                            <button type="button" className={`${iconBtn} w-auto px-1.5`} onClick={() => void run(() => adminApi.updateRow(row.id, false), 'Row restored')}>
                              Restore
                            </button>
                          ) : (
                            <span className="flex">
                              <button type="button" aria-label={`Move row ${index + 1} up`} className={iconBtn} disabled={busy || index === 0} onClick={() => move('row', row.id, -1)}>
                                ▲
                              </button>
                              <button type="button" aria-label={`Move row ${index + 1} down`} className={iconBtn} disabled={busy || index === activeRows.length - 1} onClick={() => move('row', row.id, 1)}>
                                ▼
                              </button>
                              <button type="button" aria-label={`Archive row ${index + 1}`} className={iconBtn} onClick={() => setConfirm({ kind: 'row', id: row.id, label: `row ${index + 1}` })}>
                                ✕
                              </button>
                            </span>
                          ))}
                      </div>
                    </th>
                    {columns.map((col) => {
                      const k = cellKey(row.id, col.id);
                      const state = cellStates[k];
                      const disabled = !editable || row.archived || col.archived;
                      return (
                        <td key={col.id} className={`border-b border-r border-navy-100 p-0 align-top ${col.archived ? 'bg-navy-50' : 'bg-white'}`}>
                          <CellInput
                            col={col}
                            value={shownValue(row, col)}
                            disabled={disabled}
                            label={`${col.header}, row ${index + 1}`}
                            state={state}
                            onChange={(v, commitNow) => {
                              edit(row, col, v);
                              if (commitNow) void commit(row, col, v);
                            }}
                            onCommit={() => void commit(row, col)}
                          />
                          {state?.state === 'error' && <p className="px-2 pb-1 text-[11px] text-red-700">{state.message}</p>}
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {columnDialog && (
        <ColumnDialog
          {...(columnDialog.column ? { column: columnDialog.column } : {})}
          onClose={() => setColumnDialog(null)}
          onSubmit={async (body) => {
            const existing = columnDialog.column;
            if (existing) await adminApi.updateColumn(existing.id, body);
            else await adminApi.createColumn(sheetId, body);
            setColumnDialog(null);
            notify('success', existing ? 'Column saved' : 'Column added');
            refresh();
          }}
        />
      )}
      {confirm && (
        <ConfirmDialog
          title={`Archive ${confirm.kind} “${confirm.label}”?`}
          confirmLabel={`Archive ${confirm.kind}`}
          danger
          busy={busy}
          onCancel={() => setConfirm(null)}
          onConfirm={() => {
            const c = confirm;
            setConfirm(null);
            void run(
              () => (c.kind === 'column' ? adminApi.updateColumn(c.id, { archived: true }) : adminApi.updateRow(c.id, true)),
              `${c.kind === 'column' ? 'Column' : 'Row'} archived. Its data is kept; use “Show archived” to restore it.`,
            );
          }}
        >
          It disappears from the editor, but nothing is deleted: the {confirm.kind}’s identity, values and change history are kept, and it can be restored.
        </ConfirmDialog>
      )}
    </div>
  );
}

function CellInput({
  col,
  value,
  disabled,
  label,
  state,
  onChange,
  onCommit,
}: {
  col: MasterColumn;
  value: string;
  disabled: boolean;
  label: string;
  state: CellState | undefined;
  onChange: (value: string, commitNow: boolean) => void;
  onCommit: () => void;
}) {
  const ring = state?.state === 'error' ? 'ring-2 ring-inset ring-red-400' : state?.state === 'saving' ? 'bg-amber-50' : 'focus:bg-navy-50';
  const base = `block h-9 w-full bg-transparent px-2 text-sm text-navy-900 outline-none focus:ring-2 focus:ring-inset focus:ring-navy-400 disabled:text-navy-500 ${ring}`;
  const common = { 'aria-label': label, 'aria-invalid': state?.state === 'error' ? true : undefined, disabled };

  switch (col.dataType) {
    case 'BOOLEAN':
      return (
        <select {...common} className={base} value={value} onChange={(e) => onChange(e.target.value, true)}>
          <option value="" />
          <option value="true">Yes</option>
          <option value="false">No</option>
        </select>
      );
    case 'SELECT':
      return (
        <select {...common} className={base} value={value} onChange={(e) => onChange(e.target.value, true)}>
          <option value="" />
          {value && !col.choices.includes(value) && <option value={value}>{value}</option>}
          {col.choices.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
      );
    case 'DATE':
      return <input {...common} type="date" className={base} value={value} onChange={(e) => onChange(e.target.value, true)} onBlur={onCommit} />;
    case 'LONG_TEXT':
      return (
        <textarea
          {...common}
          rows={1}
          className={`${base} resize-y py-1.5 focus:h-28`}
          value={value}
          onChange={(e) => onChange(e.target.value, false)}
          onBlur={onCommit}
          onKeyDown={(e) => (e.ctrlKey || e.metaKey) && e.key === 'Enter' && e.currentTarget.blur()}
        />
      );
    case 'NUMBER':
    case 'CURRENCY':
      return (
        <input
          {...common}
          type="text"
          inputMode="decimal"
          className={`${base} text-right tabular-nums`}
          value={value}
          placeholder={col.dataType === 'CURRENCY' ? (col.currency ?? '') : ''}
          onChange={(e) => onChange(e.target.value, false)}
          onBlur={onCommit}
          onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
        />
      );
    default:
      return (
        <input {...common} type="text" className={base} value={value} onChange={(e) => onChange(e.target.value, false)} onBlur={onCommit} onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()} />
      );
  }
}
