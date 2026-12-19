import { z } from 'zod';

/*
 * Pictures inside a worksheet (screenshots, scanned diagrams).
 *
 * The picture bytes are kept once, outside the sheet document (table `sheet_images`, shrunk in the browser before upload); the sheet
 * document only carries a small placement (which cell it starts in, the offset inside that cell, and its size). Pictures belong to the
 * master worksheet: Admin and vendors see them, nobody edits them in the grid.
 */

export const MAX_IMAGES_PER_SHEET = 30;
/** Largest stored picture (after the browser has shrunk it). Base64 in the request is about a third larger and must fit the 3.8 MB request limit. */
export const MAX_IMAGE_BYTES = 1_500_000;
/** Longest side, in pixels, a picture is shrunk to before it is stored. */
export const IMAGE_LONG_SIDE = 1600;
export const IMAGE_MIMES = ['image/webp', 'image/png', 'image/jpeg'] as const;
export type ImageMime = (typeof IMAGE_MIMES)[number];

/** Where a stored picture is served from (signed-in users only). */
export const sheetImageUrl = (imageId: string) => `/api/vendor/images/${imageId}`;

/** A picture as placed in a worksheet document. Column / row are 0-based positions in THIS document. */
export interface DocImage {
  /** Placement id. */
  id: string;
  imageId: string;
  col: number;
  row: number;
  /** Distance, in pixels, from the top-left corner of that cell. */
  colOffset: number;
  rowOffset: number;
  /** Shown size, in pixels. */
  width: number;
  height: number;
}

export const uploadSheetImageSchema = z.object({
  /** Base64 of the (already shrunk) picture. */
  data: z.string().min(8).max(2_100_000),
  mime: z.enum(IMAGE_MIMES),
  /** Pixel size of the stored picture. */
  width: z.number().int().min(1).max(20_000),
  height: z.number().int().min(1).max(20_000),
  /** The cell the picture starts in: stable ids when that cell exists in the sheet, plus the position (used when it lies below / right of the used range). */
  columnId: z.uuid().nullable().optional(),
  rowId: z.uuid().nullable().optional(),
  col: z.number().int().min(0).max(16_383),
  row: z.number().int().min(0).max(1_048_575),
  colOffset: z.number().int().min(0).max(5_000),
  rowOffset: z.number().int().min(0).max(5_000),
  /** Shown size, in pixels. */
  displayWidth: z.number().int().min(4).max(5_000),
  displayHeight: z.number().int().min(4).max(5_000),
});
export type UploadSheetImageInput = z.infer<typeof uploadSheetImageSchema>;

/** Where a picture now sits after the Admin moved (or resized) it. The server works out the column / row ids from the positions. */
export const moveSheetImageSchema = z.object({
  col: z.number().int().min(0).max(16_383),
  row: z.number().int().min(0).max(1_048_575),
  colOffset: z.number().int().min(0).max(5_000),
  rowOffset: z.number().int().min(0).max(5_000),
  displayWidth: z.number().int().min(4).max(5_000),
  displayHeight: z.number().int().min(4).max(5_000),
});
export type MoveSheetImageInput = z.infer<typeof moveSheetImageSchema>;

/** The longest side limited to `max`, keeping the proportions; never enlarges. */
export function fitWithin(width: number, height: number, max: number = IMAGE_LONG_SIDE): { width: number; height: number } {
  const longest = Math.max(width, height);
  if (longest <= max || longest <= 0) return { width: Math.max(1, Math.round(width)), height: Math.max(1, Math.round(height)) };
  const k = max / longest;
  return { width: Math.max(1, Math.round(width * k)), height: Math.max(1, Math.round(height * k)) };
}

/** The picture type, read from the first bytes (never from the file name or the claimed type). */
export function sniffImageMime(b: Uint8Array): ImageMime | null {
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a) return 'image/png';
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length >= 12 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return 'image/webp';
  return null;
}

export interface StoredPlacement {
  id: string;
  imageId: string;
  columnId: string | null;
  rowId: string | null;
  columnIndex: number;
  rowIndex: number;
  colOffset: number;
  rowOffset: number;
  width: number;
  height: number;
}

/**
 * Turns the stored placements into positions in the sheet as it is now. A picture anchored to a column / row follows it (and is left out
 * when that column / row no longer exists); one that lay beyond the used range keeps its saved position.
 */
export function resolveImages(placements: StoredPlacement[], columnIds: readonly string[], rowIds: readonly string[]): DocImage[] {
  const colAt = new Map(columnIds.map((id, i) => [id, i]));
  const rowAt = new Map(rowIds.map((id, i) => [id, i]));
  const out: DocImage[] = [];
  for (const p of placements) {
    const col = p.columnId ? colAt.get(p.columnId) : p.columnIndex;
    const row = p.rowId ? rowAt.get(p.rowId) : p.rowIndex;
    if (col === undefined || row === undefined) continue;
    out.push({ id: p.id, imageId: p.imageId, col, row, colOffset: p.colOffset, rowOffset: p.rowOffset, width: p.width, height: p.height });
  }
  return out;
}

/**
 * The same pictures for a vendor, whose sheet lacks the columns hidden from them. `colMap` maps a master column position to the vendor's.
 * A picture that starts in a hidden column is left out; one beyond the used range moves left by the number of hidden columns.
 */
export function imagesForVendor(images: DocImage[], colMap: ReadonlyMap<number, number>, masterColumnCount: number): DocImage[] {
  const hidden = masterColumnCount - colMap.size;
  const out: DocImage[] = [];
  for (const img of images) {
    if (img.col >= masterColumnCount) {
      out.push({ ...img, col: Math.max(0, img.col - hidden) });
      continue;
    }
    const col = colMap.get(img.col);
    if (col === undefined) continue;
    out.push({ ...img, col });
  }
  return out;
}
