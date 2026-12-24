import { getSettings } from '../services/settings.js';
import { z } from 'zod';
import { activityEndSchema, activityHeartbeatSchema, activityStartSchema, ownLoadSchema } from '../../shared/schemas/activity.js';
import { saveVendorResponsesSchema } from '../../shared/sheet-document.js';
import { notFound } from '../http/errors.js';
import { createRouter } from '../http/router.js';
import { defineRoute, endpoint } from '../http/route.js';
import { recordOwnWorkbookLoad } from '../services/audit-log.js';
import { emailSubmissionCopy } from '../services/submission-copy.js';
import { getImageForUser } from '../services/sheet-images.js';
import { docEtag, etagMatches, jsonWithEtag, masterKeyOf, notModified, vendorDocFingerprint } from '../services/doc-etag.js';
import { loadAccessibleVendorWorkbook } from '../authz/vendor-access.js';
import { recordTransfer } from '../services/transfers.js';
import { endActivity, heartbeat, notifySubmitted, startActivity } from '../services/activity.js';
import {
  findMissingRequired,
  getVendorSheetDocument,
  getVendorWorkbook,
  listVendorWorkbooks,
  saveVendorResponses,
  submitVendorWorkbook,
} from '../services/vendor-sheets.js';

const uuid = z.uuid();
const param = (params: Record<string, string>, name: string) => {
  const parsed = uuid.safeParse(params[name]);
  if (!parsed.success) throw notFound(); // a malformed id is simply "not found"
  return parsed.data;
};
const meta = (c: { ipAddress: string | null; userAgent: string | null; requestId: string }) => ({
  ipAddress: c.ipAddress,
  userAgent: c.userAgent,
  requestId: c.requestId,
});

/** Colours, wording and date format shared by every signed-in user. */
const settingsRoute = defineRoute({
  GET: endpoint({
    policy: { permission: 'vendorWorkbooks:read' },
    handler: async ({ db }) => ({ settings: await getSettings(db) }),
  }),
});
const workbooks = defineRoute({
  GET: endpoint({
    policy: { permission: 'vendorWorkbooks:read' },
    handler: async ({ db, auth }) => ({
      workbooks: await listVendorWorkbooks(db, auth.user),
    }),
  }),
});
const workbookItem = defineRoute({
  GET: endpoint({
    policy: { permission: 'vendorWorkbooks:read' },
    handler: async ({ db, auth, params }) => ({
      workbook: await getVendorWorkbook(db, auth.user, param(params, 'id')),
    }),
  }),
});
const sheetDocument = defineRoute({
  GET: endpoint({
    policy: { permission: 'vendorWorkbooks:read' },
    handler: async ({ db, auth, params, request }) => {
      const id = param(params, 'id');
      const sheetId = param(params, 'sheetId');
      // Access is checked first: someone else's workbook is a 404 whether or not their browser holds a copy.
      await loadAccessibleVendorWorkbook(db, auth.user, id);
      const fingerprint = await vendorDocFingerprint(db, id, sheetId);
      const etag = docEtag(fingerprint, { kind: 'vendor', userId: auth.user.id, role: auth.user.role, sheetId, vendorWorkbookId: id });
      if (etag && etagMatches(request, etag)) {
        await recordTransfer(db, { kind: 'vendor', sheetId, vendorWorkbookId: id }, null, 0);
        return notModified(etag);
      }
      const document = await getVendorSheetDocument(db, auth.user, id, sheetId, masterKeyOf(fingerprint));
      await recordTransfer(db, { kind: 'vendor', sheetId, vendorWorkbookId: id }, document);
      return jsonWithEtag({ document }, etag);
    },
  }),
});
const responses = defineRoute({
  PUT: endpoint({
    policy: { permission: 'vendorResponses:write' },
    body: saveVendorResponsesSchema,
    maxBodyBytes: 3_800_000,
    handler: async (c) => ({
      result: await saveVendorResponses(c.db, c.auth.user, param(c.params, 'id'), param(c.params, 'sheetId'), c.body, meta(c)),
    }),
  }),
});
const validate = defineRoute({
  GET: endpoint({
    policy: { permission: 'vendorWorkbooks:read' },
    handler: async ({ db, auth, params }) => {
      const missing = await findMissingRequired(db, auth.user, param(params, 'id'));
      return { missingCount: missing.length, missing: missing.slice(0, 200) };
    },
  }),
});
const submit = defineRoute({
  POST: endpoint({
    policy: { permission: 'vendorWorkbooks:submit' },
    handler: async (c) => {
      const id = param(c.params, 'id');
      const result = await submitVendorWorkbook(c.db, c.auth.user, id, meta(c));
      // After the submission is committed. Never throws: an e-mail problem cannot undo or fail a submit.
      await notifySubmitted(c.db, id, result.roundNumber, new Date(), c.auth.user.displayName && c.auth.user.displayName !== c.auth.user.email ? `${c.auth.user.displayName} <${c.auth.user.email}>` : c.auth.user.email);
      return { ...result };
    },
  }),
});
const emailCopy = defineRoute({
  POST: endpoint({
    policy: { permission: 'vendorWorkbooks:submit' },
    handler: async (c) => ({ ...(await emailSubmissionCopy(c.db, c.auth.user, param(c.params, 'id'))) }),
  }),
});
const emailMe = defineRoute({
  POST: endpoint({
    policy: { permission: 'vendorWorkbooks:submit' },
    handler: async (c) => ({ ...(await emailSubmissionCopy(c.db, c.auth.user, param(c.params, 'id'), process.env, new Date(), { self: true })) }),
  }),
});
const loadTime = defineRoute({
  POST: endpoint({
    policy: { permission: 'vendorActivity:track' },
    body: ownLoadSchema,
    handler: async (c) => {
      await recordOwnWorkbookLoad(c.db, c.auth.user, param(c.params, 'id'), c.body.seconds, { view: c.body.view, tints: c.body.tints }, meta(c));
      return { recorded: true };
    },
  }),
});
const activityStart = defineRoute({
  POST: endpoint({
    policy: { permission: 'vendorActivity:track' },
    body: activityStartSchema,
    handler: async (c) => ({ ...(await startActivity(c.db, c.auth.user, param(c.params, 'id'), c.body.clientId)) }),
  }),
});
const activityHeartbeat = defineRoute({
  POST: endpoint({
    policy: { permission: 'vendorActivity:track' },
    body: activityHeartbeatSchema,
    handler: async (c) => ({ ...(await heartbeat(c.db, c.auth.user, param(c.params, 'id'), c.body.clientId, c.body.active)) }),
  }),
});
const activityEnd = defineRoute({
  POST: endpoint({
    policy: { permission: 'vendorActivity:track' },
    body: activityEndSchema,
    handler: async (c) => ({ ...(await endActivity(c.db, c.auth.user, param(c.params, 'id'), c.body.clientId)) }),
  }),
});

