import { BadRequestException, ForbiddenException, forwardRef, Inject, Injectable } from "@nestjs/common";
import { AppConfigService } from "../config/app-config.service";
import { DatabaseService } from "../database/database.service";
import { isUuid, pageNumber, toCamel, type Body } from "./legacy.helpers";
import { LegacyService } from "./legacy.service";

@Injectable()
export class ReportsService {
  constructor(
    private readonly db: DatabaseService,
    private readonly config: AppConfigService,
    @Inject(forwardRef(() => LegacyService)) private readonly legacy: LegacyService
  ) {}

  private requireUser(userId?: string | null): string {
    if (!userId) throw new BadRequestException({ error: "Authentication required" });
    return userId;
  }

  async projectAnalyticsForUser(userId: string | null | undefined, projectId: string) {
    await this.legacy.requireProjectAccess(userId, projectId);
    return this.analytics(projectId);
  }

  async executionReportForUser(userId: string | null | undefined, projectId: string, query: Body) {
    await this.legacy.requireProjectAccess(userId, projectId);
    return this.executionReport(projectId, query);
  }

  async requirementMatrixForUser(
    userId: string | null | undefined,
    projectId: string,
    opts: { limit?: number; offset?: number; search?: string } = {}
  ) {
    await this.legacy.requireProjectAccess(userId, projectId);
    return this.requirementMatrix(projectId, opts);
  }

  async repositorySummaryForUser(userId: string | null | undefined, projectId: string) {
    await this.legacy.requireProjectAccess(userId, projectId);
    return this.repositorySummary(projectId);
  }

  async reportsOverviewForUser(userId: string | null | undefined, projectId: string) {
    await this.legacy.requireProjectAccess(userId, projectId);
    return this.reportsOverview(projectId);
  }

  async reportsInsightsForUser(userId: string | null | undefined, projectId: string) {
    await this.legacy.requireProjectAccess(userId, projectId);
    return this.reportsInsights(projectId);
  }

  async reportsTrendsForUser(userId: string | null | undefined, projectId: string) {
    await this.legacy.requireProjectAccess(userId, projectId);
    return this.reportsTrends(projectId);
  }

  async executionReport(projectId: string, query: Body) {
    const filterBy = String(query.filterBy || "overall");
    const filterValue = query.filterValue ? String(query.filterValue) : null;

    /*
     * Grouped and filtered in SQL. This used to SELECT one fat row per execution in the project (six
     * joins plus a per-row tag subquery, ~700k rows on a large tenant), ship them all to Node and count
     * them in JS — which is what blew the statement timeout. Now Postgres returns one row per group.
     * Names are looked up AFTER the GROUP BY, on the few group ids, not joined onto every execution.
     *
     * key/ref: the group id (text) and the uuid its name is looked up by. baseJoin: extra joins the key
     * or filter needs. filter: row filter for `filterValue` ($2); a typed one (`::uuid`) needs a
     * uuid-shaped value, otherwise nothing can match.
     */
    const suiteId = "COALESCE(ci.snapshot_suite_id, t.suite_id)";
    const priority = "COALESCE(NULLIF(COALESCE(ci.snapshot_priority, t.priority), ''), 'Unspecified')";
    const joinTestcase = "LEFT JOIN testcases t ON t.id = ci.testcase_id";
    type GroupMode = { key: string; ref: string; baseJoin: string; nameJoin: string; name: string; filter: string; typedFilter?: boolean };
    const modes: Record<string, GroupMode> = {
      run: {
        key: "c.id::text",
        ref: "c.id",
        baseJoin: "",
        nameJoin: "LEFT JOIN cycles x ON x.id = a.ref",
        name: "COALESCE(x.name, 'Untitled test run')",
        filter: "c.id = $2::uuid",
        typedFilter: true
      },
      person: {
        key: "COALESCE(e.assignee_id::text, 'unassigned')",
        ref: "e.assignee_id",
        baseJoin: "",
        nameJoin: "LEFT JOIN users x ON x.id = a.ref",
        name: "COALESCE(x.name, x.email, 'Unassigned')",
        filter: "COALESCE(e.assignee_id::text, 'unassigned') = $2"
      },
      plan: {
        key: "COALESCE(c.plan_id::text, 'none')",
        ref: "c.plan_id",
        baseJoin: "",
        nameJoin: "LEFT JOIN plans x ON x.id = a.ref",
        name: "COALESCE(CASE WHEN x.deleted_at IS NOT NULL THEN x.name || ' (deleted)' ELSE x.name END, 'No Plan')",
        filter: "COALESCE(c.plan_id::text, 'none') = $2"
      },
      suite: {
        key: `COALESCE(${suiteId}::text, 'none')`,
        ref: suiteId,
        baseJoin: joinTestcase,
        nameJoin: "LEFT JOIN suites x ON x.id = a.ref AND x.deleted_at IS NULL",
        name: "COALESCE(x.name, 'No Suite')",
        filter: `COALESCE(${suiteId}::text, 'none') = $2`
      },
      priority: {
        key: priority,
        ref: "NULL::uuid",
        baseJoin: joinTestcase,
        nameJoin: "",
        name: "a.gkey",
        filter: `${priority} = $2`
      },
      // A multi-tagged case lands in one group per tag; an untagged one in "untagged". A tag filter keeps
      // the matching cases whole, so their other tags still get groups (pinned by RPT-A-13).
      tags: {
        key: "COALESCE(ct.id::text, 'untagged')",
        ref: "ct.id",
        baseJoin:
          "LEFT JOIN testcase_custom_tags tct ON tct.testcase_id = ci.testcase_id LEFT JOIN custom_tags ct ON ct.id = tct.tag_id",
        nameJoin: "LEFT JOIN custom_tags x ON x.id = a.ref",
        name: "COALESCE(x.name, 'Untagged')",
        filter:
          "EXISTS (SELECT 1 FROM testcase_custom_tags f WHERE f.testcase_id = ci.testcase_id AND f.tag_id = $2::uuid)",
        typedFilter: true
      }
    };
    // "overall" and any unknown grouping fall back to per-run rows; "overall" ignores filterValue.
    const mode = modes[filterBy] ?? modes.run;
    const filtered = !!filterValue && filterBy !== "overall";
    if (filtered && mode.typedFilter && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(filterValue!)) {
      return { filterBy, filterValue, rows: [] };
    }
    // Per-group status counters; anything outside the six reported statuses counts as Untested.
    const statusKeys = ["Passed", "Failed", "Blocked", "Skipped", "Untested", "Retest"] as const;
    const counters = statusKeys
      .map((s) =>
        s === "Untested"
          ? `COUNT(*) FILTER (WHERE e.status IS NULL OR e.status NOT IN ('Passed','Failed','Blocked','Skipped','Retest'))::int AS "Untested"`
          : `COUNT(*) FILTER (WHERE e.status = '${s}')::int AS "${s}"`
      )
      .join(", ");
    const res = await this.db.query(
      `SELECT a.gkey AS "groupId", ${mode.name} AS "groupName",
              a."Passed", a."Failed", a."Blocked", a."Skipped", a."Untested", a."Retest", a.total
         FROM (
           SELECT ${mode.key} AS gkey, ${mode.ref} AS ref, ${counters}, COUNT(*)::int AS total
             FROM cycles c
             JOIN cycle_items ci ON ci.cycle_id = c.id AND ci.deleted_at IS NULL
             LEFT JOIN executions e ON e.cycle_item_id = ci.id AND e.deleted_at IS NULL
             ${mode.baseJoin}
            WHERE c.project_id = $1 AND c.deleted_at IS NULL${filtered ? ` AND ${mode.filter}` : ""}
            GROUP BY 1, 2
         ) a
         ${mode.nameJoin}
        ORDER BY a.total DESC, 2, a.gkey`,
      filtered ? [projectId, filterValue] : [projectId]
    );
    return { filterBy, filterValue, rows: res.rows };
  }

