import { useEffect, useState } from 'react';
import { Badge, statusTone } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { fieldText } from '@/lib/table-filter';
import { useTable } from '@/components/ui/use-table';
import { Spinner } from '@/components/ui/Spinner';
import { adminApi } from '@/lib/admin-api';
import { errorMessage } from '@/lib/use-load';
import { CHANGE_COLOUR_CHOICES, DEFAULT_VENDOR_CHANGE_COLOUR, type AssignableUser, type AssignableVendor, type AssignmentOverview } from '@shared/schemas/assignment';
import { Link } from '@/components/ui/AppLink';
import { ErrorNote, formatDate } from '../ui';
import { ReviewActions } from './ReviewActions';
import { parseEmailList } from '@shared/emails';

const LABEL: Record<string, string> = { NOT_STARTED: 'Not started', IN_PROGRESS: 'In progress', SUBMITTED: 'Submitted', REOPENED: 'Reopened', ACCEPTED: 'Accepted', ACTIVE: 'Active', REVOKED: 'Revoked' };

type Assigned = AssignmentOverview['assignments'][number];
const submissionText = (a: Assigned) => (a.submission ? `Round ${a.submission.round}: ${LABEL[a.submission.status] ?? a.submission.status} · ${formatDate(a.submission.submittedAt)}` : 'Not submitted');

