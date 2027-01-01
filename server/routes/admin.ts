import { forgotPasswordSchema, resetPasswordSchema, setPasswordSchema } from '../../shared/schemas/auth.js';
import { requestPasswordReset, resetPasswordWithToken } from '../services/password-reset.js';
import { emailConfigured, sendPasswordEmail } from '../services/notifications.js';
import { forbidden } from '../http/errors.js';
import { isSuperAdmin } from '../../shared/schemas/auth.js';
import { appSettingsSchema } from '../../shared/schemas/settings.js';
import { getSettings, saveSettings } from '../services/settings.js';
import { randomUUID, timingSafeEqual } from 'node:crypto';
import { assertResourceInScope, requireSuperAdmin } from '../authz/department-scope.js';
import { createDepartmentAdminSchema, createDepartmentSchema, updateDepartmentAdminSchema, updateDepartmentSchema } from '../../shared/schemas/department.js';
import {
  assertDepartmentAccess,
  createDepartment,
  createDepartmentAdmin,
  listDepartmentAdmins,
  resetDepartmentAdminPassword,
  updateDepartmentAdmin,
} from '../services/departments.js';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { returnedExcelSchema, submissionDateSchema } from '../../shared/schemas/returned-excel.js';
import { checkReturnedExcel } from '../services/returned-excel.js';
import { getVendorSheetDocument } from '../services/vendor-sheets.js';
import { createExtraSheet } from '../services/extra-sheets.js';
import { createSharedSheet, deliverSharedSheets } from '../services/shared-sheets.js';
import { addToVendorWorkbook, addToWorkbookSchema, removeFromVendorWorkbook, removeFromWorkbookSchema, removeVendorSheet, renameVendorSheet, vendorSheetNameSchema } from '../services/vendor-structure.js';
import { setExcelPasswordSchema } from '../../shared/schemas/excel-password.js';
import { getExcelPassword, setExcelPassword } from '../services/excel-password.js';
import { emailExcelSchema } from '../../shared/schemas/email-excel.js';
import { emailAdminExcel } from '../services/submission-copy.js';
import { activityQuerySchema, reminderSchema, workbookLoadSchema } from '../../shared/schemas/activity.js';
import { notificationLog } from '../db/schema/index.js';
import { deleteDepartmentSchema, moveOrphansSchema } from '../../shared/schemas/department-delete.js';
import { assertAdminHasDepartment, assertAssignmentHasDepartment, assertCanCreateIn, assertFreeDepartmentCode, assertHasDepartment, assertRealDepartment, changeDepartment, deleteDepartment, listDepartmentsShown, listOrphans, moveOrphans, purgeDepartment } from '../services/department-delete.js';
import { purgeSchema } from '../../shared/schemas/purge.js';
import { listArchivedUsers, purgeCategory, purgeVendor, purgeVendorUser, purgeWorkbook } from '../services/purge.js';
import { vendorImportRequestSchema } from '../../shared/schemas/vendor-import.js';
import { packageImportRequestSchema } from '../../shared/schemas/package-import.js';
import { importPackages } from '../services/package-import.js';
import { exportVendorDirectory, importVendors } from '../services/vendor-import.js';
import { getReminder, listActivity, runScheduledJob, setReminder, workbookHistory } from '../services/activity.js';
import { notifyAdmin } from '../services/notifications.js';
import {
  createCategorySchema,
  createVendorUserSchema,
  createVendorWithLoginSchema,
  updateCategorySchema,
  updateUserSchema,
  updateVendorSchema,
  vendorListQuerySchema,
} from '../../shared/schemas/admin.js';
import {
  createColumnSchema,
  createRowsSchema,
  createSheetSchema,
  createWorkbookSchema,
  reorderSchema,
  setCellSchema,
  updateColumnSchema,
  updateRowSchema,
  updateSheetSchema,
  updateWorkbookSchema,
  workbookListQuerySchema,
} from '../../shared/schemas/master-workbook.js';
import { dropSheetsSchema } from '../../shared/schemas/shared-sheets.js';
import { comparisonOverviewQuerySchema, comparisonQuerySchema, exportLogSchema } from '../../shared/schemas/comparison.js';
import { assignVendorsSchema, assignmentCcSchema, assignmentUsersSchema } from '../../shared/schemas/assignment.js';
import { reviewSchema } from '../../shared/schemas/review.js';
import { saveVendorResponsesSchema } from '../../shared/sheet-document.js';
import { MAX_SHEET_DOCUMENT_BYTES, saveSheetDocumentSchema } from '../../shared/sheet-document.js';
import { moveSheetImageSchema, uploadSheetImageSchema } from '../../shared/sheet-images.js';
import { addSheetImage, deleteSheetImage, moveSheetImage } from '../services/sheet-images.js';
import { notFound, validationFailed } from '../http/errors.js';
import { compareWorkbook, comparisonOverview, recordExport } from '../services/comparison.js';
import { createRouter } from '../http/router.js';
import { PAGE_PER_KIND, adminSearch } from '../services/search.js';
import { defineRoute, endpoint, json } from '../http/route.js';
import {
  createAdminVendor,
  createCategory,
  createVendorUser,
  getAdminVendor,
  getDashboard,
  listAdminVendors,
  listCategories,
  resetVendorUserPassword,
  updateAdminVendor,
  updateCategory,
  updateVendorUser,
} from '../services/admin.js';
import {
  createColumn,
  createRows,
  createSheet,
  createWorkbook,
  getSheetGrid,
  getWorkbook,
  listMasterWorkbooks,
  reorderColumns,
  reorderRows,
  reorderSheets,
  setCell,
  updateColumn,
  updateRow,
  updateSheet,
  updateWorkbook,
} from '../services/master-workbooks.js';
import { getSheetDocument, saveSheetDocument } from '../services/sheet-document.js';
import { listLogs, pruneActivityLogs, recordWorkbookLoad } from '../services/audit-log.js';
import { docEtag, etagMatches, jsonWithEtag, masterDocFingerprint, masterKeyOf, notModified, vendorDocFingerprint } from '../services/doc-etag.js';
import { dailyUsageReport } from '../services/daily-usage.js';
import { networkEventsReport, usageReport } from '../services/usage.js';
import { recordTransfer, transferReport } from '../services/transfers.js';
import { recordActivity } from '../services/audit.js';
import { createBackup } from '../services/backup.js';
import { connectionsReport, flowReport, idleReport, neonCapacity, storageReport } from '../services/reports.js';
import { assignVendors, getAssignments, revokeAssignment, setAssignmentCc, setAssignmentFrozen, setAssignmentUsers } from '../services/assignments.js';
import { addReviewColumn, removeReviewColumnAt, reviewColumnState, undoReviewColumn } from '../services/review-columns.js';
import { getAdminVendorSheetDocument, getAdminVendorWorkbook, reviewVendorWorkbook, saveAdminVendorResponses, setSubmissionDate } from '../services/vendor-review.js';

