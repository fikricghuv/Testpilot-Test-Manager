import { BadRequestException, ForbiddenException, forwardRef, Inject, Injectable, Logger, NotFoundException } from "@nestjs/common";
import { randomBytes, randomUUID } from "crypto";
import * as path from "path";
import type { QueryResultRow } from "pg";
import { DatabaseService } from "../database/database.service";
import { StorageService } from "../storage/storage.service";
import { PlanLimitsService } from "../plan-limits/plan-limits.service";
import { resolveFileDelivery, safeContentType, withDelivery } from "../common/file-delivery";
import { parsePlaywrightTraceArchive } from "../common/playwright-trace.parser";
import { DEFAULT_WORKSPACE_TIMEZONE, assertDateRange, assertStartNotInPast, duePhase, isValidTimezone, parseDay, resolveDateChange, todayIn, type DuePhase } from "./due-dates";
import { notificationLinks, notificationMessages, runLabel } from "./notification-events";
import { BugsService } from "./bugs.service";
import { DocumentWorkflowService } from "./document-workflow.service";
import {
  CYCLE_LABEL_MAX_LENGTH,
  CYCLE_NAME_MAX_LENGTH,
  isUuid,
  normalizeJsonArray,
  pageNumber,
  PLAN_NAME_MAX_LENGTH,
  PLAN_TARGET_RELEASE_MAX_LENGTH,
  signTraceLink,
  TRACE_LINK_TTL_MS,
  verifyTraceLink,
  toCamel,
  validateBoundedField,
  type Body,
} from "./legacy.helpers";
import { LegacyService } from "./legacy.service";

@Injectable()
export class PlansCyclesService {
  private readonly logger = new Logger(PlansCyclesService.name);

  constructor(
    private readonly db: DatabaseService,
    private readonly storage: StorageService,
    private readonly planLimits: PlanLimitsService,
    @Inject(forwardRef(() => BugsService)) private readonly bugs: BugsService,
    @Inject(forwardRef(() => DocumentWorkflowService)) private readonly documentWorkflow: DocumentWorkflowService,
    @Inject(forwardRef(() => LegacyService)) private readonly legacy: LegacyService
  ) {}

  private requireUser(userId?: string | null): string {
    if (!userId) throw new BadRequestException({ error: "Authentication required" });
    return userId;
  }


  /**
   * Resolves a plan and confirms the caller may reach the project it belongs to.
   *
   * /api/plans/* is addressed by plan id with no project in the URL — get, update, delete, its items,
   * its runs and its progress rollup all took no caller at all, so a guessed plan id exposed the
   * project's test coverage and let anyone rewrite or delete the plan.
   */
  private async requirePlanAccess(userId: string | null | undefined, planId: string): Promise<string> {
    const uid = this.requireUser(userId);
    if (!isUuid(planId)) throw new NotFoundException({ error: "Plan not found" });
    const res = await this.db.query<{ project_id: string }>("SELECT project_id FROM plans WHERE id = $1 AND deleted_at IS NULL", [planId]);
    if (!res.rows[0]) throw new NotFoundException({ error: "Plan not found" });
    await this.legacy.requireProjectAccess(uid, res.rows[0].project_id);
    return res.rows[0].project_id;
  }

  /**
   * Resolves a plan item's plan, then that plan's project.
   *
   * DELETE /api/plans/:planId/items/:itemId is authorized on the plan in the URL, but the item id is
   * the thing being deleted — so the item has to be confirmed to belong to that plan, or a caller
   * authorized for their own plan could delete an item out of someone else's.
   */
  private async requirePlanItemAccess(userId: string | null | undefined, planId: string, itemId: string) {
    await this.requirePlanAccess(userId, planId);
    if (!isUuid(itemId)) throw new NotFoundException({ error: "Plan item not found" });
    const res = await this.db.query("SELECT id FROM plan_items WHERE id = $1 AND plan_id = $2 AND deleted_at IS NULL", [itemId, planId]);
    if (!res.rows[0]) throw new NotFoundException({ error: "Plan item not found" });
  }

  /**
   * The one rule for "this test case counts": live (not soft-deleted) and not Archived — the same
   * set the repository list shows by default (listTestCases). Every user-visible test case total,
   * per-suite badge, report count and coverage check uses this.
   *
   * Before it existed, most of those read `testcases_active`, which drops only soft-deleted rows, so
   * Archived cases stayed in some numbers and not others: Project 2 read 514 on its card and
   * dashboard but 517 in the repository header, and the workspace tile exceeded the sum of the
   * project cards. Archived cases are still reported, separately, where a screen names them (the
   * repository's byStatus "Archived" bucket behind its "N archived" chip).
   *
   * `alias` qualifies both columns for joined queries (e.g. "t"); usable in a WHERE or a JOIN ... ON.
   */
  static countedTestcase(alias = ""): string {
    const p = alias ? `${alias}.` : "";
    return `${p}deleted_at IS NULL AND ${p}status IS DISTINCT FROM 'Archived'`;
  }

  /**
   * The status buckets every "how far along is this run" counter in the product is built from.
   *
   * Shared rather than repeated because the plan screens and the runs screen were computing the same
   * numbers three different ways, and a user comparing two screens saw two answers for one run:
   *
   * - Counted off `e.id`, not `ci.id`. A cycle_item with no live execution row renders nowhere (the
   *   run's own table INNER JOINs executions), so counting items let it inflate the total on the
   *   plan screen alone. It also keeps a cycle with no items at all out of every bucket: under
   *   `COUNT(*)` the LEFT JOIN's placeholder row scored as one untested case, which is how a plan
   *   holding an empty run reported more untested cases than it had cases.
   * - Joined with `deleted_at IS NULL`. Executions soft-delete, and a deleted result is not a
   *   result; leaving it in double-counted the case it belonged to.
   * - Every status lands in exactly one bucket, so the buckets always sum to total_cases. Retest
   *   belongs with untested: a case sent back for retest has no settled result for this run, and
   *   giving it no bucket at all is what made these counters sum to less than the total.
   *
   * Callers supply the joins: LEFT JOIN cycle_items ci, then LEFT JOIN executions e ON
   * e.cycle_item_id = ci.id AND e.deleted_at IS NULL.
   */
  static readonly EXECUTION_BUCKET_COUNTS = `COUNT(e.id)::int AS total_cases,
              COUNT(e.id) FILTER (WHERE e.status = 'Passed')::int AS passed,
              COUNT(e.id) FILTER (WHERE e.status = 'Failed')::int AS failed,
              COUNT(e.id) FILTER (WHERE e.status = 'Blocked')::int AS blocked,
              COUNT(e.id) FILTER (WHERE e.status = 'Skipped')::int AS skipped,
              COUNT(e.id) FILTER (WHERE e.status IN ('Untested', 'Retest'))::int AS untested`;

  /**
   * The one formula for "Pass Rate" and "Execution Progress", used by every endpoint that reports
   * either number (plans, cycles, projects list, dashboard, reports). Before this existed each
   * caller reimplemented its own division, and they disagreed on two things: whether a Skipped case
   * belongs in the denominator, and whether Retest counts as executed. That produced, for the exact
   * same run, a Test Run Details page reading 30% and a Test Plan page reading 43%.
   *
   * - Pass Rate = Passed / (Passed + Failed + Blocked). A case that was deliberately Skipped has no
   *   pass/fail verdict, so it is excluded from both sides of this ratio — it neither helps nor hurts
   *   the rate. null when nothing has a settled verdict yet, so an all-pending or all-skipped run
   *   renders as "—" rather than a misleading 0%.
   * - Execution Progress = (Passed + Failed + Blocked + Skipped) / Total. Skipped IS counted here: it
   *   is a deliberate outcome, not work still to do, so it belongs in "how much of this run is done".
   * - Retest is never executed for either metric — it belongs with Untested (see the comment on
   *   EXECUTION_BUCKET_COUNTS), so callers must not add it into passed/failed/blocked/skipped.
   */
  static computeExecutionMetrics(counts: {
    passed: number;
    failed: number;
    blocked: number;
    skipped: number;
    totalCases: number;
  }): { executed: number; pending: number; passRate: number | null; executionProgress: number } {
    const passed = counts.passed || 0;
    const failed = counts.failed || 0;
    const blocked = counts.blocked || 0;
    const skipped = counts.skipped || 0;
    const totalCases = counts.totalCases || 0;
    const settled = passed + failed + blocked;
    const executed = settled + skipped;
    return {
      executed,
      pending: Math.max(0, totalCases - executed),
      passRate: settled > 0 ? Math.round((passed / settled) * 100) : null,
      executionProgress: totalCases > 0 ? Math.round((executed / totalCases) * 100) : 0
    };
  }

  async listPlansForUser(userId: string | null | undefined, projectId: string) {
    await this.legacy.requireProjectAccess(this.requireUser(userId), projectId);
    return this.listPlans(projectId);
  }

  /** The IANA timezone of the workspace a project belongs to — what "today" means for its due dates. */
  private async projectTimezone(projectId: string): Promise<string> {
    const res = await this.db.query<{ timezone: string | null }>(
      "SELECT o.timezone FROM projects p JOIN organizations o ON o.id = p.organization_id WHERE p.id = $1",
      [projectId]
    );
    const zone = res.rows[0]?.timezone;
    return isValidTimezone(zone) ? zone : DEFAULT_WORKSPACE_TIMEZONE;
  }

  /**
   * `dueState` / `isOverdue` for a plan or run, worked out at read time rather than stored: that is
   * what makes "move an overdue item's due date into the future and the Overdue mark goes away" true
   * with nothing to clear. A finished item (a completed run, a plan whose runs are all completed) is
   * never due or overdue, whatever its date says.
   */
  private static withDueState(row: Body, today: string, finished: boolean): Body {
    const dueState: DuePhase | null = finished ? null : duePhase((row.dueDate as string | null) ?? null, today);
    return { ...row, dueState, isOverdue: dueState === "overdue" };
  }

  /** A plan is finished once it has runs and every one of them is Completed. */
  private static planFinished(runCount: number, openRuns: number): boolean {
    return runCount > 0 && openRuns === 0;
  }

  async listPlans(projectId: string) {
    const today = todayIn(await this.projectTimezone(projectId));
    const res = await this.db.query(
      `SELECT p.*,
              to_char(p.start_date, 'YYYY-MM-DD') AS start_date, to_char(p.due_date, 'YYYY-MM-DD') AS due_date,
              COALESCE(runs.open_runs, 0)::int AS open_runs,
              COALESCE(pi.case_count, 0)::int AS case_count,
              COALESCE(runs.run_count, 0)::int AS run_count,
              COALESCE(runs.passed, 0)::int AS passed,
              COALESCE(runs.failed, 0)::int AS failed,
              COALESCE(runs.blocked, 0)::int AS blocked,
              COALESCE(runs.skipped, 0)::int AS skipped,
              runs.last_run_at
       FROM plans p
       LEFT JOIN (
         SELECT plan_id, COUNT(*)::int AS case_count
         FROM plan_items
         WHERE deleted_at IS NULL
         GROUP BY plan_id
       ) pi ON pi.plan_id = p.id
       LEFT JOIN (
         SELECT c.plan_id,
                COUNT(DISTINCT c.id)::int AS run_count,
                COUNT(DISTINCT c.id) FILTER (WHERE c.status <> 'Completed')::int AS open_runs,
                COUNT(e.id) FILTER (WHERE e.status = 'Passed')::int AS passed,
                COUNT(e.id) FILTER (WHERE e.status = 'Failed')::int AS failed,
                COUNT(e.id) FILTER (WHERE e.status = 'Blocked')::int AS blocked,
                COUNT(e.id) FILTER (WHERE e.status = 'Skipped')::int AS skipped,
                MAX(COALESCE(c.started_at, c.created_at)) AS last_run_at
         FROM cycles c
         LEFT JOIN cycle_items ci ON ci.cycle_id = c.id AND ci.deleted_at IS NULL
         LEFT JOIN executions e ON e.cycle_item_id = ci.id AND e.deleted_at IS NULL
         WHERE c.plan_id IS NOT NULL AND c.deleted_at IS NULL
         GROUP BY c.plan_id
       ) runs ON runs.plan_id = p.id
       WHERE p.project_id = $1 AND p.deleted_at IS NULL
       ORDER BY p.created_at DESC`,
      [projectId]
    );
    return res.rows.map((row) => {
      const plan = toCamel(row);
      const { openRuns, ...rest } = plan as Body & { openRuns?: number };
      return PlansCyclesService.withDueState(rest, today, PlansCyclesService.planFinished(Number(plan.runCount) || 0, Number(openRuns) || 0));
    });
  }

  async createPlan(userId: string | null | undefined, projectId: string, body: Body) {
    await this.legacy.requireProjectAccess(this.requireUser(userId), projectId);
    validateBoundedField(body.name, "Plan name", PLAN_NAME_MAX_LENGTH);
    validateBoundedField(body.targetRelease, "Target release", PLAN_TARGET_RELEASE_MAX_LENGTH);
    const today = todayIn(await this.projectTimezone(projectId));
    // Start date is required: when the caller names none it is the day of creation (workspace time).
    const startDate = parseDay(body.startDate, "startDate", "Start date") ?? today;
    assertStartNotInPast(startDate, today);
    const dueDate = parseDay(body.dueDate, "dueDate", "Due date");
    assertDateRange(startDate, dueDate);
    const qaPlanJson = body.qaPlan && typeof body.qaPlan === "object" ? JSON.stringify(body.qaPlan) : null;
    const res = await this.db.query(
      `INSERT INTO plans(project_id, name, description, target_release, owner_id, start_date, due_date, qa_plan)
       VALUES ($1,$2,$3,$4,$5,$6::date,$7::date,$8::jsonb)
       RETURNING *, to_char(start_date, 'YYYY-MM-DD') AS start_date, to_char(due_date, 'YYYY-MM-DD') AS due_date`,
      [projectId, body.name || "Untitled plan", body.description || "", body.targetRelease || null, body.ownerId || null, startDate, dueDate, qaPlanJson]
    );
    return PlansCyclesService.withDueState(toCamel(res.rows[0]), today, false);
  }

