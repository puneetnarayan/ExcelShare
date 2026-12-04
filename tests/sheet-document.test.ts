import { eq } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Database, OpenDatabase } from "../server/db/client.js";
import * as s from "../server/db/schema/index.js";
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
let categoryId: string;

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
/** Admin call: returns { status, body }. */
async function admin(path: string, method = "GET", body?: unknown) {
  const res = await call(path, {
    method,
    ...(body === undefined ? {} : { body }),
    cookie: adminCookie,
  });
  return { status: res.status, body: (await res.json()) as any };
}
const ok = async (p: ReturnType<typeof admin>, status = 200) => {
  const r = await p;
  expect(r.status, JSON.stringify(r.body)).toBe(status);
  return r.body;
};

beforeAll(async () => {
  t = await createTestDb();
  db = t.db;
  openDb = t.openDb;
  await seedBasics(db);
  adminCookie = await login("admin@example.test", ADMIN_PASSWORD);
  vendorCookie = await login("user@abb.example.test", VENDOR_PASSWORD);
  categoryId = (
    await ok(
      admin("/api/admin/categories", "POST", { code: "BHQ_PLC", name: "PLC" }),
      201,
    )
  ).category.id;
});
afterAll(() => t.close());

const newSheet = async (name = "Doc test") => {
  const b = await ok(
    admin("/api/admin/master-workbooks", "POST", { name, categoryId }),
    201,
  );
  return {
    workbookId: b.workbook.id as string,
    sheetId: b.sheets[0].id as string,
  };
};
const col = (over: Record<string, unknown> = {}) => ({
  id: randomUUID(),
  header: "Col",
  dataType: "TEXT",
  owner: "MASTER",
  isRequired: false,
  visibleToVendors: true,
  width: 120,
  choices: [] as string[],
  defaultValue: null,
  currency: null,
  validation: null,
  ...over,
});
const row = (over: Record<string, unknown> = {}) => ({
  id: randomUUID(),
  height: null,
  vendorEditable: null,
  isRequired: false,
  allowVendorDelete: false,
  isLocked: false,
  ...over,
});
const config = { merges: [], freezeRows: 0, freezeColumns: 0 };
const save = (sheetId: string, doc: Record<string, unknown>) =>
  admin(`/api/admin/sheets/${sheetId}/document`, "PUT", doc);
const load = async (sheetId: string) =>
  (await ok(admin(`/api/admin/sheets/${sheetId}/document`))).document as any;

describe("sheet document API: authorization", () => {
  it("rejects anonymous and vendor callers on both methods", async () => {
    const { sheetId } = await newSheet("Auth doc");
    const url = `/api/admin/sheets/${sheetId}/document`;
    for (const method of ["GET", "PUT"]) {
      const body =
        method === "PUT"
          ? {
              baseRevision: 0,
              columns: [],
              rows: [],
              cells: [],
              styles: {},
              config,
            }
          : undefined;
      const anon = await call(url, { method, ...(body ? { body } : {}) });
      expect(anon.status).toBe(401);
      const vendor = await call(url, {
        method,
        cookie: vendorCookie,
        ...(body ? { body } : {}),
      });
      expect(vendor.status).toBe(403);
    }
  });
});

