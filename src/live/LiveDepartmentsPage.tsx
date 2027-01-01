import { blurSave } from '@/lib/blur-save';
import { useCallback, useState, type FormEvent } from 'react';
import type { DepartmentAdminRow, DepartmentRow } from '@shared/schemas/department';
import { Badge, statusTone } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { DataTable } from '@/components/ui/DataTable';
import { Field } from '@/components/ui/Field';
import { PageHeader } from '@/components/ui/PageHeader';
import { adminApi } from '@/lib/admin-api';
import { useFlowView } from './use-flow-view';
import { statusFlowTone, type FlowTone } from '@/components/ui/flow-tones';
import type { FlowLayout, FlowNode } from '@/components/ui/FlowTable';
import { useDepartment } from '@/live/department';
import { Link } from '@/components/ui/AppLink';
import { useSearchParams } from 'react-router-dom';
import { ArchiveIcon, CheckIcon, IconButton, OpenIcon, RestoreIcon, TrashIcon, UsersIcon } from '@/components/ui/IconButton';
import { errorMessage, useLoad } from '@/lib/use-load';
import { NO_DEPARTMENT_CODE } from '@shared/schemas/department-delete';
import { DeleteDepartmentDialog, NoDepartmentCard } from './DepartmentDelete';
import { ErrorNote, TemporaryPasswordNotice, formatDate } from './ui';

/** Department -> its counts (each opens the list) -> status and actions. */
const DEPT_FLOW: FlowLayout<DepartmentRow> = {
  cols: [
    { heads: ['Code', 'Department'], w: 20 },
    { heads: ['Vendors'], w: 15 },
    { heads: ['Packages'], w: 15 },
    { heads: ['Workbooks'], w: 15 },
    { heads: ['Admins'], w: 15 },
    { heads: ['Status', 'Actions'], w: 18 },
  ],
  node: (d, cell) => {
    const count = (head: string, n: number, one: string, tone: FlowTone, next?: FlowNode[]): FlowNode => ({
      tone: n ? tone : 'grey', none: !n, next,
      body: <><p className="flow-title">{cell(head)} {n === 1 ? one : `${one}s`}</p><p>open the list</p></>,
    });
    return {
      tone: 'lav', body: <><div className="flow-title">{cell('Department')}</div>{cell('Code')}</>,
      next: [count('Vendors', d.vendorCount, 'vendor', 'blue', [count('Packages', d.categoryCount, 'package', 'amber', [count('Workbooks', d.workbookCount, 'workbook', 'green', [count('Admins', d.adminCount, 'admin', 'mint', [
        { tone: statusFlowTone(d.status), body: <div className="space-y-1">{cell('Status')}{cell('Actions')}</div> },
      ])])])])],
    };
  },
};
const ADMINS_FLOW: FlowLayout<DepartmentAdminRow> = {
  cols: [{ heads: ['Name'], w: 30 }, { heads: ['Last sign-in'], w: 24 }, { heads: ['Status'], w: 16 }, { heads: ['Actions'], w: 26 }],
  node: (a, cell) => ({
    tone: 'mint', body: cell('Name'),
    next: [{ tone: a.lastLoginAt ? 'sky' : 'grey', none: !a.lastLoginAt, body: cell('Last sign-in'), next: [{ tone: a.isActive ? 'green' : 'grey', body: cell('Status'), next: [{ tone: 'lav', body: cell('Actions') }] }] }],
  }),
};

interface Secret {
  email: string;
  password: string;
}

