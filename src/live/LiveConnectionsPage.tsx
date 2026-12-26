import { useTable } from '@/components/ui/use-table';
import { useMemo, useState, type ReactNode } from 'react';
import { Badge } from '@/components/ui/Badge';
import { Card } from '@/components/ui/Card';
import { PageHeader } from '@/components/ui/PageHeader';
import { Spinner } from '@/components/ui/Spinner';
import { Link } from '@/components/ui/AppLink';
import { adminApi } from '@/lib/admin-api';
import { useLoad } from '@/lib/use-load';
import { buildConnectionViews } from '@shared/connections';
import { downloadFile } from '@/lib/export/download';
import { buildTableXlsx } from '@/lib/export/table-xlsx';
import { ErrorNote } from './ui';

type Tab = 'vendor' | 'email' | 'package';
const TABS: [Tab, string][] = [
  ['vendor', 'Vendor-wise: packages connected'],
  ['email', 'E-mail-wise: packages connected'],
  ['package', 'Package-wise: vendors and e-mails connected'],
];


interface MatrixCol {
  key: string;
  title: string;
  sub?: string;
}
interface MatrixRow {
  key: string;
  label: ReactNode;
  /** The same label as plain text, for the Excel export. */
  plain: string;
  /** Plain text of the extra column, for the Excel export. */
  extraPlain?: string;
  /** Column keys this row is connected to. */
  on: Set<string>;
  extra?: ReactNode;
}

interface MatrixProps {
  testId: string;
  corner: string;
  cols: MatrixCol[];
  rows: MatrixRow[];
  extraHeader?: string;
  empty: string;
}

/** Rows down the side, columns across the top, a tick where they are connected. The first column stays visible when scrolling. */
function Matrix({ testId, corner, cols, rows, extraHeader, empty }: MatrixProps) {
  const nameOf = (c: MatrixCol) => (c.sub ? `${c.sub} (${c.title})` : c.title);
  const t = useTable(testId, rows, [
    { head: corner, sort: (r) => r.plain },
    ...(extraHeader ? [{ head: extraHeader, sort: (r: MatrixRow) => r.extraPlain ?? '' }] : []),
    ...cols.map((c) => ({ head: nameOf(c), sort: (r: MatrixRow) => (r.on.has(c.key) ? 0 : 1), text: (r: MatrixRow) => (r.on.has(c.key) ? 'Connected' : 'Not connected') })),
    { head: 'Count', sort: (r) => r.on.size },
  ]);
  const span = cols.length + (extraHeader ? 3 : 2);
  if (rows.length === 0) return <p className="px-3 py-5 text-center text-sm text-navy-500">{empty}</p>;
  return (
    <>
    {t.bar}
    <table className="w-full border-collapse text-left text-sm" data-testid={testId}>
      <thead className="bg-navy-50/60 text-xs text-navy-700">
        <tr>
          {t.th(corner, 'sticky left-0 z-10 min-w-48 border-b border-navy-100 bg-navy-50 px-3 py-1.5 align-bottom')}
          {extraHeader && t.th(extraHeader, 'border-b border-navy-100 px-3 py-1.5 align-bottom')}
          {cols.map((c) =>
            t.th(
              nameOf(c),
              'min-w-28 max-w-40 border-b border-l border-navy-100 px-2 py-1.5 text-center align-bottom font-medium',
              <span title={`${c.key}${c.sub ? ` - ${c.sub}` : ''}`} className="text-center font-medium">
                <span className="block break-words leading-tight">{c.sub ?? c.title}</span>
                <span className="mt-0.5 block break-all font-mono text-[10px] font-normal leading-tight text-navy-500">{c.title}</span>
              </span>,
              { plain: true },
            ),
          )}
          {t.th('Count', 'border-b border-l border-navy-100 px-3 py-1.5 text-center align-bottom')}
        </tr>
      </thead>
      <tbody>
        {t.empty(span, empty)}
        {t.items.map((g) => g.kind === 'group' ? t.headerRow(g, span) : ((r) => (
          <tr key={r.key} className="group border-b border-navy-100 hover:bg-orange-50/60">
            <td className="sticky left-0 z-10 bg-white px-3 py-1.5 align-middle group-hover:bg-orange-50">{r.label}</td>
            {extraHeader && <td className="px-3 py-1.5 align-middle">{r.extra}</td>}
            {cols.map((c) => (
              <td key={c.key} className="border-l border-navy-100 px-2 py-1.5 text-center align-middle">
                {r.on.has(c.key) ? (
                  <span role="img" aria-label="connected" className="inline-flex size-5 items-center justify-center rounded-full bg-emerald-100 text-xs font-bold text-emerald-700">
                    ✓
                  </span>
                ) : (
                  <span className="text-navy-200" aria-hidden="true">·</span>
                )}
              </td>
            ))}
            <td className="border-l border-navy-100 px-3 py-1.5 text-center align-middle font-semibold text-navy-800">{r.on.size}</td>
          </tr>
        ))(g.row))}
      </tbody>
    </table>
    </>
  );
}

