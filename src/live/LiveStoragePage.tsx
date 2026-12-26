import { useState } from 'react';
import { Button } from '@/components/ui/Button';
import { Badge, statusTone } from '@/components/ui/Badge';
import { useTable } from '@/components/ui/use-table';
import type { NeonProjectUsage, PackageStorageRow, StorageRow } from '@shared/schemas/reports';
import { Card } from '@/components/ui/Card';
import { PageHeader } from '@/components/ui/PageHeader';
import { Spinner } from '@/components/ui/Spinner';
import { adminApi } from '@/lib/admin-api';
import { errorMessage, useLoad } from '@/lib/use-load';
import { formatDateTime } from '@shared/format-datetime';
import { ErrorNote } from './ui';

const MB = 1024 * 1024;
export const mb = (bytes: number) => `${(bytes / MB).toFixed(3)} MB`;
export const sizeText = (bytes: number) => (bytes >= 1024 ** 3 ? `${(bytes / 1024 ** 3).toFixed(2)} GB` : mb(bytes));
const th = 'px-3 py-1.5 font-semibold';
const td = 'px-3 py-1.5';
const thb = 'px-3 py-1.5';

function NeonProjectsTable({ rows }: { rows: NeonProjectUsage[] }) {
  const t = useTable('storage-neon-projects', rows, [
    { head: 'Neon project', sort: (p) => p.name },
    { head: 'Branches', sort: (p) => p.branches },
    { head: 'Used', sort: (p) => p.usedBytes, text: (p) => mb(p.usedBytes) },
    { head: 'Limit per project', sort: (p) => p.limitBytes, text: (p) => sizeText(p.limitBytes) },
  ]);
  return (
    <>
    {t.bar}
    <table className="w-full text-left text-sm" data-testid="neon-projects">
      <thead className="border-b border-navy-100 bg-navy-50/60 text-xs uppercase text-navy-600">
        <tr>
          {t.th('Neon project', thb)}
          {t.th('Branches', thb)}
          {t.th('Used', thb)}
          {t.th('Limit per project', thb)}
          <th className={`${th} w-40`}>Used</th>
        </tr>
      </thead>
      <tbody className="divide-y divide-navy-100">
        {t.empty(5, 'No Neon projects.')}
        {t.items.map((g) => g.kind === 'group' ? t.headerRow(g, 5) : ((p) => (
          <tr key={p.id}>
            <td className={td}>{p.name}</td><td className={td}>{p.branches}</td><td className={td}>{mb(p.usedBytes)}</td><td className={td}>{sizeText(p.limitBytes)}</td>
            <td className={td}><Meter used={p.usedBytes} limit={p.limitBytes} label={`${p.name} used`} /></td>
          </tr>
        ))(g.row))}
      </tbody>
    </table>
    </>
  );
}

function VendorMbTable({ rows }: { rows: StorageRow[] }) {
  const t = useTable('storage-vendors', rows, [
    { head: 'Vendor', sort: (v) => v.name },
    { head: 'Status', sort: (v) => v.status, text: (v) => v.status ?? '—' },
    { head: 'MB consumed', sort: (v) => v.bytes, text: (v) => mb(v.bytes) },
  ]);
  return (
    <>
    {t.bar}
    <table className="w-full text-left text-sm" data-testid="by-vendor-mb">
      <thead className="border-b border-navy-100 bg-navy-50/60 text-xs uppercase text-navy-600">
        <tr>
          {t.th('Vendor', thb)}
          {t.th('Status', thb)}
          {t.th('MB consumed', `${thb} text-right`)}
        </tr>
      </thead>
      <tbody className="divide-y divide-navy-100">
        {t.items.map((g) => g.kind === 'group' ? t.headerRow(g, 3) : ((v) => (
          <tr key={v.id}>
            <td className={td}>{v.name} <span className="font-mono text-xs text-navy-500">{v.code}</span></td>
            <td className={td}>{v.status ? <Badge tone={statusTone(v.status)}>{v.status}</Badge> : '—'}</td>
            <td className={`${td} text-right tabular-nums`}>{mb(v.bytes)}</td>
          </tr>
        ))(g.row))}
        {t.empty(3, 'No vendors yet.')}
      </tbody>
    </table>
    </>
  );
}

