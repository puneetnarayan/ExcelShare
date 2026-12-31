/** Rows behind the "Package connections" views. Package = master workbook. */
export interface ConnectionAssignment {
  assignmentId: string;
  status: string;
  vendorId: string;
  vendorCode: string;
  vendorName: string;
  /** To address (the vendor's configured contact e-mail). */
  toEmail: string | null;
  ccEmails: string[];
  /** The Admin froze this allotment: the vendor can view but not edit. */
  frozen?: boolean;
  packageId: string;
  packageCode: string;
  packageName: string;
  vendorWorkbookCode: string | null;
  /** Admin lists: the vendor workbook behind this allotment, and whether its Excel file has a password (never the password). */
  vendorWorkbookId?: string | null;
  hasExcelPassword?: boolean;
  /** Where the vendor's workbook stands, when it was allotted, and the last time something happened in it. */
  vendorWorkbookStatus?: string | null;
  assignedAt?: string;
  lastActivityAt?: string | null;
}
export interface ConnectionUser {
  email: string;
  name: string;
  vendorId: string;
  vendorName: string;
  active: boolean;
}
export interface ConnectionsReport {
  assignments: ConnectionAssignment[];
  users: ConnectionUser[];
}

export interface StorageRow {
  id: string;
  code: string;
  name: string;
  bytes: number;
  /** Vendor status (ACTIVE / ...); absent for packages, which carry their own `status`. */
  status?: string;
}
export interface PackageStorageRow extends StorageRow {
  /** DRAFT / PUBLISHED / ARCHIVED ... as stored on the master workbook. */
  status: string;
  masterBytes: number;
  vendorBytes: number;
  vendors: number;
}
export interface NeonProjectUsage {
  id: string;
  name: string;
  usedBytes: number;
  limitBytes: number;
  branches: number;
  /** Network transfer (egress) this billing month, from Neon's project record; null when Neon did not report it. */
  transferBytes: number | null;
  /** Compute used this billing month, in compute-unit (CU) seconds; null when not reported. */
  computeSeconds: number | null;
  /** When this month's transfer and compute allowances reset (end of Neon's billing period); null when not reported. */
  resetsAt: string | null;
  /** True for the project THIS app's database lives in. */
  current: boolean;
}
export interface NeonCapacity {
  configured: boolean;
  error?: string;
  /** Per-project and total limits of the Neon plan (defaults from Neon's Free plan; overridable by env). */
  perProjectLimitBytes: number;
  totalLimitBytes: number;
  /** Other plan allowances (Free plan defaults; overridable by env). */
  transferLimitBytes: number;
  computeLimitSeconds: number;
  projectsLimit: number;
  usedBytes: number;
  projects: NeonProjectUsage[];
  fetchedAt: string | null;
}
export interface StorageReport {
  /** Size of THIS app's database as PostgreSQL reports it (includes indexes and system tables). */
  databaseBytes: number | null;
  databaseName: string | null;
  vendors: StorageRow[];
  packages: PackageStorageRow[];
  attributedBytes: number;
  neon: NeonCapacity;
}

/** One vendor file and when anybody last touched it. */
export interface IdleRow {
  vendorWorkbookId: string;
  workbookCode: string;
  status: string;
  vendorId: string;
  vendorName: string;
  packageCode: string;
  packageName: string;
  /** ISO time of the last vendor-side activity (null = never). */
  lastVendorAt: string | null;
  /** ISO time of the last Admin action on this file (null = never). */
  lastAdminAt: string | null;
  /** The later of the two, or the allotment time when nobody has touched the file. */
  lastTouchedAt: string;
  assignedAt: string;
}
export interface IdleReport {
  now: string;
  rows: IdleRow[];
}

