import { Link } from '@/components/ui/AppLink';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { PageHeader } from '@/components/ui/PageHeader';
import { Spinner } from '@/components/ui/Spinner';
import { StatCard } from '@/components/ui/StatCard';
import { adminApi } from '@/lib/admin-api';
import { useLoad } from '@/lib/use-load';
import { ErrorNote, formatDate } from './ui';
import { useState } from 'react';

export function LiveAdminDashboard() {
  const { data, error, loading } = useLoad(() => adminApi.dashboard(), []);
  return (
    <>
      <PageHeader title="Admin dashboard" description="Live figures from the BHQ database." />
      <ErrorNote message={error} />
      {loading && !data && <Spinner label="Loading dashboard" />}
      {data && (
        <>
          <div className="mb-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <StatCard label="Vendors" value={data.vendors.total} hint={`${data.vendors.active} active`} />
            <StatCard label="Users" value={data.users.total} hint={`${data.users.vendorUsers} vendor users · ${data.users.active} active`} />
            <StatCard label="Packages" value={data.categories.total} hint={`${data.categories.active} active`} />
            <StatCard label="Master workbooks" value={data.masterWorkbooks.total} />
          </div>
          <Card title="Compare vendors" className="mb-3">
            <div className="flex flex-wrap items-center justify-between gap-3 p-3 text-sm text-navy-700">
              <p>See every vendor's answers for the same master workbook side by side: status, completion, pending fields and differences.</p>
              <Link to="/admin/compare" data-plain>
                <Button data-testid="dashboard-compare">Open comparison</Button>
              </Link>
            </div>
          </Card>
          <LogCard />
        </>
      )}
    </>
  );
}

/** Last 100 audit entries. By default only what vendor users did; the toggle shows everything. Only 1000 entries are kept. */
function LogCard() {
  const [all, setAll] = useState(false);
  const { data, error, loading } = useLoad(() => adminApi.logs(all ? 'all' : 'vendor'), [all]);
  return (
    <Card
      title={`Activity log - last 100 ${all ? 'entries (everyone)' : 'vendor entries'}`}
      action={
        <label className="flex items-center gap-2 text-xs text-navy-700">
          <input type="checkbox" data-testid="log-show-all" checked={all} onChange={(e) => setAll(e.target.checked)} />
          Show all (Admin and system too)
        </label>
      }
    >
      <ErrorNote message={error} />
      {loading && !data && <Spinner label="Loading log" />}
      {data && data.entries.length === 0 && <p className="px-3 py-4 text-center text-sm text-navy-500">{all ? 'No activity recorded yet.' : 'No vendor activity recorded yet. Use "Show all" to see everything.'}</p>}
      {data && data.entries.length > 0 && (
        <div className="max-h-96 overflow-y-auto">
          <table className="w-full text-left text-xs" data-testid="log-table">
            <thead className="sticky top-0 bg-navy-50 text-navy-600">
              <tr><th className="px-3 py-1">When</th><th className="px-3 py-1">Action</th><th className="px-3 py-1">By</th><th className="px-3 py-1">Vendor</th></tr>
            </thead>
            <tbody className="divide-y divide-navy-100">
              {data.entries.map((a) => (
                <tr key={a.id}>
                  <td className="whitespace-nowrap px-3 py-1 text-navy-600">{formatDate(a.createdAt)}</td>
                  <td className="px-3 py-1 font-mono text-navy-800">{a.action}</td>
                  <td className="px-3 py-1">{a.actor ?? 'system'}</td>
                  <td className="px-3 py-1">{a.vendor ?? ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="border-t border-navy-100 px-3 py-1 text-[11px] text-navy-500">Only the newest {data?.retained ?? 1000} entries are kept; older ones are removed automatically.</p>
    </Card>
  );
}
