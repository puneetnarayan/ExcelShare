import { useEffect, useState } from 'react';
import { Badge, statusTone } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Spinner } from '@/components/ui/Spinner';
import { adminApi } from '@/lib/admin-api';
import { errorMessage } from '@/lib/use-load';
import type { AssignmentOverview } from '@shared/schemas/assignment';
import { Link } from 'react-router-dom';
import { ErrorNote, formatDate } from '../ui';
import { ReviewActions } from './ReviewActions';

const LABEL: Record<string, string> = { NOT_STARTED: 'Not started', IN_PROGRESS: 'In progress', SUBMITTED: 'Submitted', REOPENED: 'Reopened', ACCEPTED: 'Accepted', ACTIVE: 'Active', REVOKED: 'Revoked' };

/** Assign this master workbook to vendors (one independent workbook each) and follow every vendor's progress. */
export function AssignVendorsDialog({ workbookId, readOnly, onClose, onAssigned }: { workbookId: string; readOnly: boolean; onClose: () => void; onAssigned: (message: string) => void }) {
  const [data, setData] = useState<AssignmentOverview | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [filter, setFilter] = useState('');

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
      const r = await adminApi.assignVendors(workbookId, [...picked]);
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
      <div role="dialog" aria-modal="true" aria-label="Assign vendors" data-testid="assign-dialog" className="flex max-h-[90vh] w-full max-w-4xl flex-col rounded-lg bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-navy-100 px-5 py-3">
          <div>
            <h2 className="text-base font-semibold text-navy-900">Assign vendors</h2>
            {data && <p className="text-xs text-navy-500">Each vendor gets its own workbook, named {data.categoryCode}_&lt;vendor code&gt;. The category comes from this master workbook.</p>}
          </div>
          <button type="button" aria-label="Close" className="rounded px-2 py-0.5 text-xl leading-none text-navy-600 hover:bg-navy-50" onClick={onClose}>
            ×
          </button>
        </div>
        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-5 py-4">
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
                                <Link to={`/admin/vendor-workbooks/${a.vendorWorkbookId}`} data-testid={`open-${a.vendorCode}`} className="inline-flex h-7 items-center rounded-md border border-navy-200 px-2.5 text-xs font-medium text-navy-900 hover:bg-navy-50">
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
                          <label className="flex cursor-pointer items-center gap-2 rounded-md border border-navy-100 px-3 py-2 text-sm hover:bg-navy-50">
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
        <div className="flex items-center justify-between gap-2 border-t border-navy-100 px-5 py-3">
          <span className="text-xs text-navy-500">{readOnly ? 'This workbook is archived. Restore it to assign vendors.' : `${picked.size} selected`}</span>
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
