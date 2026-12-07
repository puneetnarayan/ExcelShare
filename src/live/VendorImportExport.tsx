import { useRef, useState } from 'react';
import type { VendorDirectoryRow, VendorImportResult, VendorImportRow } from '@shared/schemas/vendor-import';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { adminApi } from '@/lib/admin-api';
import { ApiError } from '@/lib/api';
import { errorMessage as apiErrorMessage } from '@/lib/use-load';

/** Messages of this screen's own errors (unreadable file, nothing to export) are shown as written; API errors keep their usual handling. */
const errorMessage = (e: unknown): string => (e instanceof Error && !(e instanceof ApiError) ? e.message : apiErrorMessage(e));
import { batchRows, downloadNewLogins, downloadVendorDirectory, parseVendorSheet } from '@/lib/vendor-sheet';
import { useDepartment } from './department';
import { ExportPicker, type PickItem } from './ExportPicker';
import { ErrorNote } from './ui';

const BATCH = 50;
const sum = (a: VendorImportResult, b: VendorImportResult): VendorImportResult => ({
  dryRun: b.dryRun,
  vendorsCreated: a.vendorsCreated + b.vendorsCreated,
  vendorsExisting: a.vendorsExisting + b.vendorsExisting,
  usersCreated: a.usersCreated + b.usersCreated,
  usersSkipped: a.usersSkipped + b.usersSkipped,
  issues: [...a.issues, ...b.issues],
  logins: [...a.logins, ...b.logins],
});
const EMPTY: VendorImportResult = { dryRun: true, vendorsCreated: 0, vendorsExisting: 0, usersCreated: 0, usersSkipped: 0, issues: [], logins: [] };

