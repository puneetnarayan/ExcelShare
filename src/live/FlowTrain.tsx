import { Fragment, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { FlowFile, FlowPackage } from '../../shared/schemas/reports.js';
import { pointsOf, trainStates, type Focus, type FlowSelection, type Tone, type TrainStep } from './flow-model';

/** Light pastel palette: fill, line/border, text. */
const TONE: Record<Tone, { fill: string; stroke: string; text: string }> = {
  green: { fill: '#d9f2e3', stroke: '#86c9a0', text: '#2f6b45' },
  red: { fill: '#fbdcdc', stroke: '#e29a9a', text: '#8a3a3a' },
  blue: { fill: '#dbe8fb', stroke: '#93b4e6', text: '#34568f' },
  amber: { fill: '#fdf0d0', stroke: '#e6c377', text: '#7a5a14' },
  grey: { fill: '#eef1f5', stroke: '#c3ccd8', text: '#5b6676' },
};
const PKG_TONE: Record<string, { fill: string; stroke: string; text: string }> = {
  PUBLISHED: { fill: '#e8e2f7', stroke: '#b6a8e0', text: '#4a3f7a' },
  DRAFT: { fill: '#fdf0d0', stroke: '#e6c377', text: '#7a5a14' },
  ARCHIVED: TONE.grey,
};
const VENDOR = { fill: '#e3f1f7', stroke: '#9cc9dc', text: '#2f5d70' };

const COLS = [
  { key: 'package', title: 'Package', w: 190 },
  { key: 'vendor', title: 'Allotted vendors', w: 175 },
  { key: 'working', title: 'Working', w: 215 },
  { key: 'submitted', title: 'Submitted', w: 195 },
  { key: 'approval', title: 'Admin approval', w: 205 },
  { key: 'closure', title: 'Final closure', w: 110 },
] as const;
const GAP = 38;
const ROW_H = 42;
const ROW_GAP = 8;
const GROUP_GAP = 26;
const TOP = 30;
const NODE_H = 36;
const xOf = (i: number) => 18 + COLS.slice(0, i).reduce((t, c) => t + c.w + GAP, 0);
const WIDTH = xOf(COLS.length - 1) + COLS[COLS.length - 1]!.w + 14;
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** Breaks a long code or name into lines of at most `max` characters, preferably after _ - . or a space. */
function wrapText(text: string, max: number): string[] {
  const lines: string[] = [];
  let rest = text;
  while (rest.length > max) {
    const slice = rest.slice(0, max);
    const at = Math.max(slice.lastIndexOf('_'), slice.lastIndexOf(' '), slice.lastIndexOf('-'), slice.lastIndexOf('.'));
    const cut = at >= Math.floor(max / 2) ? at + 1 : max;
    lines.push(rest.slice(0, cut).trimEnd());
    rest = rest.slice(cut);
  }
  if (rest) lines.push(rest);
  return lines;
}
const PKG_CHARS = 23;

interface Row {
  f: FlowFile | null;
  y: number;
  pkg: FlowPackage;
}

function ArrowButton({ cx, cy, label, onClick, testId, colour }: { cx: number; cy: number; label: string; onClick: () => void; testId: string; colour: string }) {
  return (
    <g role="button" tabIndex={0} aria-label={label} data-testid={testId} style={{ cursor: 'pointer' }} onClick={onClick} onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && onClick()}>
      <title>{label}</title>
      <circle cx={cx} cy={cy} r={9} fill="#fff" stroke={colour} strokeWidth={1.5} />
      <path d={`M${cx - 2.5},${cy - 4} L${cx + 3},${cy} L${cx - 2.5},${cy + 4}`} fill="none" stroke={colour} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
    </g>
  );
}

