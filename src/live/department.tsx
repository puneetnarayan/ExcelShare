import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { isSuperAdmin } from '@shared/schemas/auth';
import type { DepartmentRow } from '@shared/schemas/department';
import { useAuth } from '@/auth/AuthContext';
import { adminApi } from '@/lib/admin-api';
import { setApiDepartment } from '@/lib/api';

const KEY = 'bhq.department';
/** The department of THIS tab only (a link such as "?dept=<id>" from the Departments page); other tabs keep theirs. */
const TAB_KEY = 'bhq.department.tab';

/** Department chosen for this tab: the ?dept= link first, then what this tab chose before, then the one remembered for the browser. */
function initialDepartment(): string | null {
  try {
    const url = new URL(window.location.href);
    const fromLink = url.searchParams.get('dept');
    if (fromLink) {
      sessionStorage.setItem(TAB_KEY, fromLink);
      url.searchParams.delete('dept');
      window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash);
      return fromLink;
    }
    return sessionStorage.getItem(TAB_KEY) ?? localStorage.getItem(KEY);
  } catch {
    return null;
  }
}

/** The departments, asked for while the sign-in is still being checked (see main.tsx); used once, by the first load below. */
let early: ReturnType<typeof adminApi.listDepartments> | null = null;
export function startDepartments(): void {
  early = adminApi.listDepartments();
  early.catch(() => undefined); // not signed in, or not an Admin: the normal request below reports real problems
}
function firstDepartments(): ReturnType<typeof adminApi.listDepartments> {
  const started = early;
  early = null;
  return started ? started.catch(() => adminApi.listDepartments()) : adminApi.listDepartments();
}

interface DepartmentContextValue {
  /** Departments the signed-in administrator can reach (all for the super admin, one for a department administrator). */
  departments: DepartmentRow[];
  /** The department every admin screen is showing. */
  current: DepartmentRow | null;
  isSuper: boolean;
  /** Changes whenever the screens must reload (department switched). */
  epoch: string;
  select(id: string): void;
  reload(): Promise<void>;
}
const Ctx = createContext<DepartmentContextValue | null>(null);

export const useDepartment = (): DepartmentContextValue =>
  useContext(Ctx) ?? { departments: [], current: null, isSuper: false, epoch: 'none', select: () => undefined, reload: async () => undefined };

/** Admin screens only: loads the departments and applies the chosen one to every API request before anything is shown. */
export function DepartmentProvider({ children }: { children: ReactNode }) {
  const { state } = useAuth();
  const user = state.status === 'authenticated' ? state.user : null;
  const isAdmin = user?.role === 'ADMIN';
  const isSuper = !!user && isSuperAdmin(user);
  const [departments, setDepartments] = useState<DepartmentRow[] | null>(null);
  const [chosen, setChosen] = useState<string | null>(initialDepartment);
  const [failed, setFailed] = useState<string | null>(null);

  const reload = useCallback(async () => {
    try {
      const { departments: list } = await firstDepartments();
      setDepartments(list);
      setFailed(null);
    } catch (e) {
      setFailed(e instanceof Error ? e.message : 'Could not load departments');
      setDepartments([]);
    }
  }, []);
  useEffect(() => {
    // Loading from the server is a legitimate synchronisation with an external system.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (isAdmin) void reload();
  }, [isAdmin, reload]);

  const active = (departments ?? []).filter((d) => d.status === 'ACTIVE');
  const current = !isAdmin
    ? null
    : isSuper
      ? (active.find((d) => d.id === chosen) ?? active.find((d) => d.code === 'BHQ') ?? active[0] ?? null)
      : (departments ?? [])[0] ?? null;

  // Applied during render so the very first request of every screen already carries it.
  setApiDepartment(isSuper && current ? current.id : null);

  const select = useCallback((id: string) => {
    try {
      localStorage.setItem(KEY, id);
      sessionStorage.setItem(TAB_KEY, id);
    } catch {
      /* not remembered */
    }
    setChosen(id);
  }, []);

  const value = useMemo<DepartmentContextValue>(
    () => ({ departments: departments ?? [], current, isSuper, epoch: current?.id ?? 'none', select, reload }),
    [departments, current, isSuper, select, reload],
  );

  if (isAdmin && departments === null) return <p className="p-6 text-sm text-navy-500">Loading…</p>;
  if (isAdmin && failed) return <p role="alert" className="p-6 text-sm text-red-700">{failed}</p>;
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