const idSchema = z.uuid();
/** Path ids are validated before touching the database; malformed ids are plain 404s. */
function idParam(params: Record<string, string>, name = 'id'): string {
  const parsed = idSchema.safeParse(params[name]);
  if (!parsed.success) throw notFound();
  return parsed.data;
}
const meta = (c: { ipAddress: string | null; userAgent: string | null; requestId: string }) => ({
  ipAddress: c.ipAddress,
  userAgent: c.userAgent,
  requestId: c.requestId,
});
/** Temporary passwords must never be cached by browsers or intermediaries. */
const secretResponse = (status: number, body: unknown) => json(status, body, { 'Cache-Control': 'no-store, private' });

const settingsRoute = defineRoute({
  GET: endpoint({
    policy: { permission: 'dashboard:read' },
    handler: async ({ db }) => ({ settings: await getSettings(db), emailConfigured: emailConfigured() }),
  }),
  PUT: endpoint({
    policy: { permission: 'settings:write' },
    body: appSettingsSchema,
    handler: async (c) => {
      // These apply to every department, so only the super admin may change them.
      if (!isSuperAdmin(c.auth.user)) throw forbidden();
      return { settings: await saveSettings(c.db, c.auth.user, c.body, meta(c)) };
    },
  }),
});

const logsRoute = defineRoute({
  GET: endpoint({
    policy: { permission: 'dashboard:read' },
    handler: async ({ db, url, departmentId }) => {
      const scope = url.searchParams.get('scope') === 'all' ? 'all' : 'vendor';
      void pruneActivityLogs(db); // keeps the newest 1000 entries; best effort
      return { ...(await listLogs(db, scope, url.searchParams.get('loads') === '1', departmentId)) };
    },
  }),
});
const workbookLoadRoute = defineRoute({
  POST: endpoint({
    policy: { permission: 'dashboard:read' },
    body: workbookLoadSchema,
    handler: async (c) => ({ recorded: await recordWorkbookLoad(c.db, c.auth.user, c.body, meta(c)) }),
  }),
});
const dashboard = defineRoute({
  GET: endpoint({ policy: { permission: 'dashboard:read' }, handler: async ({ db, departmentId }) => ({ ...(await getDashboard(db, departmentId)) }) }),
});

const searchRoute = defineRoute({
  GET: endpoint({
    policy: { permission: 'dashboard:read' },
    handler: async ({ db, url, departmentId }) => ({ ...(await adminSearch(db, url.searchParams.get('q') ?? '', url.searchParams.get('full') === '1' ? PAGE_PER_KIND : undefined, departmentId)) }),
  }),
});

const vendorsCollection = defineRoute({
  GET: endpoint({
    policy: { permission: 'vendors:read' },
    handler: async ({ db, url, departmentId }) => {
      const parsed = vendorListQuerySchema.safeParse({
        q: url.searchParams.get('q') || undefined,
        status: url.searchParams.get('status') || undefined,
      });
      if (!parsed.success) throw validationFailed(parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })));
      return { vendors: await listAdminVendors(db, parsed.data, departmentId) };
    },
  }),
  POST: endpoint({
    policy: { permission: 'vendors:write' },
    body: createVendorWithLoginSchema,
    handler: async (c) => {
      await assertCanCreateIn(c.db, c.departmentId);
      const created = await createAdminVendor(c.db, c.body, c.auth.user, meta(c), c.departmentId);
      return json(201, { vendor: created.vendor, ...(created.login ? { login: created.login } : {}) });
    },
  }),
});

/** Whole vendor list with each user on a line (for Excel export), and the matching import. */
const vendorDirectory = defineRoute({
  GET: endpoint({
    policy: { permission: 'vendors:read' },
    handler: async ({ db, departmentId }) => ({ rows: await exportVendorDirectory(db, departmentId) }),
  }),
});
const vendorDirectoryImport = defineRoute({
  POST: endpoint({
    policy: { permission: 'users:manage' },
    body: vendorImportRequestSchema,
    handler: async (c) => {
      await assertCanCreateIn(c.db, c.departmentId);
      return secretResponse(200, await importVendors(c.db, c.body, c.auth.user, meta(c), c.departmentId));
    },
  }),
});

const packageDirectoryImport = defineRoute({
  POST: endpoint({
    policy: { permission: 'categories:write' },
    body: packageImportRequestSchema,
    handler: async (c) => {
      await assertCanCreateIn(c.db, c.departmentId);
      return { ...(await importPackages(c.db, c.body, c.auth.user, meta(c), c.departmentId)) };
    },
  }),
});

const vendorItem = defineRoute({
  GET: endpoint({
    policy: { permission: 'vendors:read' },
    handler: async ({ db, params }) => ({ ...(await getAdminVendor(db, idParam(params))) }),
  }),
  PATCH: endpoint({
    policy: { permission: 'vendors:write' },
    body: updateVendorSchema,
    handler: async (c) => ({ vendor: await updateAdminVendor(c.db, idParam(c.params), c.body, c.auth.user, meta(c)) }),
  }),
  DELETE: endpoint({
    policy: { permission: 'vendors:write' },
    body: purgeSchema,
    handler: async (c) => ({ ...(await purgeVendor(c.db, idParam(c.params), c.body.confirm, c.auth.user, meta(c))) }),
  }),
}, { resources: { id: 'vendor' } });

const vendorUsers = defineRoute({
  POST: endpoint({
    policy: { permission: 'users:manage' },
    body: createVendorUserSchema,
    handler: async (c) => secretResponse(201, await createVendorUser(c.db, idParam(c.params), c.body, c.auth.user, meta(c))),
  }),
}, { resources: { id: 'vendor' } });

const userItem = defineRoute({
  PATCH: endpoint({
    policy: { permission: 'users:manage' },
    body: updateUserSchema,
    handler: async (c) => ({ user: await updateVendorUser(c.db, idParam(c.params), c.body, c.auth.user, meta(c)) }),
  }),
  DELETE: endpoint({
    policy: { permission: 'users:manage' },
    body: purgeSchema,
    handler: async (c) => ({ ...(await purgeVendorUser(c.db, idParam(c.params), c.body.confirm, c.auth.user, meta(c))) }),
  }),
}, { resources: { id: 'user' } });

const archivedUsersRoute = defineRoute({
  GET: endpoint({
    policy: { permission: 'users:manage' },
    handler: async ({ db }) => ({ users: await listArchivedUsers(db) }),
  }),
});

const userPasswordReset = defineRoute({
  POST: endpoint({
    policy: { permission: 'users:manage' },
    handler: async (c) => secretResponse(200, await resetVendorUserPassword(c.db, idParam(c.params), c.auth.user, meta(c))),
  }),
}, { resources: { id: 'user' } });

