import { Link } from 'react-router-dom';
import { useAuth } from '@/auth/AuthContext';
import { Badge, statusTone } from '@/components/ui/Badge';
import { Card } from '@/components/ui/Card';
import { DataTable } from '@/components/ui/DataTable';
import { PageHeader } from '@/components/ui/PageHeader';
import { useViewMode } from '@/lib/view-mode';
import { SampleDataBanner } from '@/components/ui/SampleDataBanner';
import { SAMPLE_VENDOR_WORKBOOKS } from '@/sample-data';

export function VendorDashboard() {
  const { state } = useAuth();
  const { demo, base, vendorName: demoVendorName } = useViewMode();
  // In demo mode the signed-in user (if any) is NEVER read: only a fixed sample name is shown.
  const vendorName = demo ? demoVendorName : state.status === 'authenticated' ? state.user.vendor?.name : undefined;
  return (
    <>
      <PageHeader title="My workbooks" description={`Workbooks assigned to ${vendorName ?? 'your company'} by the BHQ department.`} />
      <SampleDataBanner note={demo ? undefined : 'The signed-in account and vendor name above are real; the workbook list is a preview.'} />
      <Card>
        <DataTable
          rows={SAMPLE_VENDOR_WORKBOOKS}
          rowKey={(w) => w.id}
          columns={[
            { header: 'Workbook', cell: (w) => <Link className="font-medium text-navy-800 underline-offset-2 hover:underline" to={`${base}/vendor/workbooks/${w.id}`}>{w.code}</Link> },
            { header: 'Based on', cell: (w) => <span className="text-navy-600">{w.master}</span> },
            { header: 'Status', cell: (w) => <Badge tone={statusTone(w.status)}>{w.status.replace('_', ' ')}</Badge> },
            {
              header: 'Progress',
              cell: (w) => (
                <div className="flex items-center gap-2">
                  <div className="h-1.5 w-28 rounded-full bg-navy-100" role="progressbar" aria-valuenow={w.progress} aria-valuemin={0} aria-valuemax={100}>
                    <div className="h-full rounded-full bg-navy-700" style={{ width: `${w.progress}%` }} />
                  </div>
                  <span className="text-xs text-navy-600">{w.progress}%</span>
                </div>
              ),
            },
            { header: 'Due', cell: (w) => w.due },
          ]}
        />
      </Card>
    </>
  );
}