  async getPlan(userId: string | null | undefined, planId: string) {
    const projectId = await this.requirePlanAccess(userId, planId);
    const res = await this.db.query(
      "SELECT *, to_char(start_date, 'YYYY-MM-DD') AS start_date, to_char(due_date, 'YYYY-MM-DD') AS due_date FROM plans WHERE id = $1",
      [planId]
    );
    if (!res.rows[0]) throw new NotFoundException({ error: "Plan not found" });
    const runs = await this.db.query<{ run_count: number; open_runs: number }>(
      `SELECT COUNT(*)::int AS run_count, COUNT(*) FILTER (WHERE status <> 'Completed')::int AS open_runs
       FROM cycles WHERE plan_id = $1 AND deleted_at IS NULL`,
      [planId]
    );
    const today = todayIn(await this.projectTimezone(projectId));
    return PlansCyclesService.withDueState(toCamel(res.rows[0]), today, PlansCyclesService.planFinished(runs.rows[0]?.run_count ?? 0, runs.rows[0]?.open_runs ?? 0));
  }

  async updatePlan(userId: string | null | undefined, planId: string, body: Body) {
    const projectId = await this.requirePlanAccess(userId, planId);
    validateBoundedField(body.name, "Plan name", PLAN_NAME_MAX_LENGTH);
    validateBoundedField(body.targetRelease, "Target release", PLAN_TARGET_RELEASE_MAX_LENGTH);
    // Only read the stored dates when the body touches one: the range check needs the other side.
    const touchesDates = body.startDate !== undefined || body.dueDate !== undefined;
    const current = touchesDates
      ? (await this.db.query<{ start_date: string | null; due_date: string | null }>(
        "SELECT to_char(start_date, 'YYYY-MM-DD') AS start_date, to_char(due_date, 'YYYY-MM-DD') AS due_date FROM plans WHERE id = $1",
        [planId]
      )).rows[0]
      : undefined;
    const today = todayIn(await this.projectTimezone(projectId));
    const dates = resolveDateChange(body, { startDate: current?.start_date ?? null, dueDate: current?.due_date ?? null }, today);
    const qaPlanJson =
      body.qaPlan === null
        ? null
        : body.qaPlan && typeof body.qaPlan === "object"
          ? JSON.stringify(body.qaPlan)
          : null;
    const prevPlanRow =
      qaPlanJson !== null
        ? (await this.db.query<{ project_id: string; qa_plan: Record<string, unknown> | null }>(
            "SELECT project_id, qa_plan FROM plans WHERE id = $1",
            [planId]
          )).rows[0]
        : undefined;
    await this.db.query(
      `UPDATE plans SET name=COALESCE($2,name), description=COALESCE($3,description), target_release=COALESCE($4,target_release),
       start_date=COALESCE($5::date,start_date),
       due_date=CASE WHEN $6::boolean THEN NULL ELSE COALESCE($7::date,due_date) END,
       qa_plan=COALESCE($8::jsonb,qa_plan),
       updated_at=now() WHERE id=$1`,
      [planId, body.name || null, body.description || null, body.targetRelease || null, dates.startDate, dates.clearsDueDate, dates.dueDate, qaPlanJson]
    );
    if (qaPlanJson !== null && prevPlanRow?.project_id && this.documentWorkflow.docContentChanged(prevPlanRow.qa_plan, body.qaPlan)) {
      await this.legacy.resetSignatureWorkflowOnEdit(prevPlanRow.project_id, "qa_test_plan", planId);
    }
  }

  async deletePlan(userId: string | null | undefined, planId: string) {
    const uid = this.requireUser(userId);
    await this.requirePlanAccess(userId, planId);
    await this.db.transaction(async (client) => {
      await client.query("UPDATE plan_items SET deleted_at = now(), deleted_by = $2 WHERE plan_id = $1 AND deleted_at IS NULL", [planId, uid]);
      await client.query("UPDATE plans SET deleted_at = now(), deleted_by = $2, updated_at = now() WHERE id = $1 AND deleted_at IS NULL", [planId, uid]);
    });
  }

  async planItems(userId: string | null | undefined, planId: string) {
    await this.requirePlanAccess(userId, planId);
    return this.planItemRows(planId);
  }

  private async planItemRows(planId: string) {
    const res = await this.db.query(
      `SELECT pi.*,
              t.external_id AS tc_external_id, t.title AS tc_title, t.priority AS tc_priority,
              -- A plan item's suite_id is a snapshot of what the plan targeted when it was built, not
              -- a live reference (there is no equivalent of testcases.suite_id here that gets kept in
              -- sync) — so unlike every live-listing site, this one deliberately does NOT filter out
              -- a soft-deleted suite. It's the same "history, not current state" category audit_logs
              -- already is: the name is preserved, with an explicit "(deleted)" marker rather than
              -- silently going stale or blanking to null (Q10 in the Zyra context integrity progress
              -- log's Phase 3/4 decisions).
              (CASE WHEN s.id IS NOT NULL AND s.deleted_at IS NOT NULL THEN s.name || ' (deleted)' ELSE s.name END) AS suite_name,
              lastex.status AS last_status
       FROM plan_items pi
       LEFT JOIN testcases t ON t.id = pi.testcase_id
       LEFT JOIN suites s ON s.id = pi.suite_id
       LEFT JOIN LATERAL (
         SELECT e.status
         FROM cycles c
         JOIN cycle_items ci ON ci.cycle_id = c.id AND ci.testcase_id = pi.testcase_id
         JOIN executions e ON e.cycle_item_id = ci.id AND e.deleted_at IS NULL
         WHERE c.plan_id = pi.plan_id
         ORDER BY e.executed_at DESC NULLS LAST, e.created_at DESC
         LIMIT 1
       ) lastex ON pi.testcase_id IS NOT NULL
       WHERE pi.plan_id = $1 AND pi.deleted_at IS NULL
       ORDER BY pi.position, pi.created_at`,
      [planId]
    );
    return res.rows.map(toCamel);
  }

  async addPlanItem(userId: string | null | undefined, planId: string, body: Body) {
    await this.requirePlanAccess(userId, planId);
    const res = await this.db.query(
      "INSERT INTO plan_items (plan_id, suite_id, testcase_id, position) VALUES ($1,$2,$3,$4) RETURNING *",
      [planId, body.suiteId || null, body.testcaseId || null, body.position || 0]
    );
    return toCamel(res.rows[0]);
  }

  async deletePlanItem(userId: string | null | undefined, planId: string, itemId: string) {
    const uid = this.requireUser(userId);
    await this.requirePlanItemAccess(userId, planId, itemId);
    await this.db.query("UPDATE plan_items SET deleted_at = now(), deleted_by = $2 WHERE id = $1 AND deleted_at IS NULL", [itemId, uid]);
  }

  async planRuns(userId: string | null | undefined, planId: string) {
    await this.requirePlanAccess(userId, planId);
    return this.planRunRows(planId);
  }

  private async planRunRows(planId: string) {
    const res = await this.db.query(
      // Counted exactly like listCycles, so one run cannot report a different case count on the plan
      // screen than on the runs screen it links to.
      `SELECT c.*, to_char(c.start_date, 'YYYY-MM-DD') AS start_date, to_char(c.due_date, 'YYYY-MM-DD') AS due_date,
              ${PlansCyclesService.EXECUTION_BUCKET_COUNTS}
       FROM cycles c
       LEFT JOIN cycle_items ci ON ci.cycle_id = c.id AND ci.deleted_at IS NULL
       LEFT JOIN executions e ON e.cycle_item_id = ci.id AND e.deleted_at IS NULL
       WHERE c.plan_id = $1 AND c.deleted_at IS NULL
       GROUP BY c.id
       ORDER BY c.created_at DESC`,
      [planId]
    );
    if (!res.rows.length) return [];
    const today = todayIn(await this.projectTimezone(res.rows[0].project_id));
    return res.rows.map((row) => PlansCyclesService.withDueState(toCamel(row), today, row.status === "Completed"));
  }

  async planProgress(userId: string | null | undefined, planId: string) {
    await this.requirePlanAccess(userId, planId);
    return this.planProgressRollup(planId);
  }

  private async planProgressRollup(planId: string) {
    const res = await this.db.query<{
      run_count: number;
      total_cases: number;
      passed: number;
      failed: number;
      blocked: number;
      skipped: number;
      untested: number;
    }>(
      // The plan header is the sum of the rows planRunRows returns, counted the same way, so the
      // tiles always add up to total_cases and always agree with the runs listed beneath them.
      `SELECT COUNT(DISTINCT c.id)::int AS run_count,
              ${PlansCyclesService.EXECUTION_BUCKET_COUNTS}
       FROM cycles c
       LEFT JOIN cycle_items ci ON ci.cycle_id = c.id AND ci.deleted_at IS NULL
       LEFT JOIN executions e ON e.cycle_item_id = ci.id AND e.deleted_at IS NULL
       WHERE c.plan_id = $1 AND c.deleted_at IS NULL`,
      [planId]
    );
    const row = res.rows[0] ?? {
      run_count: 0,
      total_cases: 0,
      passed: 0,
      failed: 0,
      blocked: 0,
      skipped: 0,
      untested: 0
    };
    const totalCases = Number(row.total_cases) || 0;
    const passed = Number(row.passed) || 0;
    const failed = Number(row.failed) || 0;
    const blocked = Number(row.blocked) || 0;
    const skipped = Number(row.skipped) || 0;
    const untested = Number(row.untested) || 0;
    const metrics = PlansCyclesService.computeExecutionMetrics({ passed, failed, blocked, skipped, totalCases });
    return {
      runCount: Number(row.run_count) || 0,
      totalCases,
      passed,
      failed,
      blocked,
      skipped,
      untested,
      executed: metrics.executed,
      passRate: metrics.passRate,
      completionPercent: metrics.executionProgress
    };
  }

  /** toCamel, plus the BIGINT run times as numbers: node-pg returns int8 as a string, and the API promises numbers. */
  private static cycleRow(row: QueryResultRow): Body {
    const out = toCamel(row);
    for (const key of ["timeSpentMs", "elapsedMs"]) if (out[key] != null) out[key] = Number(out[key]);
    return out;
  }

  async listCyclesForUser(userId: string | null | undefined, projectId: string, opts: { limit?: number } = {}) {
    await this.legacy.requireProjectAccess(this.requireUser(userId), projectId);
    return this.listCycles(projectId, opts);
  }

  /**
   * `limit` returns only the newest N runs. The project home shows four, but the counts below come from
   * every execution of every run listed, so asking for all of them meant reading all ~700k executions of
   * a large project to draw four cards. With a limit the newest runs are picked first and only theirs
   * are counted. Without one the answer is unchanged.
   */
  async listCycles(projectId: string, opts: { limit?: number } = {}) {
    const limit = Number.isFinite(opts.limit) && Number(opts.limit) > 0 ? Math.min(Math.trunc(Number(opts.limit)), 500) : null;
    const res = await this.db.heavyQuery(
      // Counted off the live execution rows, matching executions() exactly, so the number shown
      // on the run card can never disagree with the number of rows the run's own table renders.
      // Counting cycle_items instead let anything without a live execution inflate the card.
      `${limit ? "WITH recent AS (SELECT id FROM cycles WHERE project_id = $1 AND deleted_at IS NULL ORDER BY created_at DESC, id DESC LIMIT $2)" : ""}
       SELECT c.*, to_char(c.start_date, 'YYYY-MM-DD') AS start_date, to_char(c.due_date, 'YYYY-MM-DD') AS due_date,
              ${PlansCyclesService.EXECUTION_BUCKET_COUNTS}
       FROM cycles c
       ${limit ? "JOIN recent r ON r.id = c.id" : ""}
       LEFT JOIN cycle_items ci ON ci.cycle_id = c.id AND ci.deleted_at IS NULL
       LEFT JOIN executions e ON e.cycle_item_id = ci.id AND e.deleted_at IS NULL
       ${limit ? "" : "WHERE c.project_id = $1 AND c.deleted_at IS NULL"}
       GROUP BY c.id
       ORDER BY c.created_at DESC, c.id DESC`,
      limit ? [projectId, limit] : [projectId]
    );
    const today = todayIn(await this.projectTimezone(projectId));
    return res.rows.map((row) => PlansCyclesService.withDueState(PlansCyclesService.cycleRow(row), today, row.status === "Completed"));
  }

  async createCycleForUser(userId: string | null | undefined, projectId: string, body: Body) {
    await this.legacy.requireProjectAccess(this.requireUser(userId), projectId);
    return this.createCycle(projectId, body);
  }

