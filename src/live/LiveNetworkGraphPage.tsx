import { useMemo, useState } from 'react';
import { Card } from '@/components/ui/Card';
import { PageHeader } from '@/components/ui/PageHeader';
import { Spinner } from '@/components/ui/Spinner';
import { adminApi } from '@/lib/admin-api';
import { useLoad } from '@/lib/use-load';
import { formatDateTime } from '@shared/format-datetime';
import type { NetworkView } from '@shared/schemas/reports';
import { useTable } from '@/components/ui/use-table';
import { pageLabel } from '@shared/usage-labels';
import { ErrorNote } from './ui';
import { PERIODS, kbText, mbText, sizeText, tabName, tabNumbers } from './network-events';

const ADMIN = '#1E3A5F';
const VENDOR = '#F97316';
const th = 'px-3 py-1.5';
const td = 'px-3 py-1.5';
/** Pastel yellow: the cell with the name of the file that was open. */
const FILE_BG = '#fef9c3';
/** The table and the graph show only the newest pages opened; the summary covers the whole period. */
const BARS_SHOWN = 100;
const ROWS_SHOWN = 50;
const who = (v: NetworkView) => (v.actor === 'vendor' ? 'Vendor' : v.actor === 'admin' ? 'Admin' : 'Not signed in');

/** A round number at or above `v`, for the top of the vertical axis. */
function niceMax(v: number): number {
  if (v <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(v));
  const f = v / p;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * p;
}

