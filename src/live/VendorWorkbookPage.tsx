import { Suspense, useCallback, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Badge, statusTone } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Spinner } from '@/components/ui/Spinner';
import { ApiError } from '@/lib/api';
import { errorMessage, useLoad } from '@/lib/use-load';
import { vendorApi, type MissingRequired } from '@/live/vendor-api';
import { ErrorNote } from './ui';
import { LazySheetEngine, type EngineApi, type LoadedDocument } from './sheet';

interface Loaded {
  docs: LoadedDocument[];
  versions: Record<string, Map<string, number>>;
}

/** /vendor/workbooks/:id - the vendor's own copy, in the same spreadsheet engine, limited to what the Admin opened up. */
export function VendorWorkbookPage() {
  const { id = '' } = useParams();
  const [reloadKey, setReloadKey] = useState(0);
  const wb = useLoad(() => vendorApi.get(id), [id, reloadKey]);
  const loaded = useLoad<Loaded>(async () => {
    const detail = await vendorApi.get(id);
    const docs: LoadedDocument[] = [];
    const versions: Record<string, Map<string, number>> = {};
    for (const sheet of detail.workbook.sheets) {
      const { document: d } = await vendorApi.document(id, sheet.id);
      const map = new Map<string, number>();
      for (const c of d.cells) {
        const row = d.rows[c.r];
        const col = d.columns[c.c];
        if (c.ver && row && col) map.set(`${row.id}|${col.id}`, c.ver);
      }
      versions[d.masterSheetId] = map;
      docs.push({ sheetId: d.masterSheetId, name: d.name, revision: 0, columns: d.columns, rows: d.rows, cells: d.cells, styles: d.styles as LoadedDocument['styles'], config: d.config });
    }
    return { docs, versions };
  }, [id, reloadKey]);

  const [engineReady, setEngineReady] = useState<number | null>(null);
  const [showInfo, setShowInfo] = useState(false);
  const released = engineReady === reloadKey;
  const [missing, setMissing] = useState<MissingRequired[] | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const engineApi = useMemo<EngineApi>(
    () => ({
      saveResponses: async (sheetId, edits, opts) => ({ versions: (await vendorApi.saveResponses(id, sheetId, { edits }, opts)).result.versions }),
      loadSheet: async (sheetId) => {
        const d = (await vendorApi.document(id, sheetId)).document;
        const versions = new Map<string, number>();
        for (const c of d.cells) {
          const row = d.rows[c.r];
          const col = d.columns[c.c];
          if (c.ver && row && col) versions.set(`${row.id}|${col.id}`, c.ver);
        }
        return { doc: { sheetId: d.masterSheetId, name: d.name, revision: 0, columns: d.columns, rows: d.rows, cells: d.cells, styles: d.styles as never, config: d.config }, versions };
      },
    }),
    [id],
  );
  const reload = useCallback(() => {
    setMissing(null);
    setReloadKey((k) => k + 1);
  }, []);

  async function submit(controller: { flush(): Promise<void>; hasUnsavedChanges(): boolean } | null) {
    setSubmitting(true);
    setSubmitError(null);
    try {
      await controller?.flush();
      if (controller?.hasUnsavedChanges()) throw new Error('Your latest answers could not be saved yet. Fix the problem shown above, then submit again.');
      await vendorApi.submit(id);
      reload();
    } catch (e) {
      if (e instanceof ApiError && e.status === 409 && (e.details as { missing?: MissingRequired[] } | undefined)?.missing) {
        setMissing((e.details as { missing: MissingRequired[] }).missing);
        setSubmitError(e.message);
      } else setSubmitError(errorMessage(e));
    } finally {
      setSubmitting(false);
    }
  }

  const [controller, setController] = useState<Parameters<typeof submit>[0]>(null);

  if (wb.error && !wb.data) {
    return (
      <>
        <ErrorNote message={wb.error} />
        <Link to="/vendor" className="text-sm underline">
          Back to my workbooks
        </Link>
      </>
    );
  }
  if (!wb.data) return <Spinner label="Loading workbook" />;
  const workbook = wb.data.workbook;

  return (
    <>
      <div className="mb-2 flex flex-wrap items-center gap-2 text-sm">
        <Link to="/vendor" className="text-navy-600 underline-offset-2 hover:underline">
          ← My workbooks
        </Link>
        <span className="font-semibold text-navy-900">{workbook.name}</span>
        <Badge tone={statusTone(workbook.status)}>{workbook.status}</Badge>
        <Button variant="secondary" data-testid="info-toggle" aria-expanded={showInfo} onClick={() => setShowInfo((v) => !v)}>
          {showInfo ? 'Hide details' : 'Details'}
        </Button>
        {workbook.canEdit && (
          <Button className="ml-auto" data-testid="submit-workbook" disabled={submitting || !loaded.data} onClick={() => void submit(controller)}>
            {submitting ? 'Submitting…' : 'Submit workbook'}
          </Button>
        )}
      </div>
      {showInfo && (
        <p data-testid="workbook-info" className="mb-3 rounded-md border border-navy-100 bg-white p-3 text-xs text-navy-500">
          <span className="font-mono">{workbook.fileName}</span> · {workbook.packageName} ({workbook.packageCode})
        </p>
      )}
      {!workbook.canEdit && (
        <p role="status" className="mb-3 rounded-md border border-navy-200 bg-navy-50 px-3 py-2 text-sm text-navy-800">
          This workbook is read-only because it has been submitted.
        </p>
      )}
      {submitError && (
        <div role="alert" data-testid="submit-error" className="mb-3 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
          <p>{submitError}</p>
          {missing && missing.length > 0 && (
            <ul className="mt-1 list-disc pl-5">
              {missing.slice(0, 10).map((m) => (
                <li key={`${m.rowId}-${m.columnId}`}>
                  {m.sheetName}: row {m.row}, column {m.column}
                </li>
              ))}
              {missing.length > 10 && <li>…and {missing.length - 10} more</li>}
            </ul>
          )}
        </div>
      )}
      <div className="h-[calc(100vh-9rem)] min-h-[520px] overflow-hidden rounded-lg border border-navy-200 bg-white" data-testid="editor-frame">
        {loaded.error && !loaded.data && !released ? (
          <div className="p-4">
            <ErrorNote message={loaded.error} />
          </div>
        ) : !loaded.data && !released ? (
          <Spinner label="Loading worksheets" />
        ) : (
          <Suspense fallback={<Spinner label="Loading spreadsheet" />}>
            <LazySheetEngine
              key={`${id}-${reloadKey}`}
              mode="vendor"
              cacheKey={id}
              docs={loaded.data?.docs ?? []}
              vendorVersions={loaded.data?.versions}
              api={engineApi}
              readOnly={!workbook.canEdit}
              onReload={reload}
              onController={(c) => {
                setController(c);
                if (c) {
                  setEngineReady(reloadKey);
                  loaded.clear();
                }
              }}
            />
          </Suspense>
        )}
      </div>
    </>
  );
}