  /**
   * `limit` pages by TEST CASE (a case's runs are never split across pages) and adds `total` — the
   * number of matching cases — to the result; `search` keeps only rows matching id/title/run/bug, as
   * the tab's old client-side filter did. Without `limit` every row comes back, which the export and MCP
   * callers rely on. The screen pages because one row per case-per-run is ~700k rows on a large tenant.
   */
  async requirementMatrix(projectId: string, opts: { limit?: number; offset?: number; search?: string } = {}) {
    const cols = `t.id AS testcase_id,
         COALESCE(t.external_id, '') AS external_id,
         COALESCE(t.title, ci.snapshot_title, 'Untitled test case') AS testcase_title,
         COALESCE(t.priority, '') AS priority,
         COALESCE(t.status, '') AS testcase_status,
         s.name AS suite_name,
         c.id AS run_id,
         c.name AS run_name,
         c.status AS run_status,
         e.id AS execution_id,
         e.status AS execution_status,
         e.executed_at,
         b.id AS bug_id,
         b.title AS bug_title,
         b.status AS bug_status,
         b.external_url AS bug_url`;
    const joins = `LEFT JOIN suites s ON s.id = t.suite_id AND s.deleted_at IS NULL
       LEFT JOIN cycle_items ci ON ci.testcase_id = t.id AND ci.deleted_at IS NULL
       LEFT JOIN cycles c ON c.id = ci.cycle_id AND c.deleted_at IS NULL
       LEFT JOIN executions e ON e.cycle_item_id = ci.id AND e.deleted_at IS NULL
       LEFT JOIN bugs b ON b.execution_id = e.id AND b.deleted_at IS NULL`;
    const base = "t.project_id = $1 AND t.deleted_at IS NULL";
    const order = "ORDER BY t.external_id, t.id, c.created_at DESC NULLS LAST";
    const params: unknown[] = [projectId];
    let match = "";
    const term = opts.search?.trim();
    if (term) {
      params.push(`%${term.replace(/[\\%_]/g, "\\$&")}%`);
      match = ` AND (COALESCE(t.external_id, '') ILIKE $2 OR COALESCE(t.title, ci.snapshot_title, '') ILIKE $2
                     OR COALESCE(c.name, '') ILIKE $2 OR COALESCE(b.title, '') ILIKE $2)`;
    }

    if (opts.limit === undefined) {
      const res = await this.db.query(`SELECT ${cols} FROM testcases t ${joins} WHERE ${base}${match} ${order}`, params);
      return { rows: res.rows.map(toCamel) };
    }

    // No upper bound: a caller that asks for more cases per page gets them.
    const limit = Math.max(Math.trunc(opts.limit) || 50, 1);
    const offset = Math.max(Math.trunc(opts.offset ?? 0) || 0, 0);
    // The cases on the page / in the result. Without a search no cycle joins are needed to pick them.
    const matched = term
      ? `SELECT DISTINCT t.id, t.external_id FROM testcases t ${joins} WHERE ${base}${match}`
      : `SELECT t.id, t.external_id FROM testcases t WHERE ${base}`;
    const [total, res] = await Promise.all([
      this.db.query<{ count: number }>(`SELECT COUNT(*)::int AS count FROM (${matched}) m`, params),
      this.db.query(
        `WITH page AS (
           SELECT id FROM (${matched}) m ORDER BY external_id, id LIMIT $${params.length + 1} OFFSET $${params.length + 2}
         )
         SELECT ${cols} FROM testcases t JOIN page p ON p.id = t.id ${joins} WHERE ${base}${match} ${order}`,
        [...params, limit, offset]
      )
    ]);
    return { rows: res.rows.map(toCamel), total: total.rows[0]?.count ?? 0, limit, offset };
  }

  /*
   * `userId` narrows the workspace-wide scope to the projects that caller is a member of.
   *
   * Basecamp 10199551447 — "[Dashboard / Project Access] QA Engineer can view project details of all
   * owner projects". /api/workspace/analytics scoped by organization_id alone, with no membership
   * filter, so a QA Engineer belonging to ONE project still saw counts and an execution-status
   * breakdown aggregated across every project in the workspace — including the owner's, which they
   * cannot open. listProjects and requireProjectAccess both scope by project_members; this endpoint
   * was the one that did not, and the dashboard is the first screen a member lands on.
   *
   * Applied to every role, privileged ones included, which is the point of Basecamp 10199487634 /
   * 10194293482 ("[Dashboard] Project count displayed incorrectly"): the tile and the Projects page
   * must count the same population, and the page is membership-scoped for everyone. An owner who is
   * not a project_member of some project in their own workspace — the normal state once a manager
   * creates one — otherwise reads a tile the Projects page cannot reproduce. WSA-A-01/WSA-A-02 pin
   * that; RBAC-A-31 pins the QA half.
   */
  async analytics(projectId?: string, organizationId?: string, userId?: string | null) {
    const orgProjectsSubquery =
      "SELECT id FROM projects WHERE organization_id = $1 AND archived_at IS NULL AND id IN (SELECT project_id FROM project_members WHERE user_id = $2)";
    const projectsWhere = projectId
      ? " WHERE id = $1 AND archived_at IS NULL"
      : organizationId
        ? ` WHERE organization_id = $1 AND archived_at IS NULL AND id IN (SELECT project_id FROM project_members WHERE user_id = $2)`
        : " WHERE archived_at IS NULL";
    const childWhere = projectId
      ? " WHERE project_id = $1"
      : organizationId
        ? ` WHERE project_id IN (${orgProjectsSubquery})`
        : "";
    // cycles and plans have no "_active" view the way testcases/suites/executions do, so both
    // counts need their own deleted_at filter bolted onto childWhere rather than getting one for
    // free (hard-delete remediation Phases 2 and 4).
    const cyclesWhere = childWhere ? `${childWhere} AND deleted_at IS NULL` : " WHERE deleted_at IS NULL";
    const plansWhere = cyclesWhere;
    const values = projectId ? [projectId] : organizationId ? [organizationId, userId] : [];
    const [projects, testcases, suites, plans, cycles, statuses] = await Promise.all([
      this.db.query<{ count: string }>(`SELECT COUNT(*) AS count FROM projects${projectsWhere}`, values),
      this.db.query<{ count: string }>(
        `SELECT COUNT(*) AS count FROM testcases${childWhere ? `${childWhere} AND` : " WHERE"} ${LegacyService.countedTestcase()}`,
        values
      ),
      this.db.query<{ count: string }>(`SELECT COUNT(*) AS count FROM suites_active${childWhere}`, values),
      this.db.query<{ count: string }>(`SELECT COUNT(*) AS count FROM plans${plansWhere}`, values),
      this.db.query<{ count: string }>(`SELECT COUNT(*) AS count FROM cycles${cyclesWhere}`, values),
      this.db.heavyQuery<{ status: string; count: string }>(
        // ci/c both gain deleted_at IS NULL: executions_active already excludes soft-deleted
        // executions, but a run or a removed cycle_item surviving underneath it (hard-delete
        // remediation Phase 1/2) must not keep inflating this breakdown just because its execution
        // row itself is still live.
        `SELECT e.status, COUNT(*) AS count FROM executions_active e
           JOIN cycle_items ci ON ci.id = e.cycle_item_id AND ci.deleted_at IS NULL
           JOIN cycles c ON c.id = ci.cycle_id AND c.deleted_at IS NULL${projectId
          ? " WHERE c.project_id = $1"
          : organizationId
            ? ` WHERE c.project_id IN (${orgProjectsSubquery})`
            : ""
        } GROUP BY e.status`,
        values
      )
    ]);
    // Seeded from EXECUTION_STATUSES so every status is reported, in that order, even at 0 — built from
    // the GROUP BY rows alone, a status nobody had used yet (e.g. Blocked) vanished from the dashboard
    // instead of reading "0 of N". A stored value outside the list is still appended, not dropped, so
    // the buckets keep summing to executionTotal.
    const executionStatus: Record<string, number> = Object.fromEntries(LegacyService.EXECUTION_STATUSES.map((s) => [s, 0]));
    for (const r of statuses.rows) executionStatus[r.status] = (executionStatus[r.status] ?? 0) + Number(r.count);
    const executionTotal = Object.values(executionStatus).reduce((a, b) => a + b, 0);
    return {
      projectCount: Number(projects.rows[0]?.count || 0),
      testCaseCount: Number(testcases.rows[0]?.count || 0),
      suiteCount: Number(suites.rows[0]?.count || 0),
      planCount: Number(plans.rows[0]?.count || 0),
      cycleCount: Number(cycles.rows[0]?.count || 0),
      executionStatus,
      executionStatusPercent: ReportsService.wholePercentages(executionStatus, executionTotal),
      executionTotal
    };
  }

  /**
   * Whole-number shares of `total` that always sum to exactly 100 (or are all 0 when total is 0).
   *
   * Rounding each share on its own does not: 65/35/2/1/1 of 104 rounds to 63+34+2+1+1 = 101%.
   * Largest remainder instead floors every share, then hands the points still missing to the shares
   * that lost the most to the floor (ties go to the larger count, then to key order).
   */
  private static wholePercentages(counts: Record<string, number>, total: number): Record<string, number> {
    const keys = Object.keys(counts);
    if (total <= 0) return Object.fromEntries(keys.map((k) => [k, 0]));
    // Integer floor/remainder rather than float fractions: 1/6 and 4/6 lose the same 2/3 to the floor,
    // and only integer math sees that tie as a tie instead of ordering it by rounding noise.
    const shares = keys.map((k, index) => ({ k, index, count: counts[k], floor: Math.floor((counts[k] * 100) / total), rem: (counts[k] * 100) % total }));
    const result: Record<string, number> = Object.fromEntries(shares.map((s) => [s.k, s.floor]));
    let missing = 100 - shares.reduce((sum, s) => sum + s.floor, 0);
    const byRemainder = [...shares].sort((a, b) => b.rem - a.rem || b.count - a.count || a.index - b.index);
    for (const e of byRemainder) {
      if (missing <= 0) break;
      result[e.k] += 1;
      missing -= 1;
    }
    return result;
  }

