/*
 * Durable local copy of changes that have not reached the database yet.
 *
 * - IndexedDB (raw API, no dependency). A record is the DIFF the editor would send, not the whole workbook.
 * - Every record carries the user it belongs to; another user's records are never read and are purged at sign-in.
 * - Records are removed on sign-out, after a successful sync, and after 30 days.
 * - IndexedDB is not encrypted: anyone with access to the signed-in browser profile can read it. That is why it is
 *   emptied at sign-out and why nothing but unsynced edits (never credentials or tokens) is stored.
 */

export interface DraftRecord {
  key: string;
  userId: string;
  mode: 'admin' | 'vendor';
  sheetId: string;
  /** Admin: the sheet revision the diff is based on. Vendor: 0 (versions are per cell, inside the payload). */
  baseRevision: number;
  savedAt: number;
  payload: unknown;
}

export interface DraftStore {
  readonly durable: boolean;
  get(key: string): Promise<DraftRecord | null>;
  put(rec: DraftRecord): Promise<void>;
  delete(key: string): Promise<void>;
  /** Removes every record that does not belong to `userId` (and expired ones). */
  purgeExcept(userId: string): Promise<void>;
  clear(): Promise<void>;
}

const DB_NAME = 'bhq-sheet-drafts';
const STORE = 'drafts';
const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

// Minimal structural types: the server/test tsconfig has no DOM lib, and this file is imported by tests.
interface IdbReq<T> {
  result: T;
  error: Error | null;
  onsuccess: (() => void) | null;
  onerror: (() => void) | null;
  onupgradeneeded?: (() => void) | null;
  onblocked?: (() => void) | null;
}
interface IdbStore {
  get(key: string): IdbReq<DraftRecord | undefined>;
  put(v: unknown): IdbReq<unknown>;
  delete(key: string): IdbReq<unknown>;
  clear(): IdbReq<unknown>;
  openCursor(): IdbReq<{ value: unknown; delete(): void; continue(): void } | null>;
}
interface IdbDb {
  objectStoreNames: { contains(n: string): boolean };
  createObjectStore(n: string, o: { keyPath: string }): unknown;
  transaction(n: string, mode: string): { objectStore(n: string): IdbStore; oncomplete: (() => void) | null; onerror: (() => void) | null; onabort: (() => void) | null; error: Error | null };
  close(): void;
}
type IdbMode = 'readonly' | 'readwrite';

function openDb(): Promise<IdbDb> {
  return new Promise((resolve, reject) => {
    const idb = (globalThis as unknown as { indexedDB?: { open(n: string, v: number): IdbReq<IdbDb> } }).indexedDB;
    if (!idb) return reject(new Error('IndexedDB is not available'));
    const req = idb.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE, { keyPath: 'key' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB open failed'));
    req.onblocked = () => reject(new Error('IndexedDB is blocked'));
  });
}

function run<T>(mode: IdbMode, fn: (s: IdbStore) => IdbReq<T> | void): Promise<T | undefined> {
  return openDb().then(
    (db) =>
      new Promise<T | undefined>((resolve, reject) => {
        const tx = db.transaction(STORE, mode);
        const req = fn(tx.objectStore(STORE));
        tx.oncomplete = () => {
          db.close();
          resolve(req ? req.result : undefined);
        };
        tx.onerror = tx.onabort = () => {
          db.close();
          reject(tx.error ?? new Error('IndexedDB transaction failed'));
        };
      }),
  );
}

export const indexedDbStore: DraftStore = {
  durable: true,
  async get(key) {
    const rec = (await run<DraftRecord | undefined>('readonly', (s) => s.get(key))) ?? null;
    if (rec && Date.now() - rec.savedAt > MAX_AGE_MS) {
      await this.delete(key);
      return null;
    }
    return rec;
  },
  async put(rec) {
    await run('readwrite', (s) => {
      s.put(rec);
    });
  },
  async delete(key) {
    await run('readwrite', (s) => {
      s.delete(key);
    });
  },
  async purgeExcept(userId) {
    clearMarks((k) => k.includes(`:${userId}:`));
    await run('readwrite', (s) => {
      const cur = s.openCursor();
      cur.onsuccess = () => {
        const c = cur.result;
        if (!c) return;
        const r = c.value as DraftRecord;
        if (r.userId !== userId || Date.now() - r.savedAt > MAX_AGE_MS) c.delete();
        c.continue();
      };
    });
  },
  async clear() {
    clearMarks();
    await run('readwrite', (s) => {
      s.clear();
    });
  },
};

/** Used by tests, and when IndexedDB is unavailable (then nothing survives a reload, and the UI says so). */
export function memoryStore(): DraftStore {
  const m = new Map<string, DraftRecord>();
  return {
    durable: false,
    get: async (k) => structuredClone(m.get(k) ?? null),
    put: async (r) => void m.set(r.key, structuredClone(r)),
    delete: async (k) => void m.delete(k),
    purgeExcept: async (u) => void [...m].forEach(([k, r]) => r.userId !== u && m.delete(k)),
    clear: async () => m.clear(),
  };
}

// ---------------------------------------------------------------- pending-sync registry (sign-out safety)
export interface PendingSource {
  /** Tries to send everything now. Resolves when finished (successfully or not). */
  flush(): Promise<void>;
  hasUnsynced(): boolean;
}
const sources = new Set<PendingSource>();
export function registerPending(src: PendingSource): () => void {
  sources.add(src);
  return () => void sources.delete(src);
}
export const hasUnsyncedWork = () => [...sources].some((s) => s.hasUnsynced());
export async function flushAllPending(timeoutMs = 8000): Promise<void> {
  await Promise.race([Promise.allSettled([...sources].map((s) => s.flush())), new Promise((r) => setTimeout(r, timeoutMs))]);
}

// ---------------------------------------------------------------- change marks
/*
 * Which cells the user has changed (stable `${rowId}|${columnId}` keys, no cell contents). They are tinted in the grid and
 * stay tinted after saving and after reloading. Kept in localStorage under the same user-scoped prefix as the drafts, and
 * removed together with them at sign-out.
 */
const MARK_PREFIX = 'bhq.marks.';
const MAX_MARKS = 5000;
export function loadMarks(key: string): Set<string> {
  try {
    const raw = localStorage.getItem(MARK_PREFIX + key);
    return new Set(raw ? (JSON.parse(raw) as string[]) : []);
  } catch {
    return new Set();
  }
}
export function saveMarks(key: string, marks: Set<string>): void {
  try {
    const list = [...marks].slice(-MAX_MARKS);
    localStorage.setItem(MARK_PREFIX + key, JSON.stringify(list));
  } catch {
    /* storage full or blocked: the tint just does not survive a reload */
  }
}
export function clearMarks(keep?: (key: string) => boolean): void {
  try {
    for (const k of Object.keys(localStorage)) if (k.startsWith(MARK_PREFIX) && !(keep && keep(k.slice(MARK_PREFIX.length)))) localStorage.removeItem(k);
  } catch {
    /* ignore */
  }
}