/** One package (master workbook) in the flow diagrams. */
export interface FlowPackage {
  id: string;
  code: string;
  name: string;
  status: string;
  version: number;
  categoryCode: string;
  categoryName: string;
  /** Rows of the worksheets that carry an Admin review column (the "points" to close); 0 when no sheet has one. */
  points: number;
  /** When the package entered its current status (published / created as a draft / archived); null when unknown. */
  stateSince?: string | null;
}
/** One vendor file in the flow diagrams. */
export interface FlowFile {
  assignmentId: string;
  vendorWorkbookId: string | null;
  packageId: string;
  vendorId: string;
  vendorCode: string;
  vendorName: string;
  assignmentStatus: string;
  toEmail: string | null;
  ccEmails: string[];
  userEmails: string[];
  /** NOT_STARTED / IN_PROGRESS / SUBMITTED / ACCEPTED / REOPENED ... as stored. */
  status: string;
  /** Cells the vendor has filled (the Admin review column is not counted). */
  answered: number;
  lastActivityAt: string | null;
  /** When the vendor was allotted this package. */
  assignedAt: string | null;
  /** When the vendor first saved an answer (null = never). */
  firstActivityAt: string | null;
  /** When the Admin last wrote in the review column (null = never). */
  lastReviewAt: string | null;
  /** When the Admin last sent the file back with changes / comments (null = never). */
  lastReopenedAt: string | null;
  round: number;
  submittedAt: string | null;
  reviewedAt: string | null;
  /** Review-column cells where the Admin wrote "Point closed" / any other comment. */
  closed: number;
  commented: number;
}
export interface FlowReport {
  packages: FlowPackage[];
  files: FlowFile[];
}

/** One workbook of the Network transfer page. Sizes are estimates from the JSON served to the browser. */
export interface TransferRow {
  id: string;
  kind: 'master' | 'vendor';
  code: string;
  name: string;
  /** Vendor workbooks only. */
  vendorName: string | null;
  /** Department and package (procurement category) of the workbook. */
  department: string;
  packageName: string;
  /** Size of one full open: measured (each worksheet's latest served size added up), or estimated from the stored data until it has been opened since logging began. */
  perOpenBytes: number | null;
  /** True when perOpenBytes is an estimate from the stored data (the workbook has not been opened since logging began). */
  perOpenEstimated: boolean;
  opens: number;
  /** Added by opens this calendar month (UTC), and in total since logging started. */
  monthBytes: number;
  totalBytes: number;
  lastAt: string | null;
}
export interface TransferReport {
  rows: TransferRow[];
  /** False until migration 0017 (the log table) has been applied. */
  measuring: boolean;
  monthStart: string;
  monthBytes: number;
  totalBytes: number;
  neon: { configured: boolean; transferBytes: number | null; limitBytes: number; resetsAt: string | null };
}

/** One kind of request (what it is, which page it came from, who made it) with what it made the database send to the app. */
export interface UsageRow {
  method: string;
  route: string;
  label: string;
  page: string;
  actor: string;
  /** The worksheet the request was about (empty when it was not about one) and the master workbook it belongs to. */
  sheetName: string;
  workbookName: string;
  calls: number;
  queries: number;
  /** The app's estimate of the result data read from Neon (approximate; not Neon's own meter). */
  bytes: number;
  bytesPerCall: number;
  /** Server time spent, added up (ms). */
  ms: number;
  lastAt: string | null;
}
export interface UsageReport {
  rows: UsageRow[];
  /** False until migration 0018 (the log table) has been applied. */
  measuring: boolean;
  since: string | null;
  totalBytes: number;
  totalCalls: number;
}

/** One page view of one browser tab (a page the user opened in the app) with everything its requests made the database send. */
export interface NetworkView {
  tabId: string;
  viewId: string;
  page: string;
  /** The file that was open on that page ("" when the page shows no file, or when it was not recorded). */
  workbookName: string;
  actor: string;
  at: string;
  requests: number;
  queries: number;
  bytes: number;
}
/** One browser tab (one page load): when it began and what all its requests added up to. */
export interface NetworkTab {
  tabId: string;
  firstAt: string;
  lastAt: string;
  views: number;
  requests: number;
  queries: number;
  bytes: number;
}
/** One kind of request made from one browser tab (the same shape as a "Network usage by action" line, plus the tab). */
export interface NetworkTabRow extends UsageRow {
  tabId: string;
}
export interface NetworkEventsReport {
  /** False until migration 0021 (the per-request log table) has been applied. */
  measuring: boolean;
  since: string | null;
  totalBytes: number;
  totalRequests: number;
  /** Oldest first, at most the newest 300. */
  views: NetworkView[];
  /** Newest first. */
  tabs: NetworkTab[];
  rows: NetworkTabRow[];
}
