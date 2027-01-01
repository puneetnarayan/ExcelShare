import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/Button';
import { adminApi } from '@/lib/admin-api';
import { useAppSettings } from '@/lib/app-settings';
import { useAutoClose } from '@/lib/use-auto-close';
import { errorMessage } from '@/lib/use-load';
import { namesAfterAdding } from '@shared/sheet-names';
import type { DeliverSharedSheetsResult } from '@shared/schemas/master-workbook';
import type { CopiedComments } from '@shared/schemas/shared-sheets';
import type { SheetDocument } from '@shared/sheet-document';
import { splitHeaderDate } from '@shared/stamp';
import { ErrorNote } from './ui';
import { adminVendorApi } from './vendor-api';
import { RowsChangedWarning, changeSummary } from './RowsChangedWarning';
import { asExtraSheetDocument, asSharedSheetDocument, newSheetIndexes } from './extra-sheet-document';
import { compareSheets, replaceDocument, separateDocument, withoutComments, type SheetComparison } from './sheet-compare';
import { uploadPictures } from './sheet-pictures';
import type { ImportedSheet } from './sheet/xlsx-import';

/** One worksheet of the dropped file, next to the worksheet of that name when there is one. */
interface Item {
  sheet: ImportedSheet;
  /** Comment columns of the file that are left out. */
  commentsLeft: number;
  exists: boolean;
  /** Package only: what is stored, and how the file differs from it. */
  stored?: SheetDocument;
  cmp?: SheetComparison;
  /** Package only: same rows, columns, text, look and number of pictures. */
  identical?: boolean;
}
type Choice = 'replace' | 'add';
interface ResultRow {
  name: string;
  badge: 'Replaced' | 'New worksheet' | 'Added' | 'Not replaced';
  detail: string;
}
type Step =
  | { kind: 'reading'; detail?: string }
  | { kind: 'choose'; items: Item[] }
  | { kind: 'saving'; text: string }
  | { kind: 'done'; results: ResultRow[]; problems: string[]; delivered?: DeliverSharedSheetsResult };

/** Where the worksheets go: one vendor's workbook, or the master of a package (then to all its vendors). */
export type DropTarget = { kind: 'vendor'; vendorWorkbookId: string; label: string } | { kind: 'package'; masterWorkbookId: string; label: string; vendorCount: number };

const plural = (n: number, what: string) => `${n} ${what}${n === 1 ? '' : 's'}`;
const key = (name: string) => name.trim().toLowerCase();
const canReplace = (it: Item) => !!it.cmp && it.cmp.sameRows && it.cmp.sameColumns;
const rowsChanged = (it: Item) => !!it.cmp && !canReplace(it);
const BADGE = {
  new: 'border-green-300 bg-green-100 text-green-900',
  exists: 'border-amber-300 bg-amber-100 text-amber-900',
  changed: 'border-red-300 bg-red-100 text-red-900',
};
function Badge({ look, children }: { look: keyof typeof BADGE; children: string }) {
  return <span className={`inline-block rounded border px-1.5 text-[11px] font-semibold ${BADGE[look]}`}>{children}</span>;
}

/**
 * Flow: an Excel file was dropped on a vendor's file or on a package.
 *
 * ONE VENDOR: the ticked worksheets are added at the END of that vendor's workbook only, with no locks and no Admin / vendor columns, so
 * the vendor and the Admin can both write in them. One whose name exists starts unticked and gets a number; nothing is ever replaced.
 *
 * PACKAGE: the ticked worksheets go into the master and reach every vendor. One whose name exists is compared with the master's:
 * same rows and columns -> Replace (every comment stays) or Add as a separate worksheet; otherwise a separate worksheet, after a warning
 * that lists the changed rows, with the comments of the rows that are in both.
 */
