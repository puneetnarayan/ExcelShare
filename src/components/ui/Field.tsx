import { useId, type InputHTMLAttributes } from 'react';

export function Field({ label, error, hint, className = '', ...props }: InputHTMLAttributes<HTMLInputElement> & { label: string; error?: string; hint?: string }) {
  const id = useId();
  return (
    <div className={className}>
      <label htmlFor={id} className="mb-1.5 block text-sm font-medium text-navy-800">
        {label}
      </label>
      <input
        id={id}
        aria-invalid={error ? true : undefined}
        aria-describedby={error || hint ? `${id}-msg` : undefined}
        className="h-10 w-full rounded-md border border-navy-200 bg-white px-3 text-sm text-navy-900 placeholder:text-navy-300 focus:border-navy-500 disabled:bg-navy-50"
        {...props}
      />
      {(error || hint) && (
        <p id={`${id}-msg`} className={`mt-1.5 text-xs ${error ? 'text-red-700' : 'text-navy-500'}`}>
          {error ?? hint}
        </p>
      )}
    </div>
  );
}