function StepNode({ x, w, cy, step, vendor, children }: { x: number; w: number; cy: number; step: TrainStep; vendor?: string; children?: React.ReactNode }) {
  const t = TONE[step.tone];
  const room = Math.floor((w - 20 - (vendor ? 30 : 0)) / 6.3);
  return (
    <g>
      <rect x={x} y={cy - NODE_H / 2} width={w} height={NODE_H} rx={9} fill={t.fill} stroke={t.stroke} strokeWidth={1.6} strokeDasharray={step.tone === 'grey' ? '4 3' : undefined} />
      <text x={x + 10} y={cy - (step.sub ? 3 : -4)} fontSize={12} fontWeight={700} fill={t.text}>
        {step.title}
        {vendor && <tspan fontWeight={500} opacity={0.9}> ({clip(vendor, Math.max(6, room - step.title.length - 3))})</tspan>}
      </text>
      {step.sub && <text x={x + 10} y={cy + 11} fontSize={10} fill={t.text} opacity={0.85}>{clip(step.sub, 22)}</text>}
      {children}
    </g>
  );
}

/** Horizontal "train" diagram: package -> allotted vendors -> working -> submitted -> Admin approval -> final closure, one line per vendor. */
export function FlowTrain({ sel, focus = null, onFocus }: { sel: FlowSelection; focus?: Focus | null; onFocus?: (f: Focus | null) => void }) {
  const pick = (kind: Focus['kind'], id: string) => onFocus?.(focus?.kind === kind && focus.id === id ? null : { kind, id });
  const navigate = useNavigate();
  const [mailOf, setMailOf] = useState<string | null>(null);
  const rows: Row[] = [];
  const groups: { pkg: FlowPackage; rows: Row[]; top: number; h: number; lines: string[]; pcy: number }[] = [];
  let y = TOP;
  for (const pkg of sel.packages) {
    const files = sel.files.filter((f) => f.packageId === pkg.id);
    const lines = wrapText(pkg.code, PKG_CHARS);
    const boxH = 14 + lines.length * 15 + 30;
    const rowsH = (files.length || 1) * (ROW_H + ROW_GAP) - ROW_GAP;
    const h = Math.max(boxH, rowsH);
    const top = y;
    let ry = top + (h - rowsH) / 2;
    const g: Row[] = (files.length ? files : [null]).map((f) => {
      const r = { f, y: ry, pkg };
      ry += ROW_H + ROW_GAP;
      return r;
    });
    rows.push(...g);
    groups.push({ pkg, rows: g, top, h, lines, pcy: top + h / 2 });
    y += h + GROUP_GAP;
  }
  const height = y - GROUP_GAP + 12;
  const cyOf = (r: Row) => r.y + ROW_H / 2;
  const open = rows.find((r) => r.f && r.f.assignmentId === mailOf)?.f ?? null;
  const openRow = rows.find((r) => r.f && r.f.assignmentId === mailOf);

  if (!sel.packages.length) return <p className="p-4 text-sm text-navy-500">Nothing to show for this selection.</p>;
  return (
    <div className="overflow-x-auto p-2">
      <div className="relative" style={{ width: WIDTH, height }} data-testid="flow-train">
        <svg width={WIDTH} height={height} fontFamily="inherit" role="img" aria-label="Package to vendors to closure">
          {COLS.map((c, i) => (
            <text key={c.key} x={xOf(i) + c.w / 2} y={16} textAnchor="middle" fontSize={11} fontWeight={800} fill="#64748b" style={{ textTransform: 'uppercase' }}>{c.title}</text>
          ))}
          {groups.map(({ pkg, rows: g, top, h, lines, pcy }, gi) => {
            const pt = PKG_TONE[pkg.status] ?? TONE.grey;
            return (
              <Fragment key={pkg.id}>
                {/* a soft band behind everything of this package, with an accent bar, tells packages apart */}
                <g aria-hidden="true">
                  <rect x={4} y={top - 7} width={WIDTH - 8} height={h + 14} rx={14} fill={gi % 2 === 0 ? '#f7f8fc' : '#fbf9f3'} stroke={pt.stroke} strokeOpacity={focus?.kind === 'package' && focus.id === pkg.id ? 1 : 0.55} strokeWidth={focus?.kind === 'package' && focus.id === pkg.id ? 2.5 : 1.2} />
                  <rect x={4} y={top - 7} width={6} height={h + 14} rx={3} fill={pt.stroke} />
                </g>
                {/* package node: the full code, wrapped inside the box */}
                <g data-testid={`train-package-${pkg.code}`} role="button" tabIndex={0} aria-label={`Show statistics for package ${pkg.code}`} aria-pressed={focus?.kind === 'package' && focus.id === pkg.id} style={{ cursor: 'pointer' }} onClick={() => pick('package', pkg.id)} onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && pick('package', pkg.id)}>
                  <rect x={xOf(0)} y={pcy - (14 + lines.length * 15 + 30) / 2} width={COLS[0].w} height={14 + lines.length * 15 + 30} rx={10} fill={pt.fill} stroke={pt.stroke} strokeWidth={focus?.kind === 'package' && focus.id === pkg.id ? 3.5 : 1.8} />
                  {lines.map((l, i) => (
                    <text key={i} x={xOf(0) + 10} y={pcy - (14 + lines.length * 15 + 30) / 2 + 20 + i * 15} fontSize={12} fontWeight={800} fill={pt.text}>{l}</text>
                  ))}
                  <text x={xOf(0) + 10} y={pcy - (14 + lines.length * 15 + 30) / 2 + 20 + lines.length * 15 + 2} fontSize={10} fill={pt.text}>{pkg.status}{pkg.version ? ` · v${pkg.version}` : ''}</text>
                  <text x={xOf(0) + 10} y={pcy - (14 + lines.length * 15 + 30) / 2 + 20 + lines.length * 15 + 14} fontSize={9.5} fill={pt.text} opacity={0.85}>Category: {clip(pkg.categoryCode, 18)}</text>
                </g>
                {g.map((r) => {
                  const cy = cyOf(r);
                  if (!r.f) {
                    return (
                      <g key={`${pkg.id}-none`}>
                        <path d={`M${xOf(0) + COLS[0].w},${pcy} C${xOf(0) + COLS[0].w + GAP / 2},${pcy} ${xOf(1) - GAP / 2},${cy} ${xOf(1)},${cy}`} fill="none" stroke={TONE.grey.stroke} strokeWidth={1.8} strokeDasharray="4 3" />
                        <StepNode x={xOf(1)} w={COLS[1].w} cy={cy} step={{ tone: 'grey', title: 'No vendor allotted', sub: '' }} />
                      </g>
                    );
                  }
                  const f = r.f;
                  const st = trainStates(f, pointsOf(sel, f));
                  const steps: [number, TrainStep][] = [
                    [2, st.working],
                    [3, st.submitted],
                    [4, st.approval],
                    [5, st.closure],
                  ];
                  return (
                    <g key={f.assignmentId} data-testid={`train-row-${f.vendorCode}`}>
                      {/* tree line: package -> this vendor */}
                      <path d={`M${xOf(0) + COLS[0].w},${pcy} C${xOf(0) + COLS[0].w + GAP / 2},${pcy} ${xOf(1) - GAP / 2},${cy} ${xOf(1)},${cy}`} fill="none" stroke={pt.stroke} strokeWidth={2} />
                      {/* vendor node */}
                      <g role="button" tabIndex={0} aria-label={`Show statistics for vendor ${f.vendorName}`} aria-pressed={focus?.kind === 'vendor' && focus.id === f.vendorId} data-testid={`train-pick-vendor-${f.vendorCode}-${pkg.code}`} style={{ cursor: 'pointer' }} onClick={() => pick('vendor', f.vendorId)} onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && pick('vendor', f.vendorId)}>
                        <rect x={xOf(1)} y={cy - NODE_H / 2} width={COLS[1].w} height={NODE_H} rx={9} fill={VENDOR.fill} stroke={VENDOR.stroke} strokeWidth={focus?.kind === 'vendor' && focus.id === f.vendorId ? 3.5 : 1.6} />
                        <text x={xOf(1) + 10} y={cy - 3} fontSize={12} fontWeight={700} fill={VENDOR.text}>{clip(f.vendorCode, 15)}</text>
                        <text x={xOf(1) + 10} y={cy + 11} fontSize={10} fill={VENDOR.text} opacity={0.85}>{clip(f.vendorName, 20)}</text>
                      </g>
                      <ArrowButton cx={xOf(1) + COLS[1].w - 15} cy={cy} label={`Show e-mail addresses of ${f.vendorName}`} testId={`train-mail-${f.vendorCode}-${pkg.code}`} colour={VENDOR.stroke} onClick={() => setMailOf((m) => (m === f.assignmentId ? null : f.assignmentId))} />
                      {/* the chain of steps */}
                      <path d={`M${xOf(1) + COLS[1].w},${cy} L${xOf(2)},${cy}`} stroke={TONE[st.working.tone].stroke} strokeWidth={2} fill="none" />
                      {steps.map(([i, step], k) => {
                        const next = steps[k + 1];
                        return (
                          <Fragment key={i}>
                            <StepNode x={xOf(i)} w={COLS[i]!.w} cy={cy} step={step} {...(i <= 4 ? { vendor: f.vendorName } : {})}>
                              {i === 2 && f.vendorWorkbookId && (
                                <ArrowButton cx={xOf(2) + COLS[2].w - 15} cy={cy} label={`Open ${f.vendorName}'s workbook`} testId={`train-open-${f.vendorCode}-${pkg.code}`} colour={TONE[step.tone].stroke} onClick={() => navigate(`/admin/vendor-workbooks/${f.vendorWorkbookId}`)} />
                              )}
                            </StepNode>
                            {next && <path d={`M${xOf(i) + COLS[i]!.w},${cy} L${xOf(next[0])},${cy}`} stroke={TONE[next[1].tone].stroke} strokeWidth={2} fill="none" strokeDasharray={next[1].tone === 'grey' ? '4 3' : undefined} />}
                          </Fragment>
                        );
                      })}
                    </g>
                  );
                })}
              </Fragment>
            );
          })}
        </svg>
        {open && openRow && (
          <div className="absolute z-10 w-72 rounded-lg border border-navy-200 bg-white p-3 text-xs shadow-lg" style={{ left: xOf(1), top: cyOf(openRow) + NODE_H / 2 + 4 }} data-testid="train-mail-popover">
            <div className="mb-1 flex items-center justify-between">
              <span className="font-bold text-navy-900">{open.vendorName} · e-mails</span>
              <button type="button" aria-label="Close" className="text-navy-500 hover:text-navy-900" onClick={() => setMailOf(null)}>✕</button>
            </div>
            <MailLine label="To" list={open.toEmail ? [open.toEmail] : []} />
            <MailLine label="Cc" list={open.ccEmails} />
            <MailLine label="Users" list={open.userEmails} />
            {!open.toEmail && open.ccEmails.length === 0 && open.userEmails.length === 0 && <p className="text-navy-500">No e-mail set.</p>}
          </div>
        )}
      </div>
      <p className="mt-1 px-2 text-[11px] text-navy-500">
        One line per package–vendor pair. Green = reached, red = vendor not working, amber = sent back, blue = with the Admin, grey = not reached. Click a package or vendor to see its statistics. ▸ beside a vendor shows its users&apos; e-mails; ▸ in Working opens that vendor&apos;s workbook.
      </p>
    </div>
  );
}

function MailLine({ label, list }: { label: string; list: string[] }) {
  if (!list.length) return null;
  return (
    <p className="mb-0.5 leading-snug">
      <span className="font-semibold text-navy-600">{label}: </span>
      <span className="break-all text-navy-800">{list.join(', ')}</span>
    </p>
  );
}
