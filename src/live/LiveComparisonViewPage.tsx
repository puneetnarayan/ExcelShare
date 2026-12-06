import { Suspense, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Spinner } from '@/components/ui/Spinner';
import { adminApi } from '@/lib/admin-api';
import { useLoad } from '@/lib/use-load';
import { buildCompareDocs } from './compare-docs';
import { HoverSidebar } from './HoverSidebar';
import { LazySheetEngine } from './sheet';
import { ErrorNote } from './ui';

/**
 * Full-screen comparison in the same spreadsheet engine as the workbooks (read-only): selection guides, frozen rows/columns,
 * column/row resizing, compact view, search. One tab per worksheet. Opened in its own browser tab from Compare vendors.
 */
export function LiveComparisonViewPage() {
  const [params] = useSearchParams();
  const workbookId = params.get('workbook') ?? '';
  const vendorIds = useMemo(() => (params.get('vendors') ?? '').split(',').filter(Boolean), [params]);
  const [count, setCount] = useState(3);
  const [showClosed, setShowClosed] = useState(true);
  const { data, error, loading } = useLoad(() => (workbookId ? adminApi.compare(workbookId, vendorIds) : Promise.resolve(null)), [workbookId, vendorIds.join(',')]);
  const comparison = data?.comparison ?? null;
  const docs = useMemo(() => (comparison ? buildCompareDocs(comparison, count, showClosed) : []), [comparison, count, showClosed]);

  if (!workbookId) return <p className="p-4 text-sm">Open a comparison from the Compare vendors page.</p>;
  return (
    <div className="h-[calc(100vh-2rem)] w-full overflow-hidden bg-white" data-testid="compare-view">
      {error && !comparison ? (
        <div className="p-4">
          <ErrorNote message={error} />
        </div>
      ) : loading && !comparison ? (
        <Spinner label="Loading comparison" />
      ) : comparison && docs.length === 0 ? (
        <p className="p-4 text-sm">Nothing to compare yet.</p>
      ) : (
        comparison && (
          <Suspense fallback={<Spinner label="Loading spreadsheet" />}>
            <LazySheetEngine
              key={`${count}-${showClosed}`}
              mode="vendor"
              readOnly
              sheetBar
              cacheKey={`compare:${workbookId}`}
              docs={docs}
              api={{}}
              saveLabel="Save"
              onReload={() => location.reload()}
              toolbarLeading={
                <div className="flex items-center gap-3 text-xs text-navy-700">
                  <HoverSidebar />
                  <span className="text-sm font-semibold text-navy-900" data-testid="compare-title">
                    Compare · {comparison.master.name}
                  </span>
                  <label className="flex items-center gap-1.5">
                    Cells per vendor
                    <select data-testid="cell-count" className="rounded border border-navy-200 bg-white px-1 py-0.5" value={count} onChange={(e) => setCount(Number(e.target.value))}>
                      {[1, 2, 3, 4, 5].map((n) => (
                        <option key={n} value={n}>
                          {n}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="flex items-center gap-1.5">
                    <input type="checkbox" data-testid="show-closed" checked={showClosed} onChange={(e) => setShowClosed(e.target.checked)} />
                    Show rows that end in green
                  </label>
                </div>
              }
            />
          </Suspense>
        )
      )}
    </div>
  );
}
