import { useMemo, useState } from 'react';
import { Card } from '@/components/ui/Card';
import { Spinner } from '@/components/ui/Spinner';
import { useTable } from '@/components/ui/use-table';
import { adminApi } from '@/lib/admin-api';
import { useLoad } from '@/lib/use-load';
import { usageByPeriod, type PeriodUsage, type UsagePeriod } from '@shared/usage-periods';
import { ErrorNote } from './ui';
import { ADMIN_COLOUR, VENDOR_COLOUR, niceMax } from './network-events';

const MB = 1024 * 1024;
const mb = (bytes: number) => (bytes / MB).toFixed(2);
const PERIODS: ReadonlyArray<{ id: UsagePeriod; button: string; head: string; bars: number }> = [
  { id: 'day', button: 'Day wise', head: 'Day', bars: 31 },
  { id: 'week', button: 'Week wise', head: 'Week', bars: 26 },
  { id: 'month', button: 'Month wise', head: 'Month', bars: 12 },
];

/** MB read from Neon per day, week or month. The daily figures are read once; the buttons only add them up differently. */
export function UsagePeriodCard() {
  const [period, setPeriod] = useState<UsagePeriod>('day');
  const { data, error, loading } = useLoad(() => adminApi.dailyUsage(), []);
  const all = useMemo(() => usageByPeriod(data?.days ?? [], data?.today ?? '', period), [data, period]);
  const p = PERIODS.find((x) => x.id === period)!;
  return (
    <Card
      title={`MB used per ${period}${all.length > p.bars ? ` (graph: last ${p.bars} of ${all.length})` : ''}`}
      action={
        <div role="group" aria-label="Show usage per" data-testid="usage-period" className="inline-flex divide-x divide-navy-200 overflow-hidden rounded-lg border border-navy-200">
          {PERIODS.map((x) => (
            <button key={x.id} type="button" data-testid={`usage-${x.id}`} aria-pressed={period === x.id} onClick={() => setPeriod(x.id)} className={`px-4 py-1 text-[13px] font-semibold ${period === x.id ? 'bg-[#e0d4fb] text-[#3b2a6b]' : 'bg-white text-navy-600 hover:bg-navy-50'}`}>
              {x.button}
            </button>
          ))}
        </div>
      }
    >
      <ErrorNote message={error} />
      {loading && !data && <Spinner label="Loading MB used" />}
      {data && !data.measuring && <p role="note" className="p-3 text-sm text-amber-800">The daily figures could not be read from the usage log.</p>}
      {data?.measuring && all.length === 0 && <p className="px-3 py-5 text-center text-sm text-navy-500">Nothing logged yet.</p>}
      {all.length > 0 && (
        <>
          <PeriodGraph rows={all.slice(-p.bars)} period={period} />
          <PeriodTable key={period} all={all} period={period} head={p.head} />
          <p className="px-3 py-2 text-xs text-navy-500">
            The app&apos;s own estimate of the data read from Neon, in India time; it approximates, and does not equal, Neon&apos;s meter. Weeks run Monday to Sunday. Figures are kept per clock hour (UTC), so what is read between 00:00 and 00:30 counts on the day before.
          </p>
        </>
      )}
    </Card>
  );
}

