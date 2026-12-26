import { useState } from 'react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { PageHeader } from '@/components/ui/PageHeader';
import { Spinner } from '@/components/ui/Spinner';
import { levelColour } from '@/components/ui/grouping';
import { useTable } from '@/components/ui/use-table';
import { downloadFile } from '@/lib/export/download';
import type { TableRow } from '@/lib/export/table-xlsx';
import { adminApi } from '@/lib/admin-api';
import { useLoad } from '@/lib/use-load';
import { formatDateOnly, formatDateTime } from '@shared/format-datetime';
import type { TransferRow } from '@shared/schemas/reports';
import { ErrorNote } from './ui';

const MB = 1024 * 1024;
const mb = (b: number) => `${(b / MB).toFixed(3)} MB`;
const th = 'px-3 py-1.5';
const td = 'px-3 py-1.5';

const kindOf = (r: TransferRow) => (r.kind === 'master' ? 'Master' : 'Vendor');

function TransferTable({ rows }: { rows: TransferRow[] }) {
  const t = useTable('network-transfer', rows, [
    { head: 'Workbook', sort: (r) => r.name },
    { head: 'Kind', sort: (r) => r.kind, text: (r) => kindOf(r) },
    { head: 'Department', sort: (r) => r.department },
    { head: 'Package', sort: (r) => r.packageName },
    { head: 'Vendor', sort: (r) => r.vendorName ?? '', text: (r) => r.vendorName ?? '—' },
    { head: 'MB per open', sort: (r) => r.perOpenBytes ?? -1, text: (r) => (r.perOpenBytes === null ? '—' : mb(r.perOpenBytes)) },
    { head: 'Opens', sort: (r) => r.opens },
    { head: 'MB added this month', sort: (r) => r.monthBytes, text: (r) => mb(r.monthBytes) },
    { head: 'MB added in total', sort: (r) => r.totalBytes, text: (r) => mb(r.totalBytes) },
    { head: 'Last opened', sort: (r) => r.lastAt ?? '' },
  ]);
  const [exporting, setExporting] = useState(false);
  const num = (b: number) => (b / MB).toFixed(3);
  /** Sheet 1 is the table as it is on screen (same sorting, grouping and folded groups); sheet 2 is every row, ungrouped. Orange headers, borders, fitted widths. */
  async function exportToExcel() {
    setExporting(true);
    try {
      const { buildTablesXlsx } = await import('@/lib/export/table-xlsx');
      const header = ['Workbook', 'Kind', 'Department', 'Package', 'Vendor', 'MB per open', 'Opens', 'MB added this month', 'MB added in total', 'Last opened'];
      const viewRow = (r: TransferRow) => [`${r.name} ${r.code}`, kindOf(r), r.department, r.packageName, r.vendorName ?? '—', r.perOpenBytes === null ? '—' : `${r.perOpenEstimated ? '≈ ' : ''}${num(r.perOpenBytes)}`, String(r.opens), num(r.monthBytes), num(r.totalBytes), r.lastAt ? formatDateTime(r.lastAt) : '—'];
      const view: TableRow[] = t.items.map((g) => (g.kind === 'group' ? { group: `${g.label} (${g.count})`, depth: g.depth, fill: `FF${levelColour(g.depth).fill.slice(1).toUpperCase()}` } : viewRow(g.row)));
      const all: TableRow[] = t.rows.map((r) => [`${r.name} ${r.code}`, r.name, r.code, kindOf(r), r.department, r.packageName, r.vendorName ?? '', r.perOpenBytes === null ? '' : num(r.perOpenBytes), r.perOpenEstimated ? 'Yes' : 'No', String(r.opens), num(r.monthBytes), num(r.totalBytes), r.lastAt ?? '']);
      const fmt = [undefined, undefined, undefined, undefined, undefined, '0.000', '0', '0.000', '0.000'];
      const bytes = await buildTablesXlsx(
        [
          { name: 'Network transfer (view)', header, rows: view, numberFormats: fmt },
          { name: 'All data', header: ['Workbook (name and code)', 'Name', 'Code', 'Kind', 'Department', 'Package', 'Vendor', 'MB per open', 'MB per open is an estimate', 'Opens', 'MB added this month', 'MB added in total', 'Last opened (date and time)'], rows: all, numberFormats: [undefined, undefined, undefined, undefined, undefined, undefined, undefined, '0.000', undefined, '0', '0.000', '0.000'] },
        ],
        { headerColor: 'FFF97316' },
      );
      await downloadFile(bytes, `Network transfer ${new Date().toISOString().slice(0, 10)}.xlsx`, 'xlsx');
    } finally {
      setExporting(false);
    }
  }
  return (
    <>
    <div className="mb-1 flex items-start gap-2">
      <div className="min-w-0 flex-1">{t.bar}</div>
      <Button size="sm" data-testid="export-network-transfer" disabled={exporting || rows.length === 0} onClick={() => void exportToExcel()}>
        {exporting ? 'Exporting…' : 'Export to Excel'}
      </Button>
    </div>
    <table className="w-full text-left text-sm" data-testid="transfer-table">
      <thead className="border-b border-navy-100 bg-navy-50/60 text-xs uppercase text-navy-600">
        <tr>
          {t.th('Workbook', th)}
          {t.th('Kind', th)}
          {t.th('Department', th)}
          {t.th('Package', th)}
          {t.th('Vendor', th)}
          {t.th('MB per open', `${th} text-right`)}
          {t.th('Opens', `${th} text-right`)}
          {t.th('MB added this month', `${th} text-right`)}
          {t.th('MB added in total', `${th} text-right`)}
          {t.th('Last opened', th)}
        </tr>
      </thead>
      <tbody className="divide-y divide-navy-100">
        {t.items.map((g) => g.kind === 'group' ? t.headerRow(g, 10) : ((r) => (
          <tr key={`${r.kind}-${r.id}`}>
            <td className={td}>
              {r.name} <span className="font-mono text-xs text-navy-500">{r.code}</span>
            </td>
            <td className={td}><Badge tone="neutral">{r.kind === 'master' ? 'Master' : 'Vendor'}</Badge></td>
            <td className={td}>{r.department}</td>
            <td className={td}>{r.packageName}</td>
            <td className={td}>{r.vendorName ?? '—'}</td>
            <td className={`${td} text-right tabular-nums`}><span title={r.perOpenEstimated ? 'Estimated from the stored data; replaced by the measured size after the first open' : 'Measured: the size sent when it was last opened'}>{r.perOpenBytes === null ? '—' : `${r.perOpenEstimated ? '≈ ' : ''}${mb(r.perOpenBytes)}`}</span></td>
            <td className={`${td} text-right tabular-nums`}>{r.opens}</td>
            <td className={`${td} text-right tabular-nums`}>{mb(r.monthBytes)}</td>
            <td className={`${td} text-right tabular-nums`}>{mb(r.totalBytes)}</td>
            <td className={td}>{r.lastAt ? formatDateTime(r.lastAt) : '—'}</td>
          </tr>
        ))(g.row))}
        {t.empty(10, 'No workbooks yet.')}
      </tbody>
    </table>
    </>
  );
}