/** One bar per page opened in the app (every time the page address changes, in any browser tab), oldest on the left, showing what that page's requests read from Neon. */
export function LiveNetworkGraphPage() {
  const [days, setDays] = useState<number | 'all'>(7);
  const [unit, setUnit] = useState<'auto' | 'kb' | 'mb'>('auto');
  const { data, error, loading } = useLoad(() => adminApi.networkEvents(days), [days]);
  const views = data?.views ?? [];
  const numbers = useMemo(() => tabNumbers(data?.tabs ?? []), [data]);
  const rows = useMemo(() => (data?.views ?? []).map((v, i) => ({ v, n: i + 1 })).slice(-ROWS_SHOWN).reverse(), [data]);
  const t = useTable('network-graph', rows, [
    { head: 'No.', sort: (r) => r.n },
    { head: 'Opened', sort: (r) => r.v.at },
    { head: 'Page', sort: (r) => pageLabel(r.v.page) },
    { head: 'Workbook file name', sort: (r) => r.v.workbookName, text: (r) => r.v.workbookName || '—' },
    { head: 'Who', sort: (r) => who(r.v) },
    { head: 'Browser tab', sort: (r) => tabName(numbers, r.v.tabId) },
    { head: 'Requests', sort: (r) => r.v.requests },
    { head: 'KB read from Neon', sort: (r) => r.v.bytes, text: (r) => kbText(r.v.bytes) },
    { head: 'MB read from Neon', sort: (r) => r.v.bytes, text: (r) => mbText(r.v.bytes) },
  ]);
  const bars = views.slice(-BARS_SHOWN);
  const first = views.length - bars.length; // a bar keeps the number its page has in the table
  const max = Math.max(0, ...bars.map((v) => v.bytes));
  const useMb = unit === 'mb' || (unit === 'auto' && max >= 1024 * 1024);
  const div = useMb ? 1024 * 1024 : 1024;
  const top = niceMax(max / div);
  const label = useMb ? 'MB' : 'KB';
  const barW = 14;
  const gap = 4;
  const left = 56;
  const H = 280;
  const plotH = H - 40;
  const W = Math.max(640, left + bars.length * (barW + gap) + 16);
  const ticks = [0, 0.25, 0.5, 0.75, 1];
  const step = Math.max(1, Math.ceil(bars.length / 40));
  return (
    <>
      <PageHeader title="Network graph (per page opened)" description="How much each page you open in the app makes the database send to the app, one bar for every page opened (the last 100), oldest on the left." />
      <ErrorNote message={error} />
      {loading && !data && <Spinner label="Loading network graph" />}
      {data && (
        <div className="space-y-3">
          <Card title="Summary">
            <div className="flex flex-wrap items-end gap-6 p-3 text-sm" data-testid="graph-summary">
              <div><p className="text-xs uppercase text-navy-500">Pages opened</p><p className="text-lg font-semibold" data-testid="graph-views">{views.length}</p></div>
              <div><p className="text-xs uppercase text-navy-500">Read from Neon by them</p><p className="text-lg font-semibold">{sizeText(views.reduce((n, v) => n + v.bytes, 0))}</p></div>
              <div><p className="text-xs uppercase text-navy-500">Logged since</p><p className="text-lg font-semibold">{data.since ? formatDateTime(data.since) : '—'}</p></div>
              <label className="ml-auto flex items-center gap-2 text-xs text-navy-600">
                Period
                <select data-testid="graph-period" className="input h-8" value={String(days)} onChange={(e) => setDays(e.target.value === 'all' ? 'all' : Number(e.target.value))}>
                  {PERIODS.map(([v, l]) => <option key={String(v)} value={String(v)}>{l}</option>)}
                </select>
              </label>
              <label className="flex items-center gap-2 text-xs text-navy-600">
                Unit
                <select data-testid="graph-unit" className="input h-8" value={unit} onChange={(e) => setUnit(e.target.value as 'auto' | 'kb' | 'mb')}>
                  <option value="auto">Automatic</option>
                  <option value="kb">KB</option>
                  <option value="mb">MB</option>
                </select>
              </label>
            </div>
            <p className="px-3 pb-3 text-xs text-navy-500">
              A page counts as opened each time the address in the browser changes (also when you return to a page, and in each browser tab). The size is the app&apos;s own estimate of the result data its requests read from the database, so it approximates, and does not equal, Neon&apos;s meter. Pages that read nothing from the database are not listed. Counting begins when this feature is first used; the last 30 days are kept.
            </p>
            {!data.measuring && <p role="note" className="px-3 pb-3 text-sm text-amber-800" data-testid="graph-unmeasured">Counting has not started: the database update that creates the log table (migration 0021) has not been applied yet.</p>}
          </Card>
          <Card title={`Each page opened (${label} read from Neon${first > 0 ? `, last ${BARS_SHOWN} of ${views.length}` : ''})`}>
            {views.length === 0 ? (
              <p className="px-3 py-5 text-center text-sm text-navy-500">Nothing logged for this period yet.</p>
            ) : (
              <div className="overflow-x-auto p-3">
                <div className="mb-2 flex gap-4 text-xs text-navy-600">
                  <span className="flex items-center gap-1"><span className="inline-block h-3 w-3" style={{ background: ADMIN }} /> Admin</span>
                  <span className="flex items-center gap-1"><span className="inline-block h-3 w-3" style={{ background: VENDOR }} /> Vendor</span>
                </div>
                <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Bar graph of ${label} read from Neon for each page opened`} data-testid="network-graph">
                  {ticks.map((t) => {
                    const y = 10 + plotH - t * plotH;
                    return (
                      <g key={t}>
                        <line x1={left} x2={W - 8} y1={y} y2={y} stroke="#d5deea" strokeWidth={1} />
                        <text x={left - 6} y={y + 4} textAnchor="end" fontSize={11} fill="#475569">{(t * top).toFixed(top < 10 ? 2 : 0)}</text>
                      </g>
                    );
                  })}
                  <text x={12} y={10 + plotH / 2} fontSize={11} fill="#475569" transform={`rotate(-90 12 ${10 + plotH / 2})`} textAnchor="middle">{label}</text>
                  {bars.map((v, i) => {
                    const h = Math.max(v.bytes > 0 ? 1 : 0, (v.bytes / div / top) * plotH);
                    const x = left + i * (barW + gap);
                    return (
                      <g key={`${v.tabId}|${v.viewId}`} data-testid="graph-bar">
                        <title>{`${first + i + 1}. ${pageLabel(v.page)}${v.workbookName ? ` · ${v.workbookName}` : ''} · ${v.actor === 'vendor' ? 'Vendor' : 'Admin'} · ${tabName(numbers, v.tabId)} · ${formatDateTime(v.at)} · ${v.requests} requests · ${sizeText(v.bytes)}`}</title>
                        <rect x={x} y={10 + plotH - h} width={barW} height={h} fill={v.actor === 'vendor' ? VENDOR : ADMIN} rx={2} />
                        {i % step === 0 && <text x={x + barW / 2} y={H - 22} textAnchor="middle" fontSize={10} fill="#475569">{first + i + 1}</text>}
                      </g>
                    );
                  })}
                  <text x={left} y={H - 6} fontSize={11} fill="#475569">Page opened number ({first + 1} is the oldest shown)</text>
                </svg>
              </div>
            )}
          </Card>
          <Card title={`The pages behind the graph (newest first${views.length > ROWS_SHOWN ? `, last ${ROWS_SHOWN} of ${views.length}` : ''})`}>
            {t.bar}
            <table className="w-full text-left text-sm" data-testid="graph-table">
              <thead className="border-b border-navy-100 bg-navy-50/60 text-xs uppercase text-navy-600">
                <tr>
                  {t.th('No.', `${th} text-right`)}
                  {t.th('Opened', th)}
                  {t.th('Page', th)}
                  {t.th('Workbook file name', th)}
                  {t.th('Who', th)}
                  {t.th('Browser tab', th)}
                  {t.th('Requests', `${th} text-right`)}
                  {t.th('KB read from Neon', `${th} text-right`)}
                  {t.th('MB read from Neon', `${th} text-right`)}
                </tr>
              </thead>
              <tbody className="divide-y divide-navy-100">
                {t.items.map((g) => g.kind === 'group' ? t.headerRow(g, 9) : (({ v, n }) => (
                  <tr key={`${v.tabId}|${v.viewId}`}>
                    <td className={`${td} text-right tabular-nums`}>{n}</td>
                    <td className={td}>{formatDateTime(v.at)}</td>
                    <td className={td}>{pageLabel(v.page)}</td>
                    <td className={`${td} break-words`} style={{ background: FILE_BG }} data-testid="graph-file">{v.workbookName || '—'}</td>
                    <td className={td}>{who(v)}</td>
                    <td className={td}>{tabName(numbers, v.tabId)}</td>
                    <td className={`${td} text-right tabular-nums`}>{v.requests}</td>
                    <td className={`${td} text-right tabular-nums`}>{kbText(v.bytes)}</td>
                    <td className={`${td} text-right tabular-nums`}>{mbText(v.bytes)}</td>
                  </tr>
                ))(g.row))}
                {t.empty(9, 'Nothing logged for this period yet.')}
              </tbody>
            </table>
          </Card>
        </div>
      )}
    </>
  );
}
