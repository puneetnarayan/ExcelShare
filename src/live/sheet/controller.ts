import type { CellScalar } from '../../../shared/cell-values.js';
import { checkCellValue } from '../../../shared/cell-values.js';
import {
  checkValidationRule,
  type CellSettings,
  type DocColumn,
  type DocRow,
  type SaveSheetDocumentInput,
} from '../../../shared/sheet-document.js';
import {
  accessAt,
  baselineFromDocument,
  columnAt,
  docToUniver,
  layoutNeeds,
  listRuleSegments,
  planSave,
  readSheet,
  rowAt,
  ruleAt,
  type LoadedDocument,
  type Snapshot,
  type USheet,
} from './adapter.js';

/* eslint-disable @typescript-eslint/no-explicit-any */

export type Mode = 'admin' | 'vendor';
export type SavePhase = 'idle' | 'dirty' | 'saving' | 'saved' | 'error' | 'conflict' | 'readonly';
export interface SaveState {
  phase: SavePhase;
  message?: string;
  savedAt?: Date;
}
export interface SelectionRange {
  kind: 'cell' | 'row' | 'column' | 'all';
  r1: number;
  r2: number;
  c1: number;
  c2: number;
}
export interface SelectionInfo {
  sheetId: string;
  ranges: SelectionRange[];
}
export interface VendorEdit {
  rowId: string;
  columnId: string;
  value: CellScalar;
  formula: string | null;
  expectedVersion: number;
}
export interface EngineApi {
  saveSheet?(sheetId: string, input: SaveSheetDocumentInput): Promise<{ revision: number }>;
  createSheet?(name: string): Promise<{ id: string }>;
  renameSheet?(sheetId: string, name: string): Promise<void>;
  archiveSheet?(sheetId: string): Promise<void>;
  reorderSheets?(ids: string[]): Promise<void>;
  saveResponses?(sheetId: string, edits: VendorEdit[]): Promise<{ versions: { rowId: string; columnId: string; version: number }[] }>;
}
export interface ControllerOptions {
  container: HTMLElement;
  mode: Mode;
  api: EngineApi;
  onState(state: SaveState): void;
  onSelection(info: SelectionInfo | null): void;
  onNotice(message: string): void;
  /** Idle time before autosave runs. */
  autosaveMs?: number;
}

interface SheetState {
  dbId: string;
  revision: number;
  baseline: Snapshot;
  name: string;
  /** Vendor mode: version of each answered cell, keyed `${rowId}|${columnId}`. */
  versions: Map<string, number>;
  dirty: boolean;
}

// Univer command groups the vendor guard must stop. Matched on the command id.
const VENDOR_BLOCKED = /insert-(row|col|range)|remove-(row|col)|delete-range|move-(rows|cols|range)|merge|frozen|freeze|set-worksheet-(name|col-width|row-height|hide|active|order)|remove-sheet|insert-sheet|copy-sheet|set-style|numfmt|border|set-(bold|italic|underline|strike|font|text|horizontal|vertical|wrap|background|rotation|overline)|(^|\.)add-|auto-fill|data-validation|sort|filter|set-range-theme|clear-selection-(format|all)|set-defined|set-col-data|set-row-data/i;

const newId = () => crypto.randomUUID();
const colLetters = (i: number) => {
  let s = '';
  for (let x = i + 1; x > 0; x = Math.floor((x - 1) / 26)) s = String.fromCharCode(65 + ((x - 1) % 26)) + s;
  return s;
};
const keyOf = (rowId: string, colId: string) => `${rowId}|${colId}`;

export class SheetController {
  private univer: any;
  private api: any; // FUniver
  private wb: any; // FWorkbook
  private disposers: { dispose(): void }[] = [];
  private states = new Map<string, SheetState>();
  /** Univer sheet id -> database sheet id (only differs for sheets created in this session). */
  private idMap = new Map<string, string>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private flushing = false;
  private rerun = false;
  private halted = false;
  private applyingValidation = false;
  private destroyed = false;
  private lastSheetOrder: string[] = [];
  private lastNames = new Map<string, string>();
  phase: SavePhase = 'idle';

  constructor(private o: ControllerOptions) {}