/** Sets (or generates) a vendor user's password and, if asked, e-mails it. The password is shown to the Admin in the response only. */
const userSetPassword = defineRoute({
  POST: endpoint({
    policy: { permission: 'users:manage' },
    body: setPasswordSchema,
    handler: async (c) => {
      const r = await resetVendorUserPassword(c.db, idParam(c.params), c.auth.user, meta(c), c.body.password);
      const mail = c.body.sendEmail ? await sendPasswordEmail(c.db, { to: r.user.email, name: r.user.displayName, password: r.temporaryPassword }) : null;
      return secretResponse(200, { user: r.user, password: r.temporaryPassword, email: mail });
    },
  }),
}, { resources: { id: 'user' } });

const categoriesCollection = defineRoute({
  GET: endpoint({
    policy: { permission: 'categories:read' },
    handler: async ({ db, departmentId }) => ({ categories: await listCategories(db, departmentId) }),
  }),
  POST: endpoint({
    policy: { permission: 'categories:write' },
    body: createCategorySchema,
    handler: async (c) => {
      await assertCanCreateIn(c.db, c.departmentId);
      return json(201, { category: await createCategory(c.db, c.body, c.auth.user, meta(c), c.departmentId) });
    },
  }),
});

const categoryItem = defineRoute({
  PATCH: endpoint({
    policy: { permission: 'categories:write' },
    body: updateCategorySchema,
    handler: async (c) => ({ category: await updateCategory(c.db, idParam(c.params), c.body, c.auth.user, meta(c)) }),
  }),
  DELETE: endpoint({
    policy: { permission: 'categories:write' },
    body: purgeSchema,
    handler: async (c) => ({ ...(await purgeCategory(c.db, idParam(c.params), c.body.confirm, c.auth.user, meta(c))) }),
  }),
}, { resources: { id: 'category' } });

const masterWorkbooksCollection = defineRoute({
  GET: endpoint({
    policy: { permission: 'masterWorkbooks:read' },
    handler: async ({ db, url, departmentId }) => {
      const parsed = workbookListQuerySchema.safeParse({
        q: url.searchParams.get('q') || undefined,
        status: url.searchParams.get('status') || undefined,
        categoryId: url.searchParams.get('categoryId') || undefined,
      });
      if (!parsed.success) throw validationFailed(parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })));
      return { workbooks: await listMasterWorkbooks(db, parsed.data, departmentId) };
    },
  }),
  POST: endpoint({
    policy: { permission: 'masterWorkbooks:write' },
    body: createWorkbookSchema,
    handler: async (c) => {
      await assertResourceInScope(c.db, c.auth.user, 'category', c.body.categoryId);
      return json(201, { ...(await createWorkbook(c.db, c.body, c.auth.user, meta(c))) });
    },
  }),
});

const masterWorkbookItem = defineRoute({
  GET: endpoint({
    policy: { permission: 'masterWorkbooks:read' },
    handler: async ({ db, params }) => ({ ...(await getWorkbook(db, idParam(params))) }),
  }),
  PATCH: endpoint({
    policy: { permission: 'masterWorkbooks:write' },
    body: updateWorkbookSchema,
    handler: async (c) => ({ ...(await updateWorkbook(c.db, idParam(c.params), c.body, c.auth.user, meta(c))) }),
  }),
  DELETE: endpoint({
    policy: { permission: 'masterWorkbooks:write' },
    body: purgeSchema,
    handler: async (c) => ({ ...(await purgeWorkbook(c.db, idParam(c.params), c.body.confirm, c.auth.user, meta(c))) }),
  }),
}, { resources: { id: 'workbook' } });

const exportLogRoute = defineRoute({
  POST: endpoint({
    policy: { permission: 'export:run' },
    body: exportLogSchema,
    handler: async (c) => {
      await recordExport(c.db, c.auth.user, meta(c), c.body);
      return json(201, { ok: true });
    },
  }),
});

const activityList = defineRoute({
  GET: endpoint({
    policy: { permission: 'activity:read' },
    handler: async ({ db, url, departmentId }) => {
      const q = activityQuerySchema.safeParse(Object.fromEntries(url.searchParams));
      if (!q.success) throw validationFailed(q.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })));
      return { items: await listActivity(db, { ...q.data, departmentId }) };
    },
  }),
});
const activityHistory = defineRoute({
  GET: endpoint({
    policy: { permission: 'activity:read' },
    handler: async ({ db, params }) => ({ ...(await workbookHistory(db, idParam(params))) }),
  }),
}, { resources: { id: 'vendorWorkbook' } });
const reminderRoute = defineRoute({
  GET: endpoint({
    policy: { permission: 'activity:read' },
    handler: async ({ db, params }) => ({ reminder: await getReminder(db, idParam(params)) }),
  }),
  PUT: endpoint({
    policy: { permission: 'activity:write' },
    body: reminderSchema,
    handler: async (c) => ({ reminder: await setReminder(c.db, c.auth.user, idParam(c.params), c.body) }),
  }),
}, { resources: { id: 'vendorWorkbook' } });
const testEmailRoute = defineRoute({
  POST: endpoint({
    policy: { permission: 'activity:write' },
    handler: async ({ db }) => {
      const key = `test:${randomUUID()}`;
      const result = await notifyAdmin(db, { dedupeKey: key, type: 'TEST', subject: 'Test notification', heading: 'Test notification', facts: [['Sent at', new Date().toISOString()]], note: 'If you received this, Admin e-mail notifications are working.' });
      const [row] = await db.select({ lastError: notificationLog.lastError }).from(notificationLog).where(eq(notificationLog.dedupeKey, key)).limit(1);
      return { result, error: row?.lastError ?? null };
    },
  }),
});
/** Called by the Vercel scheduler with `Authorization: Bearer $CRON_SECRET`; refuses everything else. */
const cronRoute = defineRoute({
  GET: endpoint({
    policy: 'public',
    handler: async ({ request, db }) => {
      const secret = process.env.CRON_SECRET?.trim();
      if (!secret || secret.length < 16) {
        console.error('[cron] CRON_SECRET is not configured (min 16 characters); refusing to run');
        return json(503, { error: { code: 'service_unavailable', message: 'Scheduled job is not configured' } });
      }
      const given = Buffer.from(request.headers.get('authorization') ?? '');
      const want = Buffer.from(`Bearer ${secret}`);
      if (given.length !== want.length || !timingSafeEqual(given, want)) return json(401, { error: { code: 'unauthorized', message: 'Unauthorized' } });
      return { ok: true, ...(await runScheduledJob(db)) };
    },
  }),
});

/**
 * "Forgot password?" for Admin accounts. Public (nobody is signed in yet); it lives in this function because the plan limits the
 * number of functions. POST asks for the link, PUT sets the new password with it.
 */
