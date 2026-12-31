import { Card } from '@/components/ui/Card';
import { PageHeader } from '@/components/ui/PageHeader';
import { Spinner } from '@/components/ui/Spinner';
import { LinkCard } from './LinkCard';
import { adminApi } from '@/lib/admin-api';
import { useLoad } from '@/lib/use-load';
import { ErrorNote, formatDate } from './ui';
import { useState } from 'react';
import { formatDateOnly } from '@shared/format-datetime';
import { useTable } from '@/components/ui/use-table';
import { FlowTable, type FlowLayout } from '@/components/ui/FlowTable';
import { FLOW_TONES } from '@/components/ui/flow-tones';
import { useFlowView } from './use-flow-view';

type AdminLogEntry = Awaited<ReturnType<typeof adminApi.logs>>['entries'][number];

const loadText = (a: AdminLogEntry) => (a.loadSeconds !== null ? `loaded in ${a.loadSeconds.toFixed(1)} s${a.loadTints ? ` · ${a.loadView === 'vendor' ? 'Vendor' : 'Admin'} view, tints ${a.loadTints.toUpperCase()}` : ''}` : '');
const isVendorRole = (r: string | null) => r === 'VENDOR_ADMIN' || r === 'VENDOR_MEMBER';

/** Day -> who -> what -> vendor -> file. */
const LOG_FLOW: FlowLayout<AdminLogEntry> = {
  cols: [
    { heads: ['When'], w: 15 },
    { heads: ['By', 'Login id'], w: 20 },
    { heads: ['Action'], w: 20 },
    { heads: ['Vendor'], w: 17 },
    { heads: ['File / load time'], w: 26 },
  ],
  share: (a) => ({ key: formatDateOnly(a.createdAt), node: (n) => ({ tone: 'lav', body: <><p className="flow-title">{formatDateOnly(a.createdAt)}</p><p>{n} {n === 1 ? 'entry' : 'entries'}</p></> }) }),
  node: (a) => ({
    tone: a.actorRole === 'ADMIN' ? 'lav' : isVendorRole(a.actorRole) ? 'mint' : 'grey',
    body: <><p className="flow-title">{a.actor ?? 'system'}</p>{a.loginId && <p>{a.loginId}</p>}</>,
    next: [{
      tone: 'sky',
      body: <><p className="flow-title">{a.action}</p><p>{formatDate(a.createdAt)}</p></>,
      next: [{
        ...(a.vendor ? { tone: 'blue' as const, body: <p className="flow-title">{a.vendor}</p> } : { tone: 'grey' as const, none: true, body: 'No vendor' }),
        next: [a.fileName ? { tone: 'green', body: <><p className="flow-title">{a.fileName}</p>{loadText(a) && <p>{loadText(a)}</p>}</> } : { tone: 'grey', none: true, body: 'No file' }],
      }],
    }],
  }),
};

export function LiveAdminDashboard() {
  const { data, error, loading } = useLoad(() => adminApi.dashboard(), []);
  const view = useFlowView('dashboard');
  return (
    <>
      <PageHeader title="Admin dashboard" description="Live figures from the BHQ database." actions={view.toggle} />
      <ErrorNote message={error} />
      {loading && !data && <Spinner label="Loading dashboard" />}
      {data && (
        <>
          <div className="mb-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <LinkCard testId="card-vendors" tone={FLOW_TONES.blue} to="/admin/vendors" label="Vendors" value={data.vendors.total} hint={`${data.vendors.active} active`} />
            <LinkCard testId="card-users" tone={FLOW_TONES.mint} to="/admin/connections" label="Users" value={data.users.total} hint={`${data.users.vendorUsers} vendor users · ${data.users.active} active`} />
            <LinkCard testId="card-packages" tone={FLOW_TONES.amber} to="/admin/categories" label="Packages" value={data.categories.total} hint={`${data.categories.active} active`} />
            <LinkCard testId="card-workbooks" tone={FLOW_TONES.green} to="/admin/workbooks" label="Master workbooks" value={data.masterWorkbooks.total} />
          </div>
          <div className="mb-3">
            <LinkCard testId="dashboard-compare" tone={FLOW_TONES.lav} to="/admin/compare" label="Compare vendors">
              <p className="mt-1.5 text-sm">See every vendor's answers for the same master workbook side by side: status, completion, pending fields and differences.</p>
            </LinkCard>
          </div>
          <LogCard flow={view.flow} />
        </>
      )}
    </>
  );
}

/** Last 100 audit entries. By default only what vendor users did; the toggle shows everything. Only 1000 entries are kept. */
function LogCard({ flow }: { flow: boolean }) {
  const [all, setAll] = useState(true);
  const [loadsOnly, setLoadsOnly] = useState(true);
  const { data, error, loading } = useLoad(() => adminApi.logs(all ? 'all' : 'vendor', loadsOnly), [all, loadsOnly]);
  const t = useTable('admin-log', data?.entries ?? [], [
    { head: 'When', sort: (a) => new Date(a.createdAt).getTime(), text: (a) => formatDateOnly(a.createdAt) },
    { head: 'Action', sort: (a) => a.action },
    { head: 'By', sort: (a) => a.actor ?? 'system' },
    { head: 'Login id', sort: (a) => a.loginId },
    { head: 'Vendor', sort: (a) => a.vendor },
    { head: 'File / load time', sort: (a) => a.fileName },
  ]);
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
      {flow && data && data.entries.length > 0 && (
        <div className="max-h-[75vh] overflow-y-auto">
          <FlowTable testId="log-flow" t={t} layout={LOG_FLOW} rowKey={(a) => a.id} cell={() => null} empty="No activity recorded yet." />
        </div>
      )}
      {!flow && data && data.entries.length > 0 && (
        <div className="max-h-96 overflow-y-auto">
          {t.bar}
          <table className="w-full text-left text-xs" data-testid="log-table">
            <thead className="sticky top-0 bg-navy-50 text-navy-600">
              <tr>
                {t.th('When', 'px-3 py-1')}
                {t.th('Action', 'px-3 py-1')}
                {t.th('By', 'px-3 py-1')}
                {t.th('Login id', 'px-3 py-1')}
                {t.th('Vendor', 'px-3 py-1')}
                {t.th('File / load time', 'px-3 py-1')}
              </tr>
            </thead>
            <tbody className="divide-y divide-navy-100">
              {t.items.map((g) => g.kind === 'group' ? t.headerRow(g, 6) : ((a) => (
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
