import { Badge, statusTone } from '@/components/ui/Badge';
import { Card } from '@/components/ui/Card';
import { PageHeader } from '@/components/ui/PageHeader';
import { Spinner } from '@/components/ui/Spinner';
import { api } from '@/lib/api';
import { useLoad } from '@/lib/use-load';
import { ErrorNote } from './ui';

export function LiveVendorHome() {
  const { data, error, loading } = useLoad(() => api.get<{ vendor: { id: string; code: string; name: string; status: string } | null }>('/api/vendor/me'), []);
  return (
    <>
      <PageHeader title="My workbooks" description="Workbooks assigned to your company by the BHQ department." />
      <ErrorNote message={error} />
      {loading && !data && <Spinner label="Loading" />}
      {data?.vendor && (
        <Card title="Your company">
          <dl className="grid gap-3 p-5 text-sm sm:grid-cols-3">
            <div>
              <dt className="text-xs uppercase tracking-wide text-navy-500">Vendor</dt>
              <dd className="mt-0.5 font-medium">{data.vendor.name}</dd>
            </div>
            <div>
              <dt className="text-xs uppercase tracking-wide text-navy-500">Code</dt>
              <dd className="mt-0.5 font-mono text-xs">{data.vendor.code}</dd>
            </div>
            <div>
              <dt className="text-xs uppercase tracking-wide text-navy-500">Status</dt>
              <dd className="mt-0.5">
                <Badge tone={statusTone(data.vendor.status)}>{data.vendor.status}</Badge>
              </dd>
            </div>
          </dl>
          <p className="border-t border-navy-100 px-5 py-4 text-sm text-navy-600">No workbooks have been assigned to you yet.</p>
        </Card>
      )}
    </>
  );
}
