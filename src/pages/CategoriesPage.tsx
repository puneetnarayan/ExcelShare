import { Badge, statusTone } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { DataTable } from '@/components/ui/DataTable';
import { PageHeader } from '@/components/ui/PageHeader';
import { SampleDataBanner } from '@/components/ui/SampleDataBanner';
import { SAMPLE_CATEGORIES } from '@/sample-data';

export function CategoriesPage() {
  return (
    <>
      <PageHeader
        title="Procurement categories"
        description="Each category (for example PLC, CCTV, Transformers) has its own master workbook."
        actions={<Button disabled title="Available in a later phase">Add category</Button>}
      />
      <SampleDataBanner />
      <Card>
        <DataTable
          rows={SAMPLE_CATEGORIES}
          rowKey={(c) => c.id}
          columns={[
            { header: 'Code', cell: (c) => <span className="font-mono text-xs">{c.code}</span> },
            { header: 'Category', cell: (c) => <span className="font-medium">{c.name}</span> },
            { header: 'Department', cell: (c) => c.department },
            { header: 'Master workbooks', cell: (c) => c.masterWorkbooks },
            { header: 'Status', cell: (c) => <Badge tone={statusTone(c.status)}>{c.status}</Badge> },
          ]}
        />
      </Card>
    </>
  );
}