/** Super admin: all departments (add, rename, archive) and their administrators. Department administrator: the administrators of their own department. */
export function LiveDepartmentsPage() {
  const dept = useDepartment();
  const view = useFlowView('departments');
  const [adding, setAdding] = useState(false);
  // "?admins=1" (the Admins number on the department list) opens the administrators of the department the tab shows.
  const [params] = useSearchParams();
  const [managing, setManaging] = useState<string | null>(() => (params.get('admins') ? (dept.current?.id ?? null) : null));
  const [error, setError] = useState<string | null>(null);
  const [secret, setSecret] = useState<Secret | null>(null);
  const [deleting, setDeleting] = useState<DepartmentRow | null>(null);
  const closeDelete = useCallback(() => setDeleting(null), []);
  const hasOrphans = dept.departments.some((d) => d.code === NO_DEPARTMENT_CODE);
  const target = dept.isSuper ? managing : (dept.current?.id ?? null);

  async function run(fn: () => Promise<unknown>) {
    setError(null);
    try {
      await fn();
      await dept.reload();
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  return (
    <>
      <PageHeader
        title={dept.isSuper ? 'Departments' : 'Administrators'}
        description={
          dept.isSuper
            ? 'Each department has its own vendors, packages, workbooks and administrators. You can see and manage all of them; use the Department box in the menu to switch.'
            : `Administrators of the ${dept.current?.name ?? ''} department. They can do everything in this department and nothing in others.`
        }
        actions={<>{dept.isSuper && <Button onClick={() => setAdding((v) => !v)}>{adding ? 'Close' : 'Add department'}</Button>}{view.toggle}</>}
      />
      <ErrorNote message={error} />
      {secret && <TemporaryPasswordNotice email={secret.email} password={secret.password} onDismiss={() => setSecret(null)} />}
      {dept.isSuper && adding && (
        <NewDepartmentForm
          onCancel={() => setAdding(false)}
          onCreated={async (s) => {
            setAdding(false);
            if (s) setSecret(s);
            await dept.reload();
          }}
        />
      )}
      {deleting && <DeleteDepartmentDialog d={deleting} onClose={closeDelete} onDone={dept.reload} />}
      {dept.isSuper && hasOrphans && <NoDepartmentCard departments={dept.departments.filter((d) => d.status === 'ACTIVE' && d.code !== NO_DEPARTMENT_CODE)} onMoved={dept.reload} />}
      {dept.isSuper && (
        <Card>
          <DataTable
            flow={view.flow ? DEPT_FLOW : null}
            rows={dept.departments}
            rowKey={(d) => d.id}
            empty="No departments yet."
            columns={[
              { header: 'Code', sort: (d) => d.code, cell: (d) => <span className="font-mono text-xs">{d.code}</span> },
              { header: 'Department', sort: (d) => d.name, cell: (d) => d.code === NO_DEPARTMENT_CODE ? <span className="font-medium">{d.name}</span> : <RenameCell d={d} onSave={(name) => run(() => adminApi.updateDepartment(d.id, { name }))} /> },
              { header: 'Vendors', sort: (d) => d.vendorCount, cell: (d) => <Link to={`/admin/vendors?dept=${d.id}`} data-testid={`count-vendors-${d.code}`} title={`Show the vendors of ${d.name}`}>{d.vendorCount}</Link> },
              { header: 'Packages', sort: (d) => d.categoryCount, cell: (d) => <Link to={`/admin/categories?dept=${d.id}`} data-testid={`count-packages-${d.code}`} title={`Show the packages of ${d.name}`}>{d.categoryCount}</Link> },
              { header: 'Workbooks', sort: (d) => d.workbookCount, cell: (d) => <Link to={`/admin/workbooks?dept=${d.id}`} data-testid={`count-workbooks-${d.code}`} title={`Show the master workbooks of ${d.name}`}>{d.workbookCount}</Link> },
              { header: 'Admins', sort: (d) => d.adminCount, cell: (d) => <Link to={`/admin/departments?dept=${d.id}&admins=1`} data-testid={`count-admins-${d.code}`} title={`Show the administrators of ${d.name}`}>{d.adminCount}</Link> },
              { header: 'Status', sort: (d) => d.status, cell: (d) => <Badge tone={statusTone(d.status)}>{d.status}</Badge> },
              {
                header: 'Actions', sortable: false,
                cell: (d) => (
                  <div className="flex flex-wrap gap-1.5">
                    {d.status === 'ACTIVE' && (
                      <IconButton label={dept.current?.id === d.id ? 'Current department' : `Open ${d.name}`} testId={`open-${d.code}`} onClick={() => dept.select(d.id)} disabled={dept.current?.id === d.id}>
                        {dept.current?.id === d.id ? <CheckIcon /> : <OpenIcon />}
                      </IconButton>
                    )}
                    {d.code !== NO_DEPARTMENT_CODE && <>
                    <IconButton label="Administrators" testId={`admins-${d.code}`} onClick={() => setManaging(managing === d.id ? null : d.id)}>
                      <UsersIcon />
                    </IconButton>
                    <IconButton
                      label={d.status === 'ACTIVE' ? 'Archive department' : 'Restore department'}
                      testId={`archive-${d.code}`}
                      onClick={() => {
                        if (d.status === 'ACTIVE' && !window.confirm(`Archive department ${d.name}? Its administrators can no longer sign in. Nothing is deleted and you can restore it.`)) return;
                        void run(() => adminApi.updateDepartment(d.id, { status: d.status === 'ACTIVE' ? 'ARCHIVED' : 'ACTIVE' }));
                      }}
                    >
                      {d.status === 'ACTIVE' ? <ArchiveIcon /> : <RestoreIcon />}
                    </IconButton>
                    <IconButton label="Delete department" testId={`delete-${d.code}`} onClick={() => setDeleting(d)}>
                      <TrashIcon />
                    </IconButton>
                    </>}
                  </div>
                ),
              },
            ]}
          />
        </Card>
      )}
      {target && <AdminsCard key={target} flow={view.flow} departmentId={target} name={dept.departments.find((d) => d.id === target)?.name ?? ''} onSecret={setSecret} onError={setError} />}
    </>
  );
}

function RenameCell({ d, onSave }: { d: DepartmentRow; onSave: (name: string) => Promise<void> }) {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(d.name);
  if (!editing) {
    return (
      <button type="button" className="text-left font-medium hover:underline" title="Click to rename" onClick={() => setEditing(true)}>
        {d.name}
      </button>
    );
  }
  return (
    <form
      className="flex items-center gap-1.5"
      onBlur={(e) => blurSave(e, { dirty: name.trim() !== d.name, wholeForm: true })}
      onSubmit={(e) => {
        e.preventDefault();
        void onSave(name.trim()).then(() => setEditing(false));
      }}
    >
      <input className="h-8 rounded-md border border-navy-200 px-2 text-sm" value={name} onChange={(e) => setName(e.target.value)} minLength={2} required autoFocus />
      <Button type="submit" size="sm">Save</Button>
      <Button type="button" variant="ghost" size="sm" onClick={() => setEditing(false)}>Cancel</Button>
    </form>
  );
}

function NewDepartmentForm({ onCreated, onCancel }: { onCreated: (secret: Secret | null) => Promise<void>; onCancel: () => void }) {
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [adminName, setAdminName] = useState('');
  const [adminEmail, setAdminEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await adminApi.createDepartment({
        code,
        name,
        ...(adminEmail.trim() ? { admin: { email: adminEmail.trim(), displayName: adminName.trim() || adminEmail.trim() } } : {}),
      });
      await onCreated(res.admin ? { email: res.admin.user.email, password: res.admin.temporaryPassword } : null);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Card className="mb-3">
      <form onSubmit={(e) => void submit(e)} className="space-y-3 p-4" data-testid="new-department">
        <h2 className="text-sm font-semibold text-navy-900">New department</h2>
        <ErrorNote message={error} />
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Code" value={code} onChange={(e) => setCode(e.target.value)} placeholder="e.g. STORES" hint="2-32 letters, digits or underscore" required />
          <Field label="Name" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Stores" required />
        </div>
        <p className="text-xs text-navy-500">Optional: give the department its own administrator now (a temporary password is shown once).</p>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Administrator name" value={adminName} onChange={(e) => setAdminName(e.target.value)} />
          <Field label="Administrator e-mail" type="email" value={adminEmail} onChange={(e) => setAdminEmail(e.target.value)} />
        </div>
        <div className="flex gap-2">
          <Button type="submit" disabled={busy}>{busy ? 'Creating…' : 'Create department'}</Button>
          <Button type="button" variant="ghost" onClick={onCancel}>Cancel</Button>
        </div>
      </form>
    </Card>
  );
}

function AdminsCard({ departmentId, name, flow, onSecret, onError }: { flow: boolean; departmentId: string; name: string; onSecret: (s: Secret) => void; onError: (m: string | null) => void }) {
  const { data, loading, reload } = useLoad(() => adminApi.listDepartmentAdmins(departmentId), [departmentId]);
  const [adding, setAdding] = useState(false);
  const [email, setEmail] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [editing, setEditing] = useState<string | null>(null);

  async function run(fn: () => Promise<void>) {
    onError(null);
    try {
      await fn();
      reload();
    } catch (e) {
      onError(errorMessage(e));
    }
  }

  return (
    <Card className="mt-4">
      <div className="flex items-center justify-between border-b border-navy-100 px-4 py-3">
        <h2 className="text-sm font-semibold text-navy-900" data-testid="admins-title">Administrators{name ? ` of ${name}` : ''}</h2>
        <Button variant="secondary" onClick={() => setAdding((v) => !v)}>{adding ? 'Close' : 'Add administrator'}</Button>
      </div>
      {adding && (
        <form
          className="grid gap-3 border-b border-navy-100 p-4 sm:grid-cols-3"
          data-testid="new-admin"
          onSubmit={(e) => {
            e.preventDefault();
            void run(async () => {
              const r = await adminApi.createDepartmentAdmin(departmentId, { email: email.trim(), displayName: displayName.trim() });
              onSecret({ email: r.user.email, password: r.temporaryPassword });
              setEmail('');
              setDisplayName('');
              setAdding(false);
            });
          }}
        >
          <Field label="Name" value={displayName} onChange={(e) => setDisplayName(e.target.value)} required minLength={2} />
          <Field label="E-mail" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
          <div className="flex items-end"><Button type="submit">Create administrator</Button></div>
        </form>
      )}
      <DataTable
        flow={flow ? ADMINS_FLOW : null}
        rows={data?.admins ?? []}
        rowKey={(a) => a.id}
        empty={loading ? 'Loading…' : 'No administrators yet. Use “Add administrator”.'}
        columns={[
          {
            header: 'Name',
            sort: (a: DepartmentAdminRow) => a.displayName,
            cell: (a: DepartmentAdminRow) =>
              editing === a.id ? (
                <EditAdmin a={a} onCancel={() => setEditing(null)} onSave={(v) => run(async () => { await adminApi.updateDepartmentAdmin(a.id, v); setEditing(null); })} />
              ) : (
                <div>
                  <p className="font-medium">{a.displayName}</p>
                  <p className="text-xs text-navy-500">{a.email}</p>
                </div>
              ),
          },
          { header: 'Last sign-in', sort: (a) => a.lastLoginAt, cell: (a) => (a.lastLoginAt ? formatDate(a.lastLoginAt) : a.mustChangePassword ? 'Not yet (temporary password)' : '—') },
          { header: 'Status', sort: (a) => (a.isActive ? 'Active' : 'Inactive'), cell: (a) => <Badge tone={a.isActive ? 'success' : 'neutral'}>{a.isActive ? 'Active' : 'Inactive'}</Badge> },
          {
            header: 'Actions', sortable: false,
            cell: (a) => (
              <div className="flex flex-wrap gap-1.5">
                <Button variant="secondary" onClick={() => setEditing(editing === a.id ? null : a.id)}>Edit</Button>
                <Button
                  variant="secondary"
                  onClick={() => {
                    if (!window.confirm(`Issue a new temporary password for ${a.email}? They are signed out and must choose a new password.`)) return;
                    void run(async () => {
                      const r = await adminApi.resetDepartmentAdminPassword(a.id);
                      onSecret({ email: r.user.email, password: r.temporaryPassword });
                    });
                  }}
                >
                  Reset password
                </Button>
                <Button variant="secondary" onClick={() => void run(async () => { await adminApi.updateDepartmentAdmin(a.id, { isActive: !a.isActive }); })}>
                  {a.isActive ? 'Deactivate' : 'Activate'}
                </Button>
              </div>
            ),
          },
        ]}
      />
    </Card>
  );
}

function EditAdmin({ a, onSave, onCancel }: { a: DepartmentAdminRow; onSave: (v: { displayName: string; email: string }) => Promise<void>; onCancel: () => void }) {
  const [displayName, setDisplayName] = useState(a.displayName);
  const [email, setEmail] = useState(a.email);
  return (
    <form className="flex flex-wrap items-center gap-1.5" onBlur={(e) => blurSave(e, { dirty: displayName.trim() !== a.displayName || email.trim() !== a.email, wholeForm: true })} onSubmit={(e) => { e.preventDefault(); void onSave({ displayName: displayName.trim(), email: email.trim() }); }}>
      <input className="h-8 rounded-md border border-navy-200 px-2 text-sm" value={displayName} onChange={(e) => setDisplayName(e.target.value)} required minLength={2} />
      <input className="h-8 rounded-md border border-navy-200 px-2 text-sm" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
      <Button type="submit" size="sm">Save</Button>
      <Button type="button" variant="ghost" size="sm" onClick={onCancel}>Cancel</Button>
    </form>
  );
}
