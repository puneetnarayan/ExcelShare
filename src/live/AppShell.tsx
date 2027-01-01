import { useState } from 'react';
import { StatusBar } from './StatusBar';
import { Outlet, useLocation } from 'react-router-dom';
import { AppLink } from '@/components/ui/AppLink';
import { Button } from '@/components/ui/Button';
import { useAuth } from '@/auth/AuthContext';
import { useDepartment } from '@/live/department';
import { useAppSettings } from '@/lib/app-settings';
import { useAutoClose } from '@/lib/use-auto-close';
import { ALWAYS_OPEN_TABS } from '@shared/schemas/settings';
import { GlobalSearch } from './GlobalSearch';
import { PageFilter } from './PageFilter';
import { HeaderSlotContext } from './header-slot';
import { SEARCH_SHORTCUT_LABEL, useSearchShortcut } from './search-shortcut';
import { FLOW_TONES, type FlowTone } from '@/components/ui/flow-tones';
import type { UserRole } from '@shared/constants';

export interface NavItem {
  to: string;
  label: string;
  end?: boolean;
  icon: string;
}

export const ADMIN_NAV: NavItem[] = [
  { to: '/admin/setup', label: 'Setup guide', icon: '✅' },
  { to: '/admin/flow', label: 'Flow', icon: '🧭' },
  { to: '/admin', label: 'Dashboard', end: true, icon: '🏠' },
  { to: '/admin/search', label: 'Search', icon: '🔍' },
  { to: '/admin/departments', label: 'Departments', icon: '🏛️' },
  { to: '/admin/vendors', label: 'Vendor/User', icon: '🏢' },
  { to: '/admin/categories', label: 'Packages', icon: '🗂️' },
  { to: '/admin/workbooks', label: 'Master workbooks', icon: '📊' },
  { to: '/admin/archived', label: 'Archived', icon: '🗄️' },
  { to: '/admin/compare', label: 'Compare vendors', icon: '⚖️' },
  { to: '/admin/activity', label: 'Vendor activity', icon: '⏱️' },
  { to: '/admin/idle', label: 'Time untouched', icon: '🕒' },
  { to: '/admin/connections', label: 'Package connections', icon: '🔗' },
  { to: '/admin/storage', label: 'Storage usage (MB)', icon: '💾' },
  { to: '/admin/network', label: 'Network transfer (MB)', icon: '📡' },
  { to: '/admin/network-usage', label: 'Network usage by action', icon: '🧾' },
  { to: '/admin/network-graph', label: 'Network graph', icon: '📈' },
  { to: '/admin/network-tabs', label: 'Network usage by browser tab', icon: '🗔' },
  { to: '/admin/opening-times', label: 'Workbook opening times', icon: '⏳' },
  { to: '/admin/config', label: 'Config', icon: '⚙️' },
  { to: '/admin/help', label: 'Help', icon: '❓' },
];
const VENDOR_NAV: NavItem[] = [
  { to: '/vendor', label: 'My workbooks', end: true, icon: '📊' },
  { to: '/vendor/search', label: 'Search', icon: '🔍' },
];

const ARCHIVED_SUB = [
  { type: 'all', label: 'Everything' },
  { type: 'package', label: 'Packages' },
  { type: 'vendor', label: 'Vendors' },
  { type: 'workbook', label: 'Master workbooks' },
  { type: 'user', label: 'Users' },
  { type: 'department', label: 'Departments' },
];

