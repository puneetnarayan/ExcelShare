import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { APP, faviconHref, identityFor } from './tab-meta';

/** The refinement a page set for the path it is on (a loaded name); dropped as soon as the path changes. */
let override: { path: string; name: string; icon?: string } | null = null;

function apply(pathname: string): void {
  const base = identityFor(pathname);
  const o = override && override.path === pathname ? override : null;
  const title = o?.name ? `${o.name} · ${base.title}` : base.title;
  document.title = `${title} · ${APP}`;
  let link = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
  if (!link) {
    link = document.createElement('link');
    link.rel = 'icon';
    document.head.appendChild(link);
  }
  link.type = 'image/svg+xml';
  link.href = faviconHref(o?.icon ?? base.icon);
}

/** Mount once, inside the router: keeps the tab title and favicon in step with the current screen. */
export function TabIdentity(): null {
  const { pathname } = useLocation();
  useEffect(() => {
    if (override && override.path !== pathname) override = null;
    apply(pathname);
  }, [pathname]);
  return null;
}

/** A page that has loaded a real name (workbook, vendor, ...) shows it in the tab title. */
export function useTabName(name: string | null | undefined, icon?: string): void {
  const { pathname } = useLocation();
  useEffect(() => {
    if (!name) return;
    override = { path: pathname, name, icon };
    apply(pathname);
  }, [name, icon, pathname]);
}