const passwordResetRoute = defineRoute({
  POST: endpoint({
    policy: 'public',
    body: forgotPasswordSchema,
    handler: async ({ db, body, ipAddress, userAgent, requestId }) => {
      await requestPasswordReset(db, body.email, { ipAddress, userAgent, requestId });
      return { ok: true };
    },
  }),
  PUT: endpoint({
    policy: 'public',
    body: resetPasswordSchema,
    handler: async ({ db, body, ipAddress, userAgent, requestId }) => {
      await resetPasswordWithToken(db, body.token, body.newPassword, { ipAddress, userAgent, requestId });
      return { ok: true };
    },
  }),
});

const comparisonOverviewRoute = defineRoute({
  GET: endpoint({
    policy: { permission: 'comparison:read' },
    handler: async ({ db, url, departmentId }) => {
      const parsed = comparisonOverviewQuerySchema.safeParse({
        categoryId: url.searchParams.get('categoryId') || undefined,
        vendorId: url.searchParams.get('vendorId') || undefined,
      });
      if (!parsed.success) throw validationFailed(parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })));
      return { workbooks: await comparisonOverview(db, { ...parsed.data, departmentId }) };
    },
  }),
});

const comparisonRoute = defineRoute({
  GET: endpoint({
    policy: { permission: 'comparison:read' },
    handler: async ({ db, url, params }) => {
      const parsed = comparisonQuerySchema.safeParse({
        vendorIds: url.searchParams.get('vendorIds') || undefined,
        sheetId: url.searchParams.get('sheetId') || undefined,
      });
      if (!parsed.success) throw validationFailed(parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })));
      return { comparison: await compareWorkbook(db, idParam(params), parsed.data) };
    },
  }),
}, { resources: { id: 'workbook' } });

const workbookAssignments = defineRoute({
  GET: endpoint({
    policy: { permission: 'masterWorkbooks:read' },
    handler: async ({ db, params }) => ({ ...(await getAssignments(db, idParam(params))) }),
  }),
  POST: endpoint({
    policy: { permission: 'assignments:write' },
    body: assignVendorsSchema,
    handler: async (c) => {
      await assertHasDepartment(c.db, idParam(c.params));
      return { ...(await assignVendors(c.db, idParam(c.params), c.body, c.auth.user, meta(c))) };
    },
  }),
}, { resources: { id: 'workbook' } });

const reviewColumnRoute = defineRoute({
  GET: endpoint({
    policy: { permission: 'masterWorkbooks:write' },
    handler: async ({ db, params }) => ({ ...(await reviewColumnState(db, idParam(params))) }),
  }),
  POST: endpoint({
    policy: { permission: 'masterWorkbooks:write' },
    body: z.object({ header: z.string().trim().max(200).optional(), kind: z.enum(['admin', 'vendor']).optional(), mode: z.enum(['new', 'copy']).optional(), remove: z.number().int().min(0).optional(), vendorIds: z.array(z.uuid()).max(500).optional() }),
    handler: async (c) => c.body.remove !== undefined ? { ...(await removeReviewColumnAt(c.db, c.auth.user, idParam(c.params), c.body.remove, meta(c))) } : ({ ...(await addReviewColumn(c.db, c.auth.user, idParam(c.params), c.body.header, meta(c), c.body.kind ?? 'admin', c.body.mode ?? 'new', c.body.vendorIds)) }),
  }),
  DELETE: endpoint({
    policy: { permission: 'masterWorkbooks:write' },
    handler: async (c) => ({ ...(await undoReviewColumn(c.db, c.auth.user, idParam(c.params), meta(c))) }),
  }),
}, { resources: { id: 'workbook' } });

const connectionsRoute = defineRoute({
  GET: endpoint({ policy: { permission: 'reports:read' }, handler: async ({ db, departmentId }) => ({ ...(await connectionsReport(db, departmentId)) }) }),
});
const flowRoute = defineRoute({
  GET: endpoint({ policy: { permission: 'reports:read' }, handler: async ({ db, departmentId }) => ({ ...(await flowReport(db, departmentId)) }) }),
});
const storageRoute = defineRoute({
  GET: endpoint({ policy: { permission: 'reports:read' }, handler: async ({ db, auth }) => {
      requireSuperAdmin(auth.user); // database size and Neon capacity are shared by every department
      return { ...(await storageReport(db)) };
    },
  }),
});
/** The whole database as one compressed file, made only when the super admin asks for it. A POST, so another site cannot trigger it. */
const backupRoute = defineRoute({
  POST: endpoint({ policy: { permission: 'reports:read' }, handler: async (c) => {
      requireSuperAdmin(c.auth.user);
      const { file, tables, records } = await createBackup(c.db);
      await recordActivity(c.db, { actorUserId: c.auth.user.id, actorRole: c.auth.user.role, action: 'database.backup_downloaded', entityType: 'database', metadata: { bytes: file.length, tables, records }, ...meta(c) });
      // Sent in pieces: the hosting platform refuses an answer above 4.5 MB in one piece.
      let at = 0;
      const body = new ReadableStream<Uint8Array>({
        pull(out) {
          if (at >= file.length) return out.close();
          out.enqueue(new Uint8Array(file.subarray(at, (at += 256 * 1024))));
        },
      });
      return new Response(body, { headers: { 'Content-Type': 'application/gzip', 'X-Backup-Bytes': String(file.length), 'X-Backup-Records': String(records) } });
    },
  }),
});
/** Only the plan allowances for the side panel (asked on every page load): Neon's own API, without reading the size of every table. */
const neonAllowanceRoute = defineRoute({
  GET: endpoint({ policy: { permission: 'reports:read' }, handler: async ({ auth }) => {
      requireSuperAdmin(auth.user);
      return { neon: await neonCapacity() };
    },
  }),
});
const transferRoute = defineRoute({
  GET: endpoint({ policy: { permission: 'reports:read' }, handler: async ({ db, auth }) => {
      requireSuperAdmin(auth.user); // the Neon meter is shared by every department
      return { ...(await transferReport(db)) };
    },
  }),
});
const usageRoute = defineRoute({
  GET: endpoint({ policy: { permission: 'reports:read' }, handler: async ({ db, auth, url }) => {
      requireSuperAdmin(auth.user); // the Neon meter is shared by every department
      const d = url.searchParams.get('days');
      const days = d === 'all' ? null : Math.min(365, Math.max(1, Number(d) || 7));
      return { ...(await usageReport(db, days)) };
    },
  }),
});
const networkEventsRoute = defineRoute({
  GET: endpoint({ policy: { permission: 'reports:read' }, handler: async ({ db, auth, url }) => {
      requireSuperAdmin(auth.user); // the Neon meter is shared by every department
      if (url.searchParams.has('daily')) return { ...(await dailyUsageReport(db)) }; // MB per day, for the same page
      const d = url.searchParams.get('days');
      const days = d === 'all' ? null : Math.min(30, Math.max(1, Number(d) || 7));
      return { ...(await networkEventsReport(db, days)) };
    },
  }),
});
const idleRoute = defineRoute({
  GET: endpoint({ policy: { permission: 'reports:read' }, handler: async ({ db, departmentId }) => ({ ...(await idleReport(db, new Date(), departmentId)) }) }),
});

