/*
 * Rewrites the cell references of a formula after rows / columns were left out of, or added to, a worksheet (what Excel does itself
 * when a row is inserted or deleted). Used for ONE vendor's copy of a worksheet, whose positions can differ from the master's.
 */

/** Old position -> new position (null = that row / column is gone). Positions after the end move by the difference in length. */
export interface AxisMap {
  to: (number | null)[];
  /** Number of rows / columns after the change. */
  size: number;
}
export interface SheetMap {
  rows: AxisMap;
  cols: AxisMap;
  /** The worksheet's name after the change, when it differs. */
  name?: string;
}

export function axisMap(oldIds: readonly string[], newIds: readonly string[]): AxisMap {
  const at = new Map(newIds.map((id, i) => [id, i]));
  return { to: oldIds.map((id) => at.get(id) ?? null), size: newIds.length };
}
export const isIdentity = (m: AxisMap): boolean => m.size === m.to.length && m.to.every((x, i) => x === i);

const moved = (m: AxisMap, i: number): number | null => (i < m.to.length ? m.to[i]! : i + m.size - m.to.length);
/** The first kept position at or after / before `i` (within `limit`), for the two ends of a range. */
function edge(m: AxisMap, i: number, limit: number, step: 1 | -1): number | null {
  for (let x = i; step === 1 ? x <= limit : x >= limit; x += step) {
    const n = moved(m, x);
    if (n !== null) return n;
  }
  return null;
}

const colToIndex = (letters: string) => [...letters.toUpperCase()].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
function indexToCol(i: number): string {
  let s = '';
  for (let x = i + 1; x > 0; x = Math.floor((x - 1) / 26)) s = String.fromCharCode(65 + ((x - 1) % 26)) + s;
  return s;
}
const quoteName = (name: string) => (/^[\p{L}_][\p{L}\p{N}_]*$/u.test(name) && !/^[A-Za-z]{1,3}\d+$/.test(name) ? name : `'${name.replace(/'/g, "''")}'`);

const TOKEN =
  /"(?:[^"]|"")*"|(?<![\p{L}\p{N}_.$'!\]])(?:('(?:[^']|'')+'|[\p{L}_][\p{L}\p{N}_.]*)!)?(?:(\$?)([A-Za-z]{1,3})(\$?)(\d+)(?::(\$?)([A-Za-z]{1,3})(\$?)(\d+))?|(\$?)([A-Za-z]{1,3}):(\$?)([A-Za-z]{1,3})|(\$?)(\d+):(\$?)(\d+))(?![\p{L}\p{N}_.(!])/gu;

/** The names of the other worksheets a formula reads (as written in it, unquoted). */
export function sheetsRead(formula: string): string[] {
  const out = new Set<string>();
  for (const m of formula.matchAll(TOKEN)) if (m[1]) out.add(m[1].startsWith("'") ? m[1].slice(1, -1).replace(/''/g, "'") : m[1]);
  return [...out];
}

/**
 * The formula for the new positions, or null when a cell it needs is gone (the caller then keeps the last value instead of showing an
 * error). `resolve(null)` is the formula's own worksheet, `resolve(name)` another one; undefined = nothing changed there.
 */
export function shiftFormula(formula: string, resolve: (sheet: string | null) => SheetMap | undefined): string | null {
  let lost = false;
  const out = formula.replace(TOKEN, (whole: string, ...g: (string | undefined)[]) => {
    if (whole.startsWith('"')) return whole;
    const [sheet, c1d, c1, r1d, r1, c2d, c2, r2d, r2, wc1d, wc1, wc2d, wc2, wr1d, wr1, wr2d, wr2] = g;
    const name = sheet === undefined ? null : sheet.startsWith("'") ? sheet.slice(1, -1).replace(/''/g, "'") : sheet;
    const map = resolve(name);
    if (!map) return whole;
    const prefix = sheet === undefined ? '' : `${map.name !== undefined ? quoteName(map.name) : sheet}!`;
    const span = (m: AxisMap, a: number, b: number): [number, number] | null => {
      const [lo, hi] = a <= b ? [a, b] : [b, a];
      const x = edge(m, lo, hi, 1);
      const y = edge(m, hi, lo, -1);
      return x === null || y === null ? null : [x, y];
    };
    if (c1 !== undefined && r1 !== undefined) {
      const cs = span(map.cols, colToIndex(c1), colToIndex(c2 ?? c1));
      const rs = span(map.rows, Number(r1) - 1, Number(r2 ?? r1) - 1);
      if (!cs || !rs) return (lost = true), whole;
      const first = `${c1d}${indexToCol(cs[0])}${r1d}${rs[0] + 1}`;
      return c2 === undefined ? prefix + first : `${prefix}${first}:${c2d}${indexToCol(cs[1])}${r2d}${rs[1] + 1}`;
    }
    if (wc1 !== undefined) {
      const cs = span(map.cols, colToIndex(wc1), colToIndex(wc2!));
      return cs ? `${prefix}${wc1d}${indexToCol(cs[0])}:${wc2d}${indexToCol(cs[1])}` : ((lost = true), whole);
    }
    const rs = span(map.rows, Number(wr1) - 1, Number(wr2) - 1);
    return rs ? `${prefix}${wr1d}${rs[0] + 1}:${wr2d}${rs[1] + 1}` : ((lost = true), whole);
  });
  return lost ? null : out;
}
