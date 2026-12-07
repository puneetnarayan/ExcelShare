import { useState } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import { AppLink } from '@/components/ui/AppLink';
import { Button } from '@/components/ui/Button';
import { useAuth } from '@/auth/AuthContext';
import { GlobalSearch } from './GlobalSearch';
import { SEARCH_SHORTCUT_LABEL, useSearchShortcut } from './search-shortcut';
import type { UserRole } from '@shared/constants';

export interface NavItem {
  to: string;
  label: string;
  end?: boolean;
  icon: string;
}

export const ADMIN_NAV: NavItem[] = [
  { to: '/admin', label: 'Dashboard', end: true, icon: '🏠' },
  { to: '/admin/search', label: 'Search', icon: '🔍' },
  { to: '/admin/vendors', label: 'Vendors', icon: '🏢' },
  { to: '/admin/categories', label: 'Packages', icon: '🗂️' },
  { to: '/admin/workbooks', label: 'Master workbooks', icon: '📊' },
  { to: '/admin/compare', label: 'Compare vendors', icon: '⚖️' },
  { to: '/admin/activity', label: 'Vendor activity', icon: '⏱️' },
  { to: '/admin/idle', label: 'Time untouched', icon: '🕒' },
  { to: '/admin/connections', label: 'Package connections', icon: '🔗' },
  { to: '/admin/storage', label: 'Storage usage (MB)', icon: '💾' },
];
const VENDOR_NAV: NavItem[] = [
  { to: '/vendor', label: 'My workbooks', end: true, icon: '📊' },
  { to: '/vendor/search', label: 'Search', icon: '🔍' },
];

interface SidebarPrefs {
  collapsed: boolean;
  pinned: boolean;
}
const PREFS_KEY = 'bhq.sidebar';
function loadPrefs(): SidebarPrefs {
  try {
    const v = JSON.parse(localStorage.getItem(PREFS_KEY) ?? 'null') as Partial<SidebarPrefs> | null;
    return { collapsed: v?.collapsed === true, pinned: v?.pinned !== false };
  } catch {
    return { collapsed: false, pinned: true };
  }
}

const ROLE_LABEL: Record<UserRole, string> = {
  ADMIN: 'Administrator',
  VENDOR_ADMIN: 'Vendor administrator',
  VENDOR_MEMBER: 'Vendor member',
};