/** Line icons for the sidebar (replace the emoji in `NavItem.icon`, which other components still read). */
const ICON_PATHS: Record<string, string> = {
  '🧭': 'M4 6h6v4H4zM14 4h6v4h-6zM14 14h6v6h-6zM10 8h4M17 8v6M10 8v8h4',
  '🏠': 'M3 11l9-8 9 8M5 10v10h5v-6h4v6h5V10',
  '🔍': 'M11 4a7 7 0 100 14 7 7 0 000-14zM21 21l-4.3-4.3',
  '🏛️': 'M3 10l9-6 9 6M5 10v8M9 10v8M15 10v8M19 10v8M3 21h18M3 18h18',
  '🏢': 'M4 21V5l8-2v18M12 9h8v12M7 8h2M7 12h2M7 16h2M15 13h2M15 17h2M3 21h18',
  '🗂️': 'M3 7a2 2 0 012-2h4l2 2h8a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2z',
  '📊': 'M4 20V10M10 20V4M16 20v-7M22 20H2',
  '🗄️': 'M3 5h18v4H3zM5 9v10h14V9M10 13h4',
  '⚖️': 'M12 3v18M6 21h12M4 7h16M4 7l-2.5 7a3 3 0 005 0zM20 7l-2.5 7a3 3 0 005 0z',
  '⏱️': 'M12 6a8 8 0 100 16 8 8 0 000-16zM12 10v4l2 2M9 2h6',
  '🕒': 'M12 3a9 9 0 100 18 9 9 0 000-18zM12 7v5l3 2',
  '🔗': 'M10 14a4 4 0 005.7 0l3-3a4 4 0 00-5.7-5.7l-1 1M14 10a4 4 0 00-5.7 0l-3 3a4 4 0 005.7 5.7l1-1',
  '⚙️': 'M12 9a3 3 0 100 6 3 3 0 000-6zM19.4 15a1.7 1.7 0 00.3 1.8l.1.1a2 2 0 11-2.8 2.8l-.1-.1a1.7 1.7 0 00-1.8-.3 1.7 1.7 0 00-1 1.5V21a2 2 0 11-4 0v-.1a1.7 1.7 0 00-1.1-1.5 1.7 1.7 0 00-1.8.3l-.1.1a2 2 0 11-2.8-2.8l.1-.1a1.7 1.7 0 00.3-1.8 1.7 1.7 0 00-1.5-1H3a2 2 0 110-4h.1a1.7 1.7 0 001.5-1.1 1.7 1.7 0 00-.3-1.8l-.1-.1a2 2 0 112.8-2.8l.1.1a1.7 1.7 0 001.8.3H9a1.7 1.7 0 001-1.5V3a2 2 0 114 0v.1a1.7 1.7 0 001 1.5 1.7 1.7 0 001.8-.3l.1-.1a2 2 0 112.8 2.8l-.1.1a1.7 1.7 0 00-.3 1.8V9a1.7 1.7 0 001.5 1H21a2 2 0 110 4h-.1a1.7 1.7 0 00-1.5 1z',
  '✅': 'M4 6l1.5 1.5L8.5 4.5M12 6h8M4 12.5L5.5 14l3-3M12 12.5h8M4 19l1.5 1.5 3-3M12 19h8',
  '❓': 'M12 3a9 9 0 100 18 9 9 0 000-18zM9.3 9.2a2.8 2.8 0 015.4 1c0 1.9-2.7 2.3-2.7 4M12 17.2v.1',
  '📡': 'M5 12a7 7 0 0114 0M8 12a4 4 0 018 0M12 12v8M9 20h6',
  '🧾': 'M7 3h10v18l-2-1.5-2 1.5-2-1.5L9 21l-2-1.5zM9.5 8h5M9.5 12h5',
  '📈': 'M4 19V5M4 19h16M7 15l4-5 3 3 5-7',
  '🗔': 'M3 5h18v14H3zM3 9h18M8 5v4',
  '⏳': 'M7 3h10M7 21h10M8 3v3.5L12 12l4-5.5V3M8 21v-3.5L12 12l4 5.5V21',
  '💾': 'M4 6c0-1.7 3.6-3 8-3s8 1.3 8 3-3.6 3-8 3-8-1.3-8-3zM4 6v6c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12v6c0 1.7 3.6 3 8 3s8-1.3 8-3v-6',
};
/** The pastel tile behind each icon. */
const ICON_TONES: Record<string, FlowTone> = { '✅': 'amber', '❓': 'lav', '🧭': 'lav', '🏠': 'sky', '🔍': 'mint', '🏛️': 'peach', '🏢': 'blue', '🗂️': 'amber', '📊': 'green', '🗄️': 'grey', '⚖️': 'lav', '⏱️': 'sky', '🕒': 'mint', '🔗': 'peach', '💾': 'blue', '📡': 'sky', '🧾': 'amber', '📈': 'mint', '🗔': 'peach', '⏳': 'green', '⚙️': 'grey' };
export function NavTile({ icon }: { icon: string }) {
  const c = FLOW_TONES[ICON_TONES[icon] ?? 'grey'];
  return (
    <span className="grid size-[26px] shrink-0 place-items-center rounded-lg border" style={{ background: c.fill, borderColor: c.stroke, color: c.text }}>
      <NavIcon icon={icon} />
    </span>
  );
}
/** Pages switched off in Config are not listed in any menu; the Dashboard and Config always are. */
export const isTabHidden = (blockedTabs: readonly string[], to: string) => blockedTabs.includes(to) && !ALWAYS_OPEN_TABS.includes(to);

