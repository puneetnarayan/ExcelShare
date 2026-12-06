import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Link } from '@/components/ui/AppLink';
import { CHANGED_BG, EDITED_BG, FROZEN_BG, GREEN_BG, RED_BG, VENDOR_TINTS, isClosedText } from './compare-docs';
import type { CompareValue, Comparison, ComparisonLine, ComparisonVendor } from '@shared/schemas/comparison';
import { Badge, statusTone } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { PageHeader } from '@/components/ui/PageHeader';
import { Spinner } from '@/components/ui/Spinner';
import { adminApi } from '@/lib/admin-api';
import { useLoad } from '@/lib/use-load';
import { ExportDialog } from './editor/ExportDialog';
import { ReviewActions } from './editor/ReviewActions';
import { useAuth } from '@/auth/AuthContext';
import { exportComparison } from '@/lib/export/run';
import { ErrorNote, SelectField } from './ui';

type View = 'all' | 'different' | 'pending';
const STATUS_LABEL: Record<string, string> = { NOT_STARTED: 'Not started', IN_PROGRESS: 'In progress', SUBMITTED: 'Submitted', REOPENED: 'Changes requested', ACCEPTED: 'Approved' };

const show = (v: CompareValue) => (v === null ? null : typeof v === 'boolean' ? (v ? 'Yes' : 'No') : typeof v === 'number' ? v.toLocaleString() : v);