  // ================================================================ lifecycle
  async init(docs: LoadedDocument[]) {
    const [{ createUniver, LocaleType, mergeLocales }, core, coreEn, dv, dvEn, find, findEn] = await Promise.all([
      import('@univerjs/presets'),
      import('@univerjs/preset-sheets-core'),
      import('@univerjs/preset-sheets-core/locales/en-US'),
      import('@univerjs/preset-sheets-data-validation'),
      import('@univerjs/preset-sheets-data-validation/locales/en-US'),
      import('@univerjs/preset-sheets-find-replace'),
      import('@univerjs/preset-sheets-find-replace/locales/en-US'),
      import('@univerjs/preset-sheets-core/lib/index.css'),
      import('@univerjs/preset-sheets-data-validation/lib/index.css'),
      import('@univerjs/preset-sheets-find-replace/lib/index.css'),
    ]);
    if (this.destroyed) return;
    const { univer, univerAPI } = createUniver({
      locale: LocaleType.EN_US,
      locales: { [LocaleType.EN_US]: mergeLocales((coreEn as any).default, (dvEn as any).default, (findEn as any).default) },
      presets: [
        core.UniverSheetsCorePreset({ container: this.o.container, header: true, toolbar: true, footer: { sheetBar: this.o.mode === 'admin' } as any } as any),
        dv.UniverSheetsDataValidationPreset(),
        find.UniverSheetsFindReplacePreset(),
      ],
    });
    this.univer = univer;
    this.api = univerAPI;
    this.openDocuments(docs);
    this.settleUntil = Date.now() + 1200;
    this.wire();
    if (this.o.mode === 'admin') for (const id of this.states.keys()) this.refreshHeaders(id);
    this.setPhase(this.o.mode === 'vendor' && docs.length && (docs[0] as any).readOnly ? 'readonly' : 'saved');
  }

  destroy() {
    this.destroyed = true;
    if (this.timer) clearTimeout(this.timer);
    for (const t of this.headerTimers.values()) clearTimeout(t);
    for (const d of this.disposers) d.dispose();
    this.disposers = [];
    try {
      this.univer?.dispose();
    } catch {
      /* already disposed */
    }
  }

  private openDocuments(docs: LoadedDocument[]) {
    const styles: Record<string, any> = {};
    const sheets: Record<string, any> = {};
    docs.forEach((doc, i) => {
      const converted = docToUniver(doc, { padded: this.o.mode === 'admin', stylePrefix: `${i}_` });
      Object.assign(styles, converted.styles);
      sheets[doc.sheetId] = converted.sheet;
      this.idMap.set(doc.sheetId, doc.sheetId);
      this.states.set(doc.sheetId, { dbId: doc.sheetId, revision: doc.revision, baseline: baselineFromDocument(doc), name: doc.name, versions: new Map(), dirty: false });
      this.lastNames.set(doc.sheetId, doc.name);
    });
    this.lastSheetOrder = docs.map((d) => d.sheetId);
    this.wb = this.api.createWorkbook({ id: 'bhq-workbook', name: 'Workbook', appVersion: '1', locale: 'enUS', styles, sheetOrder: this.lastSheetOrder, sheets });
    for (const doc of docs) this.refreshValidation(doc.sheetId);
  }

  /** Vendor documents carry the version of each answered cell; the controller needs them for conflict detection. */
  setVendorVersions(sheetId: string, versions: Map<string, number>) {
    const s = this.states.get(sheetId);
    if (s) s.versions = versions;
  }

  // ================================================================ reading the live grid
  private snapshotApi() {
    return this.wb.getWorkbook().getSnapshot() as { sheets: Record<string, USheet>; styles: Record<string, any>; sheetOrder: string[] };
  }
  private sheetData(univerId: string): USheet {
    return this.snapshotApi().sheets[univerId] as USheet;
  }
  private fSheet(univerId: string): any {
    return this.wb.getSheetBySheetId(univerId);
  }
  activeSheetId(): string {
    return this.wb.getActiveSheet().getSheetId();
  }

