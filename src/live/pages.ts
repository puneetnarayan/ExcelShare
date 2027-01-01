import { matchPath } from 'react-router-dom';
import { pageCode, type PageCode } from '@/lib/page-code';

/**
 * The pages, each downloaded when it is first opened: a vendor never downloads the Admin pages.
 * Kept in one table so the routes and `startPageCode` cannot differ.
 */
const LiveAdminDashboard = pageCode(() => import('./LiveAdminDashboard').then((m) => m.LiveAdminDashboard));
const SearchPage = pageCode(() => import('./SearchPage').then((m) => m.SearchPage));
const LiveDepartmentsPage = pageCode(() => import('./LiveDepartmentsPage').then((m) => m.LiveDepartmentsPage));
const LiveVendorsPage = pageCode(() => import('./LiveVendorsPage').then((m) => m.LiveVendorsPage));
const LiveVendorDetailPage = pageCode(() => import('./LiveVendorDetailPage').then((m) => m.LiveVendorDetailPage));
const LiveArchivedPage = pageCode(() => import('./LiveArchivedPage').then((m) => m.LiveArchivedPage));
const LiveComparisonPage = pageCode(() => import('./LiveComparisonPage').then((m) => m.LiveComparisonPage));
const LiveComparisonViewPage = pageCode(() => import('./LiveComparisonViewPage').then((m) => m.LiveComparisonViewPage));
const LiveActivityPage = pageCode(() => import('./LiveActivityPage').then((m) => m.LiveActivityPage));
const LiveConnectionsPage = pageCode(() => import('./LiveConnectionsPage').then((m) => m.LiveConnectionsPage));
const LiveFlowPage = pageCode(() => import('./LiveFlowPage').then((m) => m.LiveFlowPage));
const LiveStoragePage = pageCode(() => import('./LiveStoragePage').then((m) => m.LiveStoragePage));
const LiveNetworkPage = pageCode(() => import('./LiveNetworkPage').then((m) => m.LiveNetworkPage));
const LiveNetworkUsagePage = pageCode(() => import('./LiveNetworkUsagePage').then((m) => m.LiveNetworkUsagePage));
const LiveNetworkGraphPage = pageCode(() => import('./LiveNetworkGraphPage').then((m) => m.LiveNetworkGraphPage));
const LiveNetworkTabsPage = pageCode(() => import('./LiveNetworkTabsPage').then((m) => m.LiveNetworkTabsPage));
const LiveOpeningTimesPage = pageCode(() => import('./LiveOpeningTimesPage').then((m) => m.LiveOpeningTimesPage));
const LiveConfigPage = pageCode(() => import('./LiveConfigPage').then((m) => m.LiveConfigPage));
const LiveHelpPage = pageCode(() => import('./LiveHelpPage').then((m) => m.LiveHelpPage));
const LiveSetupPage = pageCode(() => import('./LiveSetupPage').then((m) => m.LiveSetupPage));
const LiveIdlePage = pageCode(() => import('./LiveIdlePage').then((m) => m.LiveIdlePage));
const LiveCategoriesPage = pageCode(() => import('./LiveCategoriesPage').then((m) => m.LiveCategoriesPage));
const LiveMasterWorkbooksPage = pageCode(() => import('./LiveMasterWorkbooksPage').then((m) => m.LiveMasterWorkbooksPage));
const WorkbookEditorPage = pageCode(() => import('./WorkbookEditorPage').then((m) => m.WorkbookEditorPage));
const VendorWorkbookPage = pageCode<{ admin?: boolean }>(() => import('./VendorWorkbookPage').then((m) => m.VendorWorkbookPage));
const LiveVendorHome = pageCode(() => import('./LiveVendorHome').then((m) => m.LiveVendorHome));

export interface PageRoute {
  path: string;
  Page: PageCode<{ admin?: boolean }>;
  /** The Admin's view of a page that vendors use too. */
  admin?: true;
}

export const ADMIN_PAGES: PageRoute[] = [
  { path: '/admin', Page: LiveAdminDashboard },
  { path: '/admin/search', Page: SearchPage },
  { path: '/admin/departments', Page: LiveDepartmentsPage },
  { path: '/admin/vendors', Page: LiveVendorsPage },
  { path: '/admin/vendors/:id', Page: LiveVendorDetailPage },
  { path: '/admin/archived', Page: LiveArchivedPage },
  { path: '/admin/compare', Page: LiveComparisonPage },
  { path: '/admin/compare/view', Page: LiveComparisonViewPage },
  { path: '/admin/activity', Page: LiveActivityPage },
  { path: '/admin/connections', Page: LiveConnectionsPage },
  { path: '/admin/flow', Page: LiveFlowPage },
  { path: '/admin/storage', Page: LiveStoragePage },
  { path: '/admin/network', Page: LiveNetworkPage },
  { path: '/admin/network-usage', Page: LiveNetworkUsagePage },
  { path: '/admin/network-graph', Page: LiveNetworkGraphPage },
  { path: '/admin/network-tabs', Page: LiveNetworkTabsPage },
  { path: '/admin/opening-times', Page: LiveOpeningTimesPage },
  { path: '/admin/config', Page: LiveConfigPage },
  { path: '/admin/setup', Page: LiveSetupPage },
  { path: '/admin/help', Page: LiveHelpPage },
  { path: '/admin/idle', Page: LiveIdlePage },
  { path: '/admin/categories', Page: LiveCategoriesPage },
  { path: '/admin/workbooks', Page: LiveMasterWorkbooksPage },
  { path: '/admin/workbooks/:id', Page: WorkbookEditorPage },
  { path: '/admin/vendor-workbooks/:id', Page: VendorWorkbookPage, admin: true },
];

export const VENDOR_PAGES: PageRoute[] = [
  { path: '/vendor', Page: LiveVendorHome },
  { path: '/vendor/search', Page: SearchPage },
  { path: '/vendor/workbooks/:id', Page: VendorWorkbookPage },
];

/** Starts downloading the code of the page at this address, so it arrives while the sign-in is being checked instead of after it. */
export function startPageCode(pathname: string): void {
  [...ADMIN_PAGES, ...VENDOR_PAGES].find((p) => matchPath(p.path, pathname))?.Page.start();
}
