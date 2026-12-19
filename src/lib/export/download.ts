import type { ExportFormat } from './names.js';

export const MIME = {
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pdf: 'application/pdf',
} as const;

/* Minimal typing of the browser's "save file" dialog (Chrome and Edge; Firefox and Safari do not have it). */
interface SaveHandle {
  createWritable(): Promise<{ write(data: Blob): Promise<void>; close(): Promise<void> }>;
}
type SavePicker = (options: { suggestedName: string; types: { description: string; accept: Record<string, string[]> }[] }) => Promise<SaveHandle>;
const picker = (): SavePicker | null => ((globalThis as unknown as { showSaveFilePicker?: SavePicker }).showSaveFilePicker ?? null);

function plainDownload(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

async function saveTo(save: SavePicker, blob: Blob, fileName: string, format: ExportFormat): Promise<'saved' | 'cancelled'> {
  try {
    const handle = await save({ suggestedName: fileName, types: [{ description: format === 'xlsx' ? 'Excel workbook' : 'PDF document', accept: { [MIME[format]]: [`.${format}`] } }] });
    const w = await handle.createWritable();
    await w.write(blob);
    await w.close();
    return 'saved';
  } catch (e) {
    if (e instanceof DOMException && e.name === 'AbortError') return 'cancelled'; // the person closed the dialog
    throw e;
  }
}

/** The browser only opens its save dialog straight after a click; a big file takes longer than that to build, so ask with one more click. */
function askWithButton(save: SavePicker, blob: Blob, fileName: string, format: ExportFormat): Promise<'saved' | 'cancelled'> {
  return new Promise((resolve) => {
    const wrap = document.createElement('div');
    wrap.setAttribute('role', 'dialog');
    wrap.setAttribute('aria-label', 'Choose where to save the file');
    wrap.style.cssText = 'position:fixed;inset:0;z-index:9999;display:flex;align-items:center;justify-content:center;background:rgba(15,23,42,.45)';
    const box = document.createElement('div');
    box.style.cssText = 'background:#fff;border-radius:8px;padding:20px;max-width:420px;box-shadow:0 10px 30px rgba(0,0,0,.3);font:14px system-ui,sans-serif;color:#0f172a';
    const text = document.createElement('p');
    text.textContent = `“${fileName}” is ready. Choose where to save it.`;
    text.style.cssText = 'margin:0 0 14px';
    const row = document.createElement('div');
    row.style.cssText = 'display:flex;gap:8px;justify-content:flex-end';
    const mk = (label: string, primary: boolean) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = label;
      b.style.cssText = `padding:6px 12px;border-radius:6px;border:1px solid #1e3a5f;cursor:pointer;${primary ? 'background:#1e3a5f;color:#fff' : 'background:#fff;color:#1e3a5f'}`;
      return b;
    };
    const ok = mk('Save as…', true);
    const no = mk('Cancel', false);
    const done = (r: 'saved' | 'cancelled') => {
      wrap.remove();
      resolve(r);
    };
    ok.onclick = () => void saveTo(save, blob, fileName, format).then(done, () => { plainDownload(blob, fileName); done('saved'); });
    no.onclick = () => done('cancelled');
    row.append(no, ok);
    box.append(text, row);
    wrap.append(box);
    document.body.appendChild(wrap);
    ok.focus();
  });
}

/**
 * Saves an in-memory file. Where the browser has a "save file" dialog (Chrome, Edge) it asks where to put the file; otherwise (Firefox, Safari)
 * it is an ordinary download, and where that goes is the browser's own setting ("Ask where to save each file"). Resolves to false when the
 * person cancelled, so callers do not log an export that never happened.
 */
export async function downloadFile(data: ArrayBuffer | Uint8Array, fileName: string, format: ExportFormat): Promise<boolean> {
  const blob = new Blob([data as BlobPart], { type: MIME[format] });
  const save = picker();
  if (!save) {
    plainDownload(blob, fileName);
    return true;
  }
  try {
    return (await saveTo(save, blob, fileName, format)) === 'saved';
  } catch (e) {
    if (e instanceof DOMException && (e.name === 'SecurityError' || e.name === 'NotAllowedError')) return (await askWithButton(save, blob, fileName, format)) === 'saved';
    plainDownload(blob, fileName); // anything else: the person still gets the file
    return true;
  }
}
