import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { SessionUser } from '@shared/schemas/auth';
import { ApiError, api } from '@/lib/api';
import { flushAllPending, hasUnsyncedWork, indexedDbStore } from '@/lib/draft-store';

type AuthState =
  | { status: 'loading'; user: null }
  | { status: 'anonymous'; user: null }
  | { status: 'authenticated'; user: SessionUser };

interface AuthContextValue {
  state: AuthState;
  login(email: string, password: string): Promise<SessionUser>;
  logout(): Promise<void>;
  /** Replaces the cached user (e.g. after the password was changed). UI state only. */
  setUser(user: SessionUser): void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

/**
 * Holds the signed-in user for UI purposes ONLY (menus, redirects). The server decides
 * access on every request; hiding a screen here is never a security control.
 */
export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthState>({ status: 'loading', user: null });

  useEffect(() => {
    let cancelled = false;
    api
      .get<{ user: SessionUser }>('/api/auth/me')
      .then(({ user }) => {
        // Local drafts of anyone else are removed as soon as we know who is signed in.
        void indexedDbStore.purgeExcept(user.id).catch(() => undefined);
        if (!cancelled) setState({ status: 'authenticated', user });
      })
      .catch((e: unknown) => {
        if (!(e instanceof ApiError) || e.status !== 401) console.warn('Session check failed');
        if (!cancelled) setState({ status: 'anonymous', user: null });
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const login = useCallback(async (email: string, password: string) => {
    const { user } = await api.post<{ user: SessionUser }>('/api/auth/login', { email, password });
    void indexedDbStore.purgeExcept(user.id).catch(() => undefined);
    setState({ status: 'authenticated', user });
    return user;
  }, []);

  const logout = useCallback(async () => {
    // Try to send unsynced edits first; if some remain (e.g. offline), ask before they are removed from this device.
    await flushAllPending();
    if (hasUnsyncedWork() && !window.confirm('Some changes could not be sent to the server yet. If you sign out now they will be discarded from this device. Sign out anyway?')) return;
    await indexedDbStore.clear().catch(() => undefined);
    try {
      await api.post('/api/auth/logout');
    } finally {
      setState({ status: 'anonymous', user: null });
    }
  }, []);

  const setUser = useCallback((user: SessionUser) => setState({ status: 'authenticated', user }), []);

  const value = useMemo(() => ({ state, login, logout, setUser }), [state, login, logout, setUser]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
}
