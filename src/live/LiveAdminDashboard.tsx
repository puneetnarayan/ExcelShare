import { Card } from '@/components/ui/Card';
import { PageHeader } from '@/components/ui/PageHeader';
import { Spinner } from '@/components/ui/Spinner';
import { LinkCard } from './LinkCard';
import { adminApi } from '@/lib/admin-api';
import { useLoad } from '@/lib/use-load';
import { ErrorNote, formatDate } from './ui';
import { useState } from 'react';
import { SortTh } from '@/components/ui/SortHeader';
import { useGroupedList } from '@/components/ui/grouping';
import { useSort } from '@/lib/use-sort';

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
            <LinkCard testId="card-vendors" to="/admin/vendors" label="Vendors" value={data.vendors.total} hint={`${data.vendors.active} active`} />
            <LinkCard testId="card-users" to="/admin/connections" label="Users" value={data.users.total} hint={`${data.users.vendorUsers} vendor users · ${data.users.active} active`} />
            <LinkCard testId="card-packages" to="/admin/categories" label="Packages" value={data.categories.total} hint={`${data.categories.active} active`} />
            <LinkCard testId="card-workbooks" to="/admin/workbooks" label="Master workbooks" value={data.masterWorkbooks.total} />
          </div>
          <div className="mb-3">
            <LinkCard testId="dashboard-compare" to="/admin/compare" label="Compare vendors">
              <p className="mt-1.5 text-sm">See every vendor's answers for the same master workbook side by side: status, completion, pending fields and differences.</p>
            </LinkCard>
          </div>
          <LogCard />
        </>
      )}
    </>
  );
}

/** Last 100 audit entries. By default only what vendor users did; the toggle shows everything. Only 1000 entries are kept. */
function LogCard() {
  const [all, setAll] = useState(true);
  const [loadsOnly, setLoadsOnly] = useState(true);
  const { data, error, loading } = useLoad(() => adminApi.logs(all ? 'all' : 'vendor', loadsOnly), [all, loadsOnly]);
  const { sorted, toggle, ariaSort } = useSort(data?.entries ?? [], {
    when: (a) => new Date(a.createdAt).getTime(),
    action: (a) => a.action,
    by: (a) => a.actor ?? 'system',
    login: (a) => a.loginId,
    vendor: (a) => a.vendor,
    file: (a) => a.fileName,
  });
  const grp = useGroupedList('admin-log', sorted, [['Action', (a) => a.action], ['By', (a) => a.actor ?? 'system'], ['Login id', (a) => a.loginId], ['Vendor', (a) => a.vendor]]);
  return (
    <Card
      title={`Activity log - last 100 ${all ? 'entries (everyone)' : 'vendor entries'}`}
      action={
        <div className="flex items-center gap-4">
        <label className="flex items-center gap-2 text-xs text-navy-700">
          <input type="checkbox" data-testid="log-loads-only" checked={loadsOnly} onChange={(e) => setLoadsOnly(e.target.checked)} />
          Show only rows with load times
        </label>
        <label className="flex items-center gap-2 text-xs text-navy-700">
          <input type="checkbox" data-testid="log-show-all" checked={all} onChange={(e) => setAll(e.target.checked)} />
          Show all (Admin and system too)
        </label>
        </div>
      }
    >
      <ErrorNote message={error} />
      {loading && !data && <Spinner label="Loading log" />}
      {data && data.entries.length === 0 && <p className="px-3 py-4 text-center text-sm text-navy-500">{loadsOnly ? 'No workbook loads recorded yet.' : all ? 'No activity recorded yet.' : 'No vendor activity recorded yet. Use "Show all" to see everything.'}</p>}
      {data && data.entries.length > 0 && (
        <div className="max-h-96 overflow-y-auto">
          {grp.bar}
          <table className="w-full text-left text-xs" data-testid="log-table">
            <thead className="sticky top-0 bg-navy-50 text-navy-600">
              <tr>
                <SortTh label="When" onSort={() => toggle('when')} ariaSort={ariaSort('when')} className="px-3 py-1" />
                <SortTh label="Action" onSort={() => toggle('action')} ariaSort={ariaSort('action')} drag={grp.drag('Action')} className="px-3 py-1" />
                <SortTh label="By" onSort={() => toggle('by')} ariaSort={ariaSort('by')} drag={grp.drag('By')} className="px-3 py-1" />
                <SortTh label="Login id" onSort={() => toggle('login')} ariaSort={ariaSort('login')} drag={grp.drag('Login id')} className="px-3 py-1" />
                <SortTh label="Vendor" onSort={() => toggle('vendor')} ariaSort={ariaSort('vendor')} drag={grp.drag('Vendor')} className="px-3 py-1" />
                <SortTh label="File / load time" onSort={() => toggle('file')} ariaSort={ariaSort('file')} className="px-3 py-1" />
              </tr>
            </thead>
            <tbody className="divide-y divide-navy-100">
              {grp.items.map((g) => g.kind === 'group' ? grp.headerRow(g, 6) : ((a) => (
                <tr key={a.id} data-role={a.actorRole ?? 'system'} className={a.actorRole === 'ADMIN' ? 'bg-[#ead9f3]' : a.actorRole === 'VENDOR_ADMIN' || a.actorRole === 'VENDOR_MEMBER' ? 'bg-green-100' : ''}>
                  <td className="whitespace-nowrap px-3 py-1 text-navy-600">{formatDate(a.createdAt)}</td>
                  <td className="px-3 py-1 font-mono text-navy-800">{a.action}</td>
                  <td className="px-3 py-1">{a.actor ?? 'system'}</td>
                  <td className="px-3 py-1">{a.loginId ?? ''}</td>
                  <td className="px-3 py-1">{a.vendor ?? ''}</td>
                  <td className="px-3 py-1">{a.fileName ? `${a.fileName}${a.loadSeconds !== null ? ` - loaded in ${a.loadSeconds.toFixed(1)} s${a.loadTints ? ` · ${a.loadView === 'vendor' ? 'Vendor' : 'Admin'} view, tints ${a.loadTints.toUpperCase()}` : ''}` : ''}` : ''}</td>
                </tr>
              ))(g.row))}
            </tbody>
          </table>
        </div>
      )}
      <p className="border-t border-navy-100 px-3 py-1 text-[11px] text-navy-500">Only the newest {data?.retained ?? 1000} entries are kept; older ones are removed automatically.</p>
    </Card>
  );
}
