import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link } from '@/components/ui/AppLink';
import { Card } from '@/components/ui/Card';
import { PageHeader } from '@/components/ui/PageHeader';
import { Spinner } from '@/components/ui/Spinner';
import { adminApi } from '@/lib/admin-api';
import { useLoad } from '@/lib/use-load';
import type { FlowFile, FlowPackage } from '@shared/schemas/reports';
import { STAGES, STAGE_COLOUR, emailsOf, focusSelection, pointsOf, selectFlow, selectionOptions, stageOf, type FileStage, type FlowBy, type FlowSelection, type Focus } from './flow-model';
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

/* ------------------------------------------------------------------ 1. process flow */
function Node({ x, y, w, h, title, lines = [], fill = '#fff', stroke = NAVY, dash = false, tc = NAVY }: { x: number; y: number; w: number; h: number; title: string; lines?: string[]; fill?: string; stroke?: string; dash?: boolean; tc?: string }) {
  const top = y + h / 2 - (lines.length * 14) / 2 + (lines.length ? 2 : 7);
  return (
    <g>
      <rect x={x} y={y} width={w} height={h} rx={10} fill={fill} stroke={stroke} strokeWidth={2} strokeDasharray={dash ? '6 4' : undefined} />
      <text x={x + w / 2} y={top - (lines.length ? 2 : 0)} textAnchor="middle" fontSize={15} fontWeight={700} fill={tc}>{title}</text>
      {lines.map((l, i) => (
        <text key={i} x={x + w / 2} y={top + 16 + i * 14} textAnchor="middle" fontSize={11.5} fill="#475569">{l}</text>
      ))}
    </g>
  );
}
function Diamond({ cx, cy, w, h, lines }: { cx: number; cy: number; w: number; h: number; lines: string[] }) {
  return (
    <g>
      <polygon points={`${cx},${cy - h / 2} ${cx + w / 2},${cy} ${cx},${cy + h / 2} ${cx - w / 2},${cy}`} fill="#fef3c7" stroke="#b45309" strokeWidth={2} />
      {lines.map((l, i) => (
        <text key={i} x={cx} y={cy + (i - (lines.length - 1) / 2) * 15 + 4} textAnchor="middle" fontSize={12.5} fontWeight={700} fill="#78350f">{l}</text>
      ))}
    </g>
  );
}
function Arrow({ d, colour = '#475569', dash = false, label, lx = 0, ly = 0 }: { d: string; colour?: string; dash?: boolean; label?: string; lx?: number; ly?: number }) {
  return (
    <g>
      <path d={d} fill="none" stroke={colour} strokeWidth={2.2} strokeDasharray={dash ? '6 4' : undefined} markerEnd={`url(#fa${colour.slice(1)})`} />
      {label && <text x={lx} y={ly} textAnchor="middle" fontSize={11.5} fontWeight={700} fill={colour}>{label}</text>}
    </g>
  );
}

