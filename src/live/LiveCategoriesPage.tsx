import { useState, type FormEvent } from 'react';
import { Link } from '@/components/ui/AppLink';
import { Badge, statusTone } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { DataTable } from '@/components/ui/DataTable';
import { Field } from '@/components/ui/Field';
import { TrashButton } from '@/components/ui/TrashButton';
import { PageHeader } from '@/components/ui/PageHeader';
import { ExcelPasswordButton } from '@/live/ExcelPasswordControl';
import { ActivateIcon, AssignIcon, DeactivateIcon, EditIcon, IconButton, LockIcon } from '@/components/ui/IconButton';
import { adminApi } from '@/lib/admin-api';
import { errorMessage, useLoad } from '@/lib/use-load';
import { AssignVendorsDialog } from './editor/AssignVendorsDialog';
import { ConfirmDialog } from './editor/ConfirmDialog';
import { AssignmentEmails, useConnections } from './AllottedEmails';
import { PackageImportExport } from './PackageImportExport';
import { ErrorNote, FormRow } from './ui';

export function LiveCategoriesPage() {
  const { data, error, loading, reload } = useLoad(() => adminApi.listCategories(), []);
  const workbooks = useLoad(() => adminApi.listMasterWorkbooks(), []);
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [toDelete, setToDelete] = useState<{ id: string; name: string } | null>(null);
  // Vendors allotted to each master workbook (name, e-mail) with assign / freeze / remove icons.
  const [connKey, setConnKey] = useState(0);
  const connections = useConnections(connKey);
  const [assigning, setAssigning] = useState<string | null>(null);
  const [toRemove, setToRemove] = useState<{ assignmentId: string; vendor: string; workbook: string } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function vendorAction(fn: () => Promise<unknown>, done?: string) {
    setActionError(null);
    setNotice(null);
    try {
      await fn();
      setConnKey((k) => k + 1);
      if (done) setNotice(done);
    } catch (e) {
      setActionError(errorMessage(e));
    }
  }

  async function run(fn: () => Promise<unknown>) {
    setActionError(null);
    try {
      await fn();
      reload();
    } catch (e) {
      setActionError(errorMessage(e));
    }
  }

  return (
    <>
      <PageHeader
        title="Packages"
        description="Packages (PLC, CCTV, Transformers, …) that each get their own master workbook."
        actions={
          <>
            <PackageImportExport packages={data?.categories ?? []} onChanged={reload} />
            <Button onClick={() => setShowForm((v) => !v)}>{showForm ? 'Close' : 'Add package'}</Button>
          </>
        }
      />
      {showForm && (
        <CategoryForm
          submitLabel="Create package"
          initial={{ code: '', name: '', description: '' }}
          codeEditable
          onSubmit={async (v) => {
            await adminApi.createCategory({ code: v.code, name: v.name, ...(v.description ? { description: v.description } : {}) });
            setShowForm(false);
            reload();
          }}
        />
      )}
      <ErrorNote message={error ?? actionError} />
      {notice && <p role="status" data-testid="packages-notice" className="mb-2 text-sm text-emerald-700">{notice}</p>}
      <Card>
        <DataTable
          rows={data?.categories ?? []}
          rowKey={(c) => c.id}
          empty={loading ? 'Loading…' : 'No packages yet. Use “Add package” to create the first one.'}
          columns={[
            { header: 'Code', sort: (c) => c.code, cell: (c) => <span className="font-mono text-xs">{c.code}</span> },
            {
              header: 'Package', sort: (c) => c.name,
              cell: (c) =>
                editing === c.id ? (
                  <CategoryForm
                    inline
                    submitLabel="Save"
                    codeEditable
                    initial={{ code: c.code, name: c.name, description: c.description ?? '' }}
                    onCancel={() => setEditing(null)}
                    onSubmit={async (v) => {
                      await adminApi.updateCategory(c.id, { code: v.code, name: v.name, description: v.description });
                      setEditing(null);
                      reload();
                    }}
                  />
                ) : (
                  <div>
                    <p className="font-medium">{c.name}</p>
                    {c.description && <p className="text-xs text-navy-500">{c.description}</p>}
                  </div>
                ),
            },
            {
              header: 'Master workbooks', sort: (c) => c.workbookCount,
              cell: (c) => {
                const list = (workbooks.data?.workbooks ?? []).filter((w) => w.categoryId === c.id);
                return (
                  <div>
                    <span className="text-xs text-navy-500">{c.workbookCount}</span>
                    {list.length > 0 && (
                      <ul className="mt-0.5 space-y-0.5">
                        {list.map((w) => (
                          <li key={w.id}>
                            <Link to={`/admin/workbooks/${w.id}`} data-testid={`package-workbook-${w.code}`} className="text-sm">
                              {w.name}
                            </Link>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                );
              },
            },
            {
              header: 'Allotted vendors',
              sort: (c) => {
                const ids = new Set((workbooks.data?.workbooks ?? []).filter((w) => w.categoryId === c.id).map((w) => w.id));
                return [...new Set((connections?.assignments ?? []).filter((a) => a.status === 'ACTIVE' && ids.has(a.packageId)).map((a) => a.vendorName))].join(', ') || 'Not assigned';
              },
              cell: (c) => {
                const list = (workbooks.data?.workbooks ?? []).filter((w) => w.categoryId === c.id);
                if (list.length === 0) return <span className="text-xs text-navy-500">—</span>;
                return (
                  <div className="space-y-1.5">
                    {list.map((w) => {
                      const allotted = (connections?.assignments ?? []).filter((a) => a.packageId === w.id && a.status === 'ACTIVE');
                      return (
                        <div key={w.id} data-testid={`allotted-${w.code}`}>
                          <div className="flex items-center gap-1.5">
                            {list.length > 1 && <span className="min-w-0 truncate text-xs text-navy-500">{w.name}</span>}
                            <IconButton label={`Assign vendors to ${w.name}`} testId={`assign-${w.code}`} onClick={() => setAssigning(w.id)}>
                              <AssignIcon />
                            </IconButton>
                            {!connections && <span className="text-xs text-navy-500">…</span>}
                            {connections && allotted.length === 0 && <span className="text-xs text-navy-500">Not assigned</span>}
                          </div>
                          {allotted.length > 0 && (
                            <ul className="mt-1 divide-y divide-navy-200 border-t border-navy-200">
                              {allotted.map((a) => (
                                <li key={a.assignmentId} className="flex items-start gap-1.5 py-1.5">
                                  <div className="min-w-0 flex-1">
                                    <div className="flex flex-wrap items-baseline gap-x-3 text-sm">
                                      <p>
                                      <span className="font-medium">{a.vendorName}</span> <span className="font-mono text-xs text-navy-500">{a.vendorCode}</span>
                                      {a.frozen && <span className="ml-1 rounded-full bg-sky-100 px-1.5 py-0.5 text-[10px] font-medium text-sky-800">Frozen</span>}
                                      </p>
                                      <AssignmentEmails assignment={a} inline />
                                    </div>
                                  </div>
                                  {a.vendorWorkbookId && <ExcelPasswordButton vendorWorkbookId={a.vendorWorkbookId} vendorLabel={`${a.vendorName} ${a.vendorWorkbookCode ?? ''}`.trim()} has={!!a.hasExcelPassword} onChanged={() => setConnKey((k) => k + 1)} />}
                                  <IconButton
                                    label={a.frozen ? `Unfreeze ${a.vendorName}: the vendor can edit again` : `Freeze ${a.vendorName}: the vendor can see but not edit`}
                                    testId={`freeze-${a.vendorCode}`}
                                    active={!!a.frozen}
                                    onClick={() => void vendorAction(() => adminApi.setAssignmentFrozen(a.assignmentId, !a.frozen), a.frozen ? `${a.vendorName} can edit again.` : `${a.vendorName} is frozen: view only.`)}
                                  >
                                    <LockIcon closed={!!a.frozen} />
                                  </IconButton>
                                  <TrashButton tipAbove label={`Remove ${a.vendorName} from ${w.name}`} onClick={() => setToRemove({ assignmentId: a.assignmentId, vendor: a.vendorName, workbook: w.name })} />
                                </li>
                              ))}
                            </ul>
                          )}
                        </div>
                      );
                    })}
                  </div>
                );
              },
            },
            { header: 'Status', sort: (c) => c.status, cell: (c) => <Badge tone={statusTone(c.status)}>{c.status}</Badge> },
            {
              header: 'Actions', sortable: false,
              cell: (c) => (
                <div className="flex gap-1.5">
                  <IconButton label="Edit package" testId={`edit-${c.code}`} onClick={() => setEditing(editing === c.id ? null : c.id)}>
                    <EditIcon />
                  </IconButton>
                  <IconButton
                    label={c.status === 'ACTIVE' ? 'Deactivate package' : 'Activate package'}
                    testId={`toggle-${c.code}`}
                    onClick={() => void run(() => adminApi.updateCategory(c.id, { status: c.status === 'ACTIVE' ? 'ARCHIVED' : 'ACTIVE' }))}
                  >
                    {c.status === 'ACTIVE' ? <DeactivateIcon /> : <ActivateIcon />}
                  </IconButton>
                  {c.status === 'ACTIVE' && <TrashButton tipAbove label={`Delete package ${c.code}`} onClick={() => setToDelete({ id: c.id, name: c.name })} />}
                </div>
              ),
            },
          ]}
        />
      </Card>
      {assigning && (
        <AssignVendorsDialog
          workbookId={assigning}
          readOnly={false}
          onClose={() => {
            setAssigning(null);
            setConnKey((k) => k + 1);
          }}
          onAssigned={(m) => setNotice(m)}
        />
      )}
      {toRemove && (
        <ConfirmDialog
          title={`Remove ${toRemove.vendor} from “${toRemove.workbook}”?`}
          confirmLabel="Remove vendor"
          danger
          onCancel={() => setToRemove(null)}
          onConfirm={() => {
            const t = toRemove;
            setToRemove(null);
            void vendorAction(() => adminApi.revokeAssignment(t.assignmentId), `${t.vendor} was removed.`);
          }}
        >
          The vendor loses access to this workbook at once. Their workbook, what they entered and the history are kept, and you can assign the vendor again later.
        </ConfirmDialog>
      )}
      {toDelete && (
        <ConfirmDialog
          title={`Delete package “${toDelete.name}”?`}
          confirmLabel="Delete package"
          danger
          onCancel={() => setToDelete(null)}
          onConfirm={() => {
            const t = toDelete;
            setToDelete(null);
            void run(() => adminApi.updateCategory(t.id, { status: 'ARCHIVED' }));
          }}
        >
          The package is archived and can no longer receive new workbooks. Its existing workbooks and history are kept for the audit trail, and you can bring it back with Activate.
        </ConfirmDialog>
      )}
    </>
  );
}

function CategoryForm({
  initial,
  submitLabel,
  codeEditable = false,
  inline = false,
  onSubmit,
  onCancel,
}: {
  initial: { code: string; name: string; description: string };
  submitLabel: string;
  codeEditable?: boolean;
  inline?: boolean;
  onSubmit: (v: { code: string; name: string; description: string }) => Promise<void>;
  onCancel?: () => void;
}) {
  const [form, setForm] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await onSubmit(form);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }
  const body = (
    <form onSubmit={submit} className="space-y-3">
      <ErrorNote message={error} />
      <FormRow>
        {codeEditable && <Field label="Code" hint={codeEditable && initial.code ? "Changing the code also renames the vendor workbooks of this package" : "e.g. PLC, CCTV, TRANSFORMERS"} value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} required />}
        <Field label="Name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required />
        <Field label="Description" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
      </FormRow>
      <div className="flex gap-2">
        <Button type="submit" disabled={busy}>
          {busy ? 'Saving…' : submitLabel}
        </Button>
        {onCancel && (
          <Button variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
        )}
      </div>
    </form>
  );
  return inline ? body : <Card title="New package" className="mb-3"><div className="p-3">{body}</div></Card>;
}
