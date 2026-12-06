import { useState } from 'react';
import { Link } from '@/components/ui/AppLink';
import { ADMIN_NAV } from './AppShell';

/**
 * Full-screen pages: the sidebar is hidden and only a hamburger shows. Hovering the hamburger (or the opened panel) shows
 * the sidebar as an unpinned overlay; moving the pointer away hides it again. Links open in a new tab like everywhere else.
 */
export function HoverSidebar() {
  const [open, setOpen] = useState(false);
  return (
    <div onMouseEnter={() => setOpen(true)} onMouseLeave={() => setOpen(false)} className="relative" data-testid="hover-sidebar" data-open={open}>
      <button type="button" data-testid="hover-menu" aria-haspopup="true" aria-expanded={open} aria-label="Menu" onFocus={() => setOpen(true)} onClick={() => setOpen((o) => !o)} className="btn btn-ghost size-8 text-base">
        <span aria-hidden="true">☰</span>
      </button>
      {open && (
        <nav aria-label="Main" data-testid="hover-sidebar-panel" className="fixed inset-y-0 left-0 z-50 w-56 space-y-0.5 border-r border-navy-100 bg-white px-1.5 pt-12 shadow-xl">
          <p className="px-2 pb-2 text-xs font-semibold text-navy-700">BHQ Vendor Mgmt</p>
          {ADMIN_NAV.map((n) => (
            <Link key={n.to} to={n.to} data-plain className="flex items-center gap-2 rounded px-2 py-1.5 text-sm text-navy-900 hover:bg-orange-100">
              <span aria-hidden="true">{n.icon}</span>
              {n.label}
            </Link>
          ))}
        </nav>
      )}
    </div>
  );
}
