import { Link, useParams } from 'react-router-dom';
import { PageHeader } from '@/components/ui/PageHeader';
import { SampleDataBanner } from '@/components/ui/SampleDataBanner';
import { SheetShell } from '@/components/spreadsheet/SheetShell';
import { useViewMode } from '@/lib/view-mode';
import { SAMPLE_MASTER_WORKBOOKS, SAMPLE_VENDOR_WORKBOOKS } from '@/sample-data';

export function WorkbookEditorPage({ mode }: { mode: 'admin' | 'vendor' }) {
  const { id } = useParams();
  const { base } = useViewMode();
  const title =
    (mode === 'admin' ? SAMPLE_MASTER_WORKBOOKS.find((w) => w.id === id)?.code : SAMPLE_VENDOR_WORKBOOKS.find((w) => w.id === id)?.code) ?? 'Workbook';
  const back = mode === 'admin' ? `${base}/admin/workbooks` : `${base}/vendor`;
  return (
    <>
      <p className="mb-2 text-sm">
        <Link to={back} className="text-navy-600 underline-offset-2 hover:underline">← Back</Link>
      </p>
      <PageHeader title={title} description={mode === 'admin' ? 'Master workbook editor' : 'Your workbook'} />
      <SampleDataBanner note="Editor shell: layout only. Editing, autosave and sync are built in later phases." />
      <SheetShell mode={mode} />
    </>
  );
}
