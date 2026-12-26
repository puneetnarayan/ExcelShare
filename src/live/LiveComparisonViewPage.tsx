import { HoverSelect } from '@/components/ui/HoverSelect';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { GlobalSearch } from './GlobalSearch';
import { useTabName } from '@/lib/tab-identity';
import { useSearchParams } from 'react-router-dom';
import { Button } from '@/components/ui/Button';
import { Spinner } from '@/components/ui/Spinner';
import { adminApi } from '@/lib/admin-api';
import { errorMessage, useLoad } from '@/lib/use-load';
import { ApiError } from '@/lib/api';
import { useAppSettings } from '@/lib/app-settings';
import { AddColumnDialog } from './AddColumnDialog';
import { GREEN_BG, buildCompareDocs, isClosedText, reviewFill, type ReviewTarget } from './compare-docs';
import { adminVendorApi } from './vendor-api';
import { useUnsavedGuard } from './editor/use-unsaved-guard';
import type { SheetController } from './sheet/controller';
import { HoverSidebar } from './HoverSidebar';
import { LazySheetEngine } from './sheet';
import { ErrorNote } from './ui';
import { exportComparisonView } from '@/lib/export/run';

/**
 * Full-screen comparison in the same spreadsheet engine as the workbooks (read-only): selection guides, frozen rows/columns,
 * column/row resizing, compact view, search. One tab per worksheet. Opened in its own browser tab from Compare vendors.
 */