const assignmentCc = defineRoute({
  PUT: endpoint({
    policy: { permission: 'assignments:write' },
    body: assignmentCcSchema,
    handler: async (c) => ({ ...(await setAssignmentCc(c.db, idParam(c.params), c.body.ccEmails, c.auth.user, meta(c))) }),
  }),
}, { resources: { id: 'assignment' } });

const assignmentUsersRoute = defineRoute({
  PUT: endpoint({
    policy: { permission: 'assignments:write' },
    body: assignmentUsersSchema,
    handler: async (c) => ({ ...(await setAssignmentUsers(c.db, idParam(c.params), c.body.userIds, c.auth.user, meta(c))) }),
  }),
}, { resources: { id: 'assignment' } });

const assignmentFreezeRoute = defineRoute({
  PUT: endpoint({
    policy: { permission: 'assignments:write' },
    body: z.object({ frozen: z.boolean() }),
    handler: async (c) => {
      await assertAssignmentHasDepartment(c.db, idParam(c.params));
      return { ...(await setAssignmentFrozen(c.db, idParam(c.params), c.body.frozen, c.auth.user, meta(c))) };
    },
  }),
}, { resources: { id: 'assignment' } });

const vendorWorkbookExcelPassword = defineRoute({
  GET: endpoint({
    policy: { permission: 'vendorWorkbooks:adminEdit' },
    handler: async (c) => secretResponse(200, { password: await getExcelPassword(c.db, idParam(c.params)) }),
  }),
  PUT: endpoint({
    policy: { permission: 'vendorWorkbooks:adminEdit' },
    body: setExcelPasswordSchema,
    handler: async (c) => secretResponse(200, await setExcelPassword(c.db, idParam(c.params), c.body.password, c.auth.user, meta(c))),
  }),
}, { resources: { id: 'vendorWorkbook' } });

const vendorWorkbookEmailExcel = defineRoute({
  POST: endpoint({
    policy: { permission: 'vendorWorkbooks:adminEdit' },
    body: emailExcelSchema,
    maxBodyBytes: 4_000_000,
    handler: async (c) => ({ ...(await emailAdminExcel(c.db, c.auth.user, idParam(c.params), c.body)) }),
  }),
}, { resources: { id: 'vendorWorkbook' } });

const assignmentItemRoute = defineRoute({
  DELETE: endpoint({
    policy: { permission: 'assignments:write' },
    handler: async (c) => ({ ...(await revokeAssignment(c.db, idParam(c.params), c.auth.user, meta(c))) }),
  }),
}, { resources: { id: 'assignment' } });

const adminVendorWorkbook = defineRoute({
  GET: endpoint({
    policy: { permission: 'vendorWorkbooks:adminEdit' },
    handler: async ({ db, params }) => ({ workbook: await getAdminVendorWorkbook(db, idParam(params)) }),
  }),
}, { resources: { id: 'vendorWorkbook' } });
const adminVendorSheetDocument = defineRoute({
  GET: endpoint({
    policy: { permission: 'vendorWorkbooks:adminEdit' },
    handler: async ({ db, params, request, auth }) => {
      const fingerprint = await vendorDocFingerprint(db, idParam(params), idParam(params, 'sheetId'));
      const etag = docEtag(fingerprint, { kind: 'admin-vendor', userId: auth.user.id, role: auth.user.role, sheetId: idParam(params, 'sheetId'), vendorWorkbookId: idParam(params) });
      if (etag && etagMatches(request, etag)) {
        await recordTransfer(db, { kind: 'admin-vendor', sheetId: idParam(params, 'sheetId'), vendorWorkbookId: idParam(params) }, null, 0);
        return notModified(etag);
      }
      const document = await getAdminVendorSheetDocument(db, idParam(params), idParam(params, 'sheetId'), masterKeyOf(fingerprint));
      await recordTransfer(db, { kind: 'admin-vendor', sheetId: idParam(params, 'sheetId'), vendorWorkbookId: idParam(params) }, document);
      return jsonWithEtag({ document }, etag);
    },
  }),
}, { resources: { id: 'vendorWorkbook', sheetId: 'sheet' } });
const adminVendorView = defineRoute({
  GET: endpoint({
    policy: { permission: 'vendorWorkbooks:adminEdit' },
    handler: async ({ db, params, auth, request }) => {
      const fingerprint = await vendorDocFingerprint(db, idParam(params), idParam(params, 'sheetId'));
      const etag = docEtag(fingerprint, { kind: 'admin-view', userId: auth.user.id, role: auth.user.role, sheetId: idParam(params, 'sheetId'), vendorWorkbookId: idParam(params) });
      if (etag && etagMatches(request, etag)) {
        await recordTransfer(db, { kind: 'admin-vendor', sheetId: idParam(params, 'sheetId'), vendorWorkbookId: idParam(params) }, null, 0);
        return notModified(etag);
      }
      const document = await getVendorSheetDocument(db, auth.user, idParam(params), idParam(params, 'sheetId'), masterKeyOf(fingerprint));
      await recordTransfer(db, { kind: 'admin-vendor', sheetId: idParam(params, 'sheetId'), vendorWorkbookId: idParam(params) }, document);
      return jsonWithEtag({ document }, etag);
    },
  }),
}, { resources: { id: 'vendorWorkbook', sheetId: 'sheet' } });
const adminReturnedExcel = defineRoute({
  POST: endpoint({
    policy: { permission: 'vendorWorkbooks:adminEdit' },
    body: returnedExcelSchema,
    handler: async (c) => ({ report: await checkReturnedExcel(c.db, c.auth.user, idParam(c.params), c.body, meta(c)) }),
  }),
}, { resources: { id: 'vendorWorkbook' } });
const adminSubmissionDate = defineRoute({
  PUT: endpoint({
    policy: { permission: 'vendorWorkbooks:adminEdit' },
    body: submissionDateSchema,
    handler: async (c) => ({ result: await setSubmissionDate(c.db, c.auth.user, idParam(c.params), new Date(c.body.filledOn), meta(c)) }),
  }),
}, { resources: { id: 'vendorWorkbook' } });
const adminVendorResponses = defineRoute({
  PUT: endpoint({
    policy: { permission: 'vendorWorkbooks:adminEdit' },
    body: saveVendorResponsesSchema,
    maxBodyBytes: 3_800_000,
    handler: async (c) => ({ result: await saveAdminVendorResponses(c.db, c.auth.user, idParam(c.params), idParam(c.params, 'sheetId'), c.body, meta(c)) }),
  }),
}, { resources: { id: 'vendorWorkbook', sheetId: 'sheet' } });
const adminVendorExtraSheets = defineRoute({
  POST: endpoint({
    policy: { permission: 'vendorWorkbooks:adminEdit' },
    body: createSheetSchema,
    handler: async (c) => json(201, await createExtraSheet(c.db, idParam(c.params), c.body, c.auth.user, meta(c))),
  }),
}, { resources: { id: 'vendorWorkbook' } });
const adminVendorRemove = defineRoute({
  POST: endpoint({
    policy: { permission: 'vendorWorkbooks:adminEdit' },
    body: removeFromWorkbookSchema,
    handler: async (c) => ({ result: await removeFromVendorWorkbook(c.db, c.auth.user, idParam(c.params), idParam(c.params, 'sheetId'), c.body, meta(c)) }),
  }),
}, { resources: { id: 'vendorWorkbook', sheetId: 'sheet' } });
const adminVendorAdd = defineRoute({
  POST: endpoint({
    policy: { permission: 'vendorWorkbooks:adminEdit' },
    body: addToWorkbookSchema,
    handler: async (c) => json(201, { result: await addToVendorWorkbook(c.db, c.auth.user, idParam(c.params), idParam(c.params, 'sheetId'), c.body, meta(c)) }),
  }),
}, { resources: { id: 'vendorWorkbook', sheetId: 'sheet' } });
/** One worksheet of a vendor's workbook: another name, or taken out (this workbook only). */
const adminVendorSheet = defineRoute({
  PATCH: endpoint({
    policy: { permission: 'vendorWorkbooks:adminEdit' },
    body: vendorSheetNameSchema,
    handler: async (c) => ({ result: await renameVendorSheet(c.db, c.auth.user, idParam(c.params), idParam(c.params, 'sheetId'), c.body.name, meta(c)) }),
  }),
  DELETE: endpoint({
    policy: { permission: 'vendorWorkbooks:adminEdit' },
    handler: async (c) => ({ result: await removeVendorSheet(c.db, c.auth.user, idParam(c.params), idParam(c.params, 'sheetId'), meta(c)) }),
  }),
}, { resources: { id: 'vendorWorkbook', sheetId: 'sheet' } });
const adminVendorReview = defineRoute({
  POST: endpoint({
    policy: { permission: 'submissions:review' },
    body: reviewSchema,
    handler: async (c) => ({ ...(await reviewVendorWorkbook(c.db, c.auth.user, idParam(c.params), c.body, meta(c))) }),
  }),
}, { resources: { id: 'vendorWorkbook' } });

