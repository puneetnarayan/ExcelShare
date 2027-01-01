import { useMemo, useRef, useState, type Dispatch, type DragEvent, type SetStateAction } from 'react';
import { useTable } from '@/components/ui/use-table';
import type { AdminCategory } from '@shared/schemas/admin';
import { Button } from '@/components/ui/Button';
import { Field } from '@/components/ui/Field';
import { adminApi } from '@/lib/admin-api';
import { errorMessage } from '@/lib/use-load';
import { DropConfirm } from '../DropConfirm';
import { ErrorNote, SelectField } from '../ui';
import type { ImportResult } from '../sheet/xlsx-import';

type Step = { kind: 'choose' } | { kind: 'reading'; fileName: string; detail?: string } | { kind: 'preview'; result: ImportResult } | { kind: 'saving'; done: number; total: number; sheetName?: string };

/**
 * Upload an .xlsx, review exactly what was understood (and what was not), then create the workbook.
 * The file is read in the browser; nothing is saved until "Import" is pressed.
 */
export function ImportDialog({ categories, defaultCategoryId, onCancel, onDone }: { categories: AdminCategory[]; defaultCategoryId: string; onCancel: () => void; onDone: (workbookId: string) => void }) {
  const [step, setStep] = useState<Step>({ kind: 'choose' });
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [categoryId, setCategoryId] = useState(defaultCategoryId);
  const [excluded, setExcluded] = useState<Set<number>>(new Set());
  const [dragging, setDragging] = useState(false);
  const [asked, setAsked] = useState<File | null>(null);
  const [partialId, setPartialId] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const options = categories.filter((c) => c.status === 'ACTIVE');

  async function read(file: File) {
    setError(null);
    if (!/\.xlsx$/i.test(file.name)) {
      setError('Choose an Excel .xlsx file. Older .xls, .csv and macro-enabled .xlsm files must be re-saved as .xlsx first.');
      return;
    }
    setStep({ kind: 'reading', fileName: file.name });
    try {
      const { parseWorkbook } = await import('../sheet/xlsx-import');
      const result = await parseWorkbook(await file.arrayBuffer(), file.name, undefined, (detail) => setStep({ kind: 'reading', fileName: file.name, detail }));
      setName((n) => n || file.name.replace(/\.xlsx$/i, '').slice(0, 200));
      // Sheets with errors and sheets hidden in Excel start unticked; the Admin decides about hidden ones.
      setExcluded(new Set(result.sheets.flatMap((s, i) => (s.errors.length || s.hidden ? [i] : []))));
      setStep({ kind: 'preview', result });
    } catch (e) {
      setError(`The file could not be read: ${errorMessage(e)}`);
      setStep({ kind: 'choose' });
    }
  }
  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDragging(false);
    const f = e.dataTransfer.files?.[0];
    if (f) setAsked(f);
  };

  async function confirm(result: ImportResult) {
    setError(null);
    if (name.trim().length < 2) return setError('Enter a workbook name (at least 2 characters).');
    if (!categoryId) return setError('Choose a category.');
    const chosen = result.sheets.filter((_, i) => !excluded.has(i));
    if (!chosen.length) return setError('Select at least one worksheet to import.');
    // The hosting plan limits one request; check every worksheet first so nothing is created that cannot be completed.
    const { MAX_SHEET_REQUEST_BYTES } = await import('../sheet/xlsx-import');
    for (const s of chosen) {
      const d = s.doc;
      const bytes = new Blob([JSON.stringify({ baseRevision: 0, columns: d.columns, rows: d.rows, cells: d.cells, styles: d.styles, config: d.config })]).size;
      if (bytes > MAX_SHEET_REQUEST_BYTES) {
        return setError(
          `Worksheet “${s.name}” is about ${(bytes / 1024 / 1024).toFixed(1)} MB once read, which is more than the server accepts in one request (about ${(MAX_SHEET_REQUEST_BYTES / 1024 / 1024).toFixed(1)} MB). Nothing was imported. Split that worksheet into smaller worksheets or files, or clear unused formatting, and try again.`,
        );
      }
    }
    let workbookId: string | null = null;
    const picturesFailed: string[] = [];
    try {
      setStep({ kind: 'saving', done: 0, total: chosen.length });
      const created = await adminApi.createWorkbook({ name: name.trim(), categoryId, description: `Imported from ${result.fileName}` });
      workbookId = created.workbook.id;
      setPartialId(workbookId);
      let firstSheetId: string | null = created.sheets.find((s) => !s.archived)?.id ?? null;
      for (let i = 0; i < chosen.length; i++) {
        const s = chosen[i]!;
        let sheetId: string;
        if (i === 0 && firstSheetId) {
          sheetId = firstSheetId;
          firstSheetId = null;
          await adminApi.updateSheet(sheetId, { name: s.name });
        } else {
          // A name clash can only come from the new workbook itself; never stop the import for it.
          let made: string | null = null;
          for (let n = 1; !made && n <= 5; n++) {
            try {
              made = (await adminApi.createSheet(workbookId, n === 1 ? s.name : `${s.name.slice(0, 90)} (${n})`)).sheetId;
            } catch (e) {
              if (n === 5 || !/already exists/i.test(errorMessage(e))) throw e;
            }
          }
          sheetId = made!;
        }
        setStep({ kind: 'saving', done: i, total: chosen.length, sheetName: s.name });
        const d = s.doc;
        await adminApi.saveSheetDocument(sheetId, { baseRevision: 0, columns: d.columns, rows: d.rows, cells: d.cells, styles: d.styles as never, config: d.config }, { importing: true });
        // The sheet is saved first; its pictures follow one by one (each is shrunk in the browser, then uploaded). A picture that fails does
        // not undo the import: it is reported at the end.
        for (const [n, img] of s.images.entries()) {
          setStep({ kind: 'saving', done: i, total: chosen.length, sheetName: `${s.name} - picture ${n + 1} of ${s.images.length}` });
          try {
            const { shrinkImage } = await import('../../lib/image-shrink');
            const shrunk = await shrinkImage(img.bytes);
            let shownW = img.width || shrunk.naturalWidth;
            let shownH = img.height || shrunk.naturalHeight;
            if (img.fitCell) {
              // A picture that sat inside a cell: as large as fits in the cell, keeping its proportions.
              const k = Math.min(img.fitCell.width / shrunk.naturalWidth, img.fitCell.height / shrunk.naturalHeight);
              shownW = Math.max(4, Math.round(shrunk.naturalWidth * k));
              shownH = Math.max(4, Math.round(shrunk.naturalHeight * k));
            }
            await adminApi.addSheetImage(sheetId, {
              data: shrunk.data,
              mime: shrunk.mime,
              width: shrunk.width,
              height: shrunk.height,
              columnId: d.columns[img.col]?.id ?? null,
              rowId: d.rows[img.row]?.id ?? null,
              col: img.col,
              row: img.row,
              colOffset: Math.min(5000, img.colOffset),
              rowOffset: Math.min(5000, img.rowOffset),
              displayWidth: Math.min(5000, Math.max(4, shownW)),
              displayHeight: Math.min(5000, Math.max(4, shownH)),
            });
          } catch (e) {
            picturesFailed.push(`${s.name}, picture ${n + 1}: ${errorMessage(e)}`);
          }
        }
        setStep({ kind: 'saving', done: i + 1, total: chosen.length, sheetName: s.name });
      }
      if (picturesFailed.length) {
        setError(`The workbook was imported, but ${picturesFailed.length} picture(s) could not be added (${picturesFailed.slice(0, 3).join('; ')}${picturesFailed.length > 3 ? '; …' : ''}). You can open the workbook now.`);
        setStep({ kind: 'preview', result });
        return;
      }
      onDone(workbookId);
    } catch (e) {
      setError(
        workbookId
          ? `The import stopped part-way: ${errorMessage(e)} The workbook was created with the worksheets imported so far; you can open it, or close this window and import again under a different name.`
          : errorMessage(e),
      );
      setStep({ kind: 'preview', result });
    }
  }

  const preview = step.kind === 'preview' ? step.result : null;
  const blocked = !!preview && preview.errors.length > 0;

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-navy-900/40 p-4" role="presentation">
      <div role="dialog" aria-modal="true" aria-label="Import Excel workbook" data-testid="import-dialog" className="my-8 w-full max-w-3xl space-y-2.5 rounded-lg bg-white p-3 shadow-xl">
        <h2 className="text-base font-semibold text-navy-900">Import an Excel workbook</h2>
        {asked && (
          <DropConfirm fileName={asked.name} onCancel={() => setAsked(null)} onContinue={() => { setAsked(null); void read(asked); }}>
            <p>Read this file to make a new master workbook. Nothing is saved until you press Import.</p>
          </DropConfirm>
        )}
        <ErrorNote message={error} />
        {partialId && error && (
          <Button variant="secondary" onClick={() => onDone(partialId)}>
            Open the partly imported workbook
          </Button>
        )}

        {(step.kind === 'choose' || step.kind === 'reading') && (
          <div
            data-testid="import-dropzone"
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={onDrop}
            className={`rounded-lg border-2 border-dashed p-8 text-center ${dragging ? 'border-navy-600 bg-navy-50' : 'border-navy-400'}`}
          >
            {step.kind === 'reading' ? (
              <p className="text-sm text-navy-700" role="status">
                Reading {step.fileName}…
                {step.detail && (
                  <span className="mt-1 block text-xs text-navy-500" data-testid="import-reading-detail">
                    {step.detail}
                  </span>
                )}
              </p>
            ) : (
              <>
                <p className="text-sm text-navy-800">Drag an .xlsx file here, or</p>
                <Button className="mt-3" variant="secondary" onClick={() => input.current?.click()}>
                  Choose a file
                </Button>
                <input
                  ref={input}
                  data-testid="import-file"
                  type="file"
                  accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                  className="sr-only"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    e.target.value = '';
                    if (f) void read(f);
                  }}
                />
                <p className="mt-3 text-xs text-navy-500">There is no fixed file-size limit. The file is read in your browser; nothing is saved until you confirm. If a worksheet is too large for the server you will be told which one.</p>
              </>
            )}
          </div>
        )}

        {preview && (
          <div className="space-y-2.5" data-testid="import-preview">
            <p className="text-sm text-navy-700">
              <span className="font-medium">{preview.fileName}</span>: {preview.sheets.length} worksheet{preview.sheets.length === 1 ? '' : 's'} found. Review what will be imported.
            </p>
            {preview.errors.length > 0 && (
              <div role="alert" className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-800">
                <p className="font-medium">This file cannot be imported</p>
                <ul className="list-disc pl-5">
                  {preview.errors.map((m, i) => (
                    <li key={i}>{m.message}</li>
                  ))}
                </ul>
              </div>
            )}
            {preview.unsupported.length > 0 && (
              <div data-testid="import-unsupported" className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
                <p className="font-medium">Not imported (not supported)</p>
                <ul className="list-disc pl-5">
                  {preview.unsupported.map((u, i) => (
                    <li key={i}>
                      <span className="font-medium">{u.feature}</span>: {u.detail}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {preview.sheets.some((s) => s.hidden) && (
              <div role="alert" data-testid="import-hidden" className="rounded-md border border-blue-300 bg-blue-50 p-3 text-sm text-blue-900">
                <p className="font-medium">
                  {preview.sheets.filter((s) => s.hidden).length} hidden worksheet{preview.sheets.filter((s) => s.hidden).length === 1 ? '' : 's'} found in this file
                </p>
                <p>
                  Hidden in Excel: {preview.sheets.filter((s) => s.hidden).map((s) => s.name).join(', ')}. They are not ticked. Tick “Import” in the table below for any you want to add; they will be shown as normal worksheets.
                </p>
              </div>
            )}
            {preview.warnings.length > 0 && (
              <div data-testid="import-warnings" className="rounded-md border border-amber-200 bg-amber-50/60 p-3 text-sm text-amber-900">
                <p className="font-medium">Imported approximately</p>
                <ul className="list-disc pl-5">
                  {preview.warnings.map((w, i) => (
                    <li key={i}>
                      {w.sheet ? `${w.sheet}: ` : ''}
                      {w.message}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <div className="overflow-x-auto">
              <ImportSheetsTable sheets={preview.sheets} excluded={excluded} setExcluded={setExcluded} />
            </div>
            <p className="text-xs text-navy-500">
              Imported columns start as Master-owned text columns: vendors cannot edit anything until you open it up in the editor.
            </p>
            {!blocked && (
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Workbook name" value={name} onChange={(e) => setName(e.target.value)} maxLength={200} />
                <SelectField label="Category" value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
                  <option value="">Select a package…</option>
                  {options.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} ({c.code})
                    </option>
                  ))}
                </SelectField>
              </div>
            )}
          </div>
        )}

        {step.kind === 'saving' && (
          <p role="status" className="text-sm text-navy-700">
            Importing worksheet {Math.min(step.done + 1, step.total)} of {step.total}{step.sheetName ? `: ${step.sheetName}` : ''}…
          </p>
        )}

        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onCancel} disabled={step.kind === 'saving'}>
            Cancel
          </Button>
          {preview && !blocked && (
            <Button data-testid="import-confirm" onClick={() => void confirm(preview)}>
              Import workbook
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}

type Preview = ImportResult['sheets'][number];
const IMPORT_COLUMNS: ReadonlyArray<readonly [string, (s: Preview) => string | number]> = [
  ['Worksheet', (s) => s.name],
  ['Rows', (s) => s.stats.rows],
  ['Columns', (s) => s.stats.columns],
  ['Cells', (s) => s.stats.cells],
  ['Formulas', (s) => s.stats.formulas],
  ['Merged', (s) => s.stats.merges],
  ['Formatted', (s) => s.stats.styledCells],
  ['Dropdowns', (s) => s.stats.dropdowns],
];

/** The worksheets of the file; `excluded` holds their places in the FILE, whatever the order on screen. */
function ImportSheetsTable({ sheets, excluded, setExcluded }: { sheets: Preview[]; excluded: Set<number>; setExcluded: Dispatch<SetStateAction<Set<number>>> }) {
  const rows = useMemo(() => sheets.map((s, i) => ({ s, i })), [sheets]);
  const t = useTable('import-sheets', rows, IMPORT_COLUMNS.map(([head, get]) => ({ head, sort: (r: { s: Preview }) => get(r.s) })));
  return (
    <>
      {t.bar}
      <table className="w-full text-left text-sm" data-testid="import-sheets">
        <thead className="text-xs uppercase text-navy-500">
          <tr>
            <th className="py-1 pr-2">Import</th>
            {IMPORT_COLUMNS.map(([h]) => t.th(h, 'pr-2'))}
          </tr>
        </thead>
        <tbody>
          {t.empty(9, '')}
          {t.items.map((g) => g.kind === 'group' ? t.headerRow(g, 9) : (({ s, i }) => (
            <tr key={i} className="border-t border-navy-100 align-top">
              <td className="py-1.5 pr-2">
                <input
                  type="checkbox"
                  aria-label={`Import ${s.name}`}
                  disabled={s.errors.length > 0}
                  checked={!excluded.has(i)}
                  onChange={(e) =>
                    setExcluded((prev) => {
                      const next = new Set(prev);
                      if (e.target.checked) next.delete(i);
                      else next.add(i);
                      return next;
                    })
                  }
                />
              </td>
              <td className="pr-2 font-medium">
                {s.name}
                {s.hidden && <span className="ml-1.5 rounded bg-blue-100 px-1.5 py-0.5 text-xs font-normal text-blue-800">{s.hidden === 'veryHidden' ? 'Very hidden' : 'Hidden'} in Excel</span>}
                {s.errors.map((m, j) => (
                  <p key={j} className="text-xs font-normal text-red-700">
                    {m} This worksheet will be skipped.
                  </p>
                ))}
              </td>
              <td className="pr-2">{s.stats.rows}</td>
              <td className="pr-2">{s.stats.columns}</td>
              <td className="pr-2">{s.stats.cells}</td>
              <td className="pr-2">{s.stats.formulas}</td>
              <td className="pr-2">{s.stats.merges}</td>
              <td className="pr-2">{s.stats.styledCells}</td>
              <td>{s.stats.dropdowns}</td>
            </tr>
          ))(g.row))}
        </tbody>
      </table>
    </>
  );
}
