import { Badge, statusTone } from '@/components/ui/Badge';
import { Card } from '@/components/ui/Card';
import { PageHeader } from '@/components/ui/PageHeader';
import { Spinner } from '@/components/ui/Spinner';
import { Link } from 'react-router-dom';
import { api } from '@/lib/api';
import { vendorApi } from '@/live/vendor-api';
import { useLoad } from '@/lib/use-load';
import { ErrorNote } from './ui';

const STATUS_LABEL: Record<string, string> = { NOT_STARTED: 'Not started', IN_PROGRESS: 'Draft saved', SUBMITTED: 'Submitted', REOPENED: 'Changes requested', ACCEPTED: 'Approved' };

export function LiveVendorHome() {
  const { data, error, loading } = useLoad(() => api.get<{ vendor: { id: string; code: string; name: string; status: string } | null }>('/api/vendor/me'), []);
  const list = useLoad(() => vendorApi.list(), []);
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
          {list.data && list.data.workbooks.length === 0 && (
            <p className="border-t border-navy-100 px-5 py-4 text-sm text-navy-600">No workbooks have been assigned to you yet.</p>
          )}
          {list.data && list.data.workbooks.length > 0 && (
            <ul className="divide-y divide-navy-100 border-t border-navy-100" data-testid="vendor-workbooks">
              {list.data.workbooks.map((w) => (
                <li key={w.id} className="flex flex-wrap items-center justify-between gap-2 px-5 py-3 text-sm">
                  <div>
                    <Link to={`/vendor/workbooks/${w.id}`} className="font-medium text-navy-900 underline-offset-2 hover:underline">
                      {w.fileName}
                    </Link>
                    <p className="text-xs text-navy-500">
                      {w.packageName} ({w.packageCode}) · {w.sheets.length} worksheet{w.sheets.length === 1 ? '' : 's'}
                    </p>
                  </div>
                  <Badge tone={statusTone(w.status)}>{STATUS_LABEL[w.status] ?? w.status}</Badge>
                </li>
              ))}
            </ul>
          )}
          <ErrorNote message={list.error} />
        </Card>
      )}
    </>
  );
}
