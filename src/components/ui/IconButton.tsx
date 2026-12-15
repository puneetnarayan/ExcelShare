import type { ReactNode } from 'react';

/** Small square icon button (same look and hover as the other `btn` buttons); the label is its tooltip and accessible name. */
export function IconButton({ label, onClick, disabled, active, children, testId }: { label: string; onClick: () => void; disabled?: boolean; active?: boolean; children: ReactNode; testId?: string }) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={active === undefined ? undefined : active}
      disabled={disabled}
      onClick={onClick}
      data-testid={testId}
      className={`btn btn-secondary h-7 w-7 ${active ? '!border-sky-300 !bg-sky-50 !text-sky-700' : ''}`}
    >
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        {children}
      </svg>
    </button>
  );
}

/** Person with a plus: assign vendors. */
export const AssignIcon = () => (
  <>
    <circle cx="9" cy="8" r="3.5" />
    <path d="M2.5 20c0-3.6 2.9-6 6.5-6s6.5 2.4 6.5 6M19 8v6M16 11h6" />
  </>
);
/** Padlock (closed when frozen, open otherwise). */
export const LockIcon = ({ closed }: { closed: boolean }) => (
  <>
    <rect x="5" y="11" width="14" height="9" rx="2" />
    <path d={closed ? 'M8 11V8a4 4 0 018 0v3' : 'M8 11V8a4 4 0 017.5-1.9'} />
  </>
);
