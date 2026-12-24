import { useMemo, useState } from 'react';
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
import type { NetworkTab, NetworkTabRow } from '@shared/schemas/reports';
import { ErrorNote } from './ui';
import { PERIODS, kbText, mbText, sizeText, tabName, tabNumbers } from './network-events';

const MB = 1024 * 1024;
const th = 'px-3 py-1.5';
const td = 'px-3 py-1.5';
const who = (r: { actor: string }) => (r.actor === 'admin' ? 'Admin' : r.actor === 'vendor' ? 'Vendor' : 'Not signed in');

function TabsTable({ tabs, numbers }: { tabs: NetworkTab[]; numbers: Map<string, number> }) {
  const { sorted, toggle, ariaSort } = useSort(tabs, {
    tab: (t) => numbers.get(t.tabId) ?? 0,
    first: (t) => t.firstAt,
    last: (t) => t.lastAt,
    views: (t) => t.views,
    requests: (t) => t.requests,
    queries: (t) => t.queries,
    bytes: (t) => t.bytes,
  });
  return (
    <table className="w-full text-left text-sm" data-testid="tabs-table">
      <thead className="border-b border-navy-100 bg-navy-50/60 text-xs uppercase text-navy-600">
        <tr>
          <SortTh label="Browser tab" onSort={() => toggle('tab')} ariaSort={ariaSort('tab')} className={th} />
          <SortTh label="Opened" onSort={() => toggle('first')} ariaSort={ariaSort('first')} className={th} />
          <SortTh label="Last request" onSort={() => toggle('last')} ariaSort={ariaSort('last')} className={th} />
          <SortTh label="Pages opened" onSort={() => toggle('views')} ariaSort={ariaSort('views')} className={`${th} text-right`} />
          <SortTh label="Requests" onSort={() => toggle('requests')} ariaSort={ariaSort('requests')} className={`${th} text-right`} />
          <SortTh label="Queries" onSort={() => toggle('queries')} ariaSort={ariaSort('queries')} className={`${th} text-right`} />
          <SortTh label="KB used by this tab" onSort={() => toggle('bytes')} ariaSort={ariaSort('bytes')} className={`${th} text-right`} />
          <SortTh label="MB used by this tab" onSort={() => toggle('bytes')} ariaSort={ariaSort('bytes')} className={`${th} text-right`} />
        </tr>
      </thead>
      <tbody className="divide-y divide-navy-100">
        {sorted.map((t) => (
          <tr key={t.tabId}>
            <td className={td}>{tabName(numbers, t.tabId)}</td>
            <td className={td}>{formatDateTime(t.firstAt)}</td>
            <td className={td}>{formatDateTime(t.lastAt)}</td>
            <td className={`${td} text-right tabular-nums`}>{t.views}</td>
            <td className={`${td} text-right tabular-nums`}>{t.requests}</td>
            <td className={`${td} text-right tabular-nums`}>{t.queries}</td>
            <td className={`${td} text-right tabular-nums`}>{kbText(t.bytes)}</td>
            <td className={`${td} text-right tabular-nums`}>{mbText(t.bytes)}</td>
          </tr>
        ))}
        {tabs.length === 0 && <tr><td colSpan={8} className="px-3 py-5 text-center text-navy-500">Nothing logged for this period yet.</td></tr>}
      </tbody>
    </table>
  );
}