  async repositorySummary(projectId: string) {
    // Six independent reads — none depends on another's result — so they're safe to run
    // concurrently. Built as thunks rather than started immediately so the kill switch can still
    // genuinely run them one at a time (each query only starts once its thunk is invoked), not just
    // await already-started promises in sequence.
    // Every count here follows countedTestcase() (live, not Archived), so totalTestCases, byStatus,
    // byPriority and bySuite all sum to the same number the repository list shows. The Archived
    // cases are counted on their own, for the "N archived" chip, rather than folded into the total.
    const counted = LegacyService.countedTestcase();
    const totalQuery = () =>
      this.db.query<{ count: string; archived: string }>(
        `SELECT COUNT(*) FILTER (WHERE ${counted}) AS count,
                COUNT(*) FILTER (WHERE deleted_at IS NULL AND status = 'Archived') AS archived
           FROM testcases WHERE project_id = $1`,
        [projectId]
      );
    const byStatusQuery = () => this.legacy.groupTestcases(projectId, "status");
    const byPriorityQuery = () => this.legacy.groupTestcases(projectId, "priority");
    const bySuiteQuery = () =>
      this.db.query<{ name: string; count: string }>(
        `SELECT COALESCE(s.name, 'Unassigned') AS name, COUNT(t.id) AS count
       FROM testcases t LEFT JOIN suites s ON s.id = t.suite_id AND s.deleted_at IS NULL
       WHERE t.project_id = $1 AND ${LegacyService.countedTestcase("t")} GROUP BY s.name ORDER BY s.name`,
        [projectId]
      );
    const updatedCountsQuery = () =>
      this.db.query<{ today: string; this_week: string; this_month: string }>(
        `SELECT
         COUNT(*) FILTER (WHERE updated_at >= now() - interval '1 day')::int AS today,
         COUNT(*) FILTER (WHERE updated_at >= date_trunc('week', now()))::int AS this_week,
         COUNT(*) FILTER (WHERE updated_at >= date_trunc('month', now()))::int AS this_month
       FROM testcases WHERE project_id = $1 AND ${counted}`,
        [projectId]
      );
    const addedByDateQuery = () =>
      this.db.query<{ date: string; count: string }>(
        `SELECT to_char(d::date, 'YYYY-MM-DD') AS date, COALESCE(t.cnt, 0)::int AS count
       FROM generate_series((now()::date - interval '29 days'), now()::date, interval '1 day') AS d
       LEFT JOIN (
         SELECT date_trunc('day', created_at) AS day, COUNT(*) AS cnt
         FROM testcases WHERE project_id = $1 AND ${counted} AND created_at >= now() - interval '30 days'
         GROUP BY 1
       ) t ON t.day = d
       ORDER BY d`,
        [projectId]
      );

    let total: Awaited<ReturnType<typeof totalQuery>>;
    let byStatus: Awaited<ReturnType<typeof byStatusQuery>>;
    let byPriority: Awaited<ReturnType<typeof byPriorityQuery>>;
    let bySuite: Awaited<ReturnType<typeof bySuiteQuery>>;
    let updatedCounts: Awaited<ReturnType<typeof updatedCountsQuery>>;
    let addedByDate: Awaited<ReturnType<typeof addedByDateQuery>>;
    if (this.config.enableQueryParallelization) {
      [total, byStatus, byPriority, bySuite, updatedCounts, addedByDate] = await Promise.all([
        totalQuery(),
        byStatusQuery(),
        byPriorityQuery(),
        bySuiteQuery(),
        updatedCountsQuery(),
        addedByDateQuery()
      ]);
    } else {
      total = await totalQuery();
      byStatus = await byStatusQuery();
      byPriority = await byPriorityQuery();
      bySuite = await bySuiteQuery();
      updatedCounts = await updatedCountsQuery();
      addedByDate = await addedByDateQuery();
    }
    return {
      totalTestCases: Number(total.rows[0]?.count || 0),
      archivedTestCases: Number(total.rows[0]?.archived || 0),
      bySuite: bySuite.rows.map((r) => ({ name: r.name, count: Number(r.count) })),
      byStatus,
      byPriority,
      addedByDate: addedByDate.rows.map((r) => ({ date: r.date, count: Number(r.count) })),
      updatedToday: Number(updatedCounts.rows[0]?.today || 0),
      updatedThisWeek: Number(updatedCounts.rows[0]?.this_week || 0),
      updatedThisMonth: Number(updatedCounts.rows[0]?.this_month || 0)
    };
  }

  private async cyclePassRateSeries(projectId: string, limit: number) {
    const res = await this.db.query<{
      id: string;
      name: string;
      created_at: string;
      total_cases: number;
      passed: number;
      failed: number;
      blocked: number;
      skipped: number;
    }>(
      `SELECT c.id, c.name, c.created_at,
              ${LegacyService.EXECUTION_BUCKET_COUNTS}
       FROM (
         -- Only the newest N runs are ever reported, so pick them first. Aggregating every run
         -- in the project and slicing in JS meant counting all ~700k executions for ten rows of output.
         SELECT id, name, created_at FROM cycles
          WHERE project_id = $1 AND deleted_at IS NULL
          ORDER BY created_at DESC, id DESC
          LIMIT $2
       ) c
       LEFT JOIN cycle_items ci ON ci.cycle_id = c.id AND ci.deleted_at IS NULL
       LEFT JOIN executions e ON e.cycle_item_id = ci.id AND e.deleted_at IS NULL
       GROUP BY c.id, c.name, c.created_at
       ORDER BY c.created_at ASC, c.id ASC`,
      [projectId, limit]
    );
    return res.rows.map((r) => {
      const passed = Number(r.passed) || 0;
      const failed = Number(r.failed) || 0;
      const blocked = Number(r.blocked) || 0;
      const skipped = Number(r.skipped) || 0;
      const totalCases = Number(r.total_cases) || 0;
      const metrics = LegacyService.computeExecutionMetrics({ passed, failed, blocked, skipped, totalCases });
      return {
        id: r.id,
        name: r.name,
        createdAt: r.created_at,
        total: totalCases,
        passed,
        failed,
        blocked,
        skipped,
        executed: metrics.executed,
        executionProgress: metrics.executionProgress,
        passRate: metrics.passRate
      };
    });
  }

  private async suiteHealth(projectId: string, latestOnly = false) {
    const joinClause = latestOnly
      ? `LEFT JOIN LATERAL (
           SELECT e.id, e.status
           FROM cycle_items ci
           JOIN cycles c ON c.id = ci.cycle_id AND c.project_id = t.project_id AND c.deleted_at IS NULL
           JOIN executions e ON e.cycle_item_id = ci.id AND e.deleted_at IS NULL
           WHERE ci.testcase_id = t.id AND ci.deleted_at IS NULL
             AND e.status IS NOT NULL AND e.status <> 'Untested'
           ORDER BY COALESCE(e.executed_at, c.created_at) DESC, c.created_at DESC, e.id DESC
           LIMIT 1
         ) e ON true`
      : `LEFT JOIN cycle_items ci ON ci.testcase_id = t.id AND ci.deleted_at IS NULL
           AND EXISTS (SELECT 1 FROM cycles c WHERE c.id = ci.cycle_id AND c.project_id = t.project_id AND c.deleted_at IS NULL)
         LEFT JOIN executions e ON e.cycle_item_id = ci.id AND e.deleted_at IS NULL`;

    const res = await this.db.heavyQuery<{
      suite_name: string;
      total_cases: string;
      passed: string;
      failed: string;
      blocked: string;
      skipped: string;
    }>(
      `SELECT COALESCE(s.name, 'Unassigned') AS suite_name,
              ${LegacyService.EXECUTION_BUCKET_COUNTS}
       FROM testcases t
       LEFT JOIN suites s ON s.id = t.suite_id AND s.deleted_at IS NULL
       -- Only items still in a live run of this project. The cycles join used to be a LEFT JOIN
       -- that filtered nothing, so results from deleted runs and removed items kept counting here.
       ${joinClause}
       WHERE t.project_id = $1 AND ${LegacyService.countedTestcase("t")}
       GROUP BY s.name
       ORDER BY s.name`,
      [projectId]
    );
    return res.rows.map((r) => {
      const passed = Number(r.passed) || 0;
      const failed = Number(r.failed) || 0;
      const blocked = Number(r.blocked) || 0;
      const skipped = Number(r.skipped) || 0;
      const totalCases = Number(r.total_cases) || 0;
      const metrics = LegacyService.computeExecutionMetrics({ passed, failed, blocked, skipped, totalCases });
      // Percentages of settled cases (Passed+Failed+Blocked), matching Pass Rate everywhere else —
      // Skipped is neither a pass nor a fail, so it does not dilute these three.
      const settled = passed + failed + blocked;
      const pct = (n: number) => (settled > 0 ? Math.round((n / settled) * 100) : 0);
      return {
        suiteName: r.suite_name,
        executed: metrics.executed,
        passed,
        failed,
        blocked,
        skipped,
        executionProgress: metrics.executionProgress,
        passedPct: pct(passed),
        failedPct: pct(failed),
        blockedPct: pct(blocked)
      };
    });
  }

  private async coverageBySuite(projectId: string) {
    const res = await this.db.heavyQuery<{ suite_name: string; total_cases: string; covered_cases: string }>(
      `SELECT COALESCE(s.name, 'Unassigned') AS suite_name,
              COUNT(DISTINCT t.id)::int AS total_cases,
              COUNT(DISTINCT covered.testcase_id)::int AS covered_cases
       FROM testcases t
       LEFT JOIN suites s ON s.id = t.suite_id AND s.deleted_at IS NULL
       LEFT JOIN LATERAL (
         SELECT ci.testcase_id
         FROM cycle_items ci
         JOIN executions e ON e.cycle_item_id = ci.id AND e.deleted_at IS NULL
         JOIN cycles c ON c.id = ci.cycle_id AND c.deleted_at IS NULL
         WHERE ci.testcase_id = t.id AND ci.deleted_at IS NULL AND e.status IS NOT NULL AND e.status <> 'Untested'
         LIMIT 1
       ) covered ON true
       WHERE t.project_id = $1 AND ${LegacyService.countedTestcase("t")}
       GROUP BY s.name
       ORDER BY s.name`,
      [projectId]
    );
    return res.rows.map((r) => {
      const total = Number(r.total_cases) || 0;
      const covered = Number(r.covered_cases) || 0;
      const pct = total > 0 ? Math.round((covered / total) * 100) : 0;
      return { suiteName: r.suite_name, total, covered, pct };
    });
  }

