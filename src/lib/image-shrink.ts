import { IMAGE_LONG_SIDE, MAX_IMAGE_BYTES, fitWithin, sniffImageMime, type ImageMime } from '../../shared/sheet-images.js';

/*
 * Shrinks a worksheet picture in the browser before it is uploaded, so the stored copy stays small: the longest side is limited and the
 * picture is re-encoded as WebP (smaller than PNG / JPEG for screenshots and scans, and it keeps transparency). A picture that is
 * already small and in a supported format is kept as it is.
 */

export interface ShrunkImage {
  /** Base64 of the picture to store. */
  data: string;
  mime: ImageMime;
  /** Pixel size of the stored picture. */
  width: number;
  height: number;
  /** Pixel size of the original (used as the shown size when the file does not say how large the picture is). */
  naturalWidth: number;
  naturalHeight: number;
  originalBytes: number;
  storedBytes: number;
}

/** A picture this small (in a supported format, within the size limit) is not re-encoded. */
const KEEP_AS_IS_BYTES = 150_000;

function toBase64(bytes: Uint8Array): string {
  let s = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) s += String.fromCharCode(...bytes.subarray(i, i + step));
  return btoa(s);
}

function canvasBlob(canvas: HTMLCanvasElement, type: string, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, type, quality));
}

export async function shrinkImage(original: Uint8Array): Promise<ShrunkImage> {
  const bitmap = await createImageBitmap(new Blob([original as BlobPart])).catch(() => {
    throw new Error('the picture format is not supported by this browser');
  });
  const naturalWidth = bitmap.width;
  const naturalHeight = bitmap.height;
  const originalMime = sniffImageMime(original);
  let { width, height } = fitWithin(naturalWidth, naturalHeight, IMAGE_LONG_SIDE);
  const resized = width !== naturalWidth || height !== naturalHeight;

  if (!resized && originalMime && original.length <= KEEP_AS_IS_BYTES) {
    bitmap.close();
    return { data: toBase64(original), mime: originalMime, width, height, naturalWidth, naturalHeight, originalBytes: original.length, storedBytes: original.length };
  }

  let best: { bytes: Uint8Array; mime: ImageMime; width: number; height: number } | null = null;
  const canvas = document.createElement('canvas');
  // Quality first, then a smaller picture, until it fits the limit.
  for (let attempt = 0; attempt < 6; attempt++) {
    const quality = Math.max(0.5, 0.85 - 0.1 * attempt);
    if (attempt >= 3) ({ width, height } = fitWithin(width, height, Math.round(Math.max(width, height) * 0.8)));
    canvas.width = width;
    canvas.height = height;
    const g = canvas.getContext('2d');
    if (!g) throw new Error('the picture could not be processed');
    g.clearRect(0, 0, width, height);
    g.drawImage(bitmap, 0, 0, width, height);
    let blob = await canvasBlob(canvas, 'image/webp', quality);
    if (!blob || blob.type !== 'image/webp') blob = await canvasBlob(canvas, 'image/jpeg', quality); // a browser without WebP encoding
    if (!blob) throw new Error('the picture could not be processed');
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const mime = sniffImageMime(bytes);
    if (!mime) throw new Error('the picture could not be processed');
    best = { bytes, mime, width, height };
    if (bytes.length <= MAX_IMAGE_BYTES * 0.7) break;
  }
  bitmap.close();
  // Keep the original when re-encoding did not make it smaller (small flat screenshots) and it is not resized.
  if (originalMime && !resized && best!.width === naturalWidth && original.length <= best!.bytes.length && original.length <= MAX_IMAGE_BYTES) {
    return { data: toBase64(original), mime: originalMime, width: naturalWidth, height: naturalHeight, naturalWidth, naturalHeight, originalBytes: original.length, storedBytes: original.length };
  }
  if (best!.bytes.length > MAX_IMAGE_BYTES) throw new Error('the picture is too large even after shrinking');
  return { data: toBase64(best!.bytes), mime: best!.mime, width: best!.width, height: best!.height, naturalWidth, naturalHeight, originalBytes: original.length, storedBytes: best!.bytes.length };
}