/** A package is a master workbook. Vendor workbook codes link to the vendor's workbook. */
export function LiveConnectionsPage() {
  const { data, error, loading } = useLoad(() => adminApi.connectionsReport(), []);
  const [tab, setTab] = useState<Tab>('vendor');
  const [filter, setFilter] = useState('');
  const views = useMemo(() => (data ? buildConnectionViews(data.assignments, data.users) : null), [data]);
  const packageCols = useMemo<MatrixCol[]>(() => {
    const m = new Map<string, string>();
    for (const v of views?.byVendor ?? []) for (const p of v.packages) m.set(p.code, p.name);
    return [...m].sort((x, y) => x[0].localeCompare(y[0])).map(([code, name]) => ({ key: code, title: code, sub: name }));
  }, [views]);
  const vendorCols = useMemo<MatrixCol[]>(() => {
    const m = new Map<string, string>();
    for (const p of views?.byPackage ?? []) for (const v of p.vendors) m.set(v.code, v.name);
    return [...m].sort((x, y) => x[0].localeCompare(y[0])).map(([code, name]) => ({ key: code, title: code, sub: name }));
  }, [views]);
  const q = filter.trim().toLowerCase();
  const has = (...xs: (string | undefined)[]) => !q || xs.some((x) => x?.toLowerCase().includes(q));

  const model: MatrixProps = (() => {
    if (!views) return { testId: '', corner: '', cols: [], rows: [], empty: '' };
    if (tab === 'vendor')
      return {
        testId: 'by-vendor',
        corner: 'Vendor',
        cols: packageCols,
        empty: 'No vendor is connected to a package yet.',
        rows: views.byVendor
          .filter((v) => has(v.vendorName, v.vendorCode, ...v.packages.flatMap((p) => [p.code, p.name])))
          .map((v) => ({
            key: v.vendorId,
            plain: `${v.vendorName} ${v.vendorCode}`,
            label: (
              <span>
                <Link to={`/admin/vendors/${v.vendorId}`}>{v.vendorName}</Link> <span className="font-mono text-xs text-navy-500">{v.vendorCode}</span>
              </span>
            ),
            on: new Set(v.packages.map((p) => p.code)),
          })),
      };
    if (tab === 'email')
      return {
        testId: 'by-email',
        corner: 'E-mail',
        extraHeader: 'Used as',
        cols: packageCols,
        empty: 'No e-mail addresses are connected yet.',
        rows: views.byEmail
          .filter((e) => has(e.email, ...e.vendors, ...e.packages.flatMap((p) => [p.code, p.name])))
          .map((e) => ({
            key: e.email,
            plain: e.vendors.length ? `${e.email}\n${e.vendors.join(', ')}` : e.email,
            extraPlain: e.roles.join(', '),
            label: (
              <div>
                <span className="break-all">{e.email}</span>
                <p className="text-xs text-navy-500">{e.vendors.join(', ')}</p>
              </div>
            ),
            extra: (
              <div className="flex flex-wrap gap-1">
                {e.roles.map((r) => (
                  <Badge key={r} tone={r === 'To' ? 'info' : r === 'Cc' ? 'warning' : 'neutral'}>
                    {r}
                  </Badge>
                ))}
              </div>
            ),
            on: new Set(e.packages.map((p) => p.code)),
          })),
      };
    return {
      testId: 'by-package',
      corner: 'Package',
      extraHeader: 'E-mails (To / Cc / Portal users)',
      cols: vendorCols,
      empty: 'No package has a vendor yet.',
      rows: views.byPackage
        .filter((p) => has(p.packageCode, p.packageName, ...p.vendors.map((v) => v.name), ...p.toEmails, ...p.ccEmails, ...p.userEmails))
        .map((p) => ({
          key: p.packageId,
          plain: `${p.packageName}\n${p.packageCode}`,
          extraPlain: ([['To', p.toEmails], ['Cc', p.ccEmails], ['Users', p.userEmails]] as const)
            .filter(([, list]) => list.length)
            .map(([label, list]) => `${label}: ${[...new Set(list)].join(', ')}`)
            .join('\n'),
          label: (
            <span>
              <Link to={`/admin/workbooks/${p.packageId}`}>{p.packageName}</Link> <span className="block font-mono text-xs text-navy-500">{p.packageCode}</span>
            </span>
          ),
          extra: (
            <div className="min-w-56 space-y-0.5 text-xs">
              {([['To', p.toEmails], ['Cc', p.ccEmails], ['Users', p.userEmails]] as const).map(([label, list]) =>
                list.length ? (
                  <div key={label}>
                    <span className="text-navy-500">{label}: </span>
                    {[...new Set(list)].map((m) => (
                      <span key={m} className="mr-1 inline-block break-all">
                        {m}
                      </span>
                    ))}
                  </div>
                ) : null,
              )}
            </div>
          ),
          on: new Set(p.vendors.map((v) => v.code)),
        })),
    };
  })();

  /** The table now on screen (active tab, current filter, current sort order aside) as an orange-header Excel file. */
  const exportExcel = async () => {
    const header = [model.corner, ...(model.extraHeader ? [model.extraHeader] : []), ...model.cols.map((c) => (c.sub ? `${c.sub}\n${c.title}` : c.title)), 'Count'];
    const rows = model.rows.map((r) => [r.plain, ...(model.extraHeader ? [r.extraPlain ?? ''] : []), ...model.cols.map((c) => (r.on.has(c.key) ? '✓' : '')), String(r.on.size)]);
    const day = new Date().toISOString().slice(0, 10);
    await downloadFile(await buildTableXlsx(model.corner.slice(0, 20) + ' connections', header, rows, { headerColor: 'FFF97316' }), `Package connections - ${TABS.find((t) => t[0] === tab)?.[1].split(':')[0]} ${day}.xlsx`, 'xlsx');
  };

  return (
    <>
      <PageHeader title="Package connections" description="Which packages (master workbooks) are connected to which vendors and e-mail addresses. Revoked assignments are not listed." />
      <ErrorNote message={error} />
      {loading && !data && <Spinner label="Loading connections" />}
      {views && data && (
        <Card>
          <div className="flex flex-wrap items-center gap-2 border-b border-navy-100 px-3 py-2">
            <div role="tablist" aria-label="Connection views" className="flex flex-wrap gap-1">
              {TABS.map(([key, label]) => (
                <button key={key} role="tab" type="button" aria-selected={tab === key} data-testid={`tab-${key}`} onClick={() => setTab(key)} className={`btn h-7 px-2.5 text-xs ${tab === key ? 'btn-primary' : 'btn-ghost'}`}>
                  {label}
                </button>
              ))}
            </div>
            <input aria-label="Filter" placeholder="Filter…" value={filter} onChange={(e) => setFilter(e.target.value)} className="ml-auto h-7 w-48 rounded border border-navy-200 px-2 text-xs" />
            <button type="button" className="btn btn-ghost h-7 px-2.5 text-xs" data-testid="export-connections" disabled={model.rows.length === 0} onClick={() => void exportExcel()}>
              Export to Excel
            </button>
          </div>
          <div className="overflow-x-auto">
            <Matrix key={tab} {...model} />
          </div>
        </Card>
      )}
    </>
  );
}
