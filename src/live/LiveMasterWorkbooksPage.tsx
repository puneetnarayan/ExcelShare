import { Badge, statusTone } from '@/components/ui/Badge';
import { Card } from '@/components/ui/Card';
import { DataTable } from '@/components/ui/DataTable';
import { PageHeader } from '@/components/ui/PageHeader';
import { adminApi } from '@/lib/admin-api';
import { useLoad } from '@/lib/use-load';
import { ErrorNote, formatDate } from './ui';

/**
 * Read-only in Phase 2A. The database is ready for master workbooks (multiple workbooks per
 * category, multiple sheets, custom columns/rows, versions, ownership); creating and
 * editing them - and syncing to vendors - arrives in a later phase.
 */
export function LiveMasterWorkbooksPage() {
  const { data, error, loading } = useLoad(() => adminApi.listMasterWorkbooks(), []);
  return (
    <>
      <PageHeader title="Master workbooks" description="One master workbook per procurement category defines the structure vendors respond to." />
      <ErrorNote message={error} />
      <Card>
        <DataTable
          rows={data?.workbooks ?? []}
          rowKey={(w) => w.id}
          empty={loading ? 'Loading…' : 'No master workbooks yet. Workbook creation and editing arrive in the next phase.'}
          columns={[
            { header: 'Workbook', cell: (w) => <span className="font-mono text-xs">{w.code}</span> },
            { header: 'Name', cell: (w) => <span className="font-medium">{w.name}</span> },
            { header: 'Category', cell: (w) => `${w.categoryName} (${w.categoryCode})` },
            { header: 'Version', cell: (w) => (w.currentVersion === 0 ? 'unpublished' : `v${w.currentVersion}`) },
            { header: 'Status', cell: (w) => <Badge tone={statusTone(w.status)}>{w.status}</Badge> },
            { header: 'Created', cell: (w) => <span className="text-xs text-navy-600">{formatDate(w.createdAt)}</span> },
          ]}
        />
      </Card>
    </>
  );
}
