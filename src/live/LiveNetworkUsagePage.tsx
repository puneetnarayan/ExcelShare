import { useState } from 'react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { PageHeader } from '@/components/ui/PageHeader';
import { SortTh } from '@/components/ui/SortHeader';
import { Spinner } from '@/components/ui/Spinner';
import { levelColour, useGroupedList } from '@/components/ui/grouping';
import { downloadFile } from '@/lib/export/download';
import type { TableRow } from '@/lib/export/table-xlsx';
import { adminApi } from '@/lib/admin-api';
import { useLoad } from '@/lib/use-load';
import { useSort } from '@/lib/use-sort';
import { formatDateTime } from '@shared/format-datetime';
import { pageLabel } from '@shared/usage-labels';
import type { UsageRow } from '@shared/schemas/reports';
import { ErrorNote } from './ui';

const MB = 1024 * 1024;
const mb = (b: number) => `${(b / MB).toFixed(3)} MB`;
const kb = (b: number) => `${(b / 1024).toFixed(1)} KB`;
const th = 'px-3 py-1.5';
const td = 'px-3 py-1.5';
const PERIODS: ReadonlyArray<readonly [number | 'all', string]> = [[1, 'Last 24 hours'], [7, 'Last 7 days'], [30, 'Last 30 days'], ['all', 'Everything logged']];