const workbookSheets = defineRoute({
  POST: endpoint({
    policy: { permission: 'masterWorkbooks:write' },
    body: createSheetSchema,
    handler: async (c) => json(201, { ...(await createSheet(c.db, idParam(c.params), c.body, c.auth.user, meta(c))) }),
  }),
}, { resources: { id: 'workbook' } });
/** Flow, a file dropped on a package: POST makes an empty master worksheet with a free name, PUT gives the filled ones to every vendor. */
const workbookSharedSheets = defineRoute({
  POST: endpoint({
    policy: { permission: 'masterWorkbooks:write' },
    body: createSheetSchema,
    handler: async (c) => json(201, await createSharedSheet(c.db, idParam(c.params), c.body, c.auth.user, meta(c))),
  }),
  PUT: endpoint({
    policy: { permission: 'masterWorkbooks:write' },
    body: dropSheetsSchema,
    maxBodyBytes: 3_800_000,
    handler: async (c) => ({ ...(await deliverSharedSheets(c.db, idParam(c.params), c.body, c.auth.user, meta(c))) }),
  }),
}, { resources: { id: 'workbook' } });
const workbookSheetsReorder = defineRoute({
  POST: endpoint({
    policy: { permission: 'masterWorkbooks:write' },
    body: reorderSchema,
    handler: async (c) => ({ ...(await reorderSheets(c.db, idParam(c.params), c.body.ids, c.auth.user, meta(c))) }),
  }),
}, { resources: { id: 'workbook' } });

const sheetItem = defineRoute({
  GET: endpoint({
    policy: { permission: 'masterWorkbooks:read' },
    handler: async ({ db, params, url }) => ({ ...(await getSheetGrid(db, idParam(params), { includeArchived: url.searchParams.get('includeArchived') === 'true' })) }),
  }),
  PATCH: endpoint({
    policy: { permission: 'masterWorkbooks:write' },
    body: updateSheetSchema,
    handler: async (c) => ({ ...(await updateSheet(c.db, idParam(c.params), c.body, c.auth.user, meta(c))) }),
  }),
}, { resources: { id: 'sheet' } });

const sheetDocument = defineRoute({
  GET: endpoint({
    policy: { permission: 'masterWorkbooks:read' },
    handler: async ({ db, params, request, auth }) => {
      const fingerprint = await masterDocFingerprint(db, idParam(params));
      const etag = docEtag(fingerprint, { kind: 'master', userId: auth.user.id, role: auth.user.role, sheetId: idParam(params) });
      if (etag && etagMatches(request, etag)) {
        await recordTransfer(db, { kind: 'master', sheetId: idParam(params) }, null, 0);
        return notModified(etag);
      }
      const document = await getSheetDocument(db, idParam(params), fingerprint);
      await recordTransfer(db, { kind: 'master', sheetId: idParam(params) }, document);
      return jsonWithEtag({ document }, etag);
    },
  }),
  PUT: endpoint({
    policy: { permission: 'masterWorkbooks:write' },
    body: saveSheetDocumentSchema,
    maxBodyBytes: MAX_SHEET_DOCUMENT_BYTES,
    handler: async (c) => ({
      result: await saveSheetDocument(c.db, idParam(c.params), c.body, c.auth.user, meta(c), {
        source: c.url.searchParams.get('import') === '1' ? 'IMPORT' : 'UI',
      }),
    }),
  }),
}, { resources: { id: 'sheet' } });

const sheetColumns = defineRoute({
  POST: endpoint({
    policy: { permission: 'masterWorkbooks:write' },
    body: createColumnSchema,
    handler: async (c) => json(201, { column: await createColumn(c.db, idParam(c.params), c.body, c.auth.user, meta(c)) }),
  }),
}, { resources: { id: 'sheet' } });
const sheetColumnsReorder = defineRoute({
  POST: endpoint({
    policy: { permission: 'masterWorkbooks:write' },
    body: reorderSchema,
    handler: async (c) => ({ ...(await reorderColumns(c.db, idParam(c.params), c.body.ids, c.auth.user, meta(c))) }),
  }),
}, { resources: { id: 'sheet' } });
const columnItem = defineRoute({
  PATCH: endpoint({
    policy: { permission: 'masterWorkbooks:write' },
    body: updateColumnSchema,
    handler: async (c) => ({ column: await updateColumn(c.db, idParam(c.params), c.body, c.auth.user, meta(c)) }),
  }),
}, { resources: { id: 'column' } });

