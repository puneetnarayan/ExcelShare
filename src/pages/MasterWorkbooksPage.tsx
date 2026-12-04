import { Link } from 'react-router-dom';
import { Badge, statusTone } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { DataTable } from '@/components/ui/DataTable';
import { PageHeader } from '@/components/ui/PageHeader';
import { useViewMode } from '@/lib/view-mode';
import { SampleDataBanner } from '@/components/ui/SampleDataBanner';
import { SAMPLE_MASTER_WORKBOOKS } from '@/sample-data';

export function MasterWorkbooksPage() {
  const { base } = useViewMode();
  return (
    <>
      <PageHeader title="Master workbooks" description="One master per procurement category. Vendors receive independent workbooks derived from it." actions={<Button disabled title="Available in a later phase">New master workbook</Button>} />
      <SampleDataBanner />
      <Card>
        <DataTable
          rows={SAMPLE_MASTER_WORKBOOKS}
          rowKey={(m) => m.id}
          columns={[
            { header: 'Workbook', cell: (m) => <Link className="font-medium text-navy-800 underline-offset-2 hover:underline" to={`${base}/admin/workbooks/${m.id}`}>{m.code}</Link> },
            { header: 'Category', cell: (m) => m.category },
            { header: 'Version', cell: (m) => (m.version === 0 ? '—' : `v${m.version}`) },
            { header: 'Vendors', cell: (m) => (m.vendors.length ? m.vendors.join(', ') : <span className="text-navy-400">None assigned</span>) },
            { header: 'Status', cell: (m) => <Badge tone={statusTone(m.status)}>{m.status}</Badge> },
            { header: 'Updated', cell: (m) => <span className="text-navy-500">{m.updated}</span> },
          ]}
        />
      </Card>
    </>
  );
}
