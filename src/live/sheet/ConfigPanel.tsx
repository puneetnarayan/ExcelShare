import { useReducer, useState, type ReactNode } from 'react';
import { COLUMN_DATA_TYPES } from '../../../shared/constants.js';
import type { ColumnDataType } from '../../../shared/constants.js';
import type { CellSettings, DocColumn, DocRow, ValidationRule } from '../../../shared/sheet-document.js';
import type { SelectionInfo, SelectionRange, SheetController } from './controller.js';

/*
 * Contextual settings for whatever is selected in the sheet. Changes apply immediately, to every
 * selected cell / row / column in a single operation, and are saved with the worksheet.
 */

const TYPE_LABELS: Record<ColumnDataType, string> = {
  TEXT: 'Text',
  LONG_TEXT: 'Long text',
  NUMBER: 'Number',
  CURRENCY: 'Currency',
  DATE: 'Date',
  BOOLEAN: 'Yes / No',
  SELECT: 'Dropdown',
};
const colName = (i: number) => {
  let s = '';
  for (let x = i + 1; x > 0; x = Math.floor((x - 1) / 26)) s = String.fromCharCode(65 + ((x - 1) % 26)) + s;
  return s;
};

const unique = (xs: number[]) => [...new Set(xs)].sort((a, b) => a - b);
const span = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => a + i);

function describe(ranges: SelectionRange[]) {
  const cols = unique(ranges.filter((r) => r.kind === 'column').flatMap((r) => span(r.c1, r.c2)));
  const rows = unique(ranges.filter((r) => r.kind === 'row').flatMap((r) => span(r.r1, r.r2)));
  const cells = ranges.filter((r) => r.kind === 'cell');
  const cellCount = cells.reduce((n, r) => n + (r.r2 - r.r1 + 1) * (r.c2 - r.c1 + 1), 0);
  return { cols, rows, cells, cellCount, all: ranges.some((r) => r.kind === 'all') };
}

/** The common value of a property across the selection, or MIXED. */
const MIXED = Symbol('mixed');
function common<T>(values: T[]): T | typeof MIXED {
  if (!values.length) return MIXED;
  const first = JSON.stringify(values[0]);
  return values.every((v) => JSON.stringify(v) === first) ? values[0]! : MIXED;
}

function Section({ title, hint, children, testId }: { title: string; hint?: string; children: ReactNode; testId: string }) {
  return (
    <section data-testid={testId} className="border-b border-navy-100 px-4 py-3">
      <h3 className="text-sm font-semibold text-navy-900">{title}</h3>
      {hint && <p className="mt-0.5 text-xs text-navy-500">{hint}</p>}
      <div className="mt-2 space-y-2.5">{children}</div>
    </section>
  );
}

function Check({ label, value, onChange, testId }: { label: string; value: boolean | typeof MIXED; onChange: (v: boolean) => void; testId: string }) {
  return (
    <label className="flex items-center gap-2 text-sm text-navy-800">
      <input
        type="checkbox"
        data-testid={testId}
        className="h-4 w-4 rounded border-navy-300"
        checked={value === true}
        ref={(el) => {
          if (el) el.indeterminate = value === MIXED;
        }}
        onChange={(e) => onChange(e.target.checked)}
      />
      {label}
      {value === MIXED && <span className="text-xs text-navy-400">(mixed)</span>}
    </label>
  );
}

/** Inherit / Yes / No for a setting that can fall back to a broader level. */
function Tri({ label, value, onChange, testId, inheritLabel = 'Use default' }: { label: string; value: boolean | null | typeof MIXED; onChange: (v: boolean | null) => void; testId: string; inheritLabel?: string }) {
  return (
    <label className="block text-sm text-navy-800">
      <span className="mb-1 block">{label}</span>
      <select
        data-testid={testId}
        className="h-9 w-full rounded-md border border-navy-200 bg-white px-2 text-sm"
        value={value === MIXED ? 'mixed' : value === null ? 'inherit' : value ? 'yes' : 'no'}
        onChange={(e) => onChange(e.target.value === 'inherit' ? null : e.target.value === 'yes')}
      >
        {value === MIXED && <option value="mixed" disabled>Mixed values</option>}
        <option value="inherit">{inheritLabel}</option>
        <option value="yes">Yes</option>
        <option value="no">No</option>
      </select>
    </label>
  );
}