/** Export / import of the department's vendors and their users as an Excel sheet. */
export function VendorImportExport({ onChanged }: { onChanged: () => void }) {
  const dept = useDepartment();
  const label = dept.current?.name ?? 'vendors';
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<'export' | 'read' | 'apply' | null>(null);
  const [file, setFile] = useState<{ name: string; rows: VendorImportRow[]; ignored: string[] } | null>(null);
  const [preview, setPreview] = useState<VendorImportResult | null>(null);
  const [done, setDone] = useState<VendorImportResult | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const [directory, setDirectory] = useState<VendorDirectoryRow[] | null>(null);

  async function openExport() {
    setBusy('export');
    setError(null);
    try {
      const { rows } = await adminApi.vendorDirectory();
      if (rows.length === 0) throw new Error('There are no vendors to export yet.');
      setDirectory(rows);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  }

  const items: PickItem[] = (() => {
    const m = new Map<string, PickItem & { users: number }>();
    for (const r of directory ?? []) {
      const it = m.get(r.code) ?? { id: r.code, label: r.code, detail: r.name, users: 0 };
      if (r.userEmail) it.users++;
      m.set(r.code, it);
    }
    return [...m.values()].map((i) => ({ id: i.id, label: i.label, detail: `${i.detail ?? ''} · ${i.users} user${i.users === 1 ? '' : 's'}` }));
  })();

  async function exportChosen(codes: string[]) {
    setBusy('export');
    try {
      const pick = new Set(codes);
      await downloadVendorDirectory((directory ?? []).filter((r) => pick.has(r.code)), label);
      setDirectory(null);
    } catch (e) {
      setError(errorMessage(e));
      setDirectory(null);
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
      const parsed = await parseVendorSheet(f);
      if (parsed.rows.length === 0) throw new Error('The sheet has a header but no vendor rows.');
      setFile({ name: f.name, rows: parsed.rows, ignored: parsed.ignoredColumns });
      setPreview(await adminApi.importVendors({ dryRun: true, rows: parsed.rows }));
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
    let total = EMPTY;
    try {
      for (const rows of batchRows(file.rows, BATCH)) {
        total = sum(total, await adminApi.importVendors({ dryRun: false, rows }));
      }
      setDone({ ...total, dryRun: false });
      setPreview(null);
      setFile(null);
      onChanged();
    } catch (e) {
      // Whatever was created before the failure is real: show it so passwords are not lost.
      setDone(total.logins.length || total.vendorsCreated ? { ...total, dryRun: false } : null);
      setError(`${errorMessage(e)}${total.vendorsCreated || total.usersCreated ? ' The import stopped part-way; what was created so far is listed below. Run the import again to add the rest (existing vendors and e-mails are skipped).' : ''}`);
      onChanged();
    } finally {
      setBusy(null);
    }
  }

  function close() {
    setFile(null);
    setPreview(null);
    setDone(null);
    setError(null);
  }

  return (
    <>
      <Button variant="secondary" onClick={() => void openExport()} disabled={busy !== null}>
        {busy === 'export' ? 'Exporting…' : 'Export vendors'}
      </Button>
      <Button variant="secondary" onClick={() => input.current?.click()} disabled={busy !== null}>
        {busy === 'read' ? 'Reading…' : 'Import vendors'}
      </Button>
      <input ref={input} type="file" accept=".xlsx" className="hidden" onChange={(e) => void pick(e.target.files?.[0])} aria-label="Vendor Excel file" />
      {directory && <ExportPicker title="Export vendors" noun="vendor" items={items} busy={busy === 'export'} onExport={(c) => void exportChosen(c)} onClose={() => setDirectory(null)} />}
      {(error || file || done) && (
        <div className="fixed inset-0 z-50 flex items-start justify-center overflow-auto bg-navy-900/40 p-4" role="presentation">
          <div role="dialog" aria-modal="true" aria-label="Import vendors" className="mt-10 w-full max-w-2xl rounded-lg bg-white p-4 shadow-xl">
            <h2 className="text-base font-semibold text-navy-900">{file || done ? `Import vendors into ${label}` : 'Vendors'}</h2>
            <ErrorNote message={error} />
            {file && preview && (
              <div className="mt-2 space-y-2 text-sm text-navy-700">
                <p>
                  <b>{file.name}</b>: {file.rows.length} row{file.rows.length === 1 ? '' : 's'} read. Nothing has been saved yet.
                </p>
                <ul className="list-disc pl-5">
                  <li>{preview.vendorsCreated} new vendor{preview.vendorsCreated === 1 ? '' : 's'} will be created</li>
                  <li>{preview.vendorsExisting} vendor code{preview.vendorsExisting === 1 ? '' : 's'} already exist in this department and stay unchanged</li>
                  <li>{preview.usersCreated} sign-in account{preview.usersCreated === 1 ? '' : 's'} will be created (each with a temporary password, no e-mail is sent)</li>
                  <li>{preview.usersSkipped} user row{preview.usersSkipped === 1 ? '' : 's'} skipped</li>
                </ul>
                {file.ignored.length > 0 && <p className="text-navy-500">Ignored columns: {file.ignored.join(', ')}</p>}
                <Issues issues={preview.issues} />
                <div className="flex justify-end gap-2 pt-2">
                  <Button variant="secondary" onClick={close} disabled={busy === 'apply'}>
                    Cancel
                  </Button>
                  <Button onClick={apply} disabled={busy === 'apply' || (preview.vendorsCreated === 0 && preview.usersCreated === 0)}>
                    {busy === 'apply' ? 'Importing…' : 'Import now'}
                  </Button>
                </div>
              </div>
            )}
            {done && (
              <div className="mt-2 space-y-2 text-sm text-navy-700">
                <p>
                  Created {done.vendorsCreated} vendor{done.vendorsCreated === 1 ? '' : 's'} and {done.usersCreated} sign-in account{done.usersCreated === 1 ? '' : 's'}; {done.vendorsExisting} existing vendor code{done.vendorsExisting === 1 ? '' : 's'} left unchanged; {done.usersSkipped} user row{done.usersSkipped === 1 ? '' : 's'} skipped.
                </p>
                {done.logins.length > 0 && (
                  <Card className="border-amber-300 bg-amber-50 p-3">
                    <p className="font-medium text-amber-900">Temporary passwords are shown only now. Download them and hand them to the users; they must change them at first sign-in.</p>
                    <div className="mt-2">
                      <Button onClick={() => void downloadNewLogins(done.logins, label)}>Download new logins (.xlsx)</Button>
                    </div>
                  </Card>
                )}
                <Issues issues={done.issues} />
                <div className="flex justify-end pt-2">
                  <Button variant="secondary" onClick={close}>
                    Close
                  </Button>
                </div>
              </div>
            )}
            {!file && !done && (
              <div className="flex justify-end pt-2">
                <Button variant="secondary" onClick={close}>
                  Close
                </Button>
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
}

function Issues({ issues }: { issues: VendorImportResult['issues'] }) {
  if (issues.length === 0) return null;
  return (
    <div>
      <p className="font-medium text-navy-800">Notes ({issues.length})</p>
      <ul className="mt-1 max-h-48 list-disc space-y-0.5 overflow-auto pl-5 text-navy-600">
        {issues.slice(0, 100).map((i, n) => (
          <li key={n}>
            Row {i.row}: {i.message}
          </li>
        ))}
        {issues.length > 100 && <li>…and {issues.length - 100} more</li>}
      </ul>
    </div>
  );
}
