import { adminApi } from '@/lib/admin-api';
import { useLoad } from '@/lib/use-load';
import type { ConnectionAssignment, ConnectionsReport } from '@shared/schemas/reports';

/** Loads the assignment/e-mail connections once per page; failures only hide the e-mail columns. */
export function useConnections(refreshKey = 0): ConnectionsReport | null {
  const { data } = useLoad(() => adminApi.connectionsReport(), [refreshKey]);
  return data ?? null;
}

const uniq = (xs: string[]) => [...new Set(xs.map((x) => x.toLowerCase()))];

/** People allotted one assignment: To (vendor contact) and Cc list. */
export function assignmentEmails(a: ConnectionAssignment) {
  return { to: a.toEmail ? [a.toEmail.toLowerCase()] : [], cc: uniq(a.ccEmails) };
}

function Line({ label, emails }: { label: string; emails: string[] }) {
  if (emails.length === 0) return null;
  return (
    <p className="text-xs leading-snug">
      <span className="text-navy-500">{label}: </span>
      <span className="break-all text-navy-700">{emails.join(', ')}</span>
    </p>
  );
}

/** E-mail ids of the persons allotted a package to one vendor (To, Cc). */
export function AssignmentEmails({ assignment, inline = false }: { assignment: ConnectionAssignment | undefined; inline?: boolean }) {
  if (!assignment) return <span className="text-navy-500">—</span>;
  const { to, cc } = assignmentEmails(assignment);
  if (to.length === 0 && cc.length === 0) return <span className="text-navy-500">No e-mail set</span>;
  return (
    <div className={inline ? 'flex flex-wrap gap-x-3' : undefined}>
      <Line label="To" emails={to} />
      {!inline && <Line label="Cc" emails={cc} />}
    </div>
  );
}

/** All vendors' To/Cc for one package (used on the master workbook list). */
export function PackageEmails({ report, packageId }: { report: ConnectionsReport | null; packageId: string }) {
  if (!report) return <span className="text-navy-500">…</span>;
  const rows = report.assignments.filter((a) => a.packageId === packageId && a.status === 'ACTIVE');
  if (rows.length === 0) return <span className="text-navy-500">Not assigned</span>;
  return (
    <ul className="space-y-1">
      {rows.map((a) => (
        <li key={a.assignmentId}>
          <span className="font-mono text-xs">{a.vendorCode}</span>{' '}
          <AssignmentEmails assignment={a} />
        </li>
      ))}
    </ul>
  );
}

/** Active vendor-portal user e-mails plus the contact e-mail for one vendor (used on the vendor list). */
export function VendorEmails({ report, vendorId, contact }: { report: ConnectionsReport | null; vendorId: string; contact: string | null }) {
  if (!report) return <span className="text-navy-500">…</span>;
  const users = uniq(report.users.filter((u) => u.vendorId === vendorId && u.active).map((u) => u.email));
  const cc = uniq(report.assignments.filter((a) => a.vendorId === vendorId && a.status === 'ACTIVE').flatMap((a) => a.ccEmails));
  if (!contact && users.length === 0 && cc.length === 0) return <span className="text-navy-500">—</span>;
  return (
    <div>
      <Line label="To" emails={contact ? [contact.toLowerCase()] : []} />
      <Line label="Cc" emails={cc} />
      <Line label="Users" emails={users} />
    </div>
  );
}

const emailLine = (to: string[], cc: string[], users: string[] = []) => [to.length && `To: ${to.join(', ')}`, cc.length && `Cc: ${cc.join(', ')}`, users.length && `Users: ${users.join(', ')}`].filter(Boolean).join('; ');
/** The e-mail columns as text, for sorting, grouping and filtering. */
export function assignmentEmailText(a: ConnectionAssignment | undefined): string {
  if (!a) return '—';
  const { to, cc } = assignmentEmails(a);
  return emailLine(to, cc) || 'No e-mail set';
}
export const packageEmailText = (report: ConnectionsReport | null, packageId: string): string =>
  (report?.assignments ?? []).filter((a) => a.packageId === packageId && a.status === 'ACTIVE').map((a) => `${a.vendorCode} ${assignmentEmailText(a)}`).join(' | ') || 'Not assigned';
export function vendorEmailText(report: ConnectionsReport | null, vendorId: string, contact: string | null): string {
  const users = uniq((report?.users ?? []).filter((u) => u.vendorId === vendorId && u.active).map((u) => u.email));
  const cc = uniq((report?.assignments ?? []).filter((a) => a.vendorId === vendorId && a.status === 'ACTIVE').flatMap((a) => a.ccEmails));
  return emailLine(contact ? [contact.toLowerCase()] : [], cc, users) || '—';
}
