import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Database, OpenDatabase } from "../server/db/client.js";
import { resetStatusCache } from "../server/routes/health.js";
import { resolveRoute } from "../server/routes/index.js";
import {
  ADMIN_PASSWORD,
  VENDOR_PASSWORD,
  createTestDb,
  seedBasics,
} from "./helpers/test-db.js";

const ORIGIN = "https://bhq.example.test";
let t: Awaited<ReturnType<typeof createTestDb>>;
let db: Database;
let openDb: OpenDatabase;
let adminCookie: string;
let vendorCookie: string;

/* eslint-disable @typescript-eslint/no-explicit-any */
async function call(
  path: string,
  init: { method?: string; body?: unknown; cookie?: string } = {},
) {
  const method = init.method ?? "GET";
  const headers = new Headers({
    host: "bhq.example.test",
    "x-forwarded-proto": "https",
  });
  if (init.cookie) headers.set("cookie", init.cookie);
  if (method !== "GET") headers.set("origin", ORIGIN);
  if (init.body !== undefined) headers.set("content-type", "application/json");
  const hit = resolveRoute(new URL(ORIGIN + path).pathname);
  if (!hit) throw new Error(`no route for ${path}`);
  return hit.route.handle(
    new Request(ORIGIN + path, {
      method,
      headers,
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    }),
    openDb,
    hit.params,
  );
}
async function login(email: string, password: string) {
  const res = await call("/api/auth/login", {
    method: "POST",
    body: { email, password },
  });
  return (res.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
}

beforeAll(async () => {
  t = await createTestDb();
  db = t.db;
  openDb = t.openDb;
  await seedBasics(db);
  adminCookie = await login("admin@example.test", ADMIN_PASSWORD);
  vendorCookie = await login("user@abb.example.test", VENDOR_PASSWORD);
});
afterAll(() => t.close());

describe("GET /api/health/db (status bar)", () => {
  it("gives anonymous callers only the connection status", async () => {
    resetStatusCache();
    const res = await call("/api/health/db");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "ok", database: "connected" });
  });

  it("gives a vendor the type and check time but neither the database name nor the storage size", async () => {
    const body = (await (
      await call("/api/health/db", { cookie: vendorCookie })
    ).json()) as any;
    expect(body).toMatchObject({
      status: "ok",
      database: "connected",
      databaseType: "PostgreSQL",
    });
    expect(Number.isNaN(Date.parse(body.checkedAt))).toBe(false);
    expect(body).not.toHaveProperty("databaseName");
    expect(body).not.toHaveProperty("storageUsedBytes");
  });

  it("gives the Admin the real database name and a storage size read from PostgreSQL", async () => {
    resetStatusCache();
    const body = (await (
      await call("/api/health/db", { cookie: adminCookie })
    ).json()) as any;
    expect(typeof body.databaseName).toBe("string");
    expect(body.databaseName.length).toBeGreaterThan(0);
    expect(body.storageUsedBytes).toBeGreaterThan(100_000); // a migrated schema is never empty
    const text = JSON.stringify(body);
    expect(text).not.toMatch(/postgres(ql)?:\/\/|password|ep-|\.neon\.tech/i);
  });

  it("reflects real growth in storage instead of a hardcoded number", async () => {
    resetStatusCache();
    const before = (
      (await (
        await call("/api/health/db", { cookie: adminCookie })
      ).json()) as any
    ).storageUsedBytes as number;
    // Insert enough audit-style rows to move the size; a size that never changes would mean a stub.
    await db.execute(
      sql`create table status_probe as select i, repeat('x', 2000) as pad from generate_series(1, 4000) i`,
    );
    resetStatusCache();
    const after = (
      (await (
        await call("/api/health/db", { cookie: adminCookie })
      ).json()) as any
    ).storageUsedBytes as number;
    expect(after).toBeGreaterThan(before);
    await db.execute(sql`drop table status_probe`);
  });

  it("caches the size briefly so polling does not hammer the database", async () => {
    resetStatusCache();
    let sizeQueries = 0;
    const real = db.execute.bind(db);
    const spy = vi.spyOn(db, "execute").mockImplementation(((q: any) => {
      const text = JSON.stringify(q?.queryChunks ?? q);
      if (text.includes("pg_database_size")) sizeQueries++;
      return real(q);
    }) as never);
    await call("/api/health/db", { cookie: adminCookie });
    await call("/api/health/db", { cookie: adminCookie });
    await call("/api/health/db", { cookie: adminCookie });
    expect(sizeQueries).toBe(1);
    spy.mockRestore();
  });

  it("reports unavailable (503) with no driver details when the database is down", async () => {
    const broken: OpenDatabase = () => ({
      db: {
        execute: () =>
          Promise.reject(
            new Error("connect ECONNREFUSED postgres://u:pw@host/db"),
          ),
      } as unknown as Database,
      close: async () => undefined,
    });
    const hit = resolveRoute("/api/health/db")!;
    const res = await hit.route.handle(
      new Request(ORIGIN + "/api/health/db"),
      broken,
    );
    expect(res.status).toBe(503);
    const body = await res.json();
    expect(body).toMatchObject({ status: "degraded", database: "unavailable" });
    expect(JSON.stringify(body)).not.toMatch(/ECONNREFUSED|postgres:|pw/);
  });
});
