/**
 * Server-side environment access. Nothing in this file may be imported by browser code.
 * Error messages deliberately never include the connection string or any credential.
 */
export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConfigError';
  }
}

export function getDatabaseUrl(env: NodeJS.ProcessEnv = process.env): string {
  const url = env.DATABASE_URL?.trim();
  if (!url) {
    throw new ConfigError('DATABASE_URL is not set. See .env.example and the README (Database setup).');
  }
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new ConfigError('DATABASE_URL is not a valid URL.');
  }
  if (parsed.protocol !== 'postgres:' && parsed.protocol !== 'postgresql:') {
    throw new ConfigError('DATABASE_URL must start with postgres:// or postgresql://');
  }
  return url;
}

export interface DatabaseUrlInfo {
  host: string;
  database: string;
  /** Heuristic: Neon pooled endpoints contain "-pooler" in the host name. */
  looksPooled: boolean;
}

/** Non-sensitive description of a connection string (never includes user or password). */
export function describeDatabaseUrl(url: string): DatabaseUrlInfo {
  const parsed = new URL(url);
  return {
    host: parsed.hostname,
    database: parsed.pathname.replace(/^\//, ''),
    looksPooled: parsed.hostname.includes('-pooler'),
  };
}

/** Load a local, git-ignored .env file if present (Node >= 20.12). No-op on Vercel. */
export function loadLocalEnvFile(path = '.env'): void {
  try {
    process.loadEnvFile(path);
  } catch {
    // File absent: rely on the real environment.
  }
}
