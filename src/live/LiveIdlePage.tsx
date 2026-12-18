import { useState } from 'react';
import { Badge, statusTone } from '@/components/ui/Badge';
import { Card } from '@/components/ui/Card';
import { PageHeader } from '@/components/ui/PageHeader';
import { Spinner } from '@/components/ui/Spinner';
import { Link } from '@/components/ui/AppLink';
import { adminApi } from '@/lib/admin-api';
import { useLoad } from '@/lib/use-load';
import { formatDateTime } from '@shared/format-datetime';
import { formatIdle } from '@shared/idle';
import { ErrorNote } from './ui';
import { SortTh } from '@/components/ui/SortHeader';
import { useGroupedList } from '@/components/ui/grouping';
import { useSort } from '@/lib/use-sort';
import type { IdleRow } from '@shared/schemas/reports';

const th = 'px-3 py-1.5 font-semibold';
const td = 'px-3 py-1.5 align-top';

/**
 * Vendors down the side, files (packages) across the top. Each cell is how long that file has gone untouched by one
 * side, with the file's status. Clicking a file's heading sorts the vendors by that file's untouched time.
 */
function IdleMatrix({ rows, now, pick, title, testId }: { rows: IdleRow[]; now: Date; pick: (r: IdleRow) => string | null; title: string; testId: string }) {
  const files = [...new Map(rows.map((r) => [r.packageCode, r.packageName])).entries()].sort((a, b) => a[0].localeCompare(b[0]));
  const vendors = [...new Map(rows.map((r) => [r.vendorId, r.vendorName])).entries()].map(([id, name]) => ({ id, name }));
  const cell = (vendorId: string, pkg: string) => rows.find((r) => r.vendorId === vendorId && r.packageCode === pkg);
  const idleMs = (vendorId: string, pkg: string): number | null => {
    const r = cell(vendorId, pkg);
    if (!r) return null;
    const at = pick(r);
    return now.getTime() - new Date(at ?? r.assignedAt).getTime();
  };
  const accessors: Record<string, (v: { id: string; name: string }) => string | number | null> = { vendor: (v) => v.name };
  for (const [code] of files) accessors[code] = (v) => idleMs(v.id, code);
  const { sorted, toggle, ariaSort, sort } = useSort(vendors, accessors);
  return (
    <Card title={title}>
      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm" data-testid={testId}>
          <thead className="border-b border-navy-100 bg-navy-50/60 text-xs uppercase text-navy-600">
            <tr>
              <SortTh label="Vendor" onSort={() => toggle('vendor')} ariaSort={ariaSort('vendor')} className={th} />
              {files.map(([code, name]) => (
                <SortTh key={code} label={<span title={name}>{code}</span>} onSort={() => toggle(code)} ariaSort={ariaSort(code)} className={th} />
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-navy-100">
            {sorted.length === 0 && (
              <tr>
                <td className={`${td} text-navy-500`} colSpan={files.length + 1}>No files.</td>
              </tr>
            )}
            {sorted.map((v) => (
              <tr key={v.id}>
                <td className={`${td} font-medium`}><Link to={`/admin/vendors/${v.id}`}>{v.name}</Link></td>
                {files.map(([code]) => {
                  const r = cell(v.id, code);
                  if (!r) return <td key={code} className={`${td} text-navy-300`}>—</td>;
                  const at = pick(r);
                  return (
                    <td key={code} className={td} data-testid={`${testId}-cell`}>
                      <Link to={`/admin/vendor-workbooks/${r.vendorWorkbookId}`} className="block">
                        <span className="block font-medium">{at ? formatIdle(at, now) : 'never'}</span>
                        <Badge tone={statusTone(r.status)}>{r.status.replace('_', ' ')}</Badge>
                      </Link>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {sort === null && <p className="px-3 py-1.5 text-[11px] text-navy-500">Click a file heading to sort vendors by how long that file has been untouched. “never” means no one on that side has worked on it yet.</p>}
    </Card>
  );
}

/** How long each vendor file has gone untouched by the Admin and by the vendor. Longest untouched first. */
export function LiveIdlePage() {
  const { data, error, loading } = useLoad(() => adminApi.idleReport(), []);
  const [hideDone, setHideDone] = useState(false);
  const now = data ? new Date(data.now) : new Date();
  const filtered = (data?.rows ?? []).filter((r) => !(hideDone && (r.status === 'SUBMITTED' || r.status === 'ACCEPTED')));
  const { sorted: rows, toggle, ariaSort } = useSort(filtered, {
    vendor: (r) => r.vendorName,
    file: (r) => r.workbookCode,
    status: (r) => r.status,
    idle: (r) => now.getTime() - new Date(r.lastTouchedAt).getTime(),
    vendorAt: (r) => (r.lastVendorAt ? new Date(r.lastVendorAt).getTime() : null),
    adminAt: (r) => (r.lastAdminAt ? new Date(r.lastAdminAt).getTime() : null),
  });
  const grp = useGroupedList('idle', rows, [['Vendor', (r) => r.vendorName], ['File', (r) => r.workbookCode], ['Status', (r) => r.status.replace('_', ' ')]]);
  return (
    <>
      <PageHeader title="Time since last touched" description="For every active vendor file: how long since anyone (vendor or Admin) last worked on it. Longest untouched first." />
      <ErrorNote message={error} />
      {loading && !data && <Spinner label="Loading" />}
      {data && (
        <Card>
          <div className="flex items-center gap-3 border-b border-navy-100 px-3 py-2 text-xs text-navy-600">
            <label className="flex items-center gap-1.5">
              <input type="checkbox" data-testid="hide-done" checked={hideDone} onChange={(e) => setHideDone(e.target.checked)} />
              Hide submitted and approved files
            </label>
            <span className="ml-auto">{rows.length} file{rows.length === 1 ? '' : 's'}</span>
          </div>
          <div className="overflow-x-auto">
            {grp.bar}
            <table className="w-full text-left text-sm" data-testid="idle-table">
              <thead className="border-b border-navy-100 bg-navy-50/60 text-xs uppercase text-navy-600">
                <tr>
                  <SortTh label="Vendor" onSort={() => toggle('vendor')} ariaSort={ariaSort('vendor')} drag={grp.drag('Vendor')} className={th} />
                  <SortTh label="File" onSort={() => toggle('file')} ariaSort={ariaSort('file')} drag={grp.drag('File')} className={th} />
                  <SortTh label="Status" onSort={() => toggle('status')} ariaSort={ariaSort('status')} drag={grp.drag('Status')} className={th} />
                  <SortTh label="Untouched for" onSort={() => toggle('idle')} ariaSort={ariaSort('idle')} className={th} />
                  <SortTh label="Last by vendor" onSort={() => toggle('vendorAt')} ariaSort={ariaSort('vendorAt')} className={th} />
                  <SortTh label="Last by Admin" onSort={() => toggle('adminAt')} ariaSort={ariaSort('adminAt')} className={th} />
                </tr>
              </thead>
              <tbody className="divide-y divide-navy-100">
                {rows.length === 0 && (
                  <tr>
                    <td className={`${td} text-navy-500`} colSpan={6}>
                      No files.
                    </td>
                  </tr>
                )}
                {grp.items.map((g) => g.kind === 'group' ? grp.headerRow(g, 6) : ((r) => (
                  <tr key={r.vendorWorkbookId}>
                    <td className={td}>
                      <Link to={`/admin/vendors/${r.vendorId}`}>{r.vendorName}</Link>
                    </td>
                    <td className={td}>
                      <Link to={`/admin/vendor-workbooks/${r.vendorWorkbookId}`}>{r.workbookCode}</Link> <span className="text-xs text-navy-500">{r.packageName}</span>
                    </td>
                    <td className={td}>
                      <Badge tone={statusTone(r.status)}>{r.status.replace('_', ' ')}</Badge>
                    </td>
                    <td className={`${td} font-medium`} data-testid="idle-for">
                      {formatIdle(r.lastTouchedAt, now)}
                    </td>
                    <td className={`${td} text-xs`}>{r.lastVendorAt ? `${formatDateTime(r.lastVendorAt)} (${formatIdle(r.lastVendorAt, now)} ago)` : 'never'}</td>
                    <td className={`${td} text-xs`}>{r.lastAdminAt ? `${formatDateTime(r.lastAdminAt)} (${formatIdle(r.lastAdminAt, now)} ago)` : 'never'}</td>
                  </tr>
                ))(g.row))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
      {data && (
        <div className="mt-4 space-y-4">
          <IdleMatrix title="Untouched by the vendor: vendors × files" rows={data.rows} now={now} pick={(r) => r.lastVendorAt} testId="idle-matrix-vendor" />
          <IdleMatrix title="Untouched by the Admin: vendors × files" rows={data.rows} now={now} pick={(r) => r.lastAdminAt} testId="idle-matrix-admin" />
        </div>
      )}
    </>
  );
}
