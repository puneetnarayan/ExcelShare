import { AppShell } from '@/components/layout/AppShell';
import { StatusBar } from './StatusBar';

/** The signed-in layout with the persistent database status bar. (The demo layout never includes it: it must not touch the API.) */
export function LiveShell() {
  return (
    <>
      <AppShell />
      <StatusBar />
    </>
  );
}