function UsageTable({ rows }: { rows: UsageRow[] }) {
  const { sorted, toggle, ariaSort } = useSort(rows, {
    what: (r) => r.label,
    workbook: (r) => r.workbookName,
    sheet: (r) => r.sheetName,
    method: (r) => r.method,
    page: (r) => pageLabel(r.page),
    who: (r) => r.actor,
    calls: (r) => r.calls,
    queries: (r) => r.queries,
    bytes: (r) => r.bytes,
    perCall: (r) => r.bytesPerCall,
    ms: (r) => r.ms,
    last: (r) => r.lastAt ?? '',
  });
  const grp = useGroupedList('network-usage', sorted, [
    ['Page', (r) => pageLabel(r.page)],
    ['Who', (r) => (r.actor === 'admin' ? 'Admin' : r.actor === 'vendor' ? 'Vendor' : 'Not signed in')],
    ['Method', (r) => r.method],
    ['What', (r) => r.label],
    ['Workbook', (r) => r.workbookName || '—'],
    ['Worksheet', (r) => r.sheetName || '—'],
  ]);
  const [exporting, setExporting] = useState(false);
  const who = (r: UsageRow) => (r.actor === 'admin' ? 'Admin' : r.actor === 'vendor' ? 'Vendor' : 'Not signed in');
  /** Sheet 1 is the table as it is on screen (same sorting, grouping and folded groups); sheet 2 is every row, ungrouped, with the raw route and page. */
  async function exportToExcel() {
    setExporting(true);
    try {
      const { buildTablesXlsx } = await import('@/lib/export/table-xlsx');
      const header = ['What it is', 'Workbook', 'Worksheet', 'Method', 'Page it came from', 'Who', 'Times', 'Queries', 'MB read from Neon', 'KB per time', 'Server seconds', 'Last'];
      const viewRow = (r: UsageRow) => [r.label, r.workbookName || '—', r.sheetName || '—', r.method, pageLabel(r.page), who(r), String(r.calls), String(r.queries), (r.bytes / MB).toFixed(3), (r.bytesPerCall / 1024).toFixed(1), (r.ms / 1000).toFixed(1), r.lastAt ? formatDateTime(r.lastAt) : '—'];
      const view: TableRow[] = grp.items.map((g) => (g.kind === 'group' ? { group: `${g.label} (${g.count})`, depth: g.depth, fill: `FF${levelColour(g.depth).fill.slice(1).toUpperCase()}` } : viewRow(g.row)));
      const all: TableRow[] = sorted.map((r) => [r.label, r.workbookName, r.sheetName, r.method, r.route, pageLabel(r.page), r.page, who(r), String(r.calls), String(r.queries), String(r.bytes), (r.bytes / MB).toFixed(3), String(r.bytesPerCall), String(r.ms), r.lastAt ?? '']);
      const bytes = await buildTablesXlsx(
        [
          { name: 'Network usage (view)', header, rows: view, numberFormats: [undefined, undefined, undefined, undefined, undefined, undefined, '0', '0', '0.000', '0.0', '0.0'] },
          { name: 'All data', header: ['What it is', 'Workbook', 'Worksheet', 'Method', 'Route', 'Page it came from', 'Page address', 'Who', 'Times', 'Queries', 'Bytes read from Neon', 'MB read from Neon', 'Bytes per time', 'Server milliseconds', 'Last (date and time)'], rows: all, numberFormats: [undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, '0', '0', '0', '0.000', '0', '0'] },
        ],
        { headerColor: 'FFF97316' },
      );
      await downloadFile(bytes, `Network usage by action ${new Date().toISOString().slice(0, 10)}.xlsx`, 'xlsx');
    } finally {
      setExporting(false);
    }
  }
  return (
    <>
      <div className="mb-1 flex items-start gap-2">
        <div className="min-w-0 flex-1">{grp.bar}</div>
        <Button size="sm" data-testid="export-network-usage" disabled={exporting || rows.length === 0} onClick={() => void exportToExcel()}>
          {exporting ? 'Exporting…' : 'Export to Excel'}
        </Button>
      </div>
      <table className="w-full text-left text-sm" data-testid="usage-table">
        <thead className="border-b border-navy-100 bg-navy-50/60 text-xs uppercase text-navy-600">
          <tr>
            <SortTh label="What it is" onSort={() => toggle('what')} ariaSort={ariaSort('what')} drag={grp.drag('What')} className={th} />
            <SortTh label="Workbook" onSort={() => toggle('workbook')} ariaSort={ariaSort('workbook')} drag={grp.drag('Workbook')} className={th} />
            <SortTh label="Worksheet" onSort={() => toggle('sheet')} ariaSort={ariaSort('sheet')} drag={grp.drag('Worksheet')} className={th} />
            <SortTh label="Method" onSort={() => toggle('method')} ariaSort={ariaSort('method')} drag={grp.drag('Method')} className={th} />
            <SortTh label="Page it came from" onSort={() => toggle('page')} ariaSort={ariaSort('page')} drag={grp.drag('Page')} className={th} />
            <SortTh label="Who" onSort={() => toggle('who')} ariaSort={ariaSort('who')} drag={grp.drag('Who')} className={th} />
            <SortTh label="Times" onSort={() => toggle('calls')} ariaSort={ariaSort('calls')} className={`${th} text-right`} />
            <SortTh label="Queries" onSort={() => toggle('queries')} ariaSort={ariaSort('queries')} className={`${th} text-right`} />
            <SortTh label="MB read from Neon" onSort={() => toggle('bytes')} ariaSort={ariaSort('bytes')} className={`${th} text-right`} />
            <SortTh label="KB per time" onSort={() => toggle('perCall')} ariaSort={ariaSort('perCall')} className={`${th} text-right`} />
            <SortTh label="Server seconds" onSort={() => toggle('ms')} ariaSort={ariaSort('ms')} className={`${th} text-right`} />
            <SortTh label="Last" onSort={() => toggle('last')} ariaSort={ariaSort('last')} className={th} />
          </tr>
        </thead>
        <tbody className="divide-y divide-navy-100">
          {grp.items.map((g) =>
            g.kind === 'group' ? (
              grp.headerRow(g, 12)
            ) : (
              ((r) => (
                <tr key={`${r.method}|${r.route}|${r.page}|${r.actor}|${r.sheetName}|${r.workbookName}`}>
                  <td className={td}>
                    {r.label}
                    {r.label !== r.route && <span className="ml-1 font-mono text-xs text-navy-500">{r.route.replace(/^\/api/, '')}</span>}
                  </td>
                  <td className={td}>{r.workbookName || '—'}</td>
                  <td className={td}>{r.sheetName || '—'}</td>
                  <td className={td}><Badge tone="neutral">{r.method}</Badge></td>
                  <td className={td}>{pageLabel(r.page)}</td>
                  <td className={td}>{r.actor === 'admin' ? 'Admin' : r.actor === 'vendor' ? 'Vendor' : 'Not signed in'}</td>
                  <td className={`${td} text-right tabular-nums`}>{r.calls}</td>
                  <td className={`${td} text-right tabular-nums`}>{r.queries}</td>
                  <td className={`${td} text-right tabular-nums`}>{mb(r.bytes)}</td>
                  <td className={`${td} text-right tabular-nums`}>{kb(r.bytesPerCall)}</td>
                  <td className={`${td} text-right tabular-nums`}>{(r.ms / 1000).toFixed(1)}</td>
                  <td className={td}>{r.lastAt ? formatDateTime(r.lastAt) : '—'}</td>
                </tr>
              ))(g.row)
            ),
          )}
          {rows.length === 0 && <tr><td colSpan={12} className="px-3 py-5 text-center text-navy-500">Nothing logged for this period yet.</td></tr>}
        </tbody>
      </table>
    </>
  );
}

