import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { FLOW_TONES, type FlowTone } from './flow-tones';
import { flowLines, type FlowBox, type FlowLine } from './flow-lines';
import type { useTable } from './use-table';

export interface FlowNode {
  key?: string;
  tone: FlowTone;
  body: ReactNode;
  /** The boxes this one leads to. */
  next?: FlowNode[];
  /** Nothing here yet ("Not assigned"): a dashed box and line. */
  none?: boolean;
  testId?: string;
}
export interface FlowColumn {
  /** The table headings whose sort and filter sit above this column of boxes. */
  heads: string[];
  /** Relative width. */
  w: number;
}
export interface FlowLayout<T> {
  cols: FlowColumn[];
  /** The boxes of one row. `cell` gives what the table shows in a column, so both views show the same thing. */
  node: (row: T, cell: (head: string) => ReactNode) => FlowNode;
  /** A closing box that every branch leads to (the last column). */
  end?: (row: T, cell: (head: string) => ReactNode) => FlowNode;
  /** Shown above the boxes of a row, over the full width (e.g. an edit form). */
  above?: (row: T) => ReactNode;
  /** Rows in a run with the same key share one first box (the first column) and one band, e.g. all entries of a day. */
  share?: (row: T) => { key: string; node: (count: number) => FlowNode };
}

const GAP = 34;
const SIDE = 18;

function Box({ node, id, w }: { node: FlowNode; id: string; w: string }) {
  const c = FLOW_TONES[node.tone];
  return (
    <div data-flow={id} data-stroke={c.stroke} data-dashed={node.none ? '1' : undefined} data-testid={node.testId} className="flow-box" style={{ width: w, background: c.fill, borderColor: c.stroke, color: c.text, borderStyle: node.none ? 'dashed' : 'solid' }}>
      {node.body}
    </div>
  );
}

function Branch({ node, id, depth, width, filterRows }: { node: FlowNode; id: string; depth: number; width: (i: number) => string; filterRows?: boolean }) {
  return (
    <div className="flex items-center" {...(filterRows && depth === 1 ? { 'data-filter-row': '' } : {})}>
      <Box node={node} id={id} w={width(depth)} />
      {!!node.next?.length && (
        <div className="flex flex-col gap-2" style={{ marginLeft: GAP }}>
          {node.next.map((n, i) => (
            <Branch key={n.key ?? i} node={n} id={`${id}.${i}`} depth={depth + 1} width={width} filterRows={filterRows} />
          ))}
        </div>
      )}
    </div>
  );
}

