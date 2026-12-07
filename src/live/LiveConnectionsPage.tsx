import { useMemo, useState } from 'react';
import { Badge, statusTone } from '@/components/ui/Badge';
import { Card } from '@/components/ui/Card';
import { PageHeader } from '@/components/ui/PageHeader';
import { Spinner } from '@/components/ui/Spinner';
import { Link } from '@/components/ui/AppLink';
import { adminApi } from '@/lib/admin-api';
import { useLoad } from '@/lib/use-load';
import { buildConnectionViews } from '@shared/connections';
import { ErrorNote } from './ui';

type Tab = 'vendor' | 'email' | 'package';
const TABS: [Tab, string][] = [
  ['vendor', 'Vendor-wise: packages connected'],
  ['email', 'E-mail-wise: packages connected'],
  ['package', 'Package-wise: vendors and e-mails connected'],
];

const th = 'px-3 py-1.5 font-semibold';
const td = 'px-3 py-1.5 align-top';

/** A package is a master workbook. Vendor workbook codes link to the vendor's workbook. */
export function LiveConnectionsPage() {
  const { data, error, loading } = useLoad(() => adminApi.connectionsReport(), []);
  const [tab, setTab] = useState<Tab>('vendor');
  const [filter, setFilter] = useState('');
  const views = useMemo(() => (data ? buildConnectionViews(data.assignments, data.users) : null), [data]);
  const q = filter.trim().toLowerCase();
  const has = (...xs: (string | undefined)[]) => !q || xs.some((x) => x?.toLowerCase().includes(q));

  return (
    <>
      <PageHeader title="Package connections" description="Which packages (master workbooks) are connected to which vendors and e-mail addresses. Revoked assignments are not listed." />
      <ErrorNote message={error} />
      {loading && !data && <Spinner label="Loading connections" />}
      {views && data && (
        <Card>
          <div className="flex flex-wrap items-center gap-2 border-b border-navy-100 px-3 py-2">
            <div role="tablist" aria-label="Connection views" className="flex flex-wrap gap-1">
              {TABS.map(([key, label]) => (
                <button key={key} role="tab" type="button" aria-selected={tab === key} data-testid={`tab-${key}`} onClick={() => setTab(key)} className={`btn h-7 px-2.5 text-xs ${tab === key ? 'btn-primary' : 'btn-ghost'}`}>
                  {label}
                </button>
              ))}
            </div>
            <input aria-label="Filter" placeholder="Filter…" value={filter} onChange={(e) => setFilter(e.target.value)} className="ml-auto h-7 w-48 rounded border border-navy-200 px-2 text-xs" />
          </div>
          <div className="overflow-x-auto">
            {tab === 'vendor' && (
              <table className="w-full text-left text-sm" data-testid="by-vendor">
                <thead className="border-b border-navy-100 bg-navy-50/60 text-xs uppercase text-navy-600">
                  <tr><th className={th}>Vendor</th><th className={th}>Packages</th><th className={th}>Count</th></tr>
                </thead>
                <tbody className="divide-y divide-navy-100">
                  {views.byVendor.filter((v) => has(v.vendorName, v.vendorCode, ...v.packages.flatMap((p) => [p.code, p.name]))).map((v) => (
                    <tr key={v.vendorId}>
                      <td className={td}><Link to={`/admin/vendors/${v.vendorId}`}>{v.vendorName}</Link> <span className="font-mono text-xs text-navy-500">{v.vendorCode}</span></td>
                      <td className={td}>{v.packages.map((p) => `${p.code} - ${p.name}`).join('; ')}</td>
                      <td className={td}>{v.packages.length}</td>
                    </tr>
                  ))}
                  {views.byVendor.length === 0 && <tr><td colSpan={3} className="px-3 py-5 text-center text-navy-500">No vendor is connected to a package yet.</td></tr>}
                </tbody>
              </table>
            )}
            {tab === 'email' && (
              <table className="w-full text-left text-sm" data-testid="by-email">
                <thead className="border-b border-navy-100 bg-navy-50/60 text-xs uppercase text-navy-600">
                  <tr><th className={th}>E-mail</th><th className={th}>Used as</th><th className={th}>Vendors</th><th className={th}>Packages</th><th className={th}>Count</th></tr>
                </thead>
                <tbody className="divide-y divide-navy-100">
                  {views.byEmail.filter((e) => has(e.email, ...e.vendors, ...e.packages.flatMap((p) => [p.code, p.name]))).map((e) => (
                    <tr key={e.email}>
                      <td className={td}>{e.email}</td>
                      <td className={td}>{e.roles.map((r) => <Badge key={r} tone={r === 'To' ? 'info' : r === 'Cc' ? 'warning' : 'neutral'}>{r}</Badge>)}</td>
                      <td className={td}>{e.vendors.join('; ')}</td>
                      <td className={td}>{e.packages.map((p) => p.code).join('; ')}</td>
                      <td className={td}>{e.packages.length}</td>
                    </tr>
                  ))}
                  {views.byEmail.length === 0 && <tr><td colSpan={5} className="px-3 py-5 text-center text-navy-500">No e-mail addresses are connected yet.</td></tr>}
                </tbody>
              </table>
            )}
            {tab === 'package' && (
              <table className="w-full text-left text-sm" data-testid="by-package">
                <thead className="border-b border-navy-100 bg-navy-50/60 text-xs uppercase text-navy-600">
                  <tr><th className={th}>Package</th><th className={th}>Vendors</th><th className={th}>To (vendor e-mails)</th><th className={th}>Cc</th><th className={th}>Portal users</th></tr>
                </thead>
                <tbody className="divide-y divide-navy-100">
                  {views.byPackage.filter((p) => has(p.packageCode, p.packageName, ...p.vendors.map((v) => v.name), ...p.toEmails, ...p.ccEmails, ...p.userEmails)).map((p) => (
                    <tr key={p.packageId}>
                      <td className={td}><Link to={`/admin/workbooks/${p.packageId}`}>{p.packageName}</Link> <span className="font-mono text-xs text-navy-500">{p.packageCode}</span></td>
                      <td className={td}>{p.vendors.map((v) => <div key={v.code}>{v.name} <Badge tone={statusTone(v.status)}>{v.status}</Badge></div>)}</td>
                      <td className={td}>{p.toEmails.join(', ') || '—'}</td>
                      <td className={td}>{p.ccEmails.join(', ') || '—'}</td>
                      <td className={td}>{p.userEmails.join(', ') || '—'}</td>
                    </tr>
                  ))}
                  {views.byPackage.length === 0 && <tr><td colSpan={5} className="px-3 py-5 text-center text-navy-500">No package has a vendor yet.</td></tr>}
                </tbody>
              </table>
            )}
          </div>
        </Card>
      )}
    </>
  );
}
