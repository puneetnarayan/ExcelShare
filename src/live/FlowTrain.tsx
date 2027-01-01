import { Fragment, useState, type DragEvent } from 'react';
import { DropTip, stillInside, tipPlace, type TipPlace } from './DropTip';
import type { FlowFile, FlowPackage } from '../../shared/schemas/reports.js';
import { daysBetween, pointsOf, trainStates, type Focus, type FlowSelection, type Tone, type TrainStep } from './flow-model';

/** Light pastel palette: fill, line/border, text. */
const TONE: Record<Tone, { fill: string; stroke: string; text: string }> = {
  green: { fill: '#d9f2e3', stroke: '#86c9a0', text: '#2f6b45' },
  red: { fill: '#fbdcdc', stroke: '#e29a9a', text: '#8a3a3a' },
  blue: { fill: '#dbe8fb', stroke: '#93b4e6', text: '#34568f' },
  amber: { fill: '#fdf0d0', stroke: '#e6c377', text: '#7a5a14' },
  orange: { fill: '#fde3cf', stroke: '#eeaa7a', text: '#8a4a1a' },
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
  { key: 'vendor', title: 'Allotted vendors', w: 215 },
  { key: 'working', title: 'Working', w: 215 },
  { key: 'submitted', title: 'Submitted', w: 195 },
  { key: 'approval', title: 'Admin approval', w: 205 },
  { key: 'closure', title: 'Final closure', w: 110 },
  { key: 'compare', title: 'Compare', w: 96 },
] as const;
const GAP = 38;
const ROW_H = 54;
const ROW_GAP = 8;
const GROUP_GAP = 26;
const TOP = 30;
const NODE_H = 48;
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
/** Boxes that take a dropped Excel file have a slightly darker border than the others. */
const DROP_STROKE: Record<string, string> = { PUBLISHED: '#8674c4', DRAFT: '#c4983a', VENDOR: '#5c9fbb' };
const TIP_H = 18;
/** The permanent tip at the bottom of a box that takes a dropped Excel file. */
function DropLabel({ x, y, w, text, colour, testId }: { x: number; y: number; w: number; text: string; colour: string; testId: string }) {
  return (
    <g data-testid={testId}>
      <rect x={x} y={y} width={w} height={TIP_H - 2} rx={5} fill="#ffffff" stroke={colour} strokeWidth={1} strokeDasharray="3 2" />
      <path d={`M${x + 10},${y + 3.5} v6 m-2.6,-2.6 l2.6,2.6 l2.6,-2.6 M${x + 6.5},${y + 12} h7`} fill="none" stroke="#334155" strokeWidth={1.3} strokeLinecap="round" />
      <text x={x + 19} y={y + 11.5} fontSize={9.5} fontWeight={700} fill="#334155">{text}</text>
    </g>
  );
}
const PKG_CHARS = 19;
const VENDOR_NAME_CHARS = 19;
const MAIL_CHARS = 36;
/** Height of an allotted-vendor row: the name and every e-mail address, wrapped inside the box. */
/** Whole days from an ISO time until now, as the little "how long" lines on the chart. */
const inState = (iso: string): string => {
  const n = daysBetween(iso, Date.now());
  return n === null ? '' : n === 0 ? 'since today' : `${n} day${n === 1 ? '' : 's'} in state`;
};
const sinceAllotted = (iso: string): string => {
  const n = daysBetween(iso, Date.now());
  return n === null ? '' : n === 0 ? 'allotted today' : `${n} day${n === 1 ? '' : 's'} since allotted`;
};
const allottedOn = (iso: string | null) => (iso ? `Allotted ${new Date(iso).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })}` : '');
const vendorLines = (f: FlowFile) => ({ name: wrapText(f.vendorName, VENDOR_NAME_CHARS), date: allottedOn(f.assignedAt), mails: (f.userEmails[0] ? [f.userEmails[0]] : f.toEmail ? [f.toEmail] : []).flatMap((m) => wrapText(m, MAIL_CHARS)) });

interface Row {
  f: FlowFile | null;
  y: number;
  h: number;
  name: string[];
  date: string;
  mails: string[];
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
      <text x={x + 10} y={cy - (step.sub || step.since ? 10 : -4)} fontSize={12} fontWeight={700} fill={t.text}>
        {step.title}
        {vendor && <tspan fontWeight={500} opacity={0.9}> ({clip(vendor, Math.max(6, room - step.title.length - 3))})</tspan>}
      </text>
      {step.sub && <text x={x + 10} y={cy + 4} fontSize={10} fill={t.text} opacity={0.85}>{clip(step.sub, Math.floor((w - 16) / 5.4))}</text>}
      {step.since && <text x={x + 10} y={cy + (step.sub ? 17 : 4)} fontSize={10} fontWeight={600} fill={t.text} opacity={0.95} data-testid="train-since">{clip(step.since, Math.floor((w - 16) / 5.4))}</text>}
      {children}
    </g>
  );
}