  private async untestedP1Count(projectId: string) {
    const res = await this.db.heavyQuery<{ count: string }>(
      // NOT EXISTS stops at the first settled execution per P1 case instead of joining and grouping
      // every execution the case ever had.
      `SELECT COUNT(*)::int AS count
         FROM testcases t
        WHERE t.project_id = $1 AND ${LegacyService.countedTestcase("t")} AND t.priority = 'P1'
          AND NOT EXISTS (
            SELECT 1 FROM cycle_items ci
              -- A soft-deleted result is not a result; it used to make an untested P1 read as tested.
              JOIN executions e ON e.cycle_item_id = ci.id AND e.deleted_at IS NULL
             WHERE ci.testcase_id = t.id AND ci.deleted_at IS NULL
               -- Only items still in a live run: a deleted run's results don't make a case tested.
               AND EXISTS (SELECT 1 FROM cycles c WHERE c.id = ci.cycle_id AND c.deleted_at IS NULL)
               AND e.status IS NOT NULL AND e.status <> 'Untested'
          )`,
      [projectId]
    );
    return Number(res.rows[0]?.count || 0);
  }

  /** Runs `run` once for concurrent callers with the same key; the entry is dropped when it settles, so nothing is ever served stale. */
  private readonly inflightReads = new Map<string, Promise<any>>();
  private dedupe<T>(key: string, run: () => Promise<T>): Promise<T> {
    let pending = this.inflightReads.get(key);
    if (!pending) {
      pending = run().finally(() => this.inflightReads.delete(key));
      this.inflightReads.set(key, pending);
    }
    return pending;
  }

  private async detectFlakyTests(projectId: string) {
    // Only the 20 flakiest cases are ever reported, so rank them in SQL (a case is flaky when it has 2+
    // settled results and more than one distinct status; flips = status changes between consecutive
    // runs, oldest first) and fetch run-by-run detail for those 20 alone. This used to ship every
    // settled execution in the project to Node and walk them there.
    const ranked = await this.db.heavyQuery<{ testcase_id: string; flips: number; results: number }>(
      `SELECT testcase_id, COUNT(*) FILTER (WHERE prev IS NOT NULL AND prev <> status)::int AS flips, COUNT(*)::int AS results
         FROM (
           SELECT ci.testcase_id, e.status,
                  LAG(e.status) OVER (PARTITION BY ci.testcase_id ORDER BY c.created_at, c.id, ci.created_at, ci.id) AS prev
             FROM cycles c
             JOIN cycle_items ci ON ci.cycle_id = c.id AND ci.deleted_at IS NULL
             JOIN executions e ON e.cycle_item_id = ci.id
            WHERE c.project_id = $1 AND c.deleted_at IS NULL
              AND e.status IS NOT NULL AND e.status <> 'Untested'
         ) s
        GROUP BY testcase_id
       HAVING COUNT(*) >= 2 AND COUNT(DISTINCT status) >= 2
        ORDER BY flips DESC, testcase_id
        LIMIT 20`,
      [projectId]
    );
    if (ranked.rows.length === 0) return [];
    const detail = await this.db.query<{
      testcase_id: string;
      external_id: string;
      title: string;
      suite_name: string;
      status: string;
      run_name: string;
    }>(
      `SELECT ci.testcase_id, COALESCE(ci.snapshot_external_id, t.external_id, '') AS external_id,
              COALESCE(t.title, ci.snapshot_title, 'Untitled test case') AS title,
              COALESCE(s.name, 'Unassigned') AS suite_name,
              e.status, c.name AS run_name
       FROM cycle_items ci
       JOIN executions e ON e.cycle_item_id = ci.id
       JOIN cycles c ON c.id = ci.cycle_id
       LEFT JOIN testcases t ON t.id = ci.testcase_id
       LEFT JOIN suites s ON s.id = COALESCE(ci.snapshot_suite_id, t.suite_id) AND s.deleted_at IS NULL
       WHERE ci.testcase_id = ANY($2::uuid[]) AND c.project_id = $1 AND c.deleted_at IS NULL AND ci.deleted_at IS NULL
         AND e.status IS NOT NULL AND e.status <> 'Untested'
       ORDER BY ci.testcase_id, c.created_at ASC, c.id, ci.created_at, ci.id`,
      [projectId, ranked.rows.map((r) => r.testcase_id)]
    );
    const byTestcase = new Map<string, typeof detail.rows>();
    for (const row of detail.rows) {
      const list = byTestcase.get(row.testcase_id) || [];
      list.push(row);
      byTestcase.set(row.testcase_id, list);
    }
    return ranked.rows.map((r) => {
      const rows = byTestcase.get(r.testcase_id) ?? [];
      const flipRate = r.flips / (r.results - 1);
      return {
        testcaseId: r.testcase_id,
        externalId: rows[0]?.external_id ?? "",
        title: rows[0]?.title ?? "Untitled test case",
        suiteName: rows[0]?.suite_name ?? "Unassigned",
        runs: rows.map((x) => ({ runName: x.run_name, status: x.status })),
        flipCount: r.flips,
        flakinessLabel: flipRate >= 0.5 ? "High" : flipRate >= 0.25 ? "Medium" : "Low"
      } as Body;
    });
  }

  async reportsOverview(projectId: string) {
    // The Reports page requests overview and insights at the same moment and they share four of these
    // reads; dedupe() lets the second request ride on the first one's in-flight query.
    const [passRateSeries, suiteHealth, latestSuiteHealth, coverage, untestedP1, flaky] = await Promise.all([
      this.dedupe(`passRate10:${projectId}`, () => this.cyclePassRateSeries(projectId, 10)),
      this.suiteHealth(projectId, false),
      this.suiteHealth(projectId, true),
      this.dedupe(`coverage:${projectId}`, () => this.coverageBySuite(projectId)),
      this.dedupe(`untestedP1:${projectId}`, () => this.untestedP1Count(projectId)),
      this.dedupe(`flaky:${projectId}`, () => this.detectFlakyTests(projectId))
    ]);
    const latestTotals = latestSuiteHealth.reduce(
      (acc, s) => ({
        passed: acc.passed + s.passed,
        failed: acc.failed + s.failed,
        blocked: acc.blocked + s.blocked,
        skipped: acc.skipped + s.skipped,
        totalCases: acc.totalCases + s.executed,
      }),
      { passed: 0, failed: 0, blocked: 0, skipped: 0, totalCases: 0 }
    );
    const latestPassRate = LegacyService.computeExecutionMetrics(latestTotals).passRate;
    const withRate = passRateSeries.filter((p) => p.passRate !== null);
    const trendDelta = withRate.length >= 2 ? withRate[withRate.length - 1].passRate! - withRate[0].passRate! : 0;
    const coverageGaps = coverage.filter((c) => c.pct < 70);

    const summaryParts: string[] = [];
    if (flaky.length > 0) {
      const top = flaky[0] as { suiteName: string; externalId: string };
      summaryParts.push(`${top.suiteName} suite has a flaky test (${top.externalId}) with inconsistent results across runs.`);
    }
    if (coverageGaps.length > 0) {
      const worst = coverageGaps[0];
      summaryParts.push(`${worst.suiteName} suite shows low coverage — only ${worst.covered} of ${worst.total} cases executed.`);
    }
    if (withRate.length >= 2) {
      summaryParts.push(`Overall pass rate ${trendDelta >= 0 ? "improved" : "declined"} ${Math.abs(trendDelta)}% over the last ${withRate.length} runs.`);
    }
    if (summaryParts.length === 0) summaryParts.push("Not enough execution history yet to generate insights.");

    return {
      passRateTrend: passRateSeries,
      trendDelta,
      suiteHealth,
      latestSuiteHealth,
      latestPassRate,
      aiSummary: summaryParts.join(" "),
      flakyCount: flaky.length,
      coverageGapCount: coverageGaps.length,
      untestedP1Count: untestedP1
    };
  }

