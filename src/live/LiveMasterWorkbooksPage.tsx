import { useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Link } from '@/components/ui/AppLink';
import { Badge, statusTone } from '@/components/ui/Badge';
import { TrashButton } from '@/components/ui/TrashButton';
import { AssignIcon, IconButton, OpenIcon, PublishIcon, RestoreIcon, UnpublishIcon } from '@/components/ui/IconButton';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { DataTable } from '@/components/ui/DataTable';
import { PageHeader } from '@/components/ui/PageHeader';
import { useFlowView } from './use-flow-view';
import { statusFlowTone } from '@/components/ui/flow-tones';
import type { FlowLayout } from '@/components/ui/FlowTable';
import { adminApi } from '@/lib/admin-api';
import { errorMessage, useLoad } from '@/lib/use-load';
import { ConfirmDialog } from './editor/ConfirmDialog';
import { PackageEmails, packageEmailText, useConnections } from './AllottedEmails';
import { ToastRegion, useToasts } from './editor/toasts';
import { ImportDialog } from './editor/ImportDialog';
import { AssignVendorsDialog } from './editor/AssignVendorsDialog';
import { WorkbookForm } from './editor/WorkbookForm';
import { ErrorNote, SelectField, formatDate } from './ui';
import { Field } from '@/components/ui/Field';
import type { AdminMasterWorkbook } from '@shared/schemas/admin';

/** Package -> workbook -> who has it -> dates -> status and actions. */
const WORKBOOK_FLOW: FlowLayout<AdminMasterWorkbook> = {
  cols: [
    { heads: ['Package'], w: 17 },
    { heads: ['Workbook', 'Sheets', 'Version'], w: 24 },
    { heads: ['Allotted e-mails'], w: 22 },
    { heads: ['Created'], w: 12 },
    { heads: ['Last modified'], w: 12 },
    { heads: ['Status', 'Actions'], w: 16 },
  ],
  node: (w, cell) => ({
    tone: 'lav', body: <p className="flow-title">{cell('Package')}</p>,
    next: [{
      tone: 'green', body: <><div className="font-semibold">{cell('Workbook')}</div><p>{cell('Sheets')} {w.sheetCount === 1 ? 'sheet' : 'sheets'} · {cell('Version')}</p></>,
      next: [{
        tone: 'sky', body: cell('Allotted e-mails'),
        next: [{
          tone: 'amber', body: <><p className="flow-title">Created</p>{cell('Created')}</>,
          next: [{
            tone: 'peach', body: <><p className="flow-title">Last modified</p>{cell('Last modified')}</>,
            next: [{ tone: statusFlowTone(w.status), body: <div className="space-y-1">{cell('Status')}{cell('Actions')}</div> }],
          }],
        }],
      }],
    }],
  }),
};

