import type { SheetDocument } from '../../shared/sheet-document.js';

/**
 * Master worksheets kept in the memory of the running server, so that opening the copies of several vendors, or opening one vendor's copy
 * again after an answer was saved, does not read the unchanged master cells from the database each time.
 *
 * A copy is only used when its key matches: the master part of the fingerprint in doc-etag.ts, which is asked from the database on every
 * request. Any change to the master therefore makes the copy unusable at once, on every server. Who may see the document is checked by the
 * callers before they get here. Copies are kept as text and parsed on each use, so no request can alter what another one receives.
 */
const MAX_CHARS = 40_000_000;
const kept = new Map<string, { key: string; json: string }>();
let chars = 0;

const drop = (sheetId: string) => {
  const old = kept.get(sheetId);
  if (!old) return;
  chars -= old.json.length;
  kept.delete(sheetId);
};

export function keptMasterDocument(sheetId: string, key: string): SheetDocument | null {
  const hit = kept.get(sheetId);
  if (!hit || hit.key !== key) return null;
  // Most recently used goes last: the oldest are dropped first.
  kept.delete(sheetId);
  kept.set(sheetId, hit);
  return JSON.parse(hit.json) as SheetDocument;
}

export function keepMasterDocument(sheetId: string, key: string, doc: SheetDocument): void {
  drop(sheetId);
  const json = JSON.stringify(doc);
  if (json.length > MAX_CHARS / 2) return;
  kept.set(sheetId, { key, json });
  chars += json.length;
  for (const id of kept.keys()) {
    if (chars <= MAX_CHARS) break;
    drop(id);
  }
}

/** For the tests. */
export const masterDocumentsKept = () => ({ count: kept.size, chars });
