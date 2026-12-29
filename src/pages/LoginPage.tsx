import { useState, type FormEvent } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { loginSchema } from '@shared/schemas/auth';
import { ApiError } from '@/lib/api';
import { useAuth } from '@/auth/AuthContext';
import { homePathFor } from '@/auth/RequireRole';
import { Button } from '@/components/ui/Button';
import { Field } from '@/components/ui/Field';
import { PasswordField } from '@/components/ui/PasswordField';
import { ForgotPasswordForm } from './ForgotPasswordForm';
import { Spinner } from '@/components/ui/Spinner';
import { DEMO_ENABLED } from '@/demo/availability';

function messageFor(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 401) return 'Invalid email or password.';
    if (error.status === 429) return 'Too many failed attempts. Please wait a few minutes and try again.';
    if (error.status === 503) return 'The service is not available right now. Please contact the administrator.';
    return error.message;
  }
  return 'Something went wrong. Please try again.';
}

export function LoginPage() {
  const { state, login } = useAuth();
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [forgot, setForgot] = useState(false);

  if (state.status === 'loading') return <Spinner label="Checking session" fullScreen />;
  if (state.status === 'authenticated') return <Navigate to={homePathFor(state.user.role)} replace />;

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setFormError(null);
    const parsed = loginSchema.safeParse({ email, password });
    if (!parsed.success) {
      const errors: Record<string, string> = {};
      for (const issue of parsed.error.issues) errors[String(issue.path[0])] ??= issue.message;
      setFieldErrors(errors);
      return;
    }
    setFieldErrors({});
    setBusy(true);
    try {
      const user = await login(parsed.data.email, parsed.data.password);
      navigate(homePathFor(user.role), { replace: true });
    } catch (err) {
      setFormError(messageFor(err));
      setPassword('');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid min-h-screen place-items-center bg-gradient-to-br from-navy-900 via-navy-800 to-navy-700 px-4">
      <div className="w-full max-w-sm">
        <div className="mb-6 text-center">
          <span className="mx-auto mb-3 grid size-11 place-items-center rounded-xl bg-white text-lg font-bold text-navy-900 shadow-lg">B</span>
          <h1 className="text-xl font-semibold tracking-tight text-white">BHQ Vendor Management</h1>
          <p className="mt-1 text-sm text-navy-200">JSW Steel · Sign in to continue</p>
        </div>
        {forgot ? <ForgotPasswordForm initialEmail={email} onBack={() => setForgot(false)} /> : <form onSubmit={onSubmit} noValidate className="space-y-4 rounded-xl border border-white/20 bg-white p-6 shadow-2xl">
          {formError && (
            <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
              {formError}
            </p>
          )}
          <Field label="Email" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} error={fieldErrors.email} disabled={busy} />
          <PasswordField label="Password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} error={fieldErrors.password} disabled={busy} />
          <Button type="submit" className="w-full" disabled={busy}>
            {busy ? 'Signing in…' : 'Sign in'}
          </Button>
          <Button type="button" variant="secondary" icon={false} className="w-full" data-testid="forgot-password" disabled={busy} onClick={() => setForgot(true)}>
            Forgot password?
          </Button>
        </form>}
        {DEMO_ENABLED && (
          <div className="mt-4 rounded-xl border border-dashed border-white/30 bg-white/95 p-4 text-center">
            <Link
              to="/demo"
              className="inline-flex h-9 w-full items-center justify-center rounded-md border border-navy-200 bg-white px-3.5 text-sm font-medium text-navy-900 transition-colors hover:bg-navy-50"
            >
              Explore Demo
            </Link>
            <p className="mt-2 text-xs text-navy-500">Preview environments only. Sample data, no sign-in, nothing is saved.</p>
          </div>
        )}
        <p className="mt-4 text-center text-xs text-navy-200">Accounts are created by the BHQ administrator. Contact them if you need access.</p>
      </div>
    </div>
  );
}
