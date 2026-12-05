import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { applyAdminDraft, applyVendorDraft, baselineFromDocument, snapshotsEqual, type LoadedDocument } from '../src/live/sheet/adapter.js';
import { flushAllPending, hasUnsyncedWork, memoryStore, registerPending } from '../src/lib/draft-store.js';
import type { SaveSheetDocumentInput } from '../shared/sheet-document.js';

const col = (over: Record<string, unknown> = {}) => ({ id: randomUUID(), header: 'H', dataType: 'TEXT', owner: 'MASTER', isRequired: false, visibleToVendors: true, width: 120, choices: [], defaultValue: null, currency: null, validation: null, ...over });
const row = (over: Record<string, unknown> = {}) => ({ id: randomUUID(), height: null, vendorEditable: null, isRequired: false, allowVendorDelete: false, isLocked: false, ...over });
const base = () => {
  const columns = [col({ header: 'Item' }), col({ header: 'Price', dataType: 'NUMBER', owner: 'VENDOR' })];
  const rows = [row(), row(), row({ isLocked: true })];
  const doc = {
    sheetId: randomUUID(),
    name: 'S',
    revision: 4,
    columns,
    rows,
    cells: [
      { r: 0, c: 0, v: 'Cable' },
      { r: 1, c: 0, v: 'Lamp' },
      { r: 0, c: 1, v: 10 },
    ],
    styles: {},
    config: { merges: [], freezeRows: 0, freezeColumns: 0 },
  } as unknown as LoadedDocument;
  return doc;
};

describe('restoring an unsynced admin draft', () => {
  it('lays changed cells over the server copy by row/column id, including cleared cells and new styles', () => {
    const doc = base();
    const draft: SaveSheetDocumentInput = {
      baseRevision: 4,
      columns: doc.columns,
      rows: doc.rows,
      cells: [
        { r: 0, c: 0, v: 'Cable (edited)', s: 's1' },
        { r: 1, c: 0, v: null }, // cleared
        { r: 2, c: 0, v: 'New' },
      ],
      styles: { s1: { bl: 1 } },
      config: doc.config,
    };
    const out = applyAdminDraft(doc, draft);
    const at = (r: number, c: number) => out.cells.find((x) => x.r === r && x.c === c);
    expect(at(0, 0)).toMatchObject({ v: 'Cable (edited)' });
    expect(out.styles[at(0, 0)!.s!]).toEqual({ bl: 1 });
    expect(at(1, 0)).toBeUndefined();
    expect(at(2, 0)?.v).toBe('New');
    expect(at(0, 1)?.v).toBe(10); // untouched server cell is kept
    expect(doc.cells).toHaveLength(3); // the input document is not mutated
  });

  it('follows rows by id when the draft inserted a row above', () => {
    const doc = base();
    const inserted = row();
    const draft: SaveSheetDocumentInput = { baseRevision: 4, columns: doc.columns, rows: [inserted, ...doc.rows], cells: [{ r: 0, c: 0, v: 'Top' }], styles: {}, config: doc.config };
    const out = applyAdminDraft(doc, draft);
    expect(out.rows[0]!.id).toBe(inserted.id);
    expect(out.cells.find((c) => c.v === 'Cable')).toMatchObject({ r: 1, c: 0 }); // moved down with its row
    expect(out.cells.find((c) => c.v === 'Top')).toMatchObject({ r: 0, c: 0 });
  });

  it('recognises a draft the server already holds (a sync whose reply was lost)', () => {
    const doc = base();
    const draft: SaveSheetDocumentInput = { baseRevision: 3, columns: doc.columns, rows: doc.rows, cells: [{ r: 0, c: 0, v: 'Cable' }], styles: {}, config: doc.config };
    expect(snapshotsEqual(baselineFromDocument(applyAdminDraft(doc, draft)), baselineFromDocument(doc))).toBe(true);
    const different = { ...draft, cells: [{ r: 0, c: 0, v: 'Other' }] };
    expect(snapshotsEqual(baselineFromDocument(applyAdminDraft(doc, different)), baselineFromDocument(doc))).toBe(false);
  });
});

describe('restoring unsynced vendor answers', () => {
  const edit = (doc: LoadedDocument, r: number, c: number, value: number | string | null, expectedVersion = 0) => ({ rowId: doc.rows[r]!.id, columnId: doc.columns[c]!.id, value, formula: null, expectedVersion });

  it('re-applies answers that still match the server version and are still editable', () => {
    const doc = base();
    const res = applyVendorDraft(doc, [edit(doc, 1, 1, 42)], new Map());
    expect(res.applied).toHaveLength(1);
    expect(res.doc.cells.find((c) => c.r === 1 && c.c === 1)?.v).toBe(42);
  });

  it('never overwrites newer server data: a moved-on version is skipped', () => {
    const doc = base();
    const e = edit(doc, 0, 1, 42, 1);
    const res = applyVendorDraft(doc, [e], new Map([[`${e.rowId}|${e.columnId}`, 2]]));
    expect(res.applied).toHaveLength(0);
    expect(res.skipped).toHaveLength(1);
    expect(res.doc.cells.find((c) => c.r === 0 && c.c === 1)?.v).toBe(10);
  });

  it('skips answers for cells the Admin has locked since (column, row or cell level)', () => {
    const doc = base();
    const lockedColumn = { ...doc, columns: [doc.columns[0]!, { ...doc.columns[1]!, owner: 'MASTER' }] } as LoadedDocument;
    expect(applyVendorDraft(lockedColumn, [edit(doc, 1, 1, 5)], new Map()).skipped).toHaveLength(1);
    expect(applyVendorDraft(doc, [edit(doc, 2, 1, 5)], new Map()).skipped).toHaveLength(1); // locked row
    const cellOverride = { ...doc, cells: [...doc.cells, { r: 1, c: 1, v: null, p: { vendorEditable: false } }] } as LoadedDocument;
    expect(applyVendorDraft(cellOverride, [edit(doc, 1, 1, 5)], new Map()).skipped).toHaveLength(1);
    // an explicit cell override still beats a locked column
    const openCell = { ...lockedColumn, cells: [...doc.cells, { r: 1, c: 1, v: null, p: { vendorEditable: true } }] } as LoadedDocument;
    expect(applyVendorDraft(openCell, [edit(doc, 1, 1, 5)], new Map()).applied).toHaveLength(1);
  });
});

describe('draft store', () => {
  const rec = (key: string, userId: string) => ({ key, userId, mode: 'admin' as const, sheetId: 's', baseRevision: 1, savedAt: Date.now(), payload: { a: 1 } });

  it('stores independent copies and purges everything that is not the signed-in user’s', async () => {
    const st = memoryStore();
    const r = rec('k1', 'u1');
    await st.put(r);
    await st.put(rec('k2', 'u2'));
    r.payload = { a: 2 };
    expect(((await st.get('k1'))!.payload as { a: number }).a).toBe(1);
    await st.purgeExcept('u1');
    expect(await st.get('k1')).not.toBeNull();
    expect(await st.get('k2')).toBeNull();
    await st.clear();
    expect(await st.get('k1')).toBeNull();
  });

  it('lets sign-out flush pending work and see what is still unsynced', async () => {
    let unsynced = true;
    const off = registerPending({ flush: async () => void (unsynced = false), hasUnsynced: () => unsynced });
    expect(hasUnsyncedWork()).toBe(true);
    await flushAllPending(1000);
    expect(hasUnsyncedWork()).toBe(false);
    off();
  });
});
