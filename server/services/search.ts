import { eq, sql } from 'drizzle-orm';
import { matchesSearch, parseSearch, type SearchHit, type SearchResponse } from '../../shared/search-query.js';
import type { Database } from '../db/client.js';
import {
  masterWorkbooks,
  procurementCategories,
  users,
  vendorAssignments,
  vendorMembers,
  vendorWorkbooks,
  vendors,
} from '../db/schema/index.js';
import { isSchemaMismatch } from '../http/route.js';

const DROPDOWN_PER_KIND = 8;
export const PAGE_PER_KIND = 100;
const KIND_ORDER = ['vendor', 'package', 'workbook', 'vendor-workbook', 'email'] as const;

/**
 * Admin search over vendors, packages, master workbooks, vendor workbooks and e-mail addresses (vendor contact e-mails,
 * vendor users' log-in e-mails, Cc lists). The data set is small (tens of vendors), so each record is flattened to one
 * searchable string and filtered in memory; that keeps AND / OR across fields exactly right.
 */
export async function adminSearch(db: Database, rawQuery: string, perKind = DROPDOWN_PER_KIND, departmentId: string | null = null): Promise<SearchResponse> {
  const parsed = parseSearch(rawQuery);
  if (!parsed.groups.length) return { hits: [], truncated: false };

  const [vendorRowsAll, userRowsAll, categoryRowsAll, masterRowsAll, workbookRowsAll] = await Promise.all([
    db
      .select({ id: vendors.id, departmentId: vendors.departmentId, code: vendors.code, name: vendors.name, legalName: vendors.legalName, contactEmail: vendors.contactEmail, phone: vendors.phone, status: vendors.status })
      .from(vendors),
    db
      .select({ id: users.id, email: users.email, displayName: users.displayName, vendorId: vendorMembers.vendorId })
      .from(users)
      .innerJoin(vendorMembers, eq(vendorMembers.userId, users.id)),
    db
      .select({ id: procurementCategories.id, departmentId: procurementCategories.departmentId, code: procurementCategories.code, name: procurementCategories.name, description: procurementCategories.description })
      .from(procurementCategories),
    db
      .select({ id: masterWorkbooks.id, code: masterWorkbooks.code, name: masterWorkbooks.name, description: masterWorkbooks.description, status: masterWorkbooks.status, categoryId: masterWorkbooks.categoryId, currentVersion: masterWorkbooks.currentVersion })
      .from(masterWorkbooks),
    db
      .select({ id: vendorWorkbooks.id, code: vendorWorkbooks.code, name: vendorWorkbooks.name, status: vendorWorkbooks.status, vendorId: vendorWorkbooks.vendorId, masterWorkbookId: vendorWorkbooks.masterWorkbookId, assignmentId: vendorWorkbooks.assignmentId })
      .from(vendorWorkbooks),
  ]);

  // One department only (department administrators always; the super admin when a department is chosen).
  const vendorRows = departmentId ? vendorRowsAll.filter((v) => v.departmentId === departmentId) : vendorRowsAll;
  const vendorIds = new Set(vendorRows.map((v) => v.id));
  const categoryRows = departmentId ? categoryRowsAll.filter((c) => c.departmentId === departmentId) : categoryRowsAll;
  const categoryIds = new Set(categoryRows.map((c) => c.id));
  const userRows = departmentId ? userRowsAll.filter((u) => vendorIds.has(u.vendorId)) : userRowsAll;
  const masterRows = departmentId ? masterRowsAll.filter((m) => categoryIds.has(m.categoryId)) : masterRowsAll;
  const workbookRows = departmentId ? workbookRowsAll.filter((w) => vendorIds.has(w.vendorId)) : workbookRowsAll;

  // Cc lists live in a column added by a later migration; if it is not there yet the search simply leaves them out.
  let ccRows: { assignmentId: string; ccEmails: string[] }[] = [];
  try {
    ccRows = await db
      .select({ assignmentId: vendorAssignments.id, ccEmails: sql<string[]>`${vendorAssignments.ccEmails}` })
      .from(vendorAssignments);
  } catch (err) {
    if (!isSchemaMismatch(err)) throw err;
  }

  if (departmentId) {
    const keep = new Set(workbookRows.map((w) => w.assignmentId));
    ccRows = ccRows.filter((a) => keep.has(a.assignmentId));
  }

  const vendorById = new Map(vendorRows.map((v) => [v.id, v]));
  const categoryById = new Map(categoryRows.map((c) => [c.id, c]));
  const masterById = new Map(masterRows.map((m) => [m.id, m]));
  const workbookByAssignment = new Map(workbookRows.map((w) => [w.assignmentId, w]));
  const wbCountByVendor = new Map<string, number>();
  for (const w of workbookRows) wbCountByVendor.set(w.vendorId, (wbCountByVendor.get(w.vendorId) ?? 0) + 1);
  const mastersByCategory = new Map<string, number>();
  for (const m of masterRows) mastersByCategory.set(m.categoryId, (mastersByCategory.get(m.categoryId) ?? 0) + 1);
  const usersByVendor = new Map<string, typeof userRows>();
  for (const u of userRows) usersByVendor.set(u.vendorId, [...(usersByVendor.get(u.vendorId) ?? []), u]);

  const found: Record<string, SearchHit[]> = { vendor: [], package: [], workbook: [], 'vendor-workbook': [], email: [] };
  const counts: Record<string, number> = {};
  const add = (hit: SearchHit) => {
    counts[hit.kind] = (counts[hit.kind] ?? 0) + 1;
    if (found[hit.kind]!.length < perKind) found[hit.kind]!.push(hit);
  };
  const has = (...parts: (string | null | undefined)[]) => matchesSearch(parsed, parts.filter(Boolean).join(' \u0001 '));

  for (const v of vendorRows) {
    const emails = (usersByVendor.get(v.id) ?? []).map((u) => u.email);
    if (has(v.code, v.name, v.legalName, v.contactEmail, v.phone, v.status, ...emails)) {
      add({ kind: 'vendor', id: v.id, title: v.name, subtitle: [v.code, v.contactEmail].filter(Boolean).join(' · '), to: `/admin/vendors/${v.id}`, fields: [v.name, v.code, v.contactEmail ?? '', v.phone ?? '', v.status, String(wbCountByVendor.get(v.id) ?? 0)] });
    }
  }
  for (const c of categoryRows) {
    if (has(c.code, c.name, c.description)) add({ kind: 'package', id: c.id, title: c.name, subtitle: c.code, to: '/admin/categories', fields: [c.name, c.code, c.description ?? '', String(mastersByCategory.get(c.id) ?? 0)] });
  }
  for (const m of masterRows) {
    const cat = categoryById.get(m.categoryId);
    if (has(m.code, m.name, m.description, m.status, cat?.name, cat?.code)) {
      add({ kind: 'workbook', id: m.id, title: m.name, subtitle: [m.code, cat?.name].filter(Boolean).join(' · '), to: `/admin/workbooks/${m.id}`, fields: [m.name, m.code, cat?.name ?? '', m.status, String(m.currentVersion)] });
    }
  }
  for (const w of workbookRows) {
    const v = vendorById.get(w.vendorId);
    const m = masterById.get(w.masterWorkbookId);
    if (has(w.code, w.name, w.status, v?.name, v?.code, m?.name, m?.code)) {
      add({ kind: 'vendor-workbook', id: w.id, title: w.name, subtitle: [w.code, v?.name].filter(Boolean).join(' · '), to: `/admin/vendor-workbooks/${w.id}`, fields: [w.name, w.code, v?.name ?? '', m?.name ?? '', w.status] });
    }
  }

  // E-mail addresses: one hit per distinct address, saying where it is used.
  const emailUse = new Map<string, { email: string; uses: string[]; to: string }>();
  const note = (email: string | null | undefined, use: string, to: string) => {
    const e = email?.trim();
    if (!e) return;
    const key = e.toLowerCase();
    const cur = emailUse.get(key) ?? { email: e, uses: [], to };
    if (!cur.uses.includes(use)) cur.uses.push(use);
    emailUse.set(key, cur);
  };
  for (const v of vendorRows) note(v.contactEmail, `Contact of ${v.name}`, `/admin/vendors/${v.id}`);
  for (const u of userRows) {
    const v = vendorById.get(u.vendorId);
    note(u.email, `User ${u.displayName} of ${v?.name ?? 'a vendor'}`, `/admin/vendors/${u.vendorId}`);
  }
  for (const a of ccRows) {
    const w = workbookByAssignment.get(a.assignmentId);
    for (const e of a.ccEmails ?? []) note(e, `Cc on ${w?.name ?? 'a workbook'}`, w ? `/admin/vendor-workbooks/${w.id}` : '/admin/vendors');
  }
  for (const e of emailUse.values()) {
    if (has(e.email, ...e.uses)) add({ kind: 'email', id: e.email.toLowerCase(), title: e.email, subtitle: e.uses.join(' · '), to: e.to, fields: [e.email, e.uses.join(' · ')] });
  }

  const hits = KIND_ORDER.flatMap((k) => found[k]!);
  const truncated = KIND_ORDER.some((k) => (counts[k] ?? 0) > perKind);
  return { hits, truncated };
}
