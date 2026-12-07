import { isSchemaMismatch } from '../http/route.js';

/**
 * Runs `primary`; if Postgres says a column or table the code expects does not exist yet (a migration that has not been
 * applied), runs `fallback` instead. Used so that read-only pages keep working, with the new data left out, until the
 * guarded migration workflow has been run. Any other error is rethrown.
 */
export async function orUntilMigrated<T>(primary: () => Promise<T>, fallback: () => Promise<T>): Promise<T> {
  try {
    return await primary();
  } catch (err) {
    if (!isSchemaMismatch(err)) throw err;
    return fallback();
  }
}