  async reportsInsights(projectId: string) {
    const [coverage, untestedP1, flaky, passRateSeries] = await Promise.all([
      this.dedupe(`coverage:${projectId}`, () => this.coverageBySuite(projectId)),
      this.dedupe(`untestedP1:${projectId}`, () => this.untestedP1Count(projectId)),
      this.dedupe(`flaky:${projectId}`, () => this.detectFlakyTests(projectId)),
      this.dedupe(`passRate10:${projectId}`, () => this.cyclePassRateSeries(projectId, 10))
    ]);
    const withRate = passRateSeries.filter((p) => p.passRate !== null);
    const avgPassRate = withRate.length > 0 ? withRate.reduce((sum, p) => sum + (p.passRate as number), 0) / withRate.length : 0;
    const avgCoverage = coverage.length > 0 ? coverage.reduce((sum, c) => sum + c.pct, 0) / coverage.length : 0;
    const untestedPenalty = untestedP1 === 0 ? 10 : Math.max(0, 10 - untestedP1);
    // v1 heuristic: 60% weight on recent pass rate, 30% on average suite coverage, up to
    // 10 bonus points for having no untested P1s, minus 5 points per detected flaky test.
    // Tunable — no historical baseline exists yet to calibrate weights against.
    const rawScore = avgPassRate * 0.6 + avgCoverage * 0.3 + untestedPenalty - flaky.length * 5;
    const healthScore = Math.max(0, Math.min(100, Math.round(rawScore)));
    const healthLabel = healthScore >= 70 ? "Healthy" : healthScore >= 40 ? "Needs attention" : "At risk";

    return {
      healthScore,
      healthLabel,
      flakyTests: flaky,
      coverageGaps: coverage.filter((c) => c.pct < 70),
      coverageBySuite: coverage,
      untestedP1Count: untestedP1
    };
  }

  async reportsTrends(projectId: string) {
    const [passRateSeries, bugRate] = await Promise.all([
      this.cyclePassRateSeries(projectId, 12),
      this.db.query<{ week: string; count: string }>(
        `SELECT to_char(d::date, 'YYYY-MM-DD') AS week, COALESCE(b.cnt, 0)::int AS count
         FROM generate_series(date_trunc('week', now() - interval '6 weeks'), date_trunc('week', now()), interval '1 week') AS d
         LEFT JOIN (
           SELECT date_trunc('week', created_at) AS week, COUNT(*) AS cnt
           FROM bugs WHERE project_id = $1 AND deleted_at IS NULL
           GROUP BY 1
         ) b ON b.week = d
         ORDER BY d`,
        [projectId]
      )
    ]);
    const withRate = passRateSeries.filter((p) => p.passRate !== null);
    const trendDelta = withRate.length >= 2 ? withRate[withRate.length - 1].passRate! - withRate[0].passRate! : 0;
    return {
      passRateTrend: passRateSeries,
      trendDelta,
      executionVelocity: passRateSeries.map((p) => ({ name: p.name, count: p.executed })),
      bugDiscoveryRate: bugRate.rows.map((r) => ({ week: r.week, count: Number(r.count) }))
    };
  }

  async projectDashboardSummary(userId: string | null | undefined, projectId: string) {
    await this.legacy.requireProjectAccess(userId, projectId);
    const [counts, requirements, bugSeverity, activeRuns, testCaseTotals, passRateWindows] = await Promise.all([
      // Concurrent loads of the same project's dashboard (two tabs, a refresh, a retry) share one read.
      this.dedupe(`analytics:${projectId}`, () => this.analytics(projectId)),
      this.legacy.requirementsSummary(projectId, userId),
      this.db.query<{ severity: string | null; count: string }>(
        `SELECT severity, COUNT(*)::int AS count FROM bugs WHERE project_id = $1 AND deleted_at IS NULL AND status IN ('Open', 'Reopened') GROUP BY severity`,
        [projectId]
      ),
      this.db.query<{ count: string }>(
        `SELECT COUNT(*)::int AS count FROM cycles WHERE project_id = $1 AND status = 'In Progress' AND deleted_at IS NULL`,
        [projectId]
      ),
      // The "Test cases" card links to the repository table, so it counts what that table lists by
      // default: live rows, and not Archived (see countedTestcase). analytics().testCaseCount now
      // applies the same rule; this query stays separate only because it also needs addedThisWeek.
      this.db.query<{ total: number; added_this_week: number }>(
        `SELECT COUNT(*)::int AS total,
                COUNT(*) FILTER (WHERE created_at >= now() - interval '7 days')::int AS added_this_week
           FROM testcases
          WHERE project_id = $1 AND ${LegacyService.countedTestcase()}`,
        [projectId]
      ),
      // Compares the pass rate of executions recorded in the last 7 days against the 7 days
      // before that, so the dashboard's "+N% this week" badge reflects real execution activity
      // rather than an all-time trend. Settled statuses only (Passed/Failed/Blocked) — matching
      // computeExecutionMetrics' Pass Rate, Skipped and Retest are not part of this denominator.
      // Every FILTER below needs executed_at inside the last 14 days, so that bound also goes in the WHERE:
      // with it only the recent rows are read (idx_executions_executed_at); without it every execution in
      // the project (~700k on the largest tenant) was joined just to be counted by none of the filters.
      this.db.heavyQuery<{ passed_recent: string; settled_recent: string; passed_prior: string; settled_prior: string }>(
        `SELECT
           COUNT(*) FILTER (WHERE e.status = 'Passed' AND e.executed_at >= now() - interval '7 days')::int AS passed_recent,
           COUNT(*) FILTER (WHERE e.status IN ('Passed', 'Failed', 'Blocked') AND e.executed_at >= now() - interval '7 days')::int AS settled_recent,
           COUNT(*) FILTER (WHERE e.status = 'Passed' AND e.executed_at >= now() - interval '14 days' AND e.executed_at < now() - interval '7 days')::int AS passed_prior,
           COUNT(*) FILTER (WHERE e.status IN ('Passed', 'Failed', 'Blocked') AND e.executed_at >= now() - interval '14 days' AND e.executed_at < now() - interval '7 days')::int AS settled_prior
         FROM executions e
         JOIN cycle_items ci ON ci.id = e.cycle_item_id AND ci.deleted_at IS NULL
         JOIN cycles c ON c.id = ci.cycle_id AND c.deleted_at IS NULL
         WHERE c.project_id = $1 AND e.executed_at >= now() - interval '14 days'`,
        [projectId]
      )
    ]);

    const bySeverity = { Critical: 0, High: 0, Medium: 0, Low: 0 } as Record<string, number>;
    // Severity is nullable since V130. Bugs with none get their own count, and the total is summed
    // over every row — summing only the four buckets dropped them from "Open bugs" altogether.
    let openBugsNoSeverity = 0;
    let openBugsTotal = 0;
    for (const row of bugSeverity.rows) {
      openBugsTotal += Number(row.count);
      if (row.severity === null) openBugsNoSeverity = Number(row.count);
      else if (row.severity in bySeverity) bySeverity[row.severity] = Number(row.count);
    }

    const metrics = LegacyService.computeExecutionMetrics({
      passed: counts.executionStatus.Passed || 0,
      failed: counts.executionStatus.Failed || 0,
      blocked: counts.executionStatus.Blocked || 0,
      skipped: counts.executionStatus.Skipped || 0,
      totalCases: counts.executionTotal
    });

    const w = passRateWindows.rows[0];
    const recentSettled = Number(w?.settled_recent || 0);
    const priorSettled = Number(w?.settled_prior || 0);
    const recentRate = recentSettled > 0 ? (Number(w!.passed_recent) / recentSettled) * 100 : null;
    const priorRate = priorSettled > 0 ? (Number(w!.passed_prior) / priorSettled) * 100 : null;
    const passRateDeltaThisWeek = recentRate !== null && priorRate !== null ? Math.round(recentRate - priorRate) : null;

    const totalRequirements = requirements.all.total + (requirements.manual?.total ?? 0);
    const coveredRequirements = requirements.all.covered + (requirements.manual?.covered ?? 0);
    const coveragePct = totalRequirements > 0 ? Math.round((coveredRequirements / totalRequirements) * 100) : null;

    return {
      testCases: {
        total: Number(testCaseTotals.rows[0]?.total || 0),
        addedThisWeek: Number(testCaseTotals.rows[0]?.added_this_week || 0)
      },
      passRate: { value: metrics.passRate, deltaThisWeek: passRateDeltaThisWeek },
      executionProgress: { value: metrics.executionProgress },
      openBugs: { total: openBugsTotal, bySeverity, noSeverity: openBugsNoSeverity },
      coverage: { pct: coveragePct, totalRequirements },
      plans: counts.planCount,
      suites: counts.suiteCount,
      activeRuns: Number(activeRuns.rows[0]?.count || 0)
    };
  }

  async listActivityForUser(userId: string | null | undefined, projectId: string, query: Body) {
    await this.legacy.requireProjectAccess(userId, projectId);
    return this.listActivity(projectId, query);
  }

  async activitySummaryForUser(userId: string | null | undefined, projectId: string) {
    await this.legacy.requireProjectAccess(userId, projectId);
    return this.activitySummary(projectId);
  }