const sheetRows = defineRoute({
  POST: endpoint({
    policy: { permission: 'masterWorkbooks:write' },
    body: createRowsSchema,
    handler: async (c) => json(201, { ...(await createRows(c.db, idParam(c.params), c.body.count, c.auth.user, meta(c))) }),
  }),
}, { resources: { id: 'sheet' } });
/** Places one (already shrunk) picture in a master worksheet. */
const sheetImagesRoute = defineRoute({
  POST: endpoint({
    policy: { permission: 'masterWorkbooks:write' },
    body: uploadSheetImageSchema,
    maxBodyBytes: 3_000_000,
    handler: async (c) => ({ ...(await addSheetImage(c.db, idParam(c.params), c.body, c.auth.user, meta(c))) }),
  }),
}, { resources: { id: 'sheet' } });
/** Moves / resizes or removes one picture of a master worksheet. */
const sheetImageItem = defineRoute({
  PATCH: endpoint({
    policy: { permission: 'masterWorkbooks:write' },
    body: moveSheetImageSchema,
    handler: async (c) => ({ ...(await moveSheetImage(c.db, idParam(c.params), idParam(c.params, 'placementId'), c.body, c.auth.user, meta(c))) }),
  }),
  DELETE: endpoint({
    policy: { permission: 'masterWorkbooks:write' },
    handler: async (c) => ({ ...(await deleteSheetImage(c.db, idParam(c.params), idParam(c.params, 'placementId'), c.auth.user, meta(c))) }),
  }),
}, { resources: { id: 'sheet' } });
const sheetRowsReorder = defineRoute({
  POST: endpoint({
    policy: { permission: 'masterWorkbooks:write' },
    body: reorderSchema,
    handler: async (c) => ({ ...(await reorderRows(c.db, idParam(c.params), c.body.ids, c.auth.user, meta(c))) }),
  }),
}, { resources: { id: 'sheet' } });
const rowItem = defineRoute({
  PATCH: endpoint({
    policy: { permission: 'masterWorkbooks:write' },
    body: updateRowSchema,
    handler: async (c) => ({ ...(await updateRow(c.db, idParam(c.params), c.body, c.auth.user, meta(c))) }),
  }),
}, { resources: { id: 'row' } });

const cellItem = defineRoute({
  PUT: endpoint({
    policy: { permission: 'masterWorkbooks:write' },
    body: setCellSchema,
    handler: async (c) => ({ cell: await setCell(c.db, idParam(c.params, 'rowId'), idParam(c.params, 'columnId'), c.body, c.auth.user) }),
  }),
}, { resources: { rowId: 'row', columnId: 'column' } });

const departmentsCollection = defineRoute({
  GET: endpoint({ policy: { permission: 'departments:manage' }, handler: async ({ db, auth }) => ({ departments: await listDepartmentsShown(db, auth.user) }) }),
  POST: endpoint({
    policy: { permission: 'departments:manage' },
    body: createDepartmentSchema,
    handler: async (c) => {
      requireSuperAdmin(c.auth.user);
      assertFreeDepartmentCode(c.body.code);
      const created = await createDepartment(c.db, c.body, c.auth.user, meta(c));
      return secretResponse(201, created); // may carry the first administrator's temporary password (shown once)
    },
  }),
});
const departmentItem = defineRoute({
  PATCH: endpoint({
    policy: { permission: 'departments:manage' },
    body: updateDepartmentSchema,
    handler: async (c) => {
      requireSuperAdmin(c.auth.user);
      return { department: await changeDepartment(c.db, idParam(c.params), c.body, c.auth.user, meta(c)) };
    },
  }),
  DELETE: endpoint({
    policy: { permission: 'departments:manage' },
    body: purgeSchema,
    handler: async (c) => {
      requireSuperAdmin(c.auth.user);
      return { ...(await purgeDepartment(c.db, idParam(c.params), c.body.confirm, c.auth.user, meta(c))) };
    },
  }),
});
const departmentDelete = defineRoute({
  POST: endpoint({
    policy: { permission: 'departments:manage' },
    body: deleteDepartmentSchema,
    handler: async (c) => {
      requireSuperAdmin(c.auth.user);
      return { ...(await deleteDepartment(c.db, idParam(c.params), c.body.mode, c.auth.user, meta(c))) };
    },
  }),
});
const departmentOrphans = defineRoute({
  GET: endpoint({
    policy: { permission: 'departments:manage' },
    handler: async (c) => {
      requireSuperAdmin(c.auth.user);
      return { ...(await listOrphans(c.db)) };
    },
  }),
  POST: endpoint({
    policy: { permission: 'departments:manage' },
    body: moveOrphansSchema,
    handler: async (c) => {
      requireSuperAdmin(c.auth.user);
      return { ...(await moveOrphans(c.db, c.body, c.auth.user, meta(c))) };
    },
  }),
});
const departmentAdmins = defineRoute({
  GET: endpoint({
    policy: { permission: 'departments:manage' },
    handler: async (c) => {
      assertDepartmentAccess(c.auth.user, idParam(c.params));
      return { admins: await listDepartmentAdmins(c.db, idParam(c.params)) };
    },
  }),
  POST: endpoint({
    policy: { permission: 'departments:manage' },
    body: createDepartmentAdminSchema,
    handler: async (c) => {
      await assertRealDepartment(c.db, idParam(c.params));
      return secretResponse(201, await createDepartmentAdmin(c.db, idParam(c.params), c.body, c.auth.user, meta(c)));
    },
  }),
});
const departmentAdminItem = defineRoute({
  PATCH: endpoint({
    policy: { permission: 'departments:manage' },
    body: updateDepartmentAdminSchema,
    handler: async (c) => {
      if (c.body.isActive) await assertAdminHasDepartment(c.db, idParam(c.params));
      return { admin: await updateDepartmentAdmin(c.db, idParam(c.params), c.body, c.auth.user, meta(c)) };
    },
  }),
});
const departmentAdminSetPassword = defineRoute({
  POST: endpoint({
    policy: { permission: 'departments:manage' },
    body: setPasswordSchema,
    handler: async (c) => {
      const r = await resetDepartmentAdminPassword(c.db, idParam(c.params), c.auth.user, meta(c), c.body.password);
      const mail = c.body.sendEmail ? await sendPasswordEmail(c.db, { to: r.user.email, name: r.user.displayName, password: r.temporaryPassword }) : null;
      return secretResponse(200, { user: r.user, password: r.temporaryPassword, email: mail });
    },
  }),
});
const departmentAdminReset = defineRoute({
  POST: endpoint({
    policy: { permission: 'departments:manage' },
    handler: async (c) => secretResponse(200, await resetDepartmentAdminPassword(c.db, idParam(c.params), c.auth.user, meta(c))),
  }),
});

