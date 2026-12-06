import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link } from '@/components/ui/AppLink';
import { Button } from '@/components/ui/Button';
import { useAuth } from '@/auth/AuthContext';

/**
 * One button that holds everything that normally sits around the grid on a workbook page: navigation, page details and
 * actions, the account. Keeps the whole window for the spreadsheet.
 */
export function PageMenu({ title, badge, children }: { title: string; badge?: ReactNode; children?: ReactNode }) {
  const { state, logout } = useAuth();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', away);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('mousedown', away);
      document.removeEventListener('keydown', esc);
    };
  }, [open]);
  if (state.status !== 'authenticated') return null;
  const { user } = state;
  const links: [string, string][] = user.role === 'ADMIN'
    ? [['/admin', 'Dashboard'], ['/admin/vendors', 'Vendors'], ['/admin/categories', 'Procurement categories'], ['/admin/workbooks', 'Master workbooks'], ['/admin/compare', 'Compare vendors'], ['/admin/activity', 'Vendor activity'], ['/admin/connections', 'Package connections'], ['/admin/storage', 'Storage usage (MB)']]
    : [['/vendor', 'My workbooks']];
  return (
    <div ref={box} className="relative">
      <Button data-testid="page-menu" size="sm" variant="secondary" aria-expanded={open} aria-haspopup="true" onClick={() => setOpen((o) => !o)}>
        <span aria-hidden="true">☰</span> Menu
      </Button>
      {open && (
        <div role="menu" data-testid="page-menu-panel" className="absolute left-0 top-8 z-50 w-80 max-w-[90vw] space-y-3 rounded-lg border border-navy-200 bg-white p-3 shadow-xl">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-semibold text-navy-900">{title}</span>
            {badge}
          </div>
          {__PREVIEW_BUILD__ && <p className="rounded bg-amber-100 px-2 py-1 text-xs text-amber-900">Preview deployment · shared live database · change only TEST_ records</p>}
          {children && <div className="space-y-2 border-t border-navy-100 pt-3">{children}</div>}
          <nav aria-label="Main" className="grid gap-0.5 border-t border-navy-100 pt-3">
            {links.map(([to, label]) => (
              <Link key={to} to={to} className="rounded px-2 py-1.5 text-sm hover:bg-orange-100">
                {label}
              </Link>
            ))}
          </nav>
          <div className="flex items-center justify-between border-t border-navy-100 pt-3">
            <div className="leading-tight">
              <p className="text-sm font-medium text-navy-900">{user.displayName}</p>
              <p className="text-[11px] text-navy-500">{user.role === 'ADMIN' ? 'Administrator' : user.vendor?.name ?? 'Vendor'}</p>
            </div>
            <Button variant="secondary" onClick={() => void logout()}>
              Sign out
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
