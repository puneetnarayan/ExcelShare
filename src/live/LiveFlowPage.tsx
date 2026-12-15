import { Button } from '@/components/ui/Button';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link } from '@/components/ui/AppLink';
import { Card } from '@/components/ui/Card';
import { PageHeader } from '@/components/ui/PageHeader';
import { Spinner } from '@/components/ui/Spinner';
import { adminApi } from '@/lib/admin-api';
import { useLoad } from '@/lib/use-load';
import type { FlowFile, FlowPackage } from '@shared/schemas/reports';
import { STAGES, STAGE_COLOUR, emailsOf, focusSelection, inStateText, stageStart, pointsOf, searchFlow, selectFlow, selectionOptions, stageOf, type FlowBy, type FlowSelection, type Focus } from './flow-model';
import { FlowStats } from './FlowStats';
import { FlowTrain } from './FlowTrain';
import { ErrorNote } from './ui';

const NAVY = '#1e2a4a';
const REFRESH_MS = 10_000;
const BY: [FlowBy, string][] = [
  ['package', 'Package'],
  ['vendor', 'Vendor'],
  ['email', 'E-mail'],
];
const PKG_COLOUR: Record<string, { fill: string; stroke: string }> = {
  DRAFT: { fill: '#fef9c3', stroke: '#a16207' },
  PUBLISHED: { fill: '#dcfce7', stroke: '#15803d' },
  ARCHIVED: { fill: '#f1f5f9', stroke: '#64748b' },
};

