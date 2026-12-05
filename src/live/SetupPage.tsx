import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { setupAdminSchema, type SetupStatus } from '@shared/schemas/setup';
import { Button } from '@/components/ui/Button';
import { Field } from '@/components/ui/Field';
import { Spinner } from '@/components/ui/Spinner';
import { ApiError, api } from '@/lib/api';
import { errorMessage, useLoad } from '@/lib/use-load';
import { NotFoundPage } from '@/pages/NotFoundPage';
import { ErrorNote } from './ui';

const REASON_TEXT: Record<'completed' | 'not_configured' | 'database_not_ready', string> = {
  completed: 'Initial administrator setup has already been completed. This page is now closed.',
  not_configured: 'Setup is not enabled for this deployment. Add the ADMIN_SETUP_SECRET variable (32+ characters) to the Vercel Preview environment and redeploy.',
  database_not_ready: 'The database has not been migrated yet. Run the "Database migration (manual)" workflow in GitHub first.',
};

/** Preview-only, one-time creation of the first Admin. Nothing typed here is stored in the browser. */
export default function SetupPage() {
  const { data, error, loading } = useLoad(() => api.get<SetupStatus>('/api/setup'), []);
  const [form, setForm] = useState({ setupSecret: '', displayName: '', email: '', password: '', confirmPassword: '' });
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  if (loading && !data && !error) return <Spinner label="Checking setup status" fullScreen />;
  // On any deployment where setup does not exist the API answers 404: look like any unknown page.
  if (!data && error) return error.toLowerCase().includes('not found') ? <NotFoundPage /> : <Shell><ErrorNote message={error} /></Shell>;

  async function submit(e: FormEvent) {
    e.preventDefault();
    setFormError(null);
    const parsed = setupAdminSchema.safeParse(form);
    if (!parsed.success) return setFormError(parsed.error.issues[0]?.message ?? 'Check the form and try again.');
    setBusy(true);
    try {
      await api.post('/api/setup', parsed.data);
      setForm({ setupSecret: '', displayName: '', email: '', password: '', confirmPassword: '' });
      setDone(true);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'setup_completed') setDone(true);
      else setFormError(errorMessage(err));
      setForm((f) => ({ ...f, password: '', confirmPassword: '', setupSecret: '' }));
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    return (
      <Shell>
        <p role="status" className="rounded-md border border-emerald-200 bg-emerald-50 px-3 py-3 text-sm text-emerald-900">
          The Admin account has been created and setup is now closed.
        </p>
        <Link to="/login" className="mt-4 block text-center text-sm font-medium text-navy-800 underline">
          Go to sign in
        </Link>
      </Shell>
    );
  }
  if (data && !data.available) {
    return (
      <Shell>
        <p role="status" className="rounded-md border border-navy-200 bg-white px-3 py-3 text-sm text-navy-800">{REASON_TEXT[data.reason]}</p>
        {data.reason === 'completed' && (
          <Link to="/login" className="mt-4 block text-center text-sm font-medium text-navy-800 underline">
            Go to sign in
          </Link>
        )}
      </Shell>
    );
  }

  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));
  return (
    <Shell>
      <form onSubmit={submit} noValidate className="space-y-4 rounded-lg border border-navy-100 bg-white p-6 shadow-sm">
        <ErrorNote message={formError} />
        <Field label="Setup secret" type="password" autoComplete="off" hint="The ADMIN_SETUP_SECRET value from the Vercel Preview environment" value={form.setupSecret} onChange={set('setupSecret')} disabled={busy} />
        <Field label="Admin name" autoComplete="name" value={form.displayName} onChange={set('displayName')} disabled={busy} />
        <Field label="Admin email" type="email" autoComplete="username" value={form.email} onChange={set('email')} disabled={busy} />
        <Field label="Password" type="password" autoComplete="new-password" hint="At least 12 characters" value={form.password} onChange={set('password')} disabled={busy} />
        <Field label="Confirm password" type="password" autoComplete="new-password" value={form.confirmPassword} onChange={set('confirmPassword')} disabled={busy} />
        <Button type="submit" className="w-full" disabled={busy}>
          {busy ? 'Creating…' : 'Create Admin account'}
        </Button>
      </form>
    </Shell>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="grid min-h-screen place-items-center bg-navy-50/60 px-4">
      <div className="w-full max-w-sm">
        <div className="mb-6 text-center">
          <span className="mx-auto mb-3 grid size-10 place-items-center rounded-lg bg-navy-900 text-base font-bold text-white">B</span>
          <h1 className="text-xl font-semibold text-navy-900">Initial administrator setup</h1>
          <p className="mt-1 text-sm text-navy-600">Preview environment only · one-time</p>
        </div>
        {children}
      </div>
    </div>
  );
}
