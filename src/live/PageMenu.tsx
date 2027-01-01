import { useRef, useState, type ReactNode } from 'react';
import { useClickAway } from '@/lib/use-click-away';
import { Link } from '@/components/ui/AppLink';
import { Button } from '@/components/ui/Button';
import { useAuth } from '@/auth/AuthContext';
import { useAppSettings } from '@/lib/app-settings';
import { isTabHidden } from './AppShell';
import { GlobalSearch } from './GlobalSearch';

/**
 * One button that holds everything that normally sits around the grid on a workbook page: navigation, page details and
 * actions, the account. Keeps the whole window for the spreadsheet.
 */
export function PageMenu({ title, badge, children }: { title: string; badge?: ReactNode; children?: ReactNode }) {
  const { state, logout } = useAuth();
  const [open, setOpen] = useState(false);
  const { blockedTabs } = useAppSettings();
  const box = useRef<HTMLDivElement>(null);
  useClickAway(open, (t) => !!box.current?.contains(t), () => setOpen(false));
  if (state.status !== 'authenticated') return null;
  const { user } = state;
  const links: [string, string][] = user.role === 'ADMIN'
    ? [['/admin', 'Dashboard'], ['/admin/search', 'Search'], ['/admin/vendors', 'Vendor/User'], ['/admin/categories', 'Packages'], ['/admin/workbooks', 'Master workbooks'], ['/admin/compare', 'Compare vendors'], ['/admin/activity', 'Vendor activity'], ['/admin/idle', 'Time untouched'], ['/admin/connections', 'Package connections'], ['/admin/flow', 'Flow'], ['/admin/storage', 'Storage usage (MB)'], ['/admin/network', 'Network transfer (MB)'], ['/admin/network-usage', 'Network usage by action'], ['/admin/network-graph', 'Network graph'], ['/admin/network-tabs', 'Network usage by browser tab'], ['/admin/opening-times', 'Workbook opening times'], ['/admin/setup', 'Setup guide'], ['/admin/config', 'Config'], ['/admin/help', 'Help']]
    : [['/vendor', 'My workbooks'], ['/vendor/search', 'Search']];
  return (
    <div className="flex items-center gap-2">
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
            {links.filter(([to]) => !isTabHidden(blockedTabs, to)).map(([to, label]) => (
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
    <GlobalSearch compact />
    </div>
  );
}
