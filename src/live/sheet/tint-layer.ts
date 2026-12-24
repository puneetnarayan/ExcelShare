/* eslint-disable @typescript-eslint/no-explicit-any -- Univer hands its drawing objects over untyped */
/** One tinted cell; several tints on the same cell are drawn in the order given. */
export interface Tint {
  r: number;
  c: number;
  fill: string;
}
interface CellRange {
  startRow: number;
  endRow: number;
  startColumn: number;
  endColumn: number;
}

/** row -> column -> fills, so drawing only looks at the rows on screen. */
export type TintIndex = Map<number, Map<number, string[]>>;
export function indexTints(tints: Tint[]): TintIndex {
  const out: TintIndex = new Map();
  for (const t of tints) {
    let row = out.get(t.r);
    if (!row) out.set(t.r, (row = new Map()));
    const fills = row.get(t.c);
    if (fills) fills.push(t.fill);
    else row.set(t.c, [t.fill]);
  }
  return out;
}

/** The tinted cells inside the given ranges, each once (drawing a see-through colour twice would make it darker). */
export function tintsIn(index: TintIndex, ranges: CellRange[]): { r: number; c: number; fills: string[] }[] {
  const out: { r: number; c: number; fills: string[] }[] = [];
  const seen = new Set<string>();
  for (const g of ranges) {
    const take = (r: number, row: Map<number, string[]>) => {
      for (const [c, fills] of row) {
        if (c < g.startColumn || c > g.endColumn) continue;
        const key = `${r}|${c}`;
        if (ranges.length > 1) {
          if (seen.has(key)) continue;
          seen.add(key);
        }
        out.push({ r, c, fills });
      }
    };
    if (g.endRow - g.startRow < index.size) {
      for (let r = g.startRow; r <= g.endRow; r++) {
        const row = index.get(r);
        if (row) take(r, row);
      }
    } else for (const [r, row] of index) if (r >= g.startRow && r <= g.endRow) take(r, row);
  }
  return out;
}

/**
 * Draws the tints of changed cells as part of the grid, through Univer's own drawing extension (`registerSheetMainExtension`). Only a
 * colour over the cell: nothing is written to the workbook, so it is never saved, copied or exported. The overlays used before (one
 * "highlight" shape per area) were all laid out again on every selection, width or row-height change: with 100 of them that took seconds.
 */
export function createTintLayer(SheetExtension: new () => any) {
  class TintLayer extends SheetExtension {
    uKey = 'BhqChangeTints';
    Z_INDEX = 70; // over the text (45) and markers (60), like the overlays were
    /** What is drawn only changes through `show`, which has the grid redrawn; Univer may reuse its drawn picture while scrolling. */
    viewportCacheReusable = true;
    private sheetId = '';
    private index: TintIndex = new Map();

    show(sheetId: string, tints: Tint[]) {
      this.sheetId = sheetId;
      this.index = indexTints(tints);
      this.parent?.makeForceDirty?.(true);
      this.parent?.makeDirtyNoDebounce?.(true);
    }

    draw(ctx: any, _scale: unknown, skeleton: any, diffRanges?: CellRange[]) {
      const ws = skeleton?.worksheet;
      if (!this.index.size || !ws || ws.getSheetId() !== this.sheetId || !skeleton.rowColumnSegment) return;
      ctx.save();
      for (const { r, c, fills } of tintsIn(this.index, diffRanges?.length ? diffRanges : [skeleton.rowColumnSegment])) {
        if (!ws.getRowVisible(r) || !ws.getColVisible(c)) continue;
        const { startX, startY, endX, endY } = skeleton.getCellWithCoordByIndex(r, c, false);
        for (const fill of fills) {
          ctx.fillStyle = fill;
          ctx.fillRect(startX, startY, endX - startX, endY - startY);
        }
      }
      ctx.restore();
    }
  }
  return new TintLayer();
}
export type TintLayer = ReturnType<typeof createTintLayer>;
