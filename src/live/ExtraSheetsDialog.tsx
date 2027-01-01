import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/Button';
import { adminApi } from '@/lib/admin-api';
import { useAutoClose } from '@/lib/use-auto-close';
import { errorMessage } from '@/lib/use-load';
import { ErrorNote } from './ui';
import { adminVendorApi } from './vendor-api';
import { ConfirmDialog } from './editor/ConfirmDialog';
import { namesAfterAdding } from '@shared/sheet-names';
import type { DeliverSharedSheetsResult } from '@shared/schemas/master-workbook';
import { asExtraSheetDocument, asSharedSheetDocument, newSheetIndexes } from './extra-sheet-document';
import type { ImportResult, ImportedSheet } from './sheet/xlsx-import';

type Step =
  | { kind: 'reading'; detail?: string }
  | { kind: 'choose'; result: ImportResult; fresh: number[] }
  | { kind: 'saving'; done: number; total: number; sheetName?: string }
  | { kind: 'done'; added: { from: string; to: string }[]; pictureProblems: string[]; delivered?: DeliverSharedSheetsResult };

/** Where the worksheets go: one vendor's workbook, or the master of a package (then to all its vendors). */
export type DropTarget = { kind: 'vendor'; vendorWorkbookId: string; label: string } | { kind: 'package'; masterWorkbookId: string; label: string; vendorCount: number };

/**
 * Flow: an Excel file was dropped on a vendor's file. Shows the worksheets in it that this vendor's workbook does not have yet; the ticked ones are added at the END of that vendor's
 * workbook only, with no locks and no Admin / vendor columns, so the vendor and the Admin can both write in them.
 *
 * Dropped on a PACKAGE: every worksheet of the file is listed; the ticked ones become worksheets of the master and reach every vendor of
 * the package. A name that is taken gets a number, and a pop-up says so before anything is added.
 */