export function AppShell() {
  const { state, logout } = useAuth();
  // The sidebar is always visible on the dashboard pages. Hamburger = collapse to an icon rail / expand.
  // Pin = keep it expanded; unpinned it stays a rail and opens (as an overlay) while the pointer is over it.
  const [prefs, setPrefs] = useState<SidebarPrefs>(loadPrefs);
  const [hover, setHover] = useState(false);
  const { pathname } = useLocation();
  useSearchShortcut();
  const editorPage = /^\/(admin\/workbooks|admin\/vendor-workbooks|vendor\/workbooks)\/[^/]+/.test(pathname) || pathname === '/admin/compare/view';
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
  const update = (next: Partial<SidebarPrefs>) =>
    setPrefs((p) => {
      const v = { ...p, ...next };
      try {
        localStorage.setItem(PREFS_KEY, JSON.stringify(v));
      } catch {
        /* storage unavailable: the choice just is not remembered */
      }
      return v;
    });
  const rail = prefs.collapsed || !prefs.pinned; // narrow icon rail at rest
  const open = !rail || (!prefs.pinned && hover); // labels shown
  const overlay = rail && open;

  return (
    <div className="flex min-h-screen bg-[#f6f8fb]">
      <div className={`hidden shrink-0 md:block ${rail ? 'w-11' : 'w-56'}`} aria-hidden="true" />
      <aside
        id="main-menu"
        data-testid="sidebar"
        data-open={open}
        data-pinned={prefs.pinned}
        onMouseEnter={() => setHover(true)}
        onMouseLeave={() => setHover(false)}
        className={`fixed inset-y-0 left-0 z-30 hidden flex-col pb-8 border-r border-navy-100 bg-white shadow-[1px_0_0_rgb(15_23_42/0.02)] transition-[width] duration-150 md:flex ${open ? 'w-56' : 'w-11'} ${overlay ? 'shadow-xl' : ''}`}
      >
        <div className="flex h-11 items-center gap-1 border-b border-navy-100 px-1.5">
          <button
            type="button"
            data-testid="menu-toggle"
            aria-controls="main-menu"
            aria-expanded={!prefs.collapsed}
            aria-label={prefs.collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            title={prefs.collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            onClick={() => update({ collapsed: !prefs.collapsed, pinned: true })}
            className="btn btn-ghost size-8 text-base"
          >
            <span aria-hidden="true">☰</span>
          </button>
          {open && (
            <>
              <div className="min-w-0 flex-1 leading-tight">
                <p className="truncate text-[13px] font-semibold tracking-tight text-navy-900">BHQ Vendor Mgmt</p>
                <p className="text-[10px] uppercase tracking-wider text-navy-500">JSW Steel</p>
              </div>
              <button
                type="button"
                data-testid="pin-toggle"
                aria-pressed={prefs.pinned}
                aria-label={prefs.pinned ? 'Unpin sidebar (collapse to icons, open on hover)' : 'Pin sidebar open'}
                title={prefs.pinned ? 'Unpin sidebar (collapse to icons, open on hover)' : 'Pin sidebar open'}
                onClick={() => update({ pinned: !prefs.pinned, collapsed: false })}
                className={`btn size-8 text-sm ${prefs.pinned ? 'btn-primary' : 'btn-ghost'}`}
              >
                <span aria-hidden="true" className={prefs.pinned ? '' : 'rotate-45'}>📌</span>
              </button>
            </>
          )}
        </div>
        <nav aria-label="Main" className="flex-1 space-y-0.5 overflow-y-auto p-1.5">
          {nav.map((item) => {
            const active = item.end ? pathname === item.to : pathname === item.to || pathname.startsWith(`${item.to}/`);
            return (
              <AppLink
                key={item.to}
                to={item.to}
                title={item.to.endsWith('/search') ? `${item.label} (${SEARCH_SHORTCUT_LABEL})` : item.label}
                data-plain
                aria-current={active ? 'page' : undefined}
                className={`flex items-center gap-2 rounded-md px-2 py-1.5 text-[13px] font-medium ${active ? 'bg-navy-50 text-navy-900 shadow-[inset_3px_0_0_var(--color-navy-700)]' : 'text-navy-600 hover:bg-navy-50 hover:text-navy-900'}`}
              >
                <span aria-hidden="true" className="w-5 shrink-0 text-center text-base">{item.icon}</span>
                {open && <span className="truncate">{item.label}</span>}
              </AppLink>
            );
          })}
        </nav>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        {__PREVIEW_BUILD__ && (
          <p role="note" className="bg-amber-100 px-4 py-1 text-center text-xs font-medium text-amber-900">
            Preview deployment · connected to the shared live database · create and change only TEST_ records
          </p>
        )}
        <header className="flex h-12 items-center justify-between gap-3 border-b border-navy-100 bg-white px-3 shadow-[0_1px_2px_rgb(15_23_42/0.04)] md:px-5">
          <div className="text-sm font-semibold text-navy-900 md:hidden">BHQ Vendor Management</div>
          <div className="hidden text-sm text-navy-500 md:block">{user.vendor ? `${user.vendor.name} (${user.vendor.code})` : 'BHQ Department'}</div>
          <div className="flex min-w-0 flex-1 justify-center"><GlobalSearch /></div>
          <div className="flex items-center gap-2">
            <div className="text-right leading-tight">
              <p className="text-[13px] font-medium text-navy-900">{user.displayName}</p>
              <p className="text-[10px] text-navy-500">{ROLE_LABEL[user.role]}</p>
            </div>
            <Button variant="secondary" size="sm" onClick={() => void logout()}>
              Sign out
            </Button>
          </div>
        </header>
        <nav aria-label="Main (mobile)" className="flex gap-1 overflow-x-auto border-b border-navy-100 bg-white px-2 py-1 md:hidden">
          {nav.map((item) => (
            <AppLink key={item.to} to={item.to} className="whitespace-nowrap rounded-md px-2 py-1 text-sm">
              {item.label}
            </AppLink>
          ))}
        </nav>
        <main className="min-w-0 flex-1 px-3 py-3 pb-10 md:px-5">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
