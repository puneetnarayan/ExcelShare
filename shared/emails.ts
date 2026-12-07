import { emailSchema } from './schemas/auth.js';

export const MAX_CC_EMAILS = 20;

/** "a@x.com, B@y.com; a@x.com" -> unique, lower-cased valid addresses plus the entries that are not valid e-mail addresses. */
export function parseEmailList(input: string): { emails: string[]; invalid: string[] } {
  const emails: string[] = [];
  const invalid: string[] = [];
  for (const raw of input.split(/[,;\s]+/).map((s) => s.trim()).filter(Boolean)) {
    const r = emailSchema.safeParse(raw);
    if (!r.success) invalid.push(raw);
    else if (!emails.includes(r.data)) emails.push(r.data);
  }
  return { emails, invalid };
}