/** Assign this master workbook to vendors (one independent workbook each) and follow every vendor's progress. */
export function AssignVendorsDialog({ workbookId, readOnly, onClose, onAssigned }: { workbookId: string; readOnly: boolean; onClose: () => void; onAssigned: (message: string) => void }) {
  const [data, setData] = useState<AssignmentOverview | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [filter, setFilter] = useState('');
  const [colour, setColour] = useState<string>(DEFAULT_VENDOR_CHANGE_COLOUR);

  const t = useTable<Assigned>('assignments', data?.assignments ?? [], [
    { head: 'Vendor', sort: (a) => a.vendorName },
    { head: 'Vendor workbook', sort: (a) => a.fileName },
    { head: 'People who can open it', sort: (a) => a.users.map((u) => u.email).join(', '), text: (a) => a.users.map((u) => u.email).join(', ') || 'Nobody yet' },
    { head: 'E-mail To / Cc', sort: (a) => [a.vendorContactEmail, ...a.ccEmails].filter(Boolean).join(', ') },
    { head: 'Assignment', sort: (a) => LABEL[a.assignmentStatus] ?? a.assignmentStatus },
    { head: 'Workbook status', sort: (a) => LABEL[a.workbookStatus] ?? a.workbookStatus },
    { head: 'Submission', sort: submissionText },
    { head: 'Last activity', sort: (a) => a.lastActivityAt, text: (a) => fieldText(a.lastActivityAt) || '—' },
  ]);
  const load = () =>
    adminApi
      .getAssignments(workbookId)
      .then((d) => {
        setData(d);
        setError(null);
      })
      .catch((e: unknown) => setError(errorMessage(e)));
  useEffect(() => {
    void load();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workbookId]);

  const [flash, setFlash] = useState<string | null>(null);
  /** Per vendor, the users to show: every user when the vendor matches the search, otherwise only the users whose e-mail or name matches. */
  const groups = (() => {
    const t = filter.trim().toLowerCase();
    const out: { vendor: AssignableVendor; users: AssignableUser[] }[] = [];
    for (const v of data?.vendors ?? []) {
      const vendorHit = !t || `${v.code} ${v.name}`.toLowerCase().includes(t);
      const users = vendorHit ? v.users : v.users.filter((u) => `${u.email} ${u.displayName}`.toLowerCase().includes(t));
      if (vendorHit || users.length) out.push({ vendor: v, users });
    }
    return out;
  })();
  /** user id -> true when this user already may open this workbook. */
  const hasAccess = new Set((data?.assignments ?? []).flatMap((a) => a.users.map((u) => u.id)));
  const vendorOfUser = new Map((data?.vendors ?? []).flatMap((v) => v.users.map((u) => [u.id, v.id] as const)));
  const selectable = (u: AssignableUser) => u.isActive && !hasAccess.has(u.id);
  const toggle = (id: string) =>
    setPicked((p) => {
      const n = new Set(p);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const toggleMany = (users: AssignableUser[], on: boolean) =>
    setPicked((p) => {
      const n = new Set(p);
      for (const u of users.filter(selectable)) {
        if (on) n.add(u.id);
        else n.delete(u.id);
      }
      return n;
    });

  async function setPeople({ assignmentId, vendorName }: Assigned, userIds: string[]) {
    setError(null);
    try {
      const r = await adminApi.setAssignmentUsers(assignmentId, userIds);
      setFlash(r.assignmentStatus === 'REVOKED' ? `${vendorName} is no longer assigned. The workbook and its entries are kept; choose a person below to assign it again.` : 'Access updated');
      await load();
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  async function assign() {
    setBusy(true);
    try {
      const userIds = [...picked];
      const vendorIds = [...new Set(userIds.map((u) => vendorOfUser.get(u)).filter((v): v is string => !!v))];
      const r = await adminApi.assignVendors(workbookId, vendorIds, colour, userIds);
      setData(r);
      setPicked(new Set());
      setError(null);
      const created = r.results.filter((x) => x.outcome !== 'unchanged');
      onAssigned(
        `${userIds.length} ${userIds.length === 1 ? 'person' : 'people'} can now open ${r.results.map((x) => x.workbookCode).join(', ')}${created.length ? ` (${created.length} new workbook${created.length === 1 ? '' : 's'} created)` : ''}`,
      );
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-navy-900/40 p-4" role="presentation" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" aria-label="Assign vendors" data-testid="assign-dialog" className="flex max-h-[90vh] w-full max-w-6xl flex-col rounded-lg bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-navy-100 px-3 py-1.5">
          <div>
            <h2 className="text-base font-semibold text-navy-900">Assign vendors</h2>
            {data && <p className="text-xs text-navy-500">Pick the people (e-mails) who get this workbook; use Remove next to an e-mail to take their access away; removing the last person un-assigns the vendor. Each vendor has one workbook, named {data.categoryCode}_&lt;vendor code&gt;, and only the people you allot can open it.</p>}
          </div>
          <button type="button" aria-label="Close" className="rounded px-2 py-0.5 text-xl leading-none text-navy-600 hover:bg-orange-100" onClick={onClose}>
            ×
          </button>
        </div>
        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-3 py-4">
          <ErrorNote message={error} />
          {!data && !error && <Spinner label="Loading vendors" />}
          {data && (
            <>
              <section aria-label="Assigned vendors">
                <h3 className="mb-2 text-sm font-semibold text-navy-900">Assigned vendors ({data.assignments.length})</h3>
                {flash && <p role="status" className="mb-2 text-xs text-emerald-700">{flash}</p>}
                {data.assignments.length === 0 ? (
                  <p className="text-sm text-navy-500">No vendor has this workbook yet.</p>
                ) : (
                  <div className="overflow-x-auto rounded-md border border-navy-100">
                    {t.bar}
                    <table className="w-full text-left text-sm" data-testid="assignment-table">
                      <thead className="bg-navy-50 text-xs uppercase text-navy-500">
                        <tr>
                          {['Vendor', 'Vendor workbook', 'People who can open it', 'E-mail To / Cc', 'Assignment', 'Workbook status', 'Submission', 'Last activity'].map((h) => t.th(h, 'px-3 py-2'))}
                          <th className="px-3 py-2">Actions</th>
                        </tr>
                      </thead>
                      <tbody>
                        {t.empty(9, '')}
                        {t.items.map((g) => g.kind === 'group' ? t.headerRow(g, 9) : ((a) => (
                          <tr key={a.assignmentId} className="border-t border-navy-100" data-testid={`assignment-${a.vendorCode}`}>
                            <td className="px-3 py-2">
                              <span className="font-medium text-navy-900">{a.vendorName}</span> <span className="font-mono text-xs text-navy-500">{a.vendorCode}</span>
                            </td>
                            <td className="px-3 py-2 font-mono text-xs">{a.fileName}</td>
                            <td className="px-3 py-2">
                              <PeopleCell
                                row={a}
                                vendorUsers={(data.vendors.find((v) => v.id === a.vendorId)?.users ?? []).filter((u) => u.isActive)}
                                disabled={readOnly}
                                onChange={(ids) => void setPeople(a, ids)}
                              />
                            </td>
                            <td className="px-3 py-2">
                              <CcCell assignmentId={a.assignmentId} to={a.vendorContactEmail} initial={a.ccEmails} disabled={readOnly} />
                            </td>
                            <td className="px-3 py-2">
                              <Badge tone={statusTone(a.assignmentStatus)}>{LABEL[a.assignmentStatus] ?? a.assignmentStatus}</Badge>
                            </td>
                            <td className="px-3 py-2">
                              <Badge tone={statusTone(a.workbookStatus)}>{LABEL[a.workbookStatus] ?? a.workbookStatus}</Badge>
                            </td>
                            <td className="px-3 py-2 text-xs text-navy-600">
                              {submissionText(a)}
                            </td>
                            <td className="px-3 py-2 text-xs text-navy-600">{a.lastActivityAt ? formatDate(a.lastActivityAt) : '—'}</td>
                            <td className="px-3 py-2">
                              <div className="flex flex-wrap items-center gap-1">
                                <Link to={`/admin/vendor-workbooks/${a.vendorWorkbookId}`} data-testid={`open-${a.vendorCode}`} data-plain className="btn btn-secondary h-6 px-2 text-xs">
                                  Open
                                </Link>
                                {!readOnly && (
                                  <ReviewActions
                                    workbookId={a.vendorWorkbookId}
                                    status={a.workbookStatus}
                                    onDone={(m) => {
                                      void load();
                                      onAssigned(m);
                                    }}
                                  />
                                )}
                              </div>
                            </td>
                          </tr>
                        ))(g.row))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>

              {!readOnly && (
                <section aria-label="Select people">
                  <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold text-navy-900">Choose who gets this workbook</h3>
                    <input
                      aria-label="Search vendors or e-mails"
                      value={filter}
                      onChange={(e) => setFilter(e.target.value)}
                      placeholder="Search a vendor (e.g. ABB) or an e-mail"
                      className="h-8 w-72 rounded-md border border-navy-200 px-2 text-sm"
                    />
                  </div>
                  {groups.length === 0 ? (
                    <p className="text-sm text-navy-500">{filter ? 'No vendor or e-mail matches.' : 'There are no active vendors in this department yet.'}</p>
                  ) : (
                    <ul className="space-y-2" data-testid="vendor-choices">
                      {groups.map(({ vendor: v, users }) => {
                        const pickable = users.filter(selectable);
                        const allOn = pickable.length > 0 && pickable.every((u) => picked.has(u.id));
                        return (
                          <li key={v.id} className="rounded-md border border-navy-100" data-testid={`vendor-group-${v.code}`}>
                            <div className="flex items-center justify-between gap-2 bg-navy-50 px-3 py-1.5 text-sm">
                              <span>
                                <span className="font-medium text-navy-900">{v.name}</span> <span className="font-mono text-xs text-navy-500">{v.code}</span>
                                <span className="ml-2 text-xs text-navy-500">{v.users.length} user{v.users.length === 1 ? '' : 's'}</span>
                              </span>
                              {pickable.length > 1 && (
                                <label className="flex cursor-pointer items-center gap-1 text-xs text-navy-700">
                                  <input type="checkbox" checked={allOn} onChange={() => toggleMany(users, !allOn)} data-testid={`pick-all-${v.code}`} />
                                  Select all {pickable.length}
                                </label>
                              )}
                            </div>
                            {v.users.length === 0 ? (
                              <p className="px-3 py-2 text-xs text-amber-800">No user accounts yet. Add one on the vendor’s page (Vendors tab), then allot the workbook.</p>
                            ) : (
                              <ul className="divide-y divide-navy-100">
                                {users.map((u) => (
                                  <li key={u.id}>
                                    <label className={`flex items-center gap-2 px-3 py-1.5 text-sm ${selectable(u) ? 'cursor-pointer hover:bg-orange-100' : 'opacity-60'}`}>
                                      <input type="checkbox" checked={picked.has(u.id) || hasAccess.has(u.id)} disabled={!selectable(u)} onChange={() => toggle(u.id)} data-testid={`pick-user-${u.email}`} />
                                      <span className="font-medium text-navy-900">{u.email}</span>
                                      <span className="text-navy-500">{u.displayName}</span>
                                      {hasAccess.has(u.id) && <span className="text-xs text-emerald-700">already has access</span>}
                                      {!u.isActive && <span className="text-xs text-red-700">deactivated</span>}
                                    </label>
                                  </li>
                                ))}
                              </ul>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </section>
              )}
            </>
          )}
        </div>
        <div className="flex items-center justify-between gap-2 border-t border-navy-100 px-3 py-1.5">
          {readOnly ? (
            <span className="text-xs text-navy-500">This workbook is archived. Restore it to assign vendors.</span>
          ) : (
            <div className="flex flex-wrap items-center gap-2 text-xs text-navy-600">
              <span>{picked.size} {picked.size === 1 ? 'person' : 'people'} selected</span>
              <label className="flex items-center gap-1" title="Colour of the cells these vendors change later. It is fixed when a file is first allotted to a vendor.">
                Vendor change colour
                <select data-testid="change-colour" className="rounded border border-navy-200 bg-white px-1 py-0.5" value={colour} onChange={(e) => setColour(e.target.value)}>
                  {CHANGE_COLOUR_CHOICES.map((c) => (
                    <option key={c.hex} value={c.hex}>
                      {c.name}
                    </option>
                  ))}
                </select>
                <span aria-hidden="true" className="inline-block h-4 w-4 rounded border border-navy-300" style={{ background: colour }} />
              </label>
            </div>
          )}
          <div className="flex gap-2">
            <Button variant="secondary" onClick={onClose}>
              Close
            </Button>
            {!readOnly && (
              <Button data-testid="assign-submit" disabled={busy || picked.size === 0} onClick={() => void assign()}>
                {busy ? 'Assigning…' : picked.size ? `Assign to ${picked.size} ${picked.size === 1 ? 'person' : 'people'}` : 'Assign'}
              </Button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

/** To = the vendor's configured e-mail (set on the vendor); Cc = any number of addresses, comma-separated. */
function CcCell({ assignmentId, to, initial, disabled }: { assignmentId: string; to: string | null; initial: string[]; disabled?: boolean }) {
  const [text, setText] = useState(initial.join(', '));
  const [saved, setSaved] = useState(initial.join(', '));
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  async function save() {
    const { emails, invalid } = parseEmailList(text);
    if (invalid.length) return setMsg({ ok: false, text: `Not an e-mail address: ${invalid.join(', ')}` });
    setBusy(true);
    try {
      const r = await adminApi.setAssignmentCc(assignmentId, emails);
      const joined = r.ccEmails.join(', ');
      setText(joined);
      setSaved(joined);
      setMsg({ ok: true, text: 'Saved' });
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : 'Could not save' });
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="min-w-56 space-y-1 text-xs" data-testid={`cc-${assignmentId}`}>
      <p>
        <span className="text-navy-500">To:</span> {to ?? <span className="text-amber-800">no vendor e-mail set (Vendors tab)</span>}
      </p>
      <div className="flex items-center gap-1">
        <span className="text-navy-500">Cc:</span>
        <input
          aria-label="Cc e-mail addresses, separated by commas"
          data-testid="cc-input"
          className="h-6 min-w-0 flex-1 rounded border border-navy-200 px-1.5"
          placeholder="a@x.com, b@y.com"
          value={text}
          disabled={disabled || busy}
          onChange={(e) => {
            setText(e.target.value);
            setMsg(null);
          }}
          onKeyDown={(e) => e.key === 'Enter' && void save()}
        />
        <Button size="sm" variant="secondary" data-testid="cc-save" disabled={disabled || busy || text === saved} onClick={() => void save()}>
          Save
        </Button>
      </div>
      {msg && (
        <p role="status" className={msg.ok ? 'text-emerald-700' : 'text-red-700'}>
          {msg.text}
        </p>
      )}
    </div>
  );
}

/** Who can open one vendor workbook: their e-mails, each removable, and a list to add another person of the same vendor. */
function PeopleCell({ row, vendorUsers, disabled, onChange }: { row: AssignmentOverview['assignments'][number]; vendorUsers: AssignableUser[]; disabled: boolean; onChange: (userIds: string[]) => void }) {
  const ids = row.users.map((u) => u.id);
  const addable = vendorUsers.filter((u) => !ids.includes(u.id));
  return (
    <div className="min-w-56 space-y-1 text-xs" data-testid={`people-${row.vendorCode}`}>
      {row.users.length === 0 ? (
        <p className="text-amber-800">Nobody yet: no vendor user can open this workbook.</p>
      ) : (
        <ul className="space-y-0.5">
          {row.users.map((u) => (
            <li key={u.id} className="flex items-center justify-between gap-2">
              <span title={u.displayName}>{u.email}</span>
              {!disabled && (
                <button type="button" aria-label={`Remove access for ${u.email}`} data-testid={`remove-${u.email}`} className="rounded border border-red-200 px-1.5 text-red-700 hover:bg-red-50" onClick={() => onChange(ids.filter((x) => x !== u.id))}>
                  Remove
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {!disabled && addable.length > 0 && (
        <select
          aria-label={`Add a person of ${row.vendorCode}`}
          className="h-6 w-full rounded border border-navy-200 bg-white px-1"
          value=""
          onChange={(e) => e.target.value && onChange([...ids, e.target.value])}
        >
          <option value="">+ Add a person…</option>
          {addable.map((u) => (
            <option key={u.id} value={u.id}>
              {u.email}
            </option>
          ))}
        </select>
      )}
    </div>
  );
}
