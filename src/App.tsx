import { Suspense, lazy } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { useAuth } from '@/auth/AuthContext';
import { TabIdentity } from '@/lib/tab-identity';
import { RequireRole, homePathFor } from '@/auth/RequireRole';
import { LiveShell } from '@/live/LiveShell';
import { Spinner } from '@/components/ui/Spinner';
import { LoginPage } from '@/pages/LoginPage';
import { ResetPasswordPage } from '@/pages/ResetPasswordPage';
import { NotFoundPage } from '@/pages/NotFoundPage';
import { ADMIN_PAGES, VENDOR_PAGES, type PageRoute } from '@/live/pages';
import { ChangePasswordPage } from '@/live/ChangePasswordPage';

// Compile-time gate: when demo mode is not allowed for this build (e.g. Production) the
// condition folds to `null` and the bundler drops the demo module entirely.
// Same idea for the first-Admin setup page: present only in Preview/dev builds (the API also refuses elsewhere).
const SetupPage = __SETUP_PAGE_ENABLED__ ? lazy(() => import('@/live/SetupPage')) : null;

const DemoApp = __DEMO_ENABLED__ ? lazy(() => import('@/demo/DemoApp')) : null;

function HomeRedirect() {
  const { state } = useAuth();
  if (state.status === 'loading') return <Spinner label="Loading" fullScreen />;
  return <Navigate to={state.status === 'authenticated' ? homePathFor(state.user.role) : '/login'} replace />;
}

const pageRoute = ({ path, Page, admin }: PageRoute) => <Route key={path} path={path} element={<Page {...(admin ? { admin } : {})} />} />;

export function App() {
  return (
    <>
    <TabIdentity />
    <Routes>
      <Route path="/" element={<HomeRedirect />} />
      <Route path="/login" element={<LoginPage />} />
      <Route path="/reset-password" element={<ResetPasswordPage />} />
      {SetupPage && (
        <Route
          path="/setup"
          element={
            <Suspense fallback={<Spinner label="Loading" fullScreen />}>
              <SetupPage />
            </Suspense>
          }
        />
      )}
      <Route path="/change-password" element={<ChangePasswordPage />} />

      <Route element={<RequireRole roles={['ADMIN']} />}>
        <Route element={<LiveShell />}>
          {ADMIN_PAGES.map(pageRoute)}
        </Route>
      </Route>

      <Route element={<RequireRole roles={['VENDOR_ADMIN', 'VENDOR_MEMBER']} />}>
        <Route element={<LiveShell />}>
          {VENDOR_PAGES.map(pageRoute)}
        </Route>
      </Route>

      {DemoApp && (
        <Route
          path="/demo/*"
          element={
            <Suspense fallback={<Spinner label="Loading demo" fullScreen />}>
              <DemoApp />
            </Suspense>
          }
        />
      )}

      <Route path="*" element={<NotFoundPage />} />
    </Routes>
    </>
  );
}
