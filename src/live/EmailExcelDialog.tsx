import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/Button';
import { adminApi } from '@/lib/admin-api';
import { exportVendorWorkbook } from '@/lib/export/run';
import { errorMessage } from '@/lib/use-load';
import { EMAIL_EXCEL_MAX_BYTES } from '@shared/schemas/email-excel';
import { ErrorNote } from './ui';

/** Address offered first; the Admin can change it, and the last address used is remembered on this device. */
const DEFAULT_TO = 'puneet.narayan@gmail.com';
const KEY = 'bhq.emailExcelTo';

const toBase64 = (bytes: ArrayBuffer): string => {
  let bin = '';
  const u = new Uint8Array(bytes);
  for (let i = 0; i < u.length; i += 0x8000) bin += String.fromCharCode(...u.subarray(i, i + 0x8000));
  return btoa(bin);
};

/**
 * Admin only. Builds exactly the file "Download excel for vendor" gives (locked cells, padlocks, password) and e-mails it
 * through the server (Resend) to the addresses typed here. Nothing is downloaded.
 */
export function EmailExcelDialog({ vendorWorkbookId, vendorLabel, onClose }: { vendorWorkbookId: string; vendorLabel: string; onClose: () => void }) {
  const [to, setTo] = useState(() => {
    try {
      return localStorage.getItem(KEY) || DEFAULT_TO;
    } catch {
      return DEFAULT_TO;
    }
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && !busy && onClose();
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [busy, onClose]);

  // The confirmation closes the window by itself two seconds after the file was sent.
  const closeRef = useRef(onClose);
  useEffect(() => {
    closeRef.current = onClose;
  });
  useEffect(() => {
    if (!done) return;
    const t = window.setTimeout(() => closeRef.current(), 2000);
    return () => window.clearTimeout(t);
  }, [done]);

  async function send() {
    const list = to.split(/[,;\s]+/).filter(Boolean);
    if (!list.length) return setError('Enter at least one e-mail address.');
    setBusy(true);
    setError(null);
    setDone(null);
    try {
      let result: Awaited<ReturnType<typeof adminApi.emailExcel>> | null = null;
      await exportVendorWorkbook(vendorWorkbookId, 'xlsx', { infoSheet: false }, 'send', async (bytes, fileName) => {
        if (bytes.byteLength > EMAIL_EXCEL_MAX_BYTES) throw new Error('The Excel file is too large to e-mail (limit about 2.8 MB). Use "Download excel for vendor" instead.');
        result = await adminApi.emailExcel(vendorWorkbookId, { to: list, fileName, content: toBase64(bytes) });
      });
      const r = result as Awaited<ReturnType<typeof adminApi.emailExcel>> | null;
      if (r?.result === 'sent') {
        try {
          localStorage.setItem(KEY, list.join(', '));
        } catch {
          /* not remembered */
        }
        setDone(`${r.fileName} was e-mailed to ${r.to.join(', ')}.`);
      } else if (r?.result === 'duplicate') setError('The same file was just e-mailed to these addresses; wait a minute before sending again.');
      else setError(`The Excel file was not sent${r?.error ? `: ${r.error}` : '.'}`);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-navy-900/40 p-4" role="presentation" onMouseDown={(e) => e.target === e.currentTarget && !busy && onClose()}>
      <div role="dialog" aria-modal="true" aria-label="E-mail Excel" data-testid="email-excel-dialog" className="w-full max-w-md space-y-2.5 rounded-lg bg-white p-3 shadow-xl">
        <h2 className="text-base font-semibold text-navy-900">E-mail Excel</h2>
        <p className="text-xs text-navy-600">{vendorLabel}. Sends the same file as "Download excel for vendor" (locked cells, padlocks, password) as an e-mail attachment.</p>
        <ErrorNote message={error} />
        {done && <p role="status" data-testid="email-excel-done" className="rounded-md bg-emerald-50 px-2 py-1 text-xs text-emerald-800">{done}</p>}
        <label className="block text-xs font-medium text-navy-800">
          Send to (separate several addresses with a comma)
          <input data-testid="email-excel-to" type="text" value={to} onChange={(e) => setTo(e.target.value)} className="mt-1 h-9 w-full rounded-md border border-navy-200 bg-white px-3 text-sm text-navy-900 focus:border-navy-500" />
        </label>
        <div className="flex justify-end gap-2">
          <Button variant="secondary" icon={false} size="sm" disabled={busy} onClick={onClose}>{done ? 'Close' : 'Cancel'}</Button>
          <Button data-testid="email-excel-send" icon={false} size="sm" disabled={busy} onClick={() => void send()}>{busy ? 'Sending…' : 'Send'}</Button>
        </div>
      </div>
    </div>
  );
}