function TextInput({ label, value, onCommit, placeholder, testId, mixed }: { label: string; value: string; onCommit: (v: string) => void; placeholder?: string; testId: string; mixed?: boolean }) {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <label className="block text-sm text-navy-800">
      <span className="mb-1 block">{label}</span>
      <input
        data-testid={testId}
        className="h-9 w-full rounded-md border border-navy-200 bg-white px-2 text-sm"
        value={draft ?? (mixed ? '' : value)}
        placeholder={mixed ? 'Mixed values' : placeholder}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => {
          if (draft !== null && draft !== value) onCommit(draft);
          setDraft(null);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
        }}
      />
    </label>
  );
}

function RuleEditor({ value, onChange, testId, mixed }: { value: ValidationRule | null; onChange: (v: ValidationRule | null) => void; testId: string; mixed?: boolean }) {
  const type = value?.type ?? 'none';
  const [optionsDraft, setOptionsDraft] = useState<string | null>(null);
  const num = (v: string) => (v.trim() === '' ? undefined : Number(v));
  const field = (label: string, k: string, current: string | number | undefined, set: (v: string) => void, kind: 'number' | 'date' = 'number') => (
    <label key={k} className="block text-xs text-navy-700">
      {label}
      <input
        type={kind}
        data-testid={`${testId}-${k}`}
        className="mt-0.5 h-8 w-full rounded-md border border-navy-200 bg-white px-2 text-sm"
        defaultValue={current ?? ''}
        onBlur={(e) => set(e.target.value)}
      />
    </label>
  );
  return (
    <div className="space-y-2">
      <label className="block text-sm text-navy-800">
        <span className="mb-1 block">Validation rule</span>
        <select
          data-testid={`${testId}-type`}
          className="h-9 w-full rounded-md border border-navy-200 bg-white px-2 text-sm"
          value={mixed ? 'mixed' : type}
          onChange={(e) => {
            const t = e.target.value;
            if (t === 'none') onChange(null);
            else if (t === 'list') onChange({ type: 'list', options: ['Option 1'] });
            else if (t === 'number') onChange({ type: 'number' });
            else if (t === 'text') onChange({ type: 'text', maxLength: 200 });
            else if (t === 'date') onChange({ type: 'date' });
          }}
        >
          {mixed && <option value="mixed" disabled>Mixed values</option>}
          <option value="none">None</option>
          <option value="list">Dropdown list</option>
          <option value="number">Number range</option>
          <option value="text">Text length</option>
          <option value="date">Date range</option>
        </select>
      </label>
      {!mixed && value?.type === 'list' && (
        <label className="block text-xs text-navy-700">
          Options (one per line)
          <textarea
            data-testid={`${testId}-options`}
            rows={4}
            className="mt-0.5 w-full rounded-md border border-navy-200 bg-white px-2 py-1 text-sm"
            value={optionsDraft ?? value.options.join('\n')}
            onChange={(e) => setOptionsDraft(e.target.value)}
            onBlur={() => {
              if (optionsDraft === null) return;
              const options = [...new Set(optionsDraft.split('\n').map((x) => x.trim()).filter(Boolean))].slice(0, 100);
              setOptionsDraft(null);
              if (options.length) onChange({ type: 'list', options });
            }}
          />
        </label>
      )}
      {!mixed && value?.type === 'number' && (
        <div className="grid grid-cols-2 gap-2">
          {field('Minimum', 'min', value.min, (v) => onChange({ ...value, ...(num(v) !== undefined ? { min: num(v)! } : { min: undefined }) }))}
          {field('Maximum', 'max', value.max, (v) => onChange({ ...value, ...(num(v) !== undefined ? { max: num(v)! } : { max: undefined }) }))}
          <label className="col-span-2 flex items-center gap-2 text-xs text-navy-700">
            <input type="checkbox" data-testid={`${testId}-integer`} checked={!!value.integer} onChange={(e) => onChange({ ...value, integer: e.target.checked })} />
            Whole numbers only
          </label>
        </div>
      )}
      {!mixed && value?.type === 'text' && (
        <div className="grid grid-cols-2 gap-2">
          {field('Min length', 'minLength', value.minLength, (v) => onChange({ ...value, minLength: num(v) }))}
          {field('Max length', 'maxLength', value.maxLength, (v) => onChange({ ...value, maxLength: num(v) }))}
        </div>
      )}
      {!mixed && value?.type === 'date' && (
        <div className="grid grid-cols-2 gap-2">
          {field('Not before', 'min', value.min, (v) => onChange({ ...value, min: v || undefined }), 'date')}
          {field('Not after', 'max', value.max, (v) => onChange({ ...value, max: v || undefined }), 'date')}
        </div>
      )}
    </div>
  );
}