function PeriodGraph({ rows, period }: { rows: PeriodUsage[]; period: UsagePeriod }) {
  const W = 1150;
  const left = 50;
  const plotH = 190;
  const base = 20 + plotH;
  const top = niceMax(Math.max(...rows.map((r) => (r.adminBytes + r.vendorBytes) / MB)));
  const slot = Math.min(190, (W - left - 10) / rows.length);
  const barW = Math.min(period === 'day' ? 44 : 64, slot * 0.7);
  const many = slot < 48; // a narrow column: smaller figures, and not every date
  const every = Math.max(1, Math.ceil((period === 'week' ? 100 : 50) / slot));
  const h = (bytes: number) => (bytes / MB / top) * plotH;
  return (
    <div className="p-3">
      <div className="mb-1 flex gap-4 text-xs text-navy-600">
        <span className="flex items-center gap-1"><span className="inline-block h-3 w-3" style={{ background: ADMIN_COLOUR }} /> Admin</span>
        <span className="flex items-center gap-1"><span className="inline-block h-3 w-3" style={{ background: VENDOR_COLOUR }} /> Vendor</span>
      </div>
      <svg width="100%" viewBox={`0 0 ${W} 236`} role="img" aria-label={`Bar graph of MB read from Neon per ${period}`} data-testid="usage-graph">
        {[0, 0.25, 0.5, 0.75, 1].map((t) => (
          <g key={t}>
            <line x1={left} x2={W - 8} y1={base - t * plotH} y2={base - t * plotH} stroke="#d5deea" />
            <text x={left - 6} y={base + 4 - t * plotH} textAnchor="end" fontSize={11} fill="#475569">{Number((t * top).toPrecision(3))}</text>
          </g>
        ))}
        <text x={12} y={20 + plotH / 2} fontSize={11} fill="#475569" transform={`rotate(-90 12 ${20 + plotH / 2})`} textAnchor="middle">MB</text>
        {rows.map((r, i) => {
          const x = left + i * slot + (slot - barW) / 2;
          const a = h(r.adminBytes);
          const v = r.vendorBytes > 0 ? Math.max(1.5, h(r.vendorBytes)) : 0;
          const total = r.adminBytes + r.vendorBytes;
          return (
            <g key={r.key} data-testid="usage-bar">
              <title>{`${r.label}${r.note ? ` (${r.note})` : ''}: ${mb(total)} MB, Admin ${mb(r.adminBytes)} MB, Vendor ${mb(r.vendorBytes)} MB, ${r.calls} requests`}</title>
              <rect x={left + i * slot} y={10} width={slot} height={base - 10} fill="transparent" />
              <rect x={x} y={base - a} width={barW} height={a} fill={ADMIN_COLOUR} rx={2} />
              {v > 0 && <rect x={x} y={base - a - v - 1} width={barW} height={v} fill={VENDOR_COLOUR} />}
              {total > 0 && <text x={x + barW / 2} y={base - 6 - a - v} textAnchor="middle" fontSize={many ? 9.5 : 12} fontWeight={700} fill="#0b1f3a">{many ? (total / MB).toFixed(1) : mb(total)}</text>}
              {(rows.length - 1 - i) % every === 0 && <text x={period === 'week' && many && i === rows.length - 1 ? W - 2 : x + barW / 2} y={base + 18} textAnchor={period === 'week' && many && i === rows.length - 1 ? 'end' : 'middle'} fontSize={11} fill="#475569">{r.short}</text>}
            </g>
          );
        })}
      </svg>
    </div>
  );
}

function PeriodTable({ all, period, head }: { all: PeriodUsage[]; period: UsagePeriod; head: string }) {
  const newest = useMemo(() => [...all].reverse(), [all]);
  const t = useTable(`usage-${period}`, newest, [
    { head, sort: (r) => r.key, text: (r) => r.label },
    { head: 'Admin MB', sort: (r) => r.adminBytes, text: (r) => mb(r.adminBytes) },
    { head: 'Vendor MB', sort: (r) => r.vendorBytes, text: (r) => mb(r.vendorBytes) },
    { head: 'Total MB', sort: (r) => r.adminBytes + r.vendorBytes, text: (r) => mb(r.adminBytes + r.vendorBytes) },
    { head: 'Requests', sort: (r) => r.calls },
  ]);
  const sum = t.rows.reduce((n, r) => ({ a: n.a + r.adminBytes, v: n.v + r.vendorBytes, c: n.c + r.calls }), { a: 0, v: 0, c: 0 });
  const td = 'px-3 py-1.5';
  const num = `${td} text-right tabular-nums`;
  return (
    <>
      {t.bar}
      <table className="w-full text-left text-sm" data-testid="usage-table">
        <thead className="border-b border-navy-100 bg-navy-50/60 text-xs uppercase text-navy-600">
          <tr>
            {t.th(head, td)}
            {['Admin MB', 'Vendor MB', 'Total MB', 'Requests'].map((h) => t.th(h, `${td} text-right`))}
          </tr>
        </thead>
        <tbody className="divide-y divide-navy-100">
          {t.items.map((g) => g.kind === 'group' ? t.headerRow(g, 5) : ((r) => (
            <tr key={r.key}>
              <td className={td}>{r.label}{r.note && <span className="text-xs text-navy-500"> ({r.note})</span>}</td>
              <td className={num}>{mb(r.adminBytes)}</td>
              <td className={num}>{mb(r.vendorBytes)}</td>
              <td className={`${num} font-bold`}>{mb(r.adminBytes + r.vendorBytes)}</td>
              <td className={num}>{r.calls}</td>
            </tr>
          ))(g.row))}
          {t.empty(5, 'Nothing logged yet.')}
          <tr className="bg-navy-50 font-bold" data-testid="usage-total">
            <td className={td}>Total</td>
            <td className={num}>{mb(sum.a)}</td>
            <td className={num}>{mb(sum.v)}</td>
            <td className={num}>{mb(sum.a + sum.v)}</td>
            <td className={num}>{sum.c}</td>
          </tr>
        </tbody>
      </table>
    </>
  );
}
