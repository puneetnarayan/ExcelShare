import { useState, type FormEvent } from 'react';
import { Link } from '@/components/ui/AppLink';
import { Badge, statusTone } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { DataTable } from '@/components/ui/DataTable';
import { Field } from '@/components/ui/Field';
import { TrashButton } from '@/components/ui/TrashButton';
import { PageHeader } from '@/components/ui/PageHeader';
import { adminApi } from '@/lib/admin-api';
import { errorMessage, useLoad } from '@/lib/use-load';
import { ConfirmDialog } from './editor/ConfirmDialog';
import { PackageImportExport } from './PackageImportExport';
import { ErrorNote, FormRow } from './ui';

export function LiveCategoriesPage() {
  const { data, error, loading, reload } = useLoad(() => adminApi.listCategories(), []);
  const workbooks = useLoad(() => adminApi.listMasterWorkbooks(), []);
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [toDelete, setToDelete] = useState<{ id: string; name: string } | null>(null);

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
            { header: 'Status', sort: (c) => c.status, cell: (c) => <Badge tone={statusTone(c.status)}>{c.status}</Badge> },
            {
              header: 'Actions', sortable: false,
              cell: (c) => (
                <div className="flex gap-1.5">
                  <Button variant="secondary" onClick={() => setEditing(editing === c.id ? null : c.id)}>
                    Edit
                  </Button>
                  <Button
                    variant="secondary"
                    onClick={() => void run(() => adminApi.updateCategory(c.id, { status: c.status === 'ACTIVE' ? 'ARCHIVED' : 'ACTIVE' }))}
                  >
                    {c.status === 'ACTIVE' ? 'Deactivate' : 'Activate'}
                  </Button>
                  {c.status === 'ACTIVE' && <TrashButton label={`Delete package ${c.code}`} onClick={() => setToDelete({ id: c.id, name: c.name })} />}
                </div>
              ),
            },
          ]}
        />
      </Card>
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
