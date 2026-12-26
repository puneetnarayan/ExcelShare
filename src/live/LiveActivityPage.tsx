import { HistoryIcon, IconButton, SaveIcon } from '@/components/ui/IconButton';
import { useState } from 'react';
import { Link } from '@/components/ui/AppLink';
import { Badge, statusTone } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { PageHeader } from '@/components/ui/PageHeader';
import { Spinner } from '@/components/ui/Spinner';
import { adminApi, type ActivityItem } from '@/lib/admin-api';
import { errorMessage, useLoad } from '@/lib/use-load';
import { ErrorNote, SelectField, formatDate } from './ui';
import { fieldText } from '@/lib/table-filter';
import { useTable, type TableField } from '@/components/ui/use-table';

const STATUS_LABEL: Record<string, string> = { NOT_STARTED: 'Not started', IN_PROGRESS: 'In progress', SUBMITTED: 'Submitted', REOPENED: 'Changes requested', ACCEPTED: 'Approved' };

export function formatSeconds(total: number): string {
  if (total <= 0) return '0s';
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}h ${String(m).padStart(2, '0')}m`;
  if (m > 0) return `${m}m ${String(s).padStart(2, '0')}s`;
  return `${s}s`;
}

function ReminderCell({ item, onSaved }: { item: ActivityItem; onSaved: () => void }) {
  const [enabled, setEnabled] = useState(item.reminder?.enabled ?? false);
  const [days, setDays] = useState(String(item.reminder?.days ?? 7));
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const n = Number(days);
  const valid = Number.isInteger(n) && n >= 1 && n <= 365;
  const dirty = enabled !== (item.reminder?.enabled ?? false) || (item.reminder ? n !== item.reminder.days : enabled);
  async function save() {
    setBusy(true);
    setMsg(null);
    try {
      await adminApi.setReminder(item.vendorWorkbookId, { enabled, days: n });
      setMsg('Saved');
      onSaved();
    } catch (e) {
      setMsg(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="flex flex-wrap items-center gap-2" data-testid={`reminder-${item.code}`}>
      <label className="inline-flex items-center gap-1.5 text-xs">
        <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} aria-label={`Remind about ${item.code}`} />
        after
      </label>
      <input
        type="number"
        min={1}
        max={365}
        value={days}
        onChange={(e) => setDays(e.target.value)}
        className="h-7 w-16 rounded border border-navy-200 px-1.5 text-sm"
        aria-label={`Reminder days for ${item.code}`}
        disabled={!enabled}
      />
      <span className="text-xs text-navy-600">days</span>
      <IconButton label="Save reminder" disabled={busy || !valid || !dirty} onClick={() => void save()} testId={`reminder-save-${item.code}`}>
        <SaveIcon />
      </IconButton>
      {msg && <span className={`text-xs ${msg === 'Saved' ? 'text-emerald-700' : 'text-red-700'}`}>{msg}</span>}
    </div>
  );
}

function History({ id }: { id: string }) {
  const h = useLoad(() => adminApi.activityHistory(id), [id]);
  const ended = (v: { open: boolean; closeReason: string | null }) => (v.open ? '—' : v.closeReason === 'TIMEOUT' ? 'Timed out (last activity)' : 'Closed by vendor');
  const t = useTable('activity-sessions', h.data?.visits ?? [], [
    { head: 'Opened', sort: (v) => v.openedAt },
    { head: 'Closed', sort: (v) => (v.open ? 'Open now' : v.closedAt) },
    { head: 'Time worked', sort: (v) => v.activeSeconds, text: (v) => formatSeconds(v.activeSeconds) },
    { head: 'How it ended', sort: ended },
  ]);
  if (h.loading && !h.data) return <Spinner label="Loading history" />;
  if (h.error) return <ErrorNote message={h.error} />;
  const d = h.data!;
  return (
    <div className="grid gap-3 lg:grid-cols-2" data-testid="activity-history">
      <div>
        <h3 className="mb-1 text-xs font-semibold uppercase text-navy-600">Sessions (newest first)</h3>
        {d.visits.length === 0 ? (
          <p className="text-sm text-navy-500">This vendor has not opened the workbook yet.</p>
        ) : (
          <>
          {t.bar}
          <table className="w-full text-left text-xs">
            <thead className="text-navy-600">
              <tr>
                {t.th('Opened', 'py-1 pr-3', undefined, { plain: true })}
                {t.th('Closed', 'py-1 pr-3', undefined, { plain: true })}
                {t.th('Time worked', 'py-1 pr-3', undefined, { plain: true })}
                {t.th('How it ended', 'py-1', undefined, { plain: true })}
              </tr>
            </thead>
            <tbody>
              {t.empty(4, '')}
              {t.items.map((g) => g.kind === 'group' ? t.headerRow(g, 4) : ((v) => (
                <tr key={v.id} className="border-t border-navy-100">
                  <td className="py-1 pr-3">{formatDate(v.openedAt)}</td>
                  <td className="py-1 pr-3">{v.open ? <Badge tone="info">Open now</Badge> : formatDate(v.closedAt)}</td>
                  <td className="py-1 pr-3">{formatSeconds(v.activeSeconds)}</td>
                  <td className="py-1">{ended(v)}</td>
                </tr>
              ))(g.row))}
            </tbody>
          </table>
          </>
        )}
        {d.submissions.length > 0 && (
          <>
            <h3 className="mb-1 mt-3 text-xs font-semibold uppercase text-navy-600">Submissions</h3>
            <ul className="text-xs">
              {d.submissions.map((s) => (
                <li key={s.round}>
                  Round {s.round}: {STATUS_LABEL[s.status] ?? s.status} · {formatDate(s.at)} · {s.by}
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
      <div>
        <h3 className="mb-1 text-xs font-semibold uppercase text-navy-600">E-mails sent to you</h3>
        {d.notifications.length === 0 ? (
          <p className="text-sm text-navy-500">None yet.</p>
        ) : (
          <ul className="space-y-1 text-xs">
            {d.notifications.map((n) => (
              <li key={n.id}>
                <Badge tone={n.status === 'SENT' ? 'success' : n.status === 'FAILED' ? 'danger' : 'neutral'}>{n.status}</Badge> {n.subject} · {formatDate(n.createdAt)}
                {n.lastError && <span className="block text-red-700">{n.lastError}</span>}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

/** Admin: when each vendor last opened/closed each workbook, total working time, submission status and reminder settings. */
export function LiveActivityPage() {
  const [vendorId, setVendorId] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);
  const [test, setTest] = useState<{ busy: boolean; msg: string | null; ok: boolean }>({ busy: false, msg: null, ok: false });
  const vendors = useLoad(() => adminApi.listVendors(), []);
  const data = useLoad(() => adminApi.activity(vendorId || undefined), [vendorId]);

  async function sendTest() {
    setTest({ busy: true, msg: null, ok: false });
    try {
      const r = await adminApi.sendTestEmail();
      if (r.result === 'sent') setTest({ busy: false, ok: true, msg: 'Test e-mail sent. Check your inbox.' });
      else setTest({ busy: false, ok: false, msg: r.result === 'skipped' ? `Not sent: ${r.error ?? 'e-mail is not configured'}` : `Failed: ${r.error ?? 'unknown error'}` });
    } catch (e) {
      setTest({ busy: false, ok: false, msg: errorMessage(e) });
    }
  }

  const rawItems = data.data?.items ?? [];
  const time = (iso: string | null) => (iso ? new Date(iso).getTime() : null);
  const day = (iso: string | null) => fieldText(iso) || '—';
  const columns: TableField<ActivityItem>[] = [
    { head: 'Vendor', sort: (i) => i.vendorName },
    { head: 'Workbook', sort: (i) => i.code },
    { head: 'Submission', sort: (i) => i.status, text: (i) => STATUS_LABEL[i.status] ?? i.status },
    { head: 'Last opened', sort: (i) => time(i.lastOpenedAt), text: (i) => day(i.lastOpenedAt) },
    { head: 'Last closed', sort: (i) => (i.openNow ? Number.MAX_SAFE_INTEGER : time(i.lastClosedAt)), text: (i) => (i.openNow ? 'Open now' : day(i.lastClosedAt)) },
    { head: 'Total working time', sort: (i) => i.totalActiveSeconds, text: (i) => formatSeconds(i.totalActiveSeconds) },
    { head: 'Sessions', sort: (i) => i.visitCount },
    { head: 'Remind if not opened', sort: (i) => (i.reminder?.enabled ? i.reminder.days : null), text: (i) => (i.reminder?.enabled ? `After ${i.reminder.days} days` : 'No reminder') },
  ];
  const t = useTable('activity', rawItems, columns);
  return (
    <div>
      <PageHeader
        title="Vendor activity"
        description="When vendors open, work in and submit each workbook, and when you want to be reminded about workbooks they have not opened."
        actions={
          <Button variant="secondary" onClick={() => void sendTest()} disabled={test.busy} data-testid="test-email">
            {test.busy ? 'Sending…' : 'Send test e-mail'}
          </Button>
        }
      />
      {test.msg && (
        <p className={`mb-3 text-sm ${test.ok ? 'text-emerald-700' : 'text-red-700'}`} role="status" data-testid="test-email-result">
          {test.msg}
        </p>
      )}
      <Card>
        <div className="flex flex-wrap items-end gap-3 px-4 py-1.5">
          <SelectField label="Vendor" className="w-56" value={vendorId} onChange={(e) => setVendorId(e.target.value)}>
            <option value="">All vendors</option>
            {(vendors.data?.vendors ?? []).map((v) => (
              <option key={v.id} value={v.id}>
                {v.name}
              </option>
            ))}
          </SelectField>
          <Button variant="ghost" onClick={() => data.reload()}>
            Refresh
          </Button>
        </div>
      </Card>
      <ErrorNote message={data.error} />
      <div className="mt-4">
        <Card title="Workbook activity">
          {data.loading && !data.data ? (
            <Spinner label="Loading" />
          ) : rawItems.length === 0 ? (
            <p className="px-3 py-4 text-center text-sm text-navy-500">No vendor workbooks yet. Assign vendors to a master workbook first.</p>
          ) : (
            <div className="overflow-x-auto">
              {t.bar}
              <table className="w-full text-left text-sm" data-testid="activity-table">
                <thead className="bg-navy-50 text-xs uppercase text-navy-600">
                  <tr>
                    {columns.map((c) => t.th(c.head, 'px-3 py-2 font-medium'))}
                    <th className="px-3 py-2" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-navy-100">
                  {t.empty(columns.length + 1, '')}
                  {t.items.map((g) =>
                    g.kind === 'group' ? (
                      t.headerRow(g, columns.length + 1)
                    ) : (
                      <FragmentRow key={g.row.vendorWorkbookId} item={g.row} open={openId === g.row.vendorWorkbookId} onToggle={() => setOpenId(openId === g.row.vendorWorkbookId ? null : g.row.vendorWorkbookId)} onSaved={() => data.reload()} />
                    ),
                  )}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      </div>
      <p className="mt-3 text-xs text-navy-500">
        Working time counts only time with real keyboard/mouse activity in the workbook; several open tabs are counted once. “Last closed” for a browser that was shut down is the last moment the vendor was seen online.
      </p>
    </div>
  );
}

function FragmentRow({ item: i, open, onToggle, onSaved }: { item: ActivityItem; open: boolean; onToggle: () => void; onSaved: () => void }) {
  return (
    <>
      <tr data-testid={`activity-row-${i.code}`}>
        <td className="px-3 py-2">
          <span className="font-medium">{i.vendorName}</span> <span className="font-mono text-xs text-navy-500">{i.vendorCode}</span>
        </td>
        <td className="px-3 py-2">
          <Link to={`/admin/vendor-workbooks/${i.vendorWorkbookId}`}>
            {i.code}
          </Link>
          <div className="text-xs text-navy-500">{i.masterWorkbookName}</div>
        </td>
        <td className="px-3 py-2">
          <Badge tone={statusTone(i.status)}>{STATUS_LABEL[i.status] ?? i.status}</Badge>
          {i.lastSubmittedAt && <div className="text-xs text-navy-500">Round {i.submissionRound} · {formatDate(i.lastSubmittedAt)}</div>}
        </td>
        <td className="px-3 py-2">{formatDate(i.lastOpenedAt)}</td>
        <td className="px-3 py-2">{i.openNow ? <Badge tone="info">Open now</Badge> : formatDate(i.lastClosedAt)}</td>
        <td className="px-3 py-2" data-testid={`worked-${i.code}`}>
          {formatSeconds(i.totalActiveSeconds)}
        </td>
        <td className="px-3 py-2">{i.visitCount}</td>
        <td className="px-3 py-2">
          <ReminderCell key={`${i.vendorWorkbookId}:${i.reminder?.enabled}:${i.reminder?.days}`} item={i} onSaved={onSaved} />
        </td>
        <td className="px-3 py-2">
          <IconButton label={open ? 'Hide history' : 'Show history'} active={open} onClick={onToggle} testId={`history-${i.code}`}>
            <HistoryIcon />
          </IconButton>
        </td>
      </tr>
      {open && (
        <tr>
          <td colSpan={9} className="bg-navy-50/50 px-4 py-1.5">
            <History id={i.vendorWorkbookId} />
          </td>
        </tr>
      )}
    </>
  );
}