/* ------------------------------------------------------------------ 2. package tree */
function Chip({ children, fill, text }: { children: ReactNode; fill: string; text: string }) {
  return <span className="rounded-full px-2 py-0.5 text-[11px] font-bold uppercase" style={{ background: fill, color: text }}>{children}</span>;
}
function PointsBar({ closed, commented, total }: { closed: number; commented: number; total: number }) {
  if (!total) return <p className="text-[11px] text-navy-500">No Admin review column in this package.</p>;
  const pct = (n: number) => `${Math.min(100, (n / total) * 100)}%`;
  return (
    <div>
      <div className="flex h-2 overflow-hidden rounded bg-navy-100" role="img" aria-label={`${closed} closed, ${commented} commented, ${total} in total`}>
        <div style={{ width: pct(closed), background: '#16a34a' }} />
        <div style={{ width: pct(commented), background: '#ef4444' }} />
      </div>
      <p className="mt-0.5 text-[11px] text-navy-600">{closed} of {total} points closed{commented ? ` · ${commented} with a comment` : ''}</p>
    </div>
  );
}
function VendorCard({ f, points }: { f: FlowFile; points: number }) {
  const stage = stageOf(f, points);
  const c = STAGE_COLOUR[stage];
  const label = STAGES.find((s) => s.key === stage)!;
  return (
    <div className="rounded-lg border border-navy-200 bg-white p-3" data-testid={`flow-vendor-${f.vendorCode}`}>
      <div className="flex items-center justify-between gap-2">
        <span className="font-bold text-navy-900">{f.vendorCode} <span className="text-xs font-normal text-navy-500">{f.vendorName}</span></span>
        <Chip fill={c.fill} text={c.text}>{label.label}</Chip>
      </div>
      <p className="mt-1 break-all text-xs text-navy-700">{emailsOf(f).join(', ') || 'No e-mail set'}</p>
      <p className="mb-1.5 text-xs text-navy-500">
        {f.answered} answer{f.answered === 1 ? '' : 's'} saved{f.round ? ` · round ${f.round} sent` : ''}
        {f.vendorWorkbookId && <> · <Link to={`/admin/vendor-workbooks/${f.vendorWorkbookId}`}>open file</Link></>}
      </p>
      <PointsBar closed={f.closed} commented={f.commented} total={points} />
    </div>
  );
}
function PackageTree({ sel }: { sel: FlowSelection }) {
  if (!sel.packages.length) return <p className="p-4 text-sm text-navy-500">Nothing to show for this selection.</p>;
  return (
    <div className="space-y-4 p-3">
      {sel.packages.map((p: FlowPackage) => {
        const files = sel.files.filter((f) => f.packageId === p.id);
        const col = PKG_COLOUR[p.status] ?? PKG_COLOUR.ARCHIVED!;
        return (
          <div key={p.id} className="grid gap-3 md:grid-cols-[260px_1fr]" data-testid={`flow-package-${p.code}`}>
            <div className="h-fit rounded-xl p-3 text-white" style={{ background: NAVY }}>
              <p className="font-bold">{p.code}</p>
              <p className="text-xs text-navy-200">{p.name}</p>
              <p className="mt-1 text-xs text-navy-200">Category: {p.categoryCode} · {p.version === 0 ? 'not published' : `v${p.version}`}</p>
              <span className="mt-2 inline-block"><Chip fill={col.fill} text={col.stroke}>{p.status}</Chip></span>
            </div>
            <div className="space-y-2 border-l-2 border-navy-200 pl-3">
              {files.length === 0 && <p className="rounded-lg border border-dashed border-navy-300 p-3 text-xs text-navy-500">Not allotted to any vendor.</p>}
              {files.map((f) => <VendorCard key={f.assignmentId} f={f} points={p.points} />)}
            </div>
          </div>
        );
      })}
    </div>
  );
}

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
  useEffect(() => {
    const tick = () => document.visibilityState === 'visible' && reload();
    const id = setInterval(tick, REFRESH_MS);
    document.addEventListener('visibilitychange', tick);
    return () => {
      clearInterval(id);
      document.removeEventListener('visibilitychange', tick);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (data) setUpdatedAt(new Date());
  }, [data]);
  const [by, setBy] = useState<FlowBy>('package');
  const [value, setValue] = useState('');
  const [focus, setFocus] = useState<Focus | null>(null);
  // The statistics panel starts closed so the whole diagram is in view; clicking a package or vendor opens it.
  const [statsOpen, setStatsOpen] = useState(false);
  const options = useMemo(() => (data ? selectionOptions(data, by) : []), [data, by]);
  const [search, setSearch] = useState('');
  const sel = useMemo(() => (data ? searchFlow(selectFlow(data, by, value), search) : null), [data, by, value, search]);
  const focusLabel = !focus || !sel ? '' : focus.kind === 'package' ? (sel.packages.find((p) => p.id === focus.id)?.code ?? '') : (sel.files.find((f) => f.vendorId === focus.id)?.vendorName ?? '');
  return (
    <>
      <PageHeader title="Flow" />
      <ErrorNote message={error} />
      {loading && !data && <Spinner label="Loading flow" />}
      {data && sel && (
        <div className="space-y-4">
          <Card>
            <div className="flex flex-wrap items-end gap-3 p-3">
              <div role="tablist" aria-label="Show flow for" className="flex gap-1">
                {BY.map(([k, label]) => (
                  <button key={k} role="tab" type="button" aria-selected={by === k} data-testid={`flow-by-${k}`} onClick={() => { setBy(k); setValue(''); setFocus(null); }} className={`btn h-8 px-3 text-sm ${by === k ? 'btn-primary' : 'btn-ghost'}`}>
                    {label}
                  </button>
                ))}
              </div>
              <label className="text-xs font-semibold text-navy-700">
                {by === 'package' ? 'Package' : by === 'vendor' ? 'Vendor' : 'E-mail'}
                <select data-testid="flow-select" value={value} onChange={(e) => { setValue(e.target.value); setFocus(null); }} className="ml-2 h-8 min-w-64 rounded border border-navy-200 px-2 text-sm font-normal">
                  <option value="">All</option>
                  {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                </select>
              </label>
              <input type="search" value={search} onChange={(e) => { setSearch(e.target.value); setFocus(null); }} placeholder="Search package, vendor, e-mail" aria-label="Search the flow" data-testid="flow-search" className="h-8 w-72 rounded border border-navy-200 px-2 text-sm" />
              <div className="flex items-center gap-2 text-[11px] text-navy-600" data-testid="flow-live" aria-live="polite">
                <span className={`inline-block h-2 w-2 rounded-full ${error ? 'bg-red-400' : 'animate-pulse bg-green-500'}`} />
                {error ? 'Live updates paused' : 'Live'}
                {updatedAt && <span>· updated {updatedAt.toLocaleTimeString()}</span>}
                <Button variant="ghost" size="sm" data-testid="flow-refresh" onClick={reload} disabled={loading}>Refresh now</Button>
              </div>
              <div className="ml-auto flex flex-wrap gap-1.5 text-[11px]">
                {STAGES.map((s) => <Chip key={s.key} fill={STAGE_COLOUR[s.key].fill} text={STAGE_COLOUR[s.key].text}>{s.label}</Chip>)}
              </div>
            </div>
          </Card>
          <Card>
            <div className="flex justify-end px-3 pt-2">
              <button type="button" data-testid="flow-stats-toggle" aria-expanded={statsOpen} onMouseEnter={() => setStatsOpen(true)} onClick={() => setStatsOpen((o) => !o)} className="btn btn-ghost h-7 px-2 text-xs">
                {statsOpen ? 'Hide statistics ▴' : 'Show statistics ▾'}
              </button>
            </div>
            <div className="flex flex-col gap-3 p-2 min-[1800px]:flex-row" data-testid="flow-train-section">
              <div className="min-w-0 flex-1"><FlowTrain sel={sel} focus={focus} onFocus={(f) => { setFocus(f); if (f) setStatsOpen(true); }} /></div>
              {statsOpen && <FlowStats scoped={focusSelection(sel, focus)} focus={focus} label={focusLabel} onClear={() => setFocus(null)} />}
            </div>
          </Card>
          <Card>
            <h2 className="border-b border-navy-100 px-4 py-2 text-sm font-bold text-navy-900">Status board</h2>
            <div data-testid="flow-board"><StatusBoard sel={sel} /></div>
          </Card>
          <Card>
            <h2 className="border-b border-navy-100 px-4 py-2 text-sm font-bold text-navy-900">Package, vendors, e-mails and progress</h2>
            <div data-testid="flow-tree"><PackageTree sel={sel} /></div>
          </Card>
        </div>
      )}
    </>
  );
}
