import { useState, type FormEvent } from 'react';
import { Badge, statusTone } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { DataTable } from '@/components/ui/DataTable';
import { Field } from '@/components/ui/Field';
import { PageHeader } from '@/components/ui/PageHeader';
import { adminApi } from '@/lib/admin-api';
import { errorMessage, useLoad } from '@/lib/use-load';
import { ErrorNote, FormRow } from './ui';

export function LiveCategoriesPage() {
  const { data, error, loading, reload } = useLoad(() => adminApi.listCategories(), []);
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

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
        title="Procurement categories"
        description="Categories (PLC, CCTV, Transformers, …) that each get their own master workbook."
        actions={<Button onClick={() => setShowForm((v) => !v)}>{showForm ? 'Close' : 'Add category'}</Button>}
      />
      {showForm && (
        <CategoryForm
          submitLabel="Create category"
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
          empty={loading ? 'Loading…' : 'No categories yet. Use “Add category” to create the first one.'}
          columns={[
            { header: 'Code', cell: (c) => <span className="font-mono text-xs">{c.code}</span> },
            {
              header: 'Category',
              cell: (c) =>
                editing === c.id ? (
                  <CategoryForm
                    inline
                    submitLabel="Save"
                    initial={{ code: c.code, name: c.name, description: c.description ?? '' }}
                    onCancel={() => setEditing(null)}
                    onSubmit={async (v) => {
                      await adminApi.updateCategory(c.id, { name: v.name, description: v.description });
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
            { header: 'Master workbooks', cell: (c) => c.workbookCount },
            { header: 'Status', cell: (c) => <Badge tone={statusTone(c.status)}>{c.status}</Badge> },
            {
              header: 'Actions',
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
                </div>
              ),
            },
          ]}
        />
      </Card>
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
        {codeEditable && <Field label="Code" hint="e.g. PLC, CCTV, TRANSFORMERS" value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} required />}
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
  return inline ? body : <Card title="New category" className="mb-6"><div className="p-5">{body}</div></Card>;
}
