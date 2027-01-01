import { Button } from '@/components/ui/Button';
import { useEffect, useMemo, useState, type DragEvent, type ReactNode } from 'react';
import { Card } from '@/components/ui/Card';
import { PageHeader } from '@/components/ui/PageHeader';
import { Spinner } from '@/components/ui/Spinner';
import { adminApi } from '@/lib/admin-api';
import { useLoad } from '@/lib/use-load';

import { STAGES, STAGE_COLOUR, filterFlow, focusSelection, inStateText, stageStart, pointsOf, selectFlow, stageOf, type FlowSelection, type Focus } from './flow-model';
import { usePageFilterText } from './page-filter-store';
import { InHeader } from './header-slot';
import { FlowStats } from './FlowStats';
import { DropTip, stillInside, tipPlace, type TipPlace } from './DropTip';
import { FlowTrain } from './FlowTrain';
import { ExtraSheetsDialog, type DropTarget } from './ExtraSheetsDialog';
import type { FlowPackage } from '@shared/schemas/reports';
import { DropConfirm } from './DropConfirm';
import { useAppSettings } from '@/lib/app-settings';
import { ErrorNote } from './ui';

const PKG_COLOUR: Record<string, { fill: string; stroke: string }> = {
  DRAFT: { fill: '#fef9c3', stroke: '#a16207' },
  PUBLISHED: { fill: '#dcfce7', stroke: '#15803d' },
  ARCHIVED: { fill: '#f1f5f9', stroke: '#64748b' },
};

/* ------------------------------------------------------------------ 3. status board */
function StatusBoard({ sel, onDropFile, onDropPackage }: { onDropPackage: (pkg: FlowPackage, files: File[]) => void; sel: FlowSelection; onDropFile: (target: { vendorWorkbookId: string; label: string }, files: File[]) => void }) {
  // One column per package state, then one per stage of the vendor files.
  const lanes: { key: string; title: string; items: ReactNode[]; fill: string }[] = [
    ...(['DRAFT', 'PUBLISHED', 'ARCHIVED'] as const).map((status) => ({
      key: `package-${status}`,
      title: `Package · ${status.charAt(0)}${status.slice(1).toLowerCase()}`,
      fill: '#eef2f7',
      items: sel.packages
        .filter((p) => p.status === status)
        .map((p) => (
          <Card2 key={p.id} href={`/admin/workbooks/${p.id}`} title={p.code} sub={`${p.status} · ${sel.files.filter((f) => f.packageId === p.id).length} vendors`} since={inStateText(p.stateSince)} all onFiles={p.status === 'ARCHIVED' ? undefined : (files) => onDropPackage(p, files)} {...(PKG_COLOUR[p.status] ?? PKG_COLOUR.ARCHIVED!)} />
        )),
    })),
    ...STAGES.map((s) => ({
      key: s.key,
      title: s.label,
      fill: '#eef2f7',
      items: sel.files
        .filter((f) => stageOf(f, pointsOf(sel, f)) === s.key)
        .map((f) => <Card2 key={f.assignmentId} href={f.vendorWorkbookId ? `/admin/vendor-workbooks/${f.vendorWorkbookId}` : undefined} title={`${f.vendorCode} · ${sel.packages.find((p) => p.id === f.packageId)?.categoryCode ?? ''}`} sub={`${f.answered} answers${f.round ? ` · round ${f.round}` : ''}${pointsOf(sel, f) ? ` · ${f.closed}/${pointsOf(sel, f)} closed` : ''}`} since={inStateText(stageStart(f, s.key))} {...STAGE_COLOUR[s.key]} {...(f.vendorWorkbookId ? { onFiles: (files: File[]) => onDropFile({ vendorWorkbookId: f.vendorWorkbookId!, label: `${f.vendorCode} · ${sel.packages.find((p) => p.id === f.packageId)?.categoryCode ?? ''}` }, files) } : {})} />),
    })),
  ];
  return (
    <div className="overflow-x-auto p-3">
      <div className="grid min-w-[1500px] grid-cols-9 gap-3">
        {lanes.map((l) => (
          <div key={l.key} className="rounded-xl p-2" style={{ background: l.fill }}>
            <p className="mb-2 text-center text-xs font-extrabold text-navy-900">{l.title}</p>
            <div className="space-y-2">{l.items.length ? l.items : <p className="text-center text-[11px] text-navy-400">none</p>}</div>
          </div>
        ))}
      </div>
    </div>
  );
}
function Card2({ title, sub, since, fill, stroke, href, onFiles, all = false }: { /** A package: the file is for every vendor of it. */ all?: boolean; title: string; sub: string; since?: string; fill: string; stroke: string; href?: string; /** Vendor files: an Excel file dropped on the card (its worksheets can be added to that vendor's workbook). */ onFiles?: ((files: File[]) => void) | undefined }) {
  const [over, setOver] = useState<TipPlace | null>(null);
  const { showDropTips } = useAppSettings();
  const isFiles = (e: DragEvent) => !!onFiles && [...e.dataTransfer.types].includes('Files');
  const dropProps = onFiles
    ? {
        onDragOver: (e: DragEvent) => {
          if (!isFiles(e)) return;
          e.preventDefault();
          if (!over) setOver(tipPlace(e.currentTarget as Element));
        },
        onDragLeave: (e: DragEvent) => {
          if (!stillInside(e as DragEvent<Element>)) setOver(null);
        },
        onDrop: (e: DragEvent) => {
          if (!isFiles(e)) return;
          e.preventDefault();
          setOver(null);
          onFiles([...(e.dataTransfer.files ?? [])]);
        },
      }
    : {};
  const dropCls = over ? ' outline outline-2 outline-offset-1 outline-navy-700' : '';
  const body = (
    <>
      {over && <DropTip at={over} vendor={title} all={all} />}
      <p className="break-words text-xs font-extrabold text-navy-900 [overflow-wrap:anywhere]">{title}</p>
      <p className="break-words text-[11px] text-navy-600 [overflow-wrap:anywhere]">{sub}</p>
      {since && <p className="break-words text-[11px] font-semibold text-navy-700 [overflow-wrap:anywhere]" data-testid="card-since">{since}</p>}
      {onFiles && showDropTips && <p data-testid="card-drop-tip" className="mt-1 inline-block rounded border border-dashed border-navy-400 bg-white px-1 py-0.5 text-[10px] font-semibold text-navy-700 no-underline">⤓ Drop Excel: {all ? 'ALL vendors' : 'this vendor'}</p>}
    </>
  );
  const cls = 'block min-w-0 rounded-lg border-2 px-2 py-1.5';
  // Opens the underlying workbook in a new tab, so the board stays where it is.
  return href ? (
    <a href={href} target="_blank" rel="noopener noreferrer" title={onFiles ? (all ? 'Open in a new tab. Drop an Excel file here to add its worksheets to the master and to all vendors of this package.' : 'Open in a new tab. Drop an Excel file here to add its worksheets to this vendor’s workbook.') : 'Open in a new tab'} className={`${cls} hover:brightness-95${dropCls}`} style={{ background: fill, borderColor: stroke }} {...dropProps} data-droppable={onFiles ? 'true' : undefined} draggable={false}>
      {body}
    </a>
  ) : (
    <div className={`${cls}${dropCls}`} style={{ background: fill, borderColor: stroke }} {...dropProps}>{body}</div>
  );
}

