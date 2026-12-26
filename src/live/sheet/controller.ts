import type { ExportSheet } from '../../lib/export/types.js';
import { OK_BG, OK_TEXT, isOkShorthand, isOkWord } from '../../../shared/ok-words.js';
import { isCenterText, parseCenterTexts } from '../../../shared/schemas/settings.js';
import { markStage, secondsAt } from '@/lib/load-timer';
import { matchesSearch, parseSearch } from '../../../shared/search-query.js';
import { ensureSettings } from '../../lib/app-settings';
import { DEFAULT_VENDOR_CHANGE_COLOUR, OTHER_CHANGE_COLOUR } from '../../../shared/schemas/assignment.js';
import type { CellScalar } from '../../../shared/cell-values.js';
import { checkCellValue } from '../../../shared/cell-values.js';
import {
  checkValidationRule,
  type CellSettings,
  type DocColumn,
  type DocRow,
  type SaveSheetDocumentInput,
} from '../../../shared/sheet-document.js';
import { indexedDbStore, loadMarks, registerPending, saveMarks, type DraftStore } from '../../lib/draft-store.js';
import { isTyping } from '../../lib/typing.js';
import { createTintLayer, type Tint, type TintLayer } from './tint-layer';
import { changeReadsOtherSheets, docReadsOtherSheets, type LaterSheet } from './opening.js';
import { buildIndexSheet, CHANGING_COMMAND, INDEX_SHEET_ID, indexCells, indexTarget, INDEX_COLUMNS, type IndexEntry } from './index-sheet';
import { richText,
  accessAt,
  applyAdminDraft,
  applyVendorDraft,
  baselineFromDocument,
  normaliseDocument,
  snapshotsEqual,
  type VendorDraftEdit,
  columnAt,
  docToUniver,
  layoutNeeds,
  listRuleSegments,
  planSave,
  readSheet,
  rowAt,
  ruleAt,
  DEFAULT_COLUMN_WIDTH,
  SHEET_FONT,
  SHEET_FONT_SIZE,
  contentOf,
  drawingsResource,
  DRAWING_RESOURCE_NAME,
  type LoadedDocument,
  type SizeFix,
  type Snapshot,
  type USheet,
} from './adapter.js';

import type { DocImage } from '../../../shared/sheet-images.js';

/* eslint-disable @typescript-eslint/no-explicit-any */

const COMPACT_ROW_HEIGHT = 18; // compact view: one-line and empty rows
const COMPACT_FACTOR = 0.72;
const COMPACT_MIN_WIDTH = 96;
/** The width the compact view shows for a stored width. */
const compactWidth = (orig: number) => (Math.max(COMPACT_MIN_WIDTH, Math.round(orig * COMPACT_FACTOR)) < orig ? Math.max(COMPACT_MIN_WIDTH, Math.round(orig * COMPACT_FACTOR)) : orig);
const MERGED_CHAR_PX = 5.8; // average character width of Calibri 9 on screen (merged-cell row fitting)
const MERGED_LINE_PX = 15;
const SINGLE_LINE_MAX = 26; // rows up to this height (the default is 24) count as one line
export type Mode = 'admin' | 'vendor';

