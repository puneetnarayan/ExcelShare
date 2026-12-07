import { useLocation } from 'react-router-dom';
import { AppShell } from './AppShell';
import { StatusBar } from './StatusBar';
import { UpdateBanner } from './UpdateBanner';

/** The signed-in layout with the persistent database status bar. (The demo layout never includes it: it must not touch the API.) */
export function LiveShell() {
  const { pathname } = useLocation();
  const editorPage = /^\/(admin\/workbooks|admin\/vendor-workbooks|vendor\/workbooks)\/[^/]+/.test(pathname);
  return (
    <>
      <AppShell />
      <UpdateBanner />
      {!editorPage && <StatusBar />}
    </>
  );
}
