import type { ReactNode } from 'react';

/** Wraps a button so its label shows in a small tooltip ABOVE it as soon as the pointer is over it (or the button has focus). */
export function TipAbove({ label, children }: { label: string; children: ReactNode }) {
  return (
    <span className="group relative inline-flex">
      {children}
      <span role="tooltip" className="pointer-events-none absolute bottom-full left-1/2 z-50 mb-1 max-w-64 -translate-x-1/2 whitespace-nowrap rounded border border-lav-300 bg-lav-50 px-2 py-1 text-xs font-normal normal-case text-lav-900 opacity-0 shadow transition-opacity group-hover:opacity-100 group-focus-within:opacity-100">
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
/** Arrow out of a box: open. */
export const OpenIcon = () => <path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 01-1 1H5a1 1 0 01-1-1V7a1 1 0 011-1h5" />;
/** Key: reset password. */
export const KeyIcon = () => (
  <>
    <circle cx="8" cy="15" r="4" />
    <path d="M11 12l9-9M16 7l3 3M14 9l2 2" />
  </>
);
/** Two people: administrators. */
export const UsersIcon = () => (
  <>
    <circle cx="9" cy="8" r="3.2" />
    <path d="M3 20c0-3.3 2.7-5.5 6-5.5s6 2.2 6 5.5M16 5a3.2 3.2 0 010 6M18 14.8c2 .6 3.5 2.4 3.5 5.2" />
  </>
);
/** Archive box: archive. */
export const ArchiveIcon = () => <path d="M3 5h18v4H3zM5 9v10h14V9M10 13h4" />;
/** Counter-clockwise arrow: restore. */
export const RestoreIcon = () => <path d="M4 12a8 8 0 108-8 8 8 0 00-5.7 2.4L4 9M4 4v5h5" />;
/** Check mark: current. */
export const CheckIcon = () => <path d="M5 13l4 4L19 7" />;
/** Arrow up out of a tray: publish. */
export const PublishIcon = () => <path d="M12 16V4M7 9l5-5 5 5M4 16v3a1 1 0 001 1h14a1 1 0 001-1v-3" />;
/** Arrow down into a tray: take back to draft. */
export const UnpublishIcon = () => <path d="M12 4v12M7 11l5 5 5-5M4 16v3a1 1 0 001 1h14a1 1 0 001-1v-3" />;
/** Clock with a counter-clockwise arrow: history. */
export const HistoryIcon = () => <path d="M3 12a9 9 0 109-9 9 9 0 00-6.4 2.6L3 8M3 3v5h5M12 7v5l3 2" />;
/** Floppy disk: save. */
export const SaveIcon = () => <path d="M5 4h11l3 3v13H5zM8 4v5h7V4M8 20v-6h8v6" />;
/** Plus: add / new / create. */
export const PlusIcon = () => <path d="M12 5v14M5 12h14" />;
/** Cross: cancel / close / clear. */
export const XIcon = () => <path d="M6 6l12 12M18 6L6 18" />;
/** Trash can: delete / remove. */
export const TrashIcon = () => <path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14M10 11v6M14 11v6" />;
/** Arrow down into a tray: export / download. */
export const DownloadIcon = () => <path d="M12 4v11M7 10l5 5 5-5M4 20h16" />;
/** Arrow up out of a tray: import / upload. */
export const UploadIcon = () => <path d="M12 15V4M7 9l5-5 5 5M4 20h16" />;
/** Paper plane: send / submit. */
export const SendIcon = () => <path d="M21 3L10 14M21 3l-7 18-4-7-7-4z" />;
/** Envelope: e-mail. */
export const MailIcon = () => (
  <>
    <rect x="3" y="5" width="18" height="14" rx="2" />
    <path d="M3 7l9 6 9-6" />
  </>
);
/** Arrow to the left: back. */
export const ArrowLeftIcon = () => <path d="M19 12H5M11 6l-6 6 6 6" />;
/** Circular arrows: refresh / reload. */
export const RefreshIcon = () => <path d="M20 11a8 8 0 00-14.5-4M4 4v4h4M4 13a8 8 0 0014.5 4M20 20v-4h-4" />;
/** Magnifier: search / find. */
export const SearchIcon = () => (
  <>
    <circle cx="11" cy="11" r="6" />
    <path d="M20 20l-4.5-4.5" />
  </>
);
/** Two sheets: copy. */
export const CopyIcon = () => (
  <>
    <rect x="9" y="9" width="11" height="11" rx="2" />
    <path d="M5 15V6a2 2 0 012-2h9" />
  </>
);
/** Shield with a tick: the Excel file's password protection. */
export const ShieldIcon = () => (
  <>
    <path d="M12 3l7 3v5c0 4.5-3 8-7 10-4-2-7-5.5-7-10V6l7-3z" />
    <path d="M9 12l2 2 4-4" />
  </>
);
