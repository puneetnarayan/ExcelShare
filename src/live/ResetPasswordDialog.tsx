import { useEffect, useState } from 'react';
import type { AdminUser } from '@shared/schemas/admin';
import { Button } from '@/components/ui/Button';
import { adminApi } from '@/lib/admin-api';
import { generatePassword } from '@/lib/gen-password';
import { errorMessage } from '@/lib/use-load';
import { ErrorNote } from './ui';

const ROLE: Record<AdminUser['role'], string> = { ADMIN: 'Administrator', VENDOR_ADMIN: 'Vendor administrator', VENDOR_MEMBER: 'Vendor member' };

function CopyBtn({ text, copied, onCopy }: { text: string; copied: boolean; onCopy: (t: string) => void }) {
  return (
    <button type="button" data-testid="copy-password" aria-label="Copy password to clipboard" title={copied ? 'Copied' : 'Copy to clipboard'} onClick={() => onCopy(text)} className="grid size-9 shrink-0 place-items-center rounded-md border border-navy-200 bg-white hover:bg-orange-100">
      {copied ? (
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 13l4 4L19 7" /></svg>
      ) : (
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2" /><path d="M5 15V6a2 2 0 012-2h9" /></svg>
      )}
    </button>
  );
}

/**
 * Pop-up for an Admin to set (or generate) a password for one of a vendor's users. The password is shown in plain text with a
 * copy button; when e-mail is configured it can also be mailed to the user. The user is then offered to keep it or change it
 * when they sign in.
 */
export function ResetPasswordDialog({ vendor, onClose }: { vendor: { id: string; name: string }; onClose: () => void }) {
  const [users, setUsers] = useState<AdminUser[] | null>(null);
  const [userId, setUserId] = useState('');
  const [password, setPassword] = useState('');
  const [sendEmail, setSendEmail] = useState(false);
  const [emailOn, setEmailOn] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [done, setDone] = useState<{ email: string; password: string; mail: { result: string; note?: string } | null } | null>(null);

  useEffect(() => {
    let alive = true;
    void adminApi.getVendor(vendor.id).then((r) => {
      if (!alive) return;
      setUsers(r.users);
      const first = r.users.find((u) => u.isActive) ?? r.users[0];
      if (first) setUserId(first.id);
    }).catch((e) => alive && setError(errorMessage(e)));
    void adminApi.settings().then((r) => alive && setEmailOn(r.emailConfigured)).catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [vendor.id]);

  const user = users?.find((u) => u.id === userId);
  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setError('Could not copy automatically: select the password and copy it.');
    }
  }
  async function submit() {
    if (!user) return;
    setError(null);
    if (password && password.length < 12) return setError('A password needs at least 12 characters (or leave it empty to generate one).');
    setBusy(true);
    try {
      const r = await adminApi.setUserPassword(user.id, { ...(password ? { password } : {}), sendEmail: sendEmail && emailOn });
      setDone({ email: user.email, password: r.password, mail: r.email });
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-navy-900/40 p-4" role="dialog" aria-modal="true" aria-label="Reset password">
      <div className="w-full max-w-md space-y-3 rounded-xl border border-navy-100 bg-white p-5 shadow-2xl" data-testid="reset-pwd-dialog">
        <h2 className="text-base font-semibold text-navy-900">Reset password · {vendor.name}</h2>
        <ErrorNote message={error} />
        {done ? (
          <div className="space-y-3" data-testid="reset-pwd-done">
            <p className="text-sm text-navy-800">
              Password set for <strong>{done.email}</strong>. When they sign in they can keep it or choose their own.
            </p>
            <div className="flex items-center gap-2">
              <input readOnly value={done.password} aria-label="New password" data-testid="new-password" className="h-9 w-full rounded-md border border-navy-200 bg-navy-50 px-2 font-mono text-sm" onFocus={(e) => e.currentTarget.select()} />
              <CopyBtn text={done.password} copied={copied} onCopy={(t) => void copy(t)} />
            </div>
            {done.mail && (
              <p className={`text-sm ${done.mail.result === 'sent' ? 'text-emerald-700' : 'text-amber-800'}`} data-testid="reset-pwd-mail">
                {done.mail.result === 'sent' ? 'The password was e-mailed to the user.' : `Not e-mailed: ${done.mail.note ?? 'unknown reason'}`}
              </p>
            )}
            <div className="flex justify-end">
              <Button onClick={onClose}>Done</Button>
            </div>
          </div>
        ) : (
          <>
            {users === null && !error && <p className="text-sm text-navy-500">Loading users…</p>}
            {users?.length === 0 && <p className="text-sm text-navy-600">This vendor has no users yet.</p>}
            {users && users.length > 0 && (
              <>
                <fieldset className="space-y-1">
                  <legend className="mb-1 text-sm font-medium text-navy-900">User</legend>
                  {users.map((u) => (
                    <label key={u.id} className="flex cursor-pointer items-center gap-2 rounded px-2 py-1 text-sm hover:bg-orange-50">
                      <input type="radio" name="reset-user" checked={userId === u.id} onChange={() => setUserId(u.id)} />
                      <span className="min-w-0">
                        <span className="block truncate font-medium">{u.displayName}</span>
                        <span className="block truncate text-xs text-navy-500">{u.email} · {ROLE[u.role]}{u.isActive ? '' : ' · inactive'}</span>
                      </span>
                    </label>
                  ))}
                </fieldset>
                <div>
                  <label htmlFor="reset-pwd" className="mb-1 block text-sm font-medium text-navy-900">New password</label>
                  <div className="flex items-center gap-2">
                    <input id="reset-pwd" data-testid="reset-pwd-input" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Type one, or generate" autoComplete="off" spellCheck={false} className="h-9 w-full rounded-md border border-navy-200 px-2 font-mono text-sm" />
                    <CopyBtn text={password} copied={copied} onCopy={(t) => void copy(t)} />
                  </div>
                  <div className="mt-1.5 flex items-center gap-3">
                    <Button type="button" size="sm" variant="secondary" data-testid="reset-pwd-generate" onClick={() => setPassword(generatePassword())}>Generate</Button>
                    <span className="text-xs text-navy-500">At least 12 characters. Left empty, one is generated for you.</span>
                  </div>
                </div>
                <label className={`flex items-center gap-2 text-sm ${emailOn ? '' : 'text-navy-400'}`}>
                  <input type="checkbox" data-testid="reset-pwd-email" checked={sendEmail && emailOn} disabled={!emailOn} onChange={(e) => setSendEmail(e.target.checked)} />
                  E-mail the password to the user (Resend){emailOn ? '' : ' - e-mail is not configured'}
                </label>
              </>
            )}
            <div className="flex justify-end gap-2 pt-1">
              <Button variant="secondary" onClick={onClose}>Cancel</Button>
              <Button data-testid="reset-pwd-submit" onClick={() => void submit()} disabled={busy || !user}>{busy ? 'Setting…' : 'Set password'}</Button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
