import { Badge } from '@/components/ui/Badge';
import { Card } from '@/components/ui/Card';
import { PageHeader } from '@/components/ui/PageHeader';
import { SortTh } from '@/components/ui/SortHeader';
import { Spinner } from '@/components/ui/Spinner';
import { adminApi } from '@/lib/admin-api';
import { useLoad } from '@/lib/use-load';
import { useSort } from '@/lib/use-sort';
import { formatDateOnly, formatDateTime } from '@shared/format-datetime';
import type { TransferRow } from '@shared/schemas/reports';
import { ErrorNote } from './ui';

const MB = 1024 * 1024;
const mb = (b: number) => `${(b / MB).toFixed(3)} MB`;
const th = 'px-3 py-1.5';
const td = 'px-3 py-1.5';

function TransferTable({ rows }: { rows: TransferRow[] }) {
  const { sorted, toggle, ariaSort } = useSort(rows, {
    workbook: (r) => r.name,
    kind: (r) => r.kind,
    department: (r) => r.department,
    package: (r) => r.packageName,
    vendor: (r) => r.vendorName ?? '',
    perOpen: (r) => r.perOpenBytes ?? -1,
    opens: (r) => r.opens,
    month: (r) => r.monthBytes,
    total: (r) => r.totalBytes,
    last: (r) => r.lastAt ?? '',
  });
  return (
    <table className="w-full text-left text-sm" data-testid="transfer-table">
      <thead className="border-b border-navy-100 bg-navy-50/60 text-xs uppercase text-navy-600">
        <tr>
          <SortTh label="Workbook" onSort={() => toggle('workbook')} ariaSort={ariaSort('workbook')} className={th} />
          <SortTh label="Kind" onSort={() => toggle('kind')} ariaSort={ariaSort('kind')} className={th} />
          <SortTh label="Department" onSort={() => toggle('department')} ariaSort={ariaSort('department')} className={th} />
          <SortTh label="Package" onSort={() => toggle('package')} ariaSort={ariaSort('package')} className={th} />
          <SortTh label="Vendor" onSort={() => toggle('vendor')} ariaSort={ariaSort('vendor')} className={th} />
          <SortTh label="MB per open" onSort={() => toggle('perOpen')} ariaSort={ariaSort('perOpen')} className={`${th} text-right`} />
          <SortTh label="Opens" onSort={() => toggle('opens')} ariaSort={ariaSort('opens')} className={`${th} text-right`} />
          <SortTh label="MB added this month" onSort={() => toggle('month')} ariaSort={ariaSort('month')} className={`${th} text-right`} />
          <SortTh label="MB added in total" onSort={() => toggle('total')} ariaSort={ariaSort('total')} className={`${th} text-right`} />
          <SortTh label="Last opened" onSort={() => toggle('last')} ariaSort={ariaSort('last')} className={th} />
        </tr>
      </thead>
      <tbody className="divide-y divide-navy-100">
        {sorted.map((r) => (
          <tr key={`${r.kind}-${r.id}`}>
            <td className={td}>
              {r.name} <span className="font-mono text-xs text-navy-500">{r.code}</span>
            </td>
            <td className={td}><Badge tone="neutral">{r.kind === 'master' ? 'Master' : 'Vendor'}</Badge></td>
            <td className={td}>{r.department}</td>
            <td className={td}>{r.packageName}</td>
            <td className={td}>{r.vendorName ?? '—'}</td>
            <td className={`${td} text-right tabular-nums`}>{r.perOpenBytes === null ? '—' : mb(r.perOpenBytes)}</td>
            <td className={`${td} text-right tabular-nums`}>{r.opens}</td>
            <td className={`${td} text-right tabular-nums`}>{mb(r.monthBytes)}</td>
            <td className={`${td} text-right tabular-nums`}>{mb(r.totalBytes)}</td>
            <td className={td}>{r.lastAt ? formatDateTime(r.lastAt) : '—'}</td>
          </tr>
        ))}
        {rows.length === 0 && <tr><td colSpan={10} className="px-3 py-5 text-center text-navy-500">No workbooks yet.</td></tr>}
      </tbody>
    </table>
  );
}

/** Per workbook: how large one open is and how many MB the opens add up to (an estimate of the network transfer the database meter counts). */
export function LiveNetworkPage() {
  const { data, error, loading } = useLoad(() => adminApi.transferReport(), []);
  const n = data?.neon;
  return (
    <>
      <PageHeader title="Network transfer (MB)" description="The size of each workbook when it is opened, and the MB that its opens add up to." />
      <ErrorNote message={error} />
      {loading && !data && <Spinner label="Loading network transfer" />}
      {data && (
        <div className="space-y-3">
          <Card title="Compared with the Neon allowance">
            <div className="grid gap-3 p-3 text-sm sm:grid-cols-4" data-testid="transfer-summary">
              <div><p className="text-xs uppercase text-navy-500">Added by workbook opens this month</p><p className="text-lg font-semibold">{mb(data.monthBytes)}</p></div>
              <div><p className="text-xs uppercase text-navy-500">Added in total (since logging began)</p><p className="text-lg font-semibold">{mb(data.totalBytes)}</p></div>
              <div><p className="text-xs uppercase text-navy-500">Neon network transfer this month</p><p className="text-lg font-semibold" data-testid="transfer-neon">{n?.transferBytes != null ? mb(n.transferBytes) : 'not available'}</p></div>
              <div><p className="text-xs uppercase text-navy-500">Allowance{n?.resetsAt ? ` (resets ${formatDateOnly(n.resetsAt)})` : ''}</p><p className="text-lg font-semibold">{n ? mb(n.limitBytes) : '—'}</p></div>
            </div>
            <p className="px-3 pb-3 text-xs text-navy-500">
              These sizes are the data sent to the browser each time a worksheet is opened (Admin and vendors), counted from the moment logging began. They approximate, and do not equal, Neon&apos;s own meter, which also counts saves, searches, reports and everything else the app reads from the database.
              {!n?.configured && ' Neon\u2019s own figure needs NEON_API_KEY.'}
            </p>
            {!data.measuring && <p role="note" className="px-3 pb-3 text-sm text-amber-800" data-testid="transfer-unmeasured">Counting has not started: the database update that creates the log table (migration 0017) has not been applied yet.</p>}
          </Card>
          <Card title="Every workbook">
            <TransferTable rows={data.rows} />
          </Card>
        </div>
      )}
    </>
  );
}