  /**
   * Writes row/column metadata straight into the live sheet. The facade setters silently ignore rows that
   * have no data entry yet, so the managers' create-if-missing accessors are used. This is deliberately not
   * a command: it never lands on the undo stack and never marks the sheet as edited.
   */
  private setRowMeta(univerId: string, r: number, custom: Record<string, unknown>) {
    this.fSheet(univerId).getSheet().getRowManager().getRowOrCreate(r).custom = custom;
  }
  private setColMeta(univerId: string, c: number, custom: Record<string, unknown>) {
    this.fSheet(univerId).getSheet().getColumnManager().getColumnOrCreate(c).custom = custom;
  }

  /** Gives every row/column in the used area its permanent id. */
  private stampIds(univerId: string) {
    const need = layoutNeeds(this.sheetData(univerId));
    for (const r of need.rowsNeedingId) this.setRowMeta(univerId, r, { ...(this.sheetData(univerId).rowData?.[r]?.custom ?? {}), id: newId() });
    for (const c of need.colsNeedingId) this.setColMeta(univerId, c, { ...(this.sheetData(univerId).columnData?.[c]?.custom ?? {}), id: newId() });
    return need.rowsNeedingId.length + need.colsNeedingId.length > 0;
  }

  // ================================================================ events
  private wire() {
    const E = this.api.Event;
    const on = (name: string, fn: (e: any) => void) => {
      const d = this.api.addEvent(name, fn);
      if (d) this.disposers.push(d);
    };
    on(E.CommandExecuted, (e: any) => this.onCommandExecuted(e));
    if (this.o.mode === 'vendor') on(E.BeforeCommandExecute, (e: any) => this.guardVendorCommand(e));
    on(E.SelectionChanged, () => this.reportSelection());
    on(E.ActiveSheetChanged, () => {
      if (this.o.mode === 'admin') this.refreshHeaders(this.activeSheetId());
      this.reportSelection();
    });
    if (this.o.mode === 'admin') {
      on(E.ColumnHeaderPointerDown, (e: any) => this.onHeaderPress(e));
      this.o.container.addEventListener('pointerdown', this.onPointerDownCapture, true);
      this.disposers.push({ dispose: () => this.o.container.removeEventListener('pointerdown', this.onPointerDownCapture, true) });
      on(E.SheetCreated, () => this.markDirty(undefined, true));
      on(E.SheetDeleted, () => this.markDirty(undefined, true));
      on(E.SheetNameChanged, () => this.markDirty(undefined, true));
      on(E.SheetMoved, () => this.markDirty(undefined, true));
    }
  }

  private onCommandExecuted(e: any) {
    // The facade's SelectionChanged event is not delivered reliably for every selection change
    // (e.g. the first click after load), so the underlying operation is observed as well.
    if (e?.id === 'sheet.operation.set-selections') {
      this.reportSelection();
      return;
    }
    // 2 = MUTATION: anything that changes the document. Selection, scrolling and zoom are operations.
    if (e?.type !== 2) return;
    if (this.o.mode === 'admin' && /insert-col|remove-col|delete-range-move-left|insert-range-move-right|move-cols|set-worksheet-col/.test(String(e.id))) this.scheduleHeaders(e.params?.subUnitId ?? this.activeSheetId());
    if (Date.now() < this.settleUntil) return; // load-time mutations are not user edits
    if (this.applyingValidation) return;
    if (this.o.mode === 'vendor' && !this.canEditAnything()) return;
    const sheetId = e.params?.subUnitId ?? this.activeSheetId();
    if (typeof e.id === 'string' && /formula|calculation|selection|scroll/i.test(e.id) && !/set-range-values/.test(e.id)) return;
    this.markDirty(sheetId, false);
  }

  private canEditAnything() {
    return this.phase !== 'readonly';
  }

  markDirty(sheetId?: string, sheetList = false) {
    if (this.halted || this.phase === 'readonly') return;
    if (sheetId) {
      const s = this.states.get(this.idMap.get(sheetId) ?? sheetId);
      if (s) s.dirty = true;
      else if (this.o.mode === 'admin') sheetList = true; // a sheet we have not met yet
    } else if (!sheetList) {
      for (const s of this.states.values()) s.dirty = true;
    }
    if (sheetList) this.sheetListDirty = true;
    this.setPhase('dirty');
    this.schedule();
  }
  private sheetListDirty = false;
  /** Mutations during the first moments after the documents are opened come from loading, not from the user. */
  private settleUntil = 0;