function ProcessFlow({ sel }: { sel: FlowSelection }) {
  const count = (s: string) => sel.packages.filter((p) => p.status === s).length;
  const vendors = new Set(sel.files.map((f) => f.vendorId)).size;
  const emails = new Set(sel.files.flatMap(emailsOf)).size;
  const by = new Map<FileStage, number>();
  for (const f of sel.files) by.set(stageOf(f, pointsOf(sel, f)), (by.get(stageOf(f, pointsOf(sel, f))) ?? 0) + 1);
  const n = (s: FileStage) => by.get(s) ?? 0;
  const closed = sel.files.reduce((t, f) => t + f.closed, 0);
  const commented = sel.files.reduce((t, f) => t + f.commented, 0);
  const total = sel.files.reduce((t, f) => t + pointsOf(sel, f), 0);
  const cats = new Set(sel.packages.map((p) => p.categoryCode)).size;
  const arrowCols = ['475569', '15803d', 'b91c1c', '1d4ed8', '7e22ce', 'b45309'];
  return (
    <svg viewBox="0 80 1400 690" className="w-full min-w-[900px]" fontFamily="inherit" role="img" aria-label="End-to-end flow">
      <defs>
        {arrowCols.map((c) => (
          <marker key={c} id={`fa${c}`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse">
            <path d="M0,0 L10,5 L0,10 z" fill={`#${c}`} />
          </marker>
        ))}
      </defs>
      <Node x={30} y={100} w={170} h={72} title="1  Package made" lines={[`${sel.packages.length} package${sel.packages.length === 1 ? '' : 's'} in this view`, 'sheets and columns']} />
      <Node x={235} y={100} w={190} h={72} title="2  Status" lines={[`Draft ${count('DRAFT')} · Published ${count('PUBLISHED')}`, `Archived ${count('ARCHIVED')}`]} fill="#fef9c3" stroke="#a16207" />
      <Node x={455} y={100} w={215} h={72} title="3  Allotted to category" lines={[`${cats} categor${cats === 1 ? 'y' : 'ies'}`, [...new Set(sel.packages.map((p) => p.categoryCode))].slice(0, 2).join(', ')]} />
      <Node x={700} y={100} w={215} h={72} title="4  Allotted to vendors" lines={[`${vendors} vendor${vendors === 1 ? '' : 's'} · ${sel.files.length} file${sel.files.length === 1 ? '' : 's'}`, [...new Set(sel.files.map((f) => f.vendorCode))].slice(0, 3).join(' · ')]} />
      <Node x={945} y={100} w={200} h={72} title="5  E-mails" lines={[`${emails} e-mail address${emails === 1 ? '' : 'es'}`, 'To: vendor contact · Cc: extra']} />
      <Node x={1190} y={100} w={190} h={72} title="Archived" lines={['read-only, data kept;', 'can be restored / deleted']} fill="#f1f5f9" stroke="#64748b" dash tc="#475569" />
      <Arrow d="M200,136 L235,136" />
      <Arrow d="M425,136 L455,136" />
      <Arrow d="M670,136 L700,136" />
      <Arrow d="M915,136 L945,136" />
      <Arrow d="M1145,136 L1190,136" colour="#475569" dash />
      <Arrow d="M1045,172 L1045,215 L125,215 L125,290" label="vendor receives e-mail + file" lx={600} ly={208} />
      <Node x={30} y={290} w={190} h={78} title="6  Vendor file created" lines={[`${sel.files.length} file${sel.files.length === 1 ? '' : 's'}, one per vendor`, 'opens from the e-mail link']} />
      <Node x={280} y={250} w={190} h={56} title={`Untouched · ${n('UNTOUCHED')}`} lines={['nothing entered yet']} fill="#f1f5f9" stroke="#64748b" tc="#475569" />
      <Node x={280} y={330} w={190} h={56} title={`Working · ${n('WORKING')}`} lines={['answers saved, not sent']} fill="#fef9c3" stroke="#a16207" />
      <Arrow d="M220,318 L280,285" />
      <Arrow d="M220,340 L280,356" />
      <Arrow d="M375,306 L375,330" dash />
      <Node x={530} y={320} w={170} h={76} title="7  Vendor submits" lines={[`${n('SUBMITTED')} waiting for Admin`, `${n('REOPENED')} reopened`]} fill="#dbeafe" stroke="#1d4ed8" />
      <Arrow d="M470,358 L530,358" colour="#1d4ed8" />
      <Node x={760} y={320} w={170} h={76} title="8  Admin reviews" lines={['compare view: vendor', 'answers vs master']} fill="#f3e8ff" stroke="#7e22ce" />
      <Arrow d="M700,358 L760,358" colour="#7e22ce" />
      <Diamond cx={1050} cy={358} w={170} h={96} lines={['Is the point', 'satisfied?']} />
      <Arrow d="M930,358 L965,358" colour="#7e22ce" />
      <Node x={1160} y={250} w={190} h={64} title={`Point Closed · ${closed}`} lines={['review cell turns green']} fill="#dcfce7" stroke="#15803d" tc="#166534" />
      <Node x={1160} y={402} w={190} h={64} title={`Admin comment · ${commented}`} lines={['written in the review column']} fill="#fee2e2" stroke="#b91c1c" tc="#991b1b" />
      <Arrow d="M1085,325 L1160,285" colour="#15803d" label="Yes" lx={1100} ly={286} />
      <Arrow d="M1085,391 L1160,430" colour="#b91c1c" label="No" lx={1100} ly={430} />
      <Arrow d="M1255,466 L1255,500 L615,500 L615,396" colour="#b91c1c" dash label="file re-opened to the vendor; vendor corrects and submits again (next round)" lx={930} ly={493} />
      <Arrow d="M1350,282 L1385,282 L1385,600 L1310,600" colour="#15803d" />
      <Diamond cx={1180} cy={600} w={260} h={100} lines={['All points closed', 'in every sheet?']} />
      <Node x={560} y={570} w={230} h={60} title={`Closed · ${n('CLOSED')}`} lines={['all points of the file closed']} fill="#dcfce7" stroke="#15803d" tc="#166534" />
      <Arrow d="M1050,600 L790,600" colour="#15803d" label="Yes" lx={920} ly={592} />
      <Node x={560} y={660} w={230} h={60} title={`Admin confirms · ${n('ACCEPTED')}`} lines={['accepted by hand,', 'or the sheet stays open']} fill="#fef9c3" stroke="#a16207" />
      <Arrow d="M1180,650 L1180,690 L790,690" colour="#b45309" label="No / partly" lx={1000} ly={682} />
      <rect x={30} y={470} width={470} height={250} rx={12} fill="#fff" stroke="#cbd5e1" />
      <text x={48} y={498} fontSize={14} fontWeight={800} fill={NAVY}>Right now, for this view</text>
      {[
        ['Packages', `${sel.packages.length}`],
        ['Vendor files', `${sel.files.length}`],
        ['Untouched / working', `${n('UNTOUCHED')} / ${n('WORKING')}`],
        ['Submitted / reopened', `${n('SUBMITTED')} / ${n('REOPENED')}`],
        ['Closed / confirmed', `${n('CLOSED')} / ${n('ACCEPTED')}`],
        ['Points', total ? `${closed} closed · ${commented} with a comment · ${total} in total per vendor file` : 'no Admin review column yet'],
      ].map(([a, c], i) => (
        <g key={a}>
          <text x={48} y={530 + i * 30} fontSize={12} fontWeight={700} fill="#334155">{a}</text>
          <text x={215} y={530 + i * 30} fontSize={12} fill="#475569">{c}</text>
        </g>
      ))}
    </svg>
  );
}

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
  const lanes: { key: string; title: string; items: ReactNode[]; fill: string }[] = [
    {
      key: 'package',
      title: 'Package state',
      fill: '#eef2f7',
      items: sel.packages.map((p) => (
        <Card2 key={p.id} title={p.code} sub={`${p.status} · ${sel.files.filter((f) => f.packageId === p.id).length} vendors`} {...(PKG_COLOUR[p.status] ?? PKG_COLOUR.ARCHIVED!)} />
      )),
    },
    ...STAGES.map((s) => ({
      key: s.key,
      title: s.label,
      fill: '#eef2f7',
      items: sel.files
        .filter((f) => stageOf(f, pointsOf(sel, f)) === s.key)
        .map((f) => <Card2 key={f.assignmentId} title={`${f.vendorCode} · ${sel.packages.find((p) => p.id === f.packageId)?.categoryCode ?? ''}`} sub={`${f.answered} answers${f.round ? ` · round ${f.round}` : ''}${pointsOf(sel, f) ? ` · ${f.closed}/${pointsOf(sel, f)} closed` : ''}`} {...STAGE_COLOUR[s.key]} />),
    })),
  ];
  return (
    <div className="overflow-x-auto p-3">
      <div className="grid min-w-[1100px] grid-cols-7 gap-3">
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
function Card2({ title, sub, fill, stroke }: { title: string; sub: string; fill: string; stroke: string }) {
  return (
    <div className="rounded-lg border-2 px-2 py-1.5" style={{ background: fill, borderColor: stroke }}>
      <p className="text-xs font-extrabold text-navy-900">{title}</p>
      <p className="text-[11px] text-navy-600">{sub}</p>
    </div>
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
  const options = useMemo(() => (data ? selectionOptions(data, by) : []), [data, by]);
  const sel = useMemo(() => (data ? selectFlow(data, by, value) : null), [data, by, value]);
  const focusLabel = !focus || !sel ? '' : focus.kind === 'package' ? (sel.packages.find((p) => p.id === focus.id)?.code ?? '') : (sel.files.find((f) => f.vendorId === focus.id)?.vendorName ?? '');
  return (
    <>
      <PageHeader title="Flow" description="From package to closure: allotment, vendor work, Admin review and final closure, for a package, a vendor or an e-mail address." />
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
              <div className="flex items-center gap-2 text-[11px] text-navy-600" data-testid="flow-live" aria-live="polite">
                <span className={`inline-block h-2 w-2 rounded-full ${error ? 'bg-red-400' : 'animate-pulse bg-green-500'}`} />
                {error ? 'Live updates paused' : 'Live'}
                {updatedAt && <span>· updated {updatedAt.toLocaleTimeString()}</span>}
                <button type="button" className="btn btn-ghost h-7 px-2 text-xs" data-testid="flow-refresh" onClick={reload} disabled={loading}>Refresh now</button>
              </div>
              <div className="ml-auto flex flex-wrap gap-1.5 text-[11px]">
                {STAGES.map((s) => <Chip key={s.key} fill={STAGE_COLOUR[s.key].fill} text={STAGE_COLOUR[s.key].text}>{s.label}</Chip>)}
              </div>
            </div>
          </Card>
          <Card>
            <h2 className="border-b border-navy-100 px-4 py-2 text-sm font-bold text-navy-900">1 · Package to closure, vendor by vendor</h2>
            <div className="flex flex-col gap-3 p-2 min-[1800px]:flex-row" data-testid="flow-train-section">
              <div className="min-w-0 flex-1"><FlowTrain sel={sel} focus={focus} onFocus={setFocus} /></div>
              <FlowStats scoped={focusSelection(sel, focus)} focus={focus} label={focusLabel} onClear={() => setFocus(null)} />
            </div>
          </Card>
          <Card>
            <h2 className="border-b border-navy-100 px-4 py-2 text-sm font-bold text-navy-900">2 · End-to-end flow</h2>
            <div className="overflow-x-auto p-2" data-testid="flow-process"><ProcessFlow sel={sel} /></div>
          </Card>
          <Card>
            <h2 className="border-b border-navy-100 px-4 py-2 text-sm font-bold text-navy-900">3 · Package, vendors, e-mails and progress</h2>
            <div data-testid="flow-tree"><PackageTree sel={sel} /></div>
          </Card>
          <Card>
            <h2 className="border-b border-navy-100 px-4 py-2 text-sm font-bold text-navy-900">4 · Status board</h2>
            <div data-testid="flow-board"><StatusBoard sel={sel} /></div>
          </Card>
        </div>
      )}
    </>
  );
}
