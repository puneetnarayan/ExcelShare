import { NavLink, Outlet, useLocation } from 'react-router-dom';

interface NavItem {
  to: string;
  label: string;
  end?: boolean;
}

const ADMIN_NAV: NavItem[] = [
  { to: '/demo/admin', label: 'Dashboard', end: true },
  { to: '/demo/admin/vendors', label: 'Vendors' },
  { to: '/demo/admin/categories', label: 'Procurement categories' },
  { to: '/demo/admin/workbooks', label: 'Master workbooks' },
];
const VENDOR_NAV: NavItem[] = [{ to: '/demo/vendor', label: 'My workbooks', end: true }];

/**
 * Layout for the demo. Mirrors AppShell visually but is deliberately separate: it never
 * touches AuthContext, so no real user data can appear and no identity is implied.
 */
export function DemoShell() {
  const { pathname } = useLocation();
  const vendorView = pathname.startsWith('/demo/vendor');
  const nav = vendorView ? VENDOR_NAV : ADMIN_NAV;

  return (
    <div className="flex min-h-screen flex-col bg-navy-50/40">
      <div role="status" data-testid="demo-banner" className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-300 bg-amber-100 px-4 py-2 text-sm text-amber-950">
        <span>
          <strong>Demo Mode</strong> — you are not signed in. Everything here is sample data in your browser; nothing reads or changes real records.
        </span>
        <NavLink to="/login" className="font-medium underline underline-offset-2">
          Exit demo
        </NavLink>
      </div>

      <div className="flex flex-1">
        <aside className="hidden w-60 shrink-0 flex-col border-r border-navy-100 bg-white md:flex">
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
                className={({ isActive }) => `block rounded-md px-3 py-2 text-sm font-medium ${isActive ? 'bg-navy-900 text-white' : 'text-navy-700 hover:bg-navy-50'}`}
              >
                {item.label}
              </NavLink>
            ))}
          </nav>
          <p className="border-t border-navy-100 px-5 py-3 text-[11px] text-navy-400">Demo · sample data</p>
        </aside>

        <div className="flex min-w-0 flex-1 flex-col">
          <header className="flex h-14 items-center justify-between gap-3 border-b border-navy-100 bg-white px-4 md:px-8">
            <div className="text-sm font-semibold text-navy-900 md:hidden">BHQ Vendor Management</div>
            <div role="group" aria-label="Preview as" className="flex items-center gap-1 rounded-md border border-navy-200 p-0.5 text-sm">
              <NavLink to="/demo/admin" className={`rounded px-3 py-1 ${!vendorView ? 'bg-navy-900 text-white' : 'text-navy-700 hover:bg-navy-50'}`}>
                Admin screens
              </NavLink>
              <NavLink to="/demo/vendor" className={`rounded px-3 py-1 ${vendorView ? 'bg-navy-900 text-white' : 'text-navy-700 hover:bg-navy-50'}`}>
                Vendor screens
              </NavLink>
            </div>
            <p className="text-right text-xs leading-tight text-navy-500">
              Demo visitor
              <br />
              no account · no permissions
            </p>
          </header>
          <nav aria-label="Main (mobile)" className="flex gap-1 overflow-x-auto border-b border-navy-100 bg-white px-3 py-2 md:hidden">
            {nav.map((item) => (
              <NavLink key={item.to} to={item.to} end={item.end} className={({ isActive }) => `whitespace-nowrap rounded-md px-3 py-1.5 text-sm ${isActive ? 'bg-navy-900 text-white' : 'text-navy-700'}`}>
                {item.label}
              </NavLink>
            ))}
          </nav>
          <main className="min-w-0 flex-1 px-4 py-6 md:px-8">
            <Outlet />
          </main>
        </div>
      </div>
    </div>
  );
}