  /**
   * The filters shared by the per-project feed and the workspace-wide rollup.
   *
   * Every column is qualified with the `ae.` alias. The outer select of activityEventsSql is
   * `FROM activity_events ae LEFT JOIN projects pr`, and `projects` also has a `created_at`, so an
   * unqualified `created_at >= $n` — which is what `?since=` built — raised Postgres 42702
   * `column reference "created_at" is ambiguous` and surfaced as a 500. The two summary callers
   * already qualified their predicates; these two did not.
   *
   * `since` and the two id filters are also validated here rather than being handed to Postgres:
   * an unparseable timestamp reached `$n::timestamptz` as 22007 and a malformed id reached a uuid
   * column as 22P02, both 500s on what is really a bad query parameter.
   */
  private activityFeedFilters(
    query: Body,
    values: any[],
    filters: string[],
    { withProject }: { withProject: boolean }
  ): void {
    const entityType = String(query.entityType || "").trim();
    const actorId = String(query.actorId || "").trim();
    const projectId = String(query.projectId || "").trim();
    const search = String(query.search || "").trim();
    const since = String(query.since || "").trim();
    const until = String(query.until || "").trim();
    const entityId = String(query.entityId || "").trim();

    if (entityId) {
      // One entity's own history — Bug Details' Activity section. entity_id is free text shared by
      // every entity type (ids, not always uuids), so it is bounded rather than uuid-checked.
      if (entityId.length > 255) throw new BadRequestException({ error: "entityId is too long" });
      values.push(entityId);
      filters.push(`ae.entity_id = $${values.length}`);
    }
    if (entityType) {
      values.push(entityType.split(",").map((t) => t.trim()).filter(Boolean));
      filters.push(`ae.entity_type = ANY($${values.length}::text[])`);
    }
    if (actorId) {
      if (!isUuid(actorId)) throw new BadRequestException({ error: "actorId must be a valid id" });
      values.push(actorId);
      filters.push(`ae.actor_id = $${values.length}`);
    }
    if (withProject && projectId) {
      if (!isUuid(projectId)) throw new BadRequestException({ error: "projectId must be a valid id" });
      values.push(projectId);
      filters.push(`ae.project_id = $${values.length}`);
    }
    if (since) {
      if (Number.isNaN(Date.parse(since))) {
        throw new BadRequestException({ error: "since must be a valid ISO 8601 timestamp" });
      }
      values.push(new Date(since).toISOString());
      filters.push(`ae.created_at >= $${values.length}::timestamptz`);
    }
    if (until) {
      if (Number.isNaN(Date.parse(until))) {
        throw new BadRequestException({ error: "until must be a valid ISO 8601 timestamp" });
      }
      values.push(new Date(until).toISOString());
      filters.push(`ae.created_at <= $${values.length}::timestamptz`);
    }
    if (search) {
      values.push(`%${search.toLowerCase()}%`);
      filters.push(
        `(lower(coalesce(ae.entity_name,'')) LIKE $${values.length} OR lower(coalesce(ae.actor_name,'')) LIKE $${values.length} OR lower(ae.action) LIKE $${values.length})`
      );
    }
  }

  async listActivity(projectId: string, query: Body) {
    const limit = pageNumber(query.limit, 30, 0, 100);
    const offset = pageNumber(query.offset, 0, 0, Number.MAX_SAFE_INTEGER);
    const values: any[] = [projectId];
    const filters = ["ae.project_id = $1"];
    this.activityFeedFilters(query, values, filters, { withProject: false });
    const where = filters.join(" AND ");
    return this.pageActivity(where, values, limit, offset, "project_id = $1", null);
  }

  /**
   * One page of the feed plus its exact total, shared by the project and workspace feeds.
   *
   * The two queries are independent, so they run side by side. `$n` is bound once per statement and
   * the filter values are copied per query: a shared array that one query is still reading while the
   * other pushes its LIMIT/OFFSET onto it would corrupt both.
   */
  private async pageActivity(
    where: string,
    filterValues: any[],
    limit: number,
    offset: number,
    projectScopeSql: string,
    orgOnlySql: string | null
  ) {
    const n = filterValues.length;
    // The newest `offset + limit` rows of each branch are all a page can be made of (see activityUnionSql).
    const eventsSql = this.activityEventsSql(where, projectScopeSql, orgOnlySql, { branchLimit: `$${n + 1}` });
    const [total, page] = await Promise.all([
      this.db.heavyQuery<{ count: string }>(
        this.activityCountSql(where, projectScopeSql, orgOnlySql, `$${n + 1}`),
        [...filterValues, ReportsService.ACTIVITY_TOTAL_CAP + 1]
      ),
      this.db.heavyQuery(
        `${eventsSql} ORDER BY created_at DESC, id DESC LIMIT $${n + 2} OFFSET $${n + 3}`,
        [...filterValues, offset + limit, limit, offset]
      )
    ]);
    const counted = Number(total.rows[0]?.count || 0);
    // `total` is exact up to the cap; past it, it is the cap plus one and `totalCapped` says so.
    return {
      list: page.rows.map(toCamel),
      total: counted,
      ...(counted > ReportsService.ACTIVITY_TOTAL_CAP ? { totalCapped: true } : {})
    };
  }

  // Testcase created/updated/deleted are intentionally NOT synthesized from the `testcases`
  // table here — logProjectActivity already records testcase_created/testcase_updated/
  // testcase_deleted (with real actor attribution) on every mutation, so a timestamp-derived
  // row here would double-count them. Suites/plans/cycles/bugs have no equivalent audit trail,
  // so those still derive synthetic created/updated rows from the base tables.
  //
  // projectScopeSql parameterizes the "which project(s)" predicate: the default (single
  // project, used by listActivity/activitySummary) is `project_id = $1`; the workspace-wide
  // rollup (listWorkspaceActivity/workspaceActivitySummary) passes an org-derived subquery
  // instead. It's always one of these two hardcoded literals, never caller/request input.
  //
  // orgOnlySql, when set, adds a second audit_logs branch for pure workspace-level events
  // that have no project_id at all (logWorkspaceActivity rows: invites, workspace membership
  // changes) — these can never match projectScopeSql since project_id IS NULL, so the
  // workspace rollup needs this extra branch to include them; the per-project feed omits it
  // (default null) since those events aren't relevant to a single project's own history.
  // The columns every branch below produces, in order. Branches are wrapped one by one (see
  // activityUnionSql), and only the first branch of a UNION names its columns, so each wrapper
  // names them explicitly.
  private static readonly ACTIVITY_COLUMNS =
    "project_id, id, actor_id, actor_email, actor_name, actor_kind, action, entity_type, entity_id, entity_name, diff, created_at";

  // The audit_logs branch: the only one with real actors, and the only one that can be big (one row per
  // mutation, forever).
  //
  // It drops a plain testcase_created/testcase_updated row whenever a zyra_* row exists for the same entity
  // within 5 seconds (see activityEventsSql). That test is a correlated NOT EXISTS behind an OR on the
  // action, so Postgres evaluates it lazily: only for testcase_* rows, and only for rows it actually reads.
  // Each evaluation is one lookup in idx_audit_logs_entity (entity_type, entity_id), which holds a handful
  // of rows per test case, so it costs the same however large the history is, and a LIMIT stops it early.
  // It needs no index of its own, which matters: a set-based version (collect every zyra_* row of the
  // project, then anti-join) is fast only while a partial index on those rows exists, and reads the
  // project's whole history on every request when it does not.
  // (zyra_created/updated/archived rows are always written with entity_type 'testcase'.)
  private activityAuditBranch(projectScopeSql: string): string {
    const dedup = `AND (
            a.action NOT IN ('testcase_created', 'testcase_updated')
            OR NOT EXISTS (
              SELECT 1 FROM audit_logs z
              WHERE z.entity_type = 'testcase'
                AND z.entity_id = a.entity_id
                AND z.action IN ('zyra_created', 'zyra_updated', 'zyra_archived')
                AND z.project_id = a.project_id
                AND abs(extract(epoch FROM z.created_at - a.created_at)) < 5
            )
          )`;
    return `
        SELECT
          a.project_id, a.id::text, a.actor_id, u.email, COALESCE(u.name, g.display_name),
          CASE WHEN g.id IS NOT NULL THEN 'agent' WHEN u.id IS NOT NULL THEN 'user' END,
          a.action::text, a.entity_type::text, a.entity_id::text, a.entity_name::text, a.diff::text, a.created_at
        FROM audit_logs a
        LEFT JOIN users u ON u.id = a.actor_id
        LEFT JOIN agents g ON g.id = a.actor_id
        WHERE a.project_id IS NOT NULL AND ${projectScopeSql}
        ${dedup}`;
  }