function PackageMbTable({ rows }: { rows: PackageStorageRow[] }) {
  const t = useTable('storage-packages', rows, [
    { head: 'Package', sort: (p) => p.name },
    { head: 'Status', sort: (p) => p.status },
    { head: 'Master', sort: (p) => p.masterBytes, text: (p) => mb(p.masterBytes) },
    { head: 'Vendors’ data', sort: (p) => p.vendorBytes, text: (p) => mb(p.vendorBytes) },
    { head: 'MB consumed', sort: (p) => p.bytes, text: (p) => mb(p.bytes) },
  ]);
  return (
    <>
    {t.bar}
    <table className="w-full text-left text-sm" data-testid="by-package-mb">
      <thead className="border-b border-navy-100 bg-navy-50/60 text-xs uppercase text-navy-600">
        <tr>
          {t.th('Package', thb)}
          {t.th('Status', thb)}
          {t.th('Master', `${thb} text-right`)}
          {t.th('Vendors’ data', `${thb} text-right`)}
          {t.th('MB consumed', `${thb} text-right`)}
        </tr>
      </thead>
      <tbody className="divide-y divide-navy-100">
        {t.items.map((g) => g.kind === 'group' ? t.headerRow(g, 5) : ((p) => (
          <tr key={p.id}>
            <td className={td}>{p.name} <span className="font-mono text-xs text-navy-500">{p.code}</span></td>
            <td className={td}><Badge tone={statusTone(p.status)}>{p.status}</Badge></td>
            <td className={`${td} text-right tabular-nums`}>{mb(p.masterBytes)}</td><td className={`${td} text-right tabular-nums`}>{mb(p.vendorBytes)}</td><td className={`${td} text-right tabular-nums`}>{mb(p.bytes)}</td>
          </tr>
        ))(g.row))}
        {t.empty(5, 'No packages yet.')}
      </tbody>
    </table>
    </>
  );
}

function Meter({ used, limit, label }: { used: number; limit: number; label: string }) {
  const pct = limit > 0 ? Math.min(100, (used / limit) * 100) : 0;
  const tone = pct >= 90 ? 'bg-red-400' : pct >= 70 ? 'bg-amber-400' : 'bg-emerald-400';
  return (
    <div role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pct)} className="h-2.5 w-full min-w-24 overflow-hidden rounded-full bg-navy-100">
      <div className={`h-full ${tone}`} style={{ width: `${pct}%` }} />
    </div>
  );
}

/** One click saves the whole database as a file on this computer. Nothing is read until the button is pressed. */
function BackupCard({ readBytes }: { readBytes: number }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const run = async () => {
    setBusy(true);
    setError(null);
    setSaved(null);
    try {
      const { blob, records } = await adminApi.downloadBackup();
      const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date()).map((x) => [x.type, x.value]));
      const name = `BHQ-backup-${p.year}-${p.month}-${p.day}-${p.hour}${p.minute}.jsonl.gz`;
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      setSaved(`${name} (${mb(blob.size)}, ${records.toLocaleString('en-IN')} records) was sent to your Downloads folder.`);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card title="Full backup">
      <div className="space-y-2 px-3 py-2 text-sm" data-testid="backup-card">
        <p>Saves all workbooks, answers, history, pictures, vendors, users and settings as one file on this computer. Keep it somewhere safe: it holds every vendor&apos;s data.</p>
        <Button icon={false} onClick={() => void run()} disabled={busy} data-testid="backup-download">{busy ? 'Preparing the backup…' : 'Download full backup'}</Button>
        <div aria-live="polite">
          {saved && <p className="text-emerald-800" data-testid="backup-saved">{saved}</p>}
        </div>
        <ErrorNote message={error} />
        <p className="text-xs text-navy-500">Each backup reads roughly {mb(readBytes)} or more from Neon, which counts towards the monthly transfer allowance. Passwords (sign-in and Excel file) and open sign-in sessions are not in the file. It cannot be opened in Excel; it is restored into an empty database with scripts/restore-backup.ts.</p>
      </div>
    </Card>
  );
}

