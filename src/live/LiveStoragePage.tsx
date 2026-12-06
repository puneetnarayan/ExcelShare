import { Badge } from '@/components/ui/Badge';
import { Card } from '@/components/ui/Card';
import { PageHeader } from '@/components/ui/PageHeader';
import { Spinner } from '@/components/ui/Spinner';
import { adminApi } from '@/lib/admin-api';
import { useLoad } from '@/lib/use-load';
import { formatDateTime } from '@shared/format-datetime';
import { ErrorNote } from './ui';

const MB = 1024 * 1024;
export const mb = (bytes: number) => `${(bytes / MB).toFixed(3)} MB`;
export const sizeText = (bytes: number) => (bytes >= 1024 ** 3 ? `${(bytes / 1024 ** 3).toFixed(2)} GB` : mb(bytes));
const th = 'px-3 py-1.5 font-semibold';
const td = 'px-3 py-1.5';

function Meter({ used, limit, label }: { used: number; limit: number; label: string }) {
  const pct = limit > 0 ? Math.min(100, (used / limit) * 100) : 0;
  const tone = pct >= 90 ? 'bg-red-400' : pct >= 70 ? 'bg-amber-400' : 'bg-emerald-400';
  return (
    <div role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pct)} className="h-2.5 w-full min-w-24 overflow-hidden rounded-full bg-navy-100">
      <div className={`h-full ${tone}`} style={{ width: `${pct}%` }} />
    </div>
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
                <table className="w-full text-left text-sm" data-testid="neon-projects">
                  <thead className="border-b border-navy-100 bg-navy-50/60 text-xs uppercase text-navy-600">
                    <tr><th className={th}>Neon project</th><th className={th}>Branches</th><th className={th}>Used</th><th className={th}>Limit per project</th><th className={`${th} w-40`}>Used</th></tr>
                  </thead>
                  <tbody className="divide-y divide-navy-100">
                    {neon.projects.map((p) => (
                      <tr key={p.id}>
                        <td className={td}>{p.name}</td><td className={td}>{p.branches}</td><td className={td}>{mb(p.usedBytes)}</td><td className={td}>{sizeText(p.limitBytes)}</td>
                        <td className={td}><Meter used={p.usedBytes} limit={p.limitBytes} label={`${p.name} used`} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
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
          <div className="grid gap-3 lg:grid-cols-2">
            <Card title="Vendor-wise: MB consumed">
              <table className="w-full text-left text-sm" data-testid="by-vendor-mb">
                <thead className="border-b border-navy-100 bg-navy-50/60 text-xs uppercase text-navy-600"><tr><th className={th}>Vendor</th><th className={`${th} text-right`}>MB consumed</th></tr></thead>
                <tbody className="divide-y divide-navy-100">
                  {data.vendors.map((v) => (<tr key={v.id}><td className={td}>{v.name} <span className="font-mono text-xs text-navy-500">{v.code}</span></td><td className={`${td} text-right tabular-nums`}>{mb(v.bytes)}</td></tr>))}
                  {data.vendors.length === 0 && <tr><td colSpan={2} className="px-3 py-5 text-center text-navy-500">No vendors yet.</td></tr>}
                </tbody>
              </table>
            </Card>
            <Card title="Package-wise: MB consumed">
              <table className="w-full text-left text-sm" data-testid="by-package-mb">
                <thead className="border-b border-navy-100 bg-navy-50/60 text-xs uppercase text-navy-600"><tr><th className={th}>Package</th><th className={`${th} text-right`}>Master</th><th className={`${th} text-right`}>Vendors’ data</th><th className={`${th} text-right`}>MB consumed</th></tr></thead>
                <tbody className="divide-y divide-navy-100">
                  {data.packages.map((p) => (<tr key={p.id}><td className={td}>{p.name} <span className="font-mono text-xs text-navy-500">{p.code}</span></td><td className={`${td} text-right tabular-nums`}>{mb(p.masterBytes)}</td><td className={`${td} text-right tabular-nums`}>{mb(p.vendorBytes)}</td><td className={`${td} text-right tabular-nums`}>{mb(p.bytes)}</td></tr>))}
                  {data.packages.length === 0 && <tr><td colSpan={4} className="px-3 py-5 text-center text-navy-500">No packages yet.</td></tr>}
                </tbody>
              </table>
            </Card>
          </div>
        </div>
      )}
    </>
  );
}
