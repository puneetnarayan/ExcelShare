import type { ConnectionAssignment, ConnectionUser } from './schemas/reports.js';

export interface VendorPackages {
  vendorId: string;
  vendorCode: string;
  vendorName: string;
  packages: { code: string; name: string; status: string }[];
}
export interface EmailPackages {
  email: string;
  roles: ('To' | 'Cc' | 'Portal user')[];
  vendors: string[];
  packages: { code: string; name: string }[];
}
export interface PackageParties {
  packageId: string;
  packageCode: string;
  packageName: string;
  vendors: { code: string; name: string; status: string }[];
  toEmails: string[];
  ccEmails: string[];
  userEmails: string[];
}

const byText = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: 'base' });
const uniq = (xs: string[]) => [...new Set(xs)].sort(byText);

/** Pure: the three views (vendor -> packages, e-mail -> packages, package -> vendors and e-mails). Revoked assignments are left out. */
export function buildConnectionViews(assignments: ConnectionAssignment[], users: ConnectionUser[]) {
  const live = assignments.filter((a) => a.status === 'ACTIVE');

  const vendorMap = new Map<string, VendorPackages>();
  for (const a of live) {
    const v = vendorMap.get(a.vendorId) ?? { vendorId: a.vendorId, vendorCode: a.vendorCode, vendorName: a.vendorName, packages: [] };
    v.packages.push({ code: a.packageCode, name: a.packageName, status: a.status });
    vendorMap.set(a.vendorId, v);
  }

  const emailMap = new Map<string, { roles: Set<EmailPackages['roles'][number]>; vendors: Set<string>; packages: Map<string, string> }>();
  const touch = (email: string, role: EmailPackages['roles'][number], vendor: string, pkgCode: string, pkgName: string) => {
    const e = emailMap.get(email) ?? { roles: new Set(), vendors: new Set(), packages: new Map() };
    e.roles.add(role);
    e.vendors.add(vendor);
    e.packages.set(pkgCode, pkgName);
    emailMap.set(email, e);
  };
  for (const a of live) {
    if (a.toEmail) touch(a.toEmail.toLowerCase(), 'To', a.vendorName, a.packageCode, a.packageName);
    for (const c of a.ccEmails) touch(c.toLowerCase(), 'Cc', a.vendorName, a.packageCode, a.packageName);
    for (const u of users) if (u.vendorId === a.vendorId && u.active) touch(u.email.toLowerCase(), 'Portal user', a.vendorName, a.packageCode, a.packageName);
  }

  const pkgMap = new Map<string, PackageParties>();
  for (const a of live) {
    const p = pkgMap.get(a.packageId) ?? { packageId: a.packageId, packageCode: a.packageCode, packageName: a.packageName, vendors: [], toEmails: [], ccEmails: [], userEmails: [] };
    p.vendors.push({ code: a.vendorCode, name: a.vendorName, status: a.status });
    if (a.toEmail) p.toEmails.push(a.toEmail.toLowerCase());
    p.ccEmails.push(...a.ccEmails.map((e) => e.toLowerCase()));
    p.userEmails.push(...users.filter((u) => u.vendorId === a.vendorId && u.active).map((u) => u.email.toLowerCase()));
    pkgMap.set(a.packageId, p);
  }

  return {
    byVendor: [...vendorMap.values()].map((v) => ({ ...v, packages: [...v.packages].sort((x, y) => byText(x.code, y.code)) })).sort((a, b) => byText(a.vendorName, b.vendorName)),
    byEmail: [...emailMap.entries()]
      .map(([email, e]): EmailPackages => ({
        email,
        roles: (['To', 'Cc', 'Portal user'] as const).filter((r) => e.roles.has(r)),
        vendors: uniq([...e.vendors]),
        packages: [...e.packages.entries()].map(([code, name]) => ({ code, name })).sort((x, y) => byText(x.code, y.code)),
      }))
      .sort((a, b) => byText(a.email, b.email)),
    byPackage: [...pkgMap.values()]
      .map((p): PackageParties => ({ ...p, vendors: [...p.vendors].sort((x, y) => byText(x.name, y.name)), toEmails: uniq(p.toEmails), ccEmails: uniq(p.ccEmails), userEmails: uniq(p.userEmails) }))
      .sort((a, b) => byText(a.packageCode, b.packageCode)),
  };
}