/** Vendor-wise and package-wise MB consumed, plus how much of the Neon capacity (all apps in the account) is used. */
export function LiveStoragePage() {
  const { data, error, loading } = useLoad(() => adminApi.storageReport(), []);
  const neon = data?.neon;
  const free = neon ? Math.max(0, neon.totalLimitBytes - neon.usedBytes) : 0;
  return (
    <>
      <PageHeader title="Storage usage (MB)" description="Data stored for each vendor and each package (master workbook), and the Neon capacity used by all apps in the account." />
      <ErrorNote message={error} />
      {loading && !data && <Spinner label="Loading storage usage" />}
      {data && neon && (
        <div className="space-y-3">
          <Card title="Neon capacity (all apps in this Neon account)">
            {!neon.configured ? (
              <p className="px-3 py-3 text-sm text-navy-700" data-testid="neon-unconfigured">
                Not available yet: the server has no <code className="font-mono">NEON_API_KEY</code>. Add a Neon API key to the Vercel environment variables (server-side only) to see the used and free capacity of every Neon project.
              </p>
            ) : neon.error ? (
              <p role="alert" className="px-3 py-3 text-sm text-red-800">Could not read Neon capacity: {neon.error}</p>
            ) : (
              <div className="space-y-2 p-3 text-sm" data-testid="neon-capacity">
                <div className="grid gap-3 sm:grid-cols-4">
                  <div><p className="text-xs uppercase text-navy-500">Total capacity</p><p className="text-lg font-semibold" data-testid="neon-total">{sizeText(neon.totalLimitBytes)}</p></div>
                  <div><p className="text-xs uppercase text-navy-500">Used (all projects)</p><p className="text-lg font-semibold" data-testid="neon-used">{sizeText(neon.usedBytes)}</p></div>
                  <div><p className="text-xs uppercase text-navy-500">Free</p><p className="text-lg font-semibold" data-testid="neon-free">{sizeText(free)}</p></div>
                  <div><p className="text-xs uppercase text-navy-500">Of free capacity used</p><p className="text-lg font-semibold">{neon.totalLimitBytes ? ((neon.usedBytes / neon.totalLimitBytes) * 100).toFixed(1) : '0.0'}%</p></div>
                </div>
                <Meter used={neon.usedBytes} limit={neon.totalLimitBytes} label="Neon capacity used" />
                <NeonProjectsTable rows={neon.projects} />
                <p className="text-xs text-navy-500">
                  Limits: {sizeText(neon.perProjectLimitBytes)} per project and {sizeText(neon.totalLimitBytes)} in total (Neon Free plan figures from Neon&apos;s plans page; set NEON_PROJECT_LIMIT_GB / NEON_TOTAL_LIMIT_GB if your plan differs). Used = logical size summed over branches. Read {neon.fetchedAt ? formatDateTime(neon.fetchedAt) : '—'}.
                </p>
              </div>
            )}
          </Card>
          <Card title="This app's database">
            <p className="px-3 py-2 text-sm" data-testid="db-size">
              {data.databaseName ?? 'Database'}: <strong>{data.databaseBytes === null ? 'size not available' : mb(data.databaseBytes)}</strong>{' '}
              <Badge tone="neutral">{`${mb(data.attributedBytes)} attributed to vendors/packages below`}</Badge>
            </p>
            <p className="px-3 pb-2 text-xs text-navy-500">Per-vendor and per-package figures are the stored row data (MB). Indexes, free space, users and audit logs are in the database size above but not attributed.</p>
          </Card>
          <BackupCard readBytes={data.attributedBytes} />
          <div className="grid gap-3 lg:grid-cols-2">
            <Card title="Vendor-wise: MB consumed">
              <VendorMbTable rows={data.vendors} />
            </Card>
            <Card title="Package-wise: MB consumed">
              <PackageMbTable rows={data.packages} />
            </Card>
          </div>
        </div>
      )}
    </>
  );
}
