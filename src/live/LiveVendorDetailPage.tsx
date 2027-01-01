import { IconButton, ActivateIcon, DeactivateIcon, EditIcon, KeyIcon, OpenIcon } from '@/components/ui/IconButton';
import { useState, type FormEvent } from 'react';
import { useTabName } from '@/lib/tab-identity';
import { useParams } from 'react-router-dom';
import { Link } from '@/components/ui/AppLink';
import type { AdminUser } from '@shared/schemas/admin';
import { Badge, statusTone } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { DataTable } from '@/components/ui/DataTable';
import { Field } from '@/components/ui/Field';
import { TrashButton } from '@/components/ui/TrashButton';
import { PageHeader } from '@/components/ui/PageHeader';
import { Spinner } from '@/components/ui/Spinner';
import { adminApi } from '@/lib/admin-api';
import { errorMessage, useLoad } from '@/lib/use-load';
import { ConfirmDialog } from './editor/ConfirmDialog';
import { ReviewActions } from './editor/ReviewActions';
import { AssignmentEmails, assignmentEmailText, useConnections } from './AllottedEmails';
import { ErrorNote, FormRow, SelectField, TemporaryPasswordNotice, formatDate } from './ui';

const ROLE_LABEL = { VENDOR_ADMIN: 'Vendor administrator', VENDOR_MEMBER: 'Vendor member', ADMIN: 'Administrator' } as const;

