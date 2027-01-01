import { assertCanCreateIn } from '../services/department-delete.js';
import { createVendorSchema } from '../../shared/schemas/vendor.js';
import { defineRoute, endpoint, json } from '../http/route.js';
import { createVendor, listVendors } from '../services/vendors.js';

export const vendorsRoute = defineRoute({
  GET: endpoint({
    policy: { permission: 'vendors:read' },
    handler: async ({ db, departmentId }) => ({ vendors: await listVendors(db, departmentId) }),
  }),
  POST: endpoint({
    policy: { permission: 'vendors:write' },
    body: createVendorSchema,
    handler: async ({ db, auth, body, ipAddress, userAgent, requestId, departmentId }) => {
      await assertCanCreateIn(db, departmentId);
      const vendor = await createVendor(db, body, auth.user, { ipAddress, userAgent, requestId }, departmentId);
      return json(201, { vendor });
    },
  }),
});
