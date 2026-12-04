import { z } from 'zod';
import {
  createCategorySchema,
  createVendorUserSchema,
  updateCategorySchema,
  updateUserSchema,
  updateVendorSchema,
  vendorListQuerySchema,
} from '../../shared/schemas/admin.js';
import { createVendorSchema } from '../../shared/schemas/vendor.js';
import { notFound, validationFailed } from '../http/errors.js';
import { createRouter } from '../http/router.js';
import { defineRoute, endpoint, json } from '../http/route.js';
import {
  createAdminVendor,
  createCategory,
  createVendorUser,
  getAdminVendor,
  getDashboard,
  listAdminVendors,
  listCategories,
  listMasterWorkbooks,
  resetVendorUserPassword,
  updateAdminVendor,
  updateCategory,
  updateVendorUser,
} from '../services/admin.js';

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

const dashboard = defineRoute({
  GET: endpoint({ policy: { permission: 'dashboard:read' }, handler: async ({ db }) => ({ ...(await getDashboard(db)) }) }),
});

const vendorsCollection = defineRoute({
  GET: endpoint({
    policy: { permission: 'vendors:read' },
    handler: async ({ db, url }) => {
      const parsed = vendorListQuerySchema.safeParse({
        q: url.searchParams.get('q') || undefined,
        status: url.searchParams.get('status') || undefined,
      });
      if (!parsed.success) throw validationFailed(parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })));
      return { vendors: await listAdminVendors(db, parsed.data) };
    },
  }),
  POST: endpoint({
    policy: { permission: 'vendors:write' },
    body: createVendorSchema,
    handler: async (c) => json(201, { vendor: await createAdminVendor(c.db, c.body, c.auth.user, meta(c)) }),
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
});

const vendorUsers = defineRoute({
  POST: endpoint({
    policy: { permission: 'users:manage' },
    body: createVendorUserSchema,
    handler: async (c) => secretResponse(201, await createVendorUser(c.db, idParam(c.params), c.body, c.auth.user, meta(c))),
  }),
});

const userItem = defineRoute({
  PATCH: endpoint({
    policy: { permission: 'users:manage' },
    body: updateUserSchema,
    handler: async (c) => ({ user: await updateVendorUser(c.db, idParam(c.params), c.body, c.auth.user, meta(c)) }),
  }),
});

const userPasswordReset = defineRoute({
  POST: endpoint({
    policy: { permission: 'users:manage' },
    handler: async (c) => secretResponse(200, await resetVendorUserPassword(c.db, idParam(c.params), c.auth.user, meta(c))),
  }),
});

const categoriesCollection = defineRoute({
  GET: endpoint({
    policy: { permission: 'categories:read' },
    handler: async ({ db }) => ({ categories: await listCategories(db) }),
  }),
  POST: endpoint({
    policy: { permission: 'categories:write' },
    body: createCategorySchema,
    handler: async (c) => json(201, { category: await createCategory(c.db, c.body, c.auth.user, meta(c)) }),
  }),
});

const categoryItem = defineRoute({
  PATCH: endpoint({
    policy: { permission: 'categories:write' },
    body: updateCategorySchema,
    handler: async (c) => ({ category: await updateCategory(c.db, idParam(c.params), c.body, c.auth.user, meta(c)) }),
  }),
});

const masterWorkbooksCollection = defineRoute({
  GET: endpoint({
    policy: { permission: 'masterWorkbooks:read' },
    handler: async ({ db }) => ({ workbooks: await listMasterWorkbooks(db) }),
  }),
});

/** Everything under /api/admin/*, served by the single function api/admin/[...path].ts. */
export const adminRouter = createRouter([
  { pattern: '/api/admin/dashboard', route: dashboard },
  { pattern: '/api/admin/vendors', route: vendorsCollection },
  { pattern: '/api/admin/vendors/:id', route: vendorItem },
  { pattern: '/api/admin/vendors/:id/users', route: vendorUsers },
  { pattern: '/api/admin/users/:id', route: userItem },
  { pattern: '/api/admin/users/:id/reset-password', route: userPasswordReset },
  { pattern: '/api/admin/categories', route: categoriesCollection },
  { pattern: '/api/admin/categories/:id', route: categoryItem },
  { pattern: '/api/admin/master-workbooks', route: masterWorkbooksCollection },
]);
