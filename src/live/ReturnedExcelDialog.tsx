import { DropConfirm } from './DropConfirm';
import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/Button';
import { CopyIcon, IconButton, UploadIcon } from '@/components/ui/IconButton';
import { api } from '@/lib/api';
import { useAutoClose } from '@/lib/use-auto-close';
import { errorMessage } from '@/lib/use-load';
import { parseReturnedExcel, type ParsedReturned } from '@/lib/export/returned-excel';
import type { ReturnedExcelReport } from '@shared/schemas/returned-excel';

/** The calendar date (YYYY-MM-DD) of a moment in Indian time, as the app shows its dates. */
function istDate(iso: string): string {
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso));
  return p;
}

/**
 * Admin only. For a vendor who returns the Excel file by e-mail: pick the file, see what the vendor changed against the master
 * (deleted / added rows, changed locked cells), copy the message for the vendor, and import the answers they were allowed to give.
 */
export function ReturnedExcelDialog({ vendorWorkbookId, vendorLabel, status, submittedAt, initialFile, onClose, onImported }: { initialFile?: File | null; vendorWorkbookId: string; vendorLabel: string; status: string; submittedAt?: string | null; onClose: () => void; onImported: () => void }) {
  const [parsed, setParsed] = useState<ParsedReturned | null>(null);
  const [fileName, setFileName] = useState('');
  const [report, setReport] = useState<ReturnedExcelReport | null>(null);
  const locked = status === 'SUBMITTED' || status === 'ACCEPTED';
  const [markSubmitted, setMarkSubmitted] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<ReturnedExcelReport | null>(null);
  const [copied, setCopied] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  // The date the vendor filled the file: read from the comment column header, else typed by the Admin. dd-mm-yy only; anything else is asked.
  const [dateText, setDateText] = useState(''); // YYYY-MM-DD from the date box
  const [dateTouched, setDateTouched] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savedAs, setSavedAs] = useState<string | null>(null);
  const [laterDate, setLaterDate] = useState(() => (submittedAt ? istDate(submittedAt) : ''));

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  const detected = report?.filledOn ?? null;
  const filledOn = !markSubmitted ? undefined : dateTouched || !detected ? (dateText ? `${dateText}T12:00:00+05:30` : undefined) : detected;
  const dateShown = dateTouched ? dateText : detected ? istDate(detected) : dateText;
  const post = (p: ParsedReturned, apply: boolean) => api.post<{ report: ReturnedExcelReport }>(`/api/admin/vendor-workbooks/${vendorWorkbookId}/returned-excel`, { ...p, apply, ...(apply ? { markSubmitted: markSubmitted && !locked, ...(filledOn ? { filledOn } : {}) } : {}) }).then((r) => r.report);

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
      const r = await post(p, false);
      setReport(r);
      setDateTouched(false);
      setDateText(r.filledOn ? istDate(r.filledOn) : '');
    } catch (e) {
      setParsed(null);
      setError(errorMessage(e));
    } finally {
      setBusy(false);
      if (input.current) input.current.value = '';
    }
  };
  const started = useRef(false);
  useEffect(() => {
    if (initialFile && !started.current) {
      started.current = true;
      void pick(initialFile);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialFile]);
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
  // After the import (or after a saved submission date) the window closes by itself two seconds later. When there is a message for the
  // vendor to copy it stays open, so the message is not lost.
  const finished = (done !== null && !done.message) || savedAs !== null;
  useAutoClose(finished, onClose);
  const needDate = markSubmitted && !locked && !filledOn;
  const saveLater = async () => {
    if (!laterDate) return;
    setSaving(true);
    setError(null);
    try {
      await api.put(`/api/admin/vendor-workbooks/${vendorWorkbookId}/submission-date`, { filledOn: `${laterDate}T12:00:00+05:30` });
      setSavedAs(laterDate);
      onImported();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-navy-900/40 p-4" role="presentation" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" aria-label={`Upload returned Excel for ${vendorLabel}`} className="flex max-h-[90vh] w-full max-w-2xl flex-col rounded-lg bg-white p-3 shadow-xl">
        <h2 className="text-base font-semibold text-navy-900">Upload returned Excel</h2>
        <p className="mt-0.5 text-xs text-navy-600">{vendorLabel}</p>
        <div className="mt-3 min-h-0 flex-1 space-y-3 overflow-y-auto text-sm text-navy-700">
          <p className="text-xs text-navy-500">
            Use the file you e-mailed to the vendor (from &quot;Download excel for vendor&quot;) and that they sent back. It is checked against the master first; nothing is saved until you press Import.
          </p>
          {locked && <p className="rounded-md border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs text-amber-900">This workbook is already {status.toLowerCase()}. Importing changes the answers in it; it stays {status.toLowerCase()}.</p>}
          {locked && submittedAt && (
            <div className="rounded-md border border-navy-200 bg-navy-50 px-3 py-2 text-xs text-navy-800" data-testid="submission-date-edit">
              <label className="flex flex-wrap items-center gap-2">
                <span className="font-medium">Submission date (shown in the vendor comment column header)</span>
                <input type="date" value={laterDate} max={istDate(new Date().toISOString())} onChange={(e) => { setLaterDate(e.target.value); setSavedAs(null); }} className="h-8 rounded-md border border-navy-200 bg-white px-2 text-xs text-navy-900" />
                <Button size="sm" variant="secondary" icon={false} disabled={saving || !laterDate || laterDate === istDate(submittedAt)} onClick={() => void saveLater()}>
                  {saving ? 'Saving…' : 'Save date'}
                </Button>
              </label>
              {savedAs && <p className="mt-1 text-emerald-700">Date saved: {savedAs}.</p>}
            </div>
          )}
          <input ref={input} type="file" accept=".xlsx" className="hidden" data-testid="returned-excel-file" onChange={(e) => void pick(e.target.files?.[0])} />
          <DropArea busy={busy} label={fileName ? `${fileName} - drop another file here, or click to choose` : 'Drop the returned Excel file here, or click to choose it'} onFile={(f) => void pick(f)} onClick={() => input.current?.click()} />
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
              {!done && !locked && markSubmitted && (
                <div data-testid="returned-date" className={`rounded-md border px-3 py-2 text-xs ${needDate ? 'border-amber-300 bg-amber-50 text-amber-900' : 'border-navy-200 bg-navy-50 text-navy-800'}`}>
                  <label className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">Date the vendor filled the file</span>
                    <input type="date" data-testid="returned-date-input" value={dateShown} max={istDate(new Date().toISOString())} onChange={(e) => { setDateText(e.target.value); setDateTouched(true); }} className="h-8 rounded-md border border-navy-200 bg-white px-2 text-xs text-navy-900" />
                  </label>
                  <p className="mt-1">
                    {!dateTouched && detected ? 'Read from the comment column header in the file. ' : ''}
                    {!detected && report?.dateNote ? `${report.dateNote} ` : ''}
                    {needDate ? 'Please enter the date. ' : ''}
                    It becomes the submission date and the date in the vendor comment column header. You can change it later.
                  </p>
                </div>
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
            <Button data-testid="returned-import" disabled={busy || !parsed || !report || needDate} onClick={() => void apply()}>
              Import answers
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}

const isExcel = (f: File | undefined) => !!f && /\.xlsx$/i.test(f.name);

/** A dashed area that takes a dropped .xlsx file (or opens the file chooser when clicked or used with the keyboard). */
function DropArea({ label, busy, onFile, onClick, compact = false }: { label: string; busy?: boolean; onFile: (f: File) => void; onClick: () => void; compact?: boolean }) {
  const [over, setOver] = useState(false);
  const [asked, setAsked] = useState<File | null>(null);
  return (
    <>
    {asked && (
      <DropConfirm fileName={asked.name} onCancel={() => setAsked(null)} onContinue={() => { setAsked(null); onFile(asked); }}>
        <p>Check this returned Excel file for this vendor&apos;s workbook. Nothing is saved until you press Import.</p>
      </DropConfirm>
    )}
    <div
      role="button"
      tabIndex={0}
      aria-label={label}
      data-testid="returned-drop"
      onClick={onClick}
      onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), onClick())}
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        const f = e.dataTransfer.files[0];
        if (isExcel(f)) setAsked(f!);
      }}
      className={`flex cursor-pointer items-center justify-center gap-2 rounded-md border-2 border-dashed text-center text-xs ${compact ? 'h-8 px-3' : 'px-3 py-5'} ${busy ? 'opacity-60' : ''} ${over || busy ? 'border-orange-400 bg-orange-100 text-orange-900' : 'border-navy-400 bg-white text-navy-600 hover:border-navy-600'}`}
    >
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <UploadIcon />
      </svg>
      <span>{label}</span>
    </div>
    </>
  );
}

/**
 * The toolbar's drop target for a vendor's returned Excel file: drop the file here (or click) and the check opens.
 * The Admin stays in their own login; nothing is saved until Import is pressed in the check.
 */
export function ReturnedExcelDrop({ onOpen }: { onOpen: (file: File | null) => void }) {
  const picker = useRef<HTMLInputElement>(null);
  return (
    <>
      <input ref={picker} type="file" accept=".xlsx" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) onOpen(f); if (picker.current) picker.current.value = ''; }} />
      <DropArea compact label="Drop returned Excel here" onFile={onOpen} onClick={() => picker.current?.click()} />
    </>
  );
}