export function LiveVendorDetailPage() {
  const { id = '' } = useParams();
  const { data, error, loading, reload } = useLoad(() => adminApi.getVendor(id), [id]);
  const connections = useConnections();
  useTabName(data?.vendor.name);
  const [actionError, setActionError] = useState<string | null>(null);
  const [secret, setSecret] = useState<{ email: string; password: string } | null>(null);
  const [showUserForm, setShowUserForm] = useState(false);
  const [editing, setEditing] = useState<{ id: string; displayName: string; email: string; role: 'VENDOR_ADMIN' | 'VENDOR_MEMBER' } | null>(null);
  const [deleting, setDeleting] = useState<'vendor' | { id: string; name: string } | null>(null);

  async function run(fn: () => Promise<void>) {
    setActionError(null);
    try {
      await fn();
      reload();
    } catch (e) {
      setActionError(errorMessage(e));
    }
  }

  if (loading && !data) return <Spinner label="Loading vendor" />;
  if (error || !data) {
    return (
      <>
        <ErrorNote message={error ?? 'Vendor not found'} />
        <Link to="/admin/vendors" className="text-sm">
          Back to vendors
        </Link>
      </>
    );
  }
  const { vendor, users, workbooks } = data;

  const userActions = (u: AdminUser) => (
    <div className="flex flex-wrap items-center gap-1.5">
      <IconButton label={u.isActive ? 'Deactivate user' : 'Activate user'} onClick={() => void run(async () => void (await adminApi.updateUser(u.id, { isActive: !u.isActive })))}>
        {u.isActive ? <DeactivateIcon /> : <ActivateIcon />}
      </IconButton>
      <IconButton
        label="Edit user"
        testId={`edit-user-${u.email}`}
        onClick={() => setEditing({ id: u.id, displayName: u.displayName, email: u.email, role: u.role === 'VENDOR_ADMIN' ? 'VENDOR_ADMIN' : 'VENDOR_MEMBER' })}
      >
        <EditIcon />
      </IconButton>
      <IconButton
        label="Forgot password? Give a temporary password (shown once; the old password stops working)"
        onClick={() =>
          void run(async () => {
            if (!window.confirm(`Create a new temporary password for ${u.email}? Their current password will stop working and they will be signed out.`)) return;
            const r = await adminApi.resetUserPassword(u.id);
            setSecret({ email: r.user.email, password: r.temporaryPassword });
          })
        }
      >
        <KeyIcon />
      </IconButton>
      {u.isActive && <TrashButton tipAbove label={`Delete user ${u.email}`} onClick={() => setDeleting({ id: u.id, name: u.email })} />}
    </div>
  );

  return (
    <>
      <PageHeader
        title={vendor.name}
        description={`${vendor.code}${vendor.legalName ? ` · ${vendor.legalName}` : ''}`}
        actions={
          <>
            <Badge tone={statusTone(vendor.status)}>{vendor.status}</Badge>
            {vendor.status !== 'ACTIVE' && (
              <Button variant="secondary" onClick={() => void run(async () => void (await adminApi.updateVendor(vendor.id, { status: 'ACTIVE' })))}>
                Activate
              </Button>
            )}
            {vendor.status === 'ACTIVE' && (
              <Button variant="secondary" onClick={() => void run(async () => void (await adminApi.updateVendor(vendor.id, { status: 'SUSPENDED' })))}>
                Suspend
              </Button>
            )}
            {vendor.status !== 'ARCHIVED' && (
              <TrashButton label={`Delete vendor ${vendor.code}`} onClick={() => setDeleting('vendor')} />
            )}
          </>
        }
      />
      <p className="-mt-3 mb-2.5 text-xs text-navy-500">
        <Link to="/admin/vendors">
          ← All vendors
        </Link>
      </p>
      <ErrorNote message={actionError} />
      {secret && <TemporaryPasswordNotice email={secret.email} password={secret.password} onDismiss={() => setSecret(null)} />}

      <EditVendorCard key={`${vendor.id}-${vendor.code}-${vendor.name}-${vendor.contactEmail}-${vendor.phone}`} vendor={vendor} onSaved={reload} />

      <Card title={`Workbooks (${workbooks.length})`} className="my-6">
        <DataTable
          rows={workbooks}
          rowKey={(w) => w.vendorWorkbookId}
          empty="No workbooks assigned yet. Open a master workbook and use “Assign vendors”."
          columns={[
            {
              header: 'Workbook', sort: (w) => w.fileName,
              cell: (w) => (
                <Link to={`/admin/vendor-workbooks/${w.vendorWorkbookId}`}>
                  {w.fileName}
                </Link>
              ),
            },
            { header: 'Package', cell: (w) => `${w.categoryName} (${w.categoryCode})` },
            {
              header: 'Master workbook', sort: (w) => w.masterName,
              cell: (w) => (
                <Link to={`/admin/workbooks/${w.masterWorkbookId}`}>
                  {w.masterName}
                </Link>
              ),
            },
            {
              header: 'Allotted e-mails', sort: (w) => assignmentEmailText(connections?.assignments.find((a) => a.vendorId === id && a.packageId === w.masterWorkbookId && a.status === 'ACTIVE')),
              cell: (w) => <AssignmentEmails assignment={connections?.assignments.find((a) => a.vendorId === id && a.packageId === w.masterWorkbookId && a.status === 'ACTIVE')} />,
            },
            { header: 'Status', sort: (w) => w.workbookStatus, cell: (w) => <Badge tone={statusTone(w.workbookStatus)}>{w.workbookStatus.replace('_', ' ')}</Badge> },
            { header: 'Submission', cell: (w) => (w.submission ? `Round ${w.submission.round} · ${w.submission.status}` : '—') },
            { header: 'Last activity', sort: (w) => w.lastActivityAt, cell: (w) => (w.lastActivityAt ? formatDate(w.lastActivityAt) : '—') },
            {
              header: '',
              cell: (w) => (
                <div className="flex flex-wrap items-center gap-1.5">
                  <Link to={`/admin/vendor-workbooks/${w.vendorWorkbookId}`} data-plain>
                    <IconButton label={`Open ${w.workbookCode}`} onClick={() => undefined}>
                      <OpenIcon />
                    </IconButton>
                  </Link>
                  <ReviewActions workbookId={w.vendorWorkbookId} status={w.workbookStatus} onDone={() => reload()} />
                </div>
              ),
            },
          ]}
        />
      </Card>

      <Card
        title={`Users (${users.length})`}
        className="mt-6"
        action={
          vendor.status !== 'ARCHIVED' && (
            <Button onClick={() => setShowUserForm((v) => !v)}>{showUserForm ? 'Close' : 'Add user'}</Button>
          )
        }
      >
        {showUserForm && (
          <AddUserForm
            vendorId={vendor.id}
            onCreated={(email, password) => {
              setSecret({ email, password });
              setShowUserForm(false);
              reload();
            }}
          />
        )}
        <DataTable
          rows={users}
          rowKey={(u) => u.id}
          empty="This vendor has no users yet."
          columns={[
            { header: 'Name', sort: (u) => u.displayName, cell: (u) => <span className="font-medium">{u.displayName}</span> },
            { header: 'Email', sort: (u) => u.email, cell: (u) => <span className="text-navy-600">{u.email}</span> },
            { header: 'Role', sort: (u) => ROLE_LABEL[u.role], cell: (u) => ROLE_LABEL[u.role] },
            {
              header: 'Status',
              sort: (u) => (u.isActive ? 'ACTIVE' : 'INACTIVE'),
              cell: (u) => (
                <div className="flex flex-wrap gap-1">
                  <Badge tone={u.isActive ? 'success' : 'danger'}>{u.isActive ? 'ACTIVE' : 'INACTIVE'}</Badge>
                  {u.mustChangePassword && <Badge tone="warning">TEMP PASSWORD</Badge>}
                </div>
              ),
            },
            { header: 'Last sign-in', sort: (u) => u.lastLoginAt, cell: (u) => <span className="text-xs text-navy-600">{formatDate(u.lastLoginAt)}</span> },
            { header: 'Actions', sortable: false, cell: userActions },
          ]}
        />
      </Card>
      {editing && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-navy-900/40 p-4" role="dialog" aria-modal="true" aria-label="Edit user">
          <form
            className="w-full max-w-md space-y-3 rounded-xl border border-navy-100 bg-white p-5 shadow-2xl"
            onSubmit={(e) => {
              e.preventDefault();
              const f = editing;
              setEditing(null);
              void run(async () => void (await adminApi.updateUser(f.id, { displayName: f.displayName, email: f.email, role: f.role })));
            }}
          >
            <h2 className="text-base font-semibold text-navy-900">Edit user</h2>
            <Field label="Name" disabled={!editing} value={editing.displayName} onChange={(e) => setEditing({ ...editing, displayName: e.target.value })} required />
            <Field label="E-mail" type="email" value={editing.email} onChange={(e) => setEditing({ ...editing, email: e.target.value })} hint="If the e-mail changes, the user is signed out and signs in again with the new address." required />
            <SelectField label="Role" value={editing.role} onChange={(e) => setEditing({ ...editing, role: e.target.value as 'VENDOR_ADMIN' | 'VENDOR_MEMBER' })}>
              <option value="VENDOR_ADMIN">Vendor administrator</option>
              <option value="VENDOR_MEMBER">Vendor member</option>
            </SelectField>
            <div className="flex justify-end gap-2 pt-1">
              <Button variant="secondary" onClick={() => setEditing(null)}>Cancel</Button>
              <Button type="submit" data-testid="edit-user-save">Save</Button>
            </div>
          </form>
        </div>
      )}
      {deleting && (
        <ConfirmDialog
          title={deleting === 'vendor' ? `Delete vendor “${vendor.name}”?` : `Delete user ${deleting.name}?`}
          confirmLabel={deleting === 'vendor' ? 'Delete vendor' : 'Delete user'}
          danger
          onCancel={() => setDeleting(null)}
          onConfirm={() => {
            const d = deleting;
            setDeleting(null);
            void run(async () => {
              if (d === 'vendor') await adminApi.updateVendor(vendor.id, { status: 'ARCHIVED' });
              else await adminApi.updateUser(d.id, { isActive: false });
            });
          }}
        >
          {deleting === 'vendor'
            ? 'The vendor is archived and its users can no longer sign in. Workbooks, answers and history are kept; use Activate to restore it.'
            : 'The user is deactivated and can no longer sign in. Their history is kept; use Activate to restore access.'}
        </ConfirmDialog>
      )}
    </>
  );
}

