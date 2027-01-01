import { ResetPasswordDialog } from './ResetPasswordDialog';
import { useRef, useState, type FormEvent } from 'react';
import { Link } from '@/components/ui/AppLink';
import { Badge, statusTone } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { DataTable } from '@/components/ui/DataTable';
import { Field } from '@/components/ui/Field';
import { TrashButton } from '@/components/ui/TrashButton';
import { ExcelPasswordButton } from '@/live/ExcelPasswordControl';
import { IconButton, KeyIcon, LockIcon, OpenIcon } from '@/components/ui/IconButton';
import { PageHeader } from '@/components/ui/PageHeader';
import { useFlowView } from './use-flow-view';
import { statusFlowTone } from '@/components/ui/flow-tones';
import type { FlowLayout } from '@/components/ui/FlowTable';
import type { AdminVendor } from '@shared/schemas/admin';
import { adminApi } from '@/lib/admin-api';
import { errorMessage, useLoad } from '@/lib/use-load';
import { ConfirmDialog } from './editor/ConfirmDialog';
import { VendorImportExport } from './VendorImportExport';
import { VendorEmails, vendorEmailText, useConnections } from './AllottedEmails';
import { ErrorNote, FormRow, SelectField, TemporaryPasswordNotice, TextAreaField } from './ui';

