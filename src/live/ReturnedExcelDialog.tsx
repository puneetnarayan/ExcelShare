import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/Button';
import { CopyIcon, IconButton, UploadIcon } from '@/components/ui/IconButton';
import { api } from '@/lib/api';
import { errorMessage } from '@/lib/use-load';
import { parseReturnedExcel, type ParsedReturned } from '@/lib/export/returned-excel';
import type { ReturnedExcelReport } from '@shared/schemas/returned-excel';

/**
 * Admin only. For a vendor who returns the Excel file by e-mail: pick the file, see what the vendor changed against the master
 * (deleted / added rows, changed locked cells), copy the message for the vendor, and import the answers they were allowed to give.
 */
export function ReturnedExcelDialog({ vendorWorkbookId, vendorLabel, status, onClose, onImported }: { vendorWorkbookId: string; vendorLabel: string; status: string; onClose: () => void; onImported: () => void }) {
  const [parsed, setParsed] = useState<ParsedReturned | null>(null);
  const [fileName, setFileName] = useState('');
  const [report, setReport] = useState<ReturnedExcelReport | null>(null);
  const [markSubmitted, setMarkSubmitted] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<ReturnedExcelReport | null>(null);
  const [copied, setCopied] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  const post = (p: ParsedReturned, apply: boolean) => api.post<{ report: ReturnedExcelReport }>(`/api/admin/vendor-workbooks/${vendorWorkbookId}/returned-excel`, { ...p, apply, ...(apply ? { markSubmitted } : {}) }).then((r) => r.report);

  const pick = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    setError(null);
    setReport(null);
    setDone(null);
    try {
      const p = await parseReturnedExcel(await file.arrayBuffer());
      setFileName(file.name);
      setParsed(p);
      setReport(await post(p, false));
    } catch (e) {
      setParsed(null);
      setError(errorMessage(e));
    } finally {
      setBusy(false);
      if (input.current) input.current.value = '';
    }
  };
  const apply = async () => {
    if (!parsed) return;
    setBusy(true);
    setError(null);
    try {
      const r = await post(parsed, true);
      setDone(r);
      onImported();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const shown = done ?? report;
  const copy = () => {
    if (!shown?.message) return;
    void navigator.clipboard?.writeText(shown.message).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    }, () => undefined);
  };
  const locked = status === 'SUBMITTED' || status === 'ACCEPTED';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-navy-900/40 p-4" role="presentation" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" aria-label={`Upload returned Excel for ${vendorLabel}`} className="flex max-h-[90vh] w-full max-w-2xl flex-col rounded-lg bg-white p-3 shadow-xl">
        <h2 className="text-base font-semibold text-navy-900">Upload returned Excel</h2>
        <p className="mt-0.5 text-xs text-navy-600">{vendorLabel}</p>
        <div className="mt-3 min-h-0 flex-1 space-y-3 overflow-y-auto text-sm text-navy-700">
          <p className="text-xs text-navy-500">
            Use the file you e-mailed to the vendor (from &quot;Excel for the vendor&quot;) and that they sent back. It is checked against the master first; nothing is saved until you press Import.
          </p>
          {locked && <p className="rounded-md border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs text-amber-900">This workbook is already {status.toLowerCase()}. You can check a file, but to import you must first ask for changes.</p>}
          <input ref={input} type="file" accept=".xlsx" className="hidden" data-testid="returned-excel-file" onChange={(e) => void pick(e.target.files?.[0])} />
          <Button variant="secondary" icon={<UploadIcon />} disabled={busy} onClick={() => input.current?.click()}>
            {fileName ? `Choose another file (now: ${fileName})` : 'Choose the returned Excel file'}
          </Button>
          {busy && <p className="text-xs text-navy-500">Working…</p>}
          {error && (
            <p role="alert" className="text-xs text-red-700">
              {error}
            </p>
          )}
          {shown && (
            <>
              <div data-testid="returned-summary" className="grid grid-cols-2 gap-1.5 text-xs sm:grid-cols-4">
                {[
                  ['Rows in file', shown.rowsInFile],
                  ['Rows deleted', shown.rowsDeleted],
                  ['Rows added', shown.rowsAdded],
                  ['Locked cells changed', shown.lockedChanged],
                ].map(([label, n]) => (
                  <div key={label} className={`rounded-md border px-2 py-1.5 ${Number(n) > 0 && label !== 'Rows in file' ? 'border-red-300 bg-red-50 text-red-800' : 'border-navy-200 bg-navy-50'}`}>
                    <div className="text-[10px] uppercase text-navy-500">{label}</div>
                    <div className="text-base font-semibold">{n}</div>
                  </div>
                ))}
              </div>
              <p className="text-xs">
                {done ? (
                  <strong>
                    Imported {done.answersImported} answer(s)
                    {done.submitted ? ' and recorded the workbook as submitted: it is ready for your review.' : '.'}
                  </strong>
                ) : (
                  <>
                    <strong>{shown.answersToImport}</strong> answer(s) the vendor was allowed to give will be imported.
                  </>
                )}
              </p>
              {shown.issues.length > 0 && (
                <ul className="max-h-40 space-y-0.5 overflow-y-auto rounded-md border border-navy-200 p-2 text-xs" data-testid="returned-issues">
                  {shown.issues.map((i, n) => (
                    <li key={n}>{i.text}</li>
                  ))}
                </ul>
              )}
              {shown.message ? (
                <div>
                  <div className="mb-1 flex items-center justify-between">
                    <span className="text-xs font-medium text-navy-800">Message for the vendor (copy into your e-mail)</span>
                    <IconButton label={copied ? 'Copied' : 'Copy message'} onClick={copy}>
                      <CopyIcon />
                    </IconButton>
                  </div>
                  <textarea readOnly rows={8} value={shown.message} className="w-full rounded-md border border-navy-200 bg-navy-50 p-2 text-xs text-navy-900" data-testid="returned-message" />
                </div>
              ) : (
                <p className="text-xs text-emerald-700">No rows were deleted or added and no locked cell was changed. Nothing to tell the vendor.</p>
              )}
              {!done && !locked && (
                <label className="flex items-center gap-2 text-xs text-navy-700">
                  <input type="checkbox" data-testid="returned-mark-submitted" checked={markSubmitted} onChange={(e) => setMarkSubmitted(e.target.checked)} />
                  Also record the workbook as submitted by the vendor (so it appears in your review and comparison)
                </label>
              )}
            </>
          )}
        </div>
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            {done ? 'Close' : 'Cancel'}
          </Button>
          {!done && (
            <Button data-testid="returned-import" disabled={busy || !parsed || !report || locked} onClick={() => void apply()}>
              Import answers
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