  private schedule() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.flush(), this.o.autosaveMs ?? 1500);
  }

  private reportSelection() {
    try {
      const fSheet = this.wb.getActiveSheet();
      const list = fSheet.getSelection()?.getActiveRangeList?.() ?? [];
      const ranges: SelectionRange[] = list.map((fr: any) => {
        const r = fr.getRange();
        const data = this.sheetData(fSheet.getSheetId());
        const rowCount = data.rowCount;
        const columnCount = data.columnCount;
        const wholeRows = r.startColumn <= 0 && r.endColumn >= columnCount - 1;
        const wholeCols = r.startRow <= 0 && r.endRow >= rowCount - 1;
        const kind: SelectionRange['kind'] = wholeRows && wholeCols ? 'all' : wholeRows ? 'row' : wholeCols ? 'column' : 'cell';
        return { kind, r1: r.startRow, r2: r.endRow, c1: r.startColumn, c2: r.endColumn };
      });
      this.o.onSelection(ranges.length ? { sheetId: fSheet.getSheetId(), ranges } : null);
    } catch (err) {
      if (import.meta.env.DEV) console.error('selection report failed', err);
      this.o.onSelection(null);
    }
  }

  // ================================================================ saving
  private setPhase(phase: SavePhase, message?: string) {
    this.phase = phase;
    this.o.onState({ phase, ...(message ? { message } : {}), ...(phase === 'saved' ? { savedAt: new Date() } : {}) });
  }

  hasUnsavedChanges() {
    return this.phase === 'dirty' || this.phase === 'saving' || this.phase === 'error' || this.phase === 'conflict';
  }

  /** Saves everything that changed. Safe to call repeatedly; overlapping calls are merged. */
  async flush(): Promise<void> {
    if (this.timer) clearTimeout(this.timer);
    if (this.halted || this.destroyed || this.phase === 'readonly') return;
    if (this.flushing) {
      this.rerun = true;
      return;
    }
    this.flushing = true;
    try {
      do {
        this.rerun = false;
        this.setPhase('saving');
        if (this.o.mode === 'admin') {
          await this.syncSheetList();
          for (const [univerId, s] of this.states) if (s.dirty) await this.saveAdminSheet(univerId, s);
        } else {
          for (const [univerId, s] of this.states) if (s.dirty) await this.saveVendorSheet(univerId, s);
        }
      } while (this.rerun);
      this.setPhase('saved');
    } catch (err: any) {
      if (err?.status === 409 && this.o.mode === 'admin') {
        this.halted = true;
        this.setPhase('conflict', 'This worksheet was changed somewhere else. Reload to continue; your unsaved edits on this screen cannot be merged.');
      } else if (this.o.mode === 'vendor' && [403, 404, 409, 422].includes(err?.status)) {
        this.halted = true;
        this.setPhase('conflict', `${err.message ?? 'A change was rejected.'} Reload to see the current state.`);
      } else {
        this.setPhase('error', err?.message ?? 'Saving failed. Your changes are still on this screen; they will be retried.');
      }
    } finally {
      this.flushing = false;
    }
  }

  private async saveAdminSheet(univerId: string, s: SheetState) {
    this.stampIds(univerId);
    const snap = this.snapshotApi();
    s.dirty = false;
    const plan = planSave(snap.sheets[univerId] as USheet, snap.styles, s.baseline, s.revision);
    if (!plan.hasChanges) return;
    try {
      const res = await this.o.api.saveSheet!(s.dbId, plan.input);
      s.revision = res.revision;
      s.baseline = plan.snapshot;
    } catch (err) {
      s.dirty = true;
      throw err;
    }
    // Edits made while the request was in flight leave the sheet dirty; the loop runs again.
    if (this.sheetDirtyAfter(univerId, plan.snapshot)) this.rerun = true;
  }

  private sheetDirtyAfter(univerId: string, saved: Snapshot): boolean {
    try {
      const snap = this.snapshotApi();
      return planSave(snap.sheets[univerId] as USheet, snap.styles, saved, 0).hasChanges;
    } catch {
      return true;
    }
  }

  private async saveVendorSheet(univerId: string, s: SheetState) {
    const snap = this.snapshotApi();
    const sheet = snap.sheets[univerId] as USheet;
    s.dirty = false;
    const { snapshot, cells } = readSheet(sheet, snap.styles);
    const edits: VendorEdit[] = [];
    const seen = new Set<string>();
    for (const c of cells) {
      seen.add(c.key);
      if (s.baseline.cellKeys.get(c.key) === snapshot.cellKeys.get(c.key)) continue;
      const a = accessAt(sheet, c.r, c.c);
      if (!a.editable) continue; // only answers go to the server; master content is never sent back
      edits.push({ rowId: snapshot.rows[c.r]!.id, columnId: snapshot.columns[c.c]!.id, value: c.v, formula: c.f ?? null, expectedVersion: s.versions.get(c.key) ?? 0 });
    }
    for (const key of s.baseline.cellKeys.keys()) {
      if (seen.has(key)) continue;
      const [rowId, columnId] = key.split('|') as [string, string];
      const r = snapshot.rows.findIndex((x) => x.id === rowId);
      const c = snapshot.columns.findIndex((x) => x.id === columnId);
      if (r >= 0 && c >= 0 && accessAt(sheet, r, c).editable) edits.push({ rowId, columnId, value: null, formula: null, expectedVersion: s.versions.get(key) ?? 0 });
    }
    if (!edits.length) {
      s.baseline = snapshot;
      return;
    }
    try {
      for (let i = 0; i < edits.length; i += 1000) {
        const res = await this.o.api.saveResponses!(s.dbId, edits.slice(i, i + 1000));
        for (const v of res.versions) s.versions.set(keyOf(v.rowId, v.columnId), v.version);
      }
      s.baseline = snapshot;
    } catch (err) {
      s.dirty = true;
      throw err;
    }
  }

  /** Admin: creates, renames, archives and reorders worksheets so the database matches the tabs. */
  private async syncSheetList() {
    if (!this.sheetListDirty) return;
    const api = this.o.api;
    const sheets = this.wb.getSheets() as any[];
    const present = new Set<string>();
    for (const fs of sheets) {
      const univerId = fs.getSheetId() as string;
      present.add(univerId);
      const name = fs.getSheetName() as string;
      if (!this.idMap.has(univerId)) {
        const created = await api.createSheet!(name);
        this.idMap.set(univerId, created.id);
        this.states.set(univerId, { dbId: created.id, revision: 0, baseline: baselineFromDocument(emptyDoc(created.id, name)), name, versions: new Map(), dirty: true });
        this.lastNames.set(univerId, name);
      } else if (this.lastNames.get(univerId) !== name) {
        await api.renameSheet!(this.idMap.get(univerId)!, name);
        this.lastNames.set(univerId, name);
      }
    }
    for (const [univerId, dbId] of [...this.idMap]) {
      if (present.has(univerId)) continue;
      await api.archiveSheet!(dbId);
      this.idMap.delete(univerId);
      this.states.delete(univerId);
      this.lastNames.delete(univerId);
    }
    const order = sheets.map((fs) => this.idMap.get(fs.getSheetId()) as string);
    if (order.join() !== this.lastSheetOrder.map((id) => this.idMap.get(id) ?? id).join()) await api.reorderSheets!(order);
    this.lastSheetOrder = sheets.map((fs) => fs.getSheetId());
    this.sheetListDirty = false;
  }

  // ================================================================ vendor guard
  private guardVendorCommand(e: any) {
    const id: string = e?.id ?? '';
    if (!id.startsWith('sheet.command') && !id.startsWith('sheet.mutation')) return;
    const cancel = (message?: string) => {
      e.cancel = true;
      if (message) this.o.onNotice(message);
    };
    if (this.phase === 'readonly') {
      if (/set-range-values|clear-selection|paste|cut|delete|insert|remove|move|merge/.test(id)) return cancel('This workbook is read-only.');
      return;
    }
    if (VENDOR_BLOCKED.test(id)) return cancel('You can only fill in the cells that are open for you.');
    if (/set-range-values|clear-selection-content|clear-selection-all|paste|cut/.test(id) && id.startsWith('sheet.command')) {
      const sheetId = e.params?.subUnitId ?? this.activeSheetId();
      const sheet = this.sheetData(sheetId);
      const targets = this.targetCells(e.params, sheetId);
      for (const t of targets) {
        if (!accessAt(sheet, t.r, t.c).editable) return cancel('That cell is locked. You can only edit the highlighted open cells.');
        if (t.value !== undefined) {
          const message = this.validate(sheet, t.r, t.c, t.value);
          if (message) return cancel(message);
        }
      }
    }
  }

  /** Cells a value-changing command is about to touch (best effort for the commands Univer ships). */
  private targetCells(params: any, sheetId: string): { r: number; c: number; value?: CellScalar }[] {
    const out: { r: number; c: number; value?: CellScalar }[] = [];
    const value = params?.value;
    if (value && typeof value === 'object' && !('v' in value) && !('f' in value) && !('p' in value) && !('s' in value) && !Array.isArray(value)) {
      // ObjectMatrix form: { [row]: { [col]: ICellData } }
      for (const [rk, row] of Object.entries(value as Record<string, any>)) {
        for (const [ck, cell] of Object.entries(row ?? {})) {
          const v = (cell as any)?.v;
          out.push({ r: Number(rk), c: Number(ck), ...(v !== undefined ? { value: typeof v === 'number' || typeof v === 'boolean' ? v : String(v) } : {}) });
        }
      }
      if (out.length) return out;
    }
    const range = params?.range ?? this.wb.getActiveSheet().getSelection()?.getActiveRange?.()?.getRange?.();
    const ranges = params?.ranges ?? (range ? [range] : []);
    const data = this.sheetData(sheetId);
    void data;
    for (const rg of ranges) {
      const r0 = rg.startRow ?? 0;
      const c0 = rg.startColumn ?? 0;
      const single = value && typeof value === 'object' && ('v' in value || 'f' in value || 'p' in value) ? value : null;
      for (let r = r0; r <= (rg.endRow ?? r0); r++) {
        for (let c = c0; c <= (rg.endColumn ?? c0); c++) {
          const v = single?.v;
          out.push({ r, c, ...(v !== undefined ? { value: typeof v === 'number' || typeof v === 'boolean' ? v : String(v) } : {}) });
          if (out.length > 20_000) return out;
        }
      }
    }
    return out;
  }

  /** Same rules the server applies: column type first, then the cell/column validation rule. */
  private validate(sheet: USheet, r: number, c: number, value: CellScalar): string | null {
    const col = columnAt(sheet, c);
    if (value === null || value === '') return null;
    if ((col.dataType === 'TEXT' || col.dataType === 'LONG_TEXT') && typeof value !== 'string') {
      const t = checkCellValue({ dataType: col.dataType }, String(value));
      if (!t.ok) return t.message;
    } else if (col.dataType !== 'DATE') {
      const t = checkCellValue({ dataType: col.dataType, choices: col.choices }, value);
      if (!t.ok) return t.message;
    }
    const rule = ruleAt(sheet, r, c);
    if (rule && !(col.dataType === 'DATE' && rule.type === 'date')) return checkValidationRule(rule, value);
    return null;
  }

  // ================================================================ validation dropdowns
  /** Redraws dropdown lists from the column/cell settings. The settings, not the drawn rules, are what is saved. */
  refreshValidation(univerId: string) {
    const fs = this.fSheet(univerId);
    if (!fs?.getDataValidations) return;
    this.applyingValidation = true;
    try {
      for (const rule of fs.getDataValidations()) rule.delete();
      const data = this.sheetData(univerId);
      const need = layoutNeeds(data);
      const lastRow = Math.max(need.lastRow, 0);
      const lastCol = Math.max(need.lastCol, 0);
      for (const seg of listRuleSegments(data, lastRow, lastCol).slice(0, 2000)) {
        const range = fs.getRange(seg.startRow, seg.startColumn, seg.endRow - seg.startRow + 1, seg.endColumn - seg.startColumn + 1);
        const rule = this.api
          .newDataValidation()
          .requireValueInList(seg.options, false, true)
          .setOptions({ allowBlank: true, showErrorMessage: true, error: 'Pick one of the listed options' })
          .build();
        range.setDataValidation(rule);
      }
    } finally {
      this.applyingValidation = false;
    }
  }

  // ================================================================ configuration (admin)
  columnMeta(univerId: string, c: number): DocColumn {
    return columnAt(this.sheetData(univerId), c);
  }
  rowMeta(univerId: string, r: number): DocRow {
    return rowAt(this.sheetData(univerId), r);
  }
  cellSettings(univerId: string, r: number, c: number): CellSettings {
    return (this.sheetData(univerId).cellData?.[r]?.[c]?.custom?.p ?? {}) as CellSettings;
  }
  cellValue(univerId: string, r: number, c: number): unknown {
    return this.sheetData(univerId).cellData?.[r]?.[c]?.v ?? null;
  }
  sheetSize(univerId: string) {
    const d = this.sheetData(univerId);
    return { rows: d.rowCount, columns: d.columnCount };
  }

  // ---------------------------------------------------------------- column lock toggle
  private pressOnResize = false;
  private lastPress: { x: number; y: number } | null = null;
  private headerPress: { sheet: string; col: number; at: number; x: number; y: number } | null = null;

  /** Univer tells us a column header was pressed (and which column). Remembered for a possible second press. */
  private onHeaderPress(e: any) {
    if (this.phase === 'readonly' || typeof e?.column !== 'number' || this.pressOnResize || !this.lastPress) {
      this.headerPress = null;
      return;
    }
    this.headerPress = { sheet: this.activeSheetId(), col: e.column, at: Date.now(), ...this.lastPress };
  }

  /**
   * Runs before Univer sees any press (capture phase). A second press on the same header spot within 400 ms is a
   * double-click: it is swallowed here (Univer would otherwise start dragging the already-selected column and never
   * finish, so the next click would MOVE the column) and toggles the column's vendor editing instead.
   * Presses on a column border (cursor is a resize cursor) are left alone: they resize or auto-fit.
   */
  private onPointerDownCapture = (ev: Event) => {
    const t = ev.target as Element | null;
    const pe = ev as PointerEvent;
    const cursor = t ? `${getComputedStyle(t).cursor} ${t.parentElement ? getComputedStyle(t.parentElement).cursor : ''}` : '';
    this.pressOnResize = /resize/.test(cursor);
    this.lastPress = { x: pe.clientX, y: pe.clientY };
    const first = this.headerPress;
    if (!first || this.pressOnResize || this.phase === 'readonly') return;
    this.headerPress = null;
    if (Date.now() - first.at > 400 || first.sheet !== this.activeSheetId() || Math.abs(pe.clientX - first.x) > 4 || Math.abs(pe.clientY - first.y) > 4) return;
    ev.stopImmediatePropagation();
    ev.preventDefault();
    this.toggleColumnLock(first.sheet, first.col);
  };

  /**
   * Flips the column's vendor-editable setting (column owner MASTER <-> VENDOR). Only the column is changed:
   * a cell or row with its own explicit setting keeps it, exactly as the precedence rules say.
   */
  toggleColumnLock(univerId: string, col: number) {
    const sheet = this.sheetData(univerId);
    const owner = columnAt(sheet, col).owner;
    const next = owner === 'VENDOR' ? 'MASTER' : 'VENDOR';
    this.patchColumns(univerId, [col], { owner: next });
    let overrides = 0;
    for (const row of Object.values(this.sheetData(univerId).cellData ?? {})) if (row?.[col]?.custom?.p?.vendorEditable !== undefined) overrides++;
    this.o.onNotice(
      `Column ${colLetters(col)} is now ${next === 'VENDOR' ? 'editable by vendors (unlocked)' : 'locked for vendors (read-only)'}.` +
        (overrides ? ` ${overrides} cell${overrides === 1 ? '' : 's'} with their own setting keep it.` : ''),
    );
  }

  private headerTimers = new Map<string, ReturnType<typeof setTimeout>>();
  /**
   * Redraws the header badges shortly after the current pointer gesture. Changing the header while the
   * press that caused the change is still in progress makes Univer drop the rest of the gesture.
   */
  private scheduleHeaders(univerId: string) {
    const old = this.headerTimers.get(univerId);
    if (old) clearTimeout(old);
    this.headerTimers.set(
      univerId,
      setTimeout(() => {
        this.headerTimers.delete(univerId);
        this.refreshHeaders(univerId);
      }, 350),
    );
  }

  /** Lock/unlock badges on the column headers (drawn by Univer, so they scroll and zoom with the grid). */
  refreshHeaders(univerId: string, attempt = 0) {
    if (this.destroyed) return;
    const fs = this.fSheet(univerId);
    if (!fs?.customizeColumnHeader) return;
    try {
      const sheet = this.sheetData(univerId);
      const columnsCfg: Record<number, unknown> = {};
      for (let c = 0; c < sheet.columnCount; c++) {
        const open = columnAt(sheet, c).owner === 'VENDOR';
        columnsCfg[c] = open ? { text: `${colLetters(c)} 🔓`, backgroundColor: '#d1fae5' } : { text: `${colLetters(c)} 🔒` };
      }
      fs.customizeColumnHeader({ columnsCfg });
    } catch (err) {
      // The renderer is created a moment after the workbook; retry briefly until it exists.
      if (attempt < 15) setTimeout(() => this.refreshHeaders(univerId, attempt + 1), 200);
      else if (import.meta.env.DEV) console.error('header refresh failed', err);
    }
  }

  patchColumns(univerId: string, cols: number[], patch: Partial<DocColumn>) {
    for (const c of cols) {
      const current = (this.sheetData(univerId).columnData?.[c]?.custom ?? {}) as Record<string, unknown>;
      const next = { ...current, ...patch, id: current.id ?? newId() } as Record<string, unknown>;
      if (patch.dataType && patch.dataType !== 'SELECT' && patch.choices === undefined) next.choices = [];
      this.setColMeta(univerId, c, next);
    }
    this.refreshValidation(univerId);
    this.scheduleHeaders(univerId);
    this.markDirty(univerId);
  }

  patchRows(univerId: string, rows: number[], patch: Partial<DocRow>) {
    for (const r of rows) {
      const current = (this.sheetData(univerId).rowData?.[r]?.custom ?? {}) as Record<string, unknown>;
      this.setRowMeta(univerId, r, { ...current, ...patch, id: current.id ?? newId() });
    }
    this.markDirty(univerId);
  }

  /** Applies settings to every selected cell in one operation. `undefined` keys are removed. */
  patchCells(univerId: string, ranges: SelectionRange[], patch: Partial<Record<keyof CellSettings, unknown>>) {
    const fs = this.fSheet(univerId);
    let touched = 0;
    for (const rg of ranges) {
      const r2 = Math.min(rg.r2, this.sheetData(univerId).rowCount - 1);
      const c2 = Math.min(rg.c2, this.sheetData(univerId).columnCount - 1);
      const rows = r2 - rg.r1 + 1;
      const cols = c2 - rg.c1 + 1;
      touched += rows * cols;
      if (touched > 50_000) throw new Error('That selection is too large for cell settings. Select a column or row instead, or a smaller area.');
      const matrix: Record<string, unknown>[][] = [];
      for (let r = rg.r1; r <= r2; r++) {
        const line: Record<string, unknown>[] = [];
        for (let c = rg.c1; c <= c2; c++) {
          const current = { ...(this.cellSettings(univerId, r, c) as Record<string, unknown>) };
          for (const [k, v] of Object.entries(patch)) {
            if (v === undefined) delete current[k];
            else current[k] = v;
          }
          line.push({ p: current });
        }
        matrix.push(line);
      }
      fs.getRange(rg.r1, rg.c1, rows, cols).setCustomMetaDatas(matrix);
    }
    // Cells in unsaved rows/columns need their ids before they can be saved; stamping happens at save time.
    this.refreshValidation(univerId);
    this.markDirty(univerId);
  }

  // ================================================================ misc
  async undo() {
    await this.api.undo();
  }
  async redo() {
    await this.api.redo();
  }
  /** Debug/test hook: current serialisable document of a sheet. */
  inspect(univerId: string) {
    this.stampIds(univerId);
    const snap = this.snapshotApi();
    return readSheet(snap.sheets[univerId] as USheet, snap.styles);
  }
}

function emptyDoc(sheetId: string, name: string): LoadedDocument {
  return { sheetId, name, revision: 0, columns: [], rows: [], cells: [], styles: {}, config: { merges: [], freezeRows: 0, freezeColumns: 0 } };
}
