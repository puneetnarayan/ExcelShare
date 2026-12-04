import { z } from "zod";
import { saveVendorResponsesSchema } from "../../shared/sheet-document.js";
import { notFound } from "../http/errors.js";
import { createRouter } from "../http/router.js";
import { defineRoute, endpoint } from "../http/route.js";
import {
  findMissingRequired,
  getVendorSheetDocument,
  getVendorWorkbook,
  listVendorWorkbooks,
  saveVendorResponses,
  submitVendorWorkbook,
} from "../services/vendor-sheets.js";

const uuid = z.uuid();
const param = (params: Record<string, string>, name: string) => {
  const parsed = uuid.safeParse(params[name]);
  if (!parsed.success) throw notFound(); // a malformed id is simply "not found"
  return parsed.data;
};
const meta = (c: {
  ipAddress: string | null;
  userAgent: string | null;
  requestId: string;
}) => ({
  ipAddress: c.ipAddress,
  userAgent: c.userAgent,
  requestId: c.requestId,
});

const workbooks = defineRoute({
  GET: endpoint({
    policy: { permission: "vendorWorkbooks:read" },
    handler: async ({ db, auth }) => ({
      workbooks: await listVendorWorkbooks(db, auth.user),
    }),
  }),
});
const workbookItem = defineRoute({
  GET: endpoint({
    policy: { permission: "vendorWorkbooks:read" },
    handler: async ({ db, auth, params }) => ({
      workbook: await getVendorWorkbook(db, auth.user, param(params, "id")),
    }),
  }),
});
const sheetDocument = defineRoute({
  GET: endpoint({
    policy: { permission: "vendorWorkbooks:read" },
    handler: async ({ db, auth, params }) => ({
      document: await getVendorSheetDocument(
        db,
        auth.user,
        param(params, "id"),
        param(params, "sheetId"),
      ),
    }),
  }),
});
const responses = defineRoute({
  PUT: endpoint({
    policy: { permission: "vendorResponses:write" },
    body: saveVendorResponsesSchema,
    maxBodyBytes: 3_800_000,
    handler: async (c) => ({
      result: await saveVendorResponses(
        c.db,
        c.auth.user,
        param(c.params, "id"),
        param(c.params, "sheetId"),
        c.body,
        meta(c),
      ),
    }),
  }),
});
const validate = defineRoute({
  GET: endpoint({
    policy: { permission: "vendorWorkbooks:read" },
    handler: async ({ db, auth, params }) => {
      const missing = await findMissingRequired(
        db,
        auth.user,
        param(params, "id"),
      );
      return { missingCount: missing.length, missing: missing.slice(0, 200) };
    },
  }),
});
const submit = defineRoute({
  POST: endpoint({
    policy: { permission: "vendorWorkbooks:submit" },
    handler: async (c) => ({
      ...(await submitVendorWorkbook(
        c.db,
        c.auth.user,
        param(c.params, "id"),
        meta(c),
      )),
    }),
  }),
});

/** Everything under /api/vendor/workbooks*, served by the single function api/vendor/[...path].ts. */
export const vendorSheetsRouter = createRouter([
  { pattern: "/api/vendor/workbooks", route: workbooks },
  { pattern: "/api/vendor/workbooks/:id", route: workbookItem },
  { pattern: "/api/vendor/workbooks/:id/missing-required", route: validate },
  { pattern: "/api/vendor/workbooks/:id/submit", route: submit },
  {
    pattern: "/api/vendor/workbooks/:id/sheets/:sheetId/document",
    route: sheetDocument,
  },
  {
    pattern: "/api/vendor/workbooks/:id/sheets/:sheetId/responses",
    route: responses,
  },
]);
