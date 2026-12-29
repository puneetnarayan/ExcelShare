import { useId, useState, type InputHTMLAttributes } from 'react';

/** A password box with an eye: a click on the eye shows the password; it is hidden again as soon as the cursor leaves the eye (or the eye loses the keyboard focus). */
export function PasswordField({ label, error, hint, disabled, ...props }: Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> & { label: string; error?: string; hint?: string }) {
  const id = useId();
  const [shown, setShown] = useState(false);
  const visible = shown && !disabled;
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-sm font-medium text-navy-800">
        {label}
      </label>
      <div className="relative">
        <input
          id={id}
          type={visible ? 'text' : 'password'}
          disabled={disabled}
          aria-invalid={error ? true : undefined}
          aria-describedby={error || hint ? `${id}-msg` : undefined}
          className="password-field h-10 w-full rounded-md border border-navy-200 bg-white pl-3 pr-10 text-sm text-navy-900 placeholder:text-navy-300 focus:border-navy-500 disabled:bg-navy-50"
          {...props}
        />
        <button
          type="button"
          data-testid="show-password"
          aria-label={visible ? 'Hide password' : 'Show password'}
          aria-pressed={visible}
          title={visible ? undefined : 'Click to show the password'}
          disabled={disabled}
          className="absolute inset-y-0 right-0 grid w-10 place-items-center rounded-r-md text-navy-500 hover:text-navy-900"
          onClick={() => setShown((s) => !s)}
          onMouseLeave={() => setShown(false)}
          onBlur={() => setShown(false)}
        >
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7-10-7-10-7Z" />
            <circle cx="12" cy="12" r="3" />
            {!visible && <path d="M4 4l16 16" />}
          </svg>
        </button>
      </div>
      {(error || hint) && (
        <p id={`${id}-msg`} className={`mt-1.5 text-xs ${error ? 'text-red-700' : 'text-navy-500'}`}>
          {error ?? hint}
        </p>
      )}
    </div>
  );
}
