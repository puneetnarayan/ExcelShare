import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { PageHeader } from '@/components/ui/PageHeader';
import { Spinner } from '@/components/ui/Spinner';
import { StatCard } from '@/components/ui/StatCard';
import { adminApi } from '@/lib/admin-api';
import { useLoad } from '@/lib/use-load';
import { ErrorNote, formatDate } from './ui';

export function LiveAdminDashboard() {
  const { data, error, loading } = useLoad(() => adminApi.dashboard(), []);
  return (
    <>
      <PageHeader title="Admin dashboard" description="Live figures from the BHQ database." />
      <ErrorNote message={error} />
      {loading && !data && <Spinner label="Loading dashboard" />}
      {data && (
        <>
          <div className="mb-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <StatCard label="Vendors" value={data.vendors.total} hint={`${data.vendors.active} active`} />
            <StatCard label="Users" value={data.users.total} hint={`${data.users.vendorUsers} vendor users · ${data.users.active} active`} />
            <StatCard label="Procurement categories" value={data.categories.total} hint={`${data.categories.active} active`} />
            <StatCard label="Master workbooks" value={data.masterWorkbooks.total} />
          </div>
          <Card title="Compare vendors" className="mb-6">
            <div className="flex flex-wrap items-center justify-between gap-3 p-5 text-sm text-navy-700">
              <p>See every vendor's answers for the same master workbook side by side: status, completion, pending fields and differences.</p>
              <Link to="/admin/compare">
                <Button data-testid="dashboard-compare">Open comparison</Button>
              </Link>
            </div>
          </Card>
          <Card title="Recent activity">
            {data.recentActivities.length === 0 ? (
              <p className="px-5 py-8 text-center text-sm text-navy-500">No activity recorded yet.</p>
            ) : (
              <ul className="divide-y divide-navy-100">
                {data.recentActivities.map((a) => (
                  <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 px-5 py-3 text-sm">
                    <span>
                      <span className="font-mono text-xs text-navy-800">{a.action}</span>
                      <span className="ml-2 text-navy-500">{a.actor ? `by ${a.actor}` : 'system'}</span>
                    </span>
                    <span className="text-xs text-navy-500">{formatDate(a.createdAt)}</span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </>
      )}
    </>
  );
}