describe("sheet document API: save and reload", () => {
  it("round-trips structure, values, formulas, styles, settings and layout with stable ids", async () => {
    const { sheetId } = await newSheet("Round trip");
    const c1 = col({ header: "Item", owner: "MASTER" });
    const c2 = col({
      header: "Price",
      dataType: "CURRENCY",
      currency: "INR",
      owner: "VENDOR",
      isRequired: true,
      validation: { type: "number", min: 0, max: 100 },
    });
    const c3 = col({
      header: "Status",
      dataType: "SELECT",
      choices: ["Yes", "No"],
      visibleToVendors: false,
    });
    const r1 = row({ height: 40 });
    const r2 = row({
      isLocked: true,
      vendorEditable: false,
      isRequired: true,
      allowVendorDelete: true,
    });
    const doc = {
      baseRevision: 0,
      columns: [c1, c2, c3],
      rows: [r1, r2],
      cells: [
        { r: 0, c: 0, v: "Cable", s: "s1" },
        {
          r: 0,
          c: 1,
          v: 12.5,
          p: {
            vendorEditable: true,
            required: true,
            defaultValue: 1,
            validation: { type: "number", max: 50 },
          },
        },
        { r: 1, c: 1, v: 25, f: "=B1*2" },
      ],
      styles: { s1: { bl: 1, bg: { rgb: "#ffe699" } } },
      config: {
        merges: [{ r1: 0, r2: 1, c1: 2, c2: 2 }],
        freezeRows: 1,
        freezeColumns: 1,
      },
    };
    const res = await ok(save(sheetId, doc));
    expect(res.result.revision).toBe(1);
    expect(res.result.columns.inserted).toBe(3);
    expect(res.result.rows.inserted).toBe(2);
    expect(res.result.cells.written).toBe(3);

    const back = await load(sheetId);
    expect(back.revision).toBe(1);
    expect(back.columns.map((c: any) => c.id)).toEqual([c1.id, c2.id, c3.id]);
    expect(back.rows.map((r: any) => r.id)).toEqual([r1.id, r2.id]);
    expect(back.columns[1]).toMatchObject({
      dataType: "CURRENCY",
      currency: "INR",
      owner: "VENDOR",
      isRequired: true,
      validation: { type: "number", min: 0, max: 100 },
    });
    expect(back.columns[2]).toMatchObject({
      visibleToVendors: false,
      choices: ["Yes", "No"],
    });
    expect(back.rows[0].height).toBe(40);
    expect(back.rows[1]).toMatchObject({
      isLocked: true,
      vendorEditable: false,
      isRequired: true,
      allowVendorDelete: true,
    });
    expect(back.config).toEqual(doc.config);
    const a = back.cells.find((c: any) => c.r === 0 && c.c === 0);
    expect(a.v).toBe("Cable");
    expect(back.styles[a.s]).toEqual({ bl: 1, bg: { rgb: "#ffe699" } });
    const b = back.cells.find((c: any) => c.r === 0 && c.c === 1);
    expect(b.p).toEqual({
      vendorEditable: true,
      required: true,
      defaultValue: 1,
      validation: { type: "number", max: 50 },
    });
    expect(back.cells.find((c: any) => c.r === 1 && c.c === 1)).toMatchObject({
      v: 25,
      f: "=B1*2",
    });
  });

  it("keeps ids stable when rows and columns are reordered, and records history only for real changes", async () => {
    const { sheetId } = await newSheet("Reorder");
    const [c1, c2] = [col({ header: "A" }), col({ header: "B" })];
    const [r1, r2] = [row(), row()];
    await ok(
      save(sheetId, {
        baseRevision: 0,
        columns: [c1, c2],
        rows: [r1, r2],
        cells: [
          { r: 0, c: 0, v: "x" },
          { r: 1, c: 1, v: "y" },
        ],
        styles: {},
        config,
      }),
    );
    // swap both axes; resend nothing for cells (they follow their ids)
    const res = await ok(
      save(sheetId, {
        baseRevision: 1,
        columns: [c2, c1],
        rows: [r2, r1],
        cells: [],
        styles: {},
        config,
      }),
    );
    expect(res.result.columns.inserted + res.result.rows.inserted).toBe(0);
    const back = await load(sheetId);
    expect(back.columns.map((c: any) => c.id)).toEqual([c2.id, c1.id]);
    expect(back.rows.map((r: any) => r.id)).toEqual([r2.id, r1.id]);
    // 'x' belonged to (r1, c1) which is now at row index 1, column index 1
    expect(back.cells.find((c: any) => c.v === "x")).toMatchObject({
      r: 1,
      c: 1,
    });
    expect(back.cells.find((c: any) => c.v === "y")).toMatchObject({
      r: 0,
      c: 0,
    });

    const before = await db
      .select()
      .from(s.cellChangeHistory)
      .where(eq(s.cellChangeHistory.sheetId, sheetId));
    // re-posting an unchanged cell must not bump versions or add history
    const same = await ok(
      save(sheetId, {
        baseRevision: 2,
        columns: [c2, c1],
        rows: [r2, r1],
        cells: [{ r: 1, c: 1, v: "x" }],
        styles: {},
        config,
      }),
    );
    expect(same.result.cells).toEqual({ written: 0, unchanged: 1 });
    const edit = await ok(
      save(sheetId, {
        baseRevision: 3,
        columns: [c2, c1],
        rows: [r2, r1],
        cells: [{ r: 1, c: 1, v: "x2" }],
        styles: {},
        config,
      }),
    );
    expect(edit.result.cells.written).toBe(1);
    const after = await db
      .select()
      .from(s.cellChangeHistory)
      .where(eq(s.cellChangeHistory.sheetId, sheetId));
    expect(after.length - before.length).toBe(1);
    const last = after.find((h) => h.newValue === "x2")!;
    expect(last).toMatchObject({
      oldValue: "x",
      scope: "MASTER",
      cellVersion: 2,
    });
  });

  it("archives (never deletes) rows and columns that are no longer posted", async () => {
    const { sheetId } = await newSheet("Archive");
    const [c1, c2] = [col(), col()];
    const [r1, r2] = [row(), row()];
    await ok(
      save(sheetId, {
        baseRevision: 0,
        columns: [c1, c2],
        rows: [r1, r2],
        cells: [{ r: 1, c: 1, v: "keep" }],
        styles: {},
        config,
      }),
    );
    const res = await ok(
      save(sheetId, {
        baseRevision: 1,
        columns: [c1],
        rows: [r1],
        cells: [],
        styles: {},
        config,
      }),
    );
    expect(res.result.columns.archived).toBe(1);
    expect(res.result.rows.archived).toBe(1);
    const back = await load(sheetId);
    expect(back.columns).toHaveLength(1);
    expect(back.cells).toHaveLength(0);
    const stored = await db
      .select()
      .from(s.masterRows)
      .where(eq(s.masterRows.id, r2.id));
    expect(stored[0]?.archivedAt).not.toBeNull();
    const cells = await db
      .select()
      .from(s.masterCells)
      .where(eq(s.masterCells.sheetId, sheetId));
    expect(cells).toHaveLength(1); // the data is still there
    // an archived id cannot be revived by posting it again
    const revive = await save(sheetId, {
      baseRevision: 2,
      columns: [c1],
      rows: [r1, r2],
      cells: [],
      styles: {},
      config,
    });
    expect(revive.status).toBe(409);
  });
});