function NavIcon({ icon }: { icon: string }) {
  const d = ICON_PATHS[icon];
  if (!d) return <span aria-hidden="true">{icon}</span>;
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className="size-[15px]" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d={d} />
    </svg>
  );
}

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
  const [headerSlot, setHeaderSlot] = useState<HTMLElement | null>(null);
  const { pathname, search } = useLocation();
  const dept = useDepartment();
  useSearchShortcut();
  const settings = useAppSettings();
  const isBlocked = (to: string) => isTabHidden(settings.blockedTabs, to);
  const blockedHere = ADMIN_NAV.find((i) => !i.end && isBlocked(i.to) && (pathname === i.to || pathname.startsWith(`${i.to}/`)));
  const editorPage = /^\/(admin\/workbooks|admin\/vendor-workbooks|vendor\/workbooks)\/[^/]+/.test(pathname) || pathname === '/admin/compare/view';
  if (state.status !== 'authenticated') return null;
  const { user } = state;
  const nav = (user.role === 'ADMIN' ? ADMIN_NAV : VENDOR_NAV).filter((i) => dept.isSuper || user.role !== 'ADMIN' || (i.to !== '/admin/storage' && i.to !== '/admin/network' && i.to !== '/admin/network-usage' && i.to !== '/admin/network-graph' && i.to !== '/admin/network-tabs' && i.to !== '/admin/config')) // the shared storage report is for the super admin
    .filter((i) => user.role !== 'ADMIN' || !isBlocked(i.to))
    .map((i) => (i.to === '/admin/departments' && !dept.isSuper ? { ...i, label: 'Administrators' } : i));
  const deptName = user.role === 'ADMIN' ? (dept.current?.name ?? 'BHQ') : (user.department?.name ?? 'BHQ');
  if (editorPage) {
    // Workbook pages: no sidebar, banner or header; the page offers a single Menu button instead.
    return (
      <div className="min-h-screen bg-navy-50/40">
        <main className="min-w-0 p-1">
          <HeaderSlotContext.Provider value={headerSlot}>
            {user.role === 'ADMIN' && blockedHere ? <BlockedPage label={blockedHere.label} /> : <Outlet key={dept.epoch} />}
          </HeaderSlotContext.Provider>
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
    <div className="flex min-h-screen bg-[#f8f9fd]">
      <div className={`hidden shrink-0 md:block ${rail ? 'w-12' : 'w-[232px]'}`} aria-hidden="true" />
      <aside
        id="main-menu"
        data-testid="sidebar"
        data-open={open}
        data-pinned={prefs.pinned}
        onMouseEnter={() => setHover(true)}
        onMouseLeave={() => setHover(false)}
        className={`fixed inset-y-0 left-0 z-30 hidden flex-col border-r border-lav-200 bg-lav-50 text-navy-700 transition-[width] duration-150 md:flex ${open ? 'w-[232px]' : 'w-12'} ${overlay ? 'shadow-xl' : ''}`}
      >
        <div className="flex h-12 items-center gap-1 border-b border-lav-200 px-2">
          <button
            type="button"
            data-testid="menu-toggle"
            aria-controls="main-menu"
            aria-expanded={!prefs.collapsed}
            aria-label={prefs.collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            title={prefs.collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            onClick={() => update({ collapsed: !prefs.collapsed, pinned: true })}
            className="btn btn-ghost size-8 text-base !border-lav-200 !bg-white !text-lav-800 hover:!bg-lav-100"
          >
            <span aria-hidden="true">☰</span>
          </button>
          {open && (
            <>
              <div className="min-w-0 flex-1 leading-tight">
                <p className="truncate text-[13px] font-semibold tracking-tight text-lav-900">{deptName}</p>
                <p className="truncate text-[10px] uppercase tracking-wider text-lav-700">Vendors · JSW Steel</p>
              </div>
              <button
                type="button"
                data-testid="pin-toggle"
                aria-pressed={prefs.pinned}
                aria-label={prefs.pinned ? 'Unpin sidebar (collapse to icons, open on hover)' : 'Pin sidebar open'}
                title={prefs.pinned ? 'Unpin sidebar (collapse to icons, open on hover)' : 'Pin sidebar open'}
                onClick={() => update({ pinned: !prefs.pinned, collapsed: false })}
                className={`btn size-8 text-sm !border-lav-200 !text-lav-800 hover:!bg-lav-100 ${prefs.pinned ? '!bg-lav-100' : '!bg-white'}`}
              >
                <span aria-hidden="true" className={prefs.pinned ? '' : 'rotate-45'}>📌</span>
              </button>
            </>
          )}
        </div>
        {open && user.role === 'ADMIN' && dept.departments.length > 0 && (
          <div className="border-b border-lav-200 px-2 py-2" data-testid="department-switcher">
            <label htmlFor="dept-select" className="mb-1 block text-[10px] uppercase tracking-wider text-lav-700">Department</label>
            {dept.isSuper ? (
              <select
                id="dept-select"
                value={dept.current?.id ?? ''}
                onChange={(e) => dept.select(e.target.value)}
                className="h-8 w-full rounded-md border border-lav-200 bg-white px-2 text-[13px] text-navy-800"
              >
                {dept.departments.filter((d) => d.status === 'ACTIVE').map((d) => (
                  <option key={d.id} value={d.id} className="text-navy-900">{d.name}</option>
                ))}
              </select>
            ) : (
              <p className="truncate text-[13px] font-medium text-lav-900">{dept.current?.name}</p>
            )}
          </div>
        )}
        <nav aria-label="Main" className="flex-1 space-y-0.5 overflow-y-auto p-1.5">
          {nav.map((item) => {
            const active = item.end ? pathname === item.to : pathname === item.to || pathname.startsWith(`${item.to}/`);
            return (
              <div key={item.to}>
              <AppLink
                to={item.to}
                title={item.to.endsWith('/search') ? `${item.label} (${SEARCH_SHORTCUT_LABEL})` : item.label}
                data-plain
                aria-current={active ? 'page' : undefined}
                className={`flex items-center gap-2 rounded-lg px-1.5 py-1 text-[13px] ${active ? 'bg-white font-semibold text-lav-900 shadow-[inset_4px_0_0_#b9acdf,0_1px_3px_rgb(74_63_122/0.15)]' : 'font-medium text-navy-600 hover:bg-white/70 hover:text-lav-900'}`}
              >
                <NavTile icon={item.icon} />
                {open && <span className="leading-tight">{item.label}</span>}
              </AppLink>
              {open && item.to === '/admin/archived' && pathname.startsWith('/admin/archived') && (
                <div className="ml-7 mt-0.5 space-y-0.5 border-l border-lav-300 pl-2" data-testid="archived-sub">
                  {ARCHIVED_SUB.map((sub) => {
                    const on = (new URLSearchParams(search).get('type') ?? 'all') === sub.type;
                    return (
                      <AppLink key={sub.type} to={sub.type === 'all' ? '/admin/archived' : `/admin/archived?type=${sub.type}`} data-plain data-testid={`archived-sub-${sub.type}`} aria-current={on ? 'true' : undefined} className={`block rounded px-2 py-1 text-xs ${on ? 'bg-white font-semibold text-lav-900' : 'text-lav-700 hover:bg-white/70 hover:text-lav-900'}`}>
                        {sub.label}
                      </AppLink>
                    );
                  })}
                </div>
              )}
              </div>
            );
          })}
        </nav>
        <StatusBar open={open} />
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        {__PREVIEW_BUILD__ && (
          <p role="note" className="bg-amber-100 px-4 py-1 text-center text-xs font-medium text-amber-900">
            Preview deployment · connected to the shared live database · create and change only TEST_ records
          </p>
        )}
        <header className="flex h-12 items-center justify-between gap-3 border-b border-navy-100 bg-white px-3 shadow-[0_1px_2px_rgb(15_23_42/0.04)] md:px-5">
          <div className="text-sm font-semibold text-navy-900 md:hidden">{deptName} Vendor Management</div>
          <div className="hidden text-sm text-navy-500 md:block">{user.vendor ? `${user.vendor.name} (${user.vendor.code})` : `${deptName} Department`}</div>
          <div className="flex min-w-0 flex-1 items-center justify-center gap-2"><GlobalSearch /><PageFilter key={pathname} /><div ref={setHeaderSlot} className="flex shrink-0 items-center gap-2" data-testid="header-slot" /></div>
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
          <HeaderSlotContext.Provider value={headerSlot}>
            {user.role === 'ADMIN' && blockedHere ? <BlockedPage label={blockedHere.label} /> : <Outlet key={dept.epoch} />}
          </HeaderSlotContext.Provider>
        </main>
      </div>
    </div>
  );
}

/** A page the Admin switched off in Config: it shows this note and sends nothing to the server. */
function BlockedPage({ label }: { label: string }) {
  const [shown, setShown] = useState(true);
  useAutoClose(true, () => setShown(false));
  return (
    <div data-testid="blocked-page" className="p-6 text-sm text-navy-700">
      <p className="font-medium text-navy-900">The “{label}” page is switched off in Config.</p>
      {shown && <p role="alert" className="mt-2 inline-block rounded-md border border-lav-300 bg-lav-100 px-3 py-1.5 text-lav-900">This page is not available.</p>}
    </div>
  );
}