/** Everything the app asks the database for, by action and page, so the biggest users of the Neon network transfer can be seen and cut. */
export function LiveNetworkUsagePage() {
  const [days, setDays] = useState<number | 'all'>(7);
  const { data, error, loading } = useLoad(() => adminApi.usageReport(days), [days]);
  return (
    <>
      <PageHeader title="Network usage by action" description="What each tab, click, cell update, compare, push to vendor and report makes the database send to the app." />
      <ErrorNote message={error} />
      {loading && !data && <Spinner label="Loading network usage" />}
      {data && (
        <div className="space-y-3">
          <Card title="Summary">
            <div className="flex flex-wrap items-end gap-6 p-3 text-sm" data-testid="usage-summary">
              <div><p className="text-xs uppercase text-navy-500">Read from Neon in this period</p><p className="text-lg font-semibold" data-testid="usage-total">{mb(data.totalBytes)}</p></div>
              <div><p className="text-xs uppercase text-navy-500">Requests</p><p className="text-lg font-semibold">{data.totalCalls}</p></div>
              <div><p className="text-xs uppercase text-navy-500">Logged since</p><p className="text-lg font-semibold">{data.since ? formatDateTime(data.since) : '—'}</p></div>
              <label className="ml-auto flex items-center gap-2 text-xs text-navy-600">
                Period
                <select data-testid="usage-period" className="input h-8" value={String(days)} onChange={(e) => setDays(e.target.value === 'all' ? 'all' : Number(e.target.value))}>
                  {PERIODS.map(([v, label]) => <option key={String(v)} value={String(v)}>{label}</option>)}
                </select>
              </label>
            </div>
            <p className="px-3 pb-3 text-xs text-navy-500">
              The size is the app&apos;s own estimate of the result data each request reads from the database, so it approximates, and does not equal, Neon&apos;s meter. Page opens, clicks, saves, compares, pushes to vendors and reports all appear as the requests they make; the &ldquo;Page it came from&rdquo; column shows where the user was. Requests that read nothing from the database are not listed.
            </p>
            {!data.measuring && <p role="note" className="px-3 pb-3 text-sm text-amber-800" data-testid="usage-unmeasured">Counting has not started: the database update that creates the log table (migration 0018, then 0019 for the worksheet column) has not been applied yet.</p>}
          </Card>
          <Card title="Biggest first">
            <UsageTable rows={data.rows} />
          </Card>
        </div>
      )}
    </>
  );
}