/** The same table as "Network usage by action", plus the browser tab each line came from and what that whole tab used. */
function UsageTable({ rows, tabs, numbers }: { rows: NetworkTabRow[]; tabs: NetworkTab[]; numbers: Map<string, number> }) {
  const tabBytes = useMemo(() => new Map(tabs.map((t) => [t.tabId, t.bytes])), [tabs]);
  const tabOf = (r: NetworkTabRow) => tabName(numbers, r.tabId);
  const { sorted, toggle, ariaSort } = useSort(rows, {
    tab: (r) => numbers.get(r.tabId) ?? 0,
    tabBytes: (r) => tabBytes.get(r.tabId) ?? 0,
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
  const grp = useGroupedList('network-tabs', sorted, [
    ['Browser tab', (r) => tabOf(r)],
    ['Page', (r) => pageLabel(r.page)],
    ['Who', (r) => who(r)],
    ['Method', (r) => r.method],
    ['What', (r) => r.label],
    ['Workbook', (r) => r.workbookName || '—'],
    ['Worksheet', (r) => r.sheetName || '—'],
  ]);
  const [exporting, setExporting] = useState(false);
  /** Sheet 1 is the table as it is on screen (same sorting, grouping and folded groups); sheet 2 is every row, ungrouped, with the raw route and page. */
  async function exportToExcel() {
    setExporting(true);
    try {
      const { buildTablesXlsx } = await import('@/lib/export/table-xlsx');
      const header = ['Browser tab', 'KB used by this tab', 'MB used by this tab', 'What it is', 'Workbook', 'Worksheet', 'Method', 'Page it came from', 'Who', 'Times', 'Queries', 'MB read from Neon', 'KB per time', 'Server seconds', 'Last'];
      const viewRow = (r: NetworkTabRow) => [tabOf(r), ((tabBytes.get(r.tabId) ?? 0) / 1024).toFixed(1), ((tabBytes.get(r.tabId) ?? 0) / MB).toFixed(3), r.label, r.workbookName || '—', r.sheetName || '—', r.method, pageLabel(r.page), who(r), String(r.calls), String(r.queries), (r.bytes / MB).toFixed(3), (r.bytesPerCall / 1024).toFixed(1), (r.ms / 1000).toFixed(1), r.lastAt ? formatDateTime(r.lastAt) : '—'];
      const view: TableRow[] = grp.items.map((g) => (g.kind === 'group' ? { group: `${g.label} (${g.count})`, depth: g.depth, fill: `FF${levelColour(g.depth).fill.slice(1).toUpperCase()}` } : viewRow(g.row)));
      const all: TableRow[] = sorted.map((r) => [tabOf(r), r.tabId, String(tabBytes.get(r.tabId) ?? 0), ((tabBytes.get(r.tabId) ?? 0) / MB).toFixed(3), r.label, r.workbookName, r.sheetName, r.method, r.route, pageLabel(r.page), r.page, who(r), String(r.calls), String(r.queries), String(r.bytes), (r.bytes / MB).toFixed(3), String(r.bytesPerCall), String(r.ms), r.lastAt ?? '']);
      const tabsAll: TableRow[] = [...tabs].sort((a, b) => a.firstAt.localeCompare(b.firstAt)).map((t) => [tabName(numbers, t.tabId), t.tabId, t.firstAt, t.lastAt, String(t.views), String(t.requests), String(t.queries), String(t.bytes), (t.bytes / 1024).toFixed(1), (t.bytes / MB).toFixed(3)]);
      const bytes = await buildTablesXlsx(
        [
          { name: 'By browser tab (view)', header, rows: view, numberFormats: [undefined, '0.0', '0.000', undefined, undefined, undefined, undefined, undefined, undefined, '0', '0', '0.000', '0.0', '0.0'] },
          { name: 'All data', header: ['Browser tab', 'Tab id', 'Bytes used by this tab', 'MB used by this tab', 'What it is', 'Workbook', 'Worksheet', 'Method', 'Route', 'Page it came from', 'Page address', 'Who', 'Times', 'Queries', 'Bytes read from Neon', 'MB read from Neon', 'Bytes per time', 'Server milliseconds', 'Last (date and time)'], rows: all, numberFormats: [undefined, undefined, '0', '0.000', undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, '0', '0', '0', '0.000', '0', '0'] },
          { name: 'Browser tabs', header: ['Browser tab', 'Tab id', 'Opened (date and time)', 'Last request (date and time)', 'Pages opened', 'Requests', 'Queries', 'Bytes used', 'KB used', 'MB used'], rows: tabsAll, numberFormats: [undefined, undefined, undefined, undefined, '0', '0', '0', '0', '0.0', '0.000'] },
        ],
        { headerColor: 'FFF97316' },
      );
      await downloadFile(bytes, `Network usage by browser tab ${new Date().toISOString().slice(0, 10)}.xlsx`, 'xlsx');
    } finally {
      setExporting(false);
    }
  }
  return (
    <>
      <div className="mb-1 flex items-start gap-2">
        <div className="min-w-0 flex-1">{grp.bar}</div>
        <Button size="sm" data-testid="export-network-tabs" disabled={exporting || rows.length === 0} onClick={() => void exportToExcel()}>
          {exporting ? 'Exporting…' : 'Export to Excel'}
        </Button>
      </div>
      <table className="w-full text-left text-sm" data-testid="tab-usage-table">
        <thead className="border-b border-navy-100 bg-navy-50/60 text-xs uppercase text-navy-600">
          <tr>
            <SortTh label="Browser tab" onSort={() => toggle('tab')} ariaSort={ariaSort('tab')} drag={grp.drag('Browser tab')} className={th} />
            <SortTh label="MB used by this tab" onSort={() => toggle('tabBytes')} ariaSort={ariaSort('tabBytes')} className={`${th} text-right`} />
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
              grp.headerRow(g, 14)
            ) : (
              ((r) => (
                <tr key={`${r.tabId}|${r.method}|${r.route}|${r.page}|${r.actor}|${r.sheetName}|${r.workbookName}`}>
                  <td className={td}>{tabOf(r)}</td>
                  <td className={`${td} text-right tabular-nums`}>{mbText(tabBytes.get(r.tabId) ?? 0)}</td>
                  <td className={td}>
                    {r.label}
                    {r.label !== r.route && <span className="ml-1 font-mono text-xs text-navy-500">{r.route.replace(/^\/api/, '')}</span>}
                  </td>
                  <td className={td}>{r.workbookName || '—'}</td>
                  <td className={td}>{r.sheetName || '—'}</td>
                  <td className={td}><Badge tone="neutral">{r.method}</Badge></td>
                  <td className={td}>{pageLabel(r.page)}</td>
                  <td className={td}>{who(r)}</td>
                  <td className={`${td} text-right tabular-nums`}>{r.calls}</td>
                  <td className={`${td} text-right tabular-nums`}>{r.queries}</td>
                  <td className={`${td} text-right tabular-nums`}>{mbText(r.bytes)}</td>
                  <td className={`${td} text-right tabular-nums`}>{kbText(r.bytesPerCall)}</td>
                  <td className={`${td} text-right tabular-nums`}>{(r.ms / 1000).toFixed(1)}</td>
                  <td className={td}>{r.lastAt ? formatDateTime(r.lastAt) : '—'}</td>
                </tr>
              ))(g.row)
            ),
          )}
          {rows.length === 0 && <tr><td colSpan={14} className="px-3 py-5 text-center text-navy-500">Nothing logged for this period yet.</td></tr>}
        </tbody>
      </table>
    </>
  );
}