function EditVendorCard({ vendor, onSaved }: { vendor: { id: string; code: string; name: string; legalName: string | null; contactEmail: string | null; phone: string | null; notes: string | null }; onSaved: () => void }) {
  const initial = {
    code: vendor.code,
    name: vendor.name,
    legalName: vendor.legalName ?? '',
    contactEmail: vendor.contactEmail ?? '',
    phone: vendor.phone ?? '',
    notes: vendor.notes ?? '',
  };
  const [form, setForm] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [editing, setEditing] = useState(false);
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => {
    setSaved(false);
    setForm((f) => ({ ...f, [k]: e.target.value }));
  };

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await adminApi.updateVendor(vendor.id, form);
      setSaved(true);
      setEditing(false);
      onSaved();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Card title="Vendor details">
      <form onSubmit={submit} className="space-y-2 p-2">
        <ErrorNote message={error} />
        <div className="grid gap-x-3 gap-y-2 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 [&_input]:h-8 [&_label]:mb-0.5 [&_label]:text-xs">
          <Field label="Code" disabled={!editing} title="Changing it renames this vendor's workbooks (e.g. BHQ_PLC_ABB)" value={form.code} onChange={(e) => set('code')({ target: { value: e.target.value.toUpperCase() } })} required />
          <Field label="Name" value={form.name} onChange={set('name')} required />
          <Field label="Legal name" disabled={!editing} value={form.legalName} onChange={set('legalName')} />
          <Field label="Contact email" disabled={!editing} type="email" value={form.contactEmail} onChange={set('contactEmail')} />
          <Field label="Phone" disabled={!editing} value={form.phone} onChange={set('phone')} />
          <Field label="Notes" disabled={!editing} value={form.notes} onChange={set('notes')} />
        </div>
        <div className="flex items-center gap-3">
          {editing ? (
            <>
              <Button type="submit" disabled={busy}>
                {busy ? 'Saving…' : 'Save changes'}
              </Button>
              <Button type="button" variant="secondary" disabled={busy} onClick={() => { setForm(initial); setError(null); setEditing(false); }}>
                Cancel
              </Button>
            </>
          ) : (
            <Button type="button" data-testid="edit-vendor-details" onClick={() => { setSaved(false); setEditing(true); }}>
              Edit
            </Button>
          )}
          {saved && !editing && <span className="text-sm text-emerald-700">Saved</span>}
        </div>
      </form>
    </Card>
  );
}

