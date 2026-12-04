import { useRef, useState, type FormEvent } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import type { MasterSheetSummary } from '@shared/schemas/master-workbook';
import { Badge, statusTone } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Spinner } from '@/components/ui/Spinner';
import { adminApi, type WorkbookDetail } from '@/lib/admin-api';
import { errorMessage, useLoad } from '@/lib/use-load';
import { ConfirmDialog } from './editor/ConfirmDialog';
import { SheetEditor } from './editor/SheetEditor';
import { ToastRegion, useToasts } from './editor/toasts';
import { UNSAVED_MESSAGE } from './editor/use-unsaved-guard';
import { WorkbookForm } from './editor/WorkbookForm';
import { ErrorNote, formatDate } from './ui';

const tabBtn = 'inline-flex size-6 items-center justify-center rounded text-xs hover:bg-navy-200 disabled:cursor-not-allowed disabled:text-navy-300 disabled:hover:bg-transparent';

/** /admin/workbooks/:id - workbook details, worksheet tabs and the spreadsheet editor. */
export function WorkbookEditorPage() {
  const { id = '' } = useParams();
  const [search, setSearch] = useSearchParams();
  const wb = useLoad<WorkbookDetail>(() => adminApi.getWorkbook(id), [id]);
  const categories = useLoad(() => adminApi.listCategories(), []);
  const { toasts, push, dismiss } = useToasts();
  const dirtyRef = useRef(false);
  const [editingDetails, setEditingDetails] = useState(false);
  const [confirmArchive, setConfirmArchive] = useState(false);
  const [confirmSheet, setConfirmSheet] = useState<MasterSheetSummary | null>(null);
  const [newSheet, setNewSheet] = useState<string | null>(null);
  const [renameSheet, setRenameSheet] = useState<{ id: string; name: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const workbook = wb.data?.workbook;
  const sheets = wb.data?.sheets ?? [];
  const activeSheets = sheets.filter((s) => !s.archived);
  const archivedSheets = sheets.filter((s) => s.archived);
  const requested = search.get('sheet');
  const current = activeSheets.find((s) => s.id === requested) ?? activeSheets[0];
  const archivedWorkbook = workbook?.status === 'ARCHIVED';

  const leaveOk = () => !dirtyRef.current || window.confirm(UNSAVED_MESSAGE);
  const select = (sheetId: string) => {
    if (sheetId === current?.id || !leaveOk()) return;
    setSearch({ sheet: sheetId }, { replace: true });
  };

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

  async function addSheet(e: FormEvent) {
    e.preventDefault();
    const name = (newSheet ?? '').trim();
    if (!name) return push('error', 'Enter a worksheet name.');
    setBusy(true);
    try {
      const res = await adminApi.createSheet(id, name);
      setNewSheet(null);
      push('success', `Worksheet “${name}” added`);
      setSearch({ sheet: res.sheetId }, { replace: true });
      wb.reload();
    } catch (err) {
      push('error', errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function submitRename(e: FormEvent) {
    e.preventDefault();
    if (!renameSheet) return;
    const name = renameSheet.name.trim();
    if (!name) return push('error', 'Enter a worksheet name.');
    if (await act(() => adminApi.updateSheet(renameSheet.id, { name }), 'Worksheet renamed')) setRenameSheet(null);
  }

  function moveSheet(sheetId: string, delta: -1 | 1) {
    const ids = activeSheets.map((s) => s.id);
    const i = ids.indexOf(sheetId);
    const j = i + delta;
    if (i < 0 || j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j]!, ids[i]!];
    void act(() => adminApi.reorderSheets(id, ids), 'Worksheet order saved');
  }

  if (wb.error && !wb.data) {
    return (
      <>
        <ErrorNote message={wb.error} />
        <Link to="/admin/workbooks" className="text-sm underline">
          Back to master workbooks
        </Link>
      </>
    );
  }
  if (!workbook) return <Spinner label="Loading workbook" />;

  return (
    <>
      <nav aria-label="Breadcrumb" className="mb-2 text-sm text-navy-600">
        <Link to="/admin/workbooks" className="underline-offset-2 hover:underline">
          Master workbooks
        </Link>{' '}
        / <span className="text-navy-900">{workbook.name}</span>
      </nav>
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-xl font-semibold tracking-tight text-navy-900">{workbook.name}</h1>
            <Badge tone={statusTone(workbook.status)}>{workbook.status}</Badge>
          </div>
          {workbook.description && <p className="mt-1 max-w-2xl text-sm text-navy-600">{workbook.description}</p>}
          <p className="mt-1 text-xs text-navy-500">
            <span className="font-mono">{workbook.code}</span> · {workbook.categoryName} ({workbook.categoryCode}) · {workbook.currentVersion === 0 ? 'unpublished' : `v${workbook.currentVersion}`} · created{' '}
            {formatDate(workbook.createdAt)} · last modified {formatDate(workbook.updatedAt)}
          </p>
        </div>
        <div className="flex gap-2">
          {!archivedWorkbook && (
            <Button variant="secondary" onClick={() => setEditingDetails(true)} disabled={busy}>
              Rename / details
            </Button>
          )}
          {archivedWorkbook ? (
            <Button onClick={() => void act(() => adminApi.updateWorkbook(id, { archived: false }), 'Workbook restored')} disabled={busy}>
              Restore workbook
            </Button>
          ) : (
            <Button variant="secondary" onClick={() => setConfirmArchive(true)} disabled={busy}>
              Archive
            </Button>
          )}
        </div>
      </div>
      {archivedWorkbook && (
        <p role="status" className="mb-4 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          This workbook is archived and read-only. Restore it to make changes.
        </p>
      )}
      <ErrorNote message={wb.error} />

      <div role="tablist" aria-label="Worksheets" className="mb-3 flex flex-wrap items-end gap-1 border-b border-navy-200">
        {activeSheets.map((s, i) => {
          const isCurrent = s.id === current?.id;
          return (
            <div key={s.id} className={`flex items-center rounded-t-md border border-b-0 ${isCurrent ? 'border-navy-300 bg-white' : 'border-transparent bg-navy-50'}`}>
              {renameSheet?.id === s.id ? (
                <form onSubmit={submitRename} className="flex items-center gap-1 p-1">
                  <input
                    aria-label="Worksheet name"
                    autoFocus
                    value={renameSheet.name}
                    onChange={(e) => setRenameSheet({ id: s.id, name: e.target.value })}
                    onKeyDown={(e) => e.key === 'Escape' && setRenameSheet(null)}
                    maxLength={100}
                    className="h-8 w-40 rounded border border-navy-300 px-2 text-sm"
                  />
                  <Button type="submit" disabled={busy} className="h-8">
                    Save
                  </Button>
                  <Button variant="ghost" onClick={() => setRenameSheet(null)} className="h-8">
                    Cancel
                  </Button>
                </form>
              ) : (
                <>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={isCurrent}
                    onClick={() => select(s.id)}
                    className={`px-3 py-2 text-sm ${isCurrent ? 'font-semibold text-navy-900' : 'text-navy-700 hover:text-navy-900'}`}
                  >
                    {s.name}
                  </button>
                  {isCurrent && !archivedWorkbook && (
                    <span className="flex items-center pr-1">
                      <button type="button" aria-label={`Move worksheet ${s.name} left`} className={tabBtn} disabled={busy || i === 0} onClick={() => moveSheet(s.id, -1)}>
                        ◀
                      </button>
                      <button type="button" aria-label={`Move worksheet ${s.name} right`} className={tabBtn} disabled={busy || i === activeSheets.length - 1} onClick={() => moveSheet(s.id, 1)}>
                        ▶
                      </button>
                      <button type="button" aria-label={`Rename worksheet ${s.name}`} className={tabBtn} onClick={() => setRenameSheet({ id: s.id, name: s.name })}>
                        ✎
                      </button>
                      <button type="button" aria-label={`Archive worksheet ${s.name}`} className={tabBtn} onClick={() => setConfirmSheet(s)}>
                        ✕
                      </button>
                    </span>
                  )}
                </>
              )}
            </div>
          );
        })}
        {!archivedWorkbook &&
          (newSheet === null ? (
            <button type="button" onClick={() => setNewSheet('')} className="mb-1 rounded px-2 py-1 text-sm text-navy-700 hover:bg-navy-100">
              + Add worksheet
            </button>
          ) : (
            <form onSubmit={addSheet} className="mb-1 flex items-center gap-1">
              <input
                aria-label="New worksheet name"
                autoFocus
                value={newSheet}
                onChange={(e) => setNewSheet(e.target.value)}
                onKeyDown={(e) => e.key === 'Escape' && setNewSheet(null)}
                maxLength={100}
                placeholder="Worksheet name"
                className="h-8 w-44 rounded border border-navy-300 px-2 text-sm"
              />
              <Button type="submit" disabled={busy} className="h-8">
                Add
              </Button>
              <Button variant="ghost" onClick={() => setNewSheet(null)} className="h-8">
                Cancel
              </Button>
            </form>
          ))}
      </div>

      {archivedSheets.length > 0 && !archivedWorkbook && (
        <details className="mb-3 text-sm text-navy-700">
          <summary className="cursor-pointer">Archived worksheets ({archivedSheets.length})</summary>
          <ul className="mt-2 space-y-1">
            {archivedSheets.map((s) => (
              <li key={s.id} className="flex items-center gap-2">
                <span>{s.name}</span>
                <Button variant="ghost" disabled={busy} onClick={() => void act(() => adminApi.updateSheet(s.id, { archived: false }), `Worksheet “${s.name}” restored`)}>
                  Restore
                </Button>
              </li>
            ))}
          </ul>
        </details>
      )}

      {current ? (
        <SheetEditor
          key={current.id}
          sheetId={current.id}
          readOnly={archivedWorkbook}
          dirtyRef={dirtyRef}
          notify={push}
          onStructureChange={wb.reload}
        />
      ) : (
        <div className="rounded-lg border border-dashed border-navy-300 bg-white px-6 py-12 text-center">
          <p className="font-medium text-navy-900">This workbook has no active worksheets.</p>
          <p className="mt-1 text-sm text-navy-600">{archivedWorkbook ? 'Restore the workbook to add one.' : 'Add a worksheet above, or restore an archived one.'}</p>
        </div>
      )}

      {editingDetails && (
        <WorkbookForm
          initial={{ name: workbook.name, description: workbook.description ?? '', categoryId: workbook.categoryId }}
          categories={categories.data?.categories ?? []}
          submitLabel="Save details"
          onCancel={() => setEditingDetails(false)}
          onSubmit={async (v) => {
            await adminApi.updateWorkbook(id, { name: v.name, description: v.description, categoryId: v.categoryId });
            setEditingDetails(false);
            push('success', 'Workbook details saved');
            wb.reload();
          }}
        />
      )}
      {confirmArchive && (
        <ConfirmDialog
          title={`Archive “${workbook.name}”?`}
          confirmLabel="Archive workbook"
          danger
          busy={busy}
          onCancel={() => setConfirmArchive(false)}
          onConfirm={() => {
            if (!leaveOk()) return;
            setConfirmArchive(false);
            void act(() => adminApi.updateWorkbook(id, { archived: true }), 'Workbook archived. Its data is kept and it can be restored.');
          }}
        >
          The workbook becomes read-only. Nothing is deleted, and you can restore it at any time.
        </ConfirmDialog>
      )}
      {confirmSheet && (
        <ConfirmDialog
          title={`Archive worksheet “${confirmSheet.name}”?`}
          confirmLabel="Archive worksheet"
          danger
          busy={busy}
          onCancel={() => setConfirmSheet(null)}
          onConfirm={() => {
            const s = confirmSheet;
            if (!leaveOk()) return;
            setConfirmSheet(null);
            void act(() => adminApi.updateSheet(s.id, { archived: true }), `Worksheet “${s.name}” archived. Its columns, rows and data are kept.`);
          }}
        >
          The worksheet ({confirmSheet.columnCount} columns, {confirmSheet.rowCount} rows) is hidden. All its structure and data are kept, and it can be restored from “Archived worksheets”.
        </ConfirmDialog>
      )}
      <ToastRegion toasts={toasts} onDismiss={dismiss} />
    </>
  );
}