export function ExtraSheetsDialog({ target, file, onClose, onAdded }: { target: DropTarget; file: File; onClose: () => void; onAdded: () => void }) {
  const [step, setStep] = useState<Step>({ kind: 'reading' });
  const [error, setError] = useState<string | null>(null);
  const [ticked, setTicked] = useState<Set<number>>(new Set());
  const { label } = target;
  const targetId = target.kind === 'vendor' ? target.vendorWorkbookId : target.masterWorkbookId;
  // Package only: the names the master has already, and whether the "same name" pop-up is open.
  const [taken, setTaken] = useState<string[]>([]);
  const [clashOpen, setClashOpen] = useState(false);
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void (async () => {
      if (!/\.xlsx$/i.test(file.name)) {
        setError('Choose an Excel .xlsx file. Older .xls, .csv and macro-enabled .xlsm files must be re-saved as .xlsx first.');
        return;
      }
      try {
        const { parseWorkbook } = await import('./sheet/xlsx-import');
        const [result, sheets] = await Promise.all([
          file.arrayBuffer().then((b) => parseWorkbook(b, file.name, undefined, (detail) => setStep({ kind: 'reading', detail }))),
          target.kind === 'vendor' ? adminVendorApi.get(targetId).then((r) => r.workbook.sheets) : adminApi.getWorkbook(targetId).then((r) => r.sheets.filter((s) => !s.archived)),
        ]);
        const fresh = newSheetIndexes(result.sheets, target.kind === 'vendor' ? sheets : []);
        if (target.kind === 'package') setTaken(sheets.map((s) => s.name));
        // Sheets with errors or hidden in Excel start unticked; the Admin decides about those.
        setTicked(new Set(fresh.filter((i) => !result.sheets[i]!.errors.length && !result.sheets[i]!.hidden)));
        setStep({ kind: 'choose', result, fresh });
      } catch (e) {
        setError(`The file could not be read: ${errorMessage(e)}`);
      }
    })();
    // The dialog is made anew for every drop.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [file, targetId]);

  // Stays open only when there is something to read: a picture that failed, or a workbook that could not be reopened.
  useAutoClose(step.kind === 'done' && step.pictureProblems.length === 0 && !step.delivered?.notReopened.length, onClose);

  const isPackage = target.kind === 'package';
  const asDocument = isPackage ? asSharedSheetDocument : asExtraSheetDocument;
  /** The ticked worksheets whose name is taken, with the name they will get. */
  const clashes = (result: ImportResult) => {
    const chosen = result.sheets.filter((_, i) => ticked.has(i)).map((s) => s.name);
    const names = namesAfterAdding(chosen, taken);
    return chosen.flatMap((from, i) => (names[i] !== from.trim() ? [{ from, to: names[i]! }] : []));
  };

  async function add({ result, fresh }: { result: ImportResult; fresh: number[] }) {
    setError(null);
    const chosen = result.sheets.filter((_, i) => ticked.has(i));
    if (!chosen.length) return setError('Tick at least one worksheet to add.');
    const { MAX_SHEET_REQUEST_BYTES } = await import('./sheet/xlsx-import');
    for (const s of chosen) {
      const bytes = new Blob([JSON.stringify(asDocument(s))]).size;
      if (bytes > MAX_SHEET_REQUEST_BYTES) return setError(`Worksheet “${s.name}” is about ${(bytes / 1024 / 1024).toFixed(1)} MB once read, which is more than the server accepts in one request. Nothing was added.`);
    }
    const added: { from: string; to: string }[] = [];
    const pictureProblems: string[] = [];
    const sheetIds: string[] = [];
    let filling: string | null = null;
    try {
      for (const [i, s] of chosen.entries()) {
        setStep({ kind: 'saving', done: i, total: chosen.length, sheetName: s.name });
        const made = await (isPackage ? adminApi.createSharedSheet(targetId, s.name) : adminApi.createExtraSheet(targetId, s.name));
        if (!isPackage) added.push({ from: s.name, to: made.name });
        filling = made.sheetId;
        await adminApi.saveSheetDocument(made.sheetId, asDocument(s), { importing: true });
        filling = null;
        sheetIds.push(made.sheetId);
        if (isPackage) added.push({ from: s.name, to: made.name });
        const d = s.doc;
        for (const [n, img] of s.images.entries()) {
          setStep({ kind: 'saving', done: i, total: chosen.length, sheetName: `${s.name} - picture ${n + 1} of ${s.images.length}` });
          try {
            const { shrinkImage } = await import('../lib/image-shrink');
            const shrunk = await shrinkImage(img.bytes);
            let shownW = img.width || shrunk.naturalWidth;
            let shownH = img.height || shrunk.naturalHeight;
            if (img.fitCell) {
              const k = Math.min(img.fitCell.width / shrunk.naturalWidth, img.fitCell.height / shrunk.naturalHeight);
              shownW = Math.max(4, Math.round(shrunk.naturalWidth * k));
              shownH = Math.max(4, Math.round(shrunk.naturalHeight * k));
            }
            await adminApi.addSheetImage(made.sheetId, {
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
            pictureProblems.push(`${s.name}, picture ${n + 1}: ${errorMessage(e)}`);
          }
        }
      }
      if (isPackage) setStep({ kind: 'saving', done: chosen.length, total: chosen.length });
      const delivered = isPackage ? await adminApi.deliverSharedSheets(targetId, sheetIds) : undefined;
      setStep({ kind: 'done', added, pictureProblems, ...(delivered ? { delivered } : {}) });
      onAdded();
    } catch (e) {
      if (isPackage) {
        // Nothing has reached a vendor yet: take the worksheets made so far out of the master again, so the same file can be dropped again.
        const undo = [...sheetIds, ...(filling ? [filling] : [])];
        const left = (await Promise.allSettled(undo.map((id) => adminApi.updateSheet(id, { archived: true })))).filter((r) => r.status === 'rejected').length;
        setError(`${errorMessage(e)} Nothing was added.${left ? ` ${left} worksheet(s) could not be taken out of the master again: archive them on the master workbook.` : ''}`);
        setStep({ kind: 'choose', result, fresh });
        return;
      }
      setError(`${errorMessage(e)}${added.length ? ` (already added: ${added.map((a) => a.to).join(', ')})` : ''}`);
      // What was added before the error is no longer new.
      const left = fresh.filter((i) => !added.some((a) => a.from === result.sheets[i]!.name));
      setTicked((t) => new Set([...t].filter((i) => left.includes(i))));
      setStep({ kind: 'choose', result, fresh: left });
      if (added.length) onAdded();
    }
  }

  const tickable = (s: ImportedSheet) => s.errors.length === 0;
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-navy-900/40 p-4" role="presentation">
      <div role="dialog" aria-modal="true" aria-label={isPackage ? 'Add worksheets to all vendors of a package' : 'Add worksheets to a vendor workbook'} data-testid="extra-sheets-dialog" className="my-8 w-full max-w-2xl space-y-2.5 rounded-lg bg-white p-3 shadow-xl">
        <h2 className="text-base font-semibold text-navy-900">Add worksheets to {isPackage ? `all vendors of ${label}` : label}</h2>
        {target.kind === 'package' && (
          <p className="text-xs text-navy-600" data-testid="shared-sheets-hint">
            File: {file.name}. Ticked worksheets are added at the end of the master workbook and reach {target.vendorCount ? `all ${target.vendorCount} allotted vendor(s)` : 'every vendor allotted later'} as soon as you press Add. Your content is locked; vendors write in their comment column. Submitted and approved workbooks are reopened.
          </p>
        )}
        {!isPackage && <p className="text-xs text-navy-600">File: {file.name}. Only worksheets this workbook does not have yet are listed. Ticked worksheets are added at the end of this vendor&apos;s workbook only. They have no locks and no Admin or vendor columns; the vendor and you can both write in them.</p>}
        <ErrorNote message={error} />
        {step.kind === 'reading' && !error && (
          <p className="text-sm text-navy-700" role="status">
            Reading {file.name}…{step.detail && <span className="mt-1 block text-xs text-navy-500">{step.detail}</span>}
          </p>
        )}
        {step.kind === 'choose' && (
          <>
            <div className="flex items-center gap-2 text-xs">
              <button type="button" className="btn btn-ghost h-7 px-2 text-xs" onClick={() => setTicked(new Set(step.fresh.filter((i) => tickable(step.result.sheets[i]!))))}>Tick all</button>
              <button type="button" className="btn btn-ghost h-7 px-2 text-xs" onClick={() => setTicked(new Set())}>Untick all</button>
              <span className="text-navy-500">{ticked.size} of {step.fresh.length} ticked</span>
              {step.fresh.length < step.result.sheets.length && <span className="text-navy-500" data-testid="extra-sheets-existing">· {step.result.sheets.length - step.fresh.length} worksheet(s) of the file are already in this workbook and are not listed</span>}
            </div>
            <ul className="max-h-[50vh] divide-y divide-navy-100 overflow-auto rounded border border-navy-100" data-testid="extra-sheet-list">
              {step.fresh.length === 0 && <li className="px-3 py-4 text-center text-sm text-navy-600" data-testid="extra-sheets-none">{isPackage ? 'No worksheet to add in this file.' : 'No new worksheet in this file: this vendor’s workbook already has all of them.'}</li>}
              {step.fresh.map((i) => [step.result.sheets[i]!, i] as const).map(([s, i]) => (
                <li key={i} className="flex items-start gap-2 px-3 py-2 text-sm">
                  <input type="checkbox" className="mt-1" id={`extra-sheet-${i}`} disabled={!tickable(s)} checked={ticked.has(i)} onChange={(e) => setTicked((t) => { const n = new Set(t); if (e.target.checked) n.add(i); else n.delete(i); return n; })} />
                  <label htmlFor={`extra-sheet-${i}`} className="min-w-0 flex-1">
                    <span className="font-semibold text-navy-900">{s.name}</span>
                    {taken.some((n) => n.toLowerCase() === s.name.trim().toLowerCase()) && <span className="ml-2 rounded bg-amber-100 px-1.5 text-[11px] text-amber-900" data-testid="name-taken">this name exists already</span>}
                    {s.hidden && <span className="ml-2 rounded bg-amber-100 px-1.5 text-[11px] text-amber-900">hidden in Excel</span>}
                    <span className="block text-xs text-navy-600">{s.stats.rows} rows · {s.stats.columns} columns · {s.stats.formulas} formulas{s.images.length ? ` · ${s.images.length} picture(s)` : ''}</span>
                    {s.errors.map((er) => <span key={er} className="block text-xs text-red-700">{er}</span>)}
                  </label>
                </li>
              ))}
            </ul>
            <div className="flex justify-end gap-2">
              <Button variant="ghost" icon={false} onClick={onClose}>Cancel</Button>
              <Button data-testid="extra-sheets-add" icon={false} disabled={ticked.size === 0} onClick={() => (isPackage && clashes(step.result).length ? setClashOpen(true) : void add(step))}>Add {ticked.size || ''} worksheet(s){isPackage ? ' to all vendors' : ''}</Button>
            </div>
          </>
        )}
        {step.kind === 'saving' && (
          <p className="text-sm text-navy-700" role="status" data-testid="extra-sheets-saving">{step.done < step.total ? `Adding ${step.done + 1} of ${step.total}` : 'Giving them to the vendors'}{step.sheetName ? ` · ${step.sheetName}` : ''}…</p>
        )}
        {step.kind === 'done' && (
          <div role="status" data-testid="extra-sheets-done" className="space-y-1 text-sm text-navy-800">
            <p className="font-semibold text-emerald-800">Added {step.added.length} worksheet(s) to {step.delivered ? `the master of ${label} and to ${step.delivered.vendors.length} vendor(s)` : label}.</p>
            <ul className="list-disc pl-5 text-xs">{step.added.map((a) => <li key={a.to}>{a.to}{a.to !== a.from ? ` (renamed from “${a.from}”: the name was taken)` : ''}</li>)}</ul>
            {step.delivered && step.delivered.reopened.length > 0 && <p className="text-xs">Reopened: {step.delivered.reopened.join(', ')}</p>}
            {step.delivered && step.delivered.frozen.length > 0 && <p className="text-xs">Frozen, so they can see but not write: {step.delivered.frozen.join(', ')}</p>}
            {step.delivered && step.delivered.notReopened.length > 0 && <p className="text-xs text-red-700">Could not be reopened, please reopen in their workbook: {step.delivered.notReopened.join(', ')}</p>}
            {step.pictureProblems.length > 0 && <p className="text-xs text-red-700">{step.pictureProblems.length} picture(s) could not be added: {step.pictureProblems.slice(0, 3).join('; ')}</p>}
            <div className="flex justify-end"><Button variant="ghost" icon={false} onClick={onClose}>Close</Button></div>
          </div>
        )}
        {error && step.kind === 'reading' && <div className="flex justify-end"><Button variant="ghost" icon={false} onClick={onClose}>Close</Button></div>}
      </div>
      {clashOpen && step.kind === 'choose' && (
        <ConfirmDialog title="Worksheet name already exists" confirmLabel="Add with new name" onConfirm={() => { setClashOpen(false); void add(step); }} onCancel={() => setClashOpen(false)}>
          <p>The existing worksheets stay as they are. These are added as separate worksheets with a new name:</p>
          <ul className="mt-1 max-h-60 list-disc overflow-y-auto pl-5 text-xs" data-testid="name-clash-list">
            {clashes(step.result).map((c) => <li key={c.to}>“{c.from}” is added as <strong>{c.to}</strong></li>)}
          </ul>
          <p className="mt-1 text-xs text-navy-500">Press ✓ to add them with the new name, or ✕ to go back and untick any of them.</p>
        </ConfirmDialog>
      )}
    </div>
  );
}
