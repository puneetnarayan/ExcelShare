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

const th = 'px-3 py-1.5 font-semibold';
const td = 'px-3 py-1.5 align-top';

/** How long each vendor file has gone untouched by the Admin and by the vendor. Longest untouched first. */
export function LiveIdlePage() {
  const { data, error, loading } = useLoad(() => adminApi.idleReport(), []);
  const [hideDone, setHideDone] = useState(false);
  const now = data ? new Date(data.now) : new Date();
  const rows = (data?.rows ?? []).filter((r) => !(hideDone && (r.status === 'SUBMITTED' || r.status === 'ACCEPTED')));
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
            <table className="w-full text-left text-sm" data-testid="idle-table">
              <thead className="border-b border-navy-100 bg-navy-50/60 text-xs uppercase text-navy-600">
                <tr>
                  <th className={th}>Vendor</th>
                  <th className={th}>File</th>
                  <th className={th}>Status</th>
                  <th className={th}>Untouched for</th>
                  <th className={th}>Last by vendor</th>
                  <th className={th}>Last by Admin</th>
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
                {rows.map((r) => (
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
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </>
  );
}
