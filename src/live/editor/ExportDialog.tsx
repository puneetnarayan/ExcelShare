import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/Button';
import type { ComparisonExportOptions } from '@/lib/export/comparison-model';
import type { ExportFormat } from '@/lib/export/names';
import type { ExportOptions } from '@/lib/export/types';
import { useAutoClose } from '@/lib/use-auto-close';
import { errorMessage } from '@/lib/use-load';
import { ErrorNote } from '../ui';

type Props =
  | { kind: 'workbook'; title: string; hint?: string; onRun: (format: ExportFormat, options: ExportOptions) => Promise<string>; onClose: () => void }
  | { kind: 'comparison'; title: string; hint?: string; onRun: (format: ExportFormat, options: ComparisonExportOptions) => Promise<string>; onClose: () => void };

/** Choose Excel or PDF and what to include, then download. */
export function ExportDialog(props: Props) {
  const { title, hint, onClose } = props;
  const [format, setFormat] = useState<ExportFormat>('xlsx');
  const [infoSheet, setInfoSheet] = useState(false);
  const [summary, setSummary] = useState(true);
  const [lines, setLines] = useState<ComparisonExportOptions['lines']>('all');
  const [pending, setPending] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  // Closes by itself two seconds after the file was downloaded.
  useAutoClose(done !== null, onClose);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && !busy && onClose();
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [busy, onClose]);

  async function run() {
    setBusy(true);
    setError(null);
    setDone(null);
    try {
      const name = props.kind === 'workbook' ? await props.onRun(format, { infoSheet }) : await props.onRun(format, { summary, lines, pending });
      setDone(name);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-navy-900/40 p-4" role="presentation" onMouseDown={(e) => e.target === e.currentTarget && !busy && onClose()}>
      <div role="dialog" aria-modal="true" aria-label={title} data-testid="export-dialog" className="w-full max-w-md space-y-2.5 rounded-lg bg-white p-3 shadow-xl">
        <h2 className="text-base font-semibold text-navy-900">{title}</h2>
        {hint && <p className="text-xs text-navy-600">{hint}</p>}
        <ErrorNote message={error} />
        <fieldset className="space-y-1.5">
          <legend className="mb-1 text-sm font-medium text-navy-800">File type</legend>
          <label className="flex items-center gap-2 text-sm">
            <input type="radio" name="fmt" checked={format === 'xlsx'} onChange={() => setFormat('xlsx')} data-testid="export-xlsx" />
            Excel (.xlsx): editable, keeps formulas, formats, merged cells and sizes
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input type="radio" name="fmt" checked={format === 'pdf'} onChange={() => setFormat('pdf')} data-testid="export-pdf" />
            PDF (.pdf): for reading and sharing
          </label>
        </fieldset>
        {props.kind === 'workbook' ? (
          format === 'xlsx' && (
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" checked={infoSheet} onChange={(e) => setInfoSheet(e.target.checked)} className="mt-1" />
              <span>
                Add an <strong>Export info</strong> sheet (workbook details, and each column&apos;s name, type, who fills it, mandatory, options)
              </span>
            </label>
          )
        ) : (
          <fieldset className="space-y-1.5">
            <legend className="mb-1 text-sm font-medium text-navy-800">Include</legend>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={summary} onChange={(e) => setSummary(e.target.checked)} />
              Vendor summary (status, completion, mandatory pending)
            </label>
            <label className="flex items-center gap-2 text-sm">
              Comparison:
              <select className="h-8 rounded-md border border-navy-200 bg-white px-2 text-sm" value={lines} onChange={(e) => setLines(e.target.value as ComparisonExportOptions['lines'])} data-testid="export-lines">
                <option value="all">All compared fields</option>
                <option value="differences">Differences only</option>
                <option value="none">Not included</option>
              </select>
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={pending} onChange={(e) => setPending(e.target.checked)} />
              List of pending (unanswered) fields
            </label>
          </fieldset>
        )}
        {done && (
          <p role="status" className="rounded-md bg-emerald-50 px-3 py-2 text-sm text-emerald-800" data-testid="export-done">
            Downloaded {done}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            {done ? 'Close' : 'Cancel'}
          </Button>
          <Button onClick={() => void run()} disabled={busy || (props.kind === 'comparison' && !summary && lines === 'none' && !pending)} data-testid="export-run">
            {busy ? 'Preparing…' : 'Download'}
          </Button>
        </div>
      </div>
    </div>
  );
}