/** Also used by the Setup guide. */
export function AddUserForm({ vendorId, onCreated }: { vendorId: string; onCreated: (email: string, password: string) => void }) {
  const [form, setForm] = useState({ displayName: '', email: '', role: 'VENDOR_MEMBER', password: '' });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const { password, ...rest } = form;
      const r = await adminApi.createVendorUser(vendorId, password ? { ...rest, password } : rest);
      onCreated(r.user.email, r.temporaryPassword);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <form onSubmit={submit} className="space-y-2.5 border-b border-navy-100 p-3">
      <ErrorNote message={error} />
      <FormRow>
        <Field label="Full name" value={form.displayName} onChange={(e) => setForm({ ...form, displayName: e.target.value })} required />
        <Field label="Email" type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} required />
        <SelectField label="Role" value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}>
          <option value="VENDOR_MEMBER">Vendor member</option>
          <option value="VENDOR_ADMIN">Vendor administrator</option>
        </SelectField>
      </FormRow>
      <Field label="Password (optional)" type="text" autoComplete="off" hint="Leave blank to generate one. Either way the user must change it at first sign-in." value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />
      <p className="text-xs text-navy-500">The password is shown to you once after creating the user. No email is sent: pass it to the vendor yourself.</p>
      <Button type="submit" disabled={busy}>
        {busy ? 'Creating…' : 'Create user'}
      </Button>
    </form>
  );
}
