import { useState, type FormEvent } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { changePasswordSchema } from '@shared/schemas/auth';
import type { SessionUser } from '@shared/schemas/auth';
import { useAuth } from '@/auth/AuthContext';
import { homePathFor } from '@/auth/RequireRole';
import { Button } from '@/components/ui/Button';
import { Field } from '@/components/ui/Field';
import { Spinner } from '@/components/ui/Spinner';
import { api } from '@/lib/api';
import { errorMessage } from '@/lib/use-load';
import { ErrorNote } from './ui';

/** Reachable by any signed-in user; mandatory (and the only reachable page) while a temporary password is held. */
export function ChangePasswordPage() {
  const { state, setUser, logout } = useAuth();
  const navigate = useNavigate();
  const [form, setForm] = useState({ currentPassword: '', newPassword: '', confirm: '' });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (state.status === 'loading') return <Spinner label="Checking session" fullScreen />;
  if (state.status === 'anonymous') return <Navigate to="/login" replace />;
  const { user } = state;

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (form.newPassword !== form.confirm) return setError('The new passwords do not match.');
    const parsed = changePasswordSchema.safeParse({ currentPassword: form.currentPassword, newPassword: form.newPassword });
    if (!parsed.success) return setError(parsed.error.issues[0]?.message ?? 'Invalid input');
    setBusy(true);
    try {
      const r = await api.post<{ user: SessionUser }>('/api/auth/change-password', parsed.data);
      setUser(r.user);
      navigate(homePathFor(r.user.role), { replace: true });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function keep() {
    setError(null);
    if (!form.currentPassword) return setError('Enter the password you signed in with.');
    setBusy(true);
    try {
      const r = await api.post<{ user: SessionUser }>('/api/auth/change-password', { currentPassword: form.currentPassword, keep: true });
      setUser(r.user);
      navigate(homePathFor(r.user.role), { replace: true });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid min-h-screen place-items-center bg-navy-50/60 px-4">
      <div className="w-full max-w-sm">
        <h1 className="mb-1 text-center text-xl font-semibold text-navy-900">Change your password</h1>
        <p className="mb-5 text-center text-sm text-navy-600">
          {user.mustChangePassword ? 'The administrator set this password for you. You can keep it, or choose your own.' : 'Choose a new password for your account.'}
        </p>
        <form onSubmit={submit} noValidate className="space-y-2.5 rounded-lg border border-navy-100 bg-white p-6 shadow-sm">
          <ErrorNote message={error} />
          <Field label={user.mustChangePassword ? 'Password you signed in with' : 'Current password'} type="password" autoComplete="current-password" value={form.currentPassword} onChange={(e) => setForm({ ...form, currentPassword: e.target.value })} disabled={busy} />
          <Field label="New password" type="password" autoComplete="new-password" hint="At least 12 characters" value={form.newPassword} onChange={(e) => setForm({ ...form, newPassword: e.target.value })} disabled={busy} />
          <Field label="Confirm new password" type="password" autoComplete="new-password" value={form.confirm} onChange={(e) => setForm({ ...form, confirm: e.target.value })} disabled={busy} />
          <Button type="submit" className="w-full" disabled={busy}>
            {busy ? 'Saving…' : 'Change password'}
          </Button>
          {user.mustChangePassword && (
            <Button type="button" variant="secondary" className="w-full" data-testid="keep-password" disabled={busy} onClick={() => void keep()}>
              Keep this password
            </Button>
          )}
        </form>
        <p className="mt-4 text-center">
          <button type="button" className="text-sm text-navy-600 underline" onClick={() => void logout()}>
            Sign out
          </button>
        </p>
      </div>
    </div>
  );
}
