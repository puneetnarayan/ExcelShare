import { useState, type FormEvent } from 'react';
import { forgotPasswordSchema } from '@shared/schemas/auth';
import { api } from '@/lib/api';
import { errorMessage } from '@/lib/use-load';
import { Button } from '@/components/ui/Button';
import { Field } from '@/components/ui/Field';

/** Takes the place of the sign-in form: asks for the e-mail address and has the reset link sent. */
export function ForgotPasswordForm({ initialEmail, onBack }: { initialEmail: string; onBack: () => void }) {
  const [email, setEmail] = useState(initialEmail);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const parsed = forgotPasswordSchema.safeParse({ email });
    if (!parsed.success) return setError('Enter a valid e-mail address.');
    setBusy(true);
    try {
      await api.post('/api/admin/password-reset', parsed.data);
      setSent(true);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} noValidate data-testid="forgot-form" className="space-y-4 rounded-xl border border-white/20 bg-white p-6 shadow-2xl">
      <div>
        <h2 className="text-base font-semibold text-navy-900">Forgot password</h2>
        <p className="mt-1 text-xs text-navy-500">For administrators: a link for choosing a new password is sent to your e-mail. Vendors: please ask the BHQ administrator for a new password.</p>
      </div>
      {sent ? (
        <p role="status" data-testid="forgot-sent" className="rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
          If this address belongs to an administrator, a reset link is on its way. It works once, for 30 minutes. Check the spam folder too.
        </p>
      ) : (
        <>
          <Field label="Email" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} error={error ?? undefined} disabled={busy} />
          <Button type="submit" icon={false} className="w-full" data-testid="send-reset-link" disabled={busy}>
            {busy ? 'Sending…' : 'Send reset link'}
          </Button>
        </>
      )}
      <Button type="button" variant="secondary" icon={false} className="w-full" disabled={busy} onClick={onBack}>
        Back to sign in
      </Button>
    </form>
  );
}
