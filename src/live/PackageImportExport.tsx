import { useRef, useState } from 'react';
import type { PackageImportResult, PackageImportRow } from '@shared/schemas/package-import';
import type { AdminCategory } from '@shared/schemas/admin';
import { Button } from '@/components/ui/Button';
import { adminApi } from '@/lib/admin-api';
import { ApiError } from '@/lib/api';
import { useAutoClose } from '@/lib/use-auto-close';
import { errorMessage as apiErrorMessage } from '@/lib/use-load';

/** Messages of this screen's own errors (unreadable file, nothing to export) are shown as written; API errors keep their usual handling. */
const errorMessage = (e: unknown): string => (e instanceof Error && !(e instanceof ApiError) ? e.message : apiErrorMessage(e));
import { downloadPackages, parsePackageSheet } from '@/lib/vendor-sheet';
import { useDepartment } from './department';
import { ExportPicker } from './ExportPicker';
import { ErrorNote } from './ui';

/** Export (with a choice of packages) and import of the department's packages as an Excel sheet. */
export function PackageImportExport({ packages, onChanged }: { packages: AdminCategory[]; onChanged: () => void }) {
  const dept = useDepartment();
  const label = dept.current?.name ?? 'packages';
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState<'export' | 'read' | 'apply' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [file, setFile] = useState<{ name: string; rows: PackageImportRow[] } | null>(null);
  const [preview, setPreview] = useState<PackageImportResult | null>(null);
  const [done, setDone] = useState<PackageImportResult | null>(null);
  const input = useRef<HTMLInputElement>(null);

  async function exportChosen(ids: string[]) {
    setBusy('export');
    try {
      const pick = new Set(ids);
      await downloadPackages(
        packages.filter((c) => pick.has(c.id)).map((c) => ({ code: c.code, name: c.name, description: c.description ?? '', status: c.status, workbooks: c.workbookCount })),
        label,
      );
      setPicking(false);
    } catch (e) {
      setError(errorMessage(e));
      setPicking(false);
    } finally {
      setBusy(null);
    }
  }

  async function pick(f: File | undefined) {
    if (!f) return;
    setBusy('read');
    setError(null);
    setPreview(null);
    setDone(null);
    setFile(null);
    try {
      const rows = await parsePackageSheet(f);
      if (rows.length === 0) throw new Error('The sheet has a header but no package rows.');
      setFile({ name: f.name, rows });
      setPreview(await adminApi.importPackages({ dryRun: true, rows }));
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(null);
      if (input.current) input.current.value = '';
    }
  }

  async function apply() {
    if (!file) return;
    setBusy('apply');
    setError(null);
    try {
      setDone(await adminApi.importPackages({ dryRun: false, rows: file.rows }));
      setPreview(null);
      setFile(null);
      onChanged();
    } catch (e) {
      setError(errorMessage(e));
      onChanged();
    } finally {
      setBusy(null);
    }
  }
  const close = () => {
    setFile(null);
    setPreview(null);
    setDone(null);
    setError(null);
  };
  // Closes by itself two seconds after a clean import (rows with issues stay on screen to be read).
  useAutoClose(!!done && done.issues.length === 0, () => close());

  return (
    <>
      <Button
        variant="secondary"
        onClick={() => (packages.length === 0 ? setError('There are no packages to export yet.') : setPicking(true))}
        disabled={busy !== null}
      >
        Export packages
      </Button>
      <Button variant="secondary" onClick={() => input.current?.click()} disabled={busy !== null}>
        {busy === 'read' ? 'Reading…' : 'Import packages'}
      </Button>
      <input ref={input} type="file" accept=".xlsx" className="hidden" onChange={(e) => void pick(e.target.files?.[0])} aria-label="Packages Excel file" />
      {picking && (
        <ExportPicker
          title="Export packages"
          noun="package"
          items={packages.map((c) => ({ id: c.id, label: c.code, detail: `${c.name} · ${c.workbookCount} workbook${c.workbookCount === 1 ? '' : 's'}` }))}
          busy={busy === 'export'}
          onExport={(ids) => void exportChosen(ids)}
          onClose={() => setPicking(false)}
        />
      )}
      {(error || file || done) && (
        <div className="fixed inset-0 z-50 flex items-start justify-center overflow-auto bg-navy-900/40 p-4" role="presentation">
          <div role="dialog" aria-modal="true" aria-label="Import packages" className="mt-10 w-full max-w-xl rounded-lg bg-white p-4 shadow-xl">
            <h2 className="text-base font-semibold text-navy-900">{file || done ? `Import packages into ${label}` : 'Packages'}</h2>
            <ErrorNote message={error} />
            {(file && preview) || done ? (
              <div className="mt-2 space-y-2 text-sm text-navy-700">
                {file && preview && <p><b>{file.name}</b>: {file.rows.length} row{file.rows.length === 1 ? '' : 's'} read. Nothing has been saved yet.</p>}
                {(() => {
                  const r = (done ?? preview)!;
                  return (
                    <>
                      <ul className="list-disc pl-5">
                        <li>{r.created} package{r.created === 1 ? '' : 's'} {done ? 'created' : 'will be created'}</li>
                        <li>{r.existing} code{r.existing === 1 ? '' : 's'} already in this department, left unchanged</li>
                      </ul>
                      {r.issues.length > 0 && (
                        <ul className="max-h-48 list-disc space-y-0.5 overflow-auto pl-5 text-navy-600">
                          {r.issues.slice(0, 100).map((i, n) => <li key={n}>Row {i.row}: {i.message}</li>)}
                        </ul>
                      )}
                      <div className="flex justify-end gap-2 pt-2">
                        <Button variant="secondary" onClick={close} disabled={busy === 'apply'}>{done ? 'Close' : 'Cancel'}</Button>
                        {!done && <Button onClick={apply} disabled={busy === 'apply' || r.created === 0}>{busy === 'apply' ? 'Importing…' : 'Import now'}</Button>}
                      </div>
                    </>
                  );
                })()}
              </div>
            ) : (
              <div className="flex justify-end pt-2"><Button variant="secondary" onClick={close}>Close</Button></div>
            )}
          </div>
        </div>
      )}
    </>
  );
}