export function LiveVendorsPage() {
  const view = useFlowView('vendors');
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const [applied, setApplied] = useState({ q: '', status: '' });
  // The list follows what is typed (shortly after the last key) and the chosen status: no Apply button.
  const typing = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const apply = (next: { q: string; status: string }, wait = 0) => {
    clearTimeout(typing.current);
    typing.current = setTimeout(() => setApplied({ q: next.q.trim(), status: next.status }), wait);
  };
  const { data, error, loading, reload } = useLoad(() => adminApi.listVendors(applied.q, applied.status), [applied]);
  const [showForm, setShowForm] = useState(false);
  const [secret, setSecret] = useState<{ email: string; password: string } | null>(null);
  const [toDelete, setToDelete] = useState<{ id: string; name: string } | null>(null);
  const [delError, setDelError] = useState<string | null>(null);
  const [connKey, setConnKey] = useState(0);
  const connections = useConnections(connKey);
  const [resetFor, setResetFor] = useState<{ id: string; name: string } | null>(null);
  const [toRemoveWb, setToRemoveWb] = useState<{ assignmentId: string; vendor: string; code: string } | null>(null);

  /** One workbook of a vendor: its code, status and actions. In the diagram it is a box of its own. */
  const workbookItem = (v: AdminVendor, w: NonNullable<AdminVendor['workbooks']>[number], boxed: boolean) => {
    const a = connections?.assignments.find((x) => x.vendorId === v.id && x.vendorWorkbookCode === w.code && x.status === 'ACTIVE');
    return (
      <>
        <span className={boxed ? 'flow-title block' : 'font-mono text-xs'}>{w.code}</span>
        <Badge tone={statusTone(w.status)}>{w.status.replace('_', ' ')}</Badge>
        {a?.frozen && <span className="rounded-full bg-sky-100 px-1.5 py-0.5 text-[10px] font-medium text-sky-800">Frozen</span>}
        <span className={boxed ? 'mt-1 flex items-center gap-1' : 'ml-auto flex items-center gap-1'}>
          <Link to={`/admin/vendor-workbooks/${w.id}`} data-plain>
            <IconButton label={`Open ${w.code}`} onClick={() => undefined}>
              <OpenIcon />
            </IconButton>
          </Link>
          {a && (
            <>
              <ExcelPasswordButton vendorWorkbookId={w.id} vendorLabel={`${v.name} ${w.code}`} has={!!a.hasExcelPassword} onChanged={() => setConnKey((k) => k + 1)} />
              <IconButton
                label={a.frozen ? `Unfreeze ${w.code}: the vendor can edit again` : `Freeze ${w.code}: the vendor can see but not edit`}
                testId={`freeze-${w.code}`}
                active={!!a.frozen}
                onClick={() => void adminApi.setAssignmentFrozen(a.assignmentId, !a.frozen).then(() => setConnKey((k) => k + 1), (e) => setDelError(errorMessage(e)))}
              >
                <LockIcon closed={!!a.frozen} />
              </IconButton>
              <TrashButton tipAbove label={`Remove ${v.name} from ${w.code}`} onClick={() => setToRemoveWb({ assignmentId: a.assignmentId, vendor: v.name, code: w.code })} />
            </>
          )}
        </span>
      </>
    );
  };
  const flow: FlowLayout<AdminVendor> = {
    cols: [
      { heads: ['Code', 'Vendor'], w: 20 },
      { heads: ['Contact', 'Allotted e-mails'], w: 24 },
      { heads: ['Users', 'Reset pwd'], w: 15 },
      { heads: ['Vendor workbooks'], w: 24 },
      { heads: ['Status'], w: 11 },
    ],
    node: (v, cell) => ({
      tone: 'blue', body: <><p className="flow-title">{cell('Vendor')}</p><p>Code: {cell('Code')}</p><div className="mt-1">{cell('')}</div></>,
      next: [{
        tone: 'sky', body: <><p className="flow-title">{cell('Contact')}</p>{cell('Allotted e-mails')}</>,
        next: [{
          tone: v.activeUserCount ? 'mint' : 'grey', none: !v.activeUserCount, body: <><p className="flow-title">{cell('Users')}</p><div className="mt-1">{cell('Reset pwd')}</div></>,
          next: v.workbooks?.length
            ? v.workbooks.map((w) => ({ key: w.id, tone: statusFlowTone(w.status), body: workbookItem(v, w, true) }))
            : [{ tone: 'grey', none: true, body: 'None assigned' }],
        }],
      }],
    }),
    end: (v, cell) => ({ tone: statusFlowTone(v.status), body: cell('Status') }),
  };

  return (
    <>
      <PageHeader
        title="Vendor/User"
        description="Companies invited to respond to master workbooks, and the user accounts that belong to each."
        actions={
          <>
            <VendorImportExport onChanged={reload} />
            <Button onClick={() => setShowForm((v) => !v)}>{showForm ? 'Close' : 'Add vendor'}</Button>
            {view.toggle}
          </>
        }
      />
      {showForm && (
        <CreateVendorForm
          onCreated={(login) => {
            setShowForm(false);
            if (login) setSecret(login);
            reload();
          }}
        />
      )}
      {secret && <TemporaryPasswordNotice email={secret.email} password={secret.password} onDismiss={() => setSecret(null)} />}
      <form
        className="mb-2.5 flex flex-wrap items-end gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          apply({ q, status });
        }}
      >
        <Field label="Search" placeholder="Name, code or contact email" value={q} onChange={(e) => { setQ(e.target.value); apply({ q: e.target.value, status }, 250); }} className="w-64" />
        <SelectField label="Status" value={status} onChange={(e) => { setStatus(e.target.value); apply({ q, status: e.target.value }); }} className="w-40">
          <option value="">All</option>
          <option value="ACTIVE">Active</option>
          <option value="SUSPENDED">Suspended</option>
          <option value="ARCHIVED">Archived</option>
        </SelectField>
      </form>
      <ErrorNote message={error ?? delError} />
      <Card>
        <DataTable
          flow={view.flow ? flow : null}
          rows={data?.vendors ?? []}
          rowKey={(v) => v.id}
          empty={loading ? 'Loading…' : applied.q || applied.status ? 'No vendors match your filters.' : 'No vendors yet. Use “Add vendor” to create the first one.'}
          columns={[
            { header: 'Code', sort: (v) => v.code, cell: (v) => <span className="font-mono text-xs">{v.code}</span> },
            {
              header: 'Vendor', sort: (v) => v.name,
              cell: (v) => (
                <Link to={`/admin/vendors/${v.id}`}>
                  {v.name}
                </Link>
              ),
            },
            { header: 'Contact', sort: (v) => v.contactEmail, cell: (v) => <span className="text-navy-600">{v.contactEmail ?? '—'}</span> },
            { header: 'Reset pwd', sortable: false, cell: (v) => (v.status !== 'ARCHIVED' ? <IconButton label="Reset password" testId={`reset-pwd-${v.code}`} onClick={() => setResetFor({ id: v.id, name: v.name })}><KeyIcon /></IconButton> : null) },
            { header: 'Allotted e-mails', sort: (v) => vendorEmailText(connections, v.id, v.contactEmail ?? null), cell: (v) => <VendorEmails report={connections} vendorId={v.id} contact={v.contactEmail ?? null} /> },
            { header: 'Users', sort: (v) => v.activeUserCount, cell: (v) => `${v.activeUserCount} active / ${v.userCount}` },
            {
              header: 'Vendor workbooks', sort: (v) => v.workbooks?.length ?? 0,
              cell: (v) =>
                v.workbooks && v.workbooks.length > 0 ? (
                  <ul className="space-y-1">
                    {v.workbooks.map((w) => <li key={w.id} className="flex items-center gap-2">{workbookItem(v, w, false)}</li>)}
                  </ul>
                ) : (
                  <span className="text-navy-500">None assigned</span>
                ),
            },
            { header: 'Status', sort: (v) => v.status, cell: (v) => <Badge tone={statusTone(v.status)}>{v.status}</Badge> },
            { header: '', cell: (v) => (v.status !== 'ARCHIVED' ? <TrashButton label={`Delete vendor ${v.code}`} onClick={() => setToDelete({ id: v.id, name: v.name })} /> : null) },
          ]}
        />
      </Card>
      {toRemoveWb && (
        <ConfirmDialog
          title={`Remove ${toRemoveWb.vendor} from ${toRemoveWb.code}?`}
          confirmLabel="Remove vendor"
          danger
          onCancel={() => setToRemoveWb(null)}
          onConfirm={() => {
            const t = toRemoveWb;
            setToRemoveWb(null);
            setDelError(null);
            adminApi.revokeAssignment(t.assignmentId).then(() => { setConnKey((k) => k + 1); reload(); }, (e) => setDelError(errorMessage(e)));
          }}
        >
          The vendor loses access to this workbook at once. Their workbook, what they entered and the history are kept, and you can assign the vendor again later.
        </ConfirmDialog>
      )}
      {resetFor && <ResetPasswordDialog vendor={resetFor} onClose={() => setResetFor(null)} />}
      {toDelete && (
        <ConfirmDialog
          title={`Delete vendor “${toDelete.name}”?`}
          confirmLabel="Delete vendor"
          danger
          onCancel={() => setToDelete(null)}
          onConfirm={() => {
            const t = toDelete;
            setToDelete(null);
            setDelError(null);
            adminApi.updateVendor(t.id, { status: 'ARCHIVED' }).then(reload, (e) => setDelError(errorMessage(e)));
          }}
        >
          The vendor is archived and its users can no longer sign in. Its workbooks, answers and history are kept, and you can restore it from the vendor page with Activate.
        </ConfirmDialog>
      )}
    </>
  );
}

