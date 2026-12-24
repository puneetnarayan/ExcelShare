import { Suspense, useCallback, useMemo, useRef, useState } from 'react';
import { useTabName } from '@/lib/tab-identity';
import { useParams } from 'react-router-dom';
import { Link } from '@/components/ui/AppLink';
import { Badge, statusTone } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Spinner } from '@/components/ui/Spinner';
import { adminApi, type WorkbookDetail } from '@/lib/admin-api';
import { errorMessage, useLoad } from '@/lib/use-load';
import { ConfirmDialog } from './editor/ConfirmDialog';
import { ToastRegion, useToasts } from './editor/toasts';
import { WorkbookForm } from './editor/WorkbookForm';
import { ErrorNote, formatDate } from './ui';
import { PageMenu } from './PageMenu';
import { AssignVendorsDialog } from './editor/AssignVendorsDialog';
import { ExportDialog } from './editor/ExportDialog';
import { exportMasterWorkbook } from '@/lib/export/run';
import { LazySheetEngine, splitForOpening, type EngineApi, type LaterSheet, type LoadedDocument, type SheetController } from './sheet';

/** /admin/workbooks/:id - workbook details, worksheet tabs and the spreadsheet editor. */
export function WorkbookEditorPage() {
  const { id = '' } = useParams();
  const [reloadKey, setReloadKey] = useState(0);
  const wb = useLoad<WorkbookDetail>(() => adminApi.getWorkbook(id), [id]);
  const categories = useLoad(() => adminApi.listCategories(), []);
  const { toasts, push, dismiss } = useToasts();
  const [editingDetails, setEditingDetails] = useState(false);
  const [confirmArchive, setConfirmArchive] = useState(false);
  const [confirmPublish, setConfirmPublish] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [assigning, setAssigning] = useState(false);
  const [busy, setBusy] = useState(false);
  const controllerRef = useRef<SheetController | null>(null);
  const pictureInput = useRef<HTMLInputElement>(null);
  const [addingPicture, setAddingPicture] = useState(false);
  const [publishing, setPublishing] = useState(false);

  const workbook = wb.data?.workbook;
  useTabName(workbook?.name);
  const sheets = wb.data?.sheets ?? [];
  const archivedSheets = sheets.filter((s) => s.archived);
  const archivedWorkbook = workbook?.status === 'ARCHIVED';

  // Every active worksheet is loaded once and handed to the spreadsheet engine; the engine then owns the data.
  // The worksheet list comes from the workbook request above (no second request for it). The documents are only
  // refetched when the set of active worksheets changes or the editor is reloaded.
  const activeKey = wb.data ? wb.data.sheets.filter((s) => !s.archived).map((s) => s.id).join(',') : null;
  const docs = useLoad<{ docs: LoadedDocument[]; later: LaterSheet[]; order: string[] } | null>(async () => {
    if (activeKey === null || !wb.data) return null;
    const active = wb.data.sheets.filter((s) => !s.archived);
    // Only the first worksheet (and those with pictures) is loaded now; the others when their tab is opened.
    const { now, later } = splitForOpening(active);
    const loaded = await Promise.all(now.map((s) => adminApi.getSheetDocument(s.id)));
    return { docs: loaded.map((r) => r.document), later, order: active.map((s) => s.id) };
  }, [id, reloadKey, activeKey]);
  // Once the editor has taken over the data, the page's own copy is released (the editor keeps its own).
  const [engineReady, setEngineReady] = useState<number | null>(null);
  const released = engineReady === reloadKey;

  const engineApi = useMemo<EngineApi>(
    () => ({
      saveSheet: async (sheetId, input, opts) => ({ revision: (await adminApi.saveSheetDocument(sheetId, input, { keepalive: opts?.keepalive })).result.revision }),
      loadSheet: async (sheetId) => ({ doc: (await adminApi.getSheetDocument(sheetId)).document }),
      createSheet: async (name) => ({ id: (await adminApi.createSheet(id, name)).sheetId }),
      renameSheet: async (sheetId, name) => void (await adminApi.updateSheet(sheetId, { name })),
      archiveSheet: async (sheetId) => void (await adminApi.updateSheet(sheetId, { archived: true })),
      reorderSheets: async (ids) => void (await adminApi.reorderSheets(id, ids)),
      movePicture: async (sheetId, placementId, place) => void (await adminApi.moveSheetImage(sheetId, placementId, place)),
      deletePicture: async (sheetId, placementId) => void (await adminApi.deleteSheetImage(sheetId, placementId)),
    }),
    [id],
  );
  const reloadEngine = useCallback(() => {
    setReloadKey((k) => k + 1);
    wb.reload();
  }, [wb]);

  /** "Insert picture": shrinks the chosen picture, stores it at the selected cell, then reopens the editor so it shows. */
  async function insertPicture(file: File) {
    const c = controllerRef.current;
    if (!c) return;
    setAddingPicture(true);
    try {
      const { sheetId, col, row, cellWidth, cellHeight } = c.pictureAnchor();
      if (c.hasUnsavedChanges()) await c.flush(); // so the cell the picture starts in exists on the server
      const doc = (await adminApi.getSheetDocument(sheetId)).document;
      const { shrinkImage } = await import('@/lib/image-shrink');
      const shrunk = await shrinkImage(new Uint8Array(await file.arrayBuffer()));
      // The picture goes INSIDE the selected cell: as large as fits, keeping its proportions, with a pixel of cell border left around it.
      const k = Math.min((cellWidth - 2) / shrunk.naturalWidth, (cellHeight - 2) / shrunk.naturalHeight);
      const fit = { width: Math.round(shrunk.naturalWidth * k), height: Math.round(shrunk.naturalHeight * k) };
      await adminApi.addSheetImage(sheetId, {
        data: shrunk.data,
        mime: shrunk.mime,
        width: shrunk.width,
        height: shrunk.height,
        columnId: doc.columns[col]?.id ?? null,
        rowId: doc.rows[row]?.id ?? null,
        col,
        row,
        colOffset: 1,
        rowOffset: 1,
        displayWidth: Math.max(4, fit.width),
        displayHeight: Math.max(4, fit.height),
      });
      push('success', 'Picture added');
      reloadEngine();
    } catch (e) {
      push('error', `The picture could not be added: ${errorMessage(e)}`);
    } finally {
      setAddingPicture(false);
    }
  }

  async function act(fn: () => Promise<unknown>, success: string): Promise<boolean> {
    setBusy(true);
    try {
      await fn();
      push('success', success);
      wb.reload();
      return true;
    } catch (e) {
      push('error', errorMessage(e));
      wb.reload();
      return false;
    } finally {
      setBusy(false);
    }
  }

  if (wb.error && !wb.data) {
    return (
      <>
        <ErrorNote message={wb.error} />
        <Link to="/admin/workbooks" className="text-sm">
          Back to master workbooks
        </Link>
      </>
    );
  }
  if (!workbook) return <Spinner label="Loading workbook" />;

  return (
    <>
      {archivedWorkbook && (
        <p role="status" className="mb-2.5 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          This workbook is archived and read-only. Restore it to make changes.
        </p>
      )}
      <ErrorNote message={wb.error} />

      {archivedSheets.length > 0 && !archivedWorkbook && (
        <details className="mb-3 text-sm text-navy-700">
          <summary className="cursor-pointer">Archived worksheets ({archivedSheets.length})</summary>
          <ul className="mt-2 space-y-1">
            {archivedSheets.map((s) => (
              <li key={s.id} className="flex items-center gap-2">
                <span>{s.name}</span>
                <Button
                  variant="ghost"
                  disabled={busy}
                  onClick={() => void act(() => adminApi.updateSheet(s.id, { archived: false }), `Worksheet “${s.name}” restored`).then((ok) => ok && reloadEngine())}
                >
                  Restore
                </Button>
              </li>
            ))}
          </ul>
        </details>
      )}

      <div className="h-[calc(100vh-0.75rem)] min-h-[560px] overflow-hidden rounded-lg border border-navy-200 bg-white" data-testid="editor-frame">
        {docs.error && !docs.data && !released ? (
          <div className="p-4">
            <ErrorNote message={docs.error} />
          </div>
        ) : !docs.data && !released ? (
          <Spinner label="Loading worksheets" />
        ) : (
          <Suspense fallback={<Spinner label="Loading spreadsheet" />}>
            <LazySheetEngine
              key={`${id}-${reloadKey}`}
              mode="admin"
              loadLabel={[workbook.departmentName, `${workbook.categoryName} (${workbook.categoryCode})`, `${workbook.code} ${workbook.name}`].filter(Boolean).join(' · ')}
              onLoaded={(s, t) => void adminApi.recordLoad('master', id, s, t).catch(() => undefined)}
              docs={docs.data?.docs ?? []}
              later={docs.data?.later}
              order={docs.data?.order}
              api={engineApi}
              readOnly={archivedWorkbook}
              toolbarLeading={
                <PageMenu title={workbook.name} badge={<Badge tone={statusTone(workbook.status)}>{workbook.status}</Badge>}>
                  {workbook.description && <p className="text-sm text-navy-600">{workbook.description}</p>}
                  <p className="text-xs text-navy-500">
                    <span className="font-mono">{workbook.code}</span> · {workbook.categoryName} ({workbook.categoryCode}) · {workbook.currentVersion === 0 ? 'unpublished' : `v${workbook.currentVersion}`} · created {formatDate(workbook.createdAt)} · last modified {formatDate(workbook.updatedAt)}
                  </p>
                </PageMenu>
              }
              toolbarActions={
                <>
              {!archivedWorkbook && (
                <Button size="sm"
                  data-testid="publish-open"
                  onClick={() => setConfirmPublish(true)}
                  disabled={busy}
                  busy={busy && publishing}
                >
                  {busy && publishing ? 'Publishing…' : workbook.status === 'PUBLISHED' ? 'Publish changes' : 'Publish workbook'}
                </Button>
              )}
              {!archivedWorkbook && (
                <>
                  <input ref={pictureInput} type="file" accept="image/png,image/jpeg,image/webp,image/gif" className="hidden" data-testid="picture-file" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void insertPicture(f); }} />
                  <Button size="sm" variant="secondary" data-testid="insert-picture" onClick={() => pictureInput.current?.click()} disabled={busy || addingPicture} busy={addingPicture} title="Adds a picture at the selected cell. Drag it to move it, drag its corners to resize it, press Delete to remove it.">
                    {addingPicture ? 'Adding picture…' : 'Insert picture'}
                  </Button>
                </>
              )}
              <Button size="sm" data-testid="assign-open" variant="secondary" onClick={() => setAssigning(true)}>
                Assign vendors
              </Button>
              <Button size="sm" data-testid="export-open" icon={false} variant="secondary" onClick={() => setExporting(true)}>
                Download excel
              </Button>
              <>
                {!archivedWorkbook && (
                  <Button size="sm" variant="secondary" onClick={() => setEditingDetails(true)} disabled={busy}>
                    Rename / details
                  </Button>
                )}
                {archivedWorkbook ? (
                  <Button size="sm" onClick={() => void act(() => adminApi.updateWorkbook(id, { archived: false }), 'Workbook restored')} disabled={busy}>
                    Restore workbook
                  </Button>
                ) : (
                  <Button size="sm" variant="secondary" onClick={() => setConfirmArchive(true)} disabled={busy}>
                    Archive
                  </Button>
                )}
              </>
                </>
              }
              onReload={reloadEngine}
              onController={(c) => {
                controllerRef.current = c;
                if (c) {
                  setEngineReady(reloadKey);
                  docs.clear();
                }
              }}
            />
          </Suspense>
        )}
      </div>

      {assigning && <AssignVendorsDialog workbookId={id} readOnly={archivedWorkbook} onClose={() => setAssigning(false)} onAssigned={(m) => push('success', m)} />}
      {editingDetails && (
        <WorkbookForm
          initial={{ name: workbook.name, code: workbook.code, description: workbook.description ?? '', categoryId: workbook.categoryId }}
          categories={categories.data?.categories ?? []}
          submitLabel="Save details"
          onCancel={() => setEditingDetails(false)}
          onSubmit={async (v) => {
            await adminApi.updateWorkbook(id, { name: v.name, ...(v.code && v.code !== workbook.code ? { code: v.code } : {}), description: v.description, categoryId: v.categoryId });
            setEditingDetails(false);
            push('success', 'Workbook details saved');
            wb.reload();
          }}
        />
      )}
      {exporting && (
        <ExportDialog
          kind="workbook"
          title={`Export “${workbook.name}”`}
          hint="Exports the saved version of this master workbook. Save your latest changes first. Vendor answers are not included."
          onRun={(format, options) => exportMasterWorkbook(id, format, options)}
          onClose={() => setExporting(false)}
        />
      )}
      {confirmPublish && (
        <ConfirmDialog
          title={`Publish “${workbook.name}”?`}
          confirmLabel="Publish"
          busy={busy}
          onCancel={() => setConfirmPublish(false)}
          onConfirm={() => {
            setConfirmPublish(false);
            setPublishing(true);
            void act(() => adminApi.updateWorkbook(id, { publish: true }), 'Workbook published').finally(() => setPublishing(false));
          }}
        >
          Marks the current saved content as the published version (status PUBLISHED). Unsaved changes in the sheet are not included, so use Save first. You can keep editing and publish again later.
        </ConfirmDialog>
      )}
      {confirmArchive && (
        <ConfirmDialog
          title={`Archive “${workbook.name}”?`}
          confirmLabel="Archive workbook"
          danger
          busy={busy}
          onCancel={() => setConfirmArchive(false)}
          onConfirm={() => {
            setConfirmArchive(false);
            void act(() => adminApi.updateWorkbook(id, { archived: true }), 'Workbook archived. Its data is kept and it can be restored.');
          }}
        >
          The workbook becomes read-only. Nothing is deleted, and you can restore it at any time.
        </ConfirmDialog>
      )}
      <ToastRegion toasts={toasts} onDismiss={dismiss} />
    </>
  );
}