/** Per workbook: how large one open is and how many MB the opens add up to (an estimate of the network transfer the database meter counts). */
export function LiveNetworkPage() {
  const { data, error, loading } = useLoad(() => adminApi.transferReport(), []);
  const n = data?.neon;
  return (
    <>
      <PageHeader title="Network transfer (MB)" description="The size of each workbook when it is opened, and the MB that its opens add up to." />
      <ErrorNote message={error} />
      {loading && !data && <Spinner label="Loading network transfer" />}
      {data && (
        <div className="space-y-3">
          <Card title="Compared with the Neon allowance">
            <div className="grid gap-3 p-3 text-sm sm:grid-cols-5" data-testid="transfer-summary">
              <div><p className="text-xs uppercase text-navy-500">Added by workbook opens this month</p><p className="text-lg font-semibold">{mb(data.monthBytes)}</p></div>
              <div><p className="text-xs uppercase text-navy-500">Added in total (since logging began)</p><p className="text-lg font-semibold">{mb(data.totalBytes)}</p></div>
              <div><p className="text-xs uppercase text-navy-500">Neon network transfer this month</p><p className="text-lg font-semibold" data-testid="transfer-neon">{n?.transferBytes != null ? mb(n.transferBytes) : 'not available'}</p></div>
              <div><p className="text-xs uppercase text-navy-500">Allowance{n?.resetsAt ? ` (resets ${formatDateOnly(n.resetsAt)})` : ''}</p><p className="text-lg font-semibold">{n ? mb(n.limitBytes) : '—'}</p></div>
              <div>
                <p className="text-xs uppercase text-navy-500">Balance left this month</p>
                {n?.transferBytes != null ? (
                  <p className={`text-lg font-semibold ${n.limitBytes - n.transferBytes < n.limitBytes * 0.1 ? 'text-red-600' : 'text-green-700'}`} data-testid="transfer-balance">
                    {mb(Math.max(0, n.limitBytes - n.transferBytes))}
                    <span className="ml-1 text-xs font-normal text-navy-500">({Math.max(0, Math.round(((n.limitBytes - n.transferBytes) / n.limitBytes) * 100))}% left)</span>
                  </p>
                ) : (
                  <p className="text-lg font-semibold">not available</p>
                )}
              </div>
            </div>
            <p className="px-3 pb-3 text-xs text-navy-500">
              These sizes are the data sent to the browser each time a worksheet is opened (Admin and vendors), counted from the moment logging began. MB per open shows ≈ (an estimate from the stored data) until the workbook has been opened once. They approximate, and do not equal, Neon&apos;s own meter, which also counts saves, searches, reports and everything else the app reads from the database.
              {!n?.configured && ' Neon\u2019s own figure needs NEON_API_KEY.'}
            </p>
            {!data.measuring && <p role="note" className="px-3 pb-3 text-sm text-amber-800" data-testid="transfer-unmeasured">Counting has not started: the database update that creates the log table (migration 0017) has not been applied yet.</p>}
          </Card>
          <Card title="Every workbook">
            <TransferTable rows={data.rows} />
          </Card>
        </div>
      )}
    </>
  );
}
