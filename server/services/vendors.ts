import { desc } from 'drizzle-orm';
import type { SessionUser } from '../../shared/schemas/auth.js';
import type { CreateVendorInput, VendorSummary } from '../../shared/schemas/vendor.js';
import type { Database } from '../db/client.js';
import { vendors } from '../db/schema/index.js';
import { conflict } from '../http/errors.js';
import { recordActivity } from './audit.js';

const toSummary = (v: typeof vendors.$inferSelect): VendorSummary => ({
  id: v.id,
  code: v.code,
  name: v.name,
  status: v.status,
  contactEmail: v.contactEmail,
  createdAt: v.createdAt.toISOString(),
});

export async function listVendors(db: Database): Promise<VendorSummary[]> {
  const rows = await db.select().from(vendors).orderBy(desc(vendors.createdAt)).limit(500);
  return rows.map(toSummary);
}

export async function createVendor(
  db: Database,
  input: CreateVendorInput,
  actor: SessionUser,
  meta: { ipAddress: string | null; userAgent: string | null; requestId: string },
): Promise<VendorSummary> {
  try {
    const [row] = await db
      .insert(vendors)
      .values({
        code: input.code,
        name: input.name,
        legalName: input.legalName ?? null,
        contactEmail: input.contactEmail ?? null,
        phone: input.phone ?? null,
        notes: input.notes ?? null,
        createdBy: actor.id,
      })
      .returning();
    await recordActivity(db, {
      actorUserId: actor.id,
      actorRole: actor.role,
      action: 'vendor.created',
      entityType: 'vendor',
      entityId: row!.id,
      vendorId: row!.id,
      metadata: { code: row!.code, name: row!.name },
      ...meta,
    });
    return toSummary(row!);
  } catch (err) {
    if (isUniqueViolation(err)) throw conflict(`A vendor with code ${input.code} already exists`);
    throw err;
  }
}

/** Postgres SQLSTATE 23505 = unique_violation (works for both pg-style drivers and PGlite). */
export function isUniqueViolation(err: unknown): boolean {
  let e: unknown = err;
  for (let depth = 0; e && typeof e === 'object' && depth < 3; depth++) {
    if ((e as { code?: string }).code === '23505') return true;
    e = (e as { cause?: unknown }).cause;
  }
  return false;
}
