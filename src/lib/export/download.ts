import type { ExportFormat } from './names.js';

export const MIME = {
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pdf: 'application/pdf',
} as const;

/** Browser download of an in-memory file. */
export function downloadFile(data: ArrayBuffer | Uint8Array, fileName: string, format: ExportFormat): void {
  const blob = new Blob([data as BlobPart], { type: MIME[format] });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
