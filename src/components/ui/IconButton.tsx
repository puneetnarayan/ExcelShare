import type { ReactNode } from 'react';

/** Wraps a button so its label shows in a small tooltip ABOVE it as soon as the pointer is over it (or the button has focus). */
export function TipAbove({ label, children }: { label: string; children: ReactNode }) {
  return (
    <span className="group relative inline-flex">
      {children}
      <span role="tooltip" className="pointer-events-none absolute bottom-full left-1/2 z-50 mb-1 max-w-64 -translate-x-1/2 whitespace-nowrap rounded bg-navy-900 px-2 py-1 text-xs text-white opacity-0 shadow transition-opacity group-hover:opacity-100 group-focus-within:opacity-100">
        {label}
      </span>
    </span>
  );
}

/** Small square icon button (same look and hover as the other `btn` buttons); the label is its tooltip and accessible name. */
export function IconButton({ label, onClick, disabled, active, children, testId }: { label: string; onClick: () => void; disabled?: boolean; active?: boolean; children: ReactNode; testId?: string }) {
  return (
    <TipAbove label={label}>
      <button
        type="button"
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
    </TipAbove>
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
/** Pencil: edit. */
export const EditIcon = () => <path d="M4 20h4L19 9l-4-4L4 16v4zM13.5 6.5l4 4" />;
/** Archive box with a down arrow: deactivate. */
export const DeactivateIcon = () => <path d="M3 5h18v4H3zM5 9v10h14V9M12 11v5M9.5 13.5L12 16l2.5-2.5" />;
/** Circular arrow: activate again. */
export const ActivateIcon = () => <path d="M4 12a8 8 0 0113.7-5.7L20 8.5M20 4v4.5h-4.5M20 12a8 8 0 01-13.7 5.7L4 15.5M4 20v-4.5h4.5" />;
