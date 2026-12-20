import { afterEach, describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Hono } from "hono";
import { SHARED_TABLE_RECORD_LIMIT, serializeTableDocument } from "@edgeever/shared";
import { AppError } from "./app-error.ts";
import { apiError } from "./http-errors.ts";
import { createMemoRecord } from "./memo-service.ts";
import { createSelfHostedStorageAdapter } from "./self-hosted-storage-adapter.ts";
import { registerSharedTableRoutes } from "./shared-table-routes.ts";
import { SharedTableMigration } from "./table-storage-migration.ts";

const WORKSPACE_ID = "ws_default";
const ownerAuth = {
  kind: "user",
  actorType: "user",
  actorId: "usr_owner",
  username: "admin",
  displayName: "Admin",
  scopes: [],
  workspaceId: WORKSPACE_ID,
  role: "owner",
};

const openDb = () => {
  const sqlite = new Database(":memory:");
  const migrationsDir = join(import.meta.dir, "..", "..", "..", "migrations");
  for (const file of readdirSync(migrationsDir).filter((f) => f.endsWith(".sql")).sort()) {
    sqlite.exec(readFileSync(join(migrationsDir, file), "utf8"));
  }
  const nb = sqlite.query("SELECT id FROM notebooks WHERE workspace_id = ? LIMIT 1").get(WORKSPACE_ID);
  return { sqlite, notebookId: nb.id, storage: createSelfHostedStorageAdapter(sqlite) };
};

const cleanup = [];
afterEach(() => {
  while (cleanup.length) cleanup.pop()?.close();
});

describe("shared_table_records viewport offset/limit query API", () => {
  test("supports random-access viewport slices (offset + limit), sorted paging, and 100k shared-table limit", async () => {
    expect(SHARED_TABLE_RECORD_LIMIT).toBe(100_000);
    const { sqlite, notebookId, storage } = openDb();
    cleanup.push(sqlite);

    const doc = {
      schemaVersion: 3,
      fields: [
        { id: "f_title", name: "Title", type: "text" },
        { id: "f_num", name: "Num", type: "number" },
        { id: "f_tags", name: "Tags", type: "multi_select", options: ["A", "B"] },
        { id: "f_calc", name: "Double", type: "formula", formula: { expression: "{Num} * 2" } },
      ],
      views: [{ id: "default", name: "", match: "all", filters: [], sorts: [] }],
      records: Array.from({ length: 160 }, (_, idx) => ({
        id: `rec_${String(idx).padStart(4, "0")}`,
        cells: {
          f_title: `Row ${idx}`,
          f_num: idx,
          f_tags: idx % 2 === 0 ? ["A"] : ["B"],
          f_calc: null,
        },
      })),
    };

    const created = await createMemoRecord(
      storage.db,
      WORKSPACE_ID,
      {
        notebookId,
        title: "Large Shared Table",
        contentMarkdown: serializeTableDocument(doc),
      },
      { actorType: "user", actorId: ownerAuth.actorId },
      "owner",
    );
    const memoId = created.id ?? created.memo?.id;

    const migration = new SharedTableMigration(storage.db);
    await migration.start();
    for (let step = 0; step < 20; step += 1) {
      const progress = await migration.advance({ readRows: 5000, writeRows: 5000, extraBytes: 10_000_000 });
      if (progress.phase === "ready" || progress.phase === "active") break;
    }
    if ((await migration.status()).phase !== "active") {
      await migration.activate();
    }

    const app = new Hono();
    app.onError((err, c) => (err instanceof AppError ? apiError(c, err.code, err.message, err.status) : apiError(c, "internal", String(err), 500)));
    app.use("*", async (c, next) => {
      c.set("auth", ownerAuth);
      await next();
    });
    registerSharedTableRoutes(app);

    // Jump straight to offset=120, limit=25 (random viewport jump!)
    const pageResp = await app.request(`/api/v1/memos/${memoId}/table/query`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        view: { match: "all", filters: [], sorts: [{ fieldId: "f_num", direction: "desc" }] },
        offset: 120,
        limit: 25,
        includeTotal: true,
      }),
    }, { storage });
    expect(pageResp.status).toBe(200);
    const pageBody = await pageResp.json();
    expect(pageBody.sourceRowCount).toBe(160);
    expect(pageBody.matchedRowCount).toBe(160);
    expect(pageBody.records).toHaveLength(25);
    expect(pageBody.records[0].cells.f_num).toBe(39);
    expect(pageBody.records[24].cells.f_num).toBe(15);
    expect(pageBody.next).not.toBeNull();

    // Final partial slice: offset=150, limit=25 returns 10 rows and next=null
    const tailResp = await app.request(`/api/v1/memos/${memoId}/table/query`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        view: { match: "all", filters: [], sorts: [{ fieldId: "f_num", direction: "desc" }] },
        offset: 150,
        limit: 25,
      }),
    }, { storage });
    expect(tailResp.status).toBe(200);
    const tailBody = await tailResp.json();
    expect(tailBody.records).toHaveLength(10);
    expect(tailBody.records[0].cells.f_num).toBe(9);
    expect(tailBody.next).toBeNull();
  });
});