/** Everything under /api/admin/*, served by the single function api/admin/[...path].ts. */
export const adminRouter = createRouter([
  { pattern: '/api/admin/dashboard', route: dashboard },
  { pattern: '/api/admin/departments', route: departmentsCollection },
  { pattern: '/api/admin/departments/orphans', route: departmentOrphans },
  { pattern: '/api/admin/departments/:id', route: departmentItem },
  { pattern: '/api/admin/departments/:id/delete', route: departmentDelete },
  { pattern: '/api/admin/departments/:id/admins', route: departmentAdmins },
  { pattern: '/api/admin/department-admins/:id', route: departmentAdminItem },
  { pattern: '/api/admin/department-admins/:id/reset-password', route: departmentAdminReset },
  { pattern: '/api/admin/search', route: searchRoute },
  { pattern: '/api/admin/settings', route: settingsRoute },
  { pattern: '/api/admin/logs', route: logsRoute },
  { pattern: '/api/admin/workbook-loads', route: workbookLoadRoute },
  { pattern: '/api/admin/vendors', route: vendorsCollection },
  { pattern: '/api/admin/package-directory/import', route: packageDirectoryImport },
  { pattern: '/api/admin/vendor-directory', route: vendorDirectory },
  { pattern: '/api/admin/vendor-directory/import', route: vendorDirectoryImport },
  { pattern: '/api/admin/vendors/:id', route: vendorItem },
  { pattern: '/api/admin/vendors/:id/users', route: vendorUsers },
  { pattern: '/api/admin/archived-users', route: archivedUsersRoute },
  { pattern: '/api/admin/users/:id', route: userItem },
  { pattern: '/api/admin/users/:id/reset-password', route: userPasswordReset },
  { pattern: '/api/admin/users/:id/password', route: userSetPassword },
  { pattern: '/api/admin/department-admins/:id/password', route: departmentAdminSetPassword },
  { pattern: '/api/admin/categories', route: categoriesCollection },
  { pattern: '/api/admin/categories/:id', route: categoryItem },
  { pattern: '/api/admin/master-workbooks', route: masterWorkbooksCollection },
  { pattern: '/api/admin/master-workbooks/:id', route: masterWorkbookItem },
  { pattern: '/api/admin/exports', route: exportLogRoute },
  { pattern: '/api/admin/activity', route: activityList },
  { pattern: '/api/admin/vendor-workbooks/:id/activity', route: activityHistory },
  { pattern: '/api/admin/vendor-workbooks/:id/reminder', route: reminderRoute },
  { pattern: '/api/admin/notifications/test', route: testEmailRoute },
  { pattern: '/api/admin/cron/notifications', route: cronRoute },
  { pattern: '/api/admin/password-reset', route: passwordResetRoute },
  { pattern: '/api/admin/comparison', route: comparisonOverviewRoute },
  { pattern: '/api/admin/comparison/:id', route: comparisonRoute },
  { pattern: '/api/admin/master-workbooks/:id/assignments', route: workbookAssignments },
  { pattern: '/api/admin/master-workbooks/:id/review-column', route: reviewColumnRoute },
  { pattern: '/api/admin/master-workbooks/:id/shared-sheets', route: workbookSharedSheets },
  { pattern: '/api/admin/assignments/:id/cc', route: assignmentCc },
  { pattern: '/api/admin/assignments/:id/users', route: assignmentUsersRoute },
  { pattern: '/api/admin/assignments/:id/freeze', route: assignmentFreezeRoute },
  { pattern: '/api/admin/assignments/:id', route: assignmentItemRoute },
  { pattern: '/api/admin/reports/connections', route: connectionsRoute },
  { pattern: '/api/admin/reports/flow', route: flowRoute },
  { pattern: '/api/admin/reports/storage', route: storageRoute },
  { pattern: '/api/admin/backup', route: backupRoute },
  { pattern: '/api/admin/reports/neon-allowance', route: neonAllowanceRoute },
  { pattern: '/api/admin/reports/transfer', route: transferRoute },
  { pattern: '/api/admin/reports/network-usage', route: usageRoute },
  { pattern: '/api/admin/reports/network-events', route: networkEventsRoute },
  { pattern: '/api/admin/reports/idle', route: idleRoute },
  { pattern: '/api/admin/vendor-workbooks/:id', route: adminVendorWorkbook },
  { pattern: '/api/admin/vendor-workbooks/:id/review', route: adminVendorReview },
  { pattern: '/api/admin/vendor-workbooks/:id/submission-date', route: adminSubmissionDate },
  { pattern: '/api/admin/vendor-workbooks/:id/returned-excel', route: adminReturnedExcel },
  { pattern: '/api/admin/vendor-workbooks/:id/excel-password', route: vendorWorkbookExcelPassword },
  { pattern: '/api/admin/vendor-workbooks/:id/email-excel', route: vendorWorkbookEmailExcel },
  { pattern: '/api/admin/vendor-workbooks/:id/sheets/:sheetId/document', route: adminVendorSheetDocument },
  { pattern: '/api/admin/vendor-workbooks/:id/sheets/:sheetId/vendor-view', route: adminVendorView },
  { pattern: '/api/admin/vendor-workbooks/:id/sheets/:sheetId/responses', route: adminVendorResponses },
  { pattern: '/api/admin/vendor-workbooks/:id/sheets/:sheetId/remove', route: adminVendorRemove },
  { pattern: '/api/admin/vendor-workbooks/:id/sheets/:sheetId/add', route: adminVendorAdd },
  { pattern: '/api/admin/vendor-workbooks/:id/sheets/:sheetId', route: adminVendorSheet },
  { pattern: '/api/admin/vendor-workbooks/:id/extra-sheets', route: adminVendorExtraSheets },
  { pattern: '/api/admin/master-workbooks/:id/sheets', route: workbookSheets },
  { pattern: '/api/admin/master-workbooks/:id/sheets/reorder', route: workbookSheetsReorder },
  { pattern: '/api/admin/sheets/:id', route: sheetItem },
  { pattern: '/api/admin/sheets/:id/document', route: sheetDocument },
  { pattern: '/api/admin/sheets/:id/columns', route: sheetColumns },
  { pattern: '/api/admin/sheets/:id/columns/reorder', route: sheetColumnsReorder },
  { pattern: '/api/admin/sheets/:id/rows', route: sheetRows },
  { pattern: '/api/admin/sheets/:id/images', route: sheetImagesRoute },
  { pattern: '/api/admin/sheets/:id/images/:placementId', route: sheetImageItem },
  { pattern: '/api/admin/sheets/:id/rows/reorder', route: sheetRowsReorder },
  { pattern: '/api/admin/columns/:id', route: columnItem },
  { pattern: '/api/admin/rows/:id', route: rowItem },
  { pattern: '/api/admin/rows/:rowId/cells/:columnId', route: cellItem },
]);