/** Horizontal "train" diagram: package -> allotted vendors -> working -> submitted -> Admin approval -> final closure, one line per vendor. */
export function FlowTrain({ sel, focus = null, onFocus, onDropFile, onDropPackage, tips = false }: { /** The permanent "Drop Excel here" tips (Config). */ tips?: boolean; /** Excel files dropped on a package box: for every vendor of that package. */ onDropPackage?: (pkg: FlowPackage, files: File[]) => void; sel: FlowSelection; focus?: Focus | null; onFocus?: (f: Focus | null) => void; /** An Excel file dropped on a vendor's row: its worksheets can be added to that vendor's workbook. */ onDropFile?: (target: { vendorWorkbookId: string; label: string }, files: File[]) => void }) {
  const [drop, setDrop] = useState<{ id: string; all?: boolean; vendor: string; at: TipPlace } | null>(null);
  const dropOver = drop?.id ?? null;
  const tipH = tips ? TIP_H : 0;
  const pick = (kind: Focus['kind'], id: string) => onFocus?.(focus?.kind === kind && focus.id === id ? null : { kind, id });
  // Every button of the diagram opens in a new browser tab, so the Flow page stays where it is.
  const navigate = (path: string) => void window.open(path, '_blank', 'noopener');
  const rows: Row[] = [];
  const groups: { pkg: FlowPackage; rows: Row[]; top: number; h: number; lines: string[]; pcy: number }[] = [];
  let y = TOP;
  for (const pkg of sel.packages) {
    const files = sel.files.filter((f) => f.packageId === pkg.id);
    const lines = wrapText(pkg.code, PKG_CHARS);
    const boxH = 14 + lines.length * 15 + 43 + tipH;
    const items = files.map((f) => {
      const v = vendorLines(f);
      return { f, ...v, h: Math.max(ROW_H, 14 + v.name.length * 15 + (v.date ? 26 : 0) + (v.mails.length ? 4 + v.mails.length * 12 : 0)) + tipH };
    });
    const rowsH = files.length ? items.reduce((t, i) => t + i.h, 0) + (items.length - 1) * ROW_GAP : ROW_H;
    const h = Math.max(boxH, rowsH);
    const top = y;
    let ry = top + (h - rowsH) / 2;
    const g: Row[] = files.length
      ? items.map((i) => {
          const r: Row = { f: i.f, y: ry, h: i.h, name: i.name, date: i.date, mails: i.mails, pkg };
          ry += i.h + ROW_GAP;
          return r;
        })
      : [{ f: null, y: ry, h: ROW_H, name: [], date: '', mails: [], pkg }];
    rows.push(...g);
    groups.push({ pkg, rows: g, top, h, lines, pcy: top + h / 2 });
    y += h + GROUP_GAP;
  }
  const height = y - GROUP_GAP + 12;
  const cyOf = (r: Row) => r.y + r.h / 2;
  if (!sel.packages.length) return <p className="p-4 text-sm text-navy-500">Nothing to show for this selection.</p>;
  return (
    <div className="p-2">
      {/* the diagram scales down to the width of the page, so all of it is in view without scrolling */}
      {drop && <DropTip at={drop.at} vendor={drop.vendor} all={!!drop.all} />}
      <div className="relative" style={{ maxWidth: WIDTH }} data-testid="flow-train">
        <svg viewBox={`0 0 ${WIDTH} ${height}`} width="100%" fontFamily="inherit" role="img" aria-label="Package to vendors to closure">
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
                <g data-testid={`train-package-${pkg.code}`} role="button" tabIndex={0} aria-label={`Show statistics for package ${pkg.code}`} aria-pressed={focus?.kind === 'package' && focus.id === pkg.id} style={{ cursor: 'pointer' }} onClick={() => pick('package', pkg.id)} onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && pick('package', pkg.id)}
                  {...(onDropPackage && pkg.status !== 'ARCHIVED'
                    ? {
                        'data-droppable': 'true',
                        onDragOver: (e: DragEvent<SVGGElement>) => {
                          if (![...(e.dataTransfer?.types ?? [])].includes('Files')) return;
                          e.preventDefault();
                          if (dropOver !== pkg.id) setDrop({ id: pkg.id, all: true, vendor: pkg.code, at: tipPlace(e.currentTarget) });
                        },
                        onDragLeave: (e: DragEvent<SVGGElement>) => {
                          if (!stillInside(e)) setDrop((o) => (o?.id === pkg.id ? null : o));
                        },
                        onDrop: (e: DragEvent<SVGGElement>) => {
                          if (![...(e.dataTransfer?.types ?? [])].includes('Files')) return;
                          e.preventDefault();
                          setDrop(null);
                          onDropPackage(pkg, [...(e.dataTransfer?.files ?? [])]);
                        },
                      }
                    : {})}
                >
                  <rect x={xOf(0)} y={pcy - (14 + lines.length * 15 + 43 + tipH) / 2} width={COLS[0].w} height={14 + lines.length * 15 + 43 + tipH} rx={10} fill={pt.fill} stroke={dropOver === pkg.id ? '#1d4ed8' : onDropPackage ? (DROP_STROKE[pkg.status] ?? pt.stroke) : pt.stroke} strokeWidth={dropOver === pkg.id ? 4 : focus?.kind === 'package' && focus.id === pkg.id ? 3.5 : 2.2} />
                  {lines.map((l, i) => (
                    <text key={i} x={xOf(0) + 10} y={pcy - (14 + lines.length * 15 + 43 + tipH) / 2 + 20 + i * 15} fontSize={12} fontWeight={800} fill={pt.text}>{l}</text>
                  ))}
                  <text x={xOf(0) + 10} y={pcy - (14 + lines.length * 15 + 43 + tipH) / 2 + 20 + lines.length * 15 + 2} fontSize={10} fill={pt.text}>{pkg.status}{pkg.version ? ` · v${pkg.version}` : ''}</text>
                  <text x={xOf(0) + 10} y={pcy - (14 + lines.length * 15 + 43 + tipH) / 2 + 20 + lines.length * 15 + 14} fontSize={9.5} fill={pt.text} opacity={0.85}>Category: {clip(pkg.categoryCode, 18)}</text>
                  {pkg.stateSince && <text x={xOf(0) + 10} y={pcy - (14 + lines.length * 15 + 43 + tipH) / 2 + 20 + lines.length * 15 + 27} fontSize={9.5} fontWeight={600} fill={pt.text} data-testid={`train-package-since-${pkg.code}`}>{inState(pkg.stateSince)}</text>}
                  {tips && onDropPackage && pkg.status !== 'ARCHIVED' && <DropLabel x={xOf(0) + 7} y={pcy + (14 + lines.length * 15 + 43 + tipH) / 2 - TIP_H - 3} w={COLS[0].w - 14} text="Drop Excel: ALL vendors" colour={DROP_STROKE[pkg.status] ?? pt.text} testId={`drop-label-${pkg.code}`} />}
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
                    <g
                      key={f.assignmentId}
                      data-testid={`train-row-${f.vendorCode}`}
                      {...(onDropFile && f.vendorWorkbookId
                        ? {
                            'data-droppable': 'true',
                            onDragOver: (e: DragEvent<SVGGElement>) => {
                              if (![...(e.dataTransfer?.types ?? [])].includes('Files')) return;
                              e.preventDefault();
                              if (dropOver !== f.assignmentId) setDrop({ id: f.assignmentId, vendor: f.vendorName, at: tipPlace(e.currentTarget.querySelector('[data-testid^="train-pick-vendor"]') ?? e.currentTarget) });
                            },
                            onDragLeave: (e: DragEvent<SVGGElement>) => {
                              if (!stillInside(e)) setDrop((o) => (o?.id === f.assignmentId ? null : o));
                            },
                            onDrop: (e: DragEvent<SVGGElement>) => {
                              if (![...(e.dataTransfer?.types ?? [])].includes('Files')) return;
                              e.preventDefault();
                              setDrop(null);
                              onDropFile({ vendorWorkbookId: f.vendorWorkbookId!, label: `${f.vendorCode} · ${pkg.code}` }, [...(e.dataTransfer?.files ?? [])]);
                            },
                          }
                        : {})}
                    >
                      {/* tree line: package -> this vendor */}
                      <path d={`M${xOf(0) + COLS[0].w},${pcy} C${xOf(0) + COLS[0].w + GAP / 2},${pcy} ${xOf(1) - GAP / 2},${cy} ${xOf(1)},${cy}`} fill="none" stroke={pt.stroke} strokeWidth={2} />
                      {/* vendor node */}
                      <g role="button" tabIndex={0} aria-label={`Show statistics for vendor ${f.vendorName}`} aria-pressed={focus?.kind === 'vendor' && focus.id === f.vendorId} data-testid={`train-pick-vendor-${f.vendorCode}-${pkg.code}`} style={{ cursor: 'pointer' }} onClick={() => pick('vendor', f.vendorId)} onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && pick('vendor', f.vendorId)}>
                        <rect x={xOf(1)} y={r.y} width={COLS[1].w} height={r.h} rx={9} fill={VENDOR.fill} stroke={dropOver === f.assignmentId ? '#1d4ed8' : onDropFile && f.vendorWorkbookId ? DROP_STROKE.VENDOR : VENDOR.stroke} strokeWidth={dropOver === f.assignmentId ? 4 : focus?.kind === 'vendor' && focus.id === f.vendorId ? 3.5 : 2.2} />
                        {r.name.map((l, i) => (
                          <text key={i} x={xOf(1) + 10} y={r.y + 18 + i * 15} fontSize={13} fontWeight={800} fill={VENDOR.text}>{l}</text>
                        ))}
                        {r.date && <text x={xOf(1) + 10} y={r.y + 18 + r.name.length * 15 - 1} fontSize={10} fontWeight={700} fill={VENDOR.text}>{r.date}</text>}
                        {r.date && f.assignedAt && <text x={xOf(1) + 10} y={r.y + 18 + r.name.length * 15 + 12} fontSize={10} fontWeight={600} fill={VENDOR.text} data-testid={`train-allotted-since-${f.vendorCode}-${pkg.code}`}>{sinceAllotted(f.assignedAt)}</text>}
                        {r.mails.map((l, i) => (
                          <text key={i} x={xOf(1) + 10} y={r.y + 18 + r.name.length * 15 + (r.date ? 26 : 0) + 1 + i * 12} fontSize={10} fill={VENDOR.text} opacity={0.9}>{l}</text>
                        ))}
                        {tips && onDropFile && f.vendorWorkbookId && <DropLabel x={xOf(1) + 7} y={r.y + r.h - TIP_H - 2} w={COLS[1].w - 14} text="Drop Excel: this vendor only" colour={DROP_STROKE.VENDOR!} testId={`drop-label-${f.vendorCode}-${pkg.code}`} />}
                      </g>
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
                              {i === 4 && f.vendorWorkbookId && step.tone !== 'grey' && (
                                <ArrowButton cx={xOf(4) + COLS[4].w - 15} cy={cy} label={`Open ${f.vendorName}'s submitted workbook`} testId={`train-review-${f.vendorCode}-${pkg.code}`} colour={TONE[step.tone].stroke} onClick={() => navigate(`/admin/vendor-workbooks/${f.vendorWorkbookId}`)} />
                              )}
                            </StepNode>
                            {next && <path d={`M${xOf(i) + COLS[i]!.w},${cy} L${xOf(next[0])},${cy}`} stroke={TONE[next[1].tone].stroke} strokeWidth={2} fill="none" strokeDasharray={next[1].tone === 'grey' ? '4 3' : undefined} />}
                          </Fragment>
                        );
                      })}
                    </g>
                  );
                })}
                {/* one Compare button per package, in the middle of its rows, after final closure */}
                {g.some((r) => r.f) && (() => {
                  const cys = g.filter((r) => r.f).map(cyOf);
                  const bx = xOf(5) + COLS[5].w + 12;
                  return (
                    <g data-testid={`train-compare-${pkg.code}`} role="button" tabIndex={0} aria-label={`Compare vendors of ${pkg.code}`} style={{ cursor: 'pointer' }} onClick={() => navigate(`/admin/compare/view?workbook=${pkg.id}`)} onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && navigate(`/admin/compare/view?workbook=${pkg.id}`)}>
                      <title>{`Compare the vendors of ${pkg.code}`}</title>
                      <path d={`M${xOf(5) + COLS[5].w},${Math.min(...cys)} L${bx - 4},${Math.min(...cys)} L${bx - 4},${Math.max(...cys)} L${xOf(5) + COLS[5].w},${Math.max(...cys)} M${bx - 4},${pcy} L${bx + 8},${pcy}`} fill="none" stroke={pt.stroke} strokeWidth={1.6} />
                      <rect x={bx + 8} y={pcy - 15} width={COLS[6].w - 24} height={30} rx={8} fill="#e8e2f7" stroke="#b6a8e0" strokeWidth={1.6} />
                      <text x={bx + 8 + (COLS[6].w - 24) / 2} y={pcy + 4} textAnchor="middle" fontSize={11} fontWeight={800} fill="#4a3f7a">⚖ Compare</text>
                    </g>
                  );
                })()}
              </Fragment>
            );
          })}
        </svg>
      </div>
    </div>
  );
}