interface HeaderDate {
  at: string;
  kind: 'changed' | 'submitted';
}
/** Locked rows/columns get a warm header colour; unlocked columns keep the green one (unlocked rows are left plain). */
const LOCKED_HEADER = '#fecdd3';
const OPEN_HEADER = '#d1fae5';
const ROW_HEADER_WIDTH = 56;
/** dirty = being written to this device; local = safe on this device, waiting to sync; saving = syncing; saved = on the server. */
export type SavePhase = 'idle' | 'dirty' | 'local' | 'saving' | 'saved' | 'error' | 'conflict' | 'readonly';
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
export interface MovePicture {
  col: number;
  row: number;
  colOffset: number;
  rowOffset: number;
  displayWidth: number;
  displayHeight: number;
}
export interface EngineApi {
  saveSheet?(sheetId: string, input: SaveSheetDocumentInput, opts?: SyncOptions): Promise<{ revision: number }>;
  /** Fresh copy from the server; used to recognise a save whose reply was lost (so a retry is not reported as a conflict). */
  loadSheet?(sheetId: string): Promise<{ doc: LoadedDocument; versions?: Map<string, number> }>;
  createSheet?(name: string): Promise<{ id: string }>;
  renameSheet?(sheetId: string, name: string): Promise<void>;
  archiveSheet?(sheetId: string): Promise<void>;
  reorderSheets?(ids: string[]): Promise<void>;
  /** Admin only: store a picture's new place / size, or remove it. */
  movePicture?(sheetId: string, placementId: string, place: MovePicture): Promise<void>;
  deletePicture?(sheetId: string, placementId: string): Promise<void>;
  /** Admin viewing a vendor workbook: leave columns / rows out of THIS vendor's workbook only. */
  removeStructure?(sheetId: string, ids: { columnIds: string[]; rowIds: string[] }): Promise<void>;
  /** Admin viewing a vendor workbook: add empty rows / columns after `afterId` (null = at the start) to THIS vendor's workbook only. */
  addStructure?(sheetId: string, add: { kind: 'row' | 'column'; afterId: string | null; count: number }): Promise<void>;
  /** Admin viewing a vendor workbook: worksheets of THIS vendor's workbook only. `add` returns the new worksheet's id. */
  vendorSheets?: { add(): Promise<string>; rename(sheetId: string, name: string): Promise<void>; remove(sheetId: string): Promise<void> };
  saveResponses?(sheetId: string, edits: VendorEdit[], opts?: SyncOptions): Promise<{ versions: { rowId: string; columnId: string; version: number }[] }>;
}
/** A worksheet that is being fetched because its tab was opened, or that could not be fetched. */
export interface SheetLoading {
  name: string;
  error?: string;
}
interface FetchedSheet {
  /** What the server holds. */
  server: LoadedDocument;
  /** The same with this device's unsynced changes laid over it (when there are any). */
  shown: LoadedDocument;
  restored: number;
  versions: Map<string, number>;
}
export interface ControllerOptions {
  container: HTMLElement;
  mode: Mode;
  /** Vendor mode only: the Admin is looking at a vendor's workbook (no vendor restrictions; rows, columns and worksheets change in that workbook only, the frozen ones only in the master). */
  adminView?: boolean;
  api: EngineApi;
  onState(state: SaveState): void;
  onSelection(info: SelectionInfo | null): void;
  onNotice(message: string): void;
  /** A worksheet is being loaded because its tab was opened (null = done). */
  onSheetLoading?(state: SheetLoading | null): void;
  /**
   * The Admin added or removed columns, rows or worksheets in a vendor's workbook: the page must load it again. `open` = the worksheet to
   * show then; `recalculate` = its formulas have to be worked out again (rows / columns were added or removed).
   */
  onStructureChanged?(open?: string, recalculate?: boolean): void;
  /** Signed-in user and the cache namespace (mode + user [+ vendor workbook]); drafts are only ever read back under the same one. */
  userId?: string;
  cachePrefix?: string;
  store?: DraftStore;
  /** localMs: debounce before the change is written to this device. idleMs: quiet time before syncing. maxMs: longest an unsynced change may wait. */
  sync?: { localMs?: number; idleMs?: number; maxMs?: number };
  /** Called once after opening if unsynced local changes from an older version of a sheet were found and NOT applied. */
  onStale?(count: number): void;
  /** Show the worksheet tabs even in vendor (read-only) mode, e.g. in the comparison view. */
  sheetBar?: boolean;
  /**
   * Comparison view only: individual cells stay editable in an otherwise read-only workbook (the Admin's review column).
   * `onCommit` receives each typed value; saving is the caller's job.
   */
  reviewCells?: {
    isEditable(sheetId: string, r: number, c: number): boolean;
    onCommit(sheetId: string, r: number, c: number, value: string | null): void;
  };
}
export interface SyncOptions {
  keepalive?: boolean;
}
export interface SyncMetrics {
  /** Milliseconds from the first change of a burst until it was durable in IndexedDB. */
  localPersistMs: number[];
  /** Milliseconds each successful sync request took. */
  syncMs: number[];
  requests: number;
  failures: number;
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
/** Two colours written differently (#FFF, #ffffff, rgb(255,255,255)) are the same colour. */
const sameColour = (a: unknown, b: unknown): boolean => {
  const norm = (v: unknown) => {
    const t = String(v ?? '').trim().toLowerCase().replace(/\s+/g, '');
    const m = /^rgba?\((\d+),(\d+),(\d+)/.exec(t);
    if (m) return '#' + [m[1], m[2], m[3]].map((n) => Number(n).toString(16).padStart(2, '0')).join('');
    if (t === '' || t === 'white' || t === 'transparent') return '#ffffff'; // no fill is white
    return /^#[0-9a-f]{3}$/.test(t) ? '#' + [...t.slice(1)].map((ch) => ch + ch).join('') : t;
  };
  return norm(a) === norm(b);
};

const VENDOR_BLOCKED = /insert-(row|col|range)|remove-(row|col)|delete-range|move-(rows|cols|range)|merge|frozen|freeze|set-worksheet-(name|hide|order)|remove-sheet|insert-sheet|copy-sheet|set-style|numfmt|border|set-(bold|italic|underline|strike|font|text|horizontal|vertical|wrap|background|rotation|overline)|(^|\.)add-|auto-fill|data-validation|sort|filter|set-range-theme|clear-selection-(format|all)|set-defined|set-col-data|set-row-data/i;

/** Admin viewing a vendor's workbook: only structural changes stay blocked; formatting and every cell of the table are open. */
const ADMIN_VENDOR_BLOCKED = /insert-(row|col|range)|remove-(row|col)|delete-range|move-(rows|cols|range)|set-worksheet-(name|hide|order)|remove-sheet|insert-sheet|copy-sheet|data-validation|sort|set-defined|set-col-data|set-row-data/i;

/** Admin review column: header colour and the fill of a review that is not closed yet (same as the comparison). */
const REVIEW_HEADER = '#fde68a';

const NOT_HERE = "The items on the left are changed in the master workbook. Here you can edit the vendors' cells.";

const newId = () => crypto.randomUUID();
const colLetters = (i: number) => {
  let s = '';
  for (let x = i + 1; x > 0; x = Math.floor((x - 1) / 26)) s = String.fromCharCode(65 + ((x - 1) % 26)) + s;
  return s;
};
function push(arr: number[], v: number) {
  arr.push(Math.round(v * 10) / 10);
  if (arr.length > 500) arr.shift();
}
const keyOf = (rowId: string, colId: string) => `${rowId}|${colId}`;
/** The text colour of every cell that gets a fill from the app. */
const TEXT_ON_FILL = '#000000';
/**
 * Change tints are drawn OVER the cell (over the text too), so a strong colour would wash the
 * text out. Instead a thin layer of a more saturated colour is used: over a white cell it looks exactly like the pastel
 * `hex` (as shown before), but only TINT_ALPHA of the text is covered, so black text stays dark and readable.
 */
const TINT_ALPHA = 0.25;
function readableTint(hex: string, whiteLevel = 1): string {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  const base = m ? [parseInt(m[1]!, 16), parseInt(m[2]!, 16), parseInt(m[3]!, 16)] : [245, 194, 238];
  // The look to reproduce on a white cell: the colour mixed with white as much as the old, stronger overlay did.
  const target = base.map((v) => v * whiteLevel + 255 * (1 - whiteLevel));
  const x = target.map((t) => Math.max(0, Math.min(255, Math.round((t - 255 * (1 - TINT_ALPHA)) / TINT_ALPHA))));
  return `rgba(${x[0]}, ${x[1]}, ${x[2]}, ${TINT_ALPHA})`;
}
export class SheetController {
  /** Texts centred in their cell (Config), lower-case. */
  private centerWords: string[] = [];
  /**
   * Cells that are centred because of the rule (the text is "Point closed" or one of the Config texts), as `${sheet id}|${row}|${column}`.
   * When such a cell later holds any other text it goes back to normal (left) alignment; cells the master centred on purpose are never touched.
   */
  private ruleCentred = new Set<string>();
  private adminColour = '#fed7aa';
  private vendorColour = '#c7eef4';
  private univer: any;
  private api: any; // FUniver
  private wb: any; // FWorkbook
  private disposers: { dispose(): void }[] = [];
  private states = new Map<string, SheetState>();
  /** Univer sheet id -> database sheet id (only differs for sheets created in this session). */
  private idMap = new Map<string, string>();
  /** The pictures the server holds for each worksheet (placement id -> place), to tell what the Admin moved or deleted. */
  private pictureKnown = new Map<string, Map<string, DocImage>>();
  private picturesEditable = false;
  private pictureTimer: ReturnType<typeof setTimeout> | undefined;
  private idleTimer: ReturnType<typeof setTimeout> | undefined;
  private maxTimer: ReturnType<typeof setTimeout> | undefined;
  private localTimer: ReturnType<typeof setTimeout> | undefined;
  private retryTimer: ReturnType<typeof setTimeout> | undefined;
  private retryCount = 0;
  private burstStartedAt = 0;
  private localFirstAt = 0;
  private pendingLocal = new Set<string>();
  private store: DraftStore;
  private localOk = true;
  private staleKeys: string[] = [];
  private skippedAnswers = 0;
  private unregister: (() => void) | undefined;
  metrics: SyncMetrics = { localPersistMs: [], syncMs: [], requests: 0, failures: 0 };
  private flushing = false;
  private rerun = false;
  private halted = false;
  private applyingValidation = false;
  /** True while the engine itself restyles a cell (light green words); such changes are not user edits. */
  private applyingStyle = false;
  /** True while Undo / Redo runs: the clean-up styling below must not add new entries to the undo stack then, or Undo would never get past them. */
  private undoRunning = false;
  private undoTimer: ReturnType<typeof setTimeout> | undefined;
  private destroyed = false;
  private lastSheetOrder: string[] = [];
  private lastNames = new Map<string, string>();
  /** Database ids of the extra worksheets (added for one vendor only), for the Index list. */
  private extraIds = new Set<string>();
  /** Worksheets whose content has not been loaded yet (see opening.ts), by id. They have an id and a name here, but no entry in `states`. */
  private waiting = new Map<string, LaterSheet>();
  private fetches = new Map<string, Promise<FetchedSheet>>();
  /** The worksheet whose tab was opened and which is still being loaded. */
  private wanted: string | null = null;
  /** The last worksheet that could not be loaded, for "Try again". */
  private failedSheet: string | null = null;
  /** A right-click on the tab of a waiting worksheet: its menu opens once the worksheet is there. */
  private menuFor: { id: string; x: number; y: number } | null = null;
  /** True while a stand-in is being replaced by its worksheet: nothing of that is an edit. */
  private filling = false;
  /** A formula that reads another worksheet was entered while some were not loaded: nothing is saved until they are. */
  private needAll = false;
  /** Styles of each worksheet get their own prefix inside the editor. */
  private stylePrefixes = 0;
  /** Per worksheet loaded later: until when changes made by the editor itself are not taken for edits. */
  private settling = new Map<string, number>();
  /** What the Index worksheet lists now (one entry per worksheet, in tab order). */
  private indexEntries: IndexEntry[] = [];
  private indexTimer: ReturnType<typeof setTimeout> | undefined;
  private applyingIndex = false;
  private indexGoing = false;
  /** When the mouse last went down on the grid itself (not on a tab or a button): only such a press opens a worksheet from the Index. */
  private gridPressAt = 0;
  private onGridPress = (e: Event) => {
    const t = e.target;
    if (t instanceof Element && t.tagName === 'CANVAS') this.gridPressAt = performance.now();
  };
  phase: SavePhase = 'idle';

  constructor(private o: ControllerOptions) {
    this.store = o.store ?? indexedDbStore;
  }
  private get cfg() {
    return { localMs: this.o.sync?.localMs ?? 250, idleMs: this.o.sync?.idleMs ?? 4_000, maxMs: this.o.sync?.maxMs ?? 60_000 };
  }
  private draftKey(dbSheetId: string) {
    return `${this.o.cachePrefix ?? this.o.mode}:${dbSheetId}`;
  }

  // ================================================================ lifecycle
  /** `docs` are the worksheets loaded so far, the first one first. `later` are the others, and `order` is the order of all tabs. */
  async init(docs: LoadedDocument[], vendorVersions?: Record<string, Map<string, number>>, later: LaterSheet[] = [], order: string[] = docs.map((d) => d.sheetId)) {
    markStage('start');
    for (const l of later) this.waiting.set(l.id, l);
    const completing = this.completeOpening(docs, vendorVersions ?? {});
    completing.catch(() => undefined); // reported where it is awaited below
    // The picture code is only fetched when a worksheet of this workbook has pictures: sheets without any open exactly as fast as before.
    const withPictures = docs.some((d) => (d.images?.length ?? 0) > 0);
    this.picturesEditable = this.o.mode === 'admin' && !(docs[0] as any)?.readOnly && !!this.o.api.movePicture;
    const [{ createUniver, LocaleType, mergeLocales }, core, coreEn, dv, dvEn, find, findEn, drawing, drawingEn] = await Promise.all([
      import('@univerjs/presets'),
      import('@univerjs/preset-sheets-core'),
      import('@univerjs/preset-sheets-core/locales/en-US'),
      import('@univerjs/preset-sheets-data-validation'),
      import('@univerjs/preset-sheets-data-validation/locales/en-US'),
      import('@univerjs/preset-sheets-find-replace'),
      import('@univerjs/preset-sheets-find-replace/locales/en-US'),
      withPictures ? import('@univerjs/preset-sheets-drawing') : Promise.resolve(null),
      withPictures ? import('@univerjs/preset-sheets-drawing/locales/en-US') : Promise.resolve(null),
      withPictures ? import('@univerjs/preset-sheets-drawing/lib/index.css') : Promise.resolve(null),
      import('@univerjs/preset-sheets-core/lib/index.css'),
      import('@univerjs/preset-sheets-data-validation/lib/index.css'),
      import('@univerjs/preset-sheets-find-replace/lib/index.css'),
    ]);
    if (this.destroyed) return;
    markStage('engine code');
    this.SheetExtension = core.SheetExtension;
    const { univer, univerAPI } = createUniver({
      locale: LocaleType.EN_US,
      locales: { [LocaleType.EN_US]: mergeLocales((coreEn as any).default, (dvEn as any).default, (findEn as any).default, ...(drawingEn ? [(drawingEn as any).default] : [])) },
      presets: [
        core.UniverSheetsCorePreset({ container: this.o.container, header: true, toolbar: true, footer: { sheetBar: this.o.mode === 'admin' || this.o.mode === 'vendor' || !!this.o.sheetBar } as any } as any),
        dv.UniverSheetsDataValidationPreset(),
        find.UniverSheetsFindReplacePreset(),
        ...(drawing ? [drawing.UniverSheetsDrawingPreset()] : []),
      ],
    });
    this.univer = univer;
    this.api = univerAPI;
    this.marksId = core.IMarkSelectionService;
    // When the grid is really drawn (Univer's lifecycle: Rendered = 2 = first-time rendering done, Steady = 3 = all lazy tasks done), for the load-time log.
    try {
      (univerAPI as any).addEvent((univerAPI as any).Event.LifeCycleChanged, (p: { stage?: number }) => {
        const now = performance.now();
        if (typeof p?.stage === 'number' && p.stage >= 2 && this.renderedAt === null) this.renderedAt = now;
        if (typeof p?.stage === 'number' && p.stage >= 3 && this.steadyAt === null) this.steadyAt = now;
        for (const w of [...this.stageWaiters]) if ((w.stage === 2 && this.renderedAt !== null) || (w.stage === 3 && this.steadyAt !== null)) w.done();
      });
    } catch {
      /* no lifecycle events: the log falls back to the time the editor started */
    }
    markStage('engine setup');
    const appSettings = await ensureSettings();
    this.centerWords = parseCenterTexts(appSettings.centerTexts);
    this.adminColour = appSettings.adminColour;
    this.vendorColour = appSettings.vendorColour;
    this.hideVendorTints = appSettings.hideVendorTints;
    this.hideAdminColumnTint = appSettings.hideAdminColumnTint;
    this.hideAdminTints = appSettings.hideAdminTints;
    ({ docs, versions: vendorVersions } = await completing);
    if (this.destroyed) return;
    docs = docs.map((d) => this.prepared(d));
    markStage('settings');
    const restored = await this.openDocuments(docs, vendorVersions, order);
    if (this.destroyed) return;
    markStage('sheets built');
    for (const d of docs) this.rememberDates(d);
    this.settleUntil = Date.now() + 1200;
    this.wire();
    // Row heights fit the content. The first pass can run before the renderer has measured the text (rows stay one line high and the
    // wrapped text is cut off), so it is repeated while the sheet settles and again when the fonts have loaded.
    // Only the sheet on screen is fitted now; the other sheets are fitted when they are opened (18 sheets x 6 passes made big files crawl).
    // Fitting is done ONCE per sheet, when it first opens (two passes: the first can run before the text is measured). After that
    // only the rows that are edited are fitted (see scheduleAutofit); switching back to a sheet does not fit it again.
    this.fitSheetOnce(this.activeSheetId());
    this.paintTouched(); // earlier changes stay tinted after a reload
    this.refreshHeaders(this.activeSheetId());
    this.ensureValidation(this.activeSheetId());
    this.setPhase(this.o.mode === 'vendor' && docs.length && (docs[0] as any).readOnly ? 'readonly' : 'saved');
    this.unregister = registerPending({ flush: () => this.flush(), hasUnsynced: () => this.hasUnsavedChanges() });
    this.reportDrafts();
    if (restored > 0 && this.phase !== 'readonly') {
      this.o.onNotice(`Restored ${restored} unsynced change${restored === 1 ? '' : 's'} from this device. Syncing now.`);
      this.markDirty(undefined, false, true);
    }
  }

  /** Tells the user about local changes that could not be restored (once for each). */
  private staleReported = 0;
  private reportDrafts() {
    if (this.staleKeys.length > this.staleReported) this.o.onStale?.(this.staleKeys.length);
    this.staleReported = this.staleKeys.length;
    if (this.skippedAnswers) this.o.onNotice(`${this.skippedAnswers} of your earlier answers were not restored because they changed on the server in the meantime.`);
    this.skippedAnswers = 0;
  }

  /** Throws away local changes that were made against an older version of a sheet (they were never applied). */
  async discardStaleDrafts() {
    const keys = this.staleKeys;
    this.staleKeys = [];
    this.staleReported = 0;
    await Promise.all(keys.map((k) => this.store.delete(k).catch(() => undefined)));
  }

  /** Sends what is pending (best effort, e.g. when the page is being left) and then disposes the editor. */
  async destroyAfterSync() {
    try {
      if (this.hasUnsavedChanges() && !this.halted) await Promise.race([this.flush(), new Promise((r) => setTimeout(r, 10_000))]);
    } finally {
      this.destroy();
    }
  }

  destroy() {
    this.destroyed = true;
    this.unregister?.();
    for (const t of [this.idleTimer, this.maxTimer, this.localTimer, this.retryTimer]) if (t) clearTimeout(t);
    for (const t of this.headerTimers.values()) clearTimeout(t);
    for (const d of this.disposers) d.dispose();
    this.disposers = [];
    for (const d of [...this.guideDisposers, ...this.touchedDisposers]) d.dispose();
    clearTimeout(this.guideTimer);
    clearTimeout(this.frozenLinesTimer);
    clearTimeout(this.touchedTimer);
    try {
      this.univer?.dispose();
    } catch {
      /* already disposed */
    }
  }

  /** The texts the Config rules centre are laid out as on every other screen, and remembered. */
  private prepared(d: LoadedDocument): LoadedDocument {
    const doc = normaliseDocument(d, this.centerWords);
    for (const c of doc.cells) if (isOkWord(c.v) || isCenterText(c.v, this.centerWords)) this.ruleCentred.add(`${doc.sheetId}|${c.r}|${c.c}`);
    return doc;
  }

  /**
   * Loads the waiting worksheets that cannot wait: those with unsynced changes on this device (so they are restored and sent now), and
   * all of them when a worksheet has a formula that reads another one.
   */
  private async completeOpening(docs: LoadedDocument[], versions: Record<string, Map<string, number>>) {
    const all = { ...versions };
    const out = [...docs];
    const add = async (ids: string[]) => {
      const got = await Promise.all(ids.map((id) => this.o.api.loadSheet!(id)));
      ids.forEach((id, i) => {
        const extra = this.waiting.get(id)?.extra;
        out.push(extra ? { ...got[i]!.doc, extra: true } : got[i]!.doc);
        if (got[i]!.versions) all[id] = got[i]!.versions!;
        this.waiting.delete(id);
      });
    };
    if (this.waiting.size && this.o.userId && !(docs[0] as any)?.readOnly) {
      const ids = [...this.waiting.keys()];
      const drafts = await Promise.all(ids.map((id) => this.store.get(this.draftKey(id)).catch(() => undefined)));
      await add(ids.filter((_, i) => drafts[i]));
    }
    if (this.waiting.size && out.some(docReadsOtherSheets)) await add([...this.waiting.keys()]);
    return { docs: out, versions: all };
  }

  /** Lays this device's unsynced changes (if any, and if they still fit) over the server's copy of one worksheet. */
  private async withDraft(server: LoadedDocument, versions: Map<string, number>): Promise<{ shown: LoadedDocument; restored: number }> {
    if (!this.o.userId) return { shown: server, restored: 0 };
    try {
      const rec = await this.store.get(this.draftKey(server.sheetId));
      if (!rec || rec.userId !== this.o.userId || rec.mode !== this.o.mode) return { shown: server, restored: 0 };
      if (this.o.mode === 'admin') {
        const draft = rec.payload as SaveSheetDocumentInput;
        if (rec.baseRevision === server.revision) return { shown: applyAdminDraft(server, draft), restored: Math.max(1, draft.cells.length) };
        // The server already holds everything in the draft (a sync that finished as the page was closing).
        if (snapshotsEqual(baselineFromDocument(applyAdminDraft(server, draft)), baselineFromDocument(server))) await this.store.delete(rec.key);
        else this.staleKeys.push(rec.key); // the sheet moved on: never overwrite newer server data
        return { shown: server, restored: 0 };
      }
      const r = applyVendorDraft(server, rec.payload as VendorDraftEdit[], versions);
      if (r.applied.length) {
        this.skippedAnswers += r.skipped.length;
        return { shown: r.doc, restored: r.applied.length };
      }
      if (r.skipped.length) {
        // Nothing applies any more. If the server already has those very answers, the draft is just a leftover.
        const same = r.skipped.every((e) => {
          const ri = server.rows.findIndex((x) => x.id === e.rowId);
          const ci = server.columns.findIndex((x) => x.id === e.columnId);
          return ri >= 0 && ci >= 0 && (server.cells.find((c) => c.r === ri && c.c === ci)?.v ?? null) === (e.value ?? null);
        });
        if (same) await this.store.delete(rec.key);
        else this.staleKeys.push(rec.key);
      }
    } catch {
      /* an unreadable cache is ignored; the server copy is shown */
    }
    return { shown: server, restored: 0 };
  }

  /** Everything the controller remembers about a loaded worksheet. The baseline is always what the SERVER holds, so restored changes show up as pending changes again. */
  private register(server: LoadedDocument, versions: Map<string, number>, dirty: boolean) {
    const id = server.sheetId;
    if (server.extra) this.extraIds.add(id);
    this.states.set(id, { dbId: id, revision: server.revision, baseline: baselineFromDocument(server), name: server.name, versions, dirty });
    const marks = (list: { r: number; c: number }[] | undefined) => new Set((list ?? []).flatMap((p) => (server.rows[p.r] && server.columns[p.c] ? [`${server.rows[p.r]!.id}|${server.columns[p.c]!.id}`] : [])));
    this.extras.set(id, { plain: !!server.plainFreeze, plainHeaders: !!server.plainHeaders, changed: marks(server.changed), colour: server.changeColour, edited: marks(server.edited) });
  }

  /** Opens the sheets, laying any unsynced local changes over the server copy. Returns how many local changes were restored. */
  private async openDocuments(docs: LoadedDocument[], vendorVersions: Record<string, Map<string, number>> | undefined, order: string[]): Promise<number> {
    const styles: Record<string, any> = {};
    const sheets: Record<string, any> = {};
    const pictures: { sheetId: string; images: DocImage[]; sheet: USheet }[] = [];
    let restored = 0;
    const readOnly = this.o.mode === 'vendor' && docs.length > 0 && (docs[0] as any).readOnly;
    const names = new Map<string, IndexEntry>();
    for (const server of docs) {
      const versions = vendorVersions?.[server.sheetId] ?? new Map<string, number>();
      const laid = readOnly ? { shown: server, restored: 0 } : await this.withDraft(server, versions);
      restored += laid.restored;
      const converted = docToUniver(laid.shown, { padded: true, stylePrefix: `${this.stylePrefixes++}_`, tableLook: this.o.mode === 'vendor' });
      Object.assign(styles, converted.styles);
      sheets[server.sheetId] = converted.sheet;
      if (server.images?.length) this.pictureKnown.set(server.sheetId, new Map(server.images.map((im) => [im.id, im])));
      if (server.images?.length) pictures.push({ sheetId: server.sheetId, images: server.images, sheet: converted.sheet });
      this.register(server, versions, laid.restored > 0);
      names.set(server.sheetId, { id: server.sheetId, name: server.name, extra: !!server.extra });
    }
    for (const [id, l] of this.waiting) {
      sheets[id] = { id, name: l.name, cellData: {} };
      if (l.extra) this.extraIds.add(id);
      names.set(id, { id, name: l.name, extra: !!l.extra });
    }
    this.lastSheetOrder = [...order.filter((id) => names.has(id)), ...[...names.keys()].filter((id) => !order.includes(id))];
    this.indexEntries = this.lastSheetOrder.map((id) => names.get(id)!);
    // Waiting worksheets are known by id and name too: without that, saving the tabs would create or archive them in the database.
    for (const e of this.indexEntries) {
      this.idMap.set(e.id, e.id);
      this.lastNames.set(e.id, e.name);
    }
    sheets[INDEX_SHEET_ID] = buildIndexSheet(this.indexEntries);
    const drawings = drawingsResource('bhq-workbook', pictures);
    this.wb = this.api.createWorkbook({ id: 'bhq-workbook', name: 'Workbook', appVersion: '1', locale: 'enUS', styles, sheetOrder: [INDEX_SHEET_ID, ...this.lastSheetOrder], sheets, ...(drawings ? { resources: [drawings] } : {}) });
    // The workbook opens on the first real worksheet; the Index is the tab before it.
    const first = docs[0] ? this.fSheet(docs[0].sheetId) : null;
    if (first) this.wb.setActiveSheet(first);
    // Dropdown rules are drawn for a sheet the first time it is shown (ActiveSheetChanged), not for all of them while opening.
    return restored;
  }

  // ================================================================ worksheets loaded when their tab is opened
  private fetchSheet(id: string): Promise<FetchedSheet> {
    const running = this.fetches.get(id);
    if (running) return running;
    const p = (async (): Promise<FetchedSheet> => {
      const got = await this.o.api.loadSheet!(id);
      const server = this.prepared(this.waiting.get(id)?.extra ? { ...got.doc, extra: true } : got.doc);
      const versions = got.versions ?? new Map<string, number>();
      const laid = this.phase === 'readonly' ? { shown: server, restored: 0 } : await this.withDraft(server, versions);
      return { server, versions, ...laid };
    })();
    this.fetches.set(id, p);
    // Whoever asked holds the result; a later request asks the server again, so an old copy is never put into the editor.
    const done = () => void this.fetches.delete(id);
    p.then(done, done);
    return p;
  }

  /** Loads the given waiting worksheets, and every other one too when one of them has a formula that reads another worksheet. */
  private async loadWaiting(ids: string[]): Promise<void> {
    const got = new Map<string, FetchedSheet>();
    const fetch = async (list: string[]) => {
      const docs = await Promise.all(list.map((id) => this.fetchSheet(id)));
      list.forEach((id, i) => got.set(id, docs[i]!));
    };
    await fetch(ids.filter((id) => this.waiting.has(id)));
    if ([...got.values()].some((g) => docReadsOtherSheets(g.shown))) await fetch([...this.waiting.keys()].filter((id) => !got.has(id)));
    if (this.destroyed) return;
    // Worksheets with such formulas go last, when what they read is there.
    const list = [...got].sort(([, a], [, b]) => Number(docReadsOtherSheets(a.shown)) - Number(docReadsOtherSheets(b.shown)));
    for (const [id, g] of list) this.fillSheet(id, g);
  }
  private async loadAllWaiting(): Promise<void> {
    await this.loadWaiting([...this.waiting.keys()]);
    this.needAll = false;
  }

  /** Puts the loaded worksheet in the place of its empty stand-in. Not an edit: nothing is marked as changed and Undo does not know about it. */
  private fillSheet(id: string, g: FetchedSheet) {
    if (!this.waiting.has(id)) return;
    const holder = this.sheetData(id) as any;
    if (!holder) {
      this.waiting.delete(id); // its tab was removed meanwhile
      return;
    }
    const { sheet, styles } = docToUniver(g.shown, { padded: true, stylePrefix: `${this.stylePrefixes++}_`, tableLook: this.o.mode === 'vendor' });
    this.compactBeforeShown(id, sheet);
    const index = this.snapshotApi().sheetOrder.indexOf(id);
    const at = { unitId: 'bhq-workbook' };
    const local = { onlyLocal: true, fromCollab: true }; // fromCollab: the editor must not jump to the inserted sheet
    this.filling = true;
    this.applyingStyle = true;
    try {
      // The name and place are the ones the tab has now.
      this.api.syncExecuteCommand('sheet.mutation.remove-sheet', { ...at, subUnitId: id, subUnitName: holder.name }, local);
      this.api.syncExecuteCommand('sheet.mutation.insert-sheet', { ...at, index, styles, sheet: { ...holder, ...sheet, id, name: holder.name } }, local);
    } finally {
      this.filling = false;
      this.applyingStyle = false;
    }
    if (!this.fSheet(id)) {
      // Must never happen; if it does, nothing may be saved any more (a missing tab would be taken for a deleted worksheet).
      this.halted = true;
      this.setPhase('conflict', 'A worksheet could not be opened. Reload to continue; your changes are kept on this device.');
      throw new Error('The worksheet could not be opened.');
    }
    this.waiting.delete(id);
    this.settling.set(id, Date.now() + 1200);
    this.register(g.server, g.versions, g.restored > 0);
    this.rememberDates(g.server);
    if (g.server.images?.length) this.o.onNotice('Pictures were added to this worksheet after the workbook was opened. Reload the page to see them.');
    if (g.restored > 0 && this.phase !== 'readonly') {
      this.o.onNotice(`Restored ${g.restored} unsynced change${g.restored === 1 ? '' : 's'} from this device. Syncing now.`);
      this.markDirty(id, false, true);
    }
    this.reportDrafts();
  }

  /** The tab of a waiting worksheet was opened: the worksheet on screen stays until the new one is there, then it opens. */
  private async openWaiting(id: string) {
    const name = this.waiting.get(id)?.name ?? '';
    this.wanted = id;
    this.failedSheet = null;
    this.o.onSheetLoading?.({ name });
    try {
      await this.loadWaiting([id]);
    } catch (err) {
      if (this.destroyed || this.wanted !== id) return;
      this.wanted = null;
      this.menuFor = null;
      this.failedSheet = id;
      this.o.onSheetLoading?.({ name, error: err instanceof Error && err.message ? err.message : 'Please check the connection.' });
      return;
    }
    if (this.destroyed || this.wanted !== id) return; // another tab was opened meanwhile
    this.wanted = null;
    this.o.onSheetLoading?.(null);
    const fs = this.fSheet(id);
    if (!fs) return;
    this.wb.setActiveSheet(fs);
    if (this.filterText.trim()) this.setRowFilter(this.filterText);
    const menu = this.menuFor;
    this.menuFor = null;
    if (menu?.id === id) {
      setTimeout(() => {
        const tab = this.destroyed ? null : this.o.container.querySelector(`[data-u-comp="slide-tab-item"][data-id="${CSS.escape(id)}"]`);
        tab?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: menu.x, clientY: menu.y, button: 2 }));
      }, 80);
    }
  }
  /** "Try again" after a worksheet could not be loaded. */
  retrySheet() {
    if (this.failedSheet && this.waiting.has(this.failedSheet)) void this.openWaiting(this.failedSheet);
    else this.o.onSheetLoading?.(null);
  }

  /** Keeps the stand-ins out of reach: opening one loads it first, and nothing may be changed in one. */
  private guardWaiting(e: any) {
    if (this.filling) return;
    const id = String(e?.id ?? '');
    const p = e?.params ?? {};
    if (id === 'sheet.operation.set-worksheet-active') {
      if (!this.waiting.has(p.subUnitId)) {
        if (this.wanted || this.failedSheet) this.o.onSheetLoading?.(null); // another worksheet is opened instead
        this.wanted = this.failedSheet = this.menuFor = null;
        return;
      }
      e.cancel = true;
      this.leaveRemovedSheet();
      if (this.wanted !== p.subUnitId) void this.openWaiting(p.subUnitId);
      return;
    }
    if (!this.waiting.size) return;
    if (id === 'ui.operation.open-find-dialog' || id === 'ui.operation.open-replace-dialog') {
      // Searching covers the whole workbook, so all of it must be there.
      e.cancel = true;
      this.o.onNotice('Loading the other worksheets for the search…');
      void this.loadAllWaiting().then(
        () => !this.destroyed && void this.api.executeCommand(id, p),
        () => !this.destroyed && this.o.onNotice('The other worksheets could not be loaded. Check the connection and open the search again.'),
      );
      return;
    }
    if (id === 'sheet.mutation.set-range-values' && !this.applyingStyle && changeReadsOtherSheets(p.cellValue)) {
      this.needAll = true;
      void this.loadAllWaiting().catch(() => !this.destroyed && this.o.onNotice('A formula reads a worksheet that could not be loaded yet. It is worked out, and saved, when the connection is back.'));
      return;
    }
    if (/^sheet\.(command|mutation)\./.test(id) && CHANGING_COMMAND.test(id) && this.waiting.has(p.subUnitId)) e.cancel = true;
  }

  /** The open worksheet was deleted or hidden and its neighbour still has to be loaded: show one that is there meanwhile. */
  private leaveRemovedSheet() {
    const sheets = this.wb.getWorkbook().getSheets() as any[];
    const usable = (x: any) => !x.isSheetHidden() && !this.waiting.has(x.getSheetId());
    if (sheets.some((x) => x.getSheetId() === this.activeSheetId() && usable(x))) return;
    const next = sheets.find((x) => usable(x) && x.getSheetId() !== INDEX_SHEET_ID) ?? sheets.find(usable);
    if (next) this.wb.setActiveSheet(this.fSheet(next.getSheetId()));
  }

  /** Right-click or double-click on the tab of a waiting worksheet: the tab bar would act on the worksheet that is open now. */
  private onTabGesture = (e: Event) => {
    const id = e.target instanceof Element ? e.target.closest('[data-u-comp="slide-tab-item"]')?.getAttribute('data-id') : null;
    if (!id || !this.waiting.has(id)) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.type === 'contextmenu' && e instanceof MouseEvent) {
      this.menuFor = { id, x: e.clientX, y: e.clientY };
      if (this.wanted !== id) void this.openWaiting(id);
    }
  };

  /** The widths of the Compact view (or the user's own width) are put into the worksheet before it is shown. */
  private compactBeforeShown(id: string, sheet: USheet) {
    if (!this.compactOn && this.laterWidth === null) return;
    const ap = { cols: new Map<string, { orig: number; applied: number }>(), rows: new Map<string, { orig: number | null; applied: number }>() };
    const frozen = Math.max(0, sheet.freeze?.xSplit ?? 0);
    for (const [i, c] of Object.entries(sheet.columnData ?? {})) {
      if (!c?.custom?.id) continue;
      const orig = Math.round(c.w ?? DEFAULT_COLUMN_WIDTH);
      const applied = this.laterWidth !== null && Number(i) >= frozen ? this.laterWidth : this.compactOn ? compactWidth(orig) : orig;
      if (applied === orig) continue;
      ap.cols.set(String(c.custom.id), { orig, applied });
      c.w = applied;
    }
    this.compactApplied.set(id, ap);
    this.compactDone.add(id);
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
  /** The style object of one cell (styles are stored once in the workbook and referred to by id). */
  private rawStyle(univerId: string, r: number, c: number): any {
    const s = (this.sheetData(univerId) as any)?.cellData?.[r]?.[c]?.s;
    return typeof s === 'string' ? (this.snapshotApi() as any).styles?.[s] : s;
  }
  private sheetData(univerId: string): USheet {
    return this.snapshotApi().sheets[univerId] as USheet;
  }
  private fSheet(univerId: string): any {
    return this.wb.getSheetBySheetId(univerId);
  }
  /**
   * The grid exactly as it is on screen right now, for the Excel export: current column widths and row heights (including
   * what the user resized or compacted), wrapping, fonts, fill colours, borders, merges and frozen panes.
   */
  exportSheets(): ExportSheet[] {
    const snap = this.snapshotApi();
    return snap.sheetOrder.filter((id) => id !== INDEX_SHEET_ID).map((id) => {
      const sh = snap.sheets[id] as USheet;
      const styles: Record<string, Record<string, unknown>> = {};
      const cells: ExportSheet['cells'] = [];
      let lastR = -1;
      let lastC = -1;
      let inline = 0;
      for (const [rk, row] of Object.entries(sh.cellData ?? {})) {
        for (const [ck, cell] of Object.entries(row ?? {})) {
          if (!cell) continue;
          const r = Number(rk);
          const c = Number(ck);
          let v: CellScalar = null;
          if (cell.v !== undefined && cell.v !== null) v = cell.v as CellScalar;
          else if (cell.p?.body?.dataStream) v = cell.p.body.dataStream.replace(/\r?\n?$/, '').replace(/\r/g, '\n');
          let sid: string | undefined;
          if (typeof cell.s === 'string') {
            sid = cell.s;
            if (snap.styles[sid]) styles[sid] = snap.styles[sid];
          } else if (cell.s) {
            sid = `inline${inline++}`;
            styles[sid] = cell.s;
          }
          const f = cell.f ?? null;
          if ((v === null || v === '') && !f && !sid) continue;
          cells.push({ r, c, v, ...(f ? { f } : {}), ...(sid ? { s: sid } : {}) });
          lastR = Math.max(lastR, r);
          lastC = Math.max(lastC, c);
        }
      }
      for (const [rk, d] of Object.entries(sh.rowData ?? {})) if (d && (d.h || d.ah)) lastR = Math.max(lastR, Number(rk));
      for (const ck of Object.keys(sh.columnData ?? {})) lastC = Math.max(lastC, Number(ck));
      const columns = Array.from({ length: lastC + 1 }, (_, c) => ({ id: String(c), header: '', dataType: 'TEXT', owner: 'MASTER', isRequired: false, visibleToVendors: true, choices: [], defaultValue: null, currency: null, validation: null, width: Math.round(sh.columnData?.[c]?.w ?? DEFAULT_COLUMN_WIDTH) })) as unknown as ExportSheet['columns'];
      const rows = Array.from({ length: lastR + 1 }, (_, r) => {
        const d = sh.rowData?.[r];
        const h = d?.h ?? d?.ah;
        return { id: String(r), vendorEditable: null, isRequired: false, allowVendorDelete: false, isLocked: false, height: typeof h === 'number' && h > 0 ? Math.round(h) : null };
      }) as unknown as ExportSheet['rows'];
      return {
        name: sh.name,
        columns,
        rows,
        cells,
        styles,
        config: {
          merges: (sh.mergeData ?? []).map((m) => ({ r1: m.startRow, r2: m.endRow, c1: m.startColumn, c2: m.endColumn })),
          freezeRows: Math.max(0, sh.freeze?.ySplit ?? 0),
          freezeColumns: Math.max(0, sh.freeze?.xSplit ?? 0),
        },
      };
    });
  }
  /** Compares the pictures on screen with what the server holds, and stores the differences (moved, resized, deleted). */
  private async syncPictures() {
    const api = this.o.api;
    if (!api.movePicture || !api.deletePicture || this.destroyed) return;
    try {
      // Positions are stored as column / row numbers, which the server turns into ids: make sure it knows the current rows and columns first.
      if (this.hasUnsavedChanges()) await this.flush();
      const resource = ((this.wb as any).save?.()?.resources ?? []).find((r: any) => r.name === DRAWING_RESOURCE_NAME);
      const parsed = resource?.data ? (JSON.parse(resource.data) as Record<string, { data?: Record<string, any> }>) : {};
      for (const [sheetId, known] of this.pictureKnown) {
        const now = parsed[sheetId]?.data ?? {};
        for (const [id, img] of [...known]) {
          const d = now[id];
          if (!d) {
            await api.deletePicture(sheetId, id);
            known.delete(id);
            continue;
          }
          const from = d.axisAlignSheetTransform?.from;
          const t = d.transform;
          if (!from || !t) continue;
          const next = {
            col: Math.max(0, Math.round(from.column ?? img.col)),
            row: Math.max(0, Math.round(from.row ?? img.row)),
            colOffset: Math.min(5000, Math.max(0, Math.round(from.columnOffset ?? 0))),
            rowOffset: Math.min(5000, Math.max(0, Math.round(from.rowOffset ?? 0))),
            displayWidth: Math.min(5000, Math.max(4, Math.round(t.width ?? img.width))),
            displayHeight: Math.min(5000, Math.max(4, Math.round(t.height ?? img.height))),
          };
          if (next.col === img.col && next.row === img.row && next.colOffset === img.colOffset && next.rowOffset === img.rowOffset && next.displayWidth === img.width && next.displayHeight === img.height) continue;
          await api.movePicture(sheetId, id, next);
          known.set(id, { ...img, col: next.col, row: next.row, colOffset: next.colOffset, rowOffset: next.rowOffset, width: next.displayWidth, height: next.displayHeight });
        }
      }
    } catch (err) {
      this.o.onNotice(`The picture change could not be saved (${err instanceof Error ? err.message : 'unknown error'}). Reload the workbook to see what is stored.`);
    }
  }

  /** Where "Insert picture" puts a picture: the selected cell of the open worksheet. */
  pictureAnchor(): { sheetId: string; col: number; row: number; cellWidth: number; cellHeight: number } {
    const { row, col } = this.activeCell();
    const fs = this.wb.getActiveSheet();
    return { sheetId: this.activeSheetId(), col, row, cellWidth: Math.round(fs.getColumnWidth(col)), cellHeight: Math.round(fs.getRowHeight(row)) };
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

  // ================================================================ keyboard
  /**
   * Excel-style keys Univer does not provide. Ctrl+Arrow, Ctrl+Shift+Arrow, Ctrl+F, Ctrl+Z/Y, Ctrl+C/X/V, Ctrl+D/R and
   * Delete already work natively and are left alone. All of these are ignored while a cell or the formula bar is being edited
   * (Ctrl+S excepted: it saves from anywhere).
   */
  private onKeyDownCapture = (e: KeyboardEvent) => {
    if (this.wanted) {
      // A worksheet is being opened: what is typed now is meant for that one, not for the one still on screen.
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    if (e.metaKey) return;
    const k = e.key;
    const handled = (fn: () => void) => {
      e.preventDefault();
      e.stopPropagation();
      fn();
    };
    if (e.ctrlKey && !e.shiftKey && !e.altKey && k.toLowerCase() === 's') return handled(() => void this.flush());
    if (isTyping(e.target)) return;
    const ctrl = e.ctrlKey && !e.altKey;
    if (ctrl && !e.shiftKey && k === 'Home') return handled(() => this.goToA1());
    if (e.ctrlKey && (k === 'PageUp' || k === 'PageDown') && !e.shiftKey) return handled(() => this.stepSheet(k === 'PageDown' ? 1 : -1));
    if (ctrl && !e.shiftKey && k === 'End') return handled(() => this.goToLastCell(false));
    if (ctrl && e.shiftKey && k === 'Home') return handled(() => this.extendTo(0, 0));
    if (ctrl && e.shiftKey && k === 'End') return handled(() => this.goToLastCell(true));
    if (ctrl && !e.shiftKey && k === ' ') return handled(() => this.selectLine('col'));
    if (!e.ctrlKey && !e.altKey && e.shiftKey && k === ' ') return handled(() => this.selectLine('row'));
    if (ctrl && !e.shiftKey && k.toLowerCase() === 'a') return handled(() => this.selectAll());
    if (ctrl && !e.shiftKey && k === 'Backspace') return handled(() => this.scrollToActive());
    if ((ctrl && !e.shiftKey && k.toLowerCase() === 'g') || (!e.ctrlKey && !e.altKey && !e.shiftKey && k === 'F5')) return handled(() => this.goToDialog());
    if (e.altKey && !e.ctrlKey && !e.shiftKey && (k === 'PageDown' || k === 'PageUp')) return handled(() => this.pageSideways(k === 'PageDown' ? 1 : -1));
    if (e.shiftKey && !e.ctrlKey && !e.altKey && k === 'F10') return handled(() => this.openContextMenuAtActive());
  };

  private activeCell(): { row: number; col: number } {
    const r = this.wb.getActiveSheet().getSelection()?.getActiveRange()?.getRange();
    return { row: r?.startRow ?? 0, col: r?.startColumn ?? 0 };
  }

  /** The last row and column that hold a value (what Excel calls the last used cell). */
  private lastUsed(): { row: number; col: number } {
    const fs = this.wb.getActiveSheet();
    const data = (this.sheetData(this.activeSheetId())?.cellData ?? {}) as Record<string, Record<string, { v?: unknown; f?: unknown }>>;
    let row = 0;
    let col = 0;
    for (const [r, cols] of Object.entries(data)) {
      for (const [c, cell] of Object.entries(cols ?? {})) {
        if (cell && ((cell.v !== undefined && cell.v !== null && cell.v !== '') || cell.f)) {
          row = Math.max(row, Number(r));
          col = Math.max(col, Number(c));
        }
      }
    }
    return { row: Math.min(row, fs.getMaxRows() - 1), col: Math.min(col, fs.getMaxColumns() - 1) };
  }

  private goToLastCell(extend: boolean) {
    const fs = this.wb.getActiveSheet();
    const end = this.lastUsed();
    if (!extend) {
      fs.getRange(end.row, end.col).activate();
      fs.scrollToCell?.(end.row, end.col);
      return;
    }
    const from = this.activeCell();
    fs.getRange(from.row, from.col, Math.max(1, end.row - from.row + 1), Math.max(1, end.col - from.col + 1)).activate();
  }

  /** Extends the selection from the active cell to the given cell (Ctrl+Shift+Home). */
  private extendTo(row: number, col: number) {
    const fs = this.wb.getActiveSheet();
    const from = this.activeCell();
    const top = Math.min(row, from.row);
    const left = Math.min(col, from.col);
    fs.getRange(top, left, Math.abs(from.row - row) + 1, Math.abs(from.col - col) + 1).activate();
  }

  private selectLine(kind: 'row' | 'col') {
    const fs = this.wb.getActiveSheet();
    const at = this.activeCell();
    if (kind === 'col') fs.getRange(0, at.col, fs.getMaxRows(), 1).activate();
    else fs.getRange(at.row, 0, 1, fs.getMaxColumns()).activate();
  }

  private selectAll() {
    const fs = this.wb.getActiveSheet();
    fs.getRange(0, 0, fs.getMaxRows(), fs.getMaxColumns()).activate();
  }

  private scrollToActive() {
    const at = this.activeCell();
    this.wb.getActiveSheet().scrollToCell?.(at.row, at.col);
  }

  /** Ctrl+G / F5: asks for a cell such as C12 and goes there. */
  private goToDialog() {
    const typed = window.prompt('Go to cell (for example C12):', '');
    const m = /^\s*\$?([A-Za-z]{1,3})\$?(\d{1,6})\s*$/.exec(typed ?? '');
    if (!m) {
      if (typed) this.o.onNotice(`"${typed.trim()}" is not a cell address. Type a column letter and a row number, such as C12.`);
      return;
    }
    let col = 0;
    for (const ch of m[1]!.toUpperCase()) col = col * 26 + (ch.charCodeAt(0) - 64);
    col -= 1;
    const row = Number(m[2]) - 1;
    const fs = this.wb.getActiveSheet();
    if (row < 0 || row >= fs.getMaxRows() || col >= fs.getMaxColumns()) {
      this.o.onNotice(`${m[1]!.toUpperCase()}${m[2]} is outside this worksheet.`);
      return;
    }
    fs.getRange(row, col).activate();
    fs.scrollToCell?.(row, col);
  }

  /** Alt+PageDown / Alt+PageUp: one screen to the right / left. */
  private pageSideways(dir: 1 | -1) {
    const fs = this.wb.getActiveSheet();
    const vis = fs.getVisibleRange?.();
    const step = Math.max(1, vis ? vis.endColumn - vis.startColumn : 5);
    const at = this.activeCell();
    const col = Math.min(fs.getMaxColumns() - 1, Math.max(0, at.col + dir * step));
    fs.getRange(at.row, col).activate();
    fs.scrollToCell?.(at.row, col);
  }

  /** Shift+F10: opens the right-click menu on the active cell. */
  private openContextMenuAtActive() {
    const fs = this.wb.getActiveSheet();
    const at = this.activeCell();
    const rect = fs.getRange(at.row, at.col).getCellRect?.();
    const canvas = this.o.container.querySelector('canvas');
    if (!rect || !canvas) return;
    const x = rect.left + Math.min(rect.width, 40) / 2;
    const y = rect.top + rect.height / 2;
    canvas.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 2 }));
  }

  goToA1() {
    const fs = this.wb.getActiveSheet();
    fs.getRange(0, 0).activate();
    fs.scrollToCell?.(0, 0);
  }

  /** Rewrites the Index worksheet so it lists the worksheets as they are now (after one was added, renamed, moved or deleted). */
  private scheduleIndexRefresh() {
    clearTimeout(this.indexTimer);
    this.indexTimer = setTimeout(() => this.refreshIndex(), 150);
  }
  private refreshIndex() {
    if (this.destroyed) return;
    try {
      const entries: IndexEntry[] = (this.wb.getSheets() as any[])
        .filter((fs) => fs.getSheetId() !== INDEX_SHEET_ID)
        .map((fs) => ({ id: fs.getSheetId() as string, name: fs.getSheetName() as string, extra: this.extraIds.has(fs.getSheetId() as string) }));
      if (JSON.stringify(entries) === JSON.stringify(this.indexEntries)) return;
      const rows = Math.max(entries.length, this.indexEntries.length) + 1;
      const fresh = indexCells(entries);
      const cellValue: Record<number, Record<number, unknown>> = {};
      for (let r = 0; r < rows; r++) {
        cellValue[r] = {};
        for (let c = 0; c < INDEX_COLUMNS; c++) cellValue[r]![c] = fresh[r]?.[c] ?? { v: null, s: null };
      }
      this.indexEntries = entries;
      this.applyingIndex = true;
      this.applyingStyle = true;
      try {
        this.api.syncExecuteCommand('sheet.mutation.set-range-values', { unitId: 'bhq-workbook', subUnitId: INDEX_SHEET_ID, cellValue });
      } finally {
        this.applyingIndex = false;
        this.applyingStyle = false;
      }
    } catch (err) {
      console.warn('The Index worksheet could not be updated', err);
    }
  }
  /** Clicking a worksheet name on the Index opens that worksheet. */
  private followIndexClick() {
    try {
      const fs = this.wb.getActiveSheet();
      if (fs.getSheetId() !== INDEX_SHEET_ID) return;
      const r = fs.getSelection()?.getActiveRange()?.getRange();
      if (!r || r.startRow !== r.endRow || r.startColumn !== r.endColumn) return;
      const hit = indexTarget(this.indexEntries, r.startRow, r.startColumn);
      if (!hit || this.indexGoing || performance.now() - this.gridPressAt > 700) return;
      // Opened a moment later, once the mouse button is up: switching sheets in the middle of the click would leave the grid half selected.
      this.indexGoing = true;
      setTimeout(() => {
        this.indexGoing = false;
        if (this.destroyed) return;
        const target = (this.wb.getSheets() as any[]).find((x) => x.getSheetId() === hit.id);
        if (target) this.wb.setActiveSheet(target);
      }, 120);
    } catch {
      /* the sheet is gone: nothing to open */
    }
  }
  /** The Index cannot be edited, renamed, moved or deleted: every command that would change it is refused. */
  private guardIndex(e: any) {
    if (this.applyingIndex) return;
    const id = String(e?.id ?? '');
    if (!/^sheet\.(command|mutation)\./.test(id) || /insert-sheet|add-sheet|copy-sheet|set-worksheet-active/.test(id)) return;
    if (!CHANGING_COMMAND.test(id)) return;
    const p = e?.params ?? {};
    const target = p.subUnitId ?? p.worksheetId ?? p.sheetId ?? this.activeSheetId();
    if (target !== INDEX_SHEET_ID) return;
    e.cancel = true;
    if (id.startsWith('sheet.command')) this.o.onNotice('The Index worksheet cannot be changed. It updates by itself and the names open their worksheets.');
  }

  /** Activates the next (+1) or previous (-1) worksheet; like Excel it stops at the first and last. */
  stepSheet(delta: 1 | -1) {
    const sheets = this.wb.getSheets() as any[];
    const at = sheets.findIndex((s) => s.getSheetId() === this.activeSheetId());
    const target = sheets[at + delta];
    if (target) this.wb.setActiveSheet(target);
  }

  // ================================================================ events
  private wire() {
    const E = this.api.Event;
    const on = (name: string, fn: (e: any) => void) => {
      const d = this.api.addEvent(name, fn);
      if (d) this.disposers.push(d);
    };
    // Leaving the page or tab, and the network coming back, trigger a sync attempt. Browsers do not guarantee
    // anything on shutdown, which is why every change is already on this device before this runs.
    const onHide = () => {
      if (document.visibilityState === 'hidden' || document.visibilityState === undefined) void this.flush({ keepalive: true });
    };
    const onPageHide = () => void this.flush({ keepalive: true });
    const onOnline = () => void this.retryNow();
    const onOffline = () => {
      if (this.hasUnsavedChanges() && this.phase !== 'saving') this.setPhase('local', 'Offline: your changes are saved on this device and will sync when you reconnect.');
    };
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('pagehide', onPageHide);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    this.disposers.push({
      dispose: () => {
        document.removeEventListener('visibilitychange', onHide);
        window.removeEventListener('pagehide', onPageHide);
        window.removeEventListener('online', onOnline);
        window.removeEventListener('offline', onOffline);
      },
    });
    this.o.container.addEventListener('pointerdown', this.onGridPress, true);
    this.disposers.push({ dispose: () => this.o.container.removeEventListener('pointerdown', this.onGridPress, true) });
    this.o.container.addEventListener('keydown', this.onKeyDownCapture, true);
    this.disposers.push({ dispose: () => this.o.container.removeEventListener('keydown', this.onKeyDownCapture, true) });
    on(E.CommandExecuted, (e: any) => this.onCommandExecuted(e));
    on(E.BeforeCommandExecute, (e: any) => this.guardWaiting(e));
    for (const type of ['contextmenu', 'dblclick']) this.o.container.addEventListener(type, this.onTabGesture, true);
    this.disposers.push({ dispose: () => ['contextmenu', 'dblclick'].forEach((type) => this.o.container.removeEventListener(type, this.onTabGesture, true)) });
    on(E.BeforeCommandExecute, (e: any) => {
      if (e?.id === 'univer.command.undo' || e?.id === 'univer.command.redo') {
        this.undoRunning = true;
        clearTimeout(this.undoTimer);
        this.undoTimer = setTimeout(() => (this.undoRunning = false), 1500); // safety net
      }
    });
    if (this.o.mode === 'vendor') on(E.BeforeCommandExecute, (e: any) => this.guardVendorCommand(e));
    // Worksheet pictures: the Admin can move, resize and delete them in a master worksheet (inserting is the "Insert picture" button, which
    // stores the picture first). Everything else, and everything for vendors, is refused.
    on(E.BeforeCommandExecute, (e: any) => {
      const id = String(e?.id);
      if (!/^sheet\.command\.(insert-(cell|float|sheet)-image|remove-sheet-image|delete-drawing|move-drawing|set-sheet-image|set-drawing-placement|set-drawing-arrange|group-sheet-image|ungroup-sheet-image|toggle-flip-drawings|(add|set|delete)-worksheet-background-image|save-cell-images)$/.test(id)) return;
      const own = /^sheet\.command\.(remove-sheet-image|delete-drawing|move-drawing|set-sheet-image)$/.test(id);
      if (this.picturesEditable && own) {
        const drawings: any[] = e?.params?.drawings ?? [];
        if (drawings.some((d) => d?.transform && (Math.abs(d.transform.angle ?? 0) > 0.01 || d.transform.flipX || d.transform.flipY))) {
          e.cancel = true;
          this.o.onNotice('Pictures can be moved, resized and deleted, but not rotated or flipped.');
        }
        return;
      }
      e.cancel = true;
      this.o.onNotice(this.picturesEditable ? 'Use "Insert picture" to add a picture. It can then be moved, resized or deleted here.' : 'Pictures in a worksheet cannot be added, moved or removed here.');
    });
    // Bold, italic, underline and strike-through are switched off everywhere (menu, toolbar and Ctrl+B/I/U).
    on(E.BeforeCommandExecute, (e: any) => {
      if (/set-range-(bold|italic|underline|stroke)|set-inline-format-(bold|italic|underline|strikethrough)/.test(String(e?.id))) {
        e.cancel = true;
        this.o.onNotice('Bold, italic and underline are not used in these worksheets.');
      }
    });
    on(E.BeforeCommandExecute, (e: any) => this.guardIndex(e));
    for (const ev of [E.SheetCreated, E.SheetDeleted, E.SheetNameChanged, E.SheetMoved]) on(ev, () => this.scheduleIndexRefresh());
    on(E.SelectionChanged, () => { this.followIndexClick(); this.reportSelection(); });
    on(E.ActiveSheetChanged, () => {
      if (this.activeSheetId() === INDEX_SHEET_ID) {
        this.reportSelection();
        return;
      }
      this.ensureCompact(this.activeSheetId());
      this.fitSheetOnce(this.activeSheetId());
      this.fitOnShow(this.activeSheetId());
      this.ensureValidation(this.activeSheetId());
      this.refreshHeaders(this.activeSheetId());
      this.reportSelection();
      this.scheduleGuides();
      this.paintTouched();
    });
    if (this.o.mode === 'admin') {
      on(E.ColumnHeaderPointerDown, (e: any) => this.onHeaderPress('col', e?.column));
      on(E.RowHeaderPointerDown, (e: any) => this.onHeaderPress('row', e?.row));
      this.o.container.addEventListener('pointerdown', this.onPointerDownCapture, true);
      this.disposers.push({ dispose: () => this.o.container.removeEventListener('pointerdown', this.onPointerDownCapture, true) });
      on(E.SheetCreated, () => this.markDirty(undefined, true));
      on(E.SheetDeleted, () => this.markDirty(undefined, true));
      on(E.SheetNameChanged, () => this.markDirty(undefined, true));
      on(E.SheetMoved, () => this.markDirty(undefined, true));
    }
  }

  private onCommandExecuted(e: any) {
    if (this.filling) return; // a loaded worksheet takes its place: not an edit
    // The Admin moved, resized or deleted a picture (or undid / redid that): store it. Changes Univer makes itself because rows or columns
    // moved carry a `reference` and are skipped: the picture follows its cell on the server through the cell's id.
    if (this.picturesEditable && e?.id === 'sheet.mutation.set-drawing-apply' && (e.params?.type === 1 || e.params?.type === 2) && !e.params?.reference) {
      clearTimeout(this.pictureTimer);
      this.pictureTimer = setTimeout(() => void this.syncPictures(), 600);
    }
    // The facade's SelectionChanged event is not delivered reliably for every selection change
    // (e.g. the first click after load), so the underlying operation is observed as well.
    if (e?.id === 'sheet.operation.set-selections') {
      this.reportSelection();
      this.scheduleGuides();
      return;
    }
    if (e?.id === 'univer.command.undo' || e?.id === 'univer.command.redo') {
      clearTimeout(this.undoTimer);
      this.undoTimer = setTimeout(() => (this.undoRunning = false), 50);
      return;
    }
    // 2 = MUTATION: anything that changes the document. Selection, scrolling and zoom are operations.
    if (e?.type !== 2) return;
    if (this.rowFilterBusy) return; // hiding/showing rows for the filter box is a view change, never an edit
    // The cell editor (opened just by moving onto a cell) reports its own text-editor mutations: not a change to the sheet. A typed edit
    // counts when it is committed (sheet.mutation.set-range-values).
    if (String(e.id).startsWith('doc.')) return;
    if (/frozen|freeze|insert-(row|col)|remove-(row|col)|move-(rows|cols)/i.test(String(e.id))) setTimeout(() => !this.destroyed && this.paintTouched(), 80);
    // Row heights always follow the content: a drag on a row border, or a column width change, is answered by fitting again.
    // (Not when our own row fit made the change: every fit used to start the next one, 13 to 30 passes for one sheet.)
    const ownFit = this.fitting || this.shrinkingRows;
    if (!ownFit && /set-worksheet-row-height|set-worksheet-col-width/.test(String(e.id))) this.scheduleAutofit(e.params?.subUnitId ?? this.activeSheetId());
    // ...and so is any change to what the cells hold or how they look (typing, paste, clear, undo/redo, wrap, font, merge, row/column changes).
    if (ownFit) {
      // nothing to fit again: this change was made by the fit itself
    } else if (e.id === 'sheet.mutation.set-range-values' && e.params?.cellValue && !this.applyingStyle) {
      // Typing or pasting only changes the rows that were touched: fit just those, not the whole sheet.
      const rows = Object.keys(e.params.cellValue).map(Number).filter((n) => Number.isFinite(n));
      if (rows.length && this.editNeedsFit(e.params?.subUnitId ?? this.activeSheetId(), e.params.cellValue)) this.scheduleAutofit(e.params?.subUnitId ?? this.activeSheetId(), Math.min(...rows), Math.max(...rows));
    } else if (!this.applyingStyle && /set-range-values|clear-selection|delete-range|insert-(row|col|range)|remove-(row|col)|move-(rows|cols|range)|set-style|set-text-wrap|merge|set-(bold|italic|underline|strike|font)|numfmt/i.test(String(e.id))) this.scheduleAutofit(e.params?.subUnitId ?? this.activeSheetId());
    if (/row-auto-height|row-is-auto-height|set-worksheet-row-height/.test(String(e.id))) return; // sizes are display only, never an edit
    if (this.o.mode === 'admin' && /insert-col|remove-col|delete-range-move-left|insert-range-move-right|move-cols|set-worksheet-col/.test(String(e.id))) this.scheduleHeaders(e.params?.subUnitId ?? this.activeSheetId());
    if (Date.now() < this.settleUntil) return; // load-time mutations are not user edits
    if (this.applyingValidation || this.applyingStyle) return;
    // The same for a worksheet that was loaded a moment ago, except for values the user enters in it.
    const settles = this.settling.get(e.params?.subUnitId);
    if (settles !== undefined) {
      if (Date.now() >= settles) this.settling.delete(e.params.subUnitId);
      else if (e.id !== 'sheet.mutation.set-range-values' || e.options?.onlyLocal || e.options?.fromFormula) return;
    }
    // Undo / redo put back what was there, styling included: tidying it again would push new entries on the stack and undo would never get further.
    if (e.id === 'sheet.mutation.set-range-values' && !this.undoRunning) {
      this.normaliseFont(e.params);
      this.styleOkWords(e.params);
    }
    if (this.o.reviewCells && e.id === 'sheet.mutation.set-range-values') {
      const sid = e.params?.subUnitId ?? this.activeSheetId();
      for (const [rk, rowData] of Object.entries((e.params?.cellValue ?? {}) as Record<string, Record<string, any>>)) {
        for (const [ck, cell] of Object.entries(rowData ?? {})) {
          if (!cell || (!('v' in cell) && !cell.p)) continue; // style-only changes (our own colouring) carry no value
          const r = Number(rk);
          const c = Number(ck);
          if (!this.o.reviewCells.isEditable(sid, r, c)) continue;
          const v = cell.v ?? richText(cell.p); // the editor sometimes hands typed text over as formatted text
          this.o.reviewCells.onCommit(sid, r, c, v === null || v === undefined || String(v).trim() === '' ? null : String(v));
        }
      }
      return;
    }
    if (this.o.mode === 'vendor' && !this.canEditAnything()) return;
    const sheetId = e.params?.subUnitId ?? this.activeSheetId();
    if (typeof e.id === 'string' && /formula|calculation|selection|scroll/i.test(e.id) && !/set-range-values/.test(e.id)) return;
    this.markDirty(sheetId, false);
  }

  /** Colours one cell (the comparison view recolours a review cell after it was saved). */
  setCellFill(sheetId: string, r: number, c: number, hex: string) {
    try {
      const cell = this.fSheet(sheetId)?.getRange(r, c);
      cell?.setBackground(hex);
      cell?.setFontColor(TEXT_ON_FILL);
    } catch {
      /* the sheet is not rendered yet; the next load paints it */
    }
  }

  /** Anything added or changed (typed, pasted, formatted) is Calibri 9, whatever font or size it arrived with. */
  private normaliseFont(params: any) {
    const sid = params?.subUnitId ?? this.activeSheetId();
    const fs = this.fSheet(sid);
    if (!fs) return;
    this.applyingStyle = true;
    try {
      for (const [rk, rowData] of Object.entries((params?.cellValue ?? {}) as Record<string, Record<string, any>>)) {
        for (const ck of Object.keys(rowData ?? {})) {
          const range = fs.getRange(Number(rk), Number(ck));
          if (range.getFontFamily?.() !== SHEET_FONT) range.setFontFamily(SHEET_FONT);
          if (range.getFontSize?.() !== SHEET_FONT_SIZE) range.setFontSize(SHEET_FONT_SIZE);
        }
      }
    } catch {
      /* cosmetic; never block an edit */
    } finally {
      this.applyingStyle = false;
    }
  }

  /** Typed values: "Point closed" turns light green and centred; anything else loses that green again. */
  private styleOkWords(params: any) {
    const sid = params?.subUnitId ?? this.activeSheetId();
    const fs = this.fSheet(sid);
    if (!fs) return;
    this.applyingStyle = true;
    try {
      for (const [rk, rowData] of Object.entries((params?.cellValue ?? {}) as Record<string, Record<string, any>>)) {
        for (const [ck, cell] of Object.entries(rowData ?? {})) {
          if (!cell || !('v' in cell || cell.p)) continue;
          // The heading of an added Admin / vendor column (title and "dt: date") keeps its fill, bold and colour when its text is edited,
          // for example when the date is changed.
          const headMeta = this.sheetData(sid).columnData?.[Number(ck)]?.custom as { adminReview?: boolean; vendorComment?: boolean } | undefined;
          if ((headMeta?.adminReview || headMeta?.vendorComment) && Number(rk) < Math.max(1, this.sheetData(sid).freeze?.ySplit ?? 0)) continue;
          const range = fs.getRange(Number(rk), Number(ck));
          // ")P" typed in a cell becomes "Point closed" (then coloured and centred like any other "Point closed").
          const typed = typeof cell.v === 'string' ? cell.v : typeof cell.p?.body?.dataStream === 'string' ? String(cell.p.body.dataStream).replace(/\r\n$/, '') : undefined;
          if (isOkShorthand(typed)) {
            range.setValue(OK_TEXT);
            cell.v = OK_TEXT;
            delete cell.p;
          }
          // Anything typed or pasted is plain text: never bold, italic, underlined or struck through. An edit made in a
          // formatted cell comes back as rich text that carries the old formatting, so it is rewritten as plain text.
          const runs: any[] = cell.p?.body?.textRuns ?? [];
          if (runs.some((tr) => tr?.ts && ((tr.ts.ff && tr.ts.ff !== SHEET_FONT) || (tr.ts.fs && tr.ts.fs !== SHEET_FONT_SIZE) || tr.ts.bl || tr.ts.it || tr.ts.ul?.s || tr.ts.st?.s))) {
            const text = String(cell.p.body.dataStream ?? '').replace(/\r\n$/, '').replace(/\r\n|\r/g, '\n');
            range.setValue(text);
            cell.v = text;
          }
          // Each of these is a command on the undo stack: only run them when the cell really carries that formatting.
          const st = this.rawStyle(sid, Number(rk), Number(ck));
          if (cell.v === undefined || (typeof cell.v === 'string' && cell.v !== '')) {
            if (st?.bl) range.setFontWeight('normal');
            if (st?.it) range.setFontStyle('normal');
            if (st?.ul?.s || st?.st?.s) range.setFontLine('none');
          }
          const colMeta = this.sheetData(sid).columnData?.[Number(ck)]?.custom as { adminReview?: boolean; vendorComment?: boolean } | undefined;
          // What the cell says now: typed text (also when the edit came back as rich text) or the value; ")P" already became "Point closed".
          const val = isOkShorthand(typed) ? OK_TEXT : (typed ?? cell.v);
          const added = !!(colMeta?.adminReview || colMeta?.vendorComment);
          const ruleKey = `${this.states.get(sid)?.dbId ?? sid}|${rk}|${ck}`;
          if (isOkWord(val)) {
            this.ruleCentred.add(ruleKey);
            // "Point closed" is light green and centred wherever it is, typed or entered with the shortcut.
            if (!sameColour(range.getBackground?.(), OK_BG)) range.setBackground(OK_BG);
            if (!sameColour(this.rawStyle(sid, Number(rk), Number(ck))?.cl?.rgb, TEXT_ON_FILL)) range.setFontColor(TEXT_ON_FILL);
            if (range.getHorizontalAlignment?.() !== 'center') range.setHorizontalAlignment('center');
            if (range.getVerticalAlignment?.() !== 'middle') range.setVerticalAlignment('middle');
          } else if (added) {
            // An added Admin / vendor column: white until something is written, then the Config colour (the same in every view).
            const has = val !== undefined && val !== null && val !== '';
            const wantBg = has && !((this.o.mode !== 'vendor' || this.o.adminView) && this.hideAdminTints) && !(colMeta?.vendorComment && this.o.mode === 'vendor' && !this.o.adminView && this.hideVendorTints) && !(colMeta?.adminReview && this.o.mode === 'vendor' && !this.o.adminView && this.hideAdminColumnTint) ? (colMeta?.adminReview ? this.adminColour : this.vendorColour) : '#ffffff';
            if (!sameColour(range.getBackground?.(), wantBg)) range.setBackground(wantBg);
            if (!sameColour(this.rawStyle(sid, Number(rk), Number(ck))?.cl?.rgb, TEXT_ON_FILL)) range.setFontColor(TEXT_ON_FILL);
          } else if (String(range.getBackground?.() ?? '').toLowerCase() === OK_BG) range.setBackground('#ffffff');
          // A text listed in Config ("Noted", "Agreed", ...) is centred as soon as it is entered.
          if (!isOkWord(val) && isCenterText(val, this.centerWords)) {
            this.ruleCentred.add(ruleKey);
            if (range.getHorizontalAlignment?.() !== 'center') range.setHorizontalAlignment('center');
            if (range.getVerticalAlignment?.() !== 'middle') range.setVerticalAlignment('middle');
          } else if (!isOkWord(val) && this.ruleCentred.delete(ruleKey)) {
            // Any other text (also "Noted" with something added to it) is formatted by the Config rule: only the listed texts are centred.
            if (range.getHorizontalAlignment?.() === 'center') range.setHorizontalAlignment('left');
          }
        }
      }
    } catch {
      /* styling is cosmetic; never block an edit */
    } finally {
      this.applyingStyle = false;
    }
  }

  private canEditAnything() {
    return this.phase !== 'readonly';
  }

  markDirty(sheetId?: string, sheetList = false, urgent = false) {
    if (this.halted || this.phase === 'readonly') return;
    const ids: string[] = [];
    if (sheetId) {
      const key = this.idMap.get(sheetId) ?? sheetId;
      const s = this.states.get(key);
      if (s) {
        s.dirty = true;
        ids.push(key);
      } else if (this.o.mode === 'admin') sheetList = true; // a sheet we have not met yet
    } else if (!sheetList) {
      for (const [id, s] of this.states) {
        s.dirty = true;
        ids.push(id);
      }
    }
    if (sheetList) this.sheetListDirty = true;
    if (!this.burstStartedAt) this.burstStartedAt = performance.now();
    this.setPhase('dirty');
    this.scheduleLocal(ids);
    // Sheet tabs (create/rename/archive/reorder) are not part of a local draft, so they are sent promptly.
    this.scheduleSync(urgent || sheetList);
  }
  private sheetListDirty = false;
  /** Mutations during the first moments after the documents are opened come from loading, not from the user. */
  private settleUntil = 0;

  /** Step 1: write the change to this device within a fraction of a second (at most every 2 s while typing continues). */
  private scheduleLocal(ids: string[]) {
    for (const id of ids) this.pendingLocal.add(id);
    if (this.localTimer) clearTimeout(this.localTimer);
    const now = Date.now();
    if (!this.localFirstAt) this.localFirstAt = now;
    const wait = now - this.localFirstAt >= 2000 ? 0 : this.cfg.localMs;
    this.localTimer = setTimeout(() => void this.persistLocal(), wait);
  }

  /** Step 2: send to the database after a quiet period, and in any case no later than maxMs after the first unsynced change. */
  private scheduleSync(urgent: boolean) {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    const idle = urgent || !this.localOk || !this.store.durable || !this.o.userId ? 1500 : this.cfg.idleMs;
    this.idleTimer = setTimeout(() => void this.flush(), idle);
    if (!this.maxTimer) {
      this.maxTimer = setTimeout(() => {
        this.maxTimer = undefined;
        void this.flush();
      }, this.cfg.maxMs);
    }
  }

  /** Writes the pending diff of each changed sheet to IndexedDB (and removes the record when nothing is pending). */
  private async persistLocal(): Promise<void> {
    this.localFirstAt = 0;
    const ids = [...this.pendingLocal];
    this.pendingLocal.clear();
    if (!ids.length || this.destroyed || !this.o.userId) return;
    const started = this.burstStartedAt || performance.now();
    try {
      for (const id of ids) {
        const s = this.states.get(id);
        if (!s) continue;
        const key = this.draftKey(s.dbId);
        if (this.o.mode === 'admin') {
          this.stampIds(id);
          const snap = this.snapshotApi();
          const plan = planSave(snap.sheets[id] as USheet, snap.styles, s.baseline, s.revision, this.sizeFix(id));
          this.noteChangedCells(id, this.changedPositions(id, s));
          if (plan.hasChanges) await this.store.put({ key, userId: this.o.userId, mode: 'admin', sheetId: s.dbId, baseRevision: s.revision, savedAt: Date.now(), payload: plan.input });
          else await this.store.delete(key);
        } else {
          const read = this.collectVendorEdits(id, s);
          const edits = read.edits;
          this.noteChangedCells(id, this.changedPositions(id, s, read));
          if (edits.length) await this.store.put({ key, userId: this.o.userId, mode: 'vendor', sheetId: s.dbId, baseRevision: 0, savedAt: Date.now(), payload: edits });
          else await this.store.delete(key);
        }
      }
      this.localOk = true;
      this.burstStartedAt = 0;
      push(this.metrics.localPersistMs, performance.now() - started);
      if (this.phase === 'dirty' && !this.flushing && !this.sheetListDirty) {
        this.setPhase('local', navigator.onLine === false ? 'Offline: your changes are saved on this device and will sync when you reconnect.' : undefined);
      }
    } catch {
      // No durable local copy (private mode, quota, blocked): fall back to syncing quickly, and say so.
      this.localOk = false;
      this.scheduleSync(true);
      this.setPhase('dirty', 'Could not save on this device; sending to the server now.');
    }
  }

  // ================================================================ visual aids (drawn over the grid: never part of the data)
  private guideDisposers: { dispose(): void }[] = [];
  private guideTimer: ReturnType<typeof setTimeout> | undefined;
  /** Changed cells per sheet as `${rowId}|${columnId}` (stable across reordering); persisted per user and sheet. */
  private touched = new Map<string, Set<string>>();
  private renderedAt: number | null = null;
  private steadyAt: number | null = null;
  private stageWaiters: { stage: 2 | 3; done: () => void }[] = [];
  /** Resolves true when the grid has been drawn (2) / is fully ready (3), false after `ms` without that. */
  whenStage(stage: 2 | 3, ms: number): Promise<boolean> {
    if ((stage === 2 ? this.renderedAt : this.steadyAt) !== null) return Promise.resolve(true);
    return new Promise((resolve) => {
      const w = {
        stage,
        done: () => {
          clearTimeout(timer);
          this.stageWaiters = this.stageWaiters.filter((x) => x !== w);
          resolve(true);
        },
      };
      const timer = setTimeout(() => {
        this.stageWaiters = this.stageWaiters.filter((x) => x !== w);
        resolve(false);
      }, ms);
      this.stageWaiters.push(w);
    });
  }
  /** Seconds since the link was pressed at which the grid was drawn / became ready (null = not yet), and what the row fitting cost. */
  loadTimes() {
    const passes = this.fitLog.length;
    return {
      rendered: this.renderedAt === null ? null : secondsAt(this.renderedAt),
      steady: this.steadyAt === null ? null : secondsAt(this.steadyAt),
      fitPasses: passes,
      fitTotalMs: this.fitLog.reduce((n, x) => n + x, 0),
      fitMaxMs: passes ? Math.max(...this.fitLog) : 0,
      fitParts: { ...this.fitParts },
    };
  }
  /** Duration (ms) of every row-fitting pass, for the load-time log. */
  private fitLog: number[] = [];
  /** Where the row fitting spends its time (ms, all passes together) and how many rows the largest pass covered. */
  private fitParts = { auto: 0, merged: 0, tighten: 0, rows: 0, sheetRows: 0, changes: 0, readMs: 0, setMs: 0, shortened: 0 };
  /** The frozen-area overlays (redrawn only when the frozen area or the sheet size changes). */
  private tintInfo: { sheet: string; cells: number; rects: number; drawn: number; ms: number } | null = null;
  /** Tinted cells on the sheet last painted, how many rectangles they became, and how long drawing the new ones took (ms). */
  tintStats() {
    return this.tintInfo;
  }
  private touchedDisposers: { dispose(): void }[] = [];
  private touchedStaticSig = '';
  private marksId: any;
  private marks: any;
  private frozenLinesTimer: ReturnType<typeof setTimeout> | undefined;
  /**
   * Univer removes every highlight shape, ours included, when a cell is copied or its editor opens or closes. The bold lines of the frozen
   * area and the tint of the active row and column are such shapes: they are drawn again right after. (Univer's service exists only once
   * the grid is drawn, so this is set up together with the first of them.)
   */
  private keepShapes() {
    if (this.marks) return;
    try {
      const marks = (this.univer as any).__getInjector().get(this.marksId);
      this.marks = marks;
      const removeAll = marks.removeAllShapes.bind(marks);
      marks.removeAllShapes = () => {
        removeAll();
        if (this.destroyed) return;
        if (this.guideKey) {
          this.guideKey = '';
          this.scheduleGuides();
        }
        if (!this.touchedDisposers.length) return;
        this.touchedStaticSig = '';
        clearTimeout(this.frozenLinesTimer);
        this.frozenLinesTimer = setTimeout(() => this.paintTouched(), 0);
      };
    } catch (err) {
      if (import.meta.env.DEV) console.error('highlights are not kept', err);
    }
  }
  private touchedSheet = '';
  /** A vendor (not the Admin looking at the vendor's workbook) sees only the master's yellow changes, not the tints of their own work. */
  private hideVendorTints = true;
  private hideAdminColumnTint = true;
  private hideAdminTints = false;
  /** The tints of changed cells are not drawn: for a vendor when Config says so, and for the Admin when Config says so. */
  /** For the load-time log: who is looking (a vendor, or the Admin) and whether the tints of changed cells are shown to them. */
  tintMode(): { view: 'admin' | 'vendor'; tints: 'on' | 'off' } {
    return { view: this.o.mode === 'vendor' && !this.o.adminView ? 'vendor' : 'admin', tints: this.vendorTintsHidden() ? 'off' : 'on' };
  }
  private vendorTintsHidden(): boolean {
    return this.o.mode === 'vendor' && !this.o.adminView ? this.hideVendorTints : this.hideAdminTints;
  }
  /** Draws the tints (see tint-layer.ts); null until the grid is there. */
  private tintLayer: TintLayer | null = null;
  private tintSig = '';
  private SheetExtension: any;
  private tintsReady(): TintLayer | null {
    if (this.tintLayer) return this.tintLayer;
    try {
      const layer = createTintLayer(this.SheetExtension);
      this.disposers.push(this.api.registerSheetMainExtension('bhq-workbook', layer));
      this.tintLayer = layer;
    } catch (err) {
      // The grid has not been drawn for the first time yet: paint as soon as it has.
      if (this.renderedAt === null) void this.whenStage(2, 30_000).then((drawn) => drawn && this.paintTouched());
      else if (import.meta.env.DEV) console.error('tint layer failed', err);
    }
    return this.tintLayer;
  }
  private touchedTimer: ReturnType<typeof setTimeout> | undefined;
  private static readonly MAX_TINTED = 5_000;

  /**
   * Freezes the rows above and including the active cell's row and/or the columns up to and including its column
   * (Univer's own menu only offers the first row / column). Stored with the sheet like any other freeze.
   */
  freezeTo(kind: 'row' | 'column' | 'cell' | 'none' | 'unrows' | 'uncolumns' | 'selrows' | 'selcolumns' | 'unselrows' | 'unselcolumns') {
    this.freezeToNow(kind);
    // Which columns count as "after the frozen columns" just changed.
    if (this.laterWidth !== null) setTimeout(() => !this.destroyed && this.setLaterColumnWidth(this.laterWidth, { silent: true }), 80);
  }
  private freezeToNow(kind: 'row' | 'column' | 'cell' | 'none' | 'unrows' | 'uncolumns' | 'selrows' | 'selcolumns' | 'unselrows' | 'unselcolumns') {
    try {
      const fSheet = this.wb.getActiveSheet();
      if (kind === 'selrows' || kind === 'selcolumns' || kind === 'unselrows' || kind === 'unselcolumns') {
        this.freezeSelection(fSheet, kind);
        return;
      }
      if (kind === 'none') {
        fSheet.setFrozenRows(0);
        fSheet.setFrozenColumns(0);
        this.o.onNotice('Freeze removed.');
        return;
      }
      if (kind === 'unrows') {
        fSheet.setFrozenRows(0);
        this.o.onNotice('Frozen rows removed. Frozen columns are unchanged.');
        return;
      }
      if (kind === 'uncolumns') {
        fSheet.setFrozenColumns(0);
        this.o.onNotice('Frozen columns removed. Frozen rows are unchanged.');
        return;
      }
      const cell = fSheet.getSelection()?.getCurrentCell?.();
      if (!cell) {
        this.o.onNotice('Select a cell first.');
        return;
      }
      if (kind !== 'column') fSheet.setFrozenRows(cell.actualRow + 1);
      if (kind !== 'row') fSheet.setFrozenColumns(cell.actualColumn + 1);
      this.o.onNotice(kind === 'row' ? `Frozen: rows 1 to ${cell.actualRow + 1}.` : kind === 'column' ? `Frozen: columns up to ${colLetters(cell.actualColumn)}.` : `Frozen: rows 1 to ${cell.actualRow + 1} and columns up to ${colLetters(cell.actualColumn)}.`);
    } catch (err) {
      if (import.meta.env.DEV) console.error('freeze failed', err);
      this.o.onNotice('Could not freeze here.');
    }
  }

  /**
   * Freeze / unfreeze the selected whole rows or columns. A frozen area always starts at the top-left corner of the
   * sheet, so "freeze selected rows 3-5" freezes rows 1-5, and "unfreeze selected row 3" leaves rows 1-2 frozen
   * and releases row 3 and everything below it that was frozen.
   */
  private freezeSelection(fSheet: any, kind: 'selrows' | 'selcolumns' | 'unselrows' | 'unselcolumns') {
    const list: any[] = fSheet.getSelection()?.getActiveRangeList?.() ?? [];
    if (!list.length) {
      this.o.onNotice('Select the rows or columns first (click their numbers or letters).');
      return;
    }
    const ranges = list.map((fr) => fr.getRange());
    const rows = kind === 'selrows' || kind === 'unselrows';
    const first = Math.min(...ranges.map((r) => (rows ? r.startRow : r.startColumn)));
    const last = Math.max(...ranges.map((r) => (rows ? r.endRow : r.endColumn)));
    const name = (i: number) => (rows ? `${i + 1}` : colLetters(i));
    const noun = rows ? 'row' : 'column';
    const frozen = rows ? fSheet.getFrozenRows?.() ?? 0 : fSheet.getFrozenColumns?.() ?? 0;
    if (kind === 'selrows' || kind === 'selcolumns') {
      if (last + 1 <= frozen) {
        this.o.onNotice(`The selected ${noun}s are already frozen.`);
        return;
      }
      if (rows) fSheet.setFrozenRows(last + 1);
      else fSheet.setFrozenColumns(last + 1);
      this.o.onNotice(first === 0 ? `Frozen: ${noun}s ${name(0)} to ${name(last)}.` : `Frozen: ${noun}s ${name(0)} to ${name(last)} (a frozen area always starts at the top-left, so ${noun}s above the selection are included).`);
      return;
    }
    if (first >= frozen) {
      this.o.onNotice(`The selected ${noun}${first === last ? '' : 's'} ${first === last ? 'is' : 'are'} not frozen.`);
      return;
    }
    if (rows) fSheet.setFrozenRows(first);
    else fSheet.setFrozenColumns(first);
    this.o.onNotice(first === 0 ? `Unfrozen all ${noun}s.` : `Unfrozen from ${noun} ${name(first)} onwards; ${first === 1 ? `${noun} ${name(0)} stays` : `${noun}s ${name(0)} to ${name(first - 1)} stay`} frozen.`);
  }

  // ================================================================ view-only sizes (compact view, own resizing)
  private compactOn = false;
  private compactApplied = new Map<string, { cols: Map<string, { orig: number; applied: number }>; rows: Map<string, { orig: number | null; applied: number }> }>();

  /**
   * Maps the sizes on screen back to the stored ones, so display-only resizing never reaches the saved layout.
   * Vendor mode (a vendor, or the Admin looking at a vendor's workbook): sizes are ALWAYS the loaded ones, so a user's own
   * resizing is only a view that disappears when the tab is closed or the workbook is submitted (it is reloaded).
   * Admin mode: only the compact view is display-only; sizes the Admin drags are the master's layout, as before.
   */
  private sizeFix(univerId: string): SizeFix | undefined {
    if (this.o.mode === 'vendor') {
      const s = this.states.get(univerId);
      if (!s) return undefined;
      const cols = new Map(s.baseline.columns.map((c) => [c.id, c.width]));
      const rows = new Map(s.baseline.rows.map((r) => [r.id, r.height]));
      return { col: (id, w) => cols.get(id) ?? w, row: (id, h) => (rows.has(id) ? (rows.get(id) ?? null) : h) };
    }
    const ap = this.compactApplied.get(univerId);
    if (!ap) return undefined;
    return {
      col: (id, w) => {
        const a = ap.cols.get(id);
        if (a && a.applied === w) return a.orig;
        // A width the Admin set by hand while the view is compact: store the width that this view shows as exactly that, so it
        // comes back unchanged the next time the workbook is opened.
        if (this.compactOn && w > COMPACT_MIN_WIDTH) {
          const o = Math.round(w / COMPACT_FACTOR);
          for (const cand of [o, o - 1, o + 1, o - 2, o + 2]) if (compactWidth(cand) === w) return cand;
        }
        return w;
      },
      row: (id, h) => {
        const a = ap.rows.get(id);
        return a && a.applied === (h ?? 24) ? a.orig : h;
      },
    };
  }

  /**
   * Row heights ALWAYS fit the content (wrapped text included); a height stored in the file or dragged by hand is ignored.
   * Display only: nothing here is saved.
   */
  private autofitTimers = new Map<string, ReturnType<typeof setTimeout>>();
  /** Rows waiting to be fitted per sheet; null = the whole sheet. */
  private autofitPending = new Map<string, { from: number; to: number } | null>();
  private scheduleAutofit(univerId: string, from?: number, to?: number) {
    if (this.shrinkingRows || this.fitting) {
      // never drop a request: try again in a moment, when the running fit is over
      setTimeout(() => !this.destroyed && this.scheduleAutofit(univerId, from, to), 120);
      return;
    }
    // A sheet that is not on screen cannot be fitted (nothing is drawn); it is fitted when it is opened.
    if (!this.activeIs(univerId)) return;
    const had = this.autofitPending.has(univerId);
    const prev = this.autofitPending.get(univerId);
    if (from === undefined || to === undefined) this.autofitPending.set(univerId, null);
    else if (!had) this.autofitPending.set(univerId, { from, to });
    else if (prev) this.autofitPending.set(univerId, { from: Math.min(prev.from, from), to: Math.max(prev.to, to) });
    clearTimeout(this.autofitTimers.get(univerId));
    this.autofitTimers.set(
      univerId,
      setTimeout(() => {
        const range = this.autofitPending.get(univerId);
        this.autofitPending.delete(univerId);
        if (!this.destroyed) this.autofitRows(univerId, range?.from, range?.to);
      }, 60),
    );
  }
  /** Sheets whose row heights have been fitted once; a sheet is fitted only the first time it is shown. */
  private fitted = new Set<string>();
  private fitScheduled = new Set<string>();
  private fitSheetOnce(univerId: string) {
    if (!univerId || univerId === INDEX_SHEET_ID || this.fitted.has(univerId) || this.fitScheduled.has(univerId)) return;
    this.fitScheduled.add(univerId);
    const run = (last: boolean) => {
      if (this.destroyed) return;
      if (!this.activeIs(univerId)) {
        // switched away before it was drawn (a hidden sheet cannot be fitted): try again when it is shown
        if (last) this.fitScheduled.delete(univerId);
        return;
      }
      this.autofitRows(univerId);
      if (last) {
        this.fitted.add(univerId);
        this.fitScheduled.delete(univerId);
      }
    };
    // First the rows on screen (quick), then the whole sheet a moment later.
    setTimeout(() => {
      if (this.destroyed || !this.activeIs(univerId)) return;
      this.autofitRows(univerId, 0, 60);
    }, 0);
    // ONE whole-sheet fit, when the grid has been drawn, the fonts are loaded and at least 0.7 s have passed (the text can then be measured).
    // It used to run four times (view setting, 0.7 s, 4 s, fonts): on a big sheet each pass froze the page for seconds.
    void Promise.all([Promise.resolve((document as any).fonts?.ready).catch(() => undefined), this.whenStage(2, 8_000), new Promise((r) => setTimeout(r, 700))]).then(() => run(true));
    // Fonts and header dates can arrive after the first fit: fit the header rows (cheap) once more.
    for (const ms of [1800, 4000]) {
      setTimeout(() => {
        if (this.destroyed || !this.activeIs(univerId)) return;
        const head = Math.max(0, (this.sheetData(univerId) as any)?.freeze?.ySplit ?? 0);
        if (head > 0) this.autofitRows(univerId, 0, head - 1);
      }, ms);
    }
  }
  /**
   * Every time a sheet is shown (not only the first), the rows on screen and the header rows are fitted again, a moment later once more:
   * a fit made while the sheet was not drawn, or before fonts and widths settled, can leave a row cut off. Cheap: only the first rows.
   */
  private fitOnShow(univerId: string) {
    if (univerId === INDEX_SHEET_ID) return;
    // The first showing of a sheet is covered by fitSheetOnce (rows on screen, whole sheet, header rows).
    if (!univerId || this.fitScheduled.has(univerId)) return;
    for (const ms of [0, 300, 1200]) {
      setTimeout(() => {
        if (this.destroyed || !this.activeIs(univerId)) return;
        this.autofitRows(univerId, 0, 80);
      }, ms);
    }
  }
  private activeIs(univerId: string) {
    try {
      return this.activeSheetId() === univerId;
    } catch {
      return false;
    }
  }
  /** Compact view: rows that fit on one line (and empty rows) get a shorter height; wrapped rows keep their full height. */
  private shrinkingRows = false;
  private tightenRows(fSheet: any, n: number, first = 0) {
    this.shrinkingRows = true;
    try {
      // Every row that is shortened gets the same height, so the runs are collected and changed with ONE command
      // (one command per run cost 0.4 s each on a sheet with coloured comment columns).
      const runs: { startRow: number; endRow: number }[] = [];
      let start = -1;
      const flush = (end: number) => {
        if (start >= 0) {
          runs.push({ startRow: start, endRow: end - 1 });
          this.fitParts.shortened += end - start;
        }
        start = -1;
      };
      for (let r = first; r < n; r++) {
        const t = performance.now();
        const h = fSheet.getRowHeight(r);
        this.fitParts.readMs += performance.now() - t;
        if (h > COMPACT_ROW_HEIGHT && h <= SINGLE_LINE_MAX) {
          if (start < 0) start = r;
        } else flush(r);
      }
      flush(n);
      if (!runs.length) return;
      const t = performance.now();
      let done = false;
      try {
        const sheetId = fSheet.getSheetId();
        const lastCol = Math.max(0, (this.sheetData(sheetId)?.columnCount ?? 1) - 1);
        done = !!this.api.syncExecuteCommand('sheet.command.set-row-height', {
          unitId: this.wb.getId(),
          subUnitId: sheetId,
          ranges: runs.map((x) => ({ ...x, startColumn: 0, endColumn: lastCol })),
          value: COMPACT_ROW_HEIGHT,
        });
        this.fitParts.changes += 1;
      } catch {
        done = false;
      }
      // If the single command is refused for any reason, fall back to one change per run.
      if (!done) for (const x of runs) {
        fSheet.setRowHeightsForced(x.startRow, x.endRow - x.startRow + 1, COMPACT_ROW_HEIGHT);
        this.fitParts.changes += 1;
      }
      this.fitParts.setMs += performance.now() - t;
    } finally {
      this.shrinkingRows = false;
    }
  }
  /**
   * Univer's auto height ignores merged cells, so a long wrapped text in a merged cell would stay cut off. Rows holding a
   * one-row merge are given the height the text needs in the merged width (estimated from the character count, Calibri 9).
   */
  private fitMergedRows(univerId: string, fSheet: any, from = 0, to = Infinity) {
    const merges = (this.sheetData(univerId) as any)?.mergeData as { startRow: number; endRow: number; startColumn: number; endColumn: number }[] | undefined;
    if (!merges?.length) return;
    const need = new Map<number, number>();
    for (const m of merges) {
      if (m.startRow !== m.endRow) continue;
      if (m.startRow < from || m.startRow > to) continue;
      const text = String(fSheet.getRange(m.startRow, m.startColumn)?.getValue?.() ?? '');
      if (text.length < 8) continue;
      let width = 0;
      for (let c = m.startColumn; c <= m.endColumn; c++) width += fSheet.getColumnWidth(c) ?? 0;
      const per = Math.max(4, Math.floor((width - 10) / MERGED_CHAR_PX));
      const lines = text.split(/\r?\n/).reduce((a, line) => a + Math.max(1, Math.ceil(line.length / per)), 0);
      need.set(m.startRow, Math.max(need.get(m.startRow) ?? 0, lines * MERGED_LINE_PX + 6));
    }
    for (const [row, h] of need) if (h > (fSheet.getRowHeight(row) ?? 0)) fSheet.setRowHeightsForced(row, 1, Math.ceil(h));
  }
  private fitting = false;
  /**
   * A typed or pasted value only needs the row fitted again when it could change the row's height: it has a line break, rich text, may
   * not fit on one line of its column, or the row is taller than one line now (it may shrink). Short text in a one-line row skips the
   * two height changes (and the repaint each one costs).
   */
  private editNeedsFit(univerId: string, cellValue: Record<string, Record<string, any>>): boolean {
    try {
      const fs = this.fSheet(univerId);
      if (!fs) return true;
      for (const [rk, rowData] of Object.entries(cellValue ?? {})) {
        const r = Number(rk);
        if ((fs.getRowHeight(r) ?? 0) > SINGLE_LINE_MAX) return true;
        for (const [ck, cell] of Object.entries(rowData ?? {})) {
          if (!cell) continue;
          if (!('v' in cell) && !cell.p) continue;
          // The cell editor reports the typed text as rich text (v is null); it is turned into plain text right after, so measure the text.
          const typed = typeof cell.p?.body?.dataStream === 'string' ? String(cell.p.body.dataStream).replace(/\r\n$/, '') : undefined;
          const text = typed ?? (cell.v === null || cell.v === undefined ? '' : String(cell.v));
          if (/[\r\n]/.test(text)) return true;
          const width = fs.getColumnWidth(Number(ck)) ?? 0;
          if (text.length * MERGED_CHAR_PX > Math.max(0, width - 10) * 0.8) return true;
        }
      }
      return false;
    } catch {
      return true;
    }
  }
  /** Index of the last row that holds anything (-1 for an empty sheet). */
  private lastUsedRow(univerId: string): number {
    const cd = (this.sheetData(univerId) as any)?.cellData as Record<string, Record<string, unknown> | undefined> | undefined;
    let last = -1;
    for (const k in cd) {
      const r = Number(k);
      if (r > last && cd[k] && Object.keys(cd[k]!).length) last = r;
    }
    return last;
  }
  private autofitRows(univerId: string, from?: number, to?: number) {
    if (this.fitting) return;
    this.fitting = true;
    const fitStart = performance.now();
    try {
      const fSheet = this.fSheet(univerId);
      const n = this.sheetData(univerId)?.rowCount ?? 0;
      if (fSheet && n > 0) {
        const a = from === undefined ? 0 : Math.max(0, Math.min(from, n - 1));
        const b = to === undefined ? n - 1 : Math.max(a, Math.min(to, n - 1));
        // A whole-sheet fit only measures the rows that hold something; the empty rows below stay as they are.
        const fitTo = to === undefined ? Math.max(a, Math.min(b, this.lastUsedRow(univerId))) : b;
        const tA = performance.now();
        fSheet.setRowAutoHeight(a, fitTo - a + 1);
        const tB = performance.now();
        this.fitMergedRows(univerId, fSheet, a, fitTo);
        this.fitParts.auto += tB - tA;
        this.fitParts.merged += performance.now() - tB;
        this.fitParts.rows = Math.max(this.fitParts.rows, fitTo - a + 1);
        this.fitParts.sheetRows = n;
        // The header (frozen) rows are fitted on every pass, whatever range was asked for, so they never stay cut off.
        const head = Math.min(n, Math.max(0, (this.sheetData(univerId) as any)?.freeze?.ySplit ?? 0));
        if (head > 0 && a > 0) {
          fSheet.setRowAutoHeight(0, head);
          this.fitMergedRows(univerId, fSheet, 0, head - 1);
        }
        const tC = performance.now();
        if (this.compactOn) this.tightenRows(fSheet, b + 1, a);
        if (this.compactOn && head > 0 && a > 0) this.tightenRows(fSheet, head, 0);
        this.fitParts.tighten += performance.now() - tC;
      }
    } catch (err) {
      if (import.meta.env.DEV) console.error('autofit failed', err);
    } finally {
      this.fitting = false;
      if (this.fitLog.length < 300) this.fitLog.push(performance.now() - fitStart);
    }
  }

  /**
   * Compact view (the default): narrower columns to see more of the sheet. Row heights are not touched: they always fit the
   * content. Display only; nothing is saved. "Uncompact" brings the original widths back.
   */
  setCompact(on: boolean, opts: { silent?: boolean } = {}) {
    this.compactOn = on;
    this.fitted.clear();
    try {
      for (const id of this.states.keys()) {
        this.compactDone.add(id);
        this.applyCompact(id);
        // new widths can change how much text wraps: fit the open sheet now, the others when they are opened
        if (id === this.activeSheetId() && !opts.silent) this.autofitRows(id); // (the first view is fitted once, by fitSheetOnce)
      }
      if (!opts.silent) this.o.onNotice(on ? 'Compact view on. This only changes how the sheet is shown; nothing is saved.' : 'Uncompact: the original column widths are back.');
    } catch (err) {
      if (import.meta.env.DEV) console.error('compact failed', err);
      this.o.onNotice('Could not change the view.');
    }
  }
  isCompact() {
    return this.compactOn;
  }
  /** Sheets the current view setting (compact / own width) has been applied to. */
  private compactDone = new Set<string>();
  /**
   * Compact is the default view everywhere: a sheet that appeared after the view was set (a new tab, a sheet the first view did not reach)
   * gets it the first time it is shown. Sheets already handled are left alone, so a width dragged by hand is not compacted again.
   */
  private ensureCompact(univerId: string) {
    if (univerId === INDEX_SHEET_ID) return;
    if (this.compactDone.has(univerId) || (!this.compactOn && this.laterWidth === null)) return;
    this.compactDone.add(univerId);
    try {
      this.applyCompact(univerId);
    } catch (err) {
      if (import.meta.env.DEV) console.error('compact failed', err);
    }
  }

  /** Width (px) the user chose for every column after the frozen columns; null = none. Display only, like Compact. */
  private laterWidth: number | null = null;
  setLaterColumnWidth(px: number | null, opts: { apply?: boolean; silent?: boolean } = {}) {
    this.laterWidth = px === null ? null : Math.max(40, Math.min(800, Math.round(px)));
    this.fitted.clear();
    if (opts.apply === false) return;
    try {
      for (const id of this.states.keys()) {
        this.compactDone.add(id);
        this.applyCompact(id);
        // new widths can change how much text wraps: fit the open sheet now, the others when they are opened
        if (id === this.activeSheetId()) this.autofitRows(id);
      }
      if (!opts.silent) this.o.onNotice(px === null ? 'Column width after the frozen columns: back to automatic.' : `Columns after the frozen columns are now ${this.laterWidth} px wide. This only changes how the sheet is shown; nothing is saved.`);
    } catch (err) {
      if (import.meta.env.DEV) console.error('column width failed', err);
      this.o.onNotice('Could not change the column width.');
    }
  }

  /** Display widths: the user's width for the columns after the frozen ones, else the compact width, else the original. */
  private applyCompact(univerId: string) {
    const fSheet = this.fSheet(univerId);
    if (!fSheet) return;
    const data = this.sheetData(univerId);
    let ap = this.compactApplied.get(univerId);
    if (!this.compactOn && this.laterWidth === null) {
      if (!ap) return;
      for (const [i, c] of Object.entries(data.columnData ?? {})) {
        if (!c) continue;
        const a = c.custom?.id ? ap.cols.get(String(c.custom.id)) : undefined;
        if (a && Math.round(c.w ?? DEFAULT_COLUMN_WIDTH) === a.applied) fSheet.setColumnWidth(Number(i), a.orig);
      }
      this.compactApplied.delete(univerId);
      return;
    }
    if (!ap) this.compactApplied.set(univerId, (ap = { cols: new Map(), rows: new Map() }));
    const frozen = Math.max(0, data.freeze?.xSplit ?? 0);
    for (const [i, c] of Object.entries(data.columnData ?? {})) {
      if (!c) continue;
      const id = c.custom?.id ? String(c.custom.id) : '';
      if (!id) continue;
      const idx = Number(i);
      const cur = Math.round(c.w ?? DEFAULT_COLUMN_WIDTH);
      const was = ap.cols.get(id);
      if (was && was.applied !== cur) {
        // The user dragged this column since: that width stays, unless the width they set for the later columns applies to it.
        ap.cols.delete(id);
        if (this.o.mode === 'admin' || !(this.laterWidth !== null && idx >= frozen)) continue;
      }
      const orig = was && was.applied === cur ? was.orig : cur;
      let applied = orig;
      if (this.laterWidth !== null && idx >= frozen) applied = this.laterWidth;
      else if (this.compactOn) applied = compactWidth(orig);
      if (applied === orig) ap.cols.delete(id);
      else ap.cols.set(id, { orig, applied });
      if (applied !== cur) fSheet.setColumnWidth(idx, applied);
    }
  }

  /**
   * Admin: fills the selected cells / rows / columns with a pastel colour (null = clear the fill).
   * Only grid cells are painted; the column header bar (column names) is never touched.
   */
  fillSelection(color: string | null) {
    try {
      const fSheet = this.wb.getActiveSheet();
      const list = fSheet.getSelection()?.getActiveRangeList?.() ?? [];
      if (!list.length) {
        this.o.onNotice('Select cells, rows or columns first.');
        return;
      }
      const data = this.sheetData(this.activeSheetId());
      for (const fr of list) {
        const r = fr.getRange();
        const r1 = Math.max(0, r.startRow);
        const c1 = Math.max(0, r.startColumn);
        const r2 = Math.min(r.endRow, data.rowCount - 1);
        const c2 = Math.min(r.endColumn, data.columnCount - 1);
        if (r2 < r1 || c2 < c1) continue;
        const target = fSheet.getRange(r1, c1, r2 - r1 + 1, c2 - c1 + 1);
        target.setBackground(color ?? '');
        if (color) target.setFontColor(TEXT_ON_FILL); // a coloured cell always shows dark text, whatever colour the text had
      }
      if (color === null && this.o.mode === 'admin') {
        const id = fSheet.getSheetId();
        const spans = list.map((fr: any) => ({ ...fr.getRange() }));
        const n = this.dismissChangeMarks(id, spans);
        // The fill itself is saved a moment later and would tint the cells as "changed": clear that too.
        for (const delay of [700, 2500]) setTimeout(() => !this.destroyed && this.dismissChangeMarks(id, spans), delay);
        this.o.onNotice(n ? `Colour cleared, including the changed-cell tint on ${n} cell${n === 1 ? '' : 's'}.` : 'Colour cleared.');
        return;
      }
      this.o.onNotice(color ? 'Colour applied.' : 'Colour cleared.');
    } catch (err) {
      if (import.meta.env.DEV) console.error('fill failed', err);
      this.o.onNotice('Could not colour the selection.');
    }
  }

  /** Changed-cell tints the Admin has cleared: the cell's content at that moment, so only a NEW change tints it again. */
  private dismissed = new Map<string, Map<string, string | undefined>>();

  /** Admin only: removes the changed-cell tint from the selected cells. Returns how many were cleared. */
  private dismissChangeMarks(univerId: string, spans: { startRow: number; endRow: number; startColumn: number; endColumn: number }[]): number {
    const set = this.marksOf(univerId);
    if (!set.size) return 0;
    const data = this.sheetData(univerId);
    const rowIdx = new Map<string, number>();
    const colIdx = new Map<string, number>();
    for (const [i, r] of Object.entries(data.rowData ?? {})) if (r?.custom?.id) rowIdx.set(String(r.custom.id), Number(i));
    for (const [i, c] of Object.entries(data.columnData ?? {})) if (c?.custom?.id) colIdx.set(String(c.custom.id), Number(i));
    const snap = this.snapshotApi();
    const { snapshot } = readSheet(snap.sheets[univerId] as USheet, snap.styles, this.sizeFix(univerId), this.o.mode === 'vendor');
    let sup = this.dismissed.get(univerId);
    if (!sup) this.dismissed.set(univerId, (sup = new Map()));
    let cleared = 0;
    for (const key of [...set]) {
      const [rid, cid] = key.split('|') as [string, string];
      const r = rowIdx.get(rid);
      const c = colIdx.get(cid);
      if (r === undefined || c === undefined) continue;
      if (!spans.some((g) => r >= g.startRow && r <= g.endRow && c >= g.startColumn && c <= g.endColumn)) continue;
      set.delete(key);
      sup.set(key, snapshot.cellKeys.get(key));
      cleared++;
    }
    if (cleared) {
      const s = this.states.get(univerId);
      if (s && this.o.userId) saveMarks(this.draftKey(s.dbId), set);
      this.paintTouched();
    }
    return cleared;
  }

  /** True while setRowFilter hides or shows rows, so those view changes are not taken for edits. */
  private rowFilterBusy = false;
  /** Rows the filter hides now, per sheet: only the difference to the new filter is applied, and only for the sheet on screen at once. */
  private filterHidden = new Map<string, Set<number>>();
  private filterRun = 0;
  /** Puts the view back on the given sheet if filtering another sheet moved it. */
  private stayOn(sheetId: string) {
    try {
      if (this.activeSheetId() === sheetId) return;
      const back = (this.wb.getSheets() as any[]).find((x) => x.getSheetId() === sheetId);
      if (back) this.wb.setActiveSheet(back);
    } catch {
      /* the sheet is gone: nothing to go back to */
    }
  }
  /**
   * The "Filter within view" box: on every sheet of the workbook, rows (below the frozen header rows) with no cell that holds the
   * typed words are hidden. Words are ANDed, OR between words ORs them. An empty text shows every row again. Display only: nothing is
   * saved and no cell changes. The sheet on screen is done first, the others one after another (each in its own turn, so typing stays
   * smooth), and only rows whose state changes are touched. Returns how many rows match on the active sheet.
   */
  /** What the filter box holds: worksheets loaded later are filtered as soon as they open. */
  private filterText = '';
  setRowFilter(text: string): number {
    this.filterText = text;
    const parsed = parseSearch(text);
    const on = parsed.groups.some((g) => g.length > 0);
    const run = ++this.filterRun;
    const snap = this.snapshotApi();
    const active = this.activeSheetId();
    const start = active;
    const ids = (this.wb.getSheets() as any[]).map((fs) => fs.getSheetId() as string).filter((id) => id !== INDEX_SHEET_ID && !this.waiting.has(id));
    ids.sort((x, y) => (x === active ? -1 : y === active ? 1 : 0));
    const apply = (id: string): number => {
      const data = snap.sheets[id];
      const fs = this.fSheet(id);
      if (!data || !fs) return 0;
      const head = Math.max(0, data.freeze?.ySplit ?? 0);
      const total = data.rowCount ?? 0;
      const before = this.filterHidden.get(id) ?? new Set<number>();
      const hidden = new Set<number>();
      let matches = 0;
      for (let r = head; r < total; r++) {
        let hit = !on;
        if (on) {
          const row = data.cellData?.[r] as Record<string, { v?: unknown }> | undefined;
          if (row) {
            let hay = '';
            for (const c of Object.values(row)) if (c?.v !== undefined && c?.v !== null) hay += `${c.v} `;
            hit = hay.trim() !== '' && matchesSearch(parsed, hay);
          }
        }
        if (hit) matches++;
        else hidden.add(r);
      }
      const runs = (want: (r: number) => boolean, act: (start: number, n: number) => void) => {
        let start = -1;
        for (let r = head; r <= total; r++) {
          if (r < total && want(r)) {
            if (start < 0) start = r;
          } else if (start >= 0) {
            act(start, r - start);
            start = -1;
          }
        }
      };
      this.rowFilterBusy = true;
      try {
        runs((r) => before.has(r) && !hidden.has(r), (st, n) => fs.showRows(st, n));
        runs((r) => hidden.has(r) && !before.has(r), (st, n) => fs.hideRows(st, n));
      } catch (err) {
        if (import.meta.env.DEV) console.error('row filter failed', err);
      } finally {
        this.rowFilterBusy = false;
      }
      // The view stays on the sheet the search was started in, whichever sheet was just filtered.
      this.stayOn(start);
      this.filterHidden.set(id, hidden);
      this.scheduleGuides();
      return matches;
    };
    const first = ids[0] ? apply(ids[0]) : 0;
    const rest = ids.slice(1);
    const step = () => {
      const id = rest.shift();
      if (id === undefined || run !== this.filterRun || this.destroyed) return;
      apply(id);
      setTimeout(step, 0);
    };
    setTimeout(step, 0);
    return first;
  }

  /** Opens Univer's own find dialog (also Ctrl+F). */
  openSearch() {
    void this.api.executeCommand('ui.operation.open-find-dialog');
  }

  private scheduleGuides() {
    if (this.guideTimer) return;
    this.guideTimer = setTimeout(() => {
      this.guideTimer = undefined;
      this.paintGuides();
    }, 30);
  }

  /** The row and column of the active cell get a light tint; the cell itself a slightly stronger one. */
  private guideKey = '';
  private paintGuides() {
    if (this.destroyed) return;
    try {
      const fSheet = this.wb.getActiveSheet();
      const cell = fSheet.getSelection()?.getCurrentCell?.();
      const data0 = cell ? this.sheetData(fSheet.getSheetId()) : undefined;
      // Same cell on the same sheet as already drawn: nothing to do (each overlay costs the renderer a full pass).
      const key = cell && data0 ? `${fSheet.getSheetId()}|${cell.actualRow}|${cell.actualColumn}|${data0.rowCount}|${data0.columnCount}` : '';
      if (key && key === this.guideKey && this.guideDisposers.length) return;
      for (const d of this.guideDisposers) d.dispose();
      this.guideDisposers = [];
      this.guideKey = key;
      if (!cell) return;
      const data = this.sheetData(fSheet.getSheetId());
      // A filter that hides every row makes Univer select the row after the last one (until rows are shown again): nothing to highlight.
      if (cell.actualRow >= data.rowCount || cell.actualColumn >= data.columnCount) {
        this.guideKey = '';
        return;
      }
      const none = { stroke: 'rgba(0,0,0,0)', strokeWidth: 0 };
      const rowRange = fSheet.getRange(cell.actualRow, 0, 1, data.columnCount);
      const colRange = fSheet.getRange(0, cell.actualColumn, data.rowCount, 1);
      const cellRange = fSheet.getRange(cell.actualRow, cell.actualColumn, 1, 1);
      this.guideDisposers.push(rowRange.highlight({ ...none, fill: 'rgba(147, 197, 253, 0.16)' }));
      this.guideDisposers.push(colRange.highlight({ ...none, fill: 'rgba(147, 197, 253, 0.16)' }));
      this.guideDisposers.push(cellRange.highlight({ ...none, fill: 'rgba(129, 140, 248, 0.22)' }));
      this.keepShapes();
    } catch (err) {
      if (import.meta.env.DEV) console.error('guide paint failed', err);
    }
  }

  /** Remembers which cells differ from the last saved/loaded state (kept for the session) and tints them softly. */
  private marksOf(univerId: string): Set<string> {
    let set = this.touched.get(univerId);
    if (!set) {
      const s = this.states.get(univerId);
      set = s && this.o.userId ? loadMarks(this.draftKey(s.dbId)) : new Set<string>();
      this.touched.set(univerId, set);
    }
    return set;
  }

  private noteChangedCells(univerId: string, keys: string[]) {
    if (!keys.length) return;
    this.stampChanged(univerId, keys);
    const set = this.marksOf(univerId);
    let added = false;
    for (const k of keys) {
      if (set.has(k)) continue;
      set.add(k);
      added = true;
    }
    if (added) {
      const s = this.states.get(univerId);
      if (s && this.o.userId) saveMarks(this.draftKey(s.dbId), set);
    }
    if (this.touchedTimer) return;
    this.touchedTimer = setTimeout(() => {
      this.touchedTimer = undefined;
      this.paintTouched();
    }, 300);
  }

  /** Per sheet: cells the Admin changed in the master after allotment, and the colour for this vendor's own changes. */
  private extras = new Map<string, { changed: Set<string>; edited: Set<string>; colour: string | undefined; plain: boolean; plainHeaders: boolean }>();
  private showChanges = true;
  /** Admin only: show or hide every change highlight (master changes and edited-cell tints). Frozen-area shading stays. */
  setShowChanges(on: boolean) {
    this.showChanges = on;
    this.paintTouched();
  }
  isShowingChanges() {
    return this.showChanges;
  }

  /**
   * View-only overlays (never saved): light-yellow frozen area with a bold boundary line, bright-yellow cells changed in
   * the master after allotment, and a soft tint on cells changed in this session (vendor colour chosen by the Admin,
   * light red for anyone else).
   */
  private paintTouched() {
    if (this.destroyed) return;
    try {
      const fSheet = this.wb.getActiveSheet();
      const id = fSheet.getSheetId();
      if (id === INDEX_SHEET_ID) return;
      const data = this.sheetData(id);
      if (id !== this.touchedSheet) {
        for (const d of this.touchedDisposers) d.dispose();
        this.touchedDisposers = [];
        this.touchedStaticSig = '';
        this.touchedSheet = id;
      }
      const frozenRows = Math.max(0, data.freeze?.ySplit ?? 0);
      const frozenCols = Math.max(0, data.freeze?.xSplit ?? 0);
      const bold = { stroke: '#1f2937', strokeWidth: 3 };
      // plain: the document colours its frozen cells itself (comparison view), so only the bold boundary lines are drawn.
      const shade = 'rgba(0, 0, 0, 0)'; // the frozen part has no colour of its own; only the bold boundary lines are drawn
      const sig = `${frozenRows}|${frozenCols}|${data.rowCount}|${data.columnCount}`;
      if (sig !== this.touchedStaticSig) {
        for (const d of this.touchedDisposers) d.dispose();
        this.touchedDisposers = [];
        this.touchedStaticSig = sig;
        if (frozenRows > 0) this.touchedDisposers.push(fSheet.getRange(0, 0, frozenRows, Math.max(1, data.columnCount)).highlight({ ...bold, fill: shade }));
        if (frozenCols > 0) this.touchedDisposers.push(fSheet.getRange(0, 0, Math.max(1, data.rowCount), frozenCols).highlight({ ...bold, fill: shade }));
        if (this.touchedDisposers.length) this.keepShapes();
      }
      const wantCells: Tint[] = [];
      if (this.showChanges || this.o.mode !== 'admin') {
        const rowIdx = new Map<string, number>();
        const colIdx = new Map<string, number>();
        for (const [i, r] of Object.entries(data.rowData ?? {})) if (r?.custom?.id) rowIdx.set(String(r.custom.id), Number(i));
        for (const [i, c] of Object.entries(data.columnData ?? {})) if (c?.custom?.id) colIdx.set(String(c.custom.id), Number(i));
        let n = 0;
        const extra = this.extras.get(id);
        const okWord = (r: number, c: number) => isOkWord(fSheet.getRange(r, c, 1, 1).getValue());
        for (const key of extra?.changed ?? []) {
          const [rid, cid] = key.split('|') as [string, string];
          const r = rowIdx.get(rid);
          const c = colIdx.get(cid);
          if (r === undefined || c === undefined) continue;
          if (okWord(r, c)) continue; // light-green words keep their own colour
          if (n++ >= SheetController.MAX_TINTED) break;
          wantCells.push({ r, c, fill: readableTint('#ffee00', 0.7) });
        }
        const vendorView = this.vendorTintsHidden();
        // The Admin sees what the vendor wrote since the last decision, in the vendor's colour (server-side, so it shows on any device).
        const vendorTint = readableTint(extra?.colour ?? DEFAULT_VENDOR_CHANGE_COLOUR, 0.85);
        for (const key of vendorView ? [] : (extra?.edited ?? [])) {
          const [rid, cid] = key.split('|') as [string, string];
          const r = rowIdx.get(rid);
          const c = colIdx.get(cid);
          if (r === undefined || c === undefined) continue;
          if (okWord(r, c)) continue;
          if (n++ >= SheetController.MAX_TINTED * 2) break;
          wantCells.push({ r, c, fill: vendorTint });
        }
        const set = this.marksOf(id);
        const own = readableTint(this.o.mode === 'vendor' ? (extra?.colour ?? DEFAULT_VENDOR_CHANGE_COLOUR) : OTHER_CHANGE_COLOUR, 0.85);
        for (const key of vendorView ? [] : set) {
          const [rid, cid] = key.split('|') as [string, string];
          const r = rowIdx.get(rid);
          const c = colIdx.get(cid);
          if (r === undefined || c === undefined) continue; // row or column no longer here
          if (okWord(r, c)) continue;
          if (n++ >= SheetController.MAX_TINTED * 2) break;
          wantCells.push({ r, c, fill: own });
        }
      }
      const layer = this.tintsReady();
      if (!layer) return;
      const t0 = performance.now();
      const shown = `${id};${wantCells.map((x) => `${x.r},${x.c},${x.fill}`).join(';')}`;
      const redraw = shown !== this.tintSig;
      this.tintSig = shown;
      if (redraw) layer.show(id, wantCells);
      // For the Admin's "Loaded in" details: how many cells are tinted on this sheet, as how many rectangles, and what preparing them cost.
      this.tintInfo = { sheet: id, cells: wantCells.length, rects: wantCells.length, drawn: redraw ? wantCells.length : 0, ms: Math.round(performance.now() - t0) };
    } catch (err) {
      if (import.meta.env.DEV) console.error('change tint failed', err);
    }
  }

  private changedPositions(univerId: string, s: SheetState, already?: { snapshot: Snapshot; cells: { r: number; c: number; key: string }[] }): string[] {
    const snap = this.snapshotApi();
    const { snapshot, cells } = already ?? readSheet(snap.sheets[univerId] as USheet, snap.styles, this.sizeFix(univerId), this.o.mode === 'vendor');
    const out: string[] = [];
    const sup = this.dismissed.get(univerId);
    for (const c of cells) {
      // Only a change of the text itself (added, deleted, edited) tints a cell; font, size, colour etc. do not.
      if (contentOf(s.baseline.cellKeys.get(c.key)) === contentOf(snapshot.cellKeys.get(c.key))) continue;
      if (sup?.has(c.key) && contentOf(sup.get(c.key)) === contentOf(snapshot.cellKeys.get(c.key))) continue;
      const rid = snapshot.rows[c.r]?.id;
      const cid = snapshot.columns[c.c]?.id;
      if (rid && cid) out.push(`${rid}|${cid}`);
    }
    return out;
  }

  private wantSelection = false;
  /** The selection is only reported while something (the settings panel) displays it. */
  setSelectionReporting(on: boolean) {
    this.wantSelection = on;
    if (on) this.reportSelection();
  }

  private reportSelection() {
    if (!this.wantSelection) return;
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
  private lastShown = '';
  private setPhase(phase: SavePhase, message?: string) {
    this.phase = phase;
    // Typing fires this for every keystroke; the UI only needs to hear about real changes.
    const shown = `${phase}|${message ?? ''}`;
    if (shown === this.lastShown && phase !== 'saved') return;
    this.lastShown = shown;
    this.o.onState({ phase, ...(message ? { message } : {}), ...(phase === 'saved' ? { savedAt: new Date() } : {}) });
  }

  hasUnsavedChanges() {
    return this.phase === 'dirty' || this.phase === 'local' || this.phase === 'saving' || this.phase === 'error' || this.phase === 'conflict';
  }

  /** True when the last sync failed (as opposed to one that is merely still running). */
  syncFailed() {
    return this.phase === 'error' || this.phase === 'conflict';
  }

  /** Syncs everything that changed. Safe to call repeatedly; overlapping calls are merged. */
  async flush(opts: SyncOptions = {}): Promise<void> {
    for (const t of [this.idleTimer, this.retryTimer]) if (t) clearTimeout(t);
    this.idleTimer = this.retryTimer = undefined;
    if (this.halted || this.phase === 'readonly') return;
    if (this.destroyed && !opts.keepalive) return;
    if (this.flushing) {
      this.rerun = true;
      return;
    }
    const pending = this.sheetListDirty || [...this.states.values()].some((s) => s.dirty);
    if (!pending && this.phase !== 'error') return;
    if (navigator.onLine === false) {
      this.setPhase('local', 'Offline: your changes are saved on this device and will sync when you reconnect.');
      return;
    }
    // Make sure what is about to be sent is also on this device first.
    if (this.localTimer) {
      clearTimeout(this.localTimer);
      await this.persistLocal();
    }
    this.flushing = true;
    try {
      do {
        this.rerun = false;
        this.setPhase('saving');
        if (this.needAll) await this.loadAllWaiting();
        if (this.o.mode === 'admin') {
          await this.syncSheetList();
          for (const [univerId, s] of this.states) if (s.dirty) await this.saveAdminSheet(univerId, s, opts);
        } else {
          for (const [univerId, s] of this.states) if (s.dirty) await this.saveVendorSheet(univerId, s, opts);
        }
      } while (this.rerun);
      this.retryCount = 0;
      if (this.maxTimer) clearTimeout(this.maxTimer);
      this.maxTimer = undefined;
      this.burstStartedAt = 0;
      // Drafts are removed only for what actually reached the server; anything typed meanwhile stays on this device.
      for (const id of this.states.keys()) this.pendingLocal.add(id);
      await this.persistLocal();
      this.setPhase(this.states.size && [...this.states.values()].some((s) => s.dirty) ? 'local' : 'saved');
    } catch (err: any) {
      this.metrics.failures++;
      if (err?.status === 409 && this.o.mode === 'admin') {
        this.halted = true;
        this.setPhase('conflict', 'This worksheet was changed somewhere else. Reload to continue. Your edits stay on this device and are offered back only if the sheet is unchanged.');
      } else if (this.o.mode === 'vendor' && [403, 404, 409, 422].includes(err?.status)) {
        this.halted = true;
        this.setPhase('conflict', `${err.message ?? 'A change was rejected.'} Reload to see the current state.`);
      } else {
        // Network trouble or a server error: nothing is lost (it is on this device), retry with growing delays.
        const delay = Math.min(5000 * 3 ** this.retryCount, 300_000);
        this.retryCount++;
        const why = err?.status ? ` (error ${err.status}${err.message ? `: ${String(err.message).slice(0, 120)}` : ''})` : err?.message ? ` (${String(err.message).slice(0, 120)})` : '';
        this.setPhase('error', `Sync failed${why}. Your changes are saved on this device. Retrying automatically in ${Math.round(delay / 1000)} s.`);
        this.retryTimer = setTimeout(() => void this.flush(), delay);
      }
    } finally {
      this.flushing = false;
    }
  }

  /** Manual retry: resets the back-off and tries now. */
  retryNow() {
    this.retryCount = 0;
    return this.flush();
  }

  private async request<T>(fn: () => Promise<T>): Promise<T> {
    const t0 = performance.now();
    this.metrics.requests++;
    const r = await fn();
    push(this.metrics.syncMs, performance.now() - t0);
    return r;
  }

  private async saveAdminSheet(univerId: string, s: SheetState, opts: SyncOptions) {
    this.stampIds(univerId);
    const snap = this.snapshotApi();
    s.dirty = false;
    const plan = planSave(snap.sheets[univerId] as USheet, snap.styles, s.baseline, s.revision, this.sizeFix(univerId));
    if (!plan.hasChanges) return;
    try {
      const res = await this.request(() => this.o.api.saveSheet!(s.dbId, plan.input, opts));
      s.revision = res.revision;
      s.baseline = plan.snapshot;
    } catch (err: any) {
      s.dirty = true;
      // A retry after a reply that never arrived looks like a conflict (the revision moved because of OUR save).
      // If the server already holds exactly what we hold, it is not one.
      if (err?.status === 409 && (await this.alreadyOnServer(s, plan.snapshot))) {
        s.dirty = false;
      } else throw err;
    }
    // Edits made while the request was in flight leave the sheet dirty; the loop runs again.
    if (this.sheetDirtyAfter(univerId, plan.snapshot)) {
      s.dirty = true;
      this.rerun = true;
    }
  }

  private async alreadyOnServer(s: SheetState, local: Snapshot): Promise<boolean> {
    try {
      const fresh = await this.o.api.loadSheet?.(s.dbId);
      if (!fresh || !snapshotsEqual(baselineFromDocument(fresh.doc), local)) return false;
      s.revision = fresh.doc.revision;
      s.baseline = local;
      return true;
    } catch {
      return false;
    }
  }

  private sheetDirtyAfter(univerId: string, saved: Snapshot): boolean {
    try {
      const snap = this.snapshotApi();
      return planSave(snap.sheets[univerId] as USheet, snap.styles, saved, 0, this.sizeFix(univerId)).hasChanges;
    } catch {
      return true;
    }
  }

  /** The answers that differ from what the server last confirmed (only cells the vendor may edit). */
  private collectVendorEdits(univerId: string, s: SheetState) {
    const snap = this.snapshotApi();
    const sheet = snap.sheets[univerId] as USheet;
    const { snapshot, cells } = readSheet(sheet, snap.styles, this.sizeFix(univerId), true);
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
    return { edits, snapshot, cells };
  }

  private async saveVendorSheet(univerId: string, s: SheetState, opts: SyncOptions) {
    s.dirty = false;
    const { edits, snapshot } = this.collectVendorEdits(univerId, s);
    if (!edits.length) {
      s.baseline = snapshot;
      return;
    }
    try {
      for (let i = 0; i < edits.length; i += 1000) {
        const slice = edits.slice(i, i + 1000);
        const res = await this.request(() => this.o.api.saveResponses!(s.dbId, slice, opts));
        for (const v of res.versions) s.versions.set(keyOf(v.rowId, v.columnId), v.version);
      }
      s.baseline = snapshot;
    } catch (err: any) {
      s.dirty = true;
      if (err?.status === 409 && (await this.vendorAlreadyOnServer(s, edits))) s.dirty = false;
      else throw err;
    }
  }

  /** A retried answer whose first attempt actually arrived is not a conflict: the server already has our values. */
  private async vendorAlreadyOnServer(s: SheetState, edits: VendorEdit[]): Promise<boolean> {
    try {
      const fresh = await this.o.api.loadSheet?.(s.dbId);
      if (!fresh) return false;
      const doc = fresh.doc;
      const rowIndex = new Map(doc.rows.map((r, i) => [r.id, i]));
      const colIndex = new Map(doc.columns.map((c, i) => [c.id, i]));
      const cellAt = new Map(doc.cells.map((c) => [`${c.r}|${c.c}`, c]));
      for (const e of edits) {
        const r = rowIndex.get(e.rowId);
        const c = colIndex.get(e.columnId);
        if (r === undefined || c === undefined) return false;
        const have = cellAt.get(`${r}|${c}`);
        if ((have?.v ?? null) !== (e.value ?? null)) return false;
      }
      if (fresh.versions) for (const [k, v] of fresh.versions) s.versions.set(k, v);
      s.baseline = this.collectVendorEditsSnapshot(s);
      return true;
    } catch {
      return false;
    }
  }
  private collectVendorEditsSnapshot(s: SheetState): Snapshot {
    const univerId = [...this.states].find(([, v]) => v === s)?.[0] ?? s.dbId;
    const snap = this.snapshotApi();
    return readSheet(snap.sheets[univerId] as USheet, snap.styles, this.sizeFix(univerId), true).snapshot;
  }

  /** Admin: creates, renames, archives and reorders worksheets so the database matches the tabs. */
  private async syncSheetList() {
    if (!this.sheetListDirty) return;
    const api = this.o.api;
    const sheets = (this.wb.getSheets() as any[]).filter((fs) => fs.getSheetId() !== INDEX_SHEET_ID);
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
    if (this.applyingStyle) return;
    if (!id.startsWith('sheet.command') && !id.startsWith('sheet.mutation')) return;
    const cancel = (message?: string) => {
      e.cancel = true;
      if (message) this.o.onNotice(message);
    };
    if (this.phase === 'readonly') {
      if (this.o.reviewCells && id === 'sheet.mutation.set-range-values') {
        const sheetId = e.params?.subUnitId ?? this.activeSheetId();
        const cells = Object.entries((e.params?.cellValue ?? {}) as Record<string, Record<string, unknown>>).flatMap(([rk, row]) => Object.keys(row ?? {}).map((ck) => [Number(rk), Number(ck)] as const));
        if (cells.length > 0 && cells.every(([r, c]) => this.o.reviewCells!.isEditable(sheetId, r, c))) return;
        return cancel(NOT_HERE);
      }
      if (this.o.reviewCells && /set-range-values|clear-selection-content/.test(id) && id.startsWith('sheet.command')) {
        const sheetId = e.params?.subUnitId ?? this.activeSheetId();
        const targets = this.targetCells(e.params, sheetId);
        if (targets.length > 0 && targets.every((t) => this.o.reviewCells!.isEditable(sheetId, t.r, t.c))) return; // only review cells: allowed
        return cancel(NOT_HERE);
      }
      // Bulk copy / paste into the Admin's cells: the paste itself may start, but every change it makes is checked cell by cell above
      // (a change that touches any cell that is not editable is cancelled as a whole).
      if (this.o.reviewCells && /^sheet\.command\.(paste|cut)/.test(id)) return;
      if (/move-selection/.test(id)) return; // the arrow keys, Enter and Tab only move the cursor
      if (/set-range-values|clear-selection|paste|cut|delete|insert|remove|move|merge/.test(id)) return cancel('This workbook is read-only.');
      return;
    }
    const adminView = !!this.o.adminView;
    // The Admin changes rows, columns and worksheets of ONE vendor's workbook (the master and the other vendors stay as they are). The
    // command itself is cancelled: the server makes the change and the workbook is loaded again.
    if (adminView && this.changeVendorWorkbook(id, e.params, cancel)) return;
    if ((adminView ? ADMIN_VENDOR_BLOCKED : VENDOR_BLOCKED).test(id)) return cancel(adminView ? 'Moving rows, columns or parts of them is done in the master workbook.' : 'You can only fill in the cells that are open for you.');
    if (/set-range-values|clear-selection-content|clear-selection-all|paste|cut/.test(id) && id.startsWith('sheet.command')) {
      const sheetId = e.params?.subUnitId ?? this.activeSheetId();
      const sheet = this.sheetData(sheetId);
      const targets = this.targetCells(e.params, sheetId);
      for (const t of targets) {
        if (adminView) {
          // The Admin may edit every cell of the table, locked or hidden for the vendor; only the empty area around it is off limits.
          if (!sheet.rowData?.[t.r]?.custom?.id || !sheet.columnData?.[t.c]?.custom?.id) return cancel('That cell is outside the table. Insert a row or column first (right-click a row number or column letter).');
        } else if (!accessAt(sheet, t.r, t.c).editable) return cancel('That cell is locked. You can only edit the highlighted open cells.');
        if (t.value !== undefined) {
          const message = this.validate(sheet, t.r, t.c, t.value);
          if (message) return cancel(message);
        }
      }
    }
  }

  /** Handles the commands that change rows, columns or worksheets of a vendor's workbook. True = dealt with. */
  private changeVendorWorkbook(id: string, params: any, cancel: (message?: string) => void): boolean {
    const api = this.o.api;
    const sid: string = params?.subUnitId ?? this.activeSheetId();
    if (/^sheet\.command\.(remove-(row|col|sheet)-confirm|insert-(row|col)-(before|after)|insert-multi-(rows|cols)-\w+)$/.test(id)) {
      // Univer's own "are you sure" step, and the commands that only work out the place: the change itself follows as one of those below.
      return sid !== INDEX_SHEET_ID;
    }
    const what = /^sheet\.command\.(insert|remove)-(row|col)$/.exec(id);
    if (what && api.addStructure && api.removeStructure && sid !== INDEX_SHEET_ID) {
      cancel();
      const kind = what[2] === 'row' ? 'row' : 'column';
      const sheet = this.sheetData(sid);
      const idAt = (i: number): string | undefined => (kind === 'row' ? sheet.rowData?.[i]?.custom?.id : sheet.columnData?.[i]?.custom?.id) as string | undefined;
      const range = params?.range ?? this.wb.getActiveSheet().getSelection()?.getActiveRange?.()?.getRange?.();
      if (!range) return true;
      const from: number = (kind === 'row' ? range.startRow : range.startColumn) ?? 0;
      const last = kind === 'row' ? range.endRow : range.endColumn;
      const to: number = Number.isFinite(last) && last >= from ? last : from; // one of them when the command does not say how many
      const dbId = this.idMap.get(sid) ?? sid;
      if (what[1] === 'insert') {
        const afterId = from === 0 ? null : idAt(from - 1);
        if (afterId === undefined) this.o.onNotice(`That is outside the table. Insert the ${kind} inside or directly after it.`);
        else void this.structureChange('add', dbId, true, () => api.addStructure!(dbId, { kind, afterId, count: to - from + 1 }), `Added ${to - from + 1} ${kind}${to > from ? 's' : ''} to this vendor's workbook.`);
        return true;
      }
      const ids: string[] = [];
      for (let i = from; i <= to; i++) {
        const x = idAt(i);
        if (x) ids.push(String(x));
      }
      if (!ids.length) this.o.onNotice('That is outside the table: nothing to remove.');
      else void this.structureChange('remove', dbId, true, () => api.removeStructure!(dbId, { columnIds: kind === 'column' ? ids : [], rowIds: kind === 'row' ? ids : [] }), `Removed ${ids.length} ${kind}${ids.length === 1 ? '' : 's'} from this vendor's workbook.`);
      return true;
    }
    const tab = /^sheet\.command\.(insert-sheet|remove-sheet|set-worksheet-name)$/.exec(id)?.[1];
    if (!tab || !api.vendorSheets) return false;
    cancel();
    if (tab === 'insert-sheet') {
      let made = '';
      void this.structureChange('add', () => made, false, async () => void (made = await api.vendorSheets!.add()), "Added a worksheet to this vendor's workbook.");
      return true;
    }
    if (sid === INDEX_SHEET_ID) {
      this.o.onNotice('The Index is made by the app and cannot be renamed or deleted.');
      return true;
    }
    const dbId = this.idMap.get(sid) ?? sid;
    if (tab === 'remove-sheet') {
      const tabs = this.lastSheetOrder.filter((x) => x !== INDEX_SHEET_ID);
      const at = tabs.indexOf(sid);
      const next = tabs[at - 1] ?? tabs[at + 1];
      void this.structureChange('remove', next, false, () => api.vendorSheets!.remove(dbId), "Deleted the worksheet from this vendor's workbook.");
      return true;
    }
    const name = String(params?.name ?? '').trim();
    if (name && name !== this.lastNames.get(sid)) void this.structureChange('rename', dbId, false, () => api.vendorSheets!.rename(dbId, name), "Renamed the worksheet in this vendor's workbook.");
    return true;
  }

  private changingStructure = false;
  private async structureChange(verb: 'add' | 'remove' | 'rename', open: string | (() => string) | undefined, recalculate: boolean, run: () => Promise<void>, done: string) {
    if (this.changingStructure) return;
    this.changingStructure = true;
    try {
      await this.flush();
      if (this.hasUnsavedChanges()) throw new Error('your latest changes could not be saved first');
      await run();
      this.o.onNotice(done);
      this.o.onStructureChanged?.(typeof open === 'function' ? open() : open, recalculate);
    } catch (err) {
      this.o.onNotice(`Could not ${verb}: ${err instanceof Error ? err.message : 'something went wrong'}`);
    } finally {
      this.changingStructure = false;
    }
  }

  /** Works out every formula again (after rows / columns were added or removed); results that differ are saved like any other change. */
  recalculate() {
    setTimeout(() => {
      if (this.destroyed) return;
      try {
        this.api.getFormula().executeCalculation();
      } catch {
        /* the values stay as they were saved */
      }
    }, Math.max(0, this.settleUntil - Date.now()) + 100);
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
  private validated = new Set<string>();
  private ensureValidation(univerId: string) {
    if (univerId === INDEX_SHEET_ID) return;
    if (univerId && !this.validated.has(univerId)) this.refreshValidation(univerId);
  }
  refreshValidation(univerId: string) {
    const fs = this.fSheet(univerId);
    if (!fs?.getDataValidations) return;
    this.validated.add(univerId);
    this.applyingValidation = true;
    try {
      for (const rule of fs.getDataValidations()) rule.delete();
      const data = this.sheetData(univerId);
      const need = layoutNeeds(data, this.o.mode === 'vendor');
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
  private headerPress: { sheet: string; kind: 'col' | 'row'; index: number; at: number; x: number; y: number } | null = null;

  /** Univer tells us a column/row header was pressed (and which). Remembered for a possible second press. */
  private onHeaderPress(kind: 'col' | 'row', index: unknown) {
    if (this.phase === 'readonly' || typeof index !== 'number' || this.pressOnResize || !this.lastPress) {
      this.headerPress = null;
      return;
    }
    this.headerPress = { sheet: this.activeSheetId(), kind, index, at: Date.now(), ...this.lastPress };
  }

  /**
   * Runs before Univer sees any press (capture phase). A second press on the same header spot within 400 ms is a
   * double-click: it is swallowed here (Univer would otherwise start dragging the already-selected column/row and never
   * finish, so the next click would MOVE it) and toggles vendor editing of that column / row instead.
   * Presses on a header border (cursor is a resize cursor) are left alone: they resize or auto-fit.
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
    if (first.kind === 'col') this.toggleColumnLock(first.sheet, first.index);
    else this.toggleRowLock(first.sheet, first.index);
  };

  /** Flips a row's lock (vendors cannot edit any cell of a locked row). Only the row's own flag changes. */
  toggleRowLock(univerId: string, row: number) {
    const locked = rowAt(this.sheetData(univerId), row).isLocked;
    this.patchRows(univerId, [row], { isLocked: !locked });
    this.scheduleHeaders(univerId);
    this.o.onNotice(`Row ${row + 1} is now ${locked ? 'unlocked (vendors can edit it where its columns allow)' : 'locked for vendors (read-only)'}.`);
  }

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

  // ---------------------------------------------------------------- header dates
  /** "Changed on" / "Submitted on" per column and row id, from the server and updated as the user edits. */
  private dates = new Map<string, { cols: Map<string, HeaderDate>; rows: Map<string, HeaderDate> }>();
  /** The Admin's view of a vendor workbook: what is locked FOR THE VENDOR (the Admin can edit everything). */
  private vendorLocks = new Map<string, { cols: Map<string, boolean>; rows: Map<string, boolean> }>();

  private rememberDates(d: LoadedDocument) {
    const cols = new Map<string, HeaderDate>();
    const rows = new Map<string, HeaderDate>();
    const colLocks = new Map<string, boolean>();
    const rowLocks = new Map<string, boolean>();
    for (const c of d.columns) {
      if (c.changedAt) cols.set(c.id, { at: c.changedAt, kind: c.changedKind === 'submitted' ? 'submitted' : 'changed' });
      if (c.vendorLocked !== undefined) colLocks.set(c.id, c.vendorLocked);
    }
    for (const r of d.rows) {
      if (r.changedAt) rows.set(r.id, { at: r.changedAt, kind: r.changedKind === 'submitted' ? 'submitted' : 'changed' });
      if (r.vendorLocked !== undefined) rowLocks.set(r.id, r.vendorLocked);
    }
    this.dates.set(d.sheetId, { cols, rows });
    if (colLocks.size || rowLocks.size) this.vendorLocks.set(d.sheetId, { cols: colLocks, rows: rowLocks });
  }

  /** A just-made edit dates its column and row today (the server date replaces this after the next load). */
  private stampChanged(univerId: string, keys: string[]) {
    let entry = this.dates.get(univerId);
    if (!entry) this.dates.set(univerId, (entry = { cols: new Map(), rows: new Map() }));
    const at = new Date().toISOString();
    for (const k of keys) {
      const [rid, cid] = k.split('|') as [string, string];
      if (rid) entry.rows.set(rid, { at, kind: 'changed' });
      if (cid) entry.cols.set(cid, { at, kind: 'changed' });
    }
    this.scheduleHeaders(univerId);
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

  /**
   * Badges on the column and row headers (drawn by Univer, so they scroll and zoom with the grid):
   * lock state (locked = coloured + padlock; an unlocked column keeps its green header), and the date the column / row
   * was created or last changed, or the submission date (tick) when its latest work was handed in.
   */
  refreshHeaders(univerId: string, attempt = 0) {
    if (this.destroyed || univerId === INDEX_SHEET_ID) return;
    const fs = this.fSheet(univerId);
    if (!fs?.customizeColumnHeader) return;
    try {
      const sheet = this.sheetData(univerId);
      const hint = this.vendorLocks.get(univerId);
      if (this.extras.get(univerId)?.plainHeaders) {
        const cols: Record<number, unknown> = {};
        for (let c = 0; c < sheet.columnCount; c++) cols[c] = { text: colLetters(c), fontSize: 11 };
        fs.customizeColumnHeader({ columnsCfg: cols });
        if (fs.customizeRowHeader) {
          const rws: Record<number, unknown> = {};
          for (let r = 0; r < sheet.rowCount; r++) rws[r] = { text: String(r + 1), fontSize: 11 };
          fs.customizeRowHeader({ headerStyle: { size: ROW_HEADER_WIDTH }, rowsCfg: rws });
        }
        return;
      }
      const admin = this.o.mode === 'admin';
      const columnsCfg: Record<number, unknown> = {};
      for (let c = 0; c < sheet.columnCount; c++) {
        const col = columnAt(sheet, c);
        if (!admin && !col.id) continue; // vendors only see real columns
        const locked = hint?.cols.has(col.id) ? hint.cols.get(col.id)! : col.owner !== 'VENDOR';
        if (!col.id) {
          columnsCfg[c] = { text: `${colLetters(c)} 🔒` }; // an empty spare column: icon only, no colour
          continue;
        }
        if ((sheet.columnData?.[c]?.custom as { vendorComment?: boolean } | undefined)?.vendorComment && !locked) {
          columnsCfg[c] = { text: `${colLetters(c)} 🔓`, backgroundColor: OPEN_HEADER, fontSize: 11 };
          continue;
        }
        if ((sheet.columnData?.[c]?.custom as { adminReview?: boolean } | undefined)?.adminReview) {
          columnsCfg[c] = { text: colLetters(c), backgroundColor: REVIEW_HEADER, fontSize: 11 };
          continue;
        }
        columnsCfg[c] = locked
          ? { text: `${colLetters(c)} 🔒`, backgroundColor: LOCKED_HEADER, fontSize: 11 }
          : { text: `${colLetters(c)} 🔓`, backgroundColor: OPEN_HEADER, fontSize: 11 };
      }
      fs.customizeColumnHeader({ columnsCfg });
      if (fs.customizeRowHeader) {
        const rowsCfg: Record<number, unknown> = {};
        for (let r = 0; r < sheet.rowCount; r++) {
          const row = rowAt(sheet, r);
          if (!row.id) continue;
          const locked = hint?.rows.has(row.id) ? hint.rows.get(row.id)! : row.isLocked;
          const text = `${r + 1}${locked ? ' 🔒' : ''}`;
          rowsCfg[r] = locked ? { text, backgroundColor: LOCKED_HEADER, fontSize: 11 } : { text, fontSize: 11 };
        }
        fs.customizeRowHeader({ headerStyle: { size: ROW_HEADER_WIDTH }, rowsCfg });
      }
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
    this.scheduleHeaders(univerId);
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
    return readSheet(snap.sheets[univerId] as USheet, snap.styles, this.sizeFix(univerId));
  }
}

function emptyDoc(sheetId: string, name: string): LoadedDocument {
  return { sheetId, name, revision: 0, columns: [], rows: [], cells: [], styles: {}, config: { merges: [], freezeRows: 0, freezeColumns: 0 } };
}