/** One row of the diagram: a soft band with its boxes and the lines between them. */
function Band({ node, end, above, width, filterRows, odd }: { node: FlowNode; end: FlowNode | null; above?: ReactNode; width: (i: number) => string; filterRows?: boolean; odd: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const [lines, setLines] = useState<FlowLine[]>([]);
  const drawn = useRef('');
  const draw = useRef(() => {
    const el = box.current;
    if (!el) return;
    const at = el.getBoundingClientRect();
    const all: FlowBox[] = [];
    for (const b of el.querySelectorAll<HTMLElement>('[data-flow]')) {
      const q = b.getBoundingClientRect();
      if (!q.width) continue; // hidden by "Filter this page"
      all.push({ id: b.dataset.flow!, left: q.left - at.left, right: q.right - at.left, cy: q.top - at.top + q.height / 2, stroke: b.dataset.stroke!, dashed: !!b.dataset.dashed });
    }
    const next = flowLines(all.filter((b) => b.id !== 'end'), all.find((b) => b.id === 'end') ?? null);
    const key = JSON.stringify(next);
    if (key === drawn.current) return;
    drawn.current = key;
    setLines(next);
  });
  // After every render (a box may have grown) and whenever the band changes size (window, sidebar, filter).
  useLayoutEffect(() => draw.current());
  useEffect(() => {
    const watch = new ResizeObserver(() => draw.current());
    watch.observe(box.current!);
    return () => watch.disconnect();
  }, []);
  const tone = FLOW_TONES[node.tone];
  return (
    <div ref={box} className="flow-band" style={{ background: odd ? '#fdfbf6' : '#f9faff', borderColor: `${tone.stroke}88`, '--flow-bar': tone.stroke } as CSSProperties}>
      <svg aria-hidden="true" className="pointer-events-none absolute inset-0 size-full overflow-visible" fill="none" strokeWidth="1.8">
        {lines.map((l, i) => (
          <path key={i} d={l.d} stroke={l.stroke} strokeDasharray={l.dashed ? '4 3' : undefined} />
        ))}
      </svg>
      <div className="relative">
        {above}
        <div className="flex items-center justify-between">
          <Branch node={node} id="0" depth={0} width={width} filterRows={filterRows} />
          {end && <Box node={end} id="end" w="var(--flow-end)" />}
        </div>
      </div>
    </div>
  );
}

/**
 * The rows of a table as a diagram: every row is a band of connected boxes, like the Flow page. It is fed by the same `useTable`, so
 * sorting, "Group by", the column filters and "Filter this page" work exactly as in the table.
 */
export function FlowTable<T>({ t, layout, rowKey, cell, empty, testId }: { t: ReturnType<typeof useTable<T>>; layout: FlowLayout<T>; rowKey: (row: T) => string; cell: (head: string, row: T) => ReactNode; empty: string; testId?: string }) {
  const { cols } = layout;
  const total = cols.reduce((n, c) => n + c.w, 0);
  // The boxes share the width that is left after the gaps; 100cqw is the width of the diagram.
  const width = (i: number) => `calc((max(100cqw, 56rem) - ${(cols.length - 1) * GAP + SIDE * 2 + 2}px) * ${((cols[i]?.w ?? 0) / total).toFixed(4)})`;
  const rows: ReactNode[] = [];
  let bands = 0;
  const band = (key: string, props: { node: FlowNode; end: FlowNode | null; above?: ReactNode; filterRows?: boolean }) =>
    rows.push(
      <tr key={key}>
        <td className="p-0 pb-2">
          <Band {...props} width={width} odd={bands++ % 2 === 1} />
        </td>
      </tr>,
    );
  for (let i = 0; i < t.items.length; i++) {
    const item = t.items[i]!;
    if (item.kind === 'group') {
      rows.push(t.headerRow(item, 1));
      continue;
    }
    const { row } = item;
    const of = (r: T) => (head: string) => cell(head, r);
    const shared = layout.share?.(row);
    if (shared) {
      const next: FlowNode[] = [];
      const start = i;
      for (; i < t.items.length; i++) {
        const other = t.items[i]!;
        if (other.kind === 'group' || layout.share!(other.row).key !== shared.key) break;
        next.push({ key: rowKey(other.row), ...layout.node(other.row, of(other.row)) });
      }
      i--;
      band(`${shared.key}-${start}`, { node: { ...shared.node(next.length), next }, end: null, filterRows: true });
      continue;
    }
    band(rowKey(row), { node: layout.node(row, of(row)), end: layout.end?.(row, of(row)) ?? null, above: layout.above?.(row) });
  }
  return (
    <div className="flow-table overflow-x-auto p-2" data-testid={testId ?? 'flow-table'}>
      {t.bar}
      <div style={{ containerType: 'inline-size' }}>
        <div style={{ minWidth: '56rem', '--flow-end': width(cols.length - 1) } as CSSProperties}>
          <div className="flex items-end py-1.5 text-[11px] text-navy-600" style={{ gap: GAP, paddingInline: SIDE + 1 }}>
            {cols.map((c, i) => (
              <div key={i} className="flex flex-wrap items-center justify-center gap-x-3 gap-y-0.5 text-center" style={{ width: width(i) }}>
                {c.heads.map((h) => (t.heads.has(h) ? t.th(h, 'whitespace-nowrap', h, { as: 'span' }) : <span key={h} className="font-semibold uppercase">{h}</span>))}
              </div>
            ))}
          </div>
          <table className="w-full border-collapse text-left text-sm">
            <tbody>
              {t.empty(1, empty)}
              {rows}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