/* ------------------------------------------------------------------ page */
export function LiveFlowPage() {
  const { data, error, loading, reload } = useLoad(() => adminApi.flowReport(), []);
  // The report is read when the page opens and when "Refresh now" is pressed; it never refreshes by itself.
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (data) setUpdatedAt(new Date());
  }, [data]);
  const [focus, setFocus] = useState<Focus | null>(null);
  // A file dropped anywhere else on the page would be opened by the browser in place of the app: it is stopped, with a hint.
  const [strayDrop, setStrayDrop] = useState(false);
  useEffect(() => {
    const isFiles = (e: globalThis.DragEvent) => !!e.dataTransfer && [...e.dataTransfer.types].includes('Files');
    const over = (e: globalThis.DragEvent) => { if (isFiles(e)) e.preventDefault(); };
    const drop = (e: globalThis.DragEvent) => {
      if (!isFiles(e)) return;
      e.preventDefault();
      if (!(e.target as Element | null)?.closest?.('[data-droppable="true"]')) setStrayDrop(true);
    };
    window.addEventListener('dragover', over);
    window.addEventListener('drop', drop);
    return () => { window.removeEventListener('dragover', over); window.removeEventListener('drop', drop); };
  }, []);
  useEffect(() => {
    if (!strayDrop) return;
    const t = window.setTimeout(() => setStrayDrop(false), 6000);
    return () => window.clearTimeout(t);
  }, [strayDrop]);
  // An Excel file dropped on a vendor's card: its worksheets can be added at the end of that vendor's workbook.
  // Dropped on a package: they are added to the master and reach every vendor of the package.
  const { showDropTips } = useAppSettings();
  const [asked, setAsked] = useState<{ target: DropTarget; file: File } | null>(null); // dropped, waiting for Continue / Cancel
  const [extra, setExtra] = useState<{ target: DropTarget; file: File } | null>(null);
  const [manyDropped, setManyDropped] = useState(0);
  useEffect(() => {
    if (!manyDropped) return;
    const t = window.setTimeout(() => setManyDropped(0), 6000);
    return () => window.clearTimeout(t);
  }, [manyDropped]);
  const dropped = (target: DropTarget, files: File[]) => {
    setStrayDrop(false);
    if (files.length > 1) return setManyDropped(files.length);
    setManyDropped(0);
    if (files[0]) setAsked({ target, file: files[0] });
  };
  const onVendor = (t: { vendorWorkbookId: string; label: string }, files: File[]) => dropped({ kind: 'vendor', ...t }, files);
  const onPackage = (p: FlowPackage, files: File[]) => dropped({ kind: 'package', masterWorkbookId: p.id, label: p.code, vendorCount: data?.files.filter((f) => f.packageId === p.id && f.vendorWorkbookId).length ?? 0 }, files);
  // The statistics panel starts closed so the whole diagram is in view; clicking a package or vendor opens it.
  const [statsOpen, setStatsOpen] = useState(false);
  // The header's "Filter this page" box narrows the flow as well (the flow is not made of table rows).
  const pageFilter = usePageFilterText();
  const sel = useMemo(() => (data ? filterFlow(selectFlow(data, 'package', ''), pageFilter) : null), [data, pageFilter]);
  const focusLabel = !focus || !sel ? '' : focus.kind === 'package' ? (sel.packages.find((p) => p.id === focus.id)?.code ?? '') : (sel.files.find((f) => f.vendorId === focus.id)?.vendorName ?? '');
  return (
    <>
      <PageHeader
        title="Flow"
        compact
        actions={
          data && (
            <button type="button" data-testid="flow-stats-toggle" aria-expanded={statsOpen} onMouseEnter={() => setStatsOpen(true)} onClick={() => setStatsOpen((o) => !o)} className="btn btn-ghost h-7 px-2 text-xs">
              {statsOpen ? 'Hide statistics ▴' : 'Show statistics ▾'}
            </button>
          )
        }
      />
      {/* The live status sits in the top bar, next to "Filter this page". */}
      {data && (
        <InHeader>
          <div className="flex items-center gap-1.5 whitespace-nowrap text-[11px] text-navy-600" data-testid="flow-live" aria-live="polite">
            {error && <><span className="inline-block h-2 w-2 rounded-full bg-red-400" />Could not refresh</>}
            {updatedAt && <span>{error ? '· ' : ''}updated {updatedAt.toLocaleTimeString()}</span>}
            <Button variant="ghost" size="sm" data-testid="flow-refresh" onClick={reload} disabled={loading}>Refresh now</Button>
          </div>
        </InHeader>
      )}
      <ErrorNote message={error} />
      {strayDrop && <p role="status" data-testid="flow-stray-drop" className="mb-2 rounded border border-amber-300 bg-amber-50 px-3 py-1.5 text-sm text-amber-900">That file was not dropped on a package or a vendor. Drop it on the package box to give it to all its vendors, or on one vendor&apos;s name for that vendor only (in the diagram or on the cards of the Status board).</p>}
      {manyDropped > 0 && <p role="status" data-testid="flow-many-dropped" className="mb-2 rounded border border-amber-300 bg-amber-50 px-3 py-1.5 text-sm text-amber-900">You dropped {manyDropped} files together. Please drop one file at a time; nothing was added.</p>}
      {loading && !data && <Spinner label="Loading flow" />}
      {data && sel && (
        <div className="space-y-2">
          <Card>
            <div className="flex flex-col gap-2 p-1 min-[1800px]:flex-row" data-testid="flow-train-section">
              <div className="min-w-0 flex-1"><FlowTrain tips={showDropTips} sel={sel} focus={focus} onFocus={(f) => { setFocus(f); if (f) setStatsOpen(true); }} onDropFile={onVendor} onDropPackage={onPackage} /></div>
              {statsOpen && <FlowStats scoped={focusSelection(sel, focus)} focus={focus} label={focusLabel} onClear={() => setFocus(null)} />}
            </div>
          </Card>
          <Card>
            <h2 className="border-b border-navy-100 px-4 py-2 text-sm font-bold text-navy-900">Status board</h2>
            <p className="px-4 pt-1 text-[11px] text-navy-500" data-testid="flow-drop-hint"><strong>For all vendors of a package:</strong> drag an Excel file onto the package box in the diagram above, or onto the package&apos;s card below. A worksheet that exists already can be replaced (all comments stay) or added separately. <strong>For one vendor only:</strong> drag the Excel file onto that vendor&apos;s name in the diagram above, or onto its card below, then tick the worksheets to add at the end of that vendor&apos;s workbook.</p>
            <div data-testid="flow-board"><StatusBoard sel={sel} onDropFile={onVendor} onDropPackage={onPackage} /></div>
          </Card>
        </div>
      )}
      {asked && (
        <DropConfirm fileName={asked.file.name} onCancel={() => setAsked(null)} onContinue={() => { setExtra(asked); setAsked(null); }}>
          {asked.target.kind === 'package' ? (
            <p>For <strong>ALL {asked.target.vendorCount} vendor(s)</strong> of {asked.target.label}. You choose the worksheets next.</p>
          ) : (
            <p>For <strong>{asked.target.label} only</strong>. You choose the worksheets next.</p>
          )}
        </DropConfirm>
      )}
      {extra && <ExtraSheetsDialog target={extra.target} file={extra.file} onClose={() => setExtra(null)} onAdded={() => { if (extra.target.kind === 'package') reload(); }} />}
    </>
  );
}