  /**
   * Every event, as a UNION ALL of independently filtered branches.
   *
   * `outerWhere` is applied INSIDE each branch rather than once on top of the union. The previous shape
   * was one `WITH activity_events AS (...)` read twice (once for the rows, once for the zyra sibling
   * check), which Postgres must materialize: every filter and the LIMIT ran over the whole history of
   * the project (hundreds of thousands of rows for a large tenant) on every request, and the Activity
   * screen fires three of those at once. Per branch, the filters narrow each table first.
   *
   * `branchLimit` (a `$n` placeholder) additionally keeps only each branch's newest N rows. A page of
   * `limit` rows at `offset` can only be made of the newest `offset + limit` rows of each branch, so
   * the caller passes that sum and the final sort handles a few hundred rows however large the
   * history is. The tie-break on id keeps a page boundary stable when rows share a timestamp (a bulk
   * action writes many rows in one transaction, so they carry the same now()).
   *
   * The Zyra de-duplication lives in the audit branch only, so it applies before a branch's LIMIT and a
   * dropped row never takes a page slot.
   */
  private activityUnionSql(
    outerWhere: string,
    projectScopeSql: string,
    orgOnlySql: string | null,
    opts: { branchLimit?: string }
  ): string {
    const orgOnlyBranch = orgOnlySql
      ? `
        SELECT
          NULL::uuid AS project_id, a.id::text, a.actor_id, u.email, COALESCE(u.name, g.display_name),
          CASE WHEN g.id IS NOT NULL THEN 'agent' WHEN u.id IS NOT NULL THEN 'user' END,
          a.action::text, a.entity_type::text, a.entity_id::text, a.entity_name::text, a.diff::text, a.created_at
        FROM audit_logs a
        LEFT JOIN users u ON u.id = a.actor_id
        LEFT JOIN agents g ON g.id = a.actor_id
        WHERE a.project_id IS NULL AND ${orgOnlySql}
      `
      : null;
    // Bugs filed since bug mutations started writing audit rows (bug_created onwards) have a real,
    // actor-attributed history in audit_logs, so the synthetic created/updated rows below — which
    // credit every edit to the reporter — are only kept for older bugs that have nothing else.
    const bugHasNoAuditTrail = `NOT EXISTS (
          SELECT 1 FROM audit_logs bx
          WHERE bx.entity_type = 'bug' AND bx.entity_id = b.id::text AND bx.action = 'bug_created'
        )`;
    const branches: string[] = [
      `
        SELECT
          project_id,
          ('suite-created-' || id::text) AS id,
          NULL::uuid AS actor_id,
          NULL::text AS actor_email,
          NULL::text AS actor_name,
          NULL::text AS actor_kind,
          'created'::text AS action,
          'suite'::text AS entity_type,
          id::text AS entity_id,
          -- The feed calls itself a full audit log ("who did what and when") — unlike the live
          -- listing sites, a suite's own history entries must survive it being (soft-)deleted, same
          -- as any other audited event survives the row it describes. Marked rather than left plain,
          -- so a reader can tell the suite is gone without the row vanishing outright (Q10 in the
          -- Zyra context integrity progress log's Phase 3/4 decisions).
          (CASE WHEN deleted_at IS NOT NULL THEN name || ' (deleted)' ELSE name END) AS entity_name,
          NULL::text AS diff,
          created_at
        FROM suites
        WHERE ${projectScopeSql}
      `,
      `
        SELECT
          project_id, ('suite-updated-' || id::text), NULL::uuid, NULL::text, NULL::text, NULL::text,
          'updated'::text, 'suite'::text, id::text,
          (CASE WHEN deleted_at IS NOT NULL THEN name || ' (deleted)' ELSE name END),
          NULL::text, updated_at
        FROM suites
        WHERE ${projectScopeSql} AND updated_at > created_at + interval '1 second'
      `,
      `
        SELECT
          p.project_id, ('plan-created-' || p.id::text), p.owner_id, u.email, u.name,
          CASE WHEN p.owner_id IS NOT NULL THEN 'user' END,
          'created'::text, 'plan'::text, p.id::text,
          (CASE WHEN p.deleted_at IS NOT NULL THEN p.name || ' (deleted)' ELSE p.name END),
          NULL::text, p.created_at
        FROM plans p
        LEFT JOIN users u ON u.id = p.owner_id
        WHERE ${projectScopeSql}
      `,
      `
        SELECT
          project_id, ('plan-updated-' || id::text), NULL::uuid, NULL::text, NULL::text, NULL::text,
          'updated'::text, 'plan'::text, id::text,
          (CASE WHEN deleted_at IS NOT NULL THEN name || ' (deleted)' ELSE name END),
          NULL::text, updated_at
        FROM plans
        WHERE ${projectScopeSql} AND updated_at > created_at + interval '1 second'
      `,
      `
        SELECT
          c.project_id, ('cycle-created-' || c.id::text), c.owner_id, u.email, u.name,
          CASE WHEN c.owner_id IS NOT NULL THEN 'user' END,
          -- Same "history, not current state" treatment as suites above: a run's creation event must
          -- survive it being soft-deleted, marked rather than left plain or dropped (hard-delete
          -- remediation Phase 2).
          'created'::text, 'cycle'::text, c.id::text,
          (CASE WHEN c.deleted_at IS NOT NULL THEN c.name || ' (deleted)' ELSE c.name END),
          NULL::text, c.created_at
        FROM cycles c
        LEFT JOIN users u ON u.id = c.owner_id
        WHERE ${projectScopeSql}
      `,
      `
        SELECT
          project_id, ('cycle-updated-' || id::text), NULL::uuid, NULL::text, NULL::text, NULL::text,
          'updated'::text, 'cycle'::text, id::text,
          (CASE WHEN deleted_at IS NOT NULL THEN name || ' (deleted)' ELSE name END),
          NULL::text, updated_at
        FROM cycles
        WHERE ${projectScopeSql} AND updated_at > created_at + interval '1 second'
      `,
      `
        SELECT
          b.project_id, ('bug-created-' || b.id::text), b.reported_by, u.email, u.name,
          CASE WHEN b.reported_by IS NOT NULL THEN 'user' END,
          'created'::text, 'bug'::text, b.id::text,
          (CASE WHEN b.deleted_at IS NOT NULL THEN b.title || ' (deleted)' ELSE b.title END),
          NULL::text, b.created_at
        FROM bugs b
        LEFT JOIN users u ON u.id = b.reported_by
        WHERE ${projectScopeSql} AND ${bugHasNoAuditTrail}
      `,
      `
        SELECT
          b.project_id, ('bug-updated-' || b.id::text), b.reported_by, u.email, u.name,
          CASE WHEN b.reported_by IS NOT NULL THEN 'user' END,
          'updated'::text, 'bug'::text, b.id::text,
          (CASE WHEN b.deleted_at IS NOT NULL THEN b.title || ' (deleted)' ELSE b.title END),
          NULL::text, b.updated_at
        FROM bugs b
        LEFT JOIN users u ON u.id = b.reported_by
        WHERE ${projectScopeSql} AND b.updated_at > b.created_at + interval '1 second' AND ${bugHasNoAuditTrail}
      `,
      this.activityAuditBranch(projectScopeSql)
    ];
    if (orgOnlyBranch) branches.push(orgOnlyBranch);

    const limit = opts.branchLimit ? ` ORDER BY ae.created_at DESC, ae.id DESC LIMIT ${opts.branchLimit}` : "";
    return branches
      .map((branch) => `(SELECT * FROM (${branch}) ae(${ReportsService.ACTIVITY_COLUMNS}) WHERE ${outerWhere}${limit})`)
      .join("\n        UNION ALL\n        ");
  }

  // The rows of the feed, newest-first once the caller appends its ORDER BY.
  //
  // Testcase created/updated/deleted are not synthesized (see above), and the Zyra chat flow logs a
  // second zyra_created/zyra_updated/zyra_archived row for the same entity a moment later through the
  // shared createTestCase/patchTestCaseFromZyra helpers, which already log testcase_created/
  // testcase_updated. Both would render as duplicate feed rows for the same mutation, so the plain
  // testcase_* row is dropped whenever a zyra_* sibling exists for the same entity within a few
  // seconds; the zyra_* row carries the AI-specific action label and reason, and actor attribution
  // already says who/what did it. The sibling is deliberately NOT narrowed by outerWhere: a sibling
  // hidden by a filter must still dedup.
  private activityEventsSql(
    outerWhere: string,
    projectScopeSql: string = "project_id = $1",
    orgOnlySql: string | null = null,
    opts: { branchLimit?: string } = {}
  ): string {
    const union = this.activityUnionSql(outerWhere, projectScopeSql, orgOnlySql, opts);
    return `
      SELECT ae.*, pr.name AS project_name
      FROM (${union}) ae
      LEFT JOIN projects pr ON pr.id = ae.project_id
    `;
  }

  // Counting stops after this many rows: past it a project's history is just "a lot", and what the screen
  // needs from the count is whether another page exists, not the exact size of an audit trail that can run
  // to millions of rows. An exact count has to read every one of them; this reads at most CAP + 1.
  private static readonly ACTIVITY_TOTAL_CAP = 10_000;

  /**
   * How many rows activityEventsSql would return for `outerWhere`, up to `capPlaceholder` (a `$n` bound to
   * ACTIVITY_TOTAL_CAP + 1). Same rows, same filters and same de-duplication as the list, so under the cap
   * the total always agrees with it. The LIMIT sits on the un-ordered union, so Postgres stops reading as
   * soon as it has found enough: the cost follows the cap, not the size of the history.
   */
  private activityCountSql(outerWhere: string, projectScopeSql: string, orgOnlySql: string | null, capPlaceholder: string): string {
    const rows = this.activityUnionSql(outerWhere, projectScopeSql, orgOnlySql, {});
    return `SELECT COUNT(*) AS count FROM (SELECT 1 FROM (${rows}) every_row LIMIT ${capPlaceholder}) capped`;
  }

  // Powers the Activity screen's right-hand summary panel: this-week action-category counts,
  // an actor leaderboard, and a per-entity-type breakdown — all scoped to the same trailing
  // 7-day window so the three widgets read as one consistent "this week" snapshot.
  async activitySummary(projectId: string) {
    return this.dedupe(`activitySummary:${projectId}`, () =>
      this.activitySummaryFrom(
        this.activityEventsSql("ae.project_id = $1 AND ae.created_at >= now() - interval '7 days'"),
        [projectId]
      )
    );
  }