/** Also used by the Setup guide. */
export function CreateVendorForm({ onCreated }: { onCreated: (login: { email: string; password: string } | null) => void }) {
  const [form, setForm] = useState({ code: '', name: '', contactEmail: '', phone: '', notes: '', userName: '', userEmail: '', userPassword: '' });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const wantsLogin = form.userEmail.trim() !== '' || form.userPassword !== '' || form.userName.trim() !== '';
      if (wantsLogin) {
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.userEmail.trim())) throw new Error('Enter a valid user email, or clear the login fields. Nothing was created.');
        if (form.userPassword !== '' && form.userPassword.length < 8) throw new Error('The password must be at least 8 characters, or leave it blank to generate one. Nothing was created.');
      }
      const made = await adminApi.createVendor({
        code: form.code,
        name: form.name,
        ...(form.contactEmail ? { contactEmail: form.contactEmail } : {}),
        ...(form.phone ? { phone: form.phone } : {}),
        ...(form.notes ? { notes: form.notes } : {}),
        ...(wantsLogin
          ? { login: { email: form.userEmail.trim(), displayName: form.userName.trim() || form.name, ...(form.userPassword ? { password: form.userPassword } : {}) } }
          : {}),
      });
      onCreated(made.login ?? null);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card title="New vendor" className="mb-3">
      <form onSubmit={submit} className="space-y-2.5 p-3">
        <ErrorNote message={error} />
        <FormRow>
          <Field label="Code" hint="Create each vendor ONCE (e.g. ABB). Workbook names are built per category: BHQ_PLC + ABB = BHQ_PLC_ABB, BHQ_CCTV + ABB = BHQ_CCTV_ABB" value={form.code} onChange={set('code')} required />
          <Field label="Name" value={form.name} onChange={set('name')} required />
          <Field label="Contact email" type="email" value={form.contactEmail} onChange={set('contactEmail')} />
          <Field label="Phone" value={form.phone} onChange={set('phone')} />
        </FormRow>
        <TextAreaField label="Notes" value={form.notes} onChange={set('notes')} />
        <p className="text-sm font-medium text-navy-800">Vendor login (optional)</p>
        <FormRow>
          <Field label="User name" hint="Full name of the person who will sign in" value={form.userName} onChange={set('userName')} />
          <Field label="User email (the sign-in name)" type="email" value={form.userEmail} onChange={set('userEmail')} />
          <Field label="Password" hint="At least 8 characters, or leave blank to generate one. Shown once; the user must change it at first sign-in. One login sees all of this vendor's workbooks." autoComplete="off" value={form.userPassword} onChange={set('userPassword')} />
        </FormRow>
        <Button type="submit" disabled={busy}>
          {busy ? 'Creating…' : 'Create vendor'}
        </Button>
      </form>
    </Card>
  );
}