/** Master workbook list: search, filter, create, open, archive and restore. */
export function LiveMasterWorkbooksPage() {
  const navigate = useNavigate();
  const view = useFlowView('workbooks');
  const [qInput, setQInput] = useState('');
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [connKey, setConnKey] = useState(0);
  const [editing, setEditing] = useState<AdminMasterWorkbook | null>(null);
  const [renaming, setRenaming] = useState<AdminMasterWorkbook | null>(null);
  const connections = useConnections(connKey);
  const [creating, setCreating] = useState(false);
  const [importing, setImporting] = useState(false);
  const [toArchive, setToArchive] = useState<AdminMasterWorkbook | null>(null);
  const [busy, setBusy] = useState(false);
  const [working, setWorking] = useState<string | null>(null);
  const { toasts, push, dismiss } = useToasts();

  const categories = useLoad(() => adminApi.listCategories(), []);
  const { data, error, loading, reload } = useLoad(() => adminApi.listMasterWorkbooks({ q, status, categoryId }), [q, status, categoryId]);
  const filtered = q !== '' || status !== '' || categoryId !== '';

  // The list follows what is typed (shortly after the last key): no Search button.
  const typing = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  function typed(text: string) {
    setQInput(text);
    clearTimeout(typing.current);
    typing.current = setTimeout(() => setQ(text.trim()), 250);
  }

  async function setPublished(w: AdminMasterWorkbook, publish: boolean) {
    setBusy(true);
    setWorking(w.id);
    try {
      await adminApi.updateWorkbook(w.id, { publish });
      push('success', publish ? `“${w.name}” published.` : `“${w.name}” unpublished. Its data is kept; publish it again at any time.`);
      reload();
    } catch (e) {
      push('error', errorMessage(e));
    } finally {
      setBusy(false);
      setWorking(null);
    }
  }

  async function setArchived(w: AdminMasterWorkbook, archived: boolean) {
    setBusy(true);
    try {
      await adminApi.updateWorkbook(w.id, { archived });
      push('success', archived ? `“${w.name}” archived. Its data is kept and it can be restored.` : `“${w.name}” restored.`);
      setToArchive(null);
      reload();
    } catch (e) {
      push('error', errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageHeader
        title="Master workbooks"
        description="Master workbooks are the Excel-style templates that vendor workbooks will be created from."
        actions={
          <div className="flex items-center gap-2">
            <Button variant="secondary" onClick={() => setImporting(true)}>
              Upload .xlsx
            </Button>
            <Button onClick={() => setCreating(true)}>New workbook</Button>
            {view.toggle}
          </div>
        }
      />
      <form onSubmit={(e) => { e.preventDefault(); clearTimeout(typing.current); setQ(qInput.trim()); }} className="mb-2.5 grid gap-3 sm:grid-cols-[1fr_auto_auto] sm:items-end" role="search">
        <Field label="Search" value={qInput} onChange={(e) => typed(e.target.value)} placeholder="Name, code or description" />
        <SelectField label="Category" value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
          <option value="">All packages</option>
          {(categories.data?.categories ?? []).map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </SelectField>
        <SelectField label="Status" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">Not archived</option>
          <option value="DRAFT">Draft</option>
          <option value="PUBLISHED">Published</option>
          <option value="ARCHIVED">Archived</option>
          <option value="ALL">All</option>
        </SelectField>
      </form>
      <ErrorNote message={error ?? categories.error} />
      <Card>
        <DataTable
          flow={view.flow ? WORKBOOK_FLOW : null}
          rows={data?.workbooks ?? []}
          rowKey={(w) => w.id}
          empty={
            loading
              ? 'Loading…'
              : filtered
                ? 'No workbooks match these filters.'
                : 'No master workbooks yet. Click “New workbook” to create the first one.'
          }
          columns={[
            {
              header: 'Workbook', sort: (w) => w.name,
              cell: (w) => (
                <div>
                  <div className="flex items-center gap-1.5">
                    <Link to={`/admin/workbooks/${w.id}`}>{w.name}</Link>
                    {w.status !== 'ARCHIVED' && (
                      <button
                        type="button"
                        title="Rename this workbook"
                        aria-label={`Rename workbook ${w.code}`}
                        data-testid={`rename-${w.code}`}
                        onClick={() => setRenaming(w)}
                        className="rounded p-0.5 text-navy-500 hover:bg-orange-100 hover:text-navy-900"
                      >
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                          <path d="M12 20h9M16.5 3.5a2.1 2.1 0 013 3L7 19l-4 1 1-4z" />
                        </svg>
                      </button>
                    )}
                  </div>
                  <p className="font-mono text-xs text-navy-500">{w.code}</p>
                  {w.description && <p className="max-w-md truncate text-xs text-navy-500">{w.description}</p>}
                </div>
              ),
            },
            { header: 'Package', cell: (w) => `${w.categoryName} (${w.categoryCode})` },
            { header: 'Allotted e-mails', sort: (w) => packageEmailText(connections, w.id), cell: (w) => <PackageEmails report={connections} packageId={w.id} /> },
            { header: 'Sheets', cell: (w) => w.sheetCount },
            { header: 'Version', sort: (w) => w.currentVersion, cell: (w) => (w.currentVersion === 0 ? 'unpublished' : `v${w.currentVersion}`) },
            { header: 'Status', sort: (w) => w.status, cell: (w) => <Badge tone={statusTone(w.status)}>{w.status}</Badge> },
            { header: 'Created', sort: (w) => w.createdAt, cell: (w) => <span className="text-xs text-navy-600">{formatDate(w.createdAt)}</span> },
            { header: 'Last modified', sort: (w) => w.updatedAt, cell: (w) => <span className="text-xs text-navy-600">{formatDate(w.updatedAt)}</span> },
            {
              header: 'Actions',
              cell: (w) => (
                <div className="flex flex-wrap gap-1">
                  <Link to={`/admin/workbooks/${w.id}`} data-plain>
                    <IconButton label={w.status === 'ARCHIVED' ? `View ${w.name}` : `Open ${w.name}`} onClick={() => undefined}>
                      <OpenIcon />
                    </IconButton>
                  </Link>
                  {w.status !== 'ARCHIVED' && (
                    <IconButton label="Edit who can open this workbook: add or remove e-mails" testId={`edit-access-${w.code}`} onClick={() => setEditing(w)}>
                      <AssignIcon />
                    </IconButton>
                  )}
                  {w.status !== 'ARCHIVED' && (
                    <IconButton
                      label={working === w.id ? (w.status === 'PUBLISHED' ? 'Unpublishing…' : 'Publishing…') : w.status === 'PUBLISHED' ? 'Unpublish: take this workbook back to draft' : 'Publish the current saved content'}
                      testId={`publish-${w.code}`}
                      disabled={busy}
                      onClick={() => void setPublished(w, w.status !== 'PUBLISHED')}
                    >
                      {w.status === 'PUBLISHED' ? <UnpublishIcon /> : <PublishIcon />}
                    </IconButton>
                  )}
                  {w.status === 'ARCHIVED' ? (
                    <IconButton label="Restore workbook" onClick={() => void setArchived(w, false)}>
                      <RestoreIcon />
                    </IconButton>
                  ) : (
                    <TrashButton tipAbove label={`Delete workbook ${w.code}`} onClick={() => setToArchive(w)} />
                  )}
                </div>
              ),
            },
          ]}
        />
      </Card>

      {creating && (
        <WorkbookForm
          initial={{ name: '', description: '', categoryId: categoryId }}
          categories={categories.data?.categories ?? []}
          submitLabel="Create workbook"
          onCancel={() => setCreating(false)}
          onSubmit={async (v) => {
            const res = await adminApi.createWorkbook({ name: v.name, categoryId: v.categoryId, ...(v.description ? { description: v.description } : {}) });
            navigate(`/admin/workbooks/${res.workbook.id}`);
          }}
        />
      )}
      {importing && (
        <ImportDialog
          categories={categories.data?.categories ?? []}
          defaultCategoryId={categoryId}
          onCancel={() => setImporting(false)}
          onDone={(id) => navigate(`/admin/workbooks/${id}`)}
        />
      )}
      {renaming && (
        <WorkbookForm
          initial={{ name: renaming.name, code: renaming.code, description: renaming.description ?? '', categoryId: renaming.categoryId }}
          categories={categories.data?.categories ?? []}
          submitLabel="Rename workbook"
          onCancel={() => setRenaming(null)}
          onSubmit={async (v) => {
            await adminApi.updateWorkbook(renaming.id, { name: v.name, ...(v.code && v.code !== renaming.code ? { code: v.code } : {}), description: v.description });
            push('success', `Renamed to “${v.name}”. It now shows this name everywhere, including vendor pages and e-mails sent from now on.`);
            setRenaming(null);
            reload();
            setConnKey((k) => k + 1);
          }}
        />
      )}
      {editing && (
        <AssignVendorsDialog
          workbookId={editing.id}
          readOnly={false}
          onClose={() => {
            setEditing(null);
            setConnKey((k) => k + 1);
          }}
          onAssigned={(m) => push('success', m)}
        />
      )}
      {toArchive && (
        <ConfirmDialog
          title={`Delete “${toArchive.name}”?`}
          confirmLabel="Delete workbook"
          danger
          busy={busy}
          onCancel={() => setToArchive(null)}
          onConfirm={() => void setArchived(toArchive, true)}
        >
          The workbook becomes read-only and disappears from the default list. Nothing is deleted: all sheets, columns, rows and history are kept, and you can restore it
          at any time.
        </ConfirmDialog>
      )}
      <ToastRegion toasts={toasts} onDismiss={dismiss} />
    </>
  );
}