describe("sheet document API: safety", () => {
  it("rejects a stale revision without writing anything", async () => {
    const { sheetId } = await newSheet("Concurrency");
    const c1 = col();
    const r1 = row();
    await ok(
      save(sheetId, {
        baseRevision: 0,
        columns: [c1],
        rows: [r1],
        cells: [{ r: 0, c: 0, v: "first" }],
        styles: {},
        config,
      }),
    );
    const stale = await save(sheetId, {
      baseRevision: 0,
      columns: [c1],
      rows: [r1],
      cells: [{ r: 0, c: 0, v: "lost update" }],
      styles: {},
      config,
    });
    expect(stale.status).toBe(409);
    expect(stale.body.error.details.currentRevision).toBe(1);
    expect((await load(sheetId)).cells[0].v).toBe("first");
  });

  it("rolls the whole save back when anything in it is invalid", async () => {
    const { sheetId } = await newSheet("Atomic");
    const c1 = col();
    const r1 = row();
    const bad = await save(sheetId, {
      baseRevision: 0,
      columns: [c1],
      rows: [r1],
      cells: [
        { r: 0, c: 0, v: "a" },
        { r: 5, c: 0, v: "b" },
      ],
      styles: {},
      config,
    });
    expect(bad.status).toBe(422);
    const back = await load(sheetId);
    expect(back.columns).toHaveLength(0);
    expect(back.revision).toBe(0);
  });

  it("rejects ids that belong to another worksheet and malformed documents", async () => {
    const a = await newSheet("Owner A");
    const b = await newSheet("Owner B");
    const c1 = col();
    const r1 = row();
    await ok(
      save(a.sheetId, {
        baseRevision: 0,
        columns: [c1],
        rows: [r1],
        cells: [],
        styles: {},
        config,
      }),
    );
    const steal = await save(b.sheetId, {
      baseRevision: 0,
      columns: [c1],
      rows: [row()],
      cells: [],
      styles: {},
      config,
    });
    expect(steal.status).toBe(422);
    const dup = await save(b.sheetId, {
      baseRevision: 0,
      columns: [c1, c1],
      rows: [],
      cells: [],
      styles: {},
      config,
    });
    expect(dup.status).toBe(422);
    const twice = await save(b.sheetId, {
      baseRevision: 0,
      columns: [col()],
      rows: [row()],
      cells: [
        { r: 0, c: 0, v: 1 },
        { r: 0, c: 0, v: 2 },
      ],
      styles: {},
      config,
    });
    expect(twice.status).toBe(422);
    const noStyle = await save(b.sheetId, {
      baseRevision: 0,
      columns: [col()],
      rows: [row()],
      cells: [{ r: 0, c: 0, v: 1, s: "missing" }],
      styles: {},
      config,
    });
    expect(noStyle.status).toBe(422);
    const badFormula = await save(b.sheetId, {
      baseRevision: 0,
      columns: [col()],
      rows: [row()],
      cells: [{ r: 0, c: 0, v: 1, f: "SUM(A1)" }],
      styles: {},
      config,
    });
    expect(badFormula.status).toBe(422);
    const badMerge = await save(b.sheetId, {
      baseRevision: 0,
      columns: [col()],
      rows: [row()],
      cells: [],
      styles: {},
      config: {
        merges: [{ r1: 0, r2: 3, c1: 0, c2: 0 }],
        freezeRows: 0,
        freezeColumns: 0,
      },
    });
    expect(badMerge.status).toBe(422);
    const unknownSetting = await save(b.sheetId, {
      baseRevision: 0,
      columns: [col()],
      rows: [row()],
      cells: [{ r: 0, c: 0, v: 1, p: { hack: true } }],
      styles: {},
      config,
    });
    expect(unknownSetting.status).toBe(422);
    const badRule = await save(b.sheetId, {
      baseRevision: 0,
      columns: [col({ validation: { type: "list", options: [] } })],
      rows: [],
      cells: [],
      styles: {},
      config,
    });
    expect(badRule.status).toBe(422);
  });

  it("writes an audit entry and keeps the workbook out of reach when archived", async () => {
    const { workbookId, sheetId } = await newSheet("Audited");
    await ok(
      save(sheetId, {
        baseRevision: 0,
        columns: [col()],
        rows: [row()],
        cells: [],
        styles: {},
        config,
      }),
    );
    const log = await db
      .select()
      .from(s.activityLogs)
      .where(eq(s.activityLogs.action, "master_sheet.saved"));
    expect(log.some((l) => l.entityId === sheetId)).toBe(true);
    await ok(
      admin(`/api/admin/master-workbooks/${workbookId}`, "PATCH", {
        archived: true,
      }),
    );
    const blocked = await save(sheetId, {
      baseRevision: 1,
      columns: [],
      rows: [],
      cells: [],
      styles: {},
      config,
    });
    expect(blocked.status).toBe(409);
  });
});