/** "Network usage by action" again, with the browser tab each request came from and how much each browser tab used in all. */
export function LiveNetworkTabsPage() {
  const [days, setDays] = useState<number | 'all'>(7);
  const { data, error, loading } = useLoad(() => adminApi.networkEvents(days), [days]);
  const numbers = useMemo(() => tabNumbers(data?.tabs ?? []), [data]);
  return (
    <>
      <PageHeader title="Network usage by browser tab" description="The same as Network usage by action, with the KB and MB used by every browser tab you open (a reload counts as a new tab)." />
      <ErrorNote message={error} />
      {loading && !data && <Spinner label="Loading network usage by browser tab" />}
      {data && (
        <div className="space-y-3">
          <Card title="Summary">
            <div className="flex flex-wrap items-end gap-6 p-3 text-sm" data-testid="tabs-summary">
              <div><p className="text-xs uppercase text-navy-500">Browser tabs</p><p className="text-lg font-semibold" data-testid="tabs-count">{data.tabs.length}</p></div>
              <div><p className="text-xs uppercase text-navy-500">Read from Neon in this period</p><p className="text-lg font-semibold" data-testid="tabs-total">{sizeText(data.totalBytes)}</p></div>
              <div><p className="text-xs uppercase text-navy-500">Requests</p><p className="text-lg font-semibold">{data.totalRequests}</p></div>
              <div><p className="text-xs uppercase text-navy-500">Logged since</p><p className="text-lg font-semibold">{data.since ? formatDateTime(data.since) : '—'}</p></div>
              <label className="ml-auto flex items-center gap-2 text-xs text-navy-600">
                Period
                <select data-testid="tabs-period" className="input h-8" value={String(days)} onChange={(e) => setDays(e.target.value === 'all' ? 'all' : Number(e.target.value))}>
                  {PERIODS.map(([v, l]) => <option key={String(v)} value={String(v)}>{l}</option>)}
                </select>
              </label>
            </div>
            <p className="px-3 pb-3 text-xs text-navy-500">
              A browser tab is one page load: opening a new browser tab, or reloading one, starts a new line here (Tab 1 is the oldest shown). The size is the app&apos;s own estimate of the result data each request reads from the database, so it approximates, and does not equal, Neon&apos;s meter. Requests that read nothing from the database are not listed. Counting begins when this feature is first used; the last 30 days are kept.
            </p>
            {!data.measuring && <p role="note" className="px-3 pb-3 text-sm text-amber-800" data-testid="tabs-unmeasured">Counting has not started: the database update that creates the log table (migration 0021) has not been applied yet.</p>}
          </Card>
          <Card title="Every browser tab (newest first)">
            <TabsTable tabs={data.tabs} numbers={numbers} />
          </Card>
          <Card title="Biggest first, with the browser tab">
            <UsageTable rows={data.rows} tabs={data.tabs} numbers={numbers} />
          </Card>
        </div>
      )}
    </>
  );
}
