import type { LoadedDocument } from './adapter.js';

/**
 * Which worksheets are loaded when a workbook opens, and which wait until their tab is clicked. Waiting worksheets are empty stand-ins
 * inside the editor (they carry the tab's name and place): never shown, never edited, never saved, and replaced by the real worksheet
 * before their tab opens.
 */
export interface LaterSheet {
  id: string;
  name: string;
  extra?: boolean;
}
interface Listed extends LaterSheet {
  /** Unknown (undefined) when the server could not tell: such a worksheet is loaded at once. */
  pictures?: boolean;
}

/** At once: the worksheet to open on (`open`, otherwise the first), and those with pictures (the editor can only take pictures in while it opens). The rest later. */
export function splitForOpening<T extends Listed>(sheets: readonly T[], open?: string): { now: T[]; later: LaterSheet[] } {
  const now: T[] = [];
  const later: LaterSheet[] = [];
  const first = Math.max(0, sheets.findIndex((s) => s.id === open));
  sheets.forEach((s, i) => {
    if (i === first) now.unshift(s); // the editor opens on the first one it is given
    else if ( s.pictures !== false) now.push(s);
    else later.push({ id: s.id, name: s.name, ...(s.extra ? { extra: true } : {}) });
  });
  return { now, later };
}

/** A formula that reads another worksheet. Such a formula needs the other worksheets to be there, or it would work out a wrong result. */
export const readsOtherSheet = (formula: unknown): boolean => typeof formula === 'string' && formula.includes('!');

export const docReadsOtherSheets = (doc: Pick<LoadedDocument, 'cells'>): boolean => doc.cells.some((c) => readsOtherSheet(c.f));

/** The same question for the cells of one change in the editor (row -> column -> cell). */
export function changeReadsOtherSheets(cellValue: unknown): boolean {
  for (const row of Object.values((cellValue ?? {}) as Record<string, Record<string, { f?: unknown } | null> | null>)) for (const cell of Object.values(row ?? {})) if (readsOtherSheet(cell?.f)) return true;
  return false;
}
