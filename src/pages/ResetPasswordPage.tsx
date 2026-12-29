import { useState, type FormEvent } from 'react';
import { newPasswordSchema } from '@shared/schemas/auth';
import { api } from '@/lib/api';
import { useAutoClose } from '@/lib/use-auto-close';
import { errorMessage } from '@/lib/use-load';
import { Button } from '@/components/ui/Button';
import { PasswordField } from '@/components/ui/PasswordField';

/** A full page load, so that a session still open in this browser is not carried over. */
const toSignIn = () => window.location.assign('/login');

/** Opened from the mailed link. The secret is behind the "#", which browsers never send to a server. */
export function ResetPasswordPage() {
  const [token] = useState(() => new URLSearchParams(window.location.hash.slice(1)).get('token') ?? '');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  useAutoClose(done, toSignIn);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const parsed = newPasswordSchema.safeParse(password);
    if (!parsed.success) return setError(parsed.error.issues[0]?.message ?? 'Invalid password');
    if (password !== confirm) return setError('The two passwords do not match.');
    setBusy(true);
    try {
      await api.put('/api/admin/password-reset', { token, newPassword: password });
      window.history.replaceState(null, '', '/reset-password');
      setDone(true);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid min-h-screen place-items-center bg-gradient-to-br from-navy-900 via-navy-800 to-navy-700 px-4">
      <div className="w-full max-w-sm">
        <h1 className="mb-6 text-center text-xl font-semibold tracking-tight text-white">Choose a new password</h1>
        <form onSubmit={submit} noValidate className="space-y-4 rounded-xl border border-white/20 bg-white p-6 shadow-2xl">
          {done ? (
            <p role="status" data-testid="reset-done" className="rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
              Your password has been changed. Opening the sign-in page…
            </p>
          ) : !token ? (
            <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
              This link is not complete. Open the link in the e-mail again, or ask for a new one.
            </p>
          ) : (
            <>
              {error && (
                <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
                  {error}
                </p>
              )}
              <PasswordField label="New password" autoComplete="new-password" hint="At least 8 characters" value={password} onChange={(e) => setPassword(e.target.value)} disabled={busy} />
              <PasswordField label="Confirm new password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} disabled={busy} />
              <Button type="submit" icon={false} className="w-full" disabled={busy}>
                {busy ? 'Saving…' : 'Save new password'}
              </Button>
            </>
          )}
          <Button type="button" variant="secondary" icon={false} className="w-full" disabled={busy} onClick={toSignIn}>
            Go to sign in
          </Button>
        </form>
      </div>
    </div>
  );
}
