import { defineConfig } from 'drizzle-kit';

/**
 * Drizzle Kit configuration (used by `db:generate` and `db:migrate`).
 *
 * DATABASE_URL is read from the process environment (or a local, git-ignored `.env`).
 * For migrations, pass the DIRECT (non-pooled) Neon connection string inline:
 *   DATABASE_URL="<direct url>" npm run db:migrate
 */
try {
  process.loadEnvFile('.env');
} catch {
  // No local .env file; rely on the process environment.
}

export default defineConfig({
  dialect: 'postgresql',
  schema: './server/db/schema/index.ts',
  out: './drizzle',
  dbCredentials: {
    // `generate` does not connect, so an absent URL must not break it.
    url: process.env.DATABASE_URL ?? '',
  },
  strict: true,
  verbose: true,
});
