import { Badge, statusTone } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { DataTable } from '@/components/ui/DataTable';
import { PageHeader } from '@/components/ui/PageHeader';
import { SampleDataBanner } from '@/components/ui/SampleDataBanner';
import { SAMPLE_VENDORS } from '@/sample-data';

export function VendorsPage() {
  return (
    <>
      <PageHeader
        title="Vendors"
        description="Companies invited to respond to master workbooks, and the user accounts that belong to each."
        actions={<Button disabled title="Vendor creation UI arrives in the next phase (API endpoint exists)">Add vendor</Button>}
      />
      <SampleDataBanner note="The create-vendor API (POST /api/vendors) is implemented; this table is not wired to it yet." />
      <Card>
        <DataTable
          rows={SAMPLE_VENDORS}
          rowKey={(v) => v.id}
          columns={[
            { header: 'Code', cell: (v) => <span className="font-mono text-xs">{v.code}</span> },
            { header: 'Vendor', cell: (v) => <span className="font-medium">{v.name}</span> },
            { header: 'Users', cell: (v) => v.users },
            { header: 'Assigned workbooks', cell: (v) => v.assigned },
            { header: 'Status', cell: (v) => <Badge tone={statusTone(v.status)}>{v.status}</Badge> },
          ]}
        />
      </Card>
    </>
  );
}