/**
 * A worksheet picture (Admin and vendors). The id is random and the bytes never change, so the browser may keep it; the cache is
 * private (never shared), and access is checked on every first request.
 */
const sheetImage = defineRoute({
  GET: endpoint({
    policy: { permission: 'vendorWorkbooks:read' },
    handler: async ({ db, auth, params }) => {
      const img = await getImageForUser(db, auth.user, param(params, 'imageId'));
      return new Response(new Uint8Array(img.data), {
        status: 200,
        headers: { 'Content-Type': img.mime, 'Cache-Control': 'private, max-age=31536000, immutable', 'X-Content-Type-Options': 'nosniff', 'Content-Length': String(img.data.length) },
      });
    },
  }),
});

/** Everything under /api/vendor/workbooks*, served by the single function api/vendor/[...path].ts. */
export const vendorSheetsRouter = createRouter([
  { pattern: '/api/vendor/settings', route: settingsRoute },
  { pattern: '/api/vendor/images/:imageId', route: sheetImage },
  { pattern: '/api/vendor/workbooks', route: workbooks },
  { pattern: '/api/vendor/workbooks/:id', route: workbookItem },
  { pattern: '/api/vendor/workbooks/:id/missing-required', route: validate },
  { pattern: '/api/vendor/workbooks/:id/submit', route: submit },
  { pattern: '/api/vendor/workbooks/:id/email-copy', route: emailCopy },
  { pattern: '/api/vendor/workbooks/:id/email-me', route: emailMe },
  { pattern: '/api/vendor/workbooks/:id/load-time', route: loadTime },
  { pattern: '/api/vendor/workbooks/:id/activity/start', route: activityStart },
  { pattern: '/api/vendor/workbooks/:id/activity/heartbeat', route: activityHeartbeat },
  { pattern: '/api/vendor/workbooks/:id/activity/end', route: activityEnd },
  {
    pattern: '/api/vendor/workbooks/:id/sheets/:sheetId/document',
    route: sheetDocument,
  },
  {
    pattern: '/api/vendor/workbooks/:id/sheets/:sheetId/responses',
    route: responses,
  },
]);
