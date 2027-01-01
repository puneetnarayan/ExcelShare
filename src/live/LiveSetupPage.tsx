import { useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import { NO_DEPARTMENT_CODE } from '@shared/schemas/department-delete';
import { AppLink } from '@/components/ui/AppLink';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { DataTable } from '@/components/ui/DataTable';
import { FLOW_TONES, type FlowTone } from '@/components/ui/flow-tones';
import { PageHeader } from '@/components/ui/PageHeader';
import { Spinner } from '@/components/ui/Spinner';
import { adminApi } from '@/lib/admin-api';
import { errorMessage, useLoad } from '@/lib/use-load';
import { useDepartment } from './department';
import { ConfirmDialog } from './editor/ConfirmDialog';
import { ImportDialog } from './editor/ImportDialog';
import { CategoryForm } from './LiveCategoriesPage';
import { AddUserForm } from './LiveVendorDetailPage';
import { CreateVendorForm } from './LiveVendorsPage';
import { setupRows, type SetupMaster, type SetupNext, type SetupRow } from './setup-state';
import { ErrorNote, TemporaryPasswordNotice } from './ui';

const n = (count: number, one: string) => `${count} ${one}${count === 1 ? '' : 's'}`;
const NEXT_LABEL: Record<SetupNext, string> = { upload: 'Upload master workbook', publish: 'Publish workbook', assign: 'Assign vendors', complete: 'Complete' };
type Step = 'master' | 'vendors' | 'finish';
const stepFor = (next: SetupNext): Step => (next === 'assign' ? 'vendors' : next === 'complete' ? 'finish' : 'master');

/**
 * Setup guide: what every package of the department still needs, and the steps to finish one (?package=<id>). It uses the same forms as
 * the Packages, Master workbooks and Vendor/User pages. The data is read when the page opens and after something was changed here.
 */
export function LiveSetupPage() {
  const dept = useDepartment();
  const [params, setParams] = useSearchParams();
  const load = useLoad(
    () => Promise.all([adminApi.listCategories(), adminApi.listMasterWorkbooks(), adminApi.connectionsReport()]).then(([c, w, r]) => ({ categories: c.categories, rows: setupRows(c.categories, w.workbooks, r) })),
    [],
  );
  const [adding, setAdding] = useState(false);
  const [secrets, setSecrets] = useState<{ email: string; password: string }[]>([]);
  const packageId = params.get('package');
  const rows = load.data?.rows ?? [];
  const row = rows.find((r) => r.id === packageId);
  const open = (id: string | null) => setParams(id ? { package: id } : {});
  const noDept = dept.current?.code === NO_DEPARTMENT_CODE || !dept.current;
  const passwords = secrets.map((s) => <TemporaryPasswordNotice key={s.email} email={s.email} password={s.password} onDismiss={() => setSecrets((all) => all.filter((x) => x !== s))} />);
  const count = (next: SetupNext) => rows.filter((r) => r.next === next).length;

  if (row && load.data)
    return (
      <>
        {passwords}
        <PackageSteps key={row.id} row={row} department={dept.current?.name ?? ''} categories={load.data.categories} reload={load.reload} onSecret={(s) => setSecrets((all) => [...all, s])} onClose={() => open(null)} />
      </>
    );
  return (
    <>
      <PageHeader
        title="Setup guide"
        description="Connects a department, its packages, master workbooks and vendors, in the right order. Shows what is still missing."
        actions={<AppLink to="/admin/help" data-plain className="btn btn-secondary h-8 px-3 text-sm">Help</AppLink>}
      />
      {passwords}
      <ErrorNote message={load.error} />
      {noDept && (
        <p className="mb-3 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900" data-testid="setup-no-department">
          First choose a department in the DEPARTMENT box of the sidebar, or add one on the <AppLink to="/admin/departments">Departments</AppLink> page. New packages and vendors need a department.
        </p>
      )}
      {!load.data && !load.error && <Spinner label="Loading packages" />}
      {load.data && (
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-2 md:grid-cols-3 xl:grid-cols-6" data-testid="setup-tiles">
            <Tile value={dept.current?.name ?? '-'} label="Department" tone="grey" />
            <Tile value={String(rows.length)} label="Packages" tone="grey" />
            <Tile value={String(count('complete'))} label="Complete" tone="green" />
            <Tile value={String(count('upload'))} label="Need a master workbook" tone={count('upload') ? 'amber' : 'grey'} />
            <Tile value={String(count('publish'))} label="Need publishing" tone={count('publish') ? 'amber' : 'grey'} />
            <Tile value={String(count('assign'))} label="Need vendors" tone={count('assign') ? 'amber' : 'grey'} />
          </div>
          {adding && (
            <CategoryForm
              submitLabel="Create package"
              codeEditable
              initial={{ code: '', name: '', description: '' }}
              onCancel={() => setAdding(false)}
              onSubmit={async (v) => {
                const made = await adminApi.createCategory({ code: v.code, name: v.name, ...(v.description ? { description: v.description } : {}) });
                setAdding(false);
                load.reload();
                open(made.category.id);
              }}
            />
          )}
          <Card title={`Packages of ${dept.current?.name ?? ''}: what is missing comes first`} action={<Button size="sm" icon={false} disabled={noDept} data-testid="setup-new-package" onClick={() => setAdding((v) => !v)}>{adding ? 'Close' : 'New package'}</Button>}>
            <DataTable
              tableKey="setup"
              rows={rows}
              rowKey={(r) => r.id}
              empty="No packages yet. Use “New package” to create the first one."
              columns={[
                { header: 'Package', sort: (r) => r.name, cell: (r) => <div><button type="button" className="text-left font-medium text-navy-900 hover:underline" onClick={() => open(r.id)}>{r.name}</button><p className="font-mono text-xs text-navy-500">{r.code}</p></div> },
                { header: '1 Package', sortable: false, cell: () => <Badge tone="success">✓ Added</Badge> },
                { header: '2 Master workbook', sort: (r) => r.masters.length, cell: (r) => (r.masters.length ? <Badge tone="success">{r.masters.length === 1 ? '✓ Uploaded' : `✓ ${r.masters.length} uploaded`}</Badge> : <Badge tone="warning">! Missing</Badge>) },
                { header: '3 Published', sort: (r) => r.published, cell: (r) => (!r.masters.length ? <Badge>Waiting</Badge> : r.published === r.masters.length ? <Badge tone="success">✓ Published</Badge> : <Badge tone="warning">{r.masters.length === 1 ? '! Not published' : `! ${r.published} of ${r.masters.length} published`}</Badge>) },
                { header: '4 Vendors assigned', sort: (r) => r.vendors, cell: (r) => (r.vendors ? <Badge tone={r.masters.some((m) => !m.vendors) ? 'warning' : 'success'}>{`${r.masters.some((m) => !m.vendors) ? '!' : '✓'} ${n(r.vendors, 'vendor')}`}</Badge> : r.next === 'assign' ? <Badge tone="warning">! None</Badge> : <Badge>Waiting</Badge>) },
                {
                  header: 'Next step', sort: (r) => NEXT_LABEL[r.next],
                  cell: (r) => <Button size="sm" icon={false} variant={r.next === 'complete' ? 'secondary' : 'primary'} data-testid={`setup-next-${r.code}`} onClick={() => open(r.id)}>{r.next === 'complete' ? 'Complete: open' : NEXT_LABEL[r.next]}</Button>,
                },
              ]}
            />
          </Card>
        </div>
      )}
    </>
  );
}

function Tile({ value, label, tone }: { value: string; label: string; tone: FlowTone }) {
  const c = FLOW_TONES[tone];
  return (
    <div className="rounded-lg border px-3 py-2" style={tone === 'grey' ? { background: '#fff', borderColor: '#dbe3ee' } : { background: c.fill, borderColor: c.stroke }}>
      <p className="truncate text-lg font-bold text-navy-900">{value}</p>
      <p className="text-xs text-navy-700">{label}</p>
    </div>
  );
}

function PackageSteps({ row, department, categories, reload, onSecret, onClose }: { row: SetupRow; department: string; categories: Parameters<typeof ImportDialog>[0]['categories']; reload: () => void; onSecret: (s: { email: string; password: string }) => void; onClose: () => void }) {
  const [step, setStep] = useState<Step>(stepFor(row.next));
  const [masterId, setMasterId] = useState<string | null>(null);
  const master = row.masters.find((m) => m.id === masterId) ?? row.masters.find((m) => !m.published) ?? row.masters.find((m) => !m.vendors) ?? row.masters[0] ?? null;
  const ready = !!master?.published;
  const given = !!master?.vendors;
  const chain: { key: Step | null; title: string; text: string; done: boolean; able: boolean }[] = [
    { key: null, title: 'Department', text: department, done: true, able: false },
    { key: null, title: 'Package', text: row.name, done: true, able: false },
    { key: 'master', title: 'Master workbook', text: !master ? 'upload the Excel file' : ready ? `${master.name}, published` : `${master.name}, not published`, done: ready, able: true },
    { key: 'vendors', title: 'Vendors', text: given ? n(master!.vendors, 'vendor') : 'choose who gets it', done: given, able: !!master },
    { key: 'finish', title: 'Check and finish', text: ready && given ? 'send the sign-in details' : 'after step 4', done: false, able: given },
  ];
  return (
    <>
      <PageHeader title="Setup guide" description={`Package ${row.name}: one step at a time. You can stop and continue later; finished steps are kept.`} actions={<Button variant="secondary" icon={false} data-testid="setup-back-list" onClick={onClose}>All packages</Button>} />
      <ol className="mb-3 flex flex-wrap items-stretch gap-y-2" data-testid="setup-chain">
        {chain.map((c, i) => {
          const now = c.key === step;
          const tone = FLOW_TONES[now ? 'lav' : c.done ? 'green' : 'grey'];
          return (
            <li key={c.title} className="flex min-w-[9rem] flex-1 items-stretch">
              {i > 0 && <span aria-hidden="true" className="self-center px-1.5 text-lg text-navy-400">→</span>}
              <button type="button" disabled={!c.able} aria-current={now ? 'step' : undefined} onClick={() => c.key && setStep(c.key)} data-testid={c.key ? `setup-step-${c.key}` : undefined} className="min-w-0 flex-1 rounded-lg px-2.5 py-2 text-left" style={{ background: tone.fill, border: `${now ? 2 : 1}px solid ${tone.stroke}`, color: tone.text }}>
                <span className="block text-sm font-bold">{c.done ? '✓' : i + 1} {c.title}</span>
                <span className="block text-xs [overflow-wrap:anywhere]">{c.text}</span>
              </button>
            </li>
          );
        })}
      </ol>
      {row.masters.length > 1 && (
        <label className="mb-3 flex flex-wrap items-center gap-2 text-sm text-navy-700">
          This package has {row.masters.length} master workbooks. Working on
          <select value={master?.id ?? ''} onChange={(e) => setMasterId(e.target.value)} data-testid="setup-master" className="h-8 rounded-md border border-navy-200 bg-white px-2 text-sm">
            {row.masters.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
          </select>
        </label>
      )}
      {step === 'master' && <MasterStep row={row} master={master} categories={categories} reload={reload} onImported={(id) => { setMasterId(id); reload(); }} onNext={() => setStep('vendors')} onClose={onClose} />}
      {step === 'vendors' && master && <VendorsStep key={master.id} master={master} onSecret={onSecret} onBack={() => setStep('master')} onClose={onClose} onAssigned={() => { setMasterId(master.id); reload(); setStep('finish'); }} onSkip={() => setStep('finish')} />}
      {step === 'finish' && master && <FinishStep key={master.id} row={row} master={master} onBack={() => setStep('vendors')} onClose={onClose} />}
    </>
  );
}

const Footer = ({ children }: { children: ReactNode }) => <div className="flex flex-wrap items-center justify-end gap-2 border-t border-navy-100 px-3 py-2">{children}</div>;

function MasterStep({ row, master, categories, reload, onImported, onNext, onClose }: { row: SetupRow; master: SetupMaster | null; categories: Parameters<typeof ImportDialog>[0]['categories']; reload: () => void; onImported: (id: string) => void; onNext: () => void; onClose: () => void }) {
  const [importing, setImporting] = useState(false);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function publish() {
    setBusy(true);
    setError(null);
    try {
      await adminApi.updateWorkbook(master!.id, { publish: true });
      reload();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
      setAsking(false);
    }
  }
  return (
    <Card title={`Step 3: the master workbook of ${row.name}`}>
      <div className="space-y-2 p-3 text-sm text-navy-700">
        <ErrorNote message={error} />
        {!master && <p>Upload your Excel file. It becomes the master workbook, and every vendor gets an own copy of it later.</p>}
        {master && !master.published && <p><b>{master.name}</b> is uploaded but not published. Open it, check it, then press Publish workbook.</p>}
        {master?.published && <p>✓ <b>{master.name}</b> is uploaded and published.</p>}
        <div className="flex flex-wrap gap-2">
          {master && <AppLink to={`/admin/workbooks/${master.id}`} data-plain className="btn btn-secondary h-8 px-3 text-sm" data-testid="setup-open-master">Open and check</AppLink>}
          <Button variant={master ? 'secondary' : 'primary'} icon={false} data-testid="setup-upload" onClick={() => setImporting(true)}>{master ? 'Upload another master workbook' : 'Upload master workbook'}</Button>
        </div>
      </div>
      <Footer>
        <Button variant="secondary" icon={false} onClick={onClose}>Finish later</Button>
        {master && !master.published && <Button icon={false} disabled={busy} data-testid="setup-publish" onClick={() => setAsking(true)}>{busy ? 'Publishing…' : 'Publish workbook'}</Button>}
        {master?.published && <Button icon={false} data-testid="setup-to-vendors" onClick={onNext}>Continue to vendors →</Button>}
      </Footer>
      {importing && <ImportDialog categories={categories} defaultCategoryId={row.id} onCancel={() => setImporting(false)} onDone={(id) => { setImporting(false); onImported(id); }} />}
      {asking && (
        <ConfirmDialog title={`Publish “${master?.name}”?`} confirmLabel="Publish workbook" words busy={busy} onCancel={() => setAsking(false)} onConfirm={() => void publish()}>
          Did you open and check it? You can still change it and publish again later.
        </ConfirmDialog>
      )}
    </Card>
  );
}

function VendorsStep({ master, onSecret, onBack, onClose, onAssigned, onSkip }: { master: SetupMaster; onSecret: (s: { email: string; password: string }) => void; onBack: () => void; onClose: () => void; onAssigned: () => void; onSkip: () => void }) {
  const load = useLoad(() => adminApi.getAssignments(master.id), []);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [adding, setAdding] = useState(false);
  const [loginFor, setLoginFor] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const data = load.data;
  const given = (data?.assignments ?? []).filter((a) => a.assignmentStatus === 'ACTIVE');
  const has = new Set(given.flatMap((a) => a.users.map((u) => u.id)));
  const flip = (id: string) => setPicked((p) => { const next = new Set(p); if (!next.delete(id)) next.add(id); return next; });
  async function assign() {
    setBusy(true);
    setError(null);
    try {
      const vendorIds = (data?.vendors ?? []).filter((v) => v.users.some((u) => picked.has(u.id))).map((v) => v.id);
      await adminApi.assignVendors(master.id, vendorIds, undefined, [...picked]);
      onAssigned();
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  }
  return (
    <div className="space-y-3">
      {adding && <CreateVendorForm onCreated={(login) => { setAdding(false); if (login) onSecret(login); load.reload(); }} />}
      <Card title={`Step 4: who gets ${master.name}?`} action={<Button size="sm" icon={false} data-testid="setup-new-vendor" onClick={() => setAdding((v) => !v)}>{adding ? 'Close' : 'New vendor with login'}</Button>}>
        <div className="space-y-2 p-3">
          <p className="text-sm text-navy-700">Tick the people. Each vendor gets its own workbook, named package + vendor. The app adds a Vendor comment column for each vendor to type in; your own columns stay locked.{!master.published && ' This master workbook is not published yet: it is better to publish it first (step 3).'}</p>
          <ErrorNote message={error ?? load.error} />
          {!data && !load.error && <Spinner label="Loading vendors" />}
          {data && data.vendors.length === 0 && <p className="text-sm text-navy-600">This department has no vendors yet. Press “New vendor with login”.</p>}
          {data && data.vendors.length > 0 && (
            <div className="overflow-x-auto rounded-md border border-navy-100">
              <table className="w-full text-left text-sm" data-testid="setup-vendors">
                <thead className="bg-navy-50 text-xs uppercase text-navy-600"><tr>{['Vendor', 'People (sign-in e-mail)', 'Workbook'].map((h) => <th key={h} scope="col" className="px-3 py-1.5 font-semibold">{h}</th>)}</tr></thead>
                <tbody>
                  {data.vendors.map((v) => {
                    const people = v.users.filter((u) => u.isActive);
                    const mine = given.find((a) => a.vendorId === v.id);
                    return (
                      <tr key={v.id} className="border-t border-navy-100 align-top" data-testid={`setup-vendor-${v.code}`}>
                        <td className="px-3 py-1.5"><span className="font-medium text-navy-900">{v.name}</span> <span className="font-mono text-xs text-navy-500">{v.code}</span></td>
                        <td className="px-3 py-1.5">
                          {people.map((u) => (
                            <label key={u.id} className="flex items-center gap-2">
                              <input type="checkbox" checked={has.has(u.id) || picked.has(u.id)} disabled={has.has(u.id)} onChange={() => flip(u.id)} data-testid={`setup-tick-${u.email}`} />
                              {u.email}{has.has(u.id) && <span className="text-xs text-emerald-700">already has it</span>}
                            </label>
                          ))}
                          {people.length === 0 && (
                            <span className="flex items-center gap-2"><Badge tone="warning">! No login yet</Badge><Button size="sm" variant="secondary" icon={false} data-testid={`setup-login-${v.code}`} onClick={() => setLoginFor(loginFor === v.id ? null : v.id)}>{loginFor === v.id ? 'Close' : 'Add login'}</Button></span>
                          )}
                          {loginFor === v.id && <AddUserForm vendorId={v.id} onCreated={(email, password) => { setLoginFor(null); onSecret({ email, password }); load.reload(); }} />}
                        </td>
                        <td className="px-3 py-1.5 font-mono text-xs">{mine ? mine.workbookCode : people.some((u) => picked.has(u.id)) ? `${data.categoryCode}_${v.code}` : <span className="font-sans text-navy-500">not ticked</span>}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
        <Footer>
          <Button variant="secondary" icon={false} className="mr-auto" onClick={onBack}>← Back</Button>
          <Button variant="secondary" icon={false} onClick={onClose}>Finish later</Button>
          {picked.size > 0 || !given.length ? (
            <Button icon={false} disabled={!picked.size || busy} data-testid="setup-assign" onClick={() => void assign()}>{busy ? 'Assigning…' : picked.size ? `Assign to ${picked.size} ${picked.size === 1 ? 'person' : 'people'} and continue →` : 'Tick at least one person'}</Button>
          ) : (
            <Button icon={false} data-testid="setup-to-finish" onClick={onSkip}>Continue →</Button>
          )}
        </Footer>
      </Card>
      <p className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900"><b>Remember:</b> the app does not e-mail vendors. Step 5 lists the link and the sign-in e-mail for you to send. A new password is shown only once, at the top of this page.</p>
    </div>
  );
}

function FinishStep({ row, master, onBack, onClose }: { row: SetupRow; master: SetupMaster; onBack: () => void; onClose: () => void }) {
  const load = useLoad(() => adminApi.getAssignments(master.id), []);
  const [copied, setCopied] = useState<string | null>(null);
  const link = window.location.origin;
  const people = (load.data?.assignments ?? []).filter((a) => a.assignmentStatus === 'ACTIVE').flatMap((a) => a.users.map((u) => ({ ...u, vendor: a.vendorName, file: a.workbookCode })));
  return (
    <Card title="Step 5: check, then send the sign-in details yourself">
      <div className="space-y-2 p-3 text-sm text-navy-700">
        <ErrorNote message={load.error} />
        {!load.data && !load.error && <Spinner label="Loading people" />}
        {load.data && people.length === 0 && <p>Nobody has this workbook yet. Go back to step 4.</p>}
        {people.length > 0 && (
          <>
            <p>{row.next === 'complete' ? `✓ ${row.name} is complete.` : !master.published ? 'This master workbook is not published yet: go back to step 3.' : 'This master workbook is ready; another one of this package still needs a step.'} App link for vendors: <span className="font-mono text-xs">{link}</span></p>
            <div className="overflow-x-auto rounded-md border border-navy-100">
              <table className="w-full text-left text-sm" data-testid="setup-people">
                <thead className="bg-navy-50 text-xs uppercase text-navy-600"><tr>{['Vendor', 'Sign-in e-mail', 'Workbook', 'Text to send'].map((h) => <th key={h} scope="col" className="px-3 py-1.5 font-semibold">{h}</th>)}</tr></thead>
                <tbody>
                  {people.map((p) => (
                    <tr key={`${p.id}-${p.file}`} className="border-t border-navy-100">
                      <td className="px-3 py-1.5 font-medium text-navy-900">{p.vendor}</td>
                      <td className="px-3 py-1.5">{p.email}</td>
                      <td className="px-3 py-1.5 font-mono text-xs">{p.file}</td>
                      <td className="px-3 py-1.5">
                        <Button size="sm" variant="secondary" icon={false} onClick={() => void navigator.clipboard?.writeText(`App link: ${link}\nSign-in e-mail: ${p.email}\nWorkbook: ${p.file}\nYour password will be sent to you separately.`).then(() => setCopied(p.id)).catch(() => undefined)}>{copied === p.id ? 'Copied' : 'Copy text'}</Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="text-xs text-navy-600">Passwords are never listed here. If a vendor does not have one, set a new password on the Vendor/User page.</p>
          </>
        )}
      </div>
      <Footer>
        <Button variant="secondary" icon={false} className="mr-auto" onClick={onBack}>← Back</Button>
        <AppLink to="/admin/flow" data-plain className="btn btn-secondary h-8 px-3 text-sm">See it in Flow</AppLink>
        <Button icon={false} data-testid="setup-finish" onClick={onClose}>Finish</Button>
      </Footer>
    </Card>
  );
}