  /**
   * The three summary widgets (this-week counts, actor leaderboard, per-entity-type breakdown) from one
   * read of the 7-day event set. They used to build that set three times, in parallel, so one Activity
   * page load cost three full builds and three connections. MATERIALIZED makes the single build explicit:
   * the three aggregates below all read the same rows.
   */
  private async activitySummaryFrom(eventsSql: string, values: unknown[]) {
    const res = await this.db.heavyQuery<{ weekly: Body; leaderboard: Body[]; by_entity_type: Body[] }>(
      `
      WITH e AS MATERIALIZED (${eventsSql})
      SELECT
        (SELECT row_to_json(w) FROM (
           SELECT
             COUNT(*) FILTER (WHERE action ILIKE 'zyra%')::int AS ai_actions,
             COUNT(*) FILTER (WHERE action NOT ILIKE 'zyra%' AND action ILIKE '%creat%')::int AS created,
             COUNT(*) FILTER (WHERE action NOT ILIKE 'zyra%' AND action ILIKE '%updat%')::int AS updated,
             COUNT(*) FILTER (WHERE action NOT ILIKE 'zyra%' AND action ILIKE '%delet%')::int AS deleted,
             COUNT(*)::int AS total
           FROM e
         ) w) AS weekly,
        (SELECT COALESCE(json_agg(l ORDER BY l.count DESC), '[]'::json) FROM (
           SELECT actor_id, actor_name, actor_email, actor_kind, COUNT(*)::int AS count
           FROM e
           WHERE actor_id IS NOT NULL
           GROUP BY actor_id, actor_name, actor_email, actor_kind
           ORDER BY count DESC
           LIMIT 6
         ) l) AS leaderboard,
        (SELECT COALESCE(json_agg(t ORDER BY t.count DESC), '[]'::json) FROM (
           SELECT entity_type, COUNT(*)::int AS count
           FROM e
           GROUP BY entity_type
         ) t) AS by_entity_type
      `,
      values
    );
    const row = res.rows[0];
    const w = (row?.weekly || {}) as Body;
    return {
      weekly: {
        created: Number(w.created || 0),
        updated: Number(w.updated || 0),
        aiActions: Number(w.ai_actions || 0),
        deleted: Number(w.deleted || 0),
        total: Number(w.total || 0)
      },
      activeMembers: (row?.leaderboard || []).map(toCamel),
      byEntityType: (row?.by_entity_type || []).map(toCamel)
    };
  }

  // ─── Workspace-wide Activity (master feed) ──────────────────────────────────
  // Owner-only rollup across every project in the workspace, plus pure workspace-level
  // events (invites, membership changes) that have no project at all. Same shape/filters
  // as the per-project feed, with an added projectId filter and projectName on every row.

  async workspaceActivity(userId: string | null | undefined, query: Body) {
    const uid = this.requireUser(userId);
    const workspace = await this.legacy.workspace(uid);
    return this.listWorkspaceActivity(workspace.id, query);
  }

  async workspaceActivitySummaryForUser(userId: string | null | undefined) {
    const uid = this.requireUser(userId);
    const workspace = await this.legacy.workspace(uid);
    return this.workspaceActivitySummary(workspace.id);
  }

  private async listWorkspaceActivity(organizationId: string, query: Body) {
    const limit = pageNumber(query.limit, 30, 0, 100);
    const offset = pageNumber(query.offset, 0, 0, Number.MAX_SAFE_INTEGER);
    const values: any[] = [organizationId];
    const filters = ["true"];
    this.activityFeedFilters(query, values, filters, { withProject: true });
    const where = filters.join(" AND ");
    return this.pageActivity(
      where,
      values,
      limit,
      offset,
      "project_id IN (SELECT id FROM projects WHERE organization_id = $1)",
      "organization_id = $1"
    );
  }

  private async workspaceActivitySummary(organizationId: string) {
    return this.dedupe(`workspaceActivitySummary:${organizationId}`, () =>
      this.activitySummaryFrom(
        this.activityEventsSql(
          "ae.created_at >= now() - interval '7 days'",
          "project_id IN (SELECT id FROM projects WHERE organization_id = $1)",
          "organization_id = $1"
        ),
        [organizationId]
      )
    );
  }

  async governanceReportForUser(userId: string | null | undefined, projectId: string) {
    await this.legacy.requireProjectAccess(userId, projectId);

    const [
      qaAssRes,
      rrRes,
      wfRes,
      plansRes,
      suitesRes,
      checklistRes,
      bugsRes,
      uncoveredReqRes,
    ] = await Promise.all([
      this.db.query<{ data: Record<string, unknown> | null }>(
        `SELECT data FROM project_qa_assessments WHERE project_id = $1 LIMIT 1`,
        [projectId]
      ),
      this.db.query<{ data: Record<string, unknown> | null }>(
        `SELECT data FROM project_release_readiness WHERE project_id = $1 LIMIT 1`,
        [projectId]
      ),
      this.db.query<{ doc_type: string; doc_id: string; status: string }>(
        `SELECT doc_type, doc_id, status
         FROM document_signature_workflows
         WHERE project_id = $1 AND doc_type IN ('qa_assessment', 'release_readiness', 'qa_test_plan', 'test_suite_cases')`,
        [projectId]
      ),
      this.db.query<{ cnt: string }>(
        `SELECT COUNT(*)::text AS cnt FROM plans WHERE project_id = $1 AND deleted_at IS NULL`,
        [projectId]
      ),
      this.db.query<{ cnt: string }>(
        `SELECT COUNT(*)::text AS cnt FROM suites WHERE project_id = $1 AND deleted_at IS NULL`,
        [projectId]
      ),
      this.db.query<{ total: string; mandatory_total: string; mandatory_ready: string }>(
        `SELECT
           COUNT(*)::text AS total,
           COUNT(*) FILTER (WHERE is_mandatory = true)::text AS mandatory_total,
           COUNT(*) FILTER (WHERE is_mandatory = true AND status = 'Ready')::text AS mandatory_ready
         FROM project_document_checklists
         WHERE project_id = $1 AND deleted_at IS NULL`,
        [projectId]
      ),
      this.db.query<{ crit: string; high: string }>(
        `SELECT
           COUNT(*) FILTER (WHERE LOWER(COALESCE(severity, '')) = 'critical')::text AS crit,
           COUNT(*) FILTER (WHERE LOWER(COALESCE(severity, '')) = 'high')::text AS high
         FROM bugs
         WHERE project_id = $1
           AND deleted_at IS NULL
           AND LOWER(COALESCE(status, 'open')) NOT IN ('closed', 'resolved', 'done', 'verified')`,
        [projectId]
      ),
      this.db.query<{ cnt: string }>(
        `SELECT COUNT(*)::text AS cnt
         FROM manual_requirements mr
         WHERE mr.project_id = $1
           AND mr.deleted_at IS NULL
           AND NOT EXISTS (
             SELECT 1
             FROM testcase_manual_requirements tmr
             JOIN testcases t ON t.id = tmr.testcase_id AND t.deleted_at IS NULL
             WHERE tmr.requirement_id = mr.id
           )`,
        [projectId]
      ),
    ]);

    const workflows = wfRes.rows;
    const qaAssWf = workflows.find((w) => w.doc_type === "qa_assessment");
    const rrWf = workflows.find((w) => w.doc_type === "release_readiness");
    const planWfs = workflows.filter((w) => w.doc_type === "qa_test_plan");
    const suiteWfs = workflows.filter((w) => w.doc_type === "test_suite_cases");

    const rrData = (rrRes.rows[0]?.data ?? {}) as Record<string, unknown>;
    const decision = typeof rrData.decision === "string" && rrData.decision.trim() ? rrData.decision.trim() : null;

    return {
      qaAssessment: {
        exists: Boolean(qaAssRes.rows[0]),
        signatureStatus: qaAssWf?.status ?? "draft",
      },
      qaTestPlans: {
        total: Number(plansRes.rows[0]?.cnt ?? 0),
        approved: planWfs.filter((w) => w.status === "completed").length,
        pending: planWfs.filter((w) => w.status === "pending").length,
      },
      testSuites: {
        total: Number(suitesRes.rows[0]?.cnt ?? 0),
        approved: suiteWfs.filter((w) => w.status === "completed").length,
        pending: suiteWfs.filter((w) => w.status === "pending").length,
      },
      documentChecklist: {
        total: Number(checklistRes.rows[0]?.total ?? 0),
        mandatoryTotal: Number(checklistRes.rows[0]?.mandatory_total ?? 0),
        mandatoryReady: Number(checklistRes.rows[0]?.mandatory_ready ?? 0),
      },
      releaseReadiness: {
        exists: Boolean(rrRes.rows[0]),
        decision,
        signatureStatus: rrWf?.status ?? "draft",
      },
      releaseBlockers: {
        openCriticalBugs: Number(bugsRes.rows[0]?.crit ?? 0),
        openHighBugs: Number(bugsRes.rows[0]?.high ?? 0),
        uncoveredRequirements: Number(uncoveredReqRes.rows[0]?.cnt ?? 0),
      },
    };
  }

  /*
   * The v1 flat notes surface, superseded by Knowledge Base v2 above but still routed.
   *
   * Every method here now takes the caller and resolves the project first. They previously took no
   * caller at all — the controller methods had no @Req() — so an anonymous request could list any
   * project's notes by id, rewrite one, or delete one, with no session and from any workspace. The
   * item routes also resolve the item WITHIN the project: an id alone is not authority, or a member
   * of one project could delete another project's note by guessing its id.
   */
}
