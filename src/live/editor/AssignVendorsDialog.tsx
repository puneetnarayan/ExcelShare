import { useEffect, useState } from 'react';
import { Badge, statusTone } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Spinner } from '@/components/ui/Spinner';
import { adminApi } from '@/lib/admin-api';
import { errorMessage } from '@/lib/use-load';
import { CHANGE_COLOUR_CHOICES, DEFAULT_VENDOR_CHANGE_COLOUR, type AssignmentOverview } from '@shared/schemas/assignment';
import { Link } from '@/components/ui/AppLink';
import { ErrorNote, formatDate } from '../ui';
import { ReviewActions } from './ReviewActions';
import { parseEmailList } from '@shared/emails';

const LABEL: Record<string, string> = { NOT_STARTED: 'Not started', IN_PROGRESS: 'In progress', SUBMITTED: 'Submitted', REOPENED: 'Reopened', ACCEPTED: 'Accepted', ACTIVE: 'Active', REVOKED: 'Revoked' };

/** Assign this master workbook to vendors (one independent workbook each) and follow every vendor's progress. */
export function AssignVendorsDialog({ workbookId, readOnly, onClose, onAssigned }: { workbookId: string; readOnly: boolean; onClose: () => void; onAssigned: (message: string) => void }) {
  const [data, setData] = useState<AssignmentOverview | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [filter, setFilter] = useState('');
  const [colour, setColour] = useState<string>(DEFAULT_VENDOR_CHANGE_COLOUR);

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

  const free = (data?.vendors ?? []).filter((v) => !v.assigned && `${v.code} ${v.name}`.toLowerCase().includes(filter.toLowerCase()));
  const toggle = (id: string) =>
    setPicked((p) => {
      const n = new Set(p);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  async function assign() {
    setBusy(true);
    try {
      const r = await adminApi.assignVendors(workbookId, [...picked], colour);
      setData(r);
      setPicked(new Set());
      setError(null);
      const created = r.results.filter((x) => x.outcome !== 'unchanged');
      onAssigned(`${created.length} vendor workbook${created.length === 1 ? '' : 's'} created: ${created.map((x) => x.workbookCode).join(', ')}`);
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
            {data && <p className="text-xs text-navy-500">Each vendor gets its own workbook, named {data.categoryCode}_&lt;vendor code&gt;. The category comes from this master workbook.</p>}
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
                {data.assignments.length === 0 ? (
                  <p className="text-sm text-navy-500">No vendor has this workbook yet.</p>
                ) : (
                  <div className="overflow-x-auto rounded-md border border-navy-100">
                    <table className="w-full text-left text-sm" data-testid="assignment-table">
                      <thead className="bg-navy-50 text-xs uppercase text-navy-500">
                        <tr>
                          <th className="px-3 py-2">Vendor</th>
                          <th className="px-3 py-2">Vendor workbook</th>
                          <th className="px-3 py-2">E-mail To / Cc</th>
                          <th className="px-3 py-2">Assignment</th>
                          <th className="px-3 py-2">Workbook status</th>
                          <th className="px-3 py-2">Submission</th>
                          <th className="px-3 py-2">Last activity</th>
                          <th className="px-3 py-2">Actions</th>
                        </tr>
                      </thead>
                      <tbody>
                        {data.assignments.map((a) => (
                          <tr key={a.assignmentId} className="border-t border-navy-100" data-testid={`assignment-${a.vendorCode}`}>
                            <td className="px-3 py-2">
                              <span className="font-medium text-navy-900">{a.vendorName}</span> <span className="font-mono text-xs text-navy-500">{a.vendorCode}</span>
                            </td>
                            <td className="px-3 py-2 font-mono text-xs">{a.fileName}</td>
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
                              {a.submission ? `Round ${a.submission.round}: ${LABEL[a.submission.status] ?? a.submission.status} · ${formatDate(a.submission.submittedAt)}` : 'Not submitted'}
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
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>

              {!readOnly && (
                <section aria-label="Select vendors">
                  <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold text-navy-900">Active vendors not yet assigned ({free.length})</h3>
                    <input
                      aria-label="Filter vendors"
                      value={filter}
                      onChange={(e) => setFilter(e.target.value)}
                      placeholder="Filter by name or code"
                      className="h-8 rounded-md border border-navy-200 px-2 text-sm"
                    />
                  </div>
                  {free.length === 0 ? (
                    <p className="text-sm text-navy-500">{filter ? 'No vendor matches.' : 'Every active vendor already has this workbook.'}</p>
                  ) : (
                    <ul className="grid gap-1 sm:grid-cols-2" data-testid="vendor-choices">
                      {free.map((v) => (
                        <li key={v.id}>
                          <label className="flex cursor-pointer items-center gap-2 rounded-md border border-navy-100 px-3 py-2 text-sm hover:bg-orange-100">
                            <input type="checkbox" checked={picked.has(v.id)} onChange={() => toggle(v.id)} data-testid={`pick-${v.code}`} />
                            <span className="font-medium text-navy-900">{v.name}</span>
                            <span className="font-mono text-xs text-navy-500">{v.code}</span>
                          </label>
                        </li>
                      ))}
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
              <span>{picked.size} selected</span>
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
                {busy ? 'Creating workbooks…' : `Assign ${picked.size || ''} vendor${picked.size === 1 ? '' : 's'}`.replace('  ', ' ')}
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