  /**
   * The insert itself, without a caller check.
   *
   * Kept unguarded for the MCP tool, whose API token is already bound to one project. Route traffic
   * goes through createCycleForUser.
   */
  async createCycle(projectId: string, body: Body) {
    validateBoundedField(body.name, "Test run name", CYCLE_NAME_MAX_LENGTH);
    validateBoundedField(body.environment, "Environment", CYCLE_LABEL_MAX_LENGTH);
    validateBoundedField(body.buildVersion, "Build version", CYCLE_LABEL_MAX_LENGTH);
    validateBoundedField(body.releaseName, "Release name", CYCLE_LABEL_MAX_LENGTH);
    const today = todayIn(await this.projectTimezone(projectId));
    // Start date is required: when the caller names none it is the day of creation (workspace time).
    const startDate = parseDay(body.startDate, "startDate", "Start date") ?? today;
    assertStartNotInPast(startDate, today);
    const dueDate = parseDay(body.dueDate, "dueDate", "Due date");
    assertDateRange(startDate, dueDate);
    const res = await this.db.query(
      `INSERT INTO cycles(project_id, plan_id, name, description, environment, build_version, release_name, owner_id, start_date, due_date)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::date,$10::date)
       RETURNING *, to_char(start_date, 'YYYY-MM-DD') AS start_date, to_char(due_date, 'YYYY-MM-DD') AS due_date`,
      [
        projectId,
        body.planId || null,
        body.name || "Untitled cycle",
        body.description || "",
        body.environment || null,
        body.buildVersion || null,
        body.releaseName || null,
        body.ownerId || null,
        startDate,
        dueDate
      ]
    );
    return PlansCyclesService.withDueState(toCamel(res.rows[0]), today, false);
  }

  /**
   * Resolves a run and confirms the caller may reach the project it belongs to.
   *
   * /api/cycles/* is addressed by cycle id with no project in the URL, so every handler here has to
   * resolve the project itself. They did not: getCycle, updateCycle, deleteCycle, executions,
   * shareCycle and the cycle_items routes took no caller at all, which the comment above
   * exportCycleExecutions already recorded as an open gap. A run carries case titles, actual results
   * and linked defect keys, DELETE removes it outright, and share mints a public URL to it.
   */
  /** requireCycleAccess for controller-level guards that have no service call to hang it off. */
  async requireCycleAccessForUser(userId: string | null | undefined, cycleId: string): Promise<string> {
    return this.requireCycleAccess(userId, cycleId);
  }

  private async requireCycleAccess(userId: string | null | undefined, cycleId: string): Promise<string> {
    const uid = this.requireUser(userId);
    // Same answer for a malformed id as for one that doesn't exist — see requireProjectAccess.
    if (!isUuid(cycleId)) throw new NotFoundException({ error: "Cycle not found" });
    // deleted_at IS NULL: a soft-deleted run must behave like it no longer exists for every caller
    // that resolves it through here — getCycle, updateCycle, deleteCycle, shareCycle, the
    // cycle_items routes and executionsForUser all funnel through this one check (hard-delete
    // remediation Phase 1, see progress log).
    const res = await this.db.query<{ project_id: string }>(
      "SELECT project_id FROM cycles WHERE id = $1 AND deleted_at IS NULL",
      [cycleId]
    );
    if (!res.rows[0]) throw new NotFoundException({ error: "Cycle not found" });
    await this.legacy.requireProjectAccess(uid, res.rows[0].project_id);
    return res.rows[0].project_id;
  }

  async getCycle(cycleId: string, userId?: string | null) {
    const projectId = await this.requireCycleAccess(userId, cycleId);
    const res = await this.db.query(
      "SELECT *, to_char(start_date, 'YYYY-MM-DD') AS start_date, to_char(due_date, 'YYYY-MM-DD') AS due_date FROM cycles WHERE id = $1 AND deleted_at IS NULL",
      [cycleId]
    );
    if (!res.rows[0]) throw new NotFoundException({ error: "Cycle not found" });
    const today = todayIn(await this.projectTimezone(projectId));
    return PlansCyclesService.withDueState(PlansCyclesService.cycleRow(res.rows[0]), today, res.rows[0].status === "Completed");
  }

  async shareCycle(cycleId: string, userId: string | null | undefined, body: Body) {
    await this.requireCycleAccess(userId, cycleId);
    const enabled = body.enabled !== false;
    const existing = await this.db.query(
      "SELECT id, share_token FROM cycles WHERE id = $1 AND deleted_at IS NULL",
      [cycleId]
    );
    if (!existing.rows[0]) throw new NotFoundException({ error: "Cycle not found" });
    const shareToken = existing.rows[0].share_token || randomBytes(24).toString("hex");
    const res = await this.db.query(
      "UPDATE cycles SET share_enabled = $2, share_token = $3, updated_at = now() WHERE id = $1 AND deleted_at IS NULL RETURNING share_enabled, share_token",
      [cycleId, enabled, shareToken]
    );
    return {
      shareEnabled: Boolean(res.rows[0]?.share_enabled),
      shareToken: res.rows[0]?.share_token || null
    };
  }

  async publicCycle(token: string) {
    // deleted_at IS NULL: a soft-deleted run's public share link must go dead, not keep resolving
    // to a "deleted" run forever (hard-delete remediation Phase 1).
    const res = await this.db.query(
      "SELECT * FROM cycles WHERE share_token = $1 AND share_enabled = true AND deleted_at IS NULL",
      [token]
    );
    if (!res.rows[0]) throw new NotFoundException({ error: "Shared run not found" });
    return toCamel(res.rows[0]);
  }

  /**
   * The rows behind a public share link.
   *
   * Deliberately NOT this.executions(): that projection carries the full test case body — steps,
   * preconditions, postconditions, test data, description — plus the tester's actual_result, the
   * assignee, and the linked defect key and URL. A share link is unauthenticated by design and gets
   * forwarded into tickets and chats, so everything it returns should be treated as published.
   *
   * The columns below are exactly the six the share page renders (app/share/[token]/page.tsx): the
   * status badge, the external id, the title, the priority and the type. Anything a future column
   * needs has to be added here on purpose, which is the point — the previous shape leaked by default.
   */
  async publicCycleExecutions(token: string) {
    // deleted_at IS NULL: same as publicCycle above — a soft-deleted run's share link must go dead.
    const run = await this.db.query(
      "SELECT id FROM cycles WHERE share_token = $1 AND share_enabled = true AND deleted_at IS NULL",
      [token]
    );
    if (!run.rows[0]) throw new NotFoundException({ error: "Shared run not found" });
    const res = await this.db.query(
      `SELECT e.id, e.status,
              COALESCE(NULLIF(ci.snapshot_title, ''), NULLIF(t.title, ''), 'Untitled test case') AS title,
              COALESCE(ci.snapshot_external_id, t.external_id) AS external_id,
              COALESCE(ci.snapshot_priority, t.priority) AS priority,
              COALESCE(ci.snapshot_type, t.type) AS type
       FROM cycle_items ci JOIN executions e ON e.cycle_item_id = ci.id
       LEFT JOIN testcases t ON t.id = ci.testcase_id AND t.deleted_at IS NULL
       WHERE ci.cycle_id = $1 AND ci.deleted_at IS NULL AND e.deleted_at IS NULL
       ORDER BY ci.position, ci.created_at`,
      [run.rows[0].id]
    );
    return res.rows.map(toCamel);
  }

