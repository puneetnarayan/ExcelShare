import { IconButton, RestoreIcon } from '@/components/ui/IconButton';
import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { DataTable } from '@/components/ui/DataTable';
import { PageHeader } from '@/components/ui/PageHeader';
import { adminApi } from '@/lib/admin-api';
import { errorMessage, useLoad } from '@/lib/use-load';
import { useDepartment } from './department';
import { ToastRegion, useToasts } from './editor/toasts';
import { ErrorNote } from './ui';

type Kind = 'workbook' | 'vendor' | 'category' | 'user' | 'department';
interface Item {
  kind: Kind;
  id: string;
  code: string;
  name: string;
  detail: string;
}
const KIND_LABEL: Record<Kind, string> = { workbook: 'master workbook', vendor: 'vendor', category: 'package', user: 'user', department: 'department' };
const WARNING: Record<Kind, string> = {
  workbook: 'This removes the master workbook, every vendor copy of it, everything the vendors entered, the assignments, the access list and the change history.',
  vendor: 'This removes the vendor, its workbooks and everything it entered, its assignments and its user accounts.',
  category: 'This removes the package, every master workbook in it, all vendor copies and everything the vendors entered, and the change history.',
  department: 'This removes the department with all its packages, master workbooks, vendors, their user accounts and everything they entered, its administrators and the change history.',
  user: 'This removes only this user account (the vendor and its workbooks stay). Nothing else is deleted.',
};

