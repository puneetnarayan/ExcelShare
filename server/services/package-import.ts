import { and, eq, inArray, sql } from 'drizzle-orm';
import type { SessionUser } from '../../shared/schemas/auth.js';
import { createCategorySchema } from '../../shared/schemas/admin.js';
import type { PackageImportRequest, PackageImportResult } from '../../shared/schemas/package-import.js';
import type { Database } from '../db/client.js';
import { procurementCategories } from '../db/schema/index.js';
import { createCategory, type AuditMeta } from './admin.js';
import { resolveDepartmentForCreate } from './departments.js';

/** Creates the packages of the sheet that are not yet in the department; existing codes are never changed. A preview writes nothing. */
export async function importPackages(
  db: Database,
  req: PackageImportRequest,
  actor: SessionUser,
  meta: AuditMeta,
  departmentId: string | null,
): Promise<PackageImportResult> {
  const dept = await resolveDepartmentForCreate(db, departmentId);
  const result: PackageImportResult = { dryRun: req.dryRun, created: 0, existing: 0, issues: [] };
  const lines = req.rows.filter((r) => r.code.trim() || r.name.trim());
  const codes = [...new Set(lines.map((r) => r.code.trim().toUpperCase()).filter(Boolean))];
  const existing = new Set(
    codes.length
      ? (await db.select({ code: procurementCategories.code }).from(procurementCategories).where(and(eq(procurementCategories.departmentId, dept), inArray(sql`upper(${procurementCategories.code})`, codes)))).map((c) => c.code.toUpperCase())
      : [],
  );
  const seen = new Set<string>();
  for (const r of lines) {
    const parsed = createCategorySchema.safeParse({ code: r.code, name: r.name, ...(r.description.trim() ? { description: r.description } : {}) });
    if (!parsed.success) {
      result.issues.push({ row: r.row, message: parsed.error.issues.map((i) => `${i.path.join('.') || 'row'}: ${i.message}`).join('; ') });
      continue;
    }
    const code = parsed.data.code;
    if (existing.has(code)) {
      result.existing++;
      continue;
    }
    if (seen.has(code)) {
      result.issues.push({ row: r.row, message: `Package ${code} is repeated in the file; skipped` });
      continue;
    }
    seen.add(code);
    if (!req.dryRun) {
      try {
        await createCategory(db, parsed.data, actor, meta, dept);
      } catch (e) {
        result.issues.push({ row: r.row, message: `Package ${code} not created (${e instanceof Error ? e.message : 'error'})` });
        continue;
      }
    }
    result.created++;
  }
  result.issues.sort((a, b) => a.row - b.row);
  return result;
}