  /**
   * "Test run [Run] has started / has been completed / has been reopened" — the Start Execution,
   * Mark Completed and Reopen buttons, all of which are one call here with a new `status`.
   *   Planning → In Progress     started
   *   → Completed                completed (the explicit button; a run can sit at 100% executed
   *                              without being completed)
   *   Completed → In Progress    reopened
   * Told: the run's assigned users (anyone with a case in it assigned to them) — plus, for completed
   * and reopened, the run's owner. Never the person who pressed the button. A save that does not
   * change the status says nothing.
   */
  private async notifyRunLifecycle(
    cycleId: string,
    projectId: string,
    actorId: string | null,
    before: { status: string | null; name: string; external_id: string | null; owner_id: string | null },
    nextStatus: string
  ): Promise<void> {
    try {
      const was = before.status ?? "Planning";
      let event: "started" | "completed" | "reopened" | null = null;
      if (nextStatus === "Completed" && was !== "Completed") event = "completed";
      else if (nextStatus === "In Progress" && was === "Completed") event = "reopened";
      else if (nextStatus === "In Progress" && was !== "In Progress") event = "started";
      if (!event) return;
      const assigned = await this.db.query<{ assignee_id: string }>(
        `SELECT DISTINCT e.assignee_id FROM executions e
         JOIN cycle_items ci ON ci.id = e.cycle_item_id
         WHERE ci.cycle_id = $1 AND e.assignee_id IS NOT NULL AND e.deleted_at IS NULL AND ci.deleted_at IS NULL`,
        [cycleId]
      );
      const recipients: Array<string | null> = assigned.rows.map((r) => r.assignee_id);
      if (event !== "started") recipients.push(before.owner_id);
      const run = runLabel(before.name, before.external_id);
      await this.legacy.notifyUsers(recipients, {
        type: event === "started" ? "test_run_started" : event === "completed" ? "test_run_completed" : "test_run_reopened",
        title:
          event === "started"
            ? notificationMessages.testRunStarted(run)
            : event === "completed"
              ? notificationMessages.testRunCompleted(run)
              : notificationMessages.testRunReopened(run),
        link: notificationLinks.testRun(projectId, cycleId),
        actorId,
        memberOf: { projectId }
      });
    } catch (err) {
      this.logger.error(`Test run notification failed — ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  async updateCycle(cycleId: string, userId: string | null | undefined, body: Body) {
    const projectId = await this.requireCycleAccess(userId, cycleId);
    validateBoundedField(body.name, "Test run name", CYCLE_NAME_MAX_LENGTH);
    validateBoundedField(body.environment, "Environment", CYCLE_LABEL_MAX_LENGTH);
    validateBoundedField(body.buildVersion, "Build version", CYCLE_LABEL_MAX_LENGTH);
    validateBoundedField(body.releaseName, "Release name", CYCLE_LABEL_MAX_LENGTH);
    /*
     * Basecamp 10221952787 ("[Test Run] history not showing when test was run").
     *
     * `cycles.started_at` and `cycles.ended_at` have existed since the first migration and were
     * never written by ANY code path — only read. The runs list renders a clock reading
     * formatDuration(startedAt, endedAt), so every run in the product showed "—", including
     * completed ones with results on screen. Nothing was broken in the UI; there was simply no data
     * that could ever arrive.
     *
     * They are stamped from the status transition, which is what the Start and Mark Completed
     * buttons drive:
     *   → In Progress  starts the clock (first time only) and reopens a run that had finished
     *   → Completed    stops it, and back-fills a start for a run taken straight to Completed,
     *                  so a duration is never computed from a null start
     *   → Planning     leaves the original start alone but clears the end: it is not finished
     */
    const status = typeof body.status === "string" ? body.status : null;
    // Only read the stored dates when the body touches one: the range check needs the other side.
    const touchesDates = body.startDate !== undefined || body.dueDate !== undefined;
    const currentDates = touchesDates
      ? (await this.db.query<{ start_date: string | null; due_date: string | null }>(
        "SELECT to_char(start_date, 'YYYY-MM-DD') AS start_date, to_char(due_date, 'YYYY-MM-DD') AS due_date FROM cycles WHERE id = $1",
        [cycleId]
      )).rows[0]
      : undefined;
    const dates = resolveDateChange(
      body,
      { startDate: currentDates?.start_date ?? null, dueDate: currentDates?.due_date ?? null },
      todayIn(await this.projectTimezone(projectId))
    );
    // A run with no cases has nothing to execute or complete; the UI disables both buttons, and
    // this keeps the API from being a way around it.
    if (status === "In Progress" || status === "Completed") {
      const items = await this.db.query(
        "SELECT 1 FROM cycle_items WHERE cycle_id = $1 AND deleted_at IS NULL LIMIT 1",
        [cycleId]
      );
      if (!items.rows[0]) {
        throw new BadRequestException({ error: "Add at least one test case before starting or completing a run" });
      }
    }
    // What the run was before this save, so the status transition can be told after it.
    const beforeRun = status
      ? (await this.db.query<{ status: string | null; name: string; external_id: string | null; owner_id: string | null }>(
        "SELECT status, name, external_id, owner_id FROM cycles WHERE id = $1",
        [cycleId]
      )).rows[0]
      : undefined;
    await this.db.query(
      `UPDATE cycles SET name=COALESCE($2,name), description=COALESCE($3,description),
       environment=COALESCE($4,environment), build_version=COALESCE($5,build_version),
       release_name=COALESCE($6,release_name),
       plan_id=CASE WHEN $7::boolean THEN NULL WHEN $8::uuid IS NOT NULL THEN $8::uuid ELSE plan_id END,
       status=COALESCE($9,status),
       started_at=CASE WHEN $9 IN ('In Progress', 'Completed') THEN COALESCE(started_at, now()) ELSE started_at END,
       ended_at=CASE WHEN $9 = 'Completed' THEN now() WHEN $9 IN ('In Progress', 'Planning') THEN NULL ELSE ended_at END,
       start_date=COALESCE($10::date,start_date),
       due_date=CASE WHEN $11::boolean THEN NULL ELSE COALESCE($12::date,due_date) END,
       updated_at=now() WHERE id=$1`,
      [
        cycleId,
        body.name || null,
        body.description || null,
        body.environment || null,
        body.buildVersion || null,
        body.releaseName || null,
        body.clearPlan === true,
        body.planId || null,
        status,
        dates.startDate,
        dates.clearsDueDate,
        dates.dueDate
      ]
    );
    if (beforeRun && status) await this.notifyRunLifecycle(cycleId, projectId, userId ?? null, beforeRun, status);
  }

  /**
   * Soft-deletes the run and every cycle_item/execution in it, in one transaction.
   *
   * Used to be `DELETE FROM cycles WHERE id = $1`, which — combined with cycle_items.cycle_id and
   * executions.cycle_item_id both being ON DELETE CASCADE (V3) — silently hard-deleted every
   * execution in the run, bypassing executions.deleted_at (V60) entirely. See hard-delete
   * remediation Phase 1 in the progress log.
   *
   * No advisory lock, unlike deleteSuite: there is no recursive-subtree read whose snapshot can go
   * stale mid-transaction. The three UPDATEs below all filter `deleted_at IS NULL`, so a concurrent
   * duplicate call (or a caller racing requireCycleAccess's read) just updates zero rows once the
   * first commits — the same idempotent-no-op shape today's DELETE of zero rows already had.
   */
  async deleteCycle(cycleId: string, userId?: string | null) {
    const uid = this.requireUser(userId);
    await this.requireCycleAccess(userId, cycleId);
    await this.db.transaction(async (client) => {
      const cycleRes = await client.query(
        "UPDATE cycles SET deleted_at = now(), deleted_by = $2, updated_at = now() WHERE id = $1 AND deleted_at IS NULL",
        [cycleId, uid]
      );
      // Lost a race with a concurrent delete of the same cycle between requireCycleAccess's read
      // and this transaction's write — nothing left to cascade the soft-delete into.
      if (!cycleRes.rowCount) return;
      const itemsRes = await client.query<{ id: string }>(
        "UPDATE cycle_items SET deleted_at = now(), deleted_by = $2 WHERE cycle_id = $1 AND deleted_at IS NULL RETURNING id",
        [cycleId, uid]
      );
      if (!itemsRes.rows.length) return;
      await client.query(
        "UPDATE executions SET deleted_at = now(), deleted_by = $2 WHERE cycle_item_id = ANY($1::uuid[]) AND deleted_at IS NULL",
        [itemsRes.rows.map((row) => row.id), uid]
      );
    });
  }

  /**
   * Adds a selection of test cases to a run, as one statement.
   *
   * This used to loop over the selection and issue three sequential round trips per case — read the
   * title, insert the cycle_item, insert its execution. The UI sends the whole selection in a single
   * POST, so "select all" on a project with a couple of thousand cases became several thousand
   * serialized queries and ran for minutes; in production Cloudflare gave up at its 100s proxy limit
   * and the browser saw a 524.
   *
   * The timeout was the visible half. The loop also committed one case at a time, so a request that
   * died partway left the cases it had already written behind — a run holding an arbitrary prefix of
   * the selection, with nothing to say where it stopped. Doing the whole thing in one statement makes
   * it atomic: the run either gains the full selection or none of it.
   */
  private static readonly ADD_CASES_CHUNK_SIZE = 500;
  private static readonly EXECUTIONS_DEFAULT_LIMIT = 100;
  private static readonly EXECUTIONS_MAX_LIMIT = 500;

  async addCycleTestCases(cycleId: string, userId: string | null | undefined, body: Body) {
    const projectId = await this.requireCycleAccess(userId, cycleId);

    // Filter-based server-side "Select all -> add to run" path: avoids sending thousands of UUIDs
    // over HTTP when adding all matching test cases from a large repository.
    if (body.addAllMatching === true) {
      const filters = (body.filters && typeof body.filters === "object" ? body.filters : {}) as Body;
      const whereParts = [
        "t.project_id = $2",
        "t.deleted_at IS NULL",
        PlansCyclesService.countedTestcase("t")
      ];
      const params: unknown[] = [cycleId, projectId];

      if (filters.suiteId && filters.suiteId !== "all") {
        if (filters.suiteId === "none") {
          whereParts.push("t.suite_id IS NULL");
        } else if (isUuid(filters.suiteId)) {
          params.push(String(filters.suiteId));
          whereParts.push(`t.suite_id = $${params.length}`);
        }
      }
      if (filters.status && filters.status !== "all") {
        params.push(String(filters.status));
        whereParts.push(`t.status = $${params.length}`);
      }
      if (filters.priority && filters.priority !== "all") {
        params.push(String(filters.priority));
        whereParts.push(`t.priority = $${params.length}`);
      }
      if (filters.type && filters.type !== "all") {
        params.push(String(filters.type));
        whereParts.push(`t.type = $${params.length}`);
      }
      if (typeof filters.search === "string" && filters.search.trim()) {
        params.push(`%${filters.search.trim()}%`);
        whereParts.push(`(t.title ILIKE $${params.length} OR t.external_id ILIKE $${params.length})`);
      }

      const whereSql = whereParts.join(" AND ");
      const countRes = await this.db.query<{ total: number }>(
        `SELECT COUNT(*)::int AS total FROM testcases t WHERE ${whereSql.replace(/\$2\b/g, "$1")}`,
        params.slice(1)
      );
      const requested = countRes.rows[0]?.total ?? 0;
      if (requested === 0) return { requested: 0, added: 0, skipped: 0 };

      const res = await this.db.query<{ id: string }>(
        `WITH matched AS (
           SELECT t.*, ROW_NUMBER() OVER (ORDER BY t.created_at ASC, t.id ASC) AS ord
             FROM testcases t
            WHERE ${whereSql}
         ),
         base AS (
           SELECT COALESCE(MAX(position), 0) AS pos FROM cycle_items WHERE cycle_id = $1
         ),
         ins AS (
           INSERT INTO cycle_items (
             cycle_id, testcase_id, snapshot_title, position,
             snapshot_external_id, snapshot_priority, snapshot_type, snapshot_suite_id,
             snapshot_description, snapshot_preconditions, snapshot_postconditions, snapshot_steps,
             snapshot_test_data, snapshot_automation_status, snapshot_automation_tags
           )
           SELECT $1, m.id, m.title, base.pos + m.ord,
                  m.external_id, m.priority, m.type, m.suite_id,
                  m.description, m.preconditions, m.postconditions, m.steps,
                  m.test_data, m.automation_status, m.automation_tags
             FROM matched m
             CROSS JOIN base
            WHERE EXISTS (SELECT 1 FROM cycles c WHERE c.id = $1 AND c.deleted_at IS NULL)
           ON CONFLICT (cycle_id, testcase_id) WHERE deleted_at IS NULL DO NOTHING
           RETURNING id
         )
         INSERT INTO executions (cycle_item_id)
         SELECT id FROM ins
         ON CONFLICT (cycle_item_id) DO NOTHING
         RETURNING id`,
        params
      );
      return { requested, added: res.rows.length, skipped: requested - res.rows.length };
    }

    const raw = body.testcaseIds || (body.testcaseId ? [body.testcaseId] : []);

    // Malformed ids used to reach Postgres as `WHERE id = $1` against a uuid column and fail the
    // request with a driver error; unknown ones were skipped. Both are dropped here so a single bad
    // id in a large selection cannot 500 the whole add, and `= ANY($2::uuid[])` never sees a value
    // it cannot cast.
    // `requested` is the raw selection size, so added + skipped always accounts for every id the
    // caller sent — including duplicates and ids dropped as malformed below.
    const requested = normalizeJsonArray(raw).length;
    const ids = [...new Set(normalizeJsonArray(raw).map((id) => String(id)).filter((id) => isUuid(id)))];
    if (!ids.length) return { requested, added: 0, skipped: requested };

    // Process in chunks inside one transaction so large selections (thousands of IDs) stay well
    // within parameter and statement limits while remaining atomic.
    let totalAdded = 0;
    await this.db.transaction(async (client) => {
      for (let i = 0; i < ids.length; i += PlansCyclesService.ADD_CASES_CHUNK_SIZE) {
        const chunk = ids.slice(i, i + PlansCyclesService.ADD_CASES_CHUNK_SIZE);
        const res = await client.query<{ id: string }>(
          `WITH input AS (
             SELECT id, ord FROM unnest($2::uuid[]) WITH ORDINALITY AS u(id, ord)
           ),
           base AS (
             SELECT COALESCE(MAX(position), 0) AS pos FROM cycle_items WHERE cycle_id = $1
           ),
           ins AS (
             INSERT INTO cycle_items (
               cycle_id, testcase_id, snapshot_title, position,
               snapshot_external_id, snapshot_priority, snapshot_type, snapshot_suite_id,
               snapshot_description, snapshot_preconditions, snapshot_postconditions, snapshot_steps,
               snapshot_test_data, snapshot_automation_status, snapshot_automation_tags
             )
             SELECT $1, t.id, t.title, base.pos + i.ord,
                    t.external_id, t.priority, t.type, t.suite_id,
                    t.description, t.preconditions, t.postconditions, t.steps,
                    t.test_data, t.automation_status, t.automation_tags
               FROM input i
               JOIN testcases t ON t.id = i.id AND t.deleted_at IS NULL AND t.project_id = $3
               CROSS JOIN base
              WHERE EXISTS (SELECT 1 FROM cycles c WHERE c.id = $1 AND c.deleted_at IS NULL)
             ON CONFLICT (cycle_id, testcase_id) WHERE deleted_at IS NULL DO NOTHING
             RETURNING id
           )
           INSERT INTO executions (cycle_item_id)
           SELECT id FROM ins
           ON CONFLICT (cycle_item_id) DO NOTHING
           RETURNING id`,
          [cycleId, chunk, projectId]
        );
        totalAdded += res.rows.length;
      }
    });

    return { requested, added: totalAdded, skipped: requested - totalAdded };
  }

  /**
   * Soft-deletes a single cycle_item and its execution, in one transaction.
   *
   * Used to be `DELETE FROM cycle_items WHERE cycle_id = $1 AND testcase_id = $2`, which cascaded
   * into a hard `DELETE FROM executions` (V3's ON DELETE CASCADE), bypassing executions.deleted_at
   * the same way deleteCycle did. See hard-delete remediation Phase 1 in the progress log.
   */
  async removeCycleTestCase(cycleId: string, userId: string | null | undefined, testcaseId: string) {
    const uid = this.requireUser(userId);
    await this.requireCycleAccess(userId, cycleId);
    if (!isUuid(testcaseId)) throw new NotFoundException({ error: "Test case not found" });
    await this.db.transaction(async (client) => {
      const itemRes = await client.query<{ id: string }>(
        `UPDATE cycle_items SET deleted_at = now(), deleted_by = $3
         WHERE cycle_id = $1 AND testcase_id = $2 AND deleted_at IS NULL
         RETURNING id`,
        [cycleId, testcaseId, uid]
      );
      // Already removed (or never in the run) — idempotent no-op, same as today's DELETE of 0 rows.
      if (!itemRes.rows.length) return;
      await client.query(
        "UPDATE executions SET deleted_at = now(), deleted_by = $2 WHERE cycle_item_id = ANY($1::uuid[]) AND deleted_at IS NULL",
        [itemRes.rows.map((row) => row.id), uid]
      );
    });
  }

  /**
   * Soft-deletes a bulk selection of cycle_items and their executions, in one transaction.
   *
   * Used to be a single `DELETE FROM cycle_items WHERE cycle_id = $1 AND testcase_id = ANY($2)`,
   * cascading into a hard delete of every execution in the selection. See hard-delete remediation
   * Phase 1 in the progress log.
   */
  async removeCycleTestCases(cycleId: string, userId: string | null | undefined, body: Body) {
    // Guarded like every other /api/cycles/* route and like removeCycleTestCase above: without a
    // caller check a cycle id alone was enough to strip cases out of any workspace's run.
    const uid = this.requireUser(userId);
    await this.requireCycleAccess(userId, cycleId);
    const raw = body.testcaseIds || (body.testcaseId ? [body.testcaseId] : []);
    const requested = normalizeJsonArray(raw).length;
    // isUuid before the query, not after: a malformed id reaching `= ANY($2::uuid[])` fails the whole
    // request with a driver error, so one bad id in a large selection would 500 the entire remove.
    const ids = [...new Set(normalizeJsonArray(raw).map((id) => String(id)).filter((id) => isUuid(id)))];
    if (!ids.length) return { requested, removed: 0 };
    let removed = 0;
    // Single statement for the whole selection — the alternative users were left with was one
    // UPDATE per case (or dropping the entire run). executions are soft-deleted in a second
    // statement scoped to exactly the cycle_items this one just touched.
    await this.db.transaction(async (client) => {
      const itemsRes = await client.query<{ id: string }>(
        `UPDATE cycle_items SET deleted_at = now(), deleted_by = $3
         WHERE cycle_id = $1 AND testcase_id = ANY($2::uuid[]) AND deleted_at IS NULL
         RETURNING id`,
        [cycleId, ids, uid]
      );
      removed = itemsRes.rows.length;
      if (!removed) return;
      await client.query(
        "UPDATE executions SET deleted_at = now(), deleted_by = $2 WHERE cycle_item_id = ANY($1::uuid[]) AND deleted_at IS NULL",
        [itemsRes.rows.map((row) => row.id), uid]
      );
    });
    return { requested, removed };
  }

  /** Reorders cycle_items positions within a test run based on the caller-supplied cycleItemIds order. */
  async reorderCycleItems(cycleId: string, userId: string | null | undefined, body: Body) {
    await this.requireCycleAccess(userId, cycleId);
    const ids = [...new Set(normalizeJsonArray(body.cycleItemIds).map((id) => String(id)).filter((id) => isUuid(id)))];
    if (!ids.length) return { ok: true, updated: 0 };

    const res = await this.db.query(
      `UPDATE cycle_items ci
       SET position = u.ord::int
       FROM unnest($2::uuid[]) WITH ORDINALITY AS u(id, ord)
       WHERE ci.id = u.id AND ci.cycle_id = $1 AND ci.deleted_at IS NULL`,
      [cycleId, ids]
    );
    return { ok: true, updated: res.rowCount ?? 0 };
  }

  /** The guarded entry point for GET /api/cycles/:cycleId/executions. */
  async executionsForUser(cycleId: string, userId: string | null | undefined, query: Body = {}) {
    await this.requireCycleAccess(userId, cycleId);
    return this.executions(cycleId, query);
  }

  private static encodeExecutionCursor(position: number, createdAt: string | Date, cycleItemId: string): string {
    const iso = createdAt instanceof Date ? createdAt.toISOString() : new Date(createdAt).toISOString();
    return Buffer.from(JSON.stringify({ p: position, c: iso, id: cycleItemId }), "utf8").toString("base64url");
  }

  private static decodeExecutionCursor(raw: string): { position: number; createdAt: string; id: string } {
    try {
      const parsed = JSON.parse(Buffer.from(raw, "base64url").toString("utf8"));
      if (
        !parsed ||
        typeof parsed.p !== "number" ||
        !Number.isInteger(parsed.p) ||
        typeof parsed.c !== "string" ||
        Number.isNaN(Date.parse(parsed.c)) ||
        typeof parsed.id !== "string" ||
        !isUuid(parsed.id)
      ) {
        throw new Error("bad cursor shape");
      }
      return { position: parsed.p, createdAt: parsed.c, id: parsed.id };
    } catch {
      throw new BadRequestException({ error: "Invalid cursor" });
    }
  }

  private static mapExecutionRow(row: Body): Body {
    const copy = { ...row };
    delete copy._cursor_position;
    delete copy._cursor_created_at;
    return toCamel(copy);
  }

  /**
   * The rows themselves, without a caller check.
   *
   * Supports keyset pagination via `cursor` (recommended for large runs, O(1) seek with no OFFSET)
   * and offset pagination via `page`/`limit`/`offset`/`paginated=true`. When none are supplied,
   * returns the full `ExecutionItem[]` array for backwards compatibility with exports and existing callers.
   */
  async executions(cycleId: string): Promise<Body[]>;
  async executions(
    cycleId: string,
    query: Body
  ): Promise<Body[] | { list: Body[]; total?: number; page?: number; limit: number; totalPages?: number; hasMore: boolean; nextCursor: string | null }>;
  async executions(
    cycleId: string,
    query: Body = {}
  ): Promise<Body[] | { list: Body[]; total?: number; page?: number; limit: number; totalPages?: number; hasMore: boolean; nextCursor: string | null }> {
    const cursorRaw = typeof query.cursor === "string" && query.cursor.trim() ? query.cursor.trim() : null;
    const isPaginated =
      cursorRaw !== null ||
      query.page !== undefined ||
      query.limit !== undefined ||
      query.offset !== undefined ||
      query.paginated === "true" ||
      query.paginated === true;

    const whereParts = ["ci.cycle_id = $1", "ci.deleted_at IS NULL", "e.deleted_at IS NULL"];
    const values: unknown[] = [cycleId];

    if (typeof query.status === "string" && query.status.trim() && query.status !== "all") {
      values.push(query.status.trim());
      whereParts.push(`e.status = $${values.length}`);
    }
    if (typeof query.search === "string" && query.search.trim()) {
      values.push(`%${query.search.trim()}%`);
      whereParts.push(
        `(COALESCE(NULLIF(ci.snapshot_title, ''), t.title, '') ILIKE $${values.length} OR COALESCE(ci.snapshot_external_id, t.external_id, '') ILIKE $${values.length})`
      );
    }

    const baseSelectCols = `SELECT e.id, e.status, e.assignee_id, e.actual_result, e.executed_at, e.defect_key, e.defect_url,
              e.duration_ms, e.retry_count, e.error_message, e.error_stack, e.reported_by, e.step_results, e.history,
              ci.id AS cycle_item_id, ci.testcase_id, ci.snapshot_title,
              ci.position AS _cursor_position, ci.created_at AS _cursor_created_at,
              COALESCE(NULLIF(ci.snapshot_title, ''), NULLIF(t.title, ''), 'Untitled test case') AS title,
              COALESCE(ci.snapshot_external_id, t.external_id) AS external_id,
              COALESCE(ci.snapshot_priority, t.priority) AS priority,
              COALESCE(ci.snapshot_type, t.type) AS type,
              COALESCE(ci.snapshot_suite_id, t.suite_id) AS suite_id,
              COALESCE(ci.snapshot_description, t.description) AS description,
              COALESCE(ci.snapshot_preconditions, t.preconditions) AS preconditions,
              COALESCE(ci.snapshot_postconditions, t.postconditions) AS postconditions,
              COALESCE(ci.snapshot_steps, t.steps) AS steps,
              COALESCE(ci.snapshot_test_data, t.test_data) AS test_data,
              COALESCE(ci.snapshot_automation_status, t.automation_status) AS automation_status,
              COALESCE(ci.snapshot_automation_tags, t.automation_tags) AS automation_tags,
              COALESCE(ev.count, 0)::int AS evidence_count
       FROM cycle_items ci JOIN executions e ON e.cycle_item_id = ci.id
       LEFT JOIN testcases t ON t.id = ci.testcase_id AND t.deleted_at IS NULL
       LEFT JOIN LATERAL (
         SELECT COUNT(*) AS count FROM attachments a
          WHERE a.entity_type = 'execution' AND a.entity_id = e.id AND a.deleted_at IS NULL
       ) ev ON true`;

    if (!isPaginated) {
      const res = await this.db.query(
        `${baseSelectCols} WHERE ${whereParts.join(" AND ")} ORDER BY ci.position ASC, ci.created_at ASC, ci.id ASC`,
        values
      );
      return res.rows.map(PlansCyclesService.mapExecutionRow);
    }

    const limit = pageNumber(query.limit, PlansCyclesService.EXECUTIONS_DEFAULT_LIMIT, 1, PlansCyclesService.EXECUTIONS_MAX_LIMIT);

    // Keyset pagination path: O(1) seek using idx_cycle_items_cycle_order_active, no OFFSET, no COUNT(*).
    if (cursorRaw !== null) {
      const decoded = PlansCyclesService.decodeExecutionCursor(cursorRaw);
      const keysetWhere = [...whereParts];
      values.push(decoded.position, decoded.createdAt, decoded.id);
      keysetWhere.push(
        `(ci.position, ci.created_at, ci.id) > ($${values.length - 2}::int, $${values.length - 1}::timestamptz, $${values.length}::uuid)`
      );
      values.push(limit + 1);
      const res = await this.db.query(
        `${baseSelectCols} WHERE ${keysetWhere.join(" AND ")} ORDER BY ci.position ASC, ci.created_at ASC, ci.id ASC LIMIT $${values.length}`,
        values
      );
      const hasMore = res.rows.length > limit;
      const slice = hasMore ? res.rows.slice(0, limit) : res.rows;
      const last = slice[slice.length - 1];
      const nextCursor =
        hasMore && last && last._cursor_created_at && last.cycle_item_id
          ? PlansCyclesService.encodeExecutionCursor(Number(last._cursor_position ?? 0), last._cursor_created_at, last.cycle_item_id)
          : null;
      return {
        list: slice.map(PlansCyclesService.mapExecutionRow),
        limit,
        hasMore,
        nextCursor,
      };
    }

    const whereSql = whereParts.join(" AND ");
    const page = pageNumber(query.page, 1, 1, 1_000_000);
    const offset = query.offset !== undefined ? Math.max(0, Math.floor(Number(query.offset) || 0)) : (page - 1) * limit;

    const countRes = await this.db.query<{ total: number }>(
      `SELECT COUNT(*)::int AS total
         FROM cycle_items ci JOIN executions e ON e.cycle_item_id = ci.id
         LEFT JOIN testcases t ON t.id = ci.testcase_id AND t.deleted_at IS NULL
        WHERE ${whereSql}`,
      values
    );
    const total = countRes.rows[0]?.total ?? 0;

    const pagedValues = [...values, limit, offset];
    const res = await this.db.query(
      `${baseSelectCols} WHERE ${whereSql} ORDER BY ci.position ASC, ci.created_at ASC, ci.id ASC LIMIT $${pagedValues.length - 1} OFFSET $${pagedValues.length}`,
      pagedValues
    );
    const hasMore = offset + res.rows.length < total;
    const last = res.rows[res.rows.length - 1];
    const nextCursor =
      hasMore && last && last._cursor_created_at && last.cycle_item_id
        ? PlansCyclesService.encodeExecutionCursor(Number(last._cursor_position ?? 0), last._cursor_created_at, last.cycle_item_id)
        : null;

    return {
      list: res.rows.map(PlansCyclesService.mapExecutionRow),
      total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
      hasMore,
      nextCursor,
    };
  }

  /**
   * Every execution of one test case, across every cycle (test run) in the project — the opposite
   * cut from executions(cycleId) above, which is one cycle's every execution. No REST or frontend
   * caller needs this yet (the testcase detail route is a redirect stub with no run-history view),
   * so this exists for the MCP get_testcase_executions tool. Kept project-scoped via a trusted
   * caller-supplied projectId, same as listBugs/listCycles/createSuite — the MCP tool has already
   * confirmed the test case belongs to this project before calling in.
   */
  async testcaseExecutions(projectId: string, testcaseId: string) {
    const res = await this.db.query(
      `SELECT e.id, e.status, e.assignee_id, e.actual_result, e.executed_at, e.defect_key, e.defect_url,
              e.duration_ms, e.retry_count, e.error_message, e.reported_by,
              ci.id AS cycle_item_id, ci.testcase_id, c.id AS cycle_id, c.name AS cycle_name, c.status AS cycle_status
       FROM cycle_items ci
       JOIN cycles c ON c.id = ci.cycle_id AND c.deleted_at IS NULL
       JOIN executions e ON e.cycle_item_id = ci.id AND e.deleted_at IS NULL
       WHERE ci.testcase_id = $1 AND ci.deleted_at IS NULL AND c.project_id = $2
       ORDER BY e.executed_at DESC NULLS LAST, e.id`,
      [testcaseId, projectId]
    );
    return res.rows.map(toCamel);
  }

  /** The statuses executions.status accepts. Anything else is refused before it reaches Postgres. */
  static readonly EXECUTION_STATUSES = ["Untested", "Passed", "Failed", "Blocked", "Skipped", "Retest"];

  /**
   * Resolves the executions a bulk request names, refusing the whole batch if any of them is not in
   * this run.
   *
   * Atomic on purpose, like the knowledge-base upload: a partial application leaves the caller unable
   * to tell which half of their selection took effect, and the UI offers these actions on a
   * multi-select where "some of them" is not a state the user can see.
   */
  private async resolveBulkExecutions(cycleId: string, body: Body): Promise<string[]> {
    const ids = normalizeJsonArray(body.executionIds).map((id) => String(id));
    if (!ids.length) throw new BadRequestException({ error: "executionIds is required" });
    if (!ids.every((id) => isUuid(id))) throw new NotFoundException({ error: "Execution not found" });
    const res = await this.db.query<{ id: string }>(
      `SELECT e.id FROM executions e JOIN cycle_items ci ON ci.id = e.cycle_item_id
       WHERE ci.cycle_id = $1 AND e.id = ANY($2::uuid[]) AND e.deleted_at IS NULL`,
      [cycleId, ids]
    );
    if (res.rows.length !== ids.length) throw new NotFoundException({ error: "Execution not found" });
    return res.rows.map((row) => row.id);
  }

  /**
   * Sets one status across a selection of a run's executions.
   *
   * The controller method was `bulkStatus() {}` — an empty body that answered 2xx and changed
   * nothing, so the UI's "mark selected as Passed" reported success and left every row Untested.
   */
  async bulkUpdateExecutionStatus(cycleId: string, userId: string | null | undefined, body: Body) {
    const uid = this.requireUser(userId);
    await this.requireCycleAccess(uid, cycleId);
    const status = String(body.status || "").trim();
    if (!PlansCyclesService.EXECUTION_STATUSES.includes(status)) {
      throw new BadRequestException({
        error: `status must be one of: ${PlansCyclesService.EXECUTION_STATUSES.join(", ")}`
      });
    }
    const executionIds = await this.resolveBulkExecutions(cycleId, body);
    // Failed / Blocked keep their per-case matrix notifications. Any other status would otherwise be
    // one notification per case, so for those the per-case notice is silenced and each assignee gets
    // a single summary below. The "before" picture has to be read first — updateExecution overwrites it.
    const summarise = status !== "Failed" && status !== "Blocked" && executionIds.length > 0;
    const before = summarise ? await this.executionsBeforeBulkStatus(executionIds) : [];
    for (const executionId of executionIds) {
      await this.updateExecution(executionId, uid, { status }, { quietStatus: summarise });
    }
    if (summarise) await this.notifyBulkStatusChange(cycleId, uid, status, before);
    return { updated: executionIds.length, status };
  }

  private async executionsBeforeBulkStatus(executionIds: string[]): Promise<Array<{ status: string; assignee_id: string | null; tc_label: string }>> {
    const res = await this.db.query<{ status: string; assignee_id: string | null; tc_label: string }>(
      `SELECT e.status, e.assignee_id,
              COALESCE(NULLIF(t.external_id, ''), NULLIF(ci.snapshot_title, ''), NULLIF(t.title, ''), 'Test case') AS tc_label
       FROM executions e
       JOIN cycle_items ci ON ci.id = e.cycle_item_id
       LEFT JOIN testcases t ON t.id = ci.testcase_id
       WHERE e.id = ANY($1::uuid[]) AND e.deleted_at IS NULL`,
      [executionIds]
    );
    return res.rows;
  }

  /** One notification per assignee covering every case of theirs whose status actually changed. */
  private async notifyBulkStatusChange(
    cycleId: string,
    actorId: string,
    status: string,
    before: Array<{ status: string; assignee_id: string | null; tc_label: string }>
  ): Promise<void> {
    try {
      const byAssignee = new Map<string, string[]>();
      for (const row of before) {
        if (!row.assignee_id || row.status === status) continue;
        byAssignee.set(row.assignee_id, [...(byAssignee.get(row.assignee_id) ?? []), row.tc_label]);
      }
      if (!byAssignee.size) return;
      const run = await this.db.query<{ name: string; external_id: string | null; project_id: string }>(
        "SELECT name, external_id, project_id FROM cycles WHERE id = $1",
        [cycleId]
      );
      if (!run.rows[0]) return;
      const label = runLabel(run.rows[0].name, run.rows[0].external_id);
      for (const [assigneeId, cases] of byAssignee) {
        await this.legacy.notifyUsers([assigneeId], {
          type: "test_case_status_changed",
          title:
            cases.length === 1
              ? notificationMessages.testCaseStatusChanged(cases[0], status, label)
              : notificationMessages.testCasesStatusChangedBulk(cases.length, status, label),
          link: notificationLinks.testRun(run.rows[0].project_id, cycleId),
          actorId,
          memberOf: { projectId: run.rows[0].project_id }
        });
      }
    } catch (err) {
      this.logger.error(`Bulk status notification failed — ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  /**
   * Assigns a selection of a run's executions to one person.
   *
   * Also previously an empty method. The assignee has to be a member of the run's project: work
   * assigned to someone who cannot open the project is an execution nobody can action.
   */
  async bulkAssignExecutions(cycleId: string, userId: string | null | undefined, body: Body) {
    const uid = this.requireUser(userId);
    const projectId = await this.requireCycleAccess(uid, cycleId);
    const assigneeId = body.assigneeId === null || body.assigneeId === undefined ? null : String(body.assigneeId);
    if (assigneeId !== null) {
      if (!isUuid(assigneeId)) throw new NotFoundException({ error: "Assignee not found" });
      const member = await this.db.query(
        "SELECT 1 FROM project_members WHERE project_id = $1 AND user_id = $2",
        [projectId, assigneeId]
      );
      if (!member.rows[0]) {
        throw new BadRequestException({ error: "The assignee must be a member of this project" });
      }
    }
    const executionIds = await this.resolveBulkExecutions(cycleId, body);
    for (const executionId of executionIds) {
      await this.updateExecution(executionId, uid, { assigneeId });
    }
    return { updated: executionIds.length, assigneeId };
  }

  /**
   * The rows behind GET /api/cycles/:cycleId/export/csv, resolved through the run's project.
   *
   * The export used to take no caller at all: a whole run — case titles, external ids, actual
   * results and the linked defect keys and URLs — came back to anyone holding a cycle id, with no
   * session and from any workspace. It also answered a malformed id with a 500 (the uuid cast) and a
   * well-formed unknown one with a header-only CSV, so a mistyped id downloaded an empty "report"
   * instead of saying the run wasn't there.
   *
   * Note the rest of /api/cycles/* still has the original gap — executions(), getCycle(),
   * updateCycle(), deleteCycle() and the cycle_items routes take no @Req() either, so these same
   * rows remain readable through GET /api/cycles/:cycleId/executions. Closing that is a change
   * across all of those handlers, not this one.
   */
  async exportCycleExecutions(userId: string | null | undefined, cycleId: string) {
    const uid = this.requireUser(userId);
    // Same answer for a malformed id as for one that doesn't exist — see requireProjectAccess.
    if (!isUuid(cycleId)) throw new NotFoundException({ error: "Cycle not found" });
    // deleted_at IS NULL: this lookup used to be the one place a soft-deleted run's data was still
    // reachable — requireCycleAccess (used by every other /api/cycles/* route) already refuses a
    // deleted run with 404, but this export path resolved its own project_id without that filter,
    // so a still-authorized project member could keep downloading a "deleted" run's CSV forever
    // (hard-delete remediation Phase 2 — an access-gate bypass, not merely a stale count).
    const cycle = await this.db.query<{ project_id: string }>(
      "SELECT project_id FROM cycles WHERE id = $1 AND deleted_at IS NULL",
      [cycleId]
    );
    if (!cycle.rows[0]) throw new NotFoundException({ error: "Cycle not found" });
    await this.legacy.requireProjectAccess(uid, cycle.rows[0].project_id);
    return this.executions(cycleId);
  }

  async updateExecution(executionId: string, actorId: string | null | undefined, body: Body, opts: { quietStatus?: boolean } = {}) {
    const uid = this.requireUser(actorId);
    /*
     * Basecamp 10189985971 (automation ingest scoping) surfaced this as a pre-existing defect.
     *
     * EXECUTION_STATUSES was checked in bulkUpdateExecutionStatus and NOT here — yet this is the
     * single-result path, taken by PATCH /api/cycles/:cycleId/executions/:executionId, by the MCP
     * `record_execution_result` tool, and (now) by the automation ingest. `status` is
     * VARCHAR(32), so before this check:
     *
     *   - {"status": "pass"} stored the literal string `pass`. Every aggregate in the product
     *     counts by exact match ('Passed', 'Failed', ...), so the case showed as neither passed
     *     nor executed while displaying a status. Silent corruption, no error, and the card's own
     *     draft contract in §6 specifies exactly that lowercase vocabulary.
     *   - a 33-character status reached Postgres and failed the length constraint, turning user
     *     input into an unhandled 500.
     *
     * The empty string is left alone: `body.status || null` below treats it as "not supplied",
     * which is how a PATCH that only changes the assignee arrives.
     */
    if (body.status !== undefined && body.status !== null && body.status !== "") {
      const status = String(body.status);
      if (!PlansCyclesService.EXECUTION_STATUSES.includes(status)) {
        throw new BadRequestException({
          error: `status must be one of: ${PlansCyclesService.EXECUTION_STATUSES.join(", ")}`
        });
      }
    }
    const before = await this.db.query(
      `SELECT e.*, c.project_id, COALESCE(NULLIF(ci.snapshot_title, ''), NULLIF(t.title, ''), 'Untitled test case') AS testcase_title
       FROM executions e
       JOIN cycle_items ci ON ci.id = e.cycle_item_id
       JOIN cycles c ON c.id = ci.cycle_id
       LEFT JOIN testcases t ON t.id = ci.testcase_id
       WHERE e.id = $1 AND e.deleted_at IS NULL`,
      [executionId]
    );
    if (!before.rows[0]) throw new NotFoundException({ error: "Execution not found" });
    // The execution was resolved but its project never was: a signed-in caller from any workspace
    // could rewrite another team's result by execution id.
    await this.legacy.requireProjectAccess(uid, before.rows[0].project_id);
    /*
     * Basecamp 10221790207 ("[Test Run] Only failed test case should show defect key and Defect
     * URL"). The two fields were offered on every status, so a passing test could carry a defect
     * reference — which then travels into the CSV export and the traceability matrix, where it reads
     * as "this passing case has a bug against it".
     *
     * The screens now only show the inputs on Failed. This clears the stored values when a status
     * other than Failed is recorded, because hiding them alone would leave the stale reference in
     * the database and in every export that reads it. A defect on a case that is no longer failing
     * is not data worth keeping — the bug itself, and its link, are what survive.
     */
    const clearsDefect = typeof body.status === "string" && body.status !== "" && body.status !== "Failed";
    /*
     * "[Test Runs] Unable to assign test cases for execution": assignee_id used to be written
     * unconditionally as `body.assigneeId ?? null`, so any PATCH that didn't mention it — every
     * status-change and every quick-view Save — silently wiped whatever assignee bulkAssignExecutions
     * had just set. Same explicit-clear convention as clearsDefect/clearsPriority: key absent leaves
     * the column alone (COALESCE), key sent as null/"" clears it on purpose.
     */
    const clearsAssignee = body.assigneeId === null || body.assigneeId === "";
    let assigneeId: string | null = null;
    if (body.assigneeId !== undefined && body.assigneeId !== null && body.assigneeId !== "") {
      assigneeId = String(body.assigneeId);
      if (!isUuid(assigneeId)) throw new NotFoundException({ error: "Assignee not found" });
      const member = await this.db.query(
        "SELECT 1 FROM project_members WHERE project_id = $1 AND user_id = $2",
        [before.rows[0].project_id, assigneeId]
      );
      if (!member.rows[0]) {
        throw new BadRequestException({ error: "The assignee must be a member of this project" });
      }
    }
    const res = await this.db.query(
      `UPDATE executions SET status=COALESCE($2,status),
       assignee_id=CASE WHEN $9::boolean THEN NULL ELSE COALESCE($3,assignee_id) END,
       actual_result=COALESCE($4,actual_result),
       executed_at=CASE WHEN $2 IS NULL THEN executed_at ELSE now() END,
       defect_key=CASE WHEN $8::boolean THEN NULL ELSE COALESCE($5,defect_key) END,
       defect_url=CASE WHEN $8::boolean THEN NULL ELSE COALESCE($6,defect_url) END,
       executed_by=$7, updated_at=now()
       WHERE id=$1 AND deleted_at IS NULL
       RETURNING *`,
      [
        executionId,
        body.status || null,
        assigneeId,
        body.actualResult || null,
        body.defectKey || null,
        body.defectUrl || null,
        uid,
        clearsDefect,
        clearsAssignee
      ]
    );
    // Fire-and-forget: logProjectActivity already swallows its own errors (see its `.catch` below)
    // and its result is never read, so there is no correctness reason for the status-update response
    // — which a user is watching live in the execution table's dropdown — to wait on this write.
    void this.legacy.logProjectActivity(
      before.rows[0].project_id,
      uid,
      "execution_updated",
      "execution",
      executionId,
      before.rows[0].testcase_title,
      { before: toCamel(before.rows[0]), after: toCamel(res.rows[0]) }
    );
    // Only when something notifiable moved (a new assignee or a new status), so a save that changes
    // neither does not pay for the extra lookups.
    const after = res.rows[0];
    if (after && (after.assignee_id !== before.rows[0].assignee_id || after.status !== before.rows[0].status)) {
      await this.legacy.notifyExecutionChange(executionId, uid, { status: before.rows[0].status ?? null, assigneeId: before.rows[0].assignee_id ?? null }, opts);
    }
  }

  /*
   * Historical import: applies the state a run and its results had in another test tool onto an
   * EXISTING run, so the run keeps its place in the product and the import can be repeated.
   *
   * Everything the normal write paths refuse or overwrite is settable here, because a record of
   * something that already happened is not a new action: past start/end/close times and a run that
   * is In Progress or Completed with no cases or with its end time still set (updateCycle clears
   * both), a result's own executed time, duration, error text and stack (the CI ingest caps those),
   * per-step outcomes and the earlier results of the case. In return it is owner-or-manager only,
   * writes straight to the tables so no assignee, mention or run-lifecycle notification fires for
   * thousands of old results, and leaves one audit entry with the counts instead of one per row.
   *
   * Idempotent: every field it receives is SET, never added to, so sending the same payload again
   * (a delta sync of a run that kept growing) leaves the same state. A field the payload omits is
   * left as it is; an explicit null clears it. executed_by and assignee_id are never touched, so
   * the original authors stay unassigned until someone maps them.
   */
  private static readonly HISTORY_IMPORT_MAX_RESULTS = 500;
  private static readonly HISTORY_IMPORT_MAX_TEXT = 1_000_000;
  private static readonly HISTORY_IMPORT_MAX_STEPS = 500;
  private static readonly HISTORY_IMPORT_MAX_HISTORY = 100;
  private static readonly RUN_STATUSES = ["Planning", "In Progress", "Completed"];

  private static historyTimestamp(raw: unknown, label: string): string | null {
    if (raw === null) return null;
    const text = typeof raw === "string" ? raw.trim() : "";
    // Date.parse alone is lenient ("1" reads as the year 2001), so the shape is checked first.
    const time = /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/.test(text) ? Date.parse(text) : NaN;
    if (!text || Number.isNaN(time)) throw new BadRequestException({ error: `${label} must be an ISO 8601 date-time or null` });
    return new Date(time).toISOString();
  }

  private static historyInt(raw: unknown, label: string, max: number): number | null {
    if (raw === null) return null;
    if (typeof raw !== "number" || !Number.isInteger(raw) || raw < 0 || raw > max) {
      throw new BadRequestException({ error: `${label} must be a whole number from 0 to ${max} or null` });
    }
    return raw;
  }

  private static historyText(raw: unknown, label: string): string | null {
    if (raw === null) return null;
    if (typeof raw !== "string") throw new BadRequestException({ error: `${label} must be a string or null` });
    if (raw.length > PlansCyclesService.HISTORY_IMPORT_MAX_TEXT) {
      throw new BadRequestException({ error: `${label} is too long (${raw.length} characters, the limit is ${PlansCyclesService.HISTORY_IMPORT_MAX_TEXT})` });
    }
    return raw;
  }

  private static historyStatus(raw: unknown, label: string): string {
    if (typeof raw !== "string" || !PlansCyclesService.EXECUTION_STATUSES.includes(raw)) {
      throw new BadRequestException({ error: `${label} must be one of: ${PlansCyclesService.EXECUTION_STATUSES.join(", ")}` });
    }
    return raw;
  }

  private static normalizeRunHistory(run: Body): Map<string, unknown> {
    const out = new Map<string, unknown>();
    const has = (key: string) => run[key] !== undefined;
    if (has("status")) {
      if (typeof run.status !== "string" || !PlansCyclesService.RUN_STATUSES.includes(run.status)) {
        throw new BadRequestException({ error: `run.status must be one of: ${PlansCyclesService.RUN_STATUSES.join(", ")}` });
      }
      out.set("status", run.status);
    }
    for (const [key, col] of [["createdAt", "created_at"], ["startedAt", "started_at"], ["endedAt", "ended_at"], ["closedAt", "closed_at"]] as const) {
      if (!has(key)) continue;
      // created_at is NOT NULL: it can be moved to another date, never cleared.
      if (key === "createdAt" && run[key] === null) throw new BadRequestException({ error: "run.createdAt cannot be null" });
      out.set(col, PlansCyclesService.historyTimestamp(run[key], `run.${key}`));
    }
    if (has("closeStatus")) {
      if (run.closeStatus !== null && run.closeStatus !== "completed" && run.closeStatus !== "incomplete") {
        throw new BadRequestException({ error: "run.closeStatus must be completed, incomplete or null" });
      }
      out.set("close_status", run.closeStatus);
    }
    // 10^13 ms is about 317 years: far past any real run, and inside BIGINT and a JS safe integer.
    if (has("timeSpentMs")) out.set("time_spent_ms", PlansCyclesService.historyInt(run.timeSpentMs, "run.timeSpentMs", 10_000_000_000_000));
    if (has("elapsedMs")) out.set("elapsed_ms", PlansCyclesService.historyInt(run.elapsedMs, "run.elapsedMs", 10_000_000_000_000));
    if (has("tags")) {
      if (!Array.isArray(run.tags)) throw new BadRequestException({ error: "run.tags must be an array of strings" });
      const seen = new Set<string>();
      const tags: string[] = [];
      for (const raw of run.tags) {
        const tag = typeof raw === "string" ? raw.trim() : "";
        if (!tag || tag.length > 40) throw new BadRequestException({ error: "Each run tag must be 1 to 40 characters" });
        if (seen.has(tag.toLowerCase())) continue;
        seen.add(tag.toLowerCase());
        tags.push(tag);
      }
      if (tags.length > 20) throw new BadRequestException({ error: "A run can have at most 20 tags" });
      out.set("tags", tags);
    }
    return out;
  }

  private static normalizeResultHistory(raw: unknown, label: string): Body[] | null {
    if (raw === null) return null;
    if (!Array.isArray(raw) || raw.length > PlansCyclesService.HISTORY_IMPORT_MAX_HISTORY) {
      throw new BadRequestException({ error: `${label} must be an array of at most ${PlansCyclesService.HISTORY_IMPORT_MAX_HISTORY} entries or null` });
    }
    return raw.map((entry, i) => {
      const where = `${label}[${i}]`;
      if (!entry || typeof entry !== "object") throw new BadRequestException({ error: `${where} must be an object` });
      const e = entry as Body;
      const item: Body = { status: PlansCyclesService.historyStatus(e.status, `${where}.status`) };
      if (e.executedAt !== undefined) item.executedAt = PlansCyclesService.historyTimestamp(e.executedAt, `${where}.executedAt`);
      if (e.durationMs !== undefined) item.durationMs = PlansCyclesService.historyInt(e.durationMs, `${where}.durationMs`, 2_147_483_647);
      if (e.comment !== undefined) item.comment = PlansCyclesService.historyText(e.comment, `${where}.comment`);
      if (e.errorStack !== undefined) item.errorStack = PlansCyclesService.historyText(e.errorStack, `${where}.errorStack`);
      if (e.reportedBy !== undefined) {
        if (e.reportedBy !== "human" && e.reportedBy !== "automation") throw new BadRequestException({ error: `${where}.reportedBy must be human or automation` });
        item.reportedBy = e.reportedBy;
      }
      return item;
    });
  }

  private static normalizeStepResults(raw: unknown, label: string): Body[] | null {
    if (raw === null) return null;
    if (!Array.isArray(raw) || raw.length > PlansCyclesService.HISTORY_IMPORT_MAX_STEPS) {
      throw new BadRequestException({ error: `${label} must be an array of at most ${PlansCyclesService.HISTORY_IMPORT_MAX_STEPS} steps or null` });
    }
    const positions = new Set<number>();
    return raw.map((entry, i) => {
      const where = `${label}[${i}]`;
      if (!entry || typeof entry !== "object") throw new BadRequestException({ error: `${where} must be an object` });
      const s = entry as Body;
      if (typeof s.position !== "number" || !Number.isInteger(s.position) || s.position < 1 || s.position > 10_000) {
        throw new BadRequestException({ error: `${where}.position must be a whole number from 1 to 10000` });
      }
      if (positions.has(s.position)) throw new BadRequestException({ error: `${where}.position ${s.position} appears twice` });
      positions.add(s.position);
      const item: Body = { position: s.position, status: PlansCyclesService.historyStatus(s.status, `${where}.status`) };
      if (s.comment !== undefined && s.comment !== null && s.comment !== "") item.comment = PlansCyclesService.historyText(s.comment, `${where}.comment`);
      return item;
    });
  }

  async importRunHistory(userId: string | null | undefined, cycleId: string, body: Body) {
    const uid = this.requireUser(userId);
    const projectId = await this.requireCycleAccess(uid, cycleId);
    const project = await this.legacy.requireProjectAccess(uid, projectId);
    if (this.legacy.normalizeRole(project.caller_role) === "qa_engineer") {
      throw new ForbiddenException({ error: "QA Engineers cannot import run history" });
    }

    if (body.run !== undefined && (body.run === null || typeof body.run !== "object" || Array.isArray(body.run))) {
      throw new BadRequestException({ error: "run must be an object" });
    }
    const runFields = body.run === undefined ? new Map<string, unknown>() : PlansCyclesService.normalizeRunHistory(body.run);
    const rawResults = body.results === undefined ? [] : body.results;
    if (!Array.isArray(rawResults) || rawResults.length > PlansCyclesService.HISTORY_IMPORT_MAX_RESULTS) {
      throw new BadRequestException({ error: `results must be an array of at most ${PlansCyclesService.HISTORY_IMPORT_MAX_RESULTS} items` });
    }

    // Validated and reduced to exactly the keys the caller sent, so the UPDATE below can tell
    // "omitted" (leave alone) from "null" (clear).
    const seen = new Set<string>();
    const results = rawResults.map((entry, i) => {
      const where = `results[${i}]`;
      if (!entry || typeof entry !== "object") throw new BadRequestException({ error: `${where} must be an object` });
      const r = entry as Body;
      const testcaseId = typeof r.testcaseId === "string" ? r.testcaseId.toLowerCase() : "";
      if (!isUuid(testcaseId)) throw new BadRequestException({ error: `${where}.testcaseId must be a test case id` });
      // Two rows for one case would make the UPDATE pick one at random.
      if (seen.has(testcaseId)) throw new BadRequestException({ error: `${where}.testcaseId appears twice` });
      seen.add(testcaseId);
      const d: Body = { testcaseId };
      if (r.status !== undefined) d.status = PlansCyclesService.historyStatus(r.status, `${where}.status`);
      if (r.actualResult !== undefined) d.actualResult = PlansCyclesService.historyText(r.actualResult, `${where}.actualResult`);
      if (r.executedAt !== undefined) d.executedAt = PlansCyclesService.historyTimestamp(r.executedAt, `${where}.executedAt`);
      // executions.duration_ms is a 32-bit INTEGER.
      if (r.durationMs !== undefined) d.durationMs = PlansCyclesService.historyInt(r.durationMs, `${where}.durationMs`, 2_147_483_647);
      if (r.errorMessage !== undefined) d.errorMessage = PlansCyclesService.historyText(r.errorMessage, `${where}.errorMessage`);
      if (r.errorStack !== undefined) d.errorStack = PlansCyclesService.historyText(r.errorStack, `${where}.errorStack`);
      if (r.reportedBy !== undefined) {
        if (r.reportedBy !== "human" && r.reportedBy !== "automation") throw new BadRequestException({ error: `${where}.reportedBy must be human or automation` });
        d.reportedBy = r.reportedBy;
      }
      if (r.stepResults !== undefined) d.stepResults = PlansCyclesService.normalizeStepResults(r.stepResults, `${where}.stepResults`);
      if (r.history !== undefined) d.history = PlansCyclesService.normalizeResultHistory(r.history, `${where}.history`);
      return d;
    });

    const refreshSnapshots = body.refreshSnapshots === true;
    const outcome = await this.db.transaction(async (client) => {
      if (runFields.size) {
        const params: unknown[] = [cycleId];
        const sets = [...runFields].map(([col, value]) => {
          params.push(value);
          return `${col} = $${params.length}`;
        });
        await client.query(`UPDATE cycles SET ${sets.join(", ")}, updated_at = now() WHERE id = $1 AND deleted_at IS NULL`, params);
      }

      let matched = new Set<string>();
      if (results.length) {
        const upd = await client.query<{ testcase_id: string }>(
          `WITH input AS (SELECT x AS d, (x->>'testcaseId')::uuid AS testcase_id FROM jsonb_array_elements($2::jsonb) x),
                target AS (
                  SELECT i.d, i.testcase_id, e.id AS execution_id
                    FROM input i
                    JOIN cycle_items ci ON ci.cycle_id = $1 AND ci.testcase_id = i.testcase_id AND ci.deleted_at IS NULL
                    JOIN executions e ON e.cycle_item_id = ci.id AND e.deleted_at IS NULL
                )
           UPDATE executions e SET
             status = CASE WHEN t.d ? 'status' THEN t.d->>'status' ELSE e.status END,
             actual_result = CASE WHEN t.d ? 'actualResult' THEN t.d->>'actualResult' ELSE e.actual_result END,
             executed_at = CASE WHEN t.d ? 'executedAt' THEN (t.d->>'executedAt')::timestamptz ELSE e.executed_at END,
             duration_ms = CASE WHEN t.d ? 'durationMs' THEN (t.d->>'durationMs')::int ELSE e.duration_ms END,
             error_message = CASE WHEN t.d ? 'errorMessage' THEN t.d->>'errorMessage' ELSE e.error_message END,
             error_stack = CASE WHEN t.d ? 'errorStack' THEN t.d->>'errorStack' ELSE e.error_stack END,
             reported_by = CASE WHEN t.d ? 'reportedBy' THEN t.d->>'reportedBy' ELSE e.reported_by END,
             step_results = CASE WHEN t.d ? 'stepResults' THEN NULLIF(t.d->'stepResults', 'null'::jsonb) ELSE e.step_results END,
             history = CASE WHEN t.d ? 'history' THEN NULLIF(t.d->'history', 'null'::jsonb) ELSE e.history END,
             updated_at = now()
           FROM target t
           WHERE e.id = t.execution_id
           RETURNING t.testcase_id`,
          [cycleId, JSON.stringify(results)]
        );
        matched = new Set(upd.rows.map((row) => row.testcase_id));
      }

      let refreshed = 0;
      if (refreshSnapshots) {
        // Same column list addCycleTestCases captures, re-read from the live case: the case fixes made
        // after a run was created otherwise stay invisible in the run's filters and screens.
        const snap = await client.query(
          `UPDATE cycle_items ci SET
             snapshot_title = t.title, snapshot_external_id = t.external_id, snapshot_priority = t.priority,
             snapshot_type = t.type, snapshot_suite_id = t.suite_id, snapshot_description = t.description,
             snapshot_preconditions = t.preconditions, snapshot_postconditions = t.postconditions,
             snapshot_steps = t.steps, snapshot_test_data = t.test_data,
             snapshot_automation_status = t.automation_status, snapshot_automation_tags = t.automation_tags
           FROM testcases t
           WHERE t.id = ci.testcase_id AND t.deleted_at IS NULL AND ci.cycle_id = $1 AND ci.deleted_at IS NULL`,
          [cycleId]
        );
        refreshed = snap.rowCount ?? 0;
      }
      return { matched, refreshed };
    });

    const unmatched = results.map((r) => r.testcaseId as string).filter((id) => !outcome.matched.has(id));
    await this.legacy.logProjectActivity(projectId, uid, "cycle_history_imported", "cycle", cycleId, null, {
      runFields: [...runFields.keys()],
      results: results.length,
      applied: outcome.matched.size,
      unmatched: unmatched.length,
      refreshedSnapshots: outcome.refreshed
    });
    return { applied: outcome.matched.size, unmatched, refreshedSnapshots: outcome.refreshed, runFields: [...runFields.keys()] };
  }

  // Execution evidence uploads — same generic `attachments` table as bug evidence
  // (entity_type='execution'), mirroring uploadBugAttachments. The execution routes are
  // nested under /api/cycles/:cycleId/executions/:executionId (no projectId in the path),
  // so the project is resolved via the cycle/cycle_item join instead of being passed in.
  // Resolves the project (and org) that owns an execution, which is what both execution
  // attachment routes authorize against — neither carries a projectId in its path. A malformed
  // id is answered the same way as a well-formed one that doesn't exist, rather than being handed
  // to Postgres to fail the uuid cast and turn a typo into a 500.
  private async executionOwner(cycleId: string, executionId: string): Promise<Body> {
    if (!isUuid(cycleId) || !isUuid(executionId)) throw new NotFoundException({ error: "Execution not found" });
    const res = await this.db.query(
      `SELECT e.id, c.project_id, p.organization_id FROM executions e
       JOIN cycle_items ci ON ci.id = e.cycle_item_id
       JOIN cycles c ON c.id = ci.cycle_id
       JOIN projects p ON p.id = c.project_id
       WHERE e.id = $1 AND c.id = $2 AND e.deleted_at IS NULL`,
      [executionId, cycleId]
    );
    if (!res.rows[0]) throw new NotFoundException({ error: "Execution not found" });
    return res.rows[0];
  }

  async uploadExecutionAttachments(
    cycleId: string,
    actorId: string | null | undefined,
    executionId: string,
    files: Array<{ buffer: Buffer; originalname: string; mimetype: string; size: number }>
  ) {
    const uid = this.requireUser(actorId);
    if (!files || files.length === 0) throw new BadRequestException({ error: "No files were uploaded" });
    const execution = await this.executionOwner(cycleId, executionId);
    const projectId = String(execution.project_id);
    // Being signed in to the workspace isn't enough: attaching evidence to a run means writing
    // into that project, so the caller has to be a member of it.
    await this.legacy.requireProjectAccess(uid, projectId);
    LegacyService.assertValidEvidenceFiles(files);
    await this.planLimits.assertStorageAvailable(
      execution.organization_id,
      files.reduce((sum, file) => sum + file.size, 0)
    );

    const created: Body[] = [];
    for (const file of files) {
      const ext = path.extname(file.originalname).replace(/^\./, "").toLowerCase();
      const storageKey = `executions/${projectId}/${executionId}/${randomUUID()}${ext ? `.${ext}` : ""}`;
      const contentType = safeContentType(file.mimetype, file.originalname);
      await this.storage.put(storageKey, file.buffer, contentType);
      const res = await this.db.query(
        `INSERT INTO attachments (project_id, entity_type, entity_id, file_name, content_type, file_size, storage_path, uploaded_by)
         VALUES ($1, 'execution', $2, $3, $4, $5, $6, $7) RETURNING *`,
        [projectId, executionId, LegacyService.displayFileName(file.originalname), contentType, file.size, storageKey, uid]
      );
      created.push(toCamel(res.rows[0]));
    }
    await this.legacy.logProjectActivity(projectId, uid, "execution_evidence_uploaded", "execution", executionId, null, {
      files: created.map((file) => ({ id: file.id, fileName: file.fileName }))
    });
    return { list: created, total: created.length };
  }

  /**
   * Serves one execution evidence file.
   *
   * This route did not exist. `uploadExecutionAttachments` and `listExecutionAttachments` have both
   * been in the product since the bug-evidence work, so evidence could be stored (and billed
   * against the workspace's storage allowance) and its metadata listed -- with no way to fetch a
   * single byte of it back. Nothing in the frontend called either endpoint, so nothing surfaced
   * the gap; the automation ingest (Basecamp 10189985971 §5) is what makes it load-bearing, since
   * a screenshot or trace nobody can open is not evidence.
   *
   * Mirrors getBugAttachmentAccess, and for the same reason: an attachment id turning up in a log
   * line or an exported report must not be enough to hand the file to whoever holds it, so the
   * caller is authorized against the project that owns the run -- and `scopeExecutionId` keeps a
   * lookup by attachment id from crossing to another execution's evidence even within it.
   */
  async getExecutionAttachmentAccess(
    cycleId: string,
    userId: string | null | undefined,
    executionId: string,
    attachmentId: string,
    inline: boolean
  ) {
    const uid = this.requireUser(userId);
    const execution = await this.executionOwner(cycleId, executionId);
    await this.legacy.requireProjectAccess(uid, String(execution.project_id));
    if (!isUuid(attachmentId)) throw new NotFoundException({ error: "Attachment not found" });
    const res = await this.db.query(
      `SELECT * FROM attachments
        WHERE id = $1 AND entity_type = 'execution' AND entity_id = $2 AND project_id = $3 AND deleted_at IS NULL`,
      [attachmentId, executionId, execution.project_id]
    );
    const file = res.rows[0];
    if (!file) throw new NotFoundException({ error: "Attachment not found" });
    if (!file.storage_path || !(await this.storage.exists(file.storage_path))) {
      throw new NotFoundException({ error: "File content is not available" });
    }
    /*
     * A Playwright trace is a .zip that the ingest accepts as an exception to the evidence
     * allowlist (see automation.types.ts). It is never served inline, and neither is anything else
     * outside the inline allowlist in common/file-delivery.ts: a stored archive, log or SVG cannot be
     * rendered by a browser in TestPilot's own origin. This used to be `image/*` or `video/*` by the
     * uploader's own claimed type, which let `image/svg+xml` through.
     */
    const delivery = resolveFileDelivery(file.content_type, file.file_name, inline);
    const access = await this.storage.getAccessUrl(file.storage_path, { filename: file.file_name, ...delivery });
    return withDelivery(access, delivery, file.file_name);
  }

  /**
   * The parsed body of one `api` evidence file, for the in-place viewer.
   *
   * The download route cannot serve this: it may redirect to a presigned storage URL, which a
   * cross-origin fetch from the app cannot follow without CORS on the bucket. This streams the
   * bytes through the API instead, same project-membership check and same per-execution scoping.
   * Only `evidence_kind = 'api'` is readable this way — it is JSON that is returned as JSON, never
   * as markup, so it cannot become a stored-XSS vector the way inline .html would.
   */
  async getExecutionApiEvidence(
    cycleId: string,
    userId: string | null | undefined,
    executionId: string,
    attachmentId: string
  ) {
    const uid = this.requireUser(userId);
    const execution = await this.executionOwner(cycleId, executionId);
    await this.legacy.requireProjectAccess(uid, String(execution.project_id));
    if (!isUuid(attachmentId)) throw new NotFoundException({ error: "Attachment not found" });
    const res = await this.db.query(
      `SELECT id, file_name, evidence_kind, storage_path FROM attachments
        WHERE id = $1 AND entity_type = 'execution' AND entity_id = $2 AND project_id = $3 AND deleted_at IS NULL`,
      [attachmentId, executionId, execution.project_id]
    );
    const file = res.rows[0];
    if (!file) throw new NotFoundException({ error: "Attachment not found" });
    if (file.evidence_kind !== "api") {
      throw new BadRequestException({ error: "This attachment is not API evidence" });
    }
    if (!file.storage_path || !(await this.storage.exists(file.storage_path))) {
      throw new NotFoundException({ error: "File content is not available" });
    }
    const text = (await this.storage.getBuffer(file.storage_path)).toString("utf8");
    try {
      return { fileName: String(file.file_name), data: JSON.parse(text) as unknown };
    } catch {
      throw new BadRequestException({ error: "This API evidence file isn't valid JSON" });
    }
  }

  /**
   * Deletes one evidence file from a run's result.
   *
   * Evidence could be uploaded and billed against the storage allowance but never removed, so a
   * wrong or sensitive file (a trace that captured a secret) was permanent. Any project member may
   * delete, including files the automation ingest attached. Mirrors deleteBugAttachment: the stored
   * object is destroyed and the row is soft-deleted (who/when), which also releases the storage
   * allowance. The lookup is scoped to this execution, so another execution's attachment id is a 404.
   */
  async deleteExecutionAttachment(
    cycleId: string,
    userId: string | null | undefined,
    executionId: string,
    attachmentId: string
  ) {
    const uid = this.requireUser(userId);
    const execution = await this.executionOwner(cycleId, executionId);
    const projectId = String(execution.project_id);
    await this.legacy.requireProjectAccess(uid, projectId);
    if (!isUuid(attachmentId)) throw new NotFoundException({ error: "Attachment not found" });
    const res = await this.db.query(
      `SELECT * FROM attachments
        WHERE id = $1 AND entity_type = 'execution' AND entity_id = $2 AND project_id = $3 AND deleted_at IS NULL`,
      [attachmentId, executionId, projectId]
    );
    const file = res.rows[0];
    if (!file) throw new NotFoundException({ error: "Attachment not found" });
    if (file.storage_path) await this.storage.delete(file.storage_path);
    const deleted = await this.db.query(
      "UPDATE attachments SET deleted_at = now(), deleted_by = $2 WHERE id = $1 AND deleted_at IS NULL RETURNING id",
      [attachmentId, uid]
    );
    if (deleted.rows[0]) {
      await this.legacy.logProjectActivity(projectId, uid, "execution_evidence_deleted", "execution", executionId, null, {
        attachmentId,
        fileName: String(file.file_name)
      });
    }
    return { ok: true };
  }

  /**
   * True for a Playwright trace archive.
   *
   * Checked at both ends of the trace link — when one is minted and again when it is redeemed —
   * because it is the whole reason the public route is safe. Evidence is attacker-supplied content;
   * a zip cannot be rendered as markup by a browser, so serving one from a URL that carries no
   * session cannot become the stored-XSS hole that inline .html evidence would be.
   */
  private static isTraceArchive(file: Body): boolean {
    if (file?.evidence_kind === "trace") return true;
    const type = String(file?.content_type || "").toLowerCase();
    if (type === "application/zip" || type === "application/x-zip-compressed") return true;
    return String(file?.file_name || "").toLowerCase().endsWith(".zip");
  }

  /**
   * Mints a short-lived link to one trace, for the embedded Playwright trace viewer.
   *
   * Authorization happens here and only here: same project-membership check the download route
   * makes, and the same scoping of an attachment id to its own execution, so a token can never be
   * minted for evidence the caller could not already download.
   */
  async createExecutionTraceLink(
    cycleId: string,
    userId: string | null | undefined,
    executionId: string,
    attachmentId: string
  ) {
    const uid = this.requireUser(userId);
    const execution = await this.executionOwner(cycleId, executionId);
    await this.legacy.requireProjectAccess(uid, String(execution.project_id));
    if (!isUuid(attachmentId)) throw new NotFoundException({ error: "Attachment not found" });
    const res = await this.db.query(
      `SELECT id, file_name, content_type, evidence_kind, storage_path FROM attachments
        WHERE id = $1 AND entity_type = 'execution' AND entity_id = $2 AND project_id = $3 AND deleted_at IS NULL`,
      [attachmentId, executionId, execution.project_id]
    );
    const file = res.rows[0];
    if (!file) throw new NotFoundException({ error: "Attachment not found" });
    // A pointed message rather than a bare 404: asking for a trace link for a screenshot is a
    // caller bug, and one that would otherwise look like the file had gone missing.
    if (!PlansCyclesService.isTraceArchive(file)) {
      throw new BadRequestException({ error: "This attachment is not a Playwright trace" });
    }
    if (!file.storage_path || !(await this.storage.exists(file.storage_path))) {
      throw new NotFoundException({ error: "File content is not available" });
    }
    return {
      token: signTraceLink(String(file.id), executionId),
      expiresAt: new Date(Date.now() + TRACE_LINK_TTL_MS).toISOString()
    };
  }

  /**
   * Redeems a trace link. No session is involved — the signature is the authorization — so every
   * check that matters happened when the token was minted, and the two that still matter here are
   * re-run: the signature (with its TTL) and the file still being a zip.
   */
  async getPublicTraceContent(token: string) {
    const claims = verifyTraceLink(token);
    const res = await this.db.query(
      `SELECT id, file_name, content_type, evidence_kind, storage_path FROM attachments
        WHERE id = $1 AND entity_type = 'execution' AND entity_id = $2 AND deleted_at IS NULL`,
      [claims.attachmentId, claims.executionId]
    );
    const file = res.rows[0];
    // Deleted since the link was minted, or never a trace: both answer the same way, since the
    // holder of a bare token is owed no detail about what is on the other side of it.
    if (!file || !PlansCyclesService.isTraceArchive(file)) {
      throw new NotFoundException({ error: "This trace link is no longer valid" });
    }
    if (!file.storage_path || !(await this.storage.exists(file.storage_path))) {
      throw new NotFoundException({ error: "File content is not available" });
    }
    return { buffer: await this.storage.getBuffer(file.storage_path), fileName: String(file.file_name) };
  }

  async getExecutionTraceSummary(
    cycleId: string,
    userId: string | null | undefined,
    executionId: string,
    attachmentId: string
  ) {
    const uid = this.requireUser(userId);
    const execution = await this.executionOwner(cycleId, executionId);
    await this.legacy.requireProjectAccess(uid, String(execution.project_id));
    if (!isUuid(attachmentId)) throw new NotFoundException({ error: "Attachment not found" });
    const res = await this.db.query(
      `SELECT id, file_name, content_type, evidence_kind, storage_path FROM attachments
        WHERE id = $1 AND entity_type = 'execution' AND entity_id = $2 AND project_id = $3 AND deleted_at IS NULL`,
      [attachmentId, executionId, execution.project_id]
    );
    const file = res.rows[0];
    if (!file) throw new NotFoundException({ error: "Attachment not found" });
    if (!PlansCyclesService.isTraceArchive(file)) {
      throw new BadRequestException({ error: "This attachment is not a Playwright trace" });
    }
    if (!file.storage_path || !(await this.storage.exists(file.storage_path))) {
      throw new NotFoundException({ error: "File content is not available" });
    }
    const zipBuffer = await this.storage.getBuffer(file.storage_path);
    return {
      fileName: String(file.file_name),
      ...parsePlaywrightTraceArchive(zipBuffer)
    };
  }

  async listExecutionAttachments(cycleId: string, userId: string | null | undefined, executionId: string) {
    const uid = this.requireUser(userId);
    const execution = await this.executionOwner(cycleId, executionId);
    await this.legacy.requireProjectAccess(uid, String(execution.project_id));
    // Columns are listed rather than SELECT *: storage_path is an internal storage key that no
    // client needs and that shouldn't travel out of the backend.
    const res = await this.db.query(
      `SELECT id, project_id, entity_type, entity_id, file_name, content_type, file_size, uploaded_by,
              evidence_kind, created_at
       FROM attachments WHERE entity_type = 'execution' AND entity_id = $1 AND deleted_at IS NULL ORDER BY created_at`,
      [executionId]
    );
    return { list: res.rows.map(toCamel), total: res.rowCount };
  }

  /*
   * The reporting endpoints, gated.
   *
   * Every aggregate below reads real project content — test case titles, bug titles and their
   * external URLs, assignee names, suite names, per-run results — and until these wrappers existed
   * their controller methods took no @Req() at all, so there was nothing to authorize against: any
   * caller who knew (or guessed) a project id could read another workspace's entire reporting
   * surface, with no session of any kind. requireProjectAccess() also rejects a malformed id, which
   * is what stops `/api/projects/not-a-uuid/analytics` answering a typo with a 500 from the failed
   * uuid cast.
   *
   * Reads only — the plan-limit write lock deliberately leaves reports readable on a locked project.
   */
}
