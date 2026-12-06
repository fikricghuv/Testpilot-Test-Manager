import { PlansCyclesService } from "./plans-cycles.service";

const CYCLE_ID = "00000000-0000-4000-8000-000000000010";
const PROJECT_ID = "00000000-0000-4000-8000-000000000020";

function makeUuid(n: number): string {
  return `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
}

describe("PlansCyclesService scalability", () => {
  function createHarness() {
    const queries: Array<{ sql: string; params: unknown[] }> = [];
    const client = {
      query: jest.fn(async (sql: string, params: unknown[] = []) => {
        queries.push({ sql, params });
        if (sql.includes("INSERT INTO cycle_items")) {
          const ids = Array.isArray(params[1]) ? params[1] : [];
          return { rows: ids.map((id) => ({ id })) };
        }
        return { rows: [] };
      }),
    };
    const db = {
      query: jest.fn(async (sql: string, params: unknown[] = []) => {
        queries.push({ sql, params });
        if (sql.includes("SELECT c.project_id FROM cycles c")) {
          return { rows: [{ project_id: PROJECT_ID }] };
        }
        if (sql.includes("SELECT COUNT(*)::int AS total")) {
          return { rows: [{ total: 1200 }] };
        }
        if (sql.includes("INSERT INTO cycle_items")) {
          return { rows: [{ id: makeUuid(1) }, { id: makeUuid(2) }] };
        }
        return { rows: [{ id: "exec-1", status: "Untested", title: "Login" }] };
      }),
      transaction: jest.fn(async (fn: (c: typeof client) => Promise<unknown>) => fn(client)),
    };
    const legacy = {
      requireProjectAccess: jest.fn(async () => ({ id: PROJECT_ID })),
    };
    const svc = new PlansCyclesService(
      db as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      legacy as never
    );
    return { svc, db, client, queries };
  }

  it("paginates GET /api/cycles/:cycleId/executions when page/limit are provided", async () => {
    const { svc, queries } = createHarness();
    const res = await svc.executionsForUser(CYCLE_ID, "user-1", { page: "2", limit: "50", status: "Failed" });
    expect(res).toMatchObject({
      total: 1200,
      page: 2,
      limit: 50,
      totalPages: 24,
    });
    expect(Array.isArray((res as { list: unknown[] }).list)).toBe(true);
    const dataQuery = queries.find((q) => q.sql.includes("LIMIT $"));
    expect(dataQuery).toBeDefined();
    expect(dataQuery?.params.slice(-2)).toEqual([50, 50]);
  });

  it("returns flat array for executions() when no pagination params are passed", async () => {
    const { svc } = createHarness();
    const res = await svc.executions(CYCLE_ID);
    expect(Array.isArray(res)).toBe(true);
  });

  it("chunks large testcaseIds arrays into batches of 500 in addCycleTestCases", async () => {
    const { svc, client } = createHarness();
    const ids = Array.from({ length: 1200 }, (_, i) => makeUuid(i + 1));
    const res = await svc.addCycleTestCases(CYCLE_ID, "user-1", { testcaseIds: ids });
    expect(res).toEqual({ requested: 1200, added: 1200, skipped: 0 });
    expect(client.query).toHaveBeenCalledTimes(3);
    expect((client.query.mock.calls[0]?.[1]?.[1] as string[]).length).toBe(500);
    expect((client.query.mock.calls[1]?.[1]?.[1] as string[]).length).toBe(500);
    expect((client.query.mock.calls[2]?.[1]?.[1] as string[]).length).toBe(200);
  });

  it("supports server-side addAllMatching with filters without sending ID arrays", async () => {
    const { svc, queries } = createHarness();
    const res = await svc.addCycleTestCases(CYCLE_ID, "user-1", {
      addAllMatching: true,
      filters: { priority: "P0", search: "auth" },
    });
    expect(res).toEqual({ requested: 1200, added: 2, skipped: 1198 });
    const insert = queries.find((q) => q.sql.includes("INSERT INTO cycle_items"));
    expect(insert?.sql).toContain("t.priority = $");
    expect(insert?.sql).toContain("t.title ILIKE $");
  });

  it("uses keyset pagination without OFFSET or COUNT(*) when cursor is passed to executionsForUser", async () => {
    const { svc, db, queries } = createHarness();
    db.query.mockImplementation(async (sql: string, params: unknown[] = []) => {
      queries.push({ sql, params });
      if (sql.includes("SELECT c.project_id FROM cycles c")) {
        return { rows: [{ project_id: PROJECT_ID }] };
      }
      return {
        rows: [
          { id: "exec-1", cycle_item_id: makeUuid(1), _cursor_position: 1, _cursor_created_at: "2026-01-01T00:00:00.000Z", status: "Passed", title: "A" },
          { id: "exec-2", cycle_item_id: makeUuid(2), _cursor_position: 2, _cursor_created_at: "2026-01-01T00:01:00.000Z", status: "Failed", title: "B" },
          { id: "exec-3", cycle_item_id: makeUuid(3), _cursor_position: 3, _cursor_created_at: "2026-01-01T00:02:00.000Z", status: "Untested", title: "C" },
        ],
      };
    });
    const cursor = Buffer.from(JSON.stringify({ p: 0, c: "2025-12-31T00:00:00.000Z", id: makeUuid(0) }), "utf8").toString("base64url");
    const res = await svc.executionsForUser(CYCLE_ID, "user-1", { cursor, limit: "2" }) as {
      list: unknown[];
      hasMore: boolean;
      nextCursor: string | null;
      limit: number;
    };
    expect(res.list).toHaveLength(2);
    expect(res.limit).toBe(2);
    expect(res.hasMore).toBe(true);
    expect(typeof res.nextCursor).toBe("string");
    const dataQuery = queries.find((q) => q.sql.includes("FROM cycle_items ci"));
    expect(dataQuery?.sql).toContain("(ci.position, ci.created_at, ci.id) >");
    expect(dataQuery?.sql).not.toContain("OFFSET");
    expect(queries.some((q) => q.sql.includes("COUNT(*)::int AS total"))).toBe(false);
  });
});
