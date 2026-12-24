import { LiveDepartmentsPage } from '@/live/LiveDepartmentsPage';
import { Suspense, lazy } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { useAuth } from '@/auth/AuthContext';
import { TabIdentity } from '@/lib/tab-identity';
import { RequireRole, homePathFor } from '@/auth/RequireRole';
import { LiveShell } from '@/live/LiveShell';
import { Spinner } from '@/components/ui/Spinner';
import { LoginPage } from '@/pages/LoginPage';
import { NotFoundPage } from '@/pages/NotFoundPage';
import { ChangePasswordPage } from '@/live/ChangePasswordPage';
import { LiveAdminDashboard } from '@/live/LiveAdminDashboard';
import { LiveComparisonPage } from '@/live/LiveComparisonPage';
import { LiveConnectionsPage } from '@/live/LiveConnectionsPage';
import { LiveFlowPage } from '@/live/LiveFlowPage';
import { LiveStoragePage } from '@/live/LiveStoragePage';
import { LiveNetworkGraphPage } from '@/live/LiveNetworkGraphPage';
import { LiveNetworkPage } from '@/live/LiveNetworkPage';
import { LiveNetworkTabsPage } from '@/live/LiveNetworkTabsPage';
import { LiveNetworkUsagePage } from '@/live/LiveNetworkUsagePage';
import { LiveConfigPage } from '@/live/LiveConfigPage';
import { LiveOpeningTimesPage } from '@/live/LiveOpeningTimesPage';
import { LiveIdlePage } from '@/live/LiveIdlePage';
import { LiveComparisonViewPage } from '@/live/LiveComparisonViewPage';
import { LiveActivityPage } from '@/live/LiveActivityPage';
import { LiveArchivedPage } from '@/live/LiveArchivedPage';
import { LiveCategoriesPage } from '@/live/LiveCategoriesPage';
import { LiveMasterWorkbooksPage } from '@/live/LiveMasterWorkbooksPage';
import { WorkbookEditorPage } from '@/live/WorkbookEditorPage';
import { LiveVendorDetailPage } from '@/live/LiveVendorDetailPage';
import { LiveVendorHome } from '@/live/LiveVendorHome';
import { VendorWorkbookPage } from '@/live/VendorWorkbookPage';
import { LiveVendorsPage } from '@/live/LiveVendorsPage';
import { SearchPage } from '@/live/SearchPage';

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

export function App() {
  return (
    <>
    <TabIdentity />
    <Routes>
      <Route path="/" element={<HomeRedirect />} />
      <Route path="/login" element={<LoginPage />} />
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
          <Route path="/admin" element={<LiveAdminDashboard />} />
          <Route path="/admin/search" element={<SearchPage />} />
          <Route path="/admin/departments" element={<LiveDepartmentsPage />} />
          <Route path="/admin/vendors" element={<LiveVendorsPage />} />
          <Route path="/admin/vendors/:id" element={<LiveVendorDetailPage />} />
          <Route path="/admin/archived" element={<LiveArchivedPage />} />
          <Route path="/admin/compare" element={<LiveComparisonPage />} />
          <Route path="/admin/compare/view" element={<LiveComparisonViewPage />} />
          <Route path="/admin/activity" element={<LiveActivityPage />} />
          <Route path="/admin/connections" element={<LiveConnectionsPage />} />
          <Route path="/admin/flow" element={<LiveFlowPage />} />
          <Route path="/admin/storage" element={<LiveStoragePage />} />
          <Route path="/admin/network" element={<LiveNetworkPage />} />
          <Route path="/admin/network-usage" element={<LiveNetworkUsagePage />} />
          <Route path="/admin/network-graph" element={<LiveNetworkGraphPage />} />
          <Route path="/admin/network-tabs" element={<LiveNetworkTabsPage />} />
          <Route path="/admin/opening-times" element={<LiveOpeningTimesPage />} />
          <Route path="/admin/config" element={<LiveConfigPage />} />
          <Route path="/admin/idle" element={<LiveIdlePage />} />
          <Route path="/admin/categories" element={<LiveCategoriesPage />} />
          <Route path="/admin/workbooks" element={<LiveMasterWorkbooksPage />} />
          <Route path="/admin/workbooks/:id" element={<WorkbookEditorPage />} />
          <Route path="/admin/vendor-workbooks/:id" element={<VendorWorkbookPage admin />} />
        </Route>
      </Route>

      <Route element={<RequireRole roles={['VENDOR_ADMIN', 'VENDOR_MEMBER']} />}>
        <Route element={<LiveShell />}>
          <Route path="/vendor" element={<LiveVendorHome />} />
          <Route path="/vendor/search" element={<SearchPage />} />
          <Route path="/vendor/workbooks/:id" element={<VendorWorkbookPage />} />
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