/** Archived items (workbooks, vendors, packages): restore them, or delete them permanently. */
export function LiveArchivedPage() {
  const workbooks = useLoad(() => adminApi.listMasterWorkbooks({ status: 'ARCHIVED' }), []);
  const vendors = useLoad(() => adminApi.listVendors(undefined, 'ARCHIVED'), []);
  const categories = useLoad(() => adminApi.listCategories(), []);
  const users = useLoad(() => adminApi.archivedUsers(), []);
  const dept = useDepartment();
  const [params] = useSearchParams();
  const type = params.get('type') ?? 'all';
  const [query, setQuery] = useState('');
  const [purging, setPurging] = useState<Item | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { toasts, push, dismiss } = useToasts();

  const reloadAll = () => {
    workbooks.reload();
    vendors.reload();
    categories.reload();
    users.reload();
    void dept.reload();
  };

  const wb: Item[] = (workbooks.data?.workbooks ?? []).filter((w) => w.status === 'ARCHIVED').map((w) => ({ kind: 'workbook', id: w.id, code: w.code, name: w.name, detail: `${w.categoryName} · ${w.sheetCount} sheet${w.sheetCount === 1 ? '' : 's'}` }));
  const vn: Item[] = (vendors.data?.vendors ?? []).filter((v) => v.status === 'ARCHIVED').map((v) => ({ kind: 'vendor', id: v.id, code: v.code, name: v.name, detail: v.contactEmail ?? '' }));
  const pk: Item[] = (categories.data?.categories ?? []).filter((c) => c.status === 'ARCHIVED').map((c) => ({ kind: 'category', id: c.id, code: c.code, name: c.name, detail: `${c.workbookCount} workbook${c.workbookCount === 1 ? '' : 's'}` }));

  const us: Item[] = (users.data?.users ?? []).map((u) => ({ kind: 'user', id: u.id, code: u.email, name: u.displayName, detail: u.vendorName ? `${u.vendorName} (${u.vendorCode})` : '' }));
  const dp: Item[] = (dept.isSuper ? dept.departments : []).filter((d) => d.status === 'ARCHIVED').map((d) => ({ kind: 'department', id: d.id, code: d.code, name: d.name, detail: `${d.categoryCount} packages · ${d.workbookCount} master workbooks · ${d.vendorCount} vendors` }));
  const q = query.trim().toLowerCase();
  const pick = (items: Item[]) => (q ? items.filter((i) => `${i.name} ${i.code} ${i.detail}`.toLowerCase().includes(q)) : items);
  const show = (k: string) => type === 'all' || type === k;

  async function restore(i: Item) {
    setError(null);
    try {
      if (i.kind === 'workbook') await adminApi.updateWorkbook(i.id, { archived: false });
      else if (i.kind === 'vendor') await adminApi.updateVendor(i.id, { status: 'ACTIVE' });
      else if (i.kind === 'department') await adminApi.updateDepartment(i.id, { status: 'ACTIVE' });
      else if (i.kind === 'user') await adminApi.updateUser(i.id, { isActive: true });
      else await adminApi.updateCategory(i.id, { status: 'ACTIVE' });
      push('success', `“${i.name}” restored.`);
      reloadAll();
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  return (
    <>
      <PageHeader title="Archived" description="Items you deleted from the lists wait here. Restore them, or delete them permanently." />
      <ErrorNote message={error ?? workbooks.error ?? vendors.error ?? categories.error} />
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search archived items" aria-label="Search archived items" data-testid="archived-search" className="h-8 w-64 rounded-md border border-navy-200 px-2 text-sm" />
        <span className="text-xs text-navy-500">Choose Packages, Vendors, Master workbooks, Users or Departments under Archived in the left menu.</span>
      </div>
      {show('package') && <Section title="Packages" items={pick(pk)} loading={categories.loading} onRestore={restore} onPurge={setPurging} />}
      {show('vendor') && <Section title="Vendors" items={pick(vn)} loading={vendors.loading} onRestore={restore} onPurge={setPurging} />}
      {show('workbook') && <Section title="Master workbooks" items={pick(wb)} loading={workbooks.loading} onRestore={restore} onPurge={setPurging} />}
      {show('user') && <Section title="Users" items={pick(us)} loading={users.loading} onRestore={restore} onPurge={setPurging} />}
      {show('department') && dept.isSuper && <Section title="Departments" items={pick(dp)} loading={false} onRestore={restore} onPurge={setPurging} />}
      {purging && (
        <PurgeDialog
          item={purging}
          onCancel={() => setPurging(null)}
          onDone={() => {
            push('success', `“${purging.name}” was deleted permanently.`);
            setPurging(null);
            reloadAll();
          }}
        />
      )}
      <ToastRegion toasts={toasts} onDismiss={dismiss} />
    </>
  );
}

function Section({ title, items, loading, onRestore, onPurge }: { title: string; items: Item[]; loading: boolean; onRestore: (i: Item) => void; onPurge: (i: Item) => void }) {
  return (
    <section className="mb-5" aria-label={title} data-testid={`archived-${title.toLowerCase().replace(/ /g, '-')}`}>
      <h2 className="mb-1.5 flex items-center gap-2 text-sm font-semibold text-navy-900">
        {title} <Badge tone="neutral">{String(items.length)}</Badge>
      </h2>
      <Card>
        <DataTable
          rows={items}
          rowKey={(i) => i.id}
          empty={loading ? 'Loading…' : `No archived ${title.toLowerCase()}.`}
          columns={[
            {
              header: 'Name', sort: (i) => i.name,
              cell: (i) => (
                <div>
                  <span className="font-medium text-navy-900">{i.name}</span>
                  <p className="font-mono text-xs text-navy-500">{i.code}</p>
                </div>
              ),
            },
            { header: 'Details', sort: (i) => i.detail, cell: (i) => <span className="text-xs text-navy-600">{i.detail || '—'}</span> },
            {
              header: 'Actions', sortable: false,
              cell: (i) => (
                <div className="flex gap-1">
                  <IconButton label="Restore" testId={`restore-${i.code}`} onClick={() => onRestore(i)}>
                    <RestoreIcon />
                  </IconButton>
                  <button
                    type="button"
                    title={`Delete ${i.code} permanently`}
                    aria-label={`Delete ${i.code} permanently`}
                    data-testid={`purge-${i.code}`}
                    onClick={() => onPurge(i)}
                    className="btn btn-danger h-7 w-7"
                  >
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14M10 10l4 6M14 10l-4 6" />
                    </svg>
                  </button>
                </div>
              ),
            },
          ]}
        />
      </Card>
    </section>
  );
}

/** Permanent delete: the Admin has to type the item's code, because this cannot be undone. */
function PurgeDialog({ item, onCancel, onDone }: { item: Item; onCancel: () => void; onDone: () => void }) {
  const [typed, setTyped] = useState('');
  const [left, setLeft] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    input.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onCancel();
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onCancel]);
  const ok = typed.trim().toLowerCase() === item.code.toLowerCase();
  async function go() {
    setBusy(true);
    setError(null);
    try {
      if (item.kind === 'workbook') await adminApi.purgeWorkbook(item.id, typed);
      else if (item.kind === 'vendor') await adminApi.purgeVendor(item.id, typed);
      else if (item.kind === 'user') await adminApi.purgeUser(item.id, typed);
      else if (item.kind === 'department') {
        // A large department is deleted in several steps.
        for (;;) {
          const r = await adminApi.purgeDepartment(item.id, typed);
          if (r.done) break;
          setLeft(r.left);
        }
      }
      else await adminApi.purgeCategory(item.id, typed);
      onDone();
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  }
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-navy-900/40 p-4" role="presentation" onMouseDown={(e) => e.target === e.currentTarget && onCancel()}>
      <div role="alertdialog" aria-modal="true" aria-labelledby="purge-title" className="w-full max-w-md rounded-lg bg-white p-3 shadow-xl" data-testid="purge-dialog">
        <h2 id="purge-title" className="text-base font-semibold text-red-800">
          Delete {KIND_LABEL[item.kind]} “{item.name}” permanently?
        </h2>
        <p className="mt-2 text-sm text-navy-700">{WARNING[item.kind]} This cannot be undone.</p>
        <label className="mt-3 block text-sm text-navy-700">
          Type <span className="font-mono font-semibold">{item.code}</span> ({item.kind === 'user' ? 'the e-mail' : 'the code'}) to confirm
          <input ref={input} value={typed} onChange={(e) => setTyped(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && ok && !busy && void go()} data-testid="purge-confirm" className="mt-1 h-8 w-full rounded-md border border-navy-200 px-2 font-mono text-sm" autoComplete="off" />
        </label>
        <ErrorNote message={error} />
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="secondary" onClick={onCancel}>
            Cancel
          </Button>
          <Button variant="danger" data-testid="purge-submit" disabled={!ok || busy} onClick={() => void go()}>
            {busy ? (left === null ? 'Deleting…' : `Deleting… ${left} left`) : 'Delete permanently'}
          </Button>
        </div>
      </div>
    </div>
  );
}
