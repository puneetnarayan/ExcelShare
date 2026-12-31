/*
 * The lines between the boxes of a diagram. Pure, so it can be tested; the boxes themselves are in FlowTable.tsx.
 */
export interface FlowBox {
  /** Place in the tree: "0" is the first box, "0.2" its third branch, and so on. */
  id: string;
  /** Position inside the band. */
  left: number;
  right: number;
  cy: number;
  stroke: string;
  dashed: boolean;
}
export interface FlowLine {
  d: string;
  stroke: string;
  dashed: boolean;
}
const r = (n: number) => Math.round(n * 10) / 10;
const parentOf = (id: string) => id.slice(0, Math.max(0, id.lastIndexOf('.')));

/** A line from every box to the box it comes from, and from the last box of every branch to the closing box (`end`). */
export function flowLines(boxes: readonly FlowBox[], end: FlowBox | null): FlowLine[] {
  const byId = new Map(boxes.map((b) => [b.id, b] as const));
  const children = new Map<string, number>();
  for (const b of boxes) children.set(parentOf(b.id), (children.get(parentOf(b.id)) ?? 0) + 1);
  const lines: FlowLine[] = [];
  for (const b of boxes) {
    const p = byId.get(parentOf(b.id));
    if (!p) continue;
    const mid = (p.right + b.left) / 2;
    lines.push({
      d: Math.abs(p.cy - b.cy) < 1 ? `M${r(p.right)},${r(b.cy)} H${r(b.left)}` : `M${r(p.right)},${r(p.cy)} C${r(mid)},${r(p.cy)} ${r(mid)},${r(b.cy)} ${r(b.left)},${r(b.cy)}`,
      stroke: children.get(p.id)! > 1 ? p.stroke : b.stroke,
      dashed: b.dashed,
    });
  }
  if (end) {
    const leaves = boxes.filter((b) => !children.has(b.id));
    const x = end.left - 14;
    for (const b of leaves) lines.push({ d: Math.abs(b.cy - end.cy) < 1 ? `M${r(b.right)},${r(b.cy)} H${r(end.left)}` : `M${r(b.right)},${r(b.cy)} H${r(x)} V${r(end.cy)} H${r(end.left)}`, stroke: end.stroke, dashed: false });
  }
  return lines;
}
