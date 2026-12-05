import { useState } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { Button } from '@/components/ui/Button';
import { useAuth } from '@/auth/AuthContext';
import type { UserRole } from '@shared/constants';

interface NavItem {
  to: string;
  label: string;
  end?: boolean;
}

const ADMIN_NAV: NavItem[] = [
  { to: '/admin', label: 'Dashboard', end: true },
  { to: '/admin/vendors', label: 'Vendors' },
  { to: '/admin/categories', label: 'Procurement categories' },
  { to: '/admin/workbooks', label: 'Master workbooks' },
  { to: '/admin/compare', label: 'Compare vendors' },
  { to: '/admin/activity', label: 'Vendor activity' },
];
const VENDOR_NAV: NavItem[] = [{ to: '/vendor', label: 'My workbooks', end: true }];

const ROLE_LABEL: Record<UserRole, string> = {
  ADMIN: 'Administrator',
  VENDOR_ADMIN: 'Vendor administrator',
  VENDOR_MEMBER: 'Vendor member',
};

export function AppShell() {
  const { state, logout } = useAuth();
  // Menu is collapsed by default so pages (above all the workbook grid) get the full width; the header button opens it.
  const [menuOpen, setMenuOpen] = useState(false);
  const { pathname } = useLocation();
  const editorPage = /^\/(admin\/workbooks|admin\/vendor-workbooks|vendor\/workbooks)\/[^/]+/.test(pathname);
  if (state.status !== 'authenticated') return null;
  const { user } = state;
  const nav = user.role === 'ADMIN' ? ADMIN_NAV : VENDOR_NAV;
  if (editorPage) {
    // Workbook pages: no sidebar, banner or header; the page offers a single Menu button instead.
    return (
      <div className="min-h-screen bg-navy-50/40">
        <main className="min-w-0 p-1">
          <Outlet />
        </main>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen bg-navy-50/40">
      <aside id="main-menu" data-open={menuOpen} className={`${menuOpen ? 'md:flex' : ''} hidden w-60 shrink-0 flex-col border-r border-navy-100 bg-white`}>
        <div className="flex h-14 items-center gap-2.5 border-b border-navy-100 px-5">
          <span className="grid size-7 place-items-center rounded-md bg-navy-900 text-xs font-bold text-white">B</span>
          <div className="leading-tight">
            <p className="text-sm font-semibold text-navy-900">BHQ Vendor Management</p>
            <p className="text-[11px] text-navy-500">JSW Steel</p>
          </div>
        </div>
        <nav aria-label="Main" className="flex-1 space-y-0.5 p-3">
          {nav.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              className={({ isActive }) =>
                `block rounded-md px-3 py-2 text-sm font-medium ${isActive ? 'bg-navy-900 text-white' : 'text-navy-700 hover:bg-navy-50'}`
              }
            >
              {item.label}
            </NavLink>
          ))}
        </nav>
        <p className="border-t border-navy-100 px-5 py-3 text-[11px] text-navy-400">Phase 2A · Admin management</p>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        {__PREVIEW_BUILD__ && (
          <p role="note" className="bg-amber-100 px-4 py-1.5 text-center text-xs font-medium text-amber-900">
            Preview deployment · connected to the shared live database · create and change only TEST_ records
          </p>
        )}
        <header className="flex h-14 items-center justify-between gap-3 border-b border-navy-100 bg-white px-4 md:px-8">
          <button
            type="button"
            data-testid="menu-toggle"
            aria-controls="main-menu"
            aria-expanded={menuOpen}
            aria-label={menuOpen ? 'Hide menu' : 'Show menu'}
            title={menuOpen ? 'Hide menu' : 'Show menu'}
            onClick={() => setMenuOpen((o) => !o)}
            className="hidden size-9 place-items-center rounded-md border border-navy-100 text-navy-700 hover:bg-navy-50 md:grid"
          >
            <span aria-hidden="true">☰</span>
          </button>
          <div className="text-sm font-semibold text-navy-900 md:hidden">BHQ Vendor Management</div>
          <div className="hidden flex-1 text-sm text-navy-500 md:block">{user.vendor ? `${user.vendor.name} (${user.vendor.code})` : 'BHQ Department'}</div>
          <div className="flex items-center gap-3">
            <div className="text-right leading-tight">
              <p className="text-sm font-medium text-navy-900">{user.displayName}</p>
              <p className="text-[11px] text-navy-500">{ROLE_LABEL[user.role]}</p>
            </div>
            <Button variant="secondary" onClick={() => void logout()}>
              Sign out
            </Button>
          </div>
        </header>
        <nav aria-label="Main (mobile)" className="flex gap-1 overflow-x-auto border-b border-navy-100 bg-white px-3 py-2 md:hidden">
          {nav.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              className={({ isActive }) => `whitespace-nowrap rounded-md px-3 py-1.5 text-sm ${isActive ? 'bg-navy-900 text-white' : 'text-navy-700'}`}
            >
              {item.label}
            </NavLink>
          ))}
        </nav>
        <main className={`min-w-0 flex-1 ${editorPage ? 'px-2 py-3 pb-8' : 'px-4 py-6 pb-12 md:px-8'}`}>
          <Outlet />
        </main>
      </div>
    </div>
  );
}