const cleanRule = (r: ValidationRule | null): ValidationRule | null => (r ? (JSON.parse(JSON.stringify(r)) as ValidationRule) : null);

export function ConfigPanel({ controller, selection, onNotice }: { controller: SheetController; selection: SelectionInfo | null; onNotice: (m: string) => void }) {
  const [, bump] = useReducer((n: number) => n + 1, 0);
  if (!selection) {
    return (
      <div data-testid="config-empty" className="p-4 text-sm text-navy-500">
        Select a cell, a row number or a column letter to configure what vendors can see and do. Hold Ctrl or Shift to select several at once; the change applies to all of them.
      </div>
    );
  }
  const sheetId = selection.sheetId;
  const sel = describe(selection.ranges);
  const guard = (fn: () => void) => {
    try {
      fn();
      bump();
    } catch (e) {
      onNotice(e instanceof Error ? e.message : 'That change could not be applied.');
    }
  };

  const colMetas: DocColumn[] = sel.cols.map((c) => controller.columnMeta(sheetId, c));
  const rowMetas: DocRow[] = sel.rows.map((r) => controller.rowMeta(sheetId, r));
  const cellCoords = sel.cells.flatMap((rg) => span(rg.r1, Math.min(rg.r2, rg.r1 + 400)).flatMap((r) => span(rg.c1, Math.min(rg.c2, rg.c1 + 100)).map((c) => ({ r, c }))));
  const cellSettings: CellSettings[] = cellCoords.slice(0, 2000).map(({ r, c }) => controller.cellSettings(sheetId, r, c));
  const patchColumns = (patch: Partial<DocColumn>) => guard(() => controller.patchColumns(sheetId, sel.cols, patch));
  const patchRows = (patch: Partial<DocRow>) => guard(() => controller.patchRows(sheetId, sel.rows, patch));
  const patchCells = (patch: Partial<Record<keyof CellSettings, unknown>>) => guard(() => controller.patchCells(sheetId, sel.cells, patch));

  const label = [
    sel.cols.length ? (sel.cols.length === 1 ? `Column ${colName(sel.cols[0]!)}` : `${sel.cols.length} columns`) : '',
    sel.rows.length ? (sel.rows.length === 1 ? `Row ${sel.rows[0]! + 1}` : `${sel.rows.length} rows`) : '',
    sel.cellCount ? (sel.cellCount === 1 ? `Cell ${colName(sel.cells[0]!.c1)}${sel.cells[0]!.r1 + 1}` : `${sel.cellCount} cells`) : '',
  ]
    .filter(Boolean)
    .join(' + ');

  const colOwner = common(colMetas.map((c) => c.owner === 'VENDOR'));
  const dataType = common(colMetas.map((c) => c.dataType));

  return (
    <div data-testid="config-panel" className="text-sm">
      <div className="border-b border-navy-100 bg-navy-50 px-4 py-3">
        <p className="text-xs uppercase tracking-wide text-navy-500">Selected</p>
        <p data-testid="config-selection" className="font-semibold text-navy-900">
          {label || 'Whole sheet'}
        </p>
      </div>

      {sel.all && <p className="px-4 py-3 text-xs text-navy-500">Select a column letter, a row number or individual cells to configure them.</p>}

      {sel.cols.length > 0 && (
        <Section testId="config-column" title={sel.cols.length === 1 ? 'Column settings' : `Column settings (${sel.cols.length} columns)`} hint="Apply to every cell in the column unless a row or cell says otherwise.">
          <Check testId="col-vendor-editable" label="Vendors can edit this column" value={colOwner} onChange={(v) => patchColumns({ owner: v ? 'VENDOR' : 'MASTER' })} />
          <Check testId="col-required" label="Vendors must fill it in (required)" value={common(colMetas.map((c) => c.isRequired))} onChange={(v) => patchColumns({ isRequired: v })} />
          <Check testId="col-visible" label="Visible to vendors" value={common(colMetas.map((c) => c.visibleToVendors))} onChange={(v) => patchColumns({ visibleToVendors: v })} />
          <label className="block text-sm text-navy-800">
            <span className="mb-1 block">Data type</span>
            <select
              data-testid="col-type"
              className="h-9 w-full rounded-md border border-navy-200 bg-white px-2 text-sm"
              value={dataType === MIXED ? 'mixed' : dataType}
              onChange={(e) => {
                const t = e.target.value as ColumnDataType;
                patchColumns(t === 'SELECT' ? { dataType: t, choices: colMetas[0]?.choices.length ? colMetas[0].choices : ['Option 1'] } : { dataType: t });
              }}
            >
              {dataType === MIXED && <option value="mixed" disabled>Mixed types</option>}
              {COLUMN_DATA_TYPES.map((t) => (
                <option key={t} value={t}>{TYPE_LABELS[t]}</option>
              ))}
            </select>
          </label>
          {dataType === 'SELECT' && (
            <RuleEditor
              testId="col-choices"
              value={{ type: 'list', options: (colMetas[0]?.choices.length ? colMetas[0].choices : ['Option 1']) as string[] }}
              mixed={common(colMetas.map((c) => c.choices)) === MIXED}
              onChange={(r) => r?.type === 'list' && patchColumns({ choices: r.options })}
            />
          )}
          <TextInput
            testId="col-default"
            label="Default value"
            placeholder="None"
            value={String(common(colMetas.map((c) => c.defaultValue)) === MIXED ? '' : (colMetas[0]?.defaultValue ?? ''))}
            mixed={common(colMetas.map((c) => c.defaultValue)) === MIXED}
            onCommit={(v) => patchColumns({ defaultValue: v === '' ? null : Number.isFinite(Number(v)) && ['NUMBER', 'CURRENCY'].includes(String(dataType)) ? Number(v) : v })}
          />
          {dataType !== 'SELECT' && (
            <RuleEditor testId="col-rule" value={cleanRule(common(colMetas.map((c) => c.validation)) === MIXED ? null : (colMetas[0]?.validation ?? null))} mixed={common(colMetas.map((c) => c.validation)) === MIXED} onChange={(r) => patchColumns({ validation: r })} />
          )}
        </Section>
      )}

      {sel.rows.length > 0 && (
        <Section testId="config-row" title={sel.rows.length === 1 ? 'Row settings' : `Row settings (${sel.rows.length} rows)`} hint="A locked row can never be edited by vendors.">
          <Tri testId="row-vendor-editable" label="Vendors can edit this row" inheritLabel="Follow each column" value={common(rowMetas.map((r) => r.vendorEditable))} onChange={(v) => patchRows({ vendorEditable: v })} />
          <Check testId="row-required" label="Required row (its open cells must be filled)" value={common(rowMetas.map((r) => r.isRequired))} onChange={(v) => patchRows({ isRequired: v })} />
          <Check testId="row-delete" label="Vendors may delete this row" value={common(rowMetas.map((r) => r.allowVendorDelete))} onChange={(v) => patchRows({ allowVendorDelete: v })} />
          <Check testId="row-lock" label="Lock row (vendors cannot edit any cell)" value={common(rowMetas.map((r) => r.isLocked))} onChange={(v) => patchRows({ isLocked: v })} />
        </Section>
      )}

      {sel.cellCount > 0 && (
        <Section testId="config-cell" title={sel.cellCount === 1 ? 'Cell settings' : `Cell settings (${sel.cellCount} cells)`} hint="Cell settings override the row and column.">
          <Tri testId="cell-vendor-editable" label="Vendors can edit this cell" inheritLabel="Follow row / column" value={common(cellSettings.map((s) => s.vendorEditable ?? null))} onChange={(v) => patchCells({ vendorEditable: v === null ? undefined : v })} />
          <Tri testId="cell-required" label="Required" inheritLabel="Follow row / column" value={common(cellSettings.map((s) => s.required ?? null))} onChange={(v) => patchCells({ required: v === null ? undefined : v })} />
          <Tri testId="cell-visible" label="Visible to vendors" inheritLabel="Follow column" value={common(cellSettings.map((s) => (s.visible === undefined ? null : s.visible)))} onChange={(v) => patchCells({ visible: v === null ? undefined : v })} />
          <TextInput
            testId="cell-default"
            label="Default value"
            placeholder="None"
            value={String(common(cellSettings.map((s) => s.defaultValue ?? null)) === MIXED ? '' : (cellSettings[0]?.defaultValue ?? ''))}
            mixed={common(cellSettings.map((s) => s.defaultValue ?? null)) === MIXED}
            onCommit={(v) => patchCells({ defaultValue: v === '' ? undefined : Number.isFinite(Number(v)) ? Number(v) : v })}
          />
          <RuleEditor testId="cell-rule" value={cleanRule(common(cellSettings.map((s) => s.validation ?? null)) === MIXED ? null : (cellSettings[0]?.validation ?? null))} mixed={common(cellSettings.map((s) => s.validation ?? null)) === MIXED} onChange={(r) => patchCells({ validation: r ?? undefined })} />
        </Section>
      )}
    </div>
  );
}