describe("sheet document API: large worksheets", () => {
  it("saves and reloads 60,000 cells (5,000 rows x 12 columns) within the request limits", async () => {
    const { sheetId } = await newSheet("Large");
    const cols = Array.from({ length: 12 }, (_, i) => col({ header: `C${i}` }));
    const rows = Array.from({ length: 5000 }, () => row());
    const cells = [] as unknown[];
    for (let r = 0; r < rows.length; r++)
      for (let c = 0; c < cols.length; c++)
        cells.push({ r, c, v: r % 3 === 0 ? `text ${r}-${c}` : r * c });
    const body = JSON.stringify({
      baseRevision: 0,
      columns: cols,
      rows,
      cells,
      styles: {},
      config,
    });
    expect(body.length).toBeLessThan(3_800_000);
    const started = Date.now();
    const res = await ok(save(sheetId, JSON.parse(body)));
    const saveMs = Date.now() - started;
    expect(res.result.cells.written).toBe(60_000);
    const t2 = Date.now();
    const back = await load(sheetId);
    const loadMs = Date.now() - t2;
    expect(back.cells).toHaveLength(60_000);
    expect(JSON.stringify(back).length).toBeLessThan(4_500_000); // stays under the platform response limit
    console.log(
      `large sheet: save ${saveMs} ms, load ${loadMs} ms, request ${(body.length / 1e6).toFixed(2)} MB`,
    );
    // a one-cell edit afterwards is cheap
    const t3 = Date.now();
    await ok(
      save(sheetId, {
        baseRevision: 1,
        columns: cols,
        rows,
        cells: [{ r: 10, c: 3, v: "edited" }],
        styles: {},
        config,
      }),
    );
    console.log(`one-cell autosave on the large sheet: ${Date.now() - t3} ms`);
  }, 180_000);
});
