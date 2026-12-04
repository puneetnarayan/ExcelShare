import { Navigate, Route, Routes } from 'react-router-dom';
import { ViewModeContext } from '@/lib/view-mode';
import { AdminDashboard } from '@/pages/AdminDashboard';
import { CategoriesPage } from '@/pages/CategoriesPage';
import { MasterWorkbooksPage } from '@/pages/MasterWorkbooksPage';
import { NotFoundPage } from '@/pages/NotFoundPage';
import { VendorDashboard } from '@/pages/VendorDashboard';
import { VendorsPage } from '@/pages/VendorsPage';
import { WorkbookEditorPage } from '@/pages/WorkbookEditorPage';
import { DEMO_ENABLED } from './availability';
import { DemoShell } from './DemoShell';

const DEMO_VIEW = { demo: true, base: '/demo', vendorName: 'Sample Vendor Co.' } as const;

/**
 * Frontend-only demo, mounted at /demo/*. It renders the EXISTING pages with the
 * EXISTING sample data. It performs no API calls, creates no session or user, and grants
 * no permissions. The enabled check below is a second, runtime line of defence behind the
 * build-time removal of this module (vite.config.ts): fail closed to the login page.
 */
export default function DemoApp() {
  if (!DEMO_ENABLED) return <Navigate to="/login" replace />;
  return (
    <ViewModeContext.Provider value={DEMO_VIEW}>
      <Routes>
        <Route element={<DemoShell />}>
          <Route index element={<Navigate to="admin" replace />} />
          <Route path="admin" element={<AdminDashboard />} />
          <Route path="admin/vendors" element={<VendorsPage />} />
          <Route path="admin/categories" element={<CategoriesPage />} />
          <Route path="admin/workbooks" element={<MasterWorkbooksPage />} />
          <Route path="admin/workbooks/:id" element={<WorkbookEditorPage mode="admin" />} />
          <Route path="vendor" element={<VendorDashboard />} />
          <Route path="vendor/workbooks/:id" element={<WorkbookEditorPage mode="vendor" />} />
          <Route path="*" element={<NotFoundPage />} />
        </Route>
      </Routes>
    </ViewModeContext.Provider>
  );
}
