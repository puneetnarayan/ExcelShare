import { DepartmentProvider } from '@/live/department';
import { AppShell } from './AppShell';
import { UpdateBanner } from './UpdateBanner';

/** The signed-in layout (the database status now lives in the side panel). (The demo layout never includes it: it must not touch the API.) */
export function LiveShell() {
  return (
    <DepartmentProvider>
      <AppShell />
      <UpdateBanner />
    </DepartmentProvider>
  );
}