export function LiveComparisonViewPage() {
  const [params] = useSearchParams();
  const workbookId = params.get('workbook') ?? '';
  const vendorIds = useMemo(() => (params.get('vendors') ?? '').split(',').filter(Boolean), [params]);
  const [count, setCount] = useState(3);
  const [showClosed, setShowClosed] = useState(true);
  const { data, error, loading, reload } = useLoad(() => (workbookId ? adminApi.compare(workbookId, vendorIds) : Promise.resolve(null)), [workbookId, vendorIds.join(',')]);
  // After "Add Admin column" the fresh comparison is fetched right away and shown at once (no page refresh needed).
  const [fresh, setFresh] = useState<{ base: unknown; comparison: NonNullable<typeof data>['comparison'] } | null>(null);
  const comparison = (fresh && fresh.base === data ? fresh.comparison : null) ?? data?.comparison ?? null;
  useTabName(comparison?.master.name);
  const settings = useAppSettings();
  const palette = useMemo(() => ({ vendor: settings.vendorColour, admin: settings.adminColour }), [settings.vendorColour, settings.adminColour]);
  const build = useMemo(() => (comparison ? buildCompareDocs(comparison, count, showClosed, palette) : { docs: [], targets: new Map<string, ReviewTarget>() }), [comparison, count, showClosed, palette]);
  const docs = build.docs;
  const hasReview = !!comparison?.grid.some((g) => g.review);

  // ---- autosave of the Admin review cells -------------------------------------------------------
  // The spreadsheet on screen is built once per layout; a refresh in the background (after a save) can put a filled-in cell elsewhere, so
  // the cells on screen keep saving to the row and column they were drawn for and only take over newer versions.
  const layoutKey = [count, showClosed, ...(comparison?.grid.map((g) => (g.added ?? []).map((a) => a.columnId).join()) ?? [])].join('|');
  const targets = useRef(build.targets);
  const targetsOf = useRef('');
  const ctrl = useRef<SheetController | null>(null);
  const queued = useRef(new Map<string, { t: ReviewTarget; value: string | null }>());
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [save, setSave] = useState<{ phase: 'idle' | 'saving' | 'saved' | 'error'; message?: string }>({ phase: 'idle' });
  useEffect(() => {
    const cellOf = (t: ReviewTarget) => `${t.vendorWorkbookId}|${t.masterSheetId}|${t.rowId}|${t.columnId}`;
    if (targetsOf.current !== layoutKey) {
      const known = new Map([...targets.current.values()].map((t) => [cellOf(t), t.ver]));
      targets.current = new Map([...build.targets].map(([k, t]) => [k, { ...t, ver: Math.max(t.ver, known.get(cellOf(t)) ?? 0) }]));
      targetsOf.current = layoutKey;
      return;
    }
    const latest = new Map([...build.targets.values()].map((t) => [cellOf(t), t.ver]));
    for (const t of targets.current.values()) t.ver = Math.max(t.ver, latest.get(cellOf(t)) ?? 0);
  }, [build.targets, layoutKey]);
  const flushRef = useRef<() => Promise<void>>(() => Promise.resolve());
  const flush = useCallback(async () => {
    timer.current = null;
    const batch = [...queued.current];
    queued.current = new Map();
    if (!batch.length) return;
    setSave({ phase: 'saving' });
    try {
      for (const [key, { t, value }] of batch) {
        const res = await adminVendorApi.saveResponses(t.vendorWorkbookId, t.masterSheetId, { edits: [{ rowId: t.rowId, columnId: t.columnId, value, expectedVersion: t.ver }] });
        const v = res.result.versions[0]?.version;
        if (v !== undefined) t.ver = v;
        const [sheetId, r, c] = key.split('|') as [string, string, string];
        // Only the added columns are coloured by what is written in them; a vendor's own answer keeps its look.
        if (t.kind !== 'answer') ctrl.current?.setCellFill(sheetId, Number(r), Number(c), t.kind === 'vendor' ? (isClosedText(value) ? GREEN_BG : value === null || value === '' ? '#ffffff' : palette.vendor) : reviewFill(value, palette.admin));
      }
      const last = batch[batch.length - 1]![1];
      setSave({ phase: 'saved', message: last.t.kind === 'answer' && last.t.header ? `${last.value === null ? 'Cleared' : 'Saved'} in ${last.t.vendorName ?? 'the vendor'}'s workbook, column "${last.t.header.replace(/\s+/g, ' ').slice(0, 40)}"` : 'All changes saved' });
      reload(); // refreshes the counts in the Review panel
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) {
        // The column was removed or replaced (Undo / add again): reload the layout instead of retrying a cell that no longer exists.
        reload();
        setSave({ phase: 'error', message: 'That comment column was changed, so the page was refreshed. Please type the comment again.' });
        return;
      }
      for (const [k, v] of batch) if (!queued.current.has(k)) queued.current.set(k, v); // keep for a retry
      const conflict = e instanceof ApiError && e.status === 409;
      setSave({ phase: 'error', message: conflict ? 'Changed elsewhere - reload this page to see the latest.' : errorMessage(e) });
      if (!conflict) timer.current = setTimeout(() => void flushRef.current(), 5000);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    flushRef.current = flush;
  }, [flush]);
  const reviewCells = useMemo(
    () => ({
      isEditable: (sheetId: string, r: number, c: number) => targets.current.has(`${sheetId}|${r}|${c}`),
      onCommit: (sheetId: string, r: number, c: number, value: string | null) => {
        const key = `${sheetId}|${r}|${c}`;
        const t = targets.current.get(key);
        if (!t) return;
        queued.current.set(key, { t, value });
        setSave({ phase: 'saving' });
        if (timer.current) clearTimeout(timer.current);
        timer.current = setTimeout(() => void flush(), 700);
      },
    }),
    [flush],
  );
  useUnsavedGuard(save.phase === 'saving' || save.phase === 'error');
  useEffect(() => {
    const onHide = () => queued.current.size && void flush();
    window.addEventListener('pagehide', onHide);
    return () => window.removeEventListener('pagehide', onHide);
  }, [flush]);
  const [downloading, setDownloading] = useState(false);
  async function downloadExcel() {
    if (!comparison) return;
    setDownloading(true);
    try {
      await flushRef.current(); // review cells typed a moment ago are saved first
      // What is on screen right now (widths you resized, wrapping, colours); the unsaved-layout fallback is the generated view.
      await exportComparisonView(comparison, ctrl.current?.exportSheets() ?? docs);
    } catch (e) {
      setSave({ phase: 'error', message: errorMessage(e) });
    } finally {
      setDownloading(false);
    }
  }
  const [adding, setAdding] = useState(false);
  const cols = useLoad(() => (workbookId ? adminApi.reviewColumnState(workbookId) : Promise.resolve(null)), [workbookId]);
  const colState = cols.data;
  // Adding or undoing a column: the comparison is fetched again right away and shown at once (no page refresh needed).
  const [dialog, setDialog] = useState<'admin' | 'vendor' | null>(null);
  async function changeColumns(action: 'admin' | 'vendor' | 'undo', name?: string, mode: 'new' | 'copy' = 'new', forIds?: string[] | null) {
    setDialog(null);
    setAdding(true);
    try {
      await flushRef.current(); // anything typed in a review cell is saved first
      if (action === 'undo') await adminApi.undoReviewColumn(workbookId);
      else await adminApi.addReviewColumn(workbookId, name?.trim() || undefined, action, mode, forIds ?? undefined);
      let latest = await adminApi.compare(workbookId, vendorIds);
      for (let i = 0; i < 3 && action === 'admin' && latest.comparison.grid.some((g) => !g.review); i++) {
        await new Promise((r) => setTimeout(r, 400));
        latest = await adminApi.compare(workbookId, vendorIds);
      }
      setFresh({ base: data, comparison: latest.comparison });
      cols.reload();
      reload();
    } catch (e) {
      setSave({ phase: 'error', message: errorMessage(e) });
    } finally {
      setAdding(false);
    }
  }

  if (!workbookId) return <p className="p-4 text-sm">Open a comparison from the Compare vendors page.</p>;
  return (
    <div className="h-[calc(100vh-2rem)] w-full overflow-hidden bg-white" data-testid="compare-view">
      {dialog && <AddColumnDialog kind={dialog} hasPrevious={dialog === 'admin' && !!colState?.admin} defaultName={dialog === 'admin' ? `${settings.adminLabel} dt: {{date}}` : 'Vendor comment dt: {{date}}'} onCancel={() => setDialog(null)} vendors={comparison?.assigned.map((a) => ({ id: a.vendorId, name: a.name, code: a.code })) ?? []} onConfirm={(name, mode, forIds) => void changeColumns(dialog, name, mode, forIds)} />}
      {error && !comparison ? (
        <div className="p-4">
          <ErrorNote message={error} />
        </div>
      ) : loading && !comparison ? (
        <Spinner label="Loading comparison" />
      ) : comparison && docs.length === 0 ? (
        <p className="p-4 text-sm">Nothing to compare yet.</p>
      ) : (
        comparison && (
          <LazySheetEngine
            key={layoutKey}
            mode="vendor"
            readOnly
            sheetBar
            loadLabel={['Compare', `${comparison.master.categoryName} (${comparison.master.categoryCode})`, `${comparison.master.code} ${comparison.master.name}`, comparison.vendors.map((v) => v.vendorName).join(', ')].filter(Boolean).join(' · ')}
            onLoaded={(s, t) => void adminApi.recordLoad('compare', workbookId, s, t).catch(() => undefined)}
            reviewCells={reviewCells}
            onController={(c) => {
              ctrl.current = c;
            }}
            cacheKey={`compare:${workbookId}`}
            docs={docs}
            api={{}}
            saveLabel="Save"
            onReload={() => location.reload()}
            toolbarLeading={
              <div className="flex items-center gap-2 whitespace-nowrap text-xs text-navy-700">
                <HoverSidebar />
                <GlobalSearch compact />
                <span className="text-sm font-semibold text-navy-900" data-testid="compare-title">
                  Compare · {comparison.master.name}
                </span>
                <span className="flex items-center gap-1.5">
                  Colm per vendor
                  <HoverSelect label="Colm per vendor" testId="cell-count" value={count} options={[1, 2, 3, 4, 5, 6, 7, 8]} onChange={setCount} />
                </span>
                {colState && (
                  <>
                    <Button size="sm" variant="secondary" data-testid="add-review-column" icon={false} disabled={adding} onClick={() => setDialog('admin')}>
                      {adding ? 'Adding…' : 'Add Admin col.'}
                    </Button>
                    <Button size="sm" variant="secondary" data-testid="add-vendor-column" icon={false} disabled={adding} onClick={() => setDialog('vendor')}>
                      {adding ? 'Adding…' : 'Add Vendor col.'}
                    </Button>
                  </>
                )}
                {colState?.undo && (
                  <Button size="sm" variant="secondary" data-testid="undo-column" icon={false} disabled={adding} title={`Remove the ${colState.undo === 'admin' ? 'Admin' : 'vendor'} column that was added last`} onClick={() => void changeColumns('undo')}>
                    Remove last added {colState.undo === 'admin' ? 'Admin' : 'Vendor'} Col.
                  </Button>
                )}
                {(hasReview || save.phase !== 'idle') && (
                  <span data-testid="review-save-state" className={save.phase === 'error' ? 'text-red-700' : 'text-navy-500'}>
                    {save.phase === 'saving' ? 'Saving…' : save.phase === 'saved' ? (save.message ?? 'All changes saved') : save.phase === 'error' ? (save.message ?? 'Save failed') : ''}
                  </span>
                )}
                <Button size="sm" variant="secondary" data-testid="download-excel" disabled={downloading} onClick={() => void downloadExcel()}>
                  {downloading ? 'Preparing…' : 'Download to Excel'}
                </Button>
                <label className="flex items-center gap-1.5">
                  <input type="checkbox" data-testid="show-closed" checked={showClosed} onChange={(e) => setShowClosed(e.target.checked)} />
                  Show rows that end in green
                </label>
              </div>
            }
          />
        )
      )}
    </div>
  );
}
