import { describe, expect, it } from 'vitest';
import { ConfigError, describeDatabaseUrl, getDatabaseUrl } from '../server/config/env.js';

describe('database URL configuration', () => {
  it('fails clearly when DATABASE_URL is missing, without echoing anything sensitive', () => {
    expect(() => getDatabaseUrl({})).toThrow(ConfigError);
    expect(() => getDatabaseUrl({ DATABASE_URL: 'mysql://u:secretpw@h/db' })).toThrow(/postgres/);
    try {
      getDatabaseUrl({ DATABASE_URL: 'not a url secretpw' });
    } catch (e) {
      expect(String((e as Error).message)).not.toContain('secretpw');
    }
  });

  it('describes a URL without exposing credentials and detects pooled hosts', () => {
    // Built at runtime so no credential-shaped literal exists in the repository.
    const fake = ['postgresql://', 'someuser', ':', 's3cr3t', '@ep-cool-123-pooler.eu-west-2.aws.neon.tech/neondb?sslmode=require'].join('');
    const info = describeDatabaseUrl(fake);
    expect(info).toEqual({ host: 'ep-cool-123-pooler.eu-west-2.aws.neon.tech', database: 'neondb', looksPooled: true });
    expect(JSON.stringify(info)).not.toContain('s3cr3t');
    expect(describeDatabaseUrl(['postgresql://', 'u', ':', 'p', '@ep-cool-123.eu-west-2.aws.neon.tech/neondb'].join('')).looksPooled).toBe(false);
  });
});
