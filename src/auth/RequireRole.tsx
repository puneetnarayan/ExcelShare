import { Navigate, Outlet, useLocation } from 'react-router-dom';
import type { UserRole } from '@shared/constants';
import { Spinner } from '@/components/ui/Spinner';
import { useAuth } from './AuthContext';

export const homePathFor = (role: UserRole) => (role === 'ADMIN' ? '/admin/flow' : '/vendor');

/** Route guard for UX (redirects). The API independently enforces every permission. */
export function RequireRole({ roles }: { roles: readonly UserRole[] }) {
  const { state } = useAuth();
  const location = useLocation();
  if (state.status === 'loading') return <Spinner label="Checking session" fullScreen />;
  if (state.status === 'anonymous') return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  // Accounts holding an Admin-issued temporary password can only reach the change-password page.
  if (state.user.mustChangePassword) return <Navigate to="/change-password" replace />;
  if (!roles.includes(state.user.role)) return <Navigate to={homePathFor(state.user.role)} replace />;
  return <Outlet />;
}
