import type ExcelJSType from 'exceljs';
import { sheetImageUrl, type DocImage } from '../../../shared/sheet-images.js';

/*
 * Puts a worksheet's pictures into an Excel file (browser side). The stored copy is usually WebP, which older Excel versions cannot open, so
 * each picture is converted to PNG or JPEG (whichever is smaller; flat screenshots stay PNG so their text stays sharp).
 */

const EMU_PER_PIXEL = 9525;

// The browser's canvas, typed by hand: this file is also compiled for the server tests, which have no DOM types.
interface Bitmap {
  width: number;
  height: number;
  close(): void;
}
interface Canvas {
  width: number;
  height: number;
  getContext(kind: '2d'): { fillStyle: string; fillRect(x: number, y: number, w: number, h: number): void; drawImage(b: Bitmap, x: number, y: number): void } | null;
  toBlob(cb: (b: Blob | null) => void, type?: string, quality?: number): void;
}
const browser = globalThis as unknown as { createImageBitmap(b: Blob): Promise<Bitmap>; document: { createElement(tag: 'canvas'): Canvas } };

async function toExcelPicture(blob: Blob): Promise<{ buffer: ArrayBuffer; extension: 'png' | 'jpeg' }> {
  const bitmap = await browser.createImageBitmap(blob);
  const canvas = browser.document.createElement('canvas');
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  const g = canvas.getContext('2d');
  if (!g) throw new Error('the picture could not be converted');
  g.fillStyle = '#ffffff';
  g.fillRect(0, 0, canvas.width, canvas.height);
  g.drawImage(bitmap, 0, 0);
  bitmap.close();
  const encode = (type: string, quality?: number) => new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, quality));
  const [png, jpeg] = await Promise.all([encode('image/png'), encode('image/jpeg', 0.88)]);
  if (!png && !jpeg) throw new Error('the picture could not be converted');
  const usePng = !!png && (!jpeg || png.size <= jpeg.size * 1.3);
  return { buffer: await (usePng ? png! : jpeg!).arrayBuffer(), extension: usePng ? 'png' : 'jpeg' };
}

export type PictureLoader = (imageId: string, sheetName: string) => Promise<{ buffer: ArrayBuffer; extension: 'png' | 'jpeg' }>;

/** Fetches the stored picture and converts it for Excel. */
const loadPicture: PictureLoader = async (imageId, sheetName) => {
  const res = await fetch(sheetImageUrl(imageId), { credentials: 'same-origin' });
  if (!res.ok) throw new Error(`A picture in worksheet “${sheetName}” could not be loaded (${res.status}). The file was not created; please try again.`);
  return toExcelPicture(await res.blob());
};

/** How many pictures are fetched and converted at the same time. */
const PARALLEL_PICTURES = 4;

/**
 * Adds the pictures to a worksheet. Each distinct picture is fetched and converted once per workbook (`cache` holds the Excel picture ids);
 * the ones this worksheet still needs are loaded in parallel, so a download with several pictures does not wait for them one by one.
 */
export async function addWorksheetPictures(wb: ExcelJSType.Workbook, ws: ExcelJSType.Worksheet, images: DocImage[], cache: Map<string, number>, load: PictureLoader = loadPicture): Promise<void> {
  const needed = [...new Set(images.map((i) => i.imageId))].filter((id) => !cache.has(id));
  const loaded = new Map<string, { buffer: ArrayBuffer; extension: 'png' | 'jpeg' }>();
  for (let i = 0; i < needed.length; i += PARALLEL_PICTURES) {
    await Promise.all(needed.slice(i, i + PARALLEL_PICTURES).map(async (id) => void loaded.set(id, await load(id, ws.name))));
  }
  for (const [id, pic] of loaded) cache.set(id, wb.addImage(pic));
  for (const img of images) {
    const id = cache.get(img.imageId)!;
    // Native anchors (cell + offset in EMU), so the picture starts exactly where it does on screen.
    ws.addImage(id, {
      tl: { nativeCol: img.col, nativeRow: img.row, nativeColOff: img.colOffset * EMU_PER_PIXEL, nativeRowOff: img.rowOffset * EMU_PER_PIXEL } as never,
      ext: { width: img.width, height: img.height },
      editAs: 'oneCell',
    } as never);
  }
}
