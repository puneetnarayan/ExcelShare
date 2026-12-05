import type { ReactNode, SelectHTMLAttributes, TextareaHTMLAttributes } from 'react';
import { useId, useState } from 'react';
import { Button } from '@/components/ui/Button';

export function ErrorNote({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <p role="alert" className="mb-4 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
      {message}
    </p>
  );
}

export function SelectField({ label, className = '', children, ...props }: SelectHTMLAttributes<HTMLSelectElement> & { label: string }) {
  const id = useId();
  return (
    <div className={className}>
      <label htmlFor={id} className="mb-1.5 block text-sm font-medium text-navy-800">
        {label}
      </label>
      <select id={id} className="h-10 w-full rounded-md border border-navy-200 bg-white px-3 text-sm text-navy-900" {...props}>
        {children}
      </select>
    </div>
  );
}

export function TextAreaField({ label, className = '', ...props }: TextareaHTMLAttributes<HTMLTextAreaElement> & { label: string }) {
  const id = useId();
  return (
    <div className={className}>
      <label htmlFor={id} className="mb-1.5 block text-sm font-medium text-navy-800">
        {label}
      </label>
      <textarea id={id} rows={3} className="w-full rounded-md border border-navy-200 bg-white px-3 py-2 text-sm text-navy-900" {...props} />
    </div>
  );
}

/**
 * Shows a one-time temporary password. It lives only in component state: dismissing the
 * notice (or leaving the page) discards it, and the server cannot show it again.
 */
export function TemporaryPasswordNotice({
  email,
  password,
  onDismiss,
}: {
  email: string;
  password: string;
  onDismiss: () => void;
}) {
  const [copied, setCopied] = useState(false);
  return (
    <div role="status" className="mb-6 rounded-lg border border-amber-300 bg-amber-50 p-4">
      <p className="text-sm font-semibold text-amber-900">Temporary password for {email}</p>
      <p className="mt-1 text-xs text-amber-900">
        Shown only once. Share it with the user through a secure channel (not email or chat). They must replace it at first
        sign-in.
      </p>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <code data-testid="temp-password" className="rounded-md border border-amber-300 bg-white px-3 py-1.5 font-mono text-sm tracking-wide text-navy-900">
          {password}
        </code>
        <Button
          variant="secondary"
          onClick={() => {
            void navigator.clipboard?.writeText(password).then(() => setCopied(true)).catch(() => undefined);
          }}
        >
          {copied ? 'Copied' : 'Copy'}
        </Button>
        <Button variant="ghost" onClick={onDismiss}>
          I have noted it - dismiss
        </Button>
      </div>
    </div>
  );
}

export function FormRow({ children }: { children: ReactNode }) {
  return <div className="grid gap-4 sm:grid-cols-2">{children}</div>;
}

export const formatDate = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '—';