/** Admin: compare every vendor's answers for one master workbook side by side. */
export function LiveComparisonPage() {
  const [params, setParams] = useSearchParams();
  const categoryId = params.get('category') ?? '';
  const workbookId = params.get('workbook') ?? '';
  const vendorFilter = params.get('vendor') ?? '';
  const sheetId = params.get('sheet') ?? '';
  const picked = useMemo(() => (params.get('vendors') ?? '').split(',').filter(Boolean), [params]);
  const [view, setView] = useState<View>('all');
  const [mode, setMode] = useState<'cards' | 'matrix'>('matrix');
  const [showLines, setShowLines] = useState(false);
  const [gridTab, setGridTab] = useState('');
  const [cellCount, setCellCount] = useState(3);
  const [showClosed, setShowClosed] = useState(true);
  const [exporting, setExporting] = useState(false);
  const { state: auth } = useAuth();

  const set = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) {
      if (v) next.set(k, v);
      else next.delete(k);
    }
    setParams(next, { replace: true });
  };

  const categories = useLoad(() => adminApi.listCategories(), []);
  const vendorList = useLoad(() => adminApi.listVendors(), []);
  const overview = useLoad(() => adminApi.comparisonOverview(categoryId || undefined, vendorFilter || undefined), [categoryId, vendorFilter]);
  const cmp = useLoad(() => (workbookId ? adminApi.compare(workbookId, picked, sheetId || undefined) : Promise.resolve(null)), [workbookId, picked.join(','), sheetId]);

  const comparison = cmp.data?.comparison ?? null;
  const lines = useMemo(() => {
    if (!comparison) return [];
    return comparison.lines.filter((l) => (view === 'different' ? l.diff === 'different' : view === 'pending' ? l.values.some((v) => v === null) : true));
  }, [comparison, view]);

  return (
    <>
      <PageHeader
        title="Compare vendors"
        description="Vendor answers for the same master workbook, side by side. Only fields vendors can fill are compared."
        actions={
          comparison && comparison.vendors.length > 0 ? (
            <Button data-testid="export-open" onClick={() => setExporting(true)}>
              Export report
            </Button>
          ) : undefined
        }
      />
      <Card className="mb-2.5">
        <div className="flex flex-wrap items-end gap-3 p-4">
          <SelectField label="Category" className="w-52" value={categoryId} onChange={(e) => set({ category: e.target.value, workbook: null, vendors: null, sheet: null })}>
            <option value="">All packages</option>
            {(categories.data?.categories ?? []).map((c) => (
              <option key={c.id} value={c.id}>
                {c.name} ({c.code})
              </option>
            ))}
          </SelectField>
          <SelectField label="Workbook" className="w-72" value={workbookId} onChange={(e) => set({ workbook: e.target.value, vendors: null, sheet: null })}>
            <option value="">Select a workbook…</option>
            {(overview.data?.workbooks ?? []).map((w) => (
              <option key={w.masterWorkbookId} value={w.masterWorkbookId}>
                {w.name} · {w.categoryCode} · {w.vendorCount} vendor{w.vendorCount === 1 ? '' : 's'}
              </option>
            ))}
          </SelectField>
          {!workbookId && (
            <SelectField label="Vendor" className="w-52" value={vendorFilter} onChange={(e) => set({ vendor: e.target.value })}>
              <option value="">All vendors</option>
              {(vendorList.data?.vendors ?? []).map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name} ({v.code})
                </option>
              ))}
            </SelectField>
          )}
          {comparison && comparison.sheets.length > 1 && (
            <SelectField label="Worksheet" className="w-44" value={sheetId} onChange={(e) => set({ sheet: e.target.value })}>
              <option value="">All worksheets</option>
              {comparison.sheets.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </SelectField>
          )}
          {workbookId && (
            <Button variant="ghost" onClick={() => set({ workbook: null, vendors: null, sheet: null })}>
              Back to overview
            </Button>
          )}
        </div>
        {comparison && comparison.assigned.length > 0 && (
          <div className="flex flex-wrap items-center gap-3 border-t border-navy-100 px-4 py-1.5 text-sm">
            <span className="font-medium text-navy-800">Vendors:</span>
            {comparison.assigned.map((a) => {
              const on = picked.length === 0 || picked.includes(a.vendorId);
              return (
                <label key={a.vendorId} className="inline-flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={on}
                    onChange={() => {
                      const current = picked.length ? picked : comparison.assigned.map((x) => x.vendorId);
                      const next = on ? current.filter((id) => id !== a.vendorId) : [...current, a.vendorId];
                      set({ vendors: next.length === 0 || next.length === comparison.assigned.length ? null : next.join(',') });
                    }}
                  />
                  {a.name} <span className="font-mono text-xs text-navy-500">{a.code}</span>
                </label>
              );
            })}
          </div>
        )}
      </Card>

      <ErrorNote message={overview.error ?? cmp.error} />
      {exporting && comparison && (
        <ExportDialog
          kind="comparison"
          title="Export comparison report"
          hint={`Exports what is on screen: ${comparison.vendors.length} vendor${comparison.vendors.length === 1 ? '' : 's'}${sheetId ? ', the chosen worksheet' : ''}. Change the vendor or worksheet filters first to narrow the report.`}
          onRun={(format, options) => exportComparison(comparison, format, options, auth.status === 'authenticated' ? auth.user.displayName : undefined)}
          onClose={() => setExporting(false)}
        />
      )}

      {!workbookId && (
        <Card title="Workbooks with assigned vendors">
          {overview.loading && !overview.data ? (
            <Spinner label="Loading" />
          ) : (overview.data?.workbooks ?? []).length === 0 ? (
            <p className="px-3 py-4 text-center text-sm text-navy-500">No master workbook has vendors assigned yet. Open a master workbook and use “Assign vendors”.</p>
          ) : (
            <table className="w-full text-left text-sm">
              <thead className="bg-navy-50 text-xs uppercase text-navy-600">
                <tr>
                  {['Workbook', 'Package', 'Vendors', 'Not started', 'In progress', 'Submitted', 'Approved', 'Changes requested', ''].map((h) => (
                    <th key={h} className="px-4 py-2 font-medium">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-navy-100">
                {overview.data!.workbooks.map((w) => (
                  <tr key={w.masterWorkbookId}>
                    <td className="px-4 py-2 font-medium">{w.name}</td>
                    <td className="px-4 py-2">
                      {w.categoryName} ({w.categoryCode})
                    </td>
                    <td className="px-4 py-2" data-testid="vendors-all">
                      <VendorNames vendors={w.vendors} />
                    </td>
                    {(['NOT_STARTED', 'IN_PROGRESS', 'SUBMITTED', 'ACCEPTED', 'REOPENED'] as const).map((st) => (
                      <td key={st} className="px-4 py-2" data-testid={`vendors-${st.toLowerCase()}`}>
                        <VendorNames vendors={w.vendors.filter((v) => v.status === st)} />
                      </td>
                    ))}
                    <td className="px-4 py-2">
                      <Link to={`/admin/compare/view?workbook=${w.masterWorkbookId}`} data-plain>
                        <Button size="sm" data-testid="compare-open">
                          Compare
                        </Button>
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      )}

      {workbookId && cmp.loading && !comparison && <Spinner label="Loading comparison" />}
      {comparison && (
        <>
          <p className="mb-3 text-sm text-navy-600">
            <span className="font-medium text-navy-900">{comparison.master.name}</span> · {comparison.master.categoryName} ({comparison.master.categoryCode}) · {comparison.vendors.length} vendor{comparison.vendors.length === 1 ? '' : 's'} shown
          </p>
          {comparison.vendors.length === 0 ? (
            <Card>
              <p className="px-3 py-4 text-center text-sm text-navy-500">No vendors to compare. Assign vendors to this workbook, or tick at least one vendor above.</p>
            </Card>
          ) : (
            <>
              <div className="mb-2.5 flex items-center gap-2 text-sm">
                <span className="text-navy-600">Vendors shown as</span>
                <Button size="sm" data-testid="mode-cards" variant={mode === 'cards' ? 'primary' : 'secondary'} aria-pressed={mode === 'cards'} onClick={() => setMode('cards')}>
                  Cards
                </Button>
                <Button size="sm" data-testid="mode-matrix" variant={mode === 'matrix' ? 'primary' : 'secondary'} aria-pressed={mode === 'matrix'} onClick={() => setMode('matrix')}>
                  Matrix
                </Button>
                <Link to={`/admin/compare/view?workbook=${workbookId}${picked.length ? `&vendors=${picked.join(',')}` : ''}`} data-plain className="ml-3">
                  <Button size="sm" variant="secondary" data-testid="open-full-view">
                    Open full-screen view ↗
                  </Button>
                </Link>
              </div>
              {mode === 'cards' ? (
                <div className="mb-2.5 grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                  {comparison.vendors.map((v) => (
                    <VendorCard key={v.vendorWorkbookId} v={v} onChanged={cmp.reload} />
                  ))}
                </div>
              ) : (
                <VendorMatrix vendors={comparison.vendors} onChanged={cmp.reload} />
              )}

              <ExcelGrid grid={comparison.grid} vendors={comparison.vendors} tab={gridTab} onTab={setGridTab} count={cellCount} onCount={setCellCount} showClosed={showClosed} onShowClosed={setShowClosed} />

              <div className="mb-2.5 mt-3">
                <Button size="sm" variant="ghost" data-testid="toggle-lines" onClick={() => setShowLines((x) => !x)}>
                  {showLines ? 'Hide detailed field list' : 'Show detailed field list'}
                </Button>
              </div>
              {showLines && (
              <>
              <div className="mb-3 flex flex-wrap items-center gap-2 text-sm">
                {(
                  [
                    ['all', `All fields (${comparison.totals.lines})`],
                    ['different', `Differences (${comparison.totals.different})`],
                    ['pending', `Pending answers (${comparison.lines.filter((l) => l.values.some((x) => x === null)).length})`],
                  ] as const
                ).map(([k, label]) => (
                  <Button key={k} size="sm" variant={view === k ? 'primary' : 'secondary'} data-testid={`view-${k}`} onClick={() => setView(k)}>
                    {label}
                  </Button>
                ))}
                <span className="ml-2 text-xs text-navy-500">
                  <Swatch className="bg-amber-100" /> values differ · <Swatch className="bg-emerald-100" /> lowest number · <Swatch className="bg-rose-100" /> highest number · <span className="text-red-700">pending</span> = not answered
                </span>
              </div>
              {comparison.truncated && <p className="mb-2 text-xs text-amber-800">Showing the first {comparison.lines.length} fields only. Pick a single worksheet to see the rest.</p>}

              <div className="overflow-x-auto rounded-lg border border-navy-200 bg-white">
                <table className="min-w-full text-left text-sm" data-testid="comparison-table">
                  <thead className="sticky top-0 bg-navy-50 text-xs text-navy-700">
                    <tr>
                      <th className="px-3 py-2 font-medium">Item</th>
                      <th className="px-3 py-2 font-medium">Field</th>
                      {comparison.vendors.map((v) => (
                        <th key={v.vendorWorkbookId} className="min-w-36 px-3 py-2 font-medium">
                          <Link to={`/admin/vendor-workbooks/${v.vendorWorkbookId}`} title="Open this vendor's workbook">
                            {v.vendorName}
                          </Link>
                          <div className="font-mono text-[10px] font-normal text-navy-500">{v.workbookCode}</div>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {lines.length === 0 && (
                      <tr>
                        <td colSpan={2 + comparison.vendors.length} className="px-4 py-4 text-center text-navy-500">
                          {view === 'different' ? 'No differences between the selected vendors.' : view === 'pending' ? 'Every compared field is answered.' : 'No fields to compare.'}
                        </td>
                      </tr>
                    )}
                    {lines.map((l) => (
                      <LineRow key={`${l.sheetId}|${l.rowId}|${l.columnId}`} l={l} vendors={comparison.vendors} showSheet={comparison.sheets.length > 1 && !sheetId} />
                    ))}
                  </tbody>
                </table>
              </div>
              </>
              )}
            </>
          )}
        </>
      )}
    </>
  );
}

const showCell = (v: CompareValue) => {
  const t = show(v);
  return t === null ? '' : String(t);
};

const isClosed = isClosedText;

/**
 * Excel-style comparison: one tab per worksheet. The master's frozen columns (light yellow) identify the row, then each vendor's
 * last N cells with content. The last cell of a vendor is green when it says "Point closed",
 * otherwise light red. Rows where every vendor with content is green can be hidden.
 */
function ExcelGrid({ grid, vendors, tab, onTab, count, onCount, showClosed, onShowClosed }: { grid: Comparison['grid']; vendors: ComparisonVendor[]; tab: string; onTab: (id: string) => void; count: number; onCount: (n: number) => void; showClosed: boolean; onShowClosed: (b: boolean) => void }) {
  if (grid.length === 0) return null;
  const sheet = grid.find((g) => g.sheetId === tab) ?? grid[0]!;
  const bold = 'border-r-2 border-r-navy-700';
  const rows = sheet.rows.filter((r) => {
    if (showClosed) return true;
    const withContent = r.vendors.filter((c) => c.length > 0);
    return !(withContent.length > 0 && withContent.every((c) => isClosed(c[c.length - 1]!.v)));
  });
  const slots = Array.from({ length: count }, (_, k) => k);
  return (
    <div className="rounded-lg border border-navy-200 bg-white" data-testid="excel-grid">
      <div className="flex flex-wrap items-center gap-4 border-b border-navy-100 px-3 py-1.5 text-xs text-navy-700">
        <label className="flex items-center gap-1.5">
          Cells per vendor
          <select data-testid="cell-count" className="rounded border border-navy-200 bg-white px-1 py-0.5" value={count} onChange={(e) => onCount(Number(e.target.value))}>
            {[1, 2, 3, 4, 5].map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </label>
        <label className="flex items-center gap-1.5">
          <input type="checkbox" data-testid="show-closed" checked={showClosed} onChange={(e) => onShowClosed(e.target.checked)} />
          Show rows that end in green (Point closed)
        </label>
        <span className="flex items-center gap-2">
          <Swatch className="bg-green-100" /> Point closed <Swatch className="bg-yellow-200" /> edited since last decision <Swatch className="bg-red-50" /> other last cell
        </span>
      </div>
      <div className="overflow-x-auto">
        <table className="min-w-full border-collapse text-left text-sm">
          <thead>
            <tr className="border-b-2 border-b-navy-700 text-xs text-navy-700">
              {sheet.frozenHeaders.map((h, i) => (
                <th key={i} style={{ background: FROZEN_BG }} className={`border border-navy-200 px-2 py-1 font-medium ${i === sheet.frozenHeaders.length - 1 ? bold : ''}`}>
                  {h}
                </th>
              ))}
              {vendors.map((v, vi) => (
                <th key={v.vendorWorkbookId} colSpan={count} style={{ background: VENDOR_TINTS[vi % VENDOR_TINTS.length] }} className="min-w-48 border border-navy-200 px-2 py-1 text-center font-medium">
                  <Link to={`/admin/vendor-workbooks/${v.vendorWorkbookId}`} title="Open this vendor's workbook">
                    {v.vendorName}
                  </Link>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr>
                <td colSpan={sheet.frozenHeaders.length + vendors.length * count} className="px-4 py-4 text-center text-navy-500">
                  Nothing to show on this worksheet.
                </td>
              </tr>
            )}
            {rows.map((r, ri) => (
              <tr key={ri} data-testid="grid-row">
                {r.frozen.map((v, i) => (
                  <td key={i} style={{ background: FROZEN_BG }} className={`border border-navy-200 px-2 py-1 align-top ${i === r.frozen.length - 1 ? bold : ''}`}>
                    {showCell(v)}
                  </td>
                ))}
                {r.vendors.map((all, vi) => {
                  const cells = all.slice(-count);
                  return slots.map((k) => {
                    // cells are right-aligned in the block so the vendor's LAST cell is always the last column of its block
                    const c = cells[k - (count - cells.length)];
                    const isLast = !!c && k === count - 1;
                    const ok = !!c && isClosed(c.v);
                    const bg = ok ? GREEN_BG : isLast ? (c.edited || c.changed ? EDITED_BG : RED_BG) : c?.changed ? CHANGED_BG : undefined;
                    return (
                      <td key={`${vi}-${k}`} title={c?.header} style={bg ? { background: bg } : undefined} className={`border border-navy-200 px-2 py-1 align-top ${ok ? 'text-center' : ''}`} data-testid="grid-cell" data-last={isLast ? (isClosed(c!.v) ? 'closed' : 'open') : undefined}>
                        {c ? <span className="whitespace-pre-wrap break-words">{showCell(c.v)}</span> : null}
                      </td>
                    );
                  });
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {sheet.truncated && <p className="px-3 py-1 text-xs text-amber-800">Only the first rows are shown. Pick a single worksheet to see the rest.</p>}
      <div role="tablist" aria-label="Worksheets" className="flex flex-wrap gap-1 border-t border-navy-200 bg-navy-50 px-2 py-1">
        {grid.map((g) => (
          <button key={g.sheetId} role="tab" type="button" aria-selected={g.sheetId === sheet.sheetId} data-testid="grid-tab" onClick={() => onTab(g.sheetId)} className={`rounded-t px-3 py-0.5 text-xs ${g.sheetId === sheet.sheetId ? 'border border-b-0 border-navy-300 bg-white font-semibold' : 'text-navy-600 hover:bg-white'}`}>
            {g.sheetName}
          </button>
        ))}
      </div>
      {sheet.frozenFallback && <p className="px-3 pb-1 text-[11px] text-navy-500">This worksheet has no frozen columns in the master, so its first column identifies the rows.</p>}
    </div>
  );
}

function VendorMatrix({ vendors, onChanged }: { vendors: ComparisonVendor[]; onChanged: () => void }) {
  return (
    <div className="mb-2.5 overflow-x-auto rounded-lg border border-navy-200 bg-white" data-testid="vendor-matrix">
      <table className="min-w-full text-left text-sm">
        <thead className="bg-navy-50 text-xs uppercase text-navy-600">
          <tr>
            {['Vendor', 'File', 'Status', 'Completion', 'Required pending', 'Rows closed', 'Submission', 'Review'].map((h) => (
              <th key={h} className="px-3 py-1.5 font-medium">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-navy-100">
          {vendors.map((v) => (
            <tr key={v.vendorWorkbookId}>
              <td className="px-3 py-1.5">
                <Link to={`/admin/vendor-workbooks/${v.vendorWorkbookId}`}>{v.vendorName}</Link>
              </td>
              <td className="px-3 py-1.5 font-mono text-xs">{v.workbookCode}</td>
              <td className="px-3 py-1.5">
                <Badge tone={statusTone(v.status)}>{STATUS_LABEL[v.status] ?? v.status}</Badge>
              </td>
              <td className="px-3 py-1.5">{v.completionPct}%</td>
              <td className="px-3 py-1.5">{v.pendingRequired}</td>
              <td className="px-3 py-1.5" data-testid="matrix-rows-closed">
                {v.rowsClosed} of {v.rowsTotal}
              </td>
              <td className="px-3 py-1.5 text-xs">{v.submission ? `Round ${v.submission.round} · ${v.submission.status}` : '—'}</td>
              <td className="px-3 py-1.5">
                <ReviewActions workbookId={v.vendorWorkbookId} status={v.status} rows={{ closed: v.rowsClosed, total: v.rowsTotal }} alwaysShow onDone={() => onChanged()} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const Swatch = ({ className }: { className: string }) => <span className={`inline-block h-3 w-3 rounded-sm align-middle ring-1 ring-navy-200 ${className}`} />;

function LineRow({ l, vendors, showSheet }: { l: ComparisonLine; vendors: ComparisonVendor[]; showSheet: boolean }) {
  const rowTone = l.diff === 'different' ? 'bg-amber-50' : '';
  return (
    <tr className={`border-t border-navy-100 ${rowTone}`} data-diff={l.diff}>
      <td className="px-3 py-2 align-top">
        <div className="font-medium text-navy-900">{l.context.length ? l.context.map((c) => String(show(c.value))).join(' · ') : `Row ${l.row}`}</div>
        <div className="text-[11px] text-navy-500">
          {showSheet ? `${l.sheetName} · ` : ''}row {l.row}
        </div>
      </td>
      <td className="px-3 py-2 align-top">
        {l.field}
        {l.required && <span className="ml-1 text-red-700" title="Mandatory">*</span>}
      </td>
      {l.values.map((v, i) => {
        const cls = l.lowest.includes(i) ? 'bg-emerald-100 font-medium' : l.highest.includes(i) ? 'bg-rose-100' : '';
        const text = show(v);
        return (
          <td key={vendors[i]!.vendorWorkbookId} className={`px-3 py-2 align-top ${cls}`} data-testid="cmp-cell">
            {text === null ? <span className="text-red-700">pending</span> : <span className="whitespace-pre-wrap break-words">{text}</span>}
          </td>
        );
      })}
    </tr>
  );
}

function VendorCard({ v, onChanged }: { v: ComparisonVendor; onChanged: () => void }) {
  return (
    <div className="rounded-lg border border-navy-200 bg-white p-3" data-testid="vendor-card">
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="font-medium text-navy-900">{v.vendorName}</p>
          <p className="font-mono text-[11px] text-navy-500">{v.workbookCode}</p>
        </div>
        <Badge tone={statusTone(v.status)}>{STATUS_LABEL[v.status] ?? v.status}</Badge>
      </div>
      <div className="mt-3">
        <div className="flex justify-between text-xs text-navy-600">
          <span>Completion</span>
          <span data-testid="completion">{v.completionPct}%</span>
        </div>
        <div className="mt-1 h-2 overflow-hidden rounded-full bg-navy-100">
          <div className={`h-full ${v.completionPct === 100 ? 'bg-emerald-500' : 'bg-blue-500'}`} style={{ width: `${v.completionPct}%` }} />
        </div>
        <p className="mt-1 text-xs text-navy-500">
          {v.filledCells} of {v.inputCells} fields answered · {v.pendingRequired > 0 ? <span className="text-red-700">{v.pendingRequired} mandatory pending</span> : 'no mandatory pending'}
        </p>
        <p className="text-xs text-navy-500" data-testid="rows-closed">
          Rows closed: {v.rowsClosed} of {v.rowsTotal}
        </p>
        {v.submission && <p className="text-xs text-navy-500">Submission round {v.submission.round}: {v.submission.status.toLowerCase()}</p>}
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-1.5">
        <Link to={`/admin/vendor-workbooks/${v.vendorWorkbookId}`} data-plain>
          <Button size="sm" variant="secondary" data-testid="open-vendor-workbook">
            Open workbook
          </Button>
        </Link>
        <ReviewActions workbookId={v.vendorWorkbookId} status={v.status} rows={{ closed: v.rowsClosed, total: v.rowsTotal }} alwaysShow onDone={() => onChanged()} />
      </div>
    </div>
  );
}

/** Vendor names (each opens that vendor's file in a new tab), or a dash when there are none. */
function VendorNames({ vendors }: { vendors: { vendorWorkbookId: string; name: string }[] }) {
  if (vendors.length === 0) return <span className="text-navy-400">—</span>;
  return (
    <ul className="space-y-0.5">
      {vendors.map((v) => (
        <li key={v.vendorWorkbookId}>
          <Link to={`/admin/vendor-workbooks/${v.vendorWorkbookId}`}>{v.name}</Link>
        </li>
      ))}
    </ul>
  );
}