export function ExtraSheetsDialog({ target, file, onClose, onAdded }: { target: DropTarget; file: File; onClose: () => void; onAdded: () => void }) {
  const [step, setStep] = useState<Step>({ kind: 'reading' });
  const [error, setError] = useState<string | null>(null);
  const [ticked, setTicked] = useState<Set<number>>(new Set());
  const [choices, setChoices] = useState<Record<number, Choice>>({});
  /** The names the workbook has already. */
  const [taken, setTaken] = useState<string[]>([]);
  const [warning, setWarning] = useState(false);
  const { adminLabel } = useAppSettings();
  const { label } = target;
  const isPackage = target.kind === 'package';
  const targetId = target.kind === 'vendor' ? target.vendorWorkbookId : target.masterWorkbookId;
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
          isPackage ? adminApi.getWorkbook(targetId).then((r) => r.sheets.filter((s) => !s.archived)) : adminVendorApi.get(targetId).then((r) => r.workbook.sheets),
        ]);
        const offered = newSheetIndexes(result.sheets, []).map((i) => result.sheets[i]!);
        const byName = new Map(sheets.map((s) => [key(s.name), s]));
        // Only the worksheets that are in both are read from the server.
        if (isPackage && offered.some((s) => byName.has(key(s.name)))) setStep({ kind: 'reading', detail: 'Comparing with the master workbook' });
        const stored = await Promise.all(
          offered.map(async (s) => {
            const there = isPackage ? byName.get(key(s.name)) : undefined;
            return there ? (await adminApi.getSheetDocument(there.id)).document : undefined;
          }),
        );
        const titles = [adminLabel, 'JSW comments', 'Vendor comment', ...stored.flatMap((d) => d?.columns.filter((c) => c.adminReview || c.vendorComment).map((c) => splitHeaderDate(c.header).title) ?? [])];
        const items = offered.map((s, i): Item => {
          const { sheet, left } = withoutComments(s, titles);
          const doc = stored[i];
          if (!doc) return { sheet, commentsLeft: left, exists: byName.has(key(s.name)) };
          const cmp = compareSheets(doc, sheet);
          const identical = cmp.sameRows && cmp.sameColumns && cmp.cells === 0 && !replaceDocument(doc, sheet).looksChanged && sheet.images.length === (doc.images?.length ?? 0);
          return { sheet, commentsLeft: left, exists: true, stored: doc, cmp, identical };
        });
        setTaken(sheets.map((s) => s.name));
        // Left unticked: what cannot be read or is hidden in Excel, what brings nothing new, and (one vendor) what that vendor has already.
        setTicked(new Set(items.flatMap((it, i) => (it.sheet.errors.length || it.sheet.hidden || it.identical || (!isPackage && it.exists) ? [] : [i]))));
        setChoices(Object.fromEntries(items.flatMap((it, i) => (canReplace(it) ? [[i, 'replace' as const]] : []))));
        setStep({ kind: 'choose', items });
      } catch (e) {
        setError(`The file could not be read: ${errorMessage(e)}`);
      }
    })();
    // The dialog is made anew for every drop.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [file, targetId]);

  // Stays open only when there is something to read.
  useAutoClose(step.kind === 'done' && step.problems.length === 0 && !step.delivered?.notReopened.length, onClose);

  const replaces = (i: number) => choices[i] === 'replace';
  /** The name each worksheet gets when it is added (an unticked one: when it alone were ticked as well). */
  const newNames = (items: Item[]): string[] => {
    const adding = items.map((_, i) => ticked.has(i) && !replaces(i));
    const names = namesAfterAdding(items.filter((_, i) => adding[i]).map((it) => it.sheet.name), taken);
    let n = 0;
    return items.map((it, i) => (adding[i] ? names[n++]! : namesAfterAdding([...names, it.sheet.name], taken).at(-1)!));
  };
  const newDocument = (it: Item) => {
    const doc = isPackage ? asSharedSheetDocument(it.sheet) : asExtraSheetDocument(it.sheet);
    const made = it.stored && it.cmp ? separateDocument(doc, it.stored, it.cmp) : doc;
    // New ids every time: after an error the same file can be tried again, and the ids of the first try are used up.
    return { ...made, columns: made.columns.map((c) => ({ ...c, id: crypto.randomUUID() })), rows: made.rows.map((r) => ({ ...r, id: crypto.randomUUID() })) };
  };
  const savedDocument = (it: Item, i: number) => {
    if (!replaces(i)) return newDocument(it);
    const d = replaceDocument(it.stored!, it.sheet);
    return { baseRevision: it.stored!.revision, columns: d.columns, rows: d.rows, cells: d.cells, styles: d.styles, config: d.config };
  };

  async function run(items: Item[]) {
    setError(null);
    const chosen = items.flatMap((it, i) => (ticked.has(i) ? [{ it, i }] : []));
    if (!chosen.length) return setError('Tick at least one worksheet.');
    const { MAX_SHEET_REQUEST_BYTES } = await import('./sheet/xlsx-import');
    for (const { it, i } of chosen) {
      const bytes = new Blob([JSON.stringify(savedDocument(it, i))]).size;
      if (bytes > MAX_SHEET_REQUEST_BYTES) return setError(`Worksheet “${it.sheet.name}” is about ${(bytes / 1024 / 1024).toFixed(1)} MB once read, which is more than the server accepts in one request. Nothing was changed.`);
    }
    const results = new Map<number, ResultRow>();
    const problems: string[] = [];
    const made: string[] = [];
    const replacedIds: string[] = [];
    const copies: { it: Item; i: number; sheetId: string; rows: [string, string][]; columns: [string, string][] }[] = [];
    let count = 0;
    const saying = (name: string, more = '') => setStep({ kind: 'saving', text: `${count} of ${chosen.length} · ${name}${more}` });
    const picture = (name: string) => (n: number, total: number) => saying(name, ` - picture ${n} of ${total}`);
    try {
      // New worksheets first: until they are given out no vendor sees them, so an error can still be undone completely.
      for (const { it, i } of chosen.filter((c) => !replaces(c.i))) {
        count++;
        saying(it.sheet.name);
        const doc = newDocument(it);
        const sheet = await (isPackage ? adminApi.createSharedSheet(targetId, it.sheet.name) : adminApi.createExtraSheet(targetId, it.sheet.name));
        made.push(sheet.sheetId);
        await adminApi.saveSheetDocument(sheet.sheetId, doc, { importing: true });
        const pictures = await uploadPictures(sheet.sheetId, it.sheet, { columnId: (c) => doc.columns[c]?.id ?? null, col: (c) => c, rowId: (r) => doc.rows[r]?.id ?? null }, picture(it.sheet.name));
        problems.push(...pictures.problems);
        if (rowsChanged(it)) {
          const columnId = (c: number) => it.stored!.columns[c]!.id;
          copies.push({ it, i, sheetId: sheet.sheetId, rows: it.cmp!.rowPairs.map(([a, b]) => [it.stored!.rows[a]!.id, doc.rows[b]!.id]), columns: it.cmp!.colPairs.map(([a, b]) => [columnId(a), doc.columns[b]!.id]) });
        }
        results.set(i, { name: sheet.name, badge: rowsChanged(it) ? 'New worksheet' : 'Added', detail: rowsChanged(it) ? `${it.cmp!.sameRows ? 'columns' : 'rows'} were different` : sheet.name === it.sheet.name.trim() ? '' : `as a separate worksheet, “${it.sheet.name}” stays as it was` });
      }
    } catch (e) {
      if (isPackage) {
        // Take the worksheets made so far out of the master again, so the same file can be dropped again.
        setError(`${errorMessage(e)} Nothing was changed.${await takeOut(made)}`);
        return setStep({ kind: 'choose', items });
      }
      const names = [...results.values()].map((r) => r.name);
      setError(`${errorMessage(e)}${names.length ? ` (already added: ${names.join(', ')})` : ''}`);
      // What was added before the error is there now.
      setTicked((t) => new Set([...t].filter((i) => !results.has(i))));
      setTaken((t) => [...t, ...names]);
      setStep({ kind: 'choose', items: items.map((it, i) => (results.has(i) ? { ...it, exists: true } : it)) });
      if (names.length) onAdded();
      return;
    }

    for (const { it, i } of chosen.filter((c) => replaces(c.i))) {
      count++;
      const { name } = it.sheet;
      saying(name);
      const stored = it.stored!;
      const d = replaceDocument(stored, it.sheet);
      try {
        // All or nothing for each worksheet; refused when somebody changed it after the file was compared.
        await adminApi.saveSheetDocument(stored.sheetId, savedDocument(it, i));
      } catch (e) {
        results.set(i, { name, badge: 'Not replaced', detail: 'it is as it was before' });
        problems.push(`${name} was not replaced: ${errorMessage(e)}`);
        continue;
      }
      replacedIds.push(stored.sheetId);
      results.set(i, { name, badge: 'Replaced', detail: `${d.cellsChanged ? `${plural(d.cellsChanged, 'cell')} changed` : 'text was the same, the look is updated'}, all comments kept` });
      // The new pictures first; the old ones go only when all new ones are in place. Pictures in the comment columns are not touched.
      const own = stored.columns.flatMap((c, n) => (c.adminReview || c.vendorComment ? [] : [n]));
      const old = (stored.images ?? []).filter((im) => im.col >= stored.columns.length || own.includes(im.col));
      const to = (c: number) => own[c] ?? c + stored.columns.length - own.length;
      const pictures = await uploadPictures(stored.sheetId, it.sheet, { columnId: (c) => stored.columns[to(c)]?.id ?? null, col: to, rowId: (r) => stored.rows[r]?.id ?? null }, picture(name));
      const gone = pictures.problems.length ? pictures.placed : old.map((im) => im.id);
      const failed = (await Promise.allSettled(gone.map((id) => adminApi.deleteSheetImage(stored.sheetId, id)))).filter((r) => r.status === 'rejected').length;
      if (pictures.problems.length) problems.push(`${name} keeps its old pictures, because a new one could not be added. ${pictures.problems.slice(0, 3).join('; ')}`);
      if (failed) problems.push(`${name}: ${plural(failed, 'old picture')} could not be removed. Remove them on the master workbook.`);
    }

    let delivered: (DeliverSharedSheetsResult & { copies: CopiedComments[] }) | undefined;
    if (isPackage && (made.length || replacedIds.length)) {
      setStep({ kind: 'saving', text: 'Giving them to the vendors' });
      try {
        delivered = await adminApi.deliverSharedSheets(targetId, { sheetIds: made, replacedIds, copies: copies.map((c) => ({ fromSheetId: c.it.stored!.sheetId, toSheetId: c.sheetId, rows: c.rows, columns: c.columns })) });
      } catch (e) {
        const left = await takeOut(made);
        const names = chosen.filter((c) => results.get(c.i)?.badge === 'Replaced').map((c) => c.it.sheet.name);
        setError(`${errorMessage(e)} ${made.length ? 'No worksheet was added.' : ''}${names.length ? ` Replaced already: ${names.join(', ')}. Submitted workbooks were not reopened; please reopen them yourself.` : ''}${left}`);
        // What was compared may be out of date now: the file has to be dropped again.
        setStep({ kind: 'reading' });
        if (names.length) onAdded();
        return;
      }
      for (const c of copies) {
        const r = results.get(c.i)!;
        const copied = delivered.copies.find((x) => x.sheetId === c.sheetId);
        r.detail += `, comments copied for ${plural(c.it.cmp!.keptRows, 'row')}`;
        if (copied?.notCopied) problems.push(`${plural(copied.notCopied, 'comment')} of ${c.it.sheet.name} could not be copied to ${r.name}, because it has no matching comment column. They are still in ${c.it.sheet.name}.`);
      }
    }
    setStep({ kind: 'done', results: chosen.map((c) => results.get(c.i)!), problems, ...(delivered ? { delivered } : {}) });
    onAdded();
  }

  async function takeOut(sheetIds: string[]): Promise<string> {
    const left = (await Promise.allSettled(sheetIds.map((id) => adminApi.updateSheet(id, { archived: true })))).filter((r) => r.status === 'rejected').length;
    return left ? ` ${plural(left, 'new worksheet')} could not be taken out of the master again: archive on the master workbook.` : '';
  }

  const items = step.kind === 'choose' ? step.items : [];
  const names = newNames(items);
  const changedOnes = items.flatMap((it, i) => (ticked.has(i) && rowsChanged(it) ? [{ name: it.sheet.name, newName: names[i]!, cmp: it.cmp!, hiddenColumns: it.stored!.columns.some((c) => !c.visibleToVendors) }] : []));
  const tickable = (it: Item) => it.sheet.errors.length === 0;
  const setAll = (to: Choice) => setChoices((c) => Object.fromEntries(Object.keys(c).map((i) => [i, to])));
  const nothing = !items.length;
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-navy-900/40 p-4" role="presentation">
      <div role="dialog" aria-modal="true" aria-label={isPackage ? 'Add worksheets to all vendors of a package' : 'Add worksheets to a vendor workbook'} data-testid="extra-sheets-dialog" className="my-8 w-full max-w-3xl space-y-2.5 rounded-lg bg-white p-3 shadow-xl">
        <h2 className="text-base font-semibold text-navy-900">{step.kind === 'done' ? `✓ Finished for ${label}` : `Add worksheets to ${isPackage ? `all vendors of ${label}` : `${label} only`}`}</h2>
        {step.kind !== 'done' && target.kind === 'package' && (
          <p className="text-xs text-navy-600" data-testid="shared-sheets-hint">
            File: {file.name}. {step.kind === 'choose' && 'The app compared every worksheet with the master workbook. '}Comment columns in the file are ignored. Ticked worksheets reach {target.vendorCount ? `all ${target.vendorCount} allotted vendor(s)` : 'every vendor allotted later'} at once; added ones go to the end of the workbook. Your content is locked; vendors write in their comment column. Submitted and approved workbooks are reopened.
          </p>
        )}
        {step.kind !== 'done' && !isPackage && <p className="text-xs text-navy-600">File: {file.name}. Only the workbook of {label} changes. The master and the other vendors stay as they are. Ticked worksheets are added at the end, without locks and without Admin or vendor columns; the vendor and you can both write in them. Comment columns in the file are ignored.</p>}
        <ErrorNote message={error} />
        {step.kind === 'reading' && !error && (
          <p className="text-sm text-navy-700" role="status">
            Reading {file.name}…{step.detail && <span className="mt-1 block text-xs text-navy-500">{step.detail}</span>}
          </p>
        )}
        {step.kind === 'choose' && (
          <>
            <div className="flex items-center gap-2 text-xs">
              <button type="button" className="btn btn-ghost h-7 px-2 text-xs" onClick={() => setTicked(new Set(items.flatMap((it, i) => (tickable(it) ? [i] : []))))}>Tick all</button>
              <button type="button" className="btn btn-ghost h-7 px-2 text-xs" onClick={() => setTicked(new Set())}>Untick all</button>
              <span className="text-navy-500">{ticked.size} of {items.length} ticked</span>
            </div>
            <div className="max-h-[50vh] overflow-auto rounded border border-navy-200" data-testid="extra-sheet-list">
              {nothing ? (
                <p className="px-3 py-4 text-center text-sm text-navy-600" data-testid="extra-sheets-none">No worksheet to add in this file.</p>
              ) : (
                <table className="w-full border-collapse text-sm [&_td]:border [&_td]:border-navy-100 [&_td]:px-2 [&_td]:py-1.5 [&_td]:align-top [&_th]:border [&_th]:border-navy-100 [&_th]:px-2 [&_th]:py-1.5 [&_th]:text-left">
                  <thead className="sticky top-0 z-10 bg-navy-50 text-xs text-navy-900">
                    <tr><th className="w-8"><span className="sr-only">Tick</span></th><th>Worksheet in the file</th><th>{isPackage ? 'Compared with the master' : `Compared with ${label}`}</th><th>{isPackage ? 'What to do' : 'What will happen'}</th></tr>
                  </thead>
                  <tbody>
                    {items.map((it, i) => {
                      const s = it.sheet;
                      const id = `extra-sheet-${i}`;
                      return (
                        <tr key={id} data-testid="extra-sheet-row" data-state={!it.exists ? 'new' : rowsChanged(it) ? 'changed' : 'exists'}>
                          <td><input type="checkbox" className="mt-1" id={id} aria-label={s.name} disabled={!tickable(it)} checked={ticked.has(i)} onChange={(e) => setTicked((t) => { const n = new Set(t); if (e.target.checked) n.add(i); else n.delete(i); return n; })} /></td>
                          <td>
                            <label htmlFor={id} className="block">
                              <span className="font-semibold text-navy-900 [overflow-wrap:anywhere]">{s.name}</span>
                              {s.hidden && <span className="ml-2 rounded bg-amber-100 px-1.5 text-[11px] text-amber-900">hidden in Excel</span>}
                              <span className="block text-xs text-navy-600">{plural(s.stats.rows, 'row')}, {plural(s.stats.columns, 'column')}{s.stats.formulas ? `, ${plural(s.stats.formulas, 'formula')}` : ''}{s.images.length ? `, ${plural(s.images.length, 'picture')}` : ''}</span>
                              {it.commentsLeft > 0 && <span className="block text-xs text-navy-500" data-testid="comments-ignored">{plural(it.commentsLeft, 'comment column')} ignored</span>}
                              {s.errors.map((er) => <span key={er} className="block text-xs text-red-700">{er}</span>)}
                            </label>
                          </td>
                          <td>
                            {!it.exists ? <Badge look="new">New</Badge> : rowsChanged(it) ? <Badge look="changed">{it.cmp!.sameRows ? 'Exists, columns changed' : 'Exists, rows changed'}</Badge> : <Badge look="exists">Exists already</Badge>}
                            {it.cmp && <span className="mt-0.5 block text-xs text-navy-600">{rowsChanged(it) ? changeSummary(it.cmp) : it.identical ? 'Same rows. No difference found.' : it.cmp.cells ? `Same rows. ${plural(it.cmp.cells, 'cell')} differ${it.cmp.cells === 1 ? 's' : ''}.` : 'Same rows and text. Colours, borders or pictures differ.'}</span>}
                          </td>
                          <td>
                            {canReplace(it) ? (
                              <div role="radiogroup" aria-label={`What to do with ${s.name}`} className="space-y-0.5">
                                <label className="flex items-start gap-1.5"><input type="radio" className="mt-1" name={`do-${i}`} checked={replaces(i)} onChange={() => setChoices((c) => ({ ...c, [i]: 'replace' }))} /><span><strong>Replace</strong> the existing one, keep all comments</span></label>
                                <label className="flex items-start gap-1.5"><input type="radio" className="mt-1" name={`do-${i}`} checked={!replaces(i)} onChange={() => setChoices((c) => ({ ...c, [i]: 'add' }))} /><span><strong>Add</strong> as a separate worksheet: {replaces(i) ? namesAfterAdding([s.name], taken)[0] : names[i]}</span></label>
                              </div>
                            ) : rowsChanged(it) ? (
                              <><strong>New worksheet: {names[i]}</strong><span className="block text-xs text-navy-600">Cannot replace, because the {it.cmp!.sameRows ? 'columns' : 'rows'} are not the same. You will be asked to accept.</span></>
                            ) : it.exists ? (
                              <>{ticked.has(i) ? 'Added as a separate worksheet: ' : 'Tick to add it as a separate worksheet: '}<strong>{names[i]}</strong><span className="block text-xs text-navy-600">Replace is possible only on the package box.</span></>
                            ) : (
                              <>{ticked.has(i) ? 'Added as ' : 'Not added. Tick to add it as '}{names[i]}</>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </div>
            {Object.keys(choices).length > 0 && (
              <div className="flex items-center gap-1.5 text-xs text-navy-700">
                Set all existing ones to:
                <button type="button" data-testid="all-replace" className="btn btn-ghost h-7 px-2 text-xs" onClick={() => setAll('replace')}>Replace</button>
                <button type="button" data-testid="all-add" className="btn btn-ghost h-7 px-2 text-xs" onClick={() => setAll('add')}>Add as separate</button>
              </div>
            )}
            <div className="flex justify-end gap-2">
              <Button variant="ghost" icon={false} onClick={onClose}>Cancel</Button>
              <Button data-testid="extra-sheets-add" icon={false} disabled={ticked.size === 0} onClick={() => (changedOnes.length ? setWarning(true) : void run(items))}>{isPackage ? 'Continue with' : 'Add'} {plural(ticked.size, 'worksheet')}</Button>
            </div>
          </>
        )}
        {step.kind === 'saving' && <p className="text-sm text-navy-700" role="status" data-testid="extra-sheets-saving">{step.text}…</p>}
        {step.kind === 'done' && (
          <div role="status" data-testid="extra-sheets-done" className="space-y-2 text-sm text-navy-800">
            <div className="max-h-[50vh] overflow-auto rounded border border-navy-200">
              <table className="w-full border-collapse [&_td]:border [&_td]:border-navy-100 [&_td]:px-2 [&_td]:py-1.5 [&_td]:align-top [&_th]:border [&_th]:border-navy-100 [&_th]:px-2 [&_th]:py-1.5 [&_th]:text-left">
                <thead className="bg-navy-50 text-xs text-navy-900"><tr><th>Worksheet</th><th>Result</th></tr></thead>
                <tbody>
                  {step.results.map((r) => (
                    <tr key={`${r.badge}${r.name}`}>
                      <td className="font-semibold text-navy-900 [overflow-wrap:anywhere]">{r.name}</td>
                      <td><Badge look={r.badge === 'Not replaced' ? 'changed' : r.badge === 'New worksheet' ? 'exists' : 'new'}>{r.badge}</Badge> <span className="text-xs text-navy-600">{r.detail}</span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {step.delivered && <p className="text-xs">{step.delivered.vendors.length ? `Given to ${plural(step.delivered.vendors.length, 'vendor')}: ${step.delivered.vendors.join(', ')}.` : 'No vendor is allotted yet. Vendors allotted later get these worksheets.'}</p>}
            {step.delivered && step.delivered.reopened.length > 0 && <p className="text-xs">Reopened, because it was submitted or approved: {step.delivered.reopened.join(', ')}.</p>}
            {step.delivered && step.delivered.frozen.length > 0 && <p className="text-xs">Frozen, so they can see but not write: {step.delivered.frozen.join(', ')}</p>}
            {step.delivered && step.delivered.notReopened.length > 0 && <p className="text-xs text-red-700">Could not be reopened, please reopen in their workbook: {step.delivered.notReopened.join(', ')}</p>}
            {step.problems.map((p) => <p key={p} className="text-xs text-red-700">{p}</p>)}
            <div className="flex items-center justify-between">
              <span className="text-xs text-navy-500">{step.problems.length || step.delivered?.notReopened.length ? '' : 'This window closes by itself after 2 seconds.'}</span>
              <Button variant="ghost" icon={false} onClick={onClose}>Close</Button>
            </div>
          </div>
        )}
        {error && step.kind === 'reading' && <div className="flex justify-end"><Button variant="ghost" icon={false} onClick={onClose}>Close</Button></div>}
      </div>
      {warning && step.kind === 'choose' && <RowsChangedWarning sheets={changedOnes} onCancel={() => setWarning(false)} onAccept={() => { setWarning(false); void run(items); }} />}
    </div>
  );
}
