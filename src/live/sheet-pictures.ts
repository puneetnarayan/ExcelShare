import { adminApi } from '@/lib/admin-api';
import { errorMessage } from '@/lib/use-load';
import type { ImportedSheet } from './sheet/xlsx-import';

/**
 * Uploads the pictures of an imported worksheet into a stored one. `columnIds` / `rowIds`: the stored worksheet's, in the order of the file.
 * Returns what was placed and what failed; a picture that fails never stops the others.
 */
export async function uploadPictures(
  sheetId: string,
  s: ImportedSheet,
  at: { columnId: (col: number) => string | null; col: (col: number) => number; rowId: (row: number) => string | null },
  onPicture: (n: number, total: number) => void,
): Promise<{ placed: string[]; problems: string[] }> {
  const placed: string[] = [];
  const problems: string[] = [];
  for (const [n, img] of s.images.entries()) {
    onPicture(n + 1, s.images.length);
    try {
      const { shrinkImage } = await import('../lib/image-shrink');
      const shrunk = await shrinkImage(img.bytes);
      let shownW = img.width || shrunk.naturalWidth;
      let shownH = img.height || shrunk.naturalHeight;
      if (img.fitCell) {
        const k = Math.min(img.fitCell.width / shrunk.naturalWidth, img.fitCell.height / shrunk.naturalHeight);
        shownW = Math.max(4, Math.round(shrunk.naturalWidth * k));
        shownH = Math.max(4, Math.round(shrunk.naturalHeight * k));
      }
      const done = await adminApi.addSheetImage(sheetId, {
        data: shrunk.data,
        mime: shrunk.mime,
        width: shrunk.width,
        height: shrunk.height,
        columnId: at.columnId(img.col),
        rowId: at.rowId(img.row),
        col: at.col(img.col),
        row: img.row,
        colOffset: Math.min(5000, img.colOffset),
        rowOffset: Math.min(5000, img.rowOffset),
        displayWidth: Math.min(5000, Math.max(4, shownW)),
        displayHeight: Math.min(5000, Math.max(4, shownH)),
      });
      placed.push(done.placementId);
    } catch (e) {
      problems.push(`${s.name}, picture ${n + 1}: ${errorMessage(e)}`);
    }
  }
  return { placed, problems };
}
