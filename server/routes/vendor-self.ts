import { eq } from 'drizzle-orm';
import { vendors } from '../db/schema/index.js';
import { forbidden } from '../http/errors.js';
import { defineRoute, endpoint } from '../http/route.js';
import { can } from '../authz/permissions.js';

/**
 * The signed-in VENDOR user's own vendor. The vendor id comes from the server-side session,
 * never from the URL or body, so one vendor can never read another's record.
 */
export const vendorMeRoute = defineRoute({
  GET: endpoint({
    policy: 'authenticated',
    handler: async ({ db, auth }) => {
      if (!can(auth.user.role, 'vendorWorkbooks:read') || auth.user.role === 'ADMIN' || !auth.user.vendor) throw forbidden();
      const [v] = await db
        .select({ id: vendors.id, code: vendors.code, name: vendors.name, status: vendors.status })
        .from(vendors)
        .where(eq(vendors.id, auth.user.vendor.id))
        .limit(1);
      return { vendor: v ?? null };
    },
  }),
});
