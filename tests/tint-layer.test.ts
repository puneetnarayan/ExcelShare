/* eslint-disable @typescript-eslint/no-explicit-any -- the drawing class is untyped on purpose */
import { describe, expect, it } from 'vitest';
import { createTintLayer, indexTints, tintsIn } from '../src/live/sheet/tint-layer';

const range = (startRow: number, endRow: number, startColumn: number, endColumn: number) => ({ startRow, endRow, startColumn, endColumn });

/** Stands in for Univer's own class: 100 x 20 pixel cells, row 7 hidden. */
class FakeExtension {
  parent: unknown = null;
}
function setup() {
  const calls: string[] = [];
  const layer = createTintLayer(FakeExtension as never) as any;
  layer.parent = { makeForceDirty: () => calls.push('force'), makeDirtyNoDebounce: () => calls.push('dirty') };
  const filled: string[] = [];
  const ctx = { fillStyle: '', save() {}, restore() {}, fillRect(x: number, y: number, w: number, h: number) { filled.push(`${this.fillStyle}@${x},${y},${w},${h}`); } };
  const skeleton = (id: string) => ({
    rowColumnSegment: range(0, 50, 0, 10),
    worksheet: { getSheetId: () => id, getRowVisible: (r: number) => r !== 7, getColVisible: () => true },
    getCellWithCoordByIndex: (r: number, c: number) => ({ startX: c * 100, startY: r * 20, endX: c * 100 + 100, endY: r * 20 + 20 }),
  });
  return { layer, calls, filled, ctx, skeleton };
}

describe('change tints drawn as part of the grid', () => {
  it('finds the tinted cells of the part being drawn, each once', () => {
    const index = indexTints([{ r: 1, c: 1, fill: 'a' }, { r: 1, c: 1, fill: 'b' }, { r: 40, c: 2, fill: 'c' }, { r: 900, c: 2, fill: 'd' }]);
    expect(tintsIn(index, [range(0, 50, 0, 10)])).toEqual([{ r: 1, c: 1, fills: ['a', 'b'] }, { r: 40, c: 2, fills: ['c'] }]);
    // Two overlapping parts: a see-through colour drawn twice would look darker.
    expect(tintsIn(index, [range(0, 5, 0, 10), range(1, 1, 1, 1)])).toEqual([{ r: 1, c: 1, fills: ['a', 'b'] }]);
    expect(tintsIn(index, [range(1, 1, 2, 9)])).toEqual([]);
  });

  it('draws on its own worksheet only, skips hidden rows, and asks for a redraw when the tints change', () => {
    const { layer, calls, filled, ctx, skeleton } = setup();
    layer.show('one', [{ r: 2, c: 3, fill: 'yellow' }, { r: 7, c: 3, fill: 'yellow' }]);
    expect(calls).toEqual(['force', 'dirty']);
    layer.draw(ctx, null, skeleton('two'));
    expect(filled).toEqual([]);
    layer.draw(ctx, null, skeleton('one'));
    expect(filled).toEqual(['yellow@300,40,100,20']);
    layer.draw(ctx, null, skeleton('one'), [range(10, 20, 0, 10)]);
    expect(filled).toHaveLength(1);
    layer.show('one', []);
    layer.draw(ctx, null, skeleton('one'));
    expect(filled).toHaveLength(1);
  });
});
