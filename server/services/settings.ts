import { eq } from 'drizzle-orm';
import type { SessionUser } from '../../shared/schemas/auth.js';
import { DEFAULT_SETTINGS, withDefaults, type AppSettings } from '../../shared/schemas/settings.js';
import type { Database } from '../db/client.js';
import { orUntilMigrated } from '../db/tolerant.js';
import { appSettings } from '../db/schema/index.js';
import type { AuditMeta } from './admin.js';
import { audit } from './master-workbooks.js';

/** The app-wide settings. Until the migration that creates the table has been applied, the defaults are used. */
export async function getSettings(db: Database): Promise<AppSettings> {
  return orUntilMigrated(
    async () => {
      const [row] = await db.select({ value: appSettings.value }).from(appSettings).where(eq(appSettings.key, 'app')).limit(1);
      return withDefaults(row?.value);
    },
    async () => DEFAULT_SETTINGS,
  );
}

export async function saveSettings(db: Database, actor: SessionUser, input: AppSettings, meta: AuditMeta): Promise<AppSettings> {
  const settings = withDefaults(input);
  const value: Record<string, unknown> = { ...settings };
  await db
    .insert(appSettings)
    .values({ key: 'app', value, updatedBy: actor.id })
    .onConflictDoUpdate({ target: appSettings.key, set: { value, updatedAt: new Date(), updatedBy: actor.id } });
  await audit(db, actor, meta, { action: 'settings.updated', entityType: 'settings', entityId: null, metadata: value });
  return settings;
}
