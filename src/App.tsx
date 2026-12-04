import { Navigate, Route, Routes } from 'react-router-dom';
import { useAuth } from '@/auth/AuthContext';
import { RequireRole, homePathFor } from '@/auth/RequireRole';
import { AppShell } from '@/components/layout/AppShell';
import { Spinner } from '@/components/ui/Spinner';
import { AdminDashboard } from '@/pages/AdminDashboard';
import { CategoriesPage } from '@/pages/CategoriesPage';
import { LoginPage } from '@/pages/LoginPage';
import { MasterWorkbooksPage } from '@/pages/MasterWorkbooksPage';
import { NotFoundPage } from '@/pages/NotFoundPage';
import { VendorDashboard } from '@/pages/VendorDashboard';
import { VendorsPage } from '@/pages/VendorsPage';
import { WorkbookEditorPage } from '@/pages/WorkbookEditorPage';

function HomeRedirect() {
  const { state } = useAuth();
  if (state.status === 'loading') return <Spinner label="Loading" fullScreen />;
  return <Navigate to={state.status === 'authenticated' ? homePathFor(state.user.role) : '/login'} replace />;
}

export function App() {
  return (
    <Routes>
      <Route path="/" element={<HomeRedirect />} />
      <Route path="/login" element={<LoginPage />} />

      <Route element={<RequireRole roles={['ADMIN']} />}>
        <Route element={<AppShell />}>
          <Route path="/admin" element={<AdminDashboard />} />
          <Route path="/admin/vendors" element={<VendorsPage />} />
          <Route path="/admin/categories" element={<CategoriesPage />} />
          <Route path="/admin/workbooks" element={<MasterWorkbooksPage />} />
          <Route path="/admin/workbooks/:id" element={<WorkbookEditorPage mode="admin" />} />
        </Route>
      </Route>

      <Route element={<RequireRole roles={['VENDOR_ADMIN', 'VENDOR_MEMBER']} />}>
        <Route element={<AppShell />}>
          <Route path="/vendor" element={<VendorDashboard />} />
          <Route path="/vendor/workbooks/:id" element={<WorkbookEditorPage mode="vendor" />} />
        </Route>
      </Route>

      <Route path="*" element={<NotFoundPage />} />
    </Routes>
  );
}
