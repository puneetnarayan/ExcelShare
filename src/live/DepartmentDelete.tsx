import { useCallback, useState } from 'react';
import type { DepartmentRow } from '@shared/schemas/department';
import { withLinked, type DeleteDepartmentInput, type Renamed } from '@shared/schemas/department-delete';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { adminApi } from '@/lib/admin-api';
import { useAutoClose } from '@/lib/use-auto-close';
import { errorMessage, useLoad } from '@/lib/use-load';
import { ConfirmDialog } from './editor/ConfirmDialog';
import { ErrorNote } from './ui';

const n = (count: number, one: string) => `${count} ${one}${count === 1 ? '' : 's'}`;
const renamedText = (r: Renamed[]) => (r.length ? ` Codes that were already used got a number: ${r.map((x) => `${x.from} is now ${x.to}`).join(', ')}.` : '');

const Finished = ({ testId, children }: { testId: string; children: string }) => (
  <div className="fixed inset-0 z-50 flex items-center justify-center bg-navy-900/40 p-4">
    <p role="status" data-testid={testId} className="w-full max-w-md rounded-lg bg-white p-4 text-sm text-navy-800 shadow-xl">✓ {children}</p>
  </div>
);

/** Asked when a department is deleted: keep what is connected to it, or delete that too. */
export function DeleteDepartmentDialog({ d, onClose, onDone }: { d: DepartmentRow; onClose: () => void; onDone: () => Promise<void> }) {
  const [mode, setMode] = useState<DeleteDepartmentInput['mode'] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const finish = useCallback(() => {
    onClose();
    void onDone();
  }, [onClose, onDone]);
  useAutoClose(done !== null, finish);

  async function go() {
    if (!mode) return;
    setBusy(true);
    setError(null);
    try {
      const r = await adminApi.deleteDepartment(d.id, { mode });
      setDone(mode === 'keep' ? `${d.name} was deleted. ${n(r.packages, 'package')} and ${n(r.vendors, 'vendor')} are now under “No department”.${renamedText(r.renamed)}` : `${d.name} and everything in it moved to Archived.`);
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  }
  if (done) return <Finished testId="department-deleted">{done}</Finished>;
  const option = (value: DeleteDepartmentInput['mode'], title: string, lines: string[], tone: string) => (
    <label className={`flex cursor-pointer gap-2 rounded-lg border p-2.5 ${mode === value ? tone : 'border-navy-200 hover:bg-navy-50'}`}>
      <input type="radio" name="department-delete" className="mt-1" checked={mode === value} onChange={() => setMode(value)} data-testid={`department-delete-${value}`} />
      <span>
        <span className="block font-semibold text-navy-900">{title}</span>
        <span className="mt-1 block space-y-0.5 text-xs text-navy-600">{lines.map((l) => <span key={l} className="block">• {l}</span>)}</span>
      </span>
    </label>
  );
  return (
    <ConfirmDialog title={`Delete department “${d.name}”?`} confirmLabel={mode === 'all' ? 'Delete everything' : mode === 'keep' ? 'Delete department only' : 'Delete'} words danger={mode === 'all'} busy={busy || !mode} busyLabel={busy ? 'Deleting…' : 'Choose first'} onConfirm={() => void go()} onCancel={onClose}>
      <div className="space-y-2" data-testid="department-delete-dialog">
        <p>
          Connected to it: <b>{n(d.categoryCount, 'package')}</b>, <b>{n(d.workbookCount, 'master workbook')}</b>, <b>{n(d.vendorCount, 'vendor')}</b>, <b>{n(d.adminCount, 'administrator')}</b>. What should happen to them?
        </p>
        {option('keep', 'Keep them, delete only the department', [
          'They wait under “No department” in the Department box.',
          'Vendors can read their workbooks but not edit them.',
          'You can move them into another department at any time.',
          ...(d.adminCount ? ['The administrators can no longer sign in until you move them too.'] : []),
        ], 'border-sky-400 bg-sky-50')}
        {option('all', 'Delete everything', [
          'The department goes to Archived with all packages, workbooks, vendors and their entries.',
          'Its vendors and administrators can no longer sign in.',
          'In Archived you can restore it, or delete it permanently.',
        ], 'border-red-300 bg-red-50')}
        <ErrorNote message={error} />
      </div>
    </ConfirmDialog>
  );
}

/** Packages, vendors and administrators whose department was deleted: tick them and move them into a department. */
export function NoDepartmentCard({ departments, onMoved }: { departments: DepartmentRow[]; onMoved: () => Promise<void> }) {
  const load = useLoad(() => adminApi.listOrphans(), []);
  const [pkgs, setPkgs] = useState<Set<string>>(new Set());
  const [vens, setVens] = useState<Set<string>>(new Set());
  const [adms, setAdms] = useState<Set<string>>(new Set());
  const [target, setTarget] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  // The lists are read again only after the message closed: this card disappears once nothing is left in it.
  useAutoClose(note !== null, () => {
    setNote(null);
    setBusy(false);
    setPkgs(new Set());
    setVens(new Set());
    setAdms(new Set());
    load.reload();
    void onMoved();
  });
  const data = load.data;
  if (!data) return <ErrorNote message={load.error} />;
  const all = withLinked(data.packages, pkgs, vens);
  const added = all.packageIds.size - pkgs.size;
  const vendorName = new Map(data.vendors.map((v) => [v.id, v.code]));
  const inPackage = new Set(data.packages.flatMap((p) => p.vendorIds));
  const loose = data.vendors.filter((v) => !inPackage.has(v.id));
  const chosen = all.packageIds.size + all.vendorIds.size + adms.size;
  const everything = data.packages.length + data.vendors.length + data.admins.length;
  const flip = (set: Set<string>, id: string) => {
    const next = new Set(set);
    if (!next.delete(id)) next.add(id);
    return next;
  };
  /** Un-ticking a package also lets go of the ones that share its vendors. */
  const flipPackage = (id: string) => {
    if (!all.packageIds.has(id)) return setPkgs(flip(pkgs, id));
    const group = withLinked(data.packages, [id], []).packageIds;
    setPkgs(new Set([...pkgs].filter((p) => !group.has(p))));
  };
  async function move() {
    setBusy(true);
    setError(null);
    try {
      const r = await adminApi.moveOrphans({ departmentId: target, packageIds: [...all.packageIds], vendorIds: [...all.vendorIds], adminIds: [...adms] });
      setNote(`Moved to ${departments.find((d) => d.id === target)?.name}: ${n(r.packages, 'package')}, ${n(r.vendors, 'vendor')}, ${n(r.admins, 'administrator')}.${renamedText(r.renamed)}`);
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  }
  const box = 'flex cursor-pointer items-start gap-2 rounded-md border px-2 py-1.5 text-sm';
  const look = (on: boolean) => (on ? 'border-sky-400 bg-sky-50' : 'border-navy-200 bg-white hover:bg-navy-50');
  return (
    <div className="mb-3" data-testid="no-department">
      {note && <Finished testId="orphans-moved">{note}</Finished>}
      {everything > 0 && (
        <Card title="No department: move these into a department">
          <div className="space-y-2.5 p-3">
            <p className="text-xs text-navy-600">Their department was deleted. Until you move them, vendors can read these workbooks but not edit them. A vendor belongs to one department, so packages that share a vendor move together.</p>
            <div className="flex flex-wrap items-center gap-2">
              <Button size="sm" variant="secondary" icon={false} data-testid="orphans-all" onClick={() => {
                const on = chosen < everything;
                setPkgs(new Set(on ? data.packages.map((p) => p.id) : []));
                setVens(new Set(on ? data.vendors.map((v) => v.id) : []));
                setAdms(new Set(on ? data.admins.map((a) => a.id) : []));
              }}>
                {chosen < everything ? 'Select all' : 'Clear selection'}
              </Button>
              <select value={target} onChange={(e) => setTarget(e.target.value)} aria-label="Move to department" data-testid="orphans-target" className="h-8 rounded-md border border-navy-200 bg-white px-2 text-sm">
                <option value="">Move to department…</option>
                {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
              </select>
              <Button size="sm" icon={false} data-testid="orphans-move" disabled={!target || !chosen || busy} onClick={() => void move()}>{busy ? 'Moving…' : 'Move'}</Button>
              <span className="text-xs text-navy-600" data-testid="orphans-chosen">
                {n(all.packageIds.size, 'package')}, {n(all.vendorIds.size, 'vendor')}, {n(adms.size, 'administrator')} selected{added > 0 ? ` (${n(added, 'package')} added: shared vendors)` : ''}
              </span>
            </div>
            <ErrorNote message={error} />
            {data.packages.length > 0 && <h3 className="text-xs font-semibold text-navy-800">Packages</h3>}
            <div className="grid gap-1.5 sm:grid-cols-2 xl:grid-cols-3">
              {data.packages.map((p) => (
                <label key={p.id} className={`${box} ${look(all.packageIds.has(p.id))}`}>
                  <input type="checkbox" className="mt-1" checked={all.packageIds.has(p.id)} onChange={() => flipPackage(p.id)} data-testid={`orphan-package-${p.code}`} />
                  <span className="min-w-0"><span className="font-medium text-navy-900">{p.name}</span> <span className="font-mono text-xs text-navy-500">{p.code}</span>
                    <span className="block text-xs text-navy-600 [overflow-wrap:anywhere]">{n(p.workbookCount, 'master workbook')}{p.vendorIds.length ? ` · vendors: ${p.vendorIds.map((v) => vendorName.get(v) ?? '?').join(', ')}` : ' · no vendors'}</span></span>
                </label>
              ))}
            </div>
            {loose.length > 0 && <h3 className="text-xs font-semibold text-navy-800">Vendors without a package</h3>}
            <div className="flex flex-wrap gap-1.5">
              {loose.map((v) => (
                <label key={v.id} className={`${box} ${look(vens.has(v.id))}`}><input type="checkbox" className="mt-1" checked={vens.has(v.id)} onChange={() => setVens(flip(vens, v.id))} data-testid={`orphan-vendor-${v.code}`} />{v.name} ({v.code})</label>
              ))}
            </div>
            {data.admins.length > 0 && <h3 className="text-xs font-semibold text-navy-800">Administrators (cannot sign in; after moving, switch them on again under Administrators)</h3>}
            <div className="flex flex-wrap gap-1.5">
              {data.admins.map((a) => (
                <label key={a.id} className={`${box} ${look(adms.has(a.id))}`}><input type="checkbox" className="mt-1" checked={adms.has(a.id)} onChange={() => setAdms(flip(adms, a.id))} data-testid={`orphan-admin-${a.email}`} />{a.name} ({a.email})</label>
              ))}
            </div>
          </div>
        </Card>
      )}
    </div>
  );
}
