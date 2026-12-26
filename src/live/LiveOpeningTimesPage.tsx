import { useMemo, useState } from 'react';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { PageHeader } from '@/components/ui/PageHeader';
import { clearLoadLog, readLoadLog } from '@/lib/load-timer';
import { LOAD_COLUMNS, loadColumns } from '@/lib/load-columns';
import { useTable } from '@/components/ui/use-table';
import { downloadFile } from '@/lib/export/download';
import { formatDate } from './ui';

/** Columns that hold text (left-aligned); every other column holds numbers (centred). */
const TEXT_COLUMNS = new Set(['Date and time', 'Workbook', 'View', 'Tints', 'Slowest call']);

export function LiveOpeningTimesPage() {
  return (
    <div>
      <PageHeader title="Workbook opening times" description="How long this device took to open workbooks, and where the time went. Kept on this device only; the newest 30 are listed." />
      <OpeningTimes />
    </div>
  );
}

/** Admin: how long this device took to open workbooks, and where the time went (kept on this device only). */
function OpeningTimes() {
  const [log, setLog] = useState(readLoadLog);
  const [exporting, setExporting] = useState(false);
  const entries = useMemo(() => log.map((e) => ({ e, cols: loadColumns(e.detail) })), [log]);
  const t = useTable('opening-times', entries, [
    { head: 'Date and time', sort: (x) => new Date(x.e.at).getTime(), text: (x) => formatDate(x.e.at).split(' ')[0] ?? '' },
    { head: 'Workbook', sort: (x) => x.e.label ?? '' },
    { head: 'Loaded in (s)', sort: (x) => x.e.took, text: (x) => x.e.took.toFixed(1) },
    ...LOAD_COLUMNS.map((h, j) => ({
      head: h as string,
      sort: (x: { cols: string[] }) => {
        const v = x.cols[j] ?? '';
        return /^-?[\d.]+$/.test(v) ? Number(v) : v;
      },
      text: (x: { cols: string[] }) => x.cols[j] ?? '',
    })),
  ]);
  /** The table as shown (same columns, same order), downloaded as an Excel file at once. */
  async function exportToExcel() {
    setExporting(true);
    try {
      const { buildTableXlsx } = await import('@/lib/export/table-xlsx');
      const header = ['Date and time', 'Workbook', 'Loaded in (s)', ...LOAD_COLUMNS];
      const rows = t.rows.map(({ e, cols }) => [formatDate(e.at), e.label ?? '', e.took.toFixed(1), ...cols]);
      const day = new Date().toISOString().slice(0, 10);
      await downloadFile(await buildTableXlsx('Opening times', header, rows), `Workbook opening times ${day}.xlsx`, 'xlsx');
    } finally {
      setExporting(false);
    }
  }
  return (
    <div>
      <Card title="Workbook opening times (this device)">
        {log.length === 0 ? (
          <p className="px-3 py-3 text-sm text-navy-500">Nothing recorded yet. Open a workbook as Admin and its opening time is listed here.</p>
        ) : (
          <div className="px-3 py-2" data-testid="load-log">
            <p className="mb-1 text-[11px] text-navy-500">Seconds unless stated. Wait = fetching the workbook, downloading the page code and building the data before the editor starts; Engine code = downloading and starting the spreadsheet engine; Page code ready = when the workbook page's own code arrived, counted from the link press.</p>
            {t.bar}
            <div className="max-h-[60vh] overflow-auto rounded border border-navy-100">
              <table className="w-full min-w-[1400px] border-collapse text-xs text-navy-700">
                <thead>
                  <tr>
                    {['Date and time', 'Workbook', 'Loaded in (s)', ...LOAD_COLUMNS].map((h) =>
                      t.th(h, `sticky top-0 z-10 whitespace-nowrap border-b border-r border-navy-200 bg-navy-50 px-2 py-1.5 font-semibold text-navy-800 ${TEXT_COLUMNS.has(h) ? 'text-left' : 'text-center'}`, undefined, { plain: true }),
                    )}
                  </tr>
                </thead>
                <tbody className="divide-y divide-navy-100">
                  {t.empty(3 + LOAD_COLUMNS.length, '')}
                  {t.items.map((g, i) => g.kind === 'group' ? t.headerRow(g, 3 + LOAD_COLUMNS.length) : (({ e, cols }) => (
                    <tr key={`${e.at}-${i}`} title={e.detail} className="odd:bg-white even:bg-navy-50/40">
                      <td className="whitespace-nowrap border-r border-navy-100 px-2 py-1 font-semibold text-navy-900">{(() => {
                        const t = formatDate(e.at);
                        const k = t.indexOf(' ');
                        return k < 0 ? t : <>{t.slice(0, k)}<br />{t.slice(k + 1)}</>;
                      })()}</td>
                      <td className="min-w-[260px] border-r border-navy-100 px-2 py-1 font-medium text-navy-900" title={e.page}>{e.label ?? ''}</td>
                      <td className="border-r border-navy-100 px-2 py-1 text-center font-semibold text-navy-900">{e.took.toFixed(1)}</td>
                      {cols.map((v, j) => (
                        <td key={j} className={`whitespace-nowrap border-r border-navy-100 px-2 py-1 ${/^-?[\d.,]+$/.test(v) ? 'text-center' : ''}`}>{v}</td>
                      ))}
                    </tr>
                  ))(g.row))}
                </tbody>
              </table>
            </div>
            <div className="flex items-center gap-2">
              <Button size="sm" data-testid="export-opening-times" disabled={exporting} onClick={() => void exportToExcel()}>
                {exporting ? 'Exporting…' : 'Export to Excel'}
              </Button>
              <Button size="sm" variant="ghost" onClick={() => { clearLoadLog(); setLog([]); }}>
                Clear this list
              </Button>
            </div>
          </div>
        )}
      </Card>
    </div>
  );
}

