import { HttpError } from '../http/errors.js';

export const TEST_CODE_PREFIX = 'TEST_';
/** `.test` is a reserved TLD (RFC 2606): addresses ending in it can never be a real person. */
export const TEST_EMAIL_SUFFIX = '.test';

/**
 * Preview and Production share ONE Neon database. To keep Preview testing from touching real
 * business data, every Preview deployment may only create and change clearly marked test
 * records: codes starting with TEST_ and user emails ending in .test. Decided on the server
 * from VERCEL_ENV at request time. Production and local runs are not affected.
 *
 * Explicit opt-out (e.g. to do real Admin work in Preview before a Production release):
 * set PREVIEW_ALLOW_NON_TEST_RECORDS=true in the Vercel Preview environment.
 */
export function testRecordsOnly(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.VERCEL_ENV?.trim().toLowerCase() === 'preview' && env.PREVIEW_ALLOW_NON_TEST_RECORDS !== 'true';
}

const isTestCode = (code: string) => code.toUpperCase().startsWith(TEST_CODE_PREFIX);
const isTestEmail = (email: string) => email.toLowerCase().endsWith(TEST_EMAIL_SUFFIX);

const create = (message: string) => new HttpError(422, 'test_records_only', message);
const modify = (what: string) =>
  new HttpError(403, 'test_records_only', `This ${what} is not a test record. Preview deployments share the live database and may only change TEST_ records.`);

/** New records: must be recognisably test data. */
export function assertTestCodeForCreate(code: string, what: 'vendor' | 'category' | 'workbook'): void {
  if (testRecordsOnly() && !isTestCode(code)) {
    throw create(`Preview deployments share the live database. Use a ${what} code starting with ${TEST_CODE_PREFIX} (for example ${TEST_CODE_PREFIX}ABB).`);
  }
}
export function assertTestEmailForCreate(email: string): void {
  if (testRecordsOnly() && !isTestEmail(email)) {
    throw create(`Preview deployments share the live database. Use a test email ending in ${TEST_EMAIL_SUFFIX} (for example asha@abb.example${TEST_EMAIL_SUFFIX}).`);
  }
}

/** Existing records: Preview may not modify anything that is not test data. */
export function assertTestCodeForChange(code: string, what: 'vendor' | 'category' | 'workbook'): void {
  if (testRecordsOnly() && !isTestCode(code)) throw modify(what);
}
export function assertTestEmailForChange(email: string): void {
  if (testRecordsOnly() && !isTestEmail(email)) throw modify('user');
}
