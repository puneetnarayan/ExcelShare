import { useAppSettings } from '@/lib/app-settings';
import { Button } from '@/components/ui/Button';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Card } from '@/components/ui/Card';
import { PageHeader } from '@/components/ui/PageHeader';
import { Spinner } from '@/components/ui/Spinner';
import { adminApi } from '@/lib/admin-api';
import { useLoad } from '@/lib/use-load';

import { STAGES, STAGE_COLOUR, filterFlow, focusSelection, inStateText, stageStart, pointsOf, selectFlow, stageOf, type FlowSelection, type Focus } from './flow-model';
import { usePageFilterText } from './page-filter-store';
import { InHeader } from './header-slot';
import { FlowStats } from './FlowStats';
import { FlowTrain } from './FlowTrain';
import { ErrorNote } from './ui';

const PKG_COLOUR: Record<string, { fill: string; stroke: string }> = {
  DRAFT: { fill: '#fef9c3', stroke: '#a16207' },
  PUBLISHED: { fill: '#dcfce7', stroke: '#15803d' },
  ARCHIVED: { fill: '#f1f5f9', stroke: '#64748b' },
};

/* ------------------------------------------------------------------ 3. status board */
function StatusBoard({ sel }: { sel: FlowSelection }) {
  // One column per package state, then one per stage of the vendor files.
  const lanes: { key: string; title: string; items: ReactNode[]; fill: string }[] = [
    ...(['DRAFT', 'PUBLISHED', 'ARCHIVED'] as const).map((status) => ({
      key: `package-${status}`,
      title: `Package · ${status.charAt(0)}${status.slice(1).toLowerCase()}`,
      fill: '#eef2f7',
      items: sel.packages
        .filter((p) => p.status === status)
        .map((p) => (
          <Card2 key={p.id} href={`/admin/workbooks/${p.id}`} title={p.code} sub={`${p.status} · ${sel.files.filter((f) => f.packageId === p.id).length} vendors`} since={inStateText(p.stateSince)} {...(PKG_COLOUR[p.status] ?? PKG_COLOUR.ARCHIVED!)} />
        )),
    })),
    ...STAGES.map((s) => ({
      key: s.key,
      title: s.label,
      fill: '#eef2f7',
      items: sel.files
        .filter((f) => stageOf(f, pointsOf(sel, f)) === s.key)
        .map((f) => <Card2 key={f.assignmentId} href={f.vendorWorkbookId ? `/admin/vendor-workbooks/${f.vendorWorkbookId}` : undefined} title={`${f.vendorCode} · ${sel.packages.find((p) => p.id === f.packageId)?.categoryCode ?? ''}`} sub={`${f.answered} answers${f.round ? ` · round ${f.round}` : ''}${pointsOf(sel, f) ? ` · ${f.closed}/${pointsOf(sel, f)} closed` : ''}`} since={inStateText(stageStart(f, s.key))} {...STAGE_COLOUR[s.key]} />),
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
function Card2({ title, sub, since, fill, stroke, href }: { title: string; sub: string; since?: string; fill: string; stroke: string; href?: string }) {
  const body = (
    <>
      <p className="break-words text-xs font-extrabold text-navy-900 [overflow-wrap:anywhere]">{title}</p>
      <p className="break-words text-[11px] text-navy-600 [overflow-wrap:anywhere]">{sub}</p>
      {since && <p className="break-words text-[11px] font-semibold text-navy-700 [overflow-wrap:anywhere]" data-testid="card-since">{since}</p>}
    </>
  );
  const cls = 'block min-w-0 rounded-lg border-2 px-2 py-1.5';
  // Opens the underlying workbook in a new tab, so the board stays where it is.
  return href ? (
    <a href={href} target="_blank" rel="noopener noreferrer" title="Open in a new tab" className={`${cls} hover:brightness-95`} style={{ background: fill, borderColor: stroke }}>
      {body}
    </a>
  ) : (
    <div className={cls} style={{ background: fill, borderColor: stroke }}>{body}</div>
  );
}

/* ------------------------------------------------------------------ page */
export function LiveFlowPage() {
  const { data, error, loading, reload } = useLoad(() => adminApi.flowReport(), []);
  // Live: the report is read again every few seconds while this tab is visible, and at once when the tab is shown again.
  // The page keeps showing the last data meanwhile, so nothing flickers and a clicked package or vendor stays selected.
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);
  // Automatic refreshing is a Config choice (off by default); "Refresh now" always works.
  const { flowAutoRefresh, flowRefreshSeconds } = useAppSettings();
  useEffect(() => {
    if (!flowAutoRefresh) return;
    const tick = () => document.visibilityState === 'visible' && reload();
    const id = setInterval(tick, flowRefreshSeconds * 1000);
    document.addEventListener('visibilitychange', tick);
    return () => {
      clearInterval(id);
      document.removeEventListener('visibilitychange', tick);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flowAutoRefresh, flowRefreshSeconds]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (data) setUpdatedAt(new Date());
  }, [data]);
  const [focus, setFocus] = useState<Focus | null>(null);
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
            <span className={`inline-block h-2 w-2 rounded-full ${error ? 'bg-red-400' : flowAutoRefresh ? 'animate-pulse bg-green-500' : 'bg-navy-300'}`} />
            {error ? 'Live updates paused' : flowAutoRefresh ? 'Live' : 'Auto-refresh off'}
            {updatedAt && <span>· updated {updatedAt.toLocaleTimeString()}</span>}
            <Button variant="ghost" size="sm" data-testid="flow-refresh" onClick={reload} disabled={loading}>Refresh now</Button>
          </div>
        </InHeader>
      )}
      <ErrorNote message={error} />
      {loading && !data && <Spinner label="Loading flow" />}
      {data && sel && (
        <div className="space-y-2">
          <Card>
            <div className="flex flex-col gap-2 p-1 min-[1800px]:flex-row" data-testid="flow-train-section">
              <div className="min-w-0 flex-1"><FlowTrain sel={sel} focus={focus} onFocus={(f) => { setFocus(f); if (f) setStatsOpen(true); }} /></div>
              {statsOpen && <FlowStats scoped={focusSelection(sel, focus)} focus={focus} label={focusLabel} onClear={() => setFocus(null)} />}
            </div>
          </Card>
          <Card>
            <h2 className="border-b border-navy-100 px-4 py-2 text-sm font-bold text-navy-900">Status board</h2>
            <div data-testid="flow-board"><StatusBoard sel={sel} /></div>
          </Card>
        </div>
      )}
    </>
  );
}
