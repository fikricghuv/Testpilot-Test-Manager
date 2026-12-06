import { BadRequestException, ForbiddenException, forwardRef, Inject, Injectable, Logger, NotFoundException } from "@nestjs/common";
import { randomUUID } from "crypto";
import * as path from "path";
import type { PoolClient } from "pg";
import { DatabaseService } from "../database/database.service";
import { StorageService } from "../storage/storage.service";
import { PlanLimitsService } from "../plan-limits/plan-limits.service";
import { resolveFileDelivery, safeContentType, withDelivery } from "../common/file-delivery";
import { renderPdfFromHtml } from "../common/playwright-rpc.util";
import { escHtml } from "./document-pdf.templates";
import { notificationLinks, notificationMessages, type NotificationLink } from "./notification-events";
import {
  BUG_EXTERNAL_URL_MAX_LENGTH,
  BUG_PRIORITIES,
  BUG_SEVERITIES,
  BUG_TITLE_MAX_LENGTH,
  isUuid,
  normalizeJsonArray,
  toCamel,
  validateBoundedField,
  type Body,
} from "./legacy.helpers";
import { LegacyService } from "./legacy.service";

@Injectable()
export class BugsService {
  private readonly logger = new Logger(BugsService.name);
  private static readonly BUG_MAX_ATTACHMENTS = 10;

  constructor(
    private readonly db: DatabaseService,
    private readonly storage: StorageService,
    private readonly planLimits: PlanLimitsService,
    @Inject(forwardRef(() => LegacyService)) private readonly legacy: LegacyService
  ) {}

  private requireUser(userId?: string | null): string {
    if (!userId) throw new BadRequestException({ error: "Authentication required" });
    return userId;
  }

  private bugSelect(where: string): string {
    return `
      -- to_char after b.*: the pg driver parses a DATE into a JS Date shifted by the server's
      -- timezone, so the day is selected as text; the later column of the same name wins.
      SELECT b.*, to_char(b.due_date, 'YYYY-MM-DD') AS due_date, COALESCE(u.name, u.email) AS reporter_name, u.email AS reporter_email,
             COALESCE(ap.display_name, ap.email) AS assignee_name, ap.actor_type AS assignee_type, links.items AS links,
             COALESCE(atts.items, '[]') AS attachments
      FROM bugs b
      LEFT JOIN users u ON u.id = b.reported_by
      LEFT JOIN actor_profiles ap ON ap.id = b.assignee_id
      LEFT JOIN LATERAL (
        SELECT json_agg(json_build_object(
          'id', bl.id,
          'testcaseId', bl.testcase_id,
          'testcaseTitle', t.title,
          'testcaseExternalId', t.external_id,
          'cycleId', bl.cycle_id,
          -- Historical display, not a live reference: a bug's link record documents which run it
          -- was found in, and that run can be soft-deleted long after the bug is filed. Marked
          -- rather than dropped, matching the suites precedent exactly (Q10 in the Zyra context
          -- integrity progress log's Phase 3/4 decisions; hard-delete remediation Phase 2).
          'cycleName', (CASE WHEN c.id IS NOT NULL AND c.deleted_at IS NOT NULL THEN c.name || ' (deleted)' ELSE c.name END),
          'executionId', bl.execution_id
        ) ORDER BY bl.created_at) AS items
        FROM bug_links bl
        LEFT JOIN testcases t ON t.id = bl.testcase_id
        LEFT JOIN cycles c ON c.id = bl.cycle_id
        WHERE bl.bug_id = b.id AND bl.deleted_at IS NULL
      ) links ON true
      LEFT JOIN LATERAL (
        SELECT json_agg(json_build_object(
          'id', a.id,
          'fileName', a.file_name,
          'contentType', a.content_type,
          'fileSize', a.file_size,
          'createdAt', a.created_at
        ) ORDER BY a.created_at) AS items
        FROM attachments a
        WHERE a.entity_type = 'bug' AND a.entity_id = b.id AND a.deleted_at IS NULL
      ) atts ON true
      WHERE b.deleted_at IS NULL AND (${where})`;
  }

  /**
   * Resolves a bug and confirms the caller may reach the project it belongs to.
   *
   * /api/bugs/:bugId is addressed by bug id with no project in the URL. Read, update, delete and both
   * link routes took no caller at all — a bug carries reproduction steps, severity and links to the
   * executions that found it, and PATCH let anyone rewrite someone else's defect report.
   */
  private async requireBugAccess(userId: string | null | undefined, bugId: string): Promise<string> {
    const uid = this.requireUser(userId);
    if (!isUuid(bugId)) throw new NotFoundException({ error: "Bug not found" });
    const res = await this.db.query<{ project_id: string }>("SELECT project_id FROM bugs WHERE id = $1 AND deleted_at IS NULL", [bugId]);
    if (!res.rows[0]) throw new NotFoundException({ error: "Bug not found" });
    await this.legacy.requireProjectAccess(uid, res.rows[0].project_id);
    return res.rows[0].project_id;
  }

  async listBugsForUser(userId: string | null | undefined, projectId: string, query: Body = {}) {
    await this.legacy.requireProjectAccess(this.requireUser(userId), projectId);
    return this.listBugs(projectId, query);
  }

  async listBugs(projectId: string, query: Body = {}) {
    const filters = ["b.project_id = $1"];
    const values: any[] = [projectId];
    if (query.status) {
      values.push(query.status);
      filters.push(`b.status = $${values.length}`);
    }
    // cycleId and testcaseId are both sourced from bug_links, not the denormalized b.cycle_id/
    // b.testcase_id columns — updateBug's and addBugLink's link edits only ever touch bug_links
    // (see replaceBugLinks), so those columns are just the values from whenever the bug was first
    // created and go stale the moment a link is added, changed, or the bug is linked to a further
    // test case in a different run. Concretely: "Link existing bug" onto a test case in a cycle
    // other than the bug's original one never updates b.cycle_id, so a b.cycle_id = $N filter alone
    // silently excludes a bug that a real bug_links row says belongs to this cycle — which is what
    // made a just-linked bug fail to reappear in the Test Case Detail panel. When both are given
    // they must be satisfied by the SAME link row (this execution's actual bug), not by two
    // different links on the same bug that happen to each match one side.
    if (query.testcaseId && query.cycleId) {
      values.push(query.testcaseId, query.cycleId);
      filters.push(
        `EXISTS (SELECT 1 FROM bug_links bl WHERE bl.bug_id = b.id AND bl.testcase_id = $${values.length - 1} AND bl.cycle_id = $${values.length} AND bl.deleted_at IS NULL)`
      );
    } else if (query.testcaseId) {
      values.push(query.testcaseId);
      filters.push(`EXISTS (SELECT 1 FROM bug_links bl WHERE bl.bug_id = b.id AND bl.testcase_id = $${values.length} AND bl.deleted_at IS NULL)`);
    } else if (query.cycleId) {
      values.push(query.cycleId);
      filters.push(`EXISTS (SELECT 1 FROM bug_links bl WHERE bl.bug_id = b.id AND bl.cycle_id = $${values.length} AND bl.deleted_at IS NULL)`);
    }
    // "unassigned" is a real, filterable state — not just the absence of a query param — so it gets
    // its own value rather than trying to express IS NULL through an empty/omitted assigneeId.
    if (query.assigneeId === "unassigned") {
      filters.push("b.assignee_id IS NULL");
    } else if (query.assigneeId) {
      values.push(query.assigneeId);
      filters.push(`b.assignee_id = $${values.length}`);
    }
    const res = await this.db.query(`${this.bugSelect(filters.join(" AND "))} ORDER BY b.created_at DESC`, values);
    return res.rows.map((row) => ({
      ...toCamel(row),
      links: normalizeJsonArray(row.links).map(toCamel),
      attachments: normalizeJsonArray(row.attachments).map(toCamel)
    }));
  }

  /*
   * Linking a bug to a test case in a run marks that execution Failed.
   *
   * Basecamp 10226284379 and 10221755377 (the same request from two reporters): a bug was filed
   * against a case in a run and the case sat there Untested, so the run's own numbers said nothing
   * had gone wrong. The run screen already prompts for a bug when you mark something Failed; this is
   * the reverse path — reporting from the Bugs page, or adding a link later — which never touched
   * the execution at all.
   *
   * Decided behaviour: it ALWAYS sets Failed, including over a result someone already recorded. A
   * bug against a case that is currently Passed is precisely the case worth flipping, and a rule
   * with an exception in it ("unless someone passed it") is the kind that quietly does nothing on
   * the day it matters. The previous status is written into the activity payload so the override is
   * visible afterwards rather than silent, and an execution that is already Failed is left alone so
   * re-linking doesn't churn executed_at or spam the activity stream.
   *
   * Scoped by project: a link row can name any execution id, and without the join a caller could
   * flip a result in a workspace they cannot see.
   */
  private async failLinkedExecutions(projectId: string, actorId: string | null | undefined, links: Body[]) {
    const executionIds = [...new Set(links.map((link) => link.executionId).filter((id): id is string => isUuid(String(id ?? ""))))];
    if (executionIds.length === 0) return;

    const affected = await this.db.query(
      `SELECT e.id, e.status, e.assignee_id, COALESCE(NULLIF(ci.snapshot_title, ''), NULLIF(t.title, ''), 'Untitled test case') AS testcase_title
         FROM executions e
         JOIN cycle_items ci ON ci.id = e.cycle_item_id
         JOIN cycles c ON c.id = ci.cycle_id
         LEFT JOIN testcases t ON t.id = ci.testcase_id
        WHERE e.id = ANY($1::uuid[]) AND e.deleted_at IS NULL AND c.project_id = $2`,
      [executionIds, projectId]
    );

    for (const row of affected.rows) {
      if (row.status === "Failed") continue;
      await this.db.query(
        `UPDATE executions SET status = 'Failed', executed_at = now(), executed_by = $2, updated_at = now()
          WHERE id = $1 AND deleted_at IS NULL`,
        [row.id, actorId || null]
      );
      await this.legacy.logProjectActivity(projectId, actorId ?? null, "execution_updated", "execution", String(row.id), row.testcase_title, {
        reason: "bug_linked",
        before: { status: row.status },
        after: { status: "Failed" }
      });
      await this.legacy.notifyExecutionChange(String(row.id), actorId ?? null, { status: row.status ?? null, assigneeId: row.assignee_id ?? null });
    }
  }

  /*
   * Link targets have to exist in THIS project before they reach an insert.
   *
   * `bugs.execution_id`, `testcase_id` and `cycle_id` are all foreign keys, and the ids arrive in a
   * request body — so a caller naming an execution that does not exist (a stale tab, a copied id, a
   * CI script with the wrong run) produced a 23503 foreign-key violation, which surfaces as a 500.
   * Found by the regression test written for the auto-fail change: "a bogus execution id in the
   * links is ignored rather than 500ing" was asserting the behaviour this now has.
   *
   * Unresolvable ids are dropped rather than rejected: a bug report is worth keeping even when one
   * of its links is stale, and the link rows are a convenience, not the record. A link with nothing
   * left to point at is dropped entirely.
   */
  private async sanitizeBugLinks(projectId: string, links: Body[]): Promise<Body[]> {
    if (!links.length) return links;
    const ids = (key: string) => [...new Set(links.map((l) => String(l?.[key] ?? "")).filter((v) => isUuid(v)))];
    const [testcaseIds, cycleIds, executionIds] = [ids("testcaseId"), ids("cycleId"), ids("executionId")];

    const resolved = async (sql: string, candidates: string[]): Promise<Set<string>> => {
      if (!candidates.length) return new Set();
      const res = await this.db.query<{ id: string }>(sql, [candidates, projectId]);
      return new Set(res.rows.map((row) => String(row.id)));
    };
    const [validTestcases, validCycles, validExecutions] = await Promise.all([
      resolved("SELECT id FROM testcases WHERE id = ANY($1::uuid[]) AND project_id = $2 AND deleted_at IS NULL", testcaseIds),
      resolved("SELECT id FROM cycles WHERE id = ANY($1::uuid[]) AND project_id = $2 AND deleted_at IS NULL", cycleIds),
      resolved(
        `SELECT e.id FROM executions e
           JOIN cycle_items ci ON ci.id = e.cycle_item_id
           JOIN cycles c ON c.id = ci.cycle_id
          WHERE e.id = ANY($1::uuid[]) AND c.project_id = $2 AND e.deleted_at IS NULL`,
        executionIds
      )
    ]);

    const keep = (value: unknown, valid: Set<string>) => (valid.has(String(value ?? "")) ? String(value) : null);
    return links
      .map((link) => ({
        ...link,
        testcaseId: keep(link?.testcaseId, validTestcases),
        cycleId: keep(link?.cycleId, validCycles),
        executionId: keep(link?.executionId, validExecutions)
      }))
      .filter((link) => link.testcaseId || link.cycleId || link.executionId);
  }

  // A blind delete-all-then-reinsert (the pre-Phase-7 shape) can no longer be a real DELETE, and
  // doing it as soft-delete-all-then-reinsert-everything would needlessly churn every unchanged
  // link's id/created_at on every bug edit. Diffs instead: only rows genuinely absent from the new
  // set are soft-deleted, only genuinely new (testcaseId, cycleId) pairs are inserted, and a pair
  // that's already live and unchanged is left completely alone.
  // Diff key/existence checks are done in JS with IS NOT DISTINCT FROM semantics deliberately, not
  // by trusting ON CONFLICT alone: the partial unique index treats two NULL cycle_id rows as
  // non-duplicates (ordinary SQL NULL-distinctness), so a bug linked only to a test case (no run)
  // would otherwise pass every existing-row check as "new," insert a second identical row on this
  // save, a third on the next, forever. Explicitly checking "does a live row already match this
  // exact pair" before ever reaching INSERT closes that regardless of nullability, and as a
  // byproduct also updates a link whose executionId changed in place instead of silently keeping
  // the stale one (ON CONFLICT DO NOTHING would have swallowed that update for a non-null pair).
  private async replaceBugLinks(client: PoolClient, bugId: string, uid: string | null, links: Body[]) {
    const desired = new Map<string, Body>();
    for (const link of links) {
      desired.set(`${link.testcaseId || ""}|${link.cycleId || ""}`, link);
    }
    const existing = await client.query<{ id: string; testcase_id: string | null; cycle_id: string | null; execution_id: string | null }>(
      "SELECT id, testcase_id, cycle_id, execution_id FROM bug_links WHERE bug_id = $1 AND deleted_at IS NULL",
      [bugId]
    );
    const existingByKey = new Map(existing.rows.map((row) => [`${row.testcase_id || ""}|${row.cycle_id || ""}`, row]));

    const staleIds = existing.rows
      .filter((row) => !desired.has(`${row.testcase_id || ""}|${row.cycle_id || ""}`))
      .map((row) => row.id);
    if (staleIds.length) {
      await client.query("UPDATE bug_links SET deleted_at = now(), deleted_by = $2 WHERE id = ANY($1::uuid[]) AND deleted_at IS NULL", [staleIds, uid]);
    }

    for (const [key, link] of desired) {
      const match = existingByKey.get(key);
      const executionId = link.executionId || null;
      if (match) {
        if (executionId !== match.execution_id) {
          await client.query("UPDATE bug_links SET execution_id = $2 WHERE id = $1", [match.id, executionId]);
        }
        continue;
      }
      await client.query(
        `INSERT INTO bug_links (bug_id, testcase_id, cycle_id, execution_id) VALUES ($1,$2,$3,$4)
         ON CONFLICT (bug_id, testcase_id, cycle_id) WHERE deleted_at IS NULL DO NOTHING`,
        [bugId, link.testcaseId || null, link.cycleId || null, executionId]
      );
    }
  }

  /**
   * The severity a caller asked for, refused as caller error when it isn't one we have.
   *
   * V67's bugs_severity_check already stops an unknown value reaching the column, but a raw
   * constraint violation surfaces as a 500 naming nothing. These are exactly the four buckets the
   * project dashboard's bySeverity reports, so a fifth would also be counted by the bugs list and
   * dropped by the dashboard.
   */
  private parseBugPriority(priority: unknown): "P0" | "P1" | "P2" | "P3" | null {
    // Absent, null and "" all mean "untriaged" rather than an error — the field is optional on both
    // create and edit, and the UI's empty option submits "".
    if (priority === undefined || priority === null || priority === "") return null;
    const match = BUG_PRIORITIES.find((p) => p.toLowerCase() === String(priority).trim().toLowerCase());
    if (!match)
      throw new BadRequestException({
        error: `priority must be one of ${BUG_PRIORITIES.join(", ")}`,
        field: "priority"
      });
    return match;
  }

  private parseBugSeverity(severity: unknown): "Critical" | "High" | "Medium" | "Low" | null {
    // Absent, null and "" all mean "not selected" (V130), the same convention as parseBugPriority.
    // This used to return "Medium", which stored a severity nobody had chosen.
    if (severity === undefined || severity === null || severity === "") return null;
    const match = BUG_SEVERITIES.find((s) => s.toLowerCase() === String(severity).trim().toLowerCase());
    if (!match)
      throw new BadRequestException({
        error: `severity must be one of ${BUG_SEVERITIES.join(", ")}`,
        field: "severity"
      });
    return match;
  }

  private parseBugDueDate(dueDate: unknown): string | null {
    // Absent, null and "" all mean "no due date", the same convention as priority/severity.
    if (dueDate === undefined || dueDate === null || dueDate === "") return null;
    const text = typeof dueDate === "string" ? dueDate.trim() : "";
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
    // Round-trip through Date so an impossible day such as 2026-02-30 is refused rather than rolled
    // over to March by Postgres or JS.
    const valid =
      !!match &&
      new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]))).toISOString().slice(0, 10) === text;
    if (!valid) throw new BadRequestException({ error: "dueDate must be a valid date in YYYY-MM-DD format", field: "dueDate" });
    return text;
  }

  /**
   * A due date being set must not be in the past: it would be overdue from the moment it was
   * chosen. The floor is today in UTC minus one day, because the form compares in the user's local
   * calendar and a caller behind UTC can legitimately pick a day that is still "yesterday" in UTC.
   * Callers only pass a date that is new or changed — a bug whose existing date has since gone by
   * (it is overdue) must stay editable without touching it.
   */
  private assertBugDueDateNotInPast(dueDate: string | null): void {
    if (!dueDate) return;
    const now = new Date();
    const floor = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - 1)).toISOString().slice(0, 10);
    if (dueDate < floor) {
      throw new BadRequestException({ error: "dueDate cannot be earlier than today", field: "dueDate" });
    }
  }

  /**
   * The assignee a caller asked for, refused as caller error when they aren't a member of this
   * project. Mirrors bulkAssignExecutions' membership check so bugs and executions share one rule:
   * work assigned to someone who cannot open the project is work nobody can action, and it also
   * closes the cross-tenant case — a real user id from a different project fails the same way as
   * one that doesn't exist.
   */
  private async parseBugAssignee(projectId: string, assigneeId: unknown): Promise<string | null> {
    if (assigneeId === undefined || assigneeId === null || assigneeId === "") return null;
    const id = String(assigneeId);
    if (!isUuid(id)) throw new NotFoundException({ error: "Assignee not found" });
    const member = await this.db.query("SELECT 1 FROM project_members WHERE project_id = $1 AND user_id = $2", [projectId, id]);
    if (!member.rows[0]) throw new BadRequestException({ error: "The assignee must be a member of this project" });
    return id;
  }

  async createBug(projectId: string, userId: string | null | undefined, body: Body) {
    // Deliberately not this.requireUser(userId) — the MCP create_bug tool can call this with a null
    // userId (an API-token caller with no owning user) and must keep working, same as before this
    // link-diffing existed. uid is only ever consumed by replaceBugLinks' UPDATE ... deleted_by
    // branch, which cannot run here (a brand-new bug has no existing links to soft-delete), so
    // passing null through when there is no authenticated user costs nothing.
    const uid = userId || null;
    // A link is required whenever the project actually has test cases/runs to link to — enforced
    // client-side (the UI only lets the field be empty when there's nothing to pick). An empty
    // array is accepted here so reporting a bug is never blocked in a project with no test runs yet.
    validateBoundedField(body.title, "Bug title", BUG_TITLE_MAX_LENGTH);
    validateBoundedField(body.externalUrl, "External URL", BUG_EXTERNAL_URL_MAX_LENGTH);
    const links = await this.sanitizeBugLinks(projectId, normalizeJsonArray(body.links));
    const severity = this.parseBugSeverity(body.severity);
    const priority = this.parseBugPriority(body.priority);
    const assigneeId = await this.parseBugAssignee(projectId, body.assigneeId);
    const dueDate = this.parseBugDueDate(body.dueDate);
    this.assertBugDueDateNotInPast(dueDate);

    // nextBugExternalId reads MAX(trailing number) + 1 in a separate statement from the INSERT
    // below, so two bugs filed for the same project at once can both compute the same id;
    // idx_bugs_project_external then rejects the loser. Retry on exactly that collision,
    // recomputing the id each time — the same shape createTestCase already uses.
    let bugId: string | undefined;
    for (let attempt = 1; ; attempt++) {
      try {
        bugId = await this.db.transaction(async (client) => {
          // Serialize id allocation per project — see insertTestCaseWithClient for why the lock,
          // not just the retry above, is what makes concurrent creates converge instead of both
          // reading the same MAX and colliding again.
          await client.query("SELECT pg_advisory_xact_lock(hashtext($1)::bigint)", [`bug-external-id:${projectId}`]);
          const externalId = await this.legacy.nextBugExternalId(projectId, client);
          const res = await client.query(
            `INSERT INTO bugs (project_id, external_id, execution_id, testcase_id, cycle_id, title, description, external_url, status, severity, priority, reported_by, integration_provider, integration_issue_key, betterbugs_url, assignee_id, due_date)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17::date) RETURNING id`,
            [
              projectId,
              externalId,
              links[0]?.executionId || null,
              links[0]?.testcaseId || null,
              links[0]?.cycleId || null,
              body.title || "Untitled bug",
              body.description || "",
              body.externalUrl || null,
              body.status || "Open",
              severity,
              priority,
              userId || null,
              body.integrationProvider || null,
              body.integrationIssueKey || null,
              body.betterbugsUrl || null,
              assigneeId,
              dueDate
            ]
          );
          const id = res.rows[0].id;
          await this.replaceBugLinks(client, id, uid, links);
          return id;
        });
        break;
      } catch (error) {
        const collided =
          (error as { code?: string })?.code === "23505" &&
          String((error as { constraint?: string })?.constraint || "") === "idx_bugs_project_external";
        if (!collided || attempt >= 5) throw error;
      }
    }
    // After the commit, not inside it: the bug is the record that must exist, and a failure while
    // flipping an execution should not roll back the bug report someone just wrote.
    await this.failLinkedExecutions(projectId, userId, links);
    const created: Body = await this.getBug(bugId as string);
    await this.legacy.logProjectActivity(projectId, uid, "bug_created", "bug", String(created.id), String(created.title ?? ""), {
      status: created.status ?? null,
      severity: created.severity ?? null,
      priority: created.priority ?? null,
      assigneeId: created.assigneeId ?? null,
      assigneeName: created.assigneeName ?? null
    });
    await this.notifyBugChange(projectId, uid, null, created);
    return created;
  }

  /**
   * Bug Details' Activity section reads these rows back through the project activity feed
   * (filtered by entityId), so each meaningful change to a bug is one audit row with the caller as
   * actor: one per status / severity / priority / assignee change, plus a single `bug_updated`
   * naming whichever other fields were edited. Compared against the row as it was before the
   * PATCH, so re-saving an unchanged form logs nothing.
   */
  /**
   * Bug assigned / reassigned / status changed. `before` is null for a freshly created bug (so a
   * bug filed with an assignee is "assigned", and has no status *change*).
   *
   * Assigned vs reassigned follows the previous assignee: none before → assigned, someone else
   * before → reassigned; either way it is the new assignee who is told. A status change goes to the
   * reporter and the current assignee. Both lists are the "resolvers" a future watcher source would
   * be added to.
   */
  private async notifyBugChange(projectId: string, actorId: string | null, before: Body | null, after: Body): Promise<void> {
    try {
      const bugId = String(after.id);
      const label = String(after.externalId || after.title || "bug");
      const link = notificationLinks.bug(projectId, bugId);
      const memberOf = { projectId };
      const assigneeId = after.assigneeId ? String(after.assigneeId) : null;
      const beforeAssigneeId = before?.assigneeId ? String(before.assigneeId) : null;
      if (assigneeId && assigneeId !== beforeAssigneeId) {
        const reassigned = beforeAssigneeId !== null;
        await this.legacy.notifyUsers([assigneeId], {
          type: reassigned ? "bug_reassigned" : "bug_assigned",
          title: reassigned ? notificationMessages.bugReassigned(label) : notificationMessages.bugAssigned(label),
          link,
          actorId,
          memberOf
        });
      }
      if (before && (before.status ?? null) !== (after.status ?? null) && after.status) {
        await this.legacy.notifyUsers([after.reportedBy ? String(after.reportedBy) : null, assigneeId], {
          type: "bug_status_changed",
          title: notificationMessages.bugStatusChanged(label, String(after.status)),
          link,
          actorId,
          memberOf
        });
      }
    } catch (err) {
      this.logger.error(`Bug notification failed — ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  /**
   * "[User Name] replied to your comment." Threads are one level deep, and the UI's Reply button —
   * on the top comment or on any reply — always sends the thread's top comment as the parent. So the
   * stored parent can't say who a reply was aimed at: a reply under Namrata's reply looks identical
   * to a reply to the thread starter. Everyone who has commented in the thread (its top comment's
   * author and every earlier replier) is therefore told, except the person replying. A reply that
   * also @mentions someone is covered by the (stronger) mention notification, so `skipUserIds`
   * leaves those people out. `table` is one of two fixed names, never caller input.
   */
  async notifyCommentReply(opts: {
    table: "bug_comments" | "knowledge_document_comments";
    parentCommentId: string;
    commentId: string;
    projectId: string;
    actorId: string;
    link: NotificationLink;
    skipUserIds?: string[];
  }): Promise<void> {
    try {
      const thread = await this.db.query<{ author_id: string | null }>(
        `SELECT DISTINCT author_id FROM ${opts.table} WHERE (id = $1 OR parent_comment_id = $1) AND is_deleted = false`,
        [opts.parentCommentId]
      );
      const recipients = thread.rows.map((r) => r.author_id).filter((id): id is string => !!id && !opts.skipUserIds?.includes(id));
      if (!recipients.length) return;
      await this.legacy.notifyUsers(recipients, {
        type: "comment_reply",
        title: notificationMessages.commentReplied(await this.legacy.displayNameOf(opts.actorId)),
        link: opts.link,
        dedupeKey: `comment_reply:${opts.commentId}`,
        actorId: opts.actorId,
        memberOf: { projectId: opts.projectId }
      });
    } catch (err) {
      this.logger.error(`Comment reply notification failed — ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  private async notifyBugMentions(projectId: string, actorId: string, bugId: string, commentId: string, mentionedIds: string[]): Promise<void> {
    try {
      if (!mentionedIds.length) return;
      const bug = await this.db.query<{ external_id: string | null; title: string }>("SELECT external_id, title FROM bugs WHERE id = $1", [bugId]);
      const label = bug.rows[0]?.external_id || bug.rows[0]?.title || "bug";
      await this.legacy.notifyUsers(mentionedIds, {
        type: "bug_mentioned",
        title: notificationMessages.bugMentioned(await this.legacy.displayNameOf(actorId), label),
        link: notificationLinks.bug(projectId, bugId),
        dedupeKey: `bug_mention:${commentId}`,
        actorId,
        memberOf: { projectId }
      });
    } catch (err) {
      this.logger.error(`Bug mention notification failed — ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  private async logBugChanges(projectId: string, actorId: string, before: Body, after: Body) {
    const log = (action: string, diff: Body) =>
      this.legacy.logProjectActivity(projectId, actorId, action, "bug", String(after.id), String(after.title ?? ""), diff);
    const same = (a: unknown, b: unknown) => (a ?? null) === (b ?? null);
    if (!same(before.status, after.status)) await log("bug_status_changed", { from: before.status ?? null, to: after.status ?? null });
    if (!same(before.severity, after.severity)) await log("bug_severity_changed", { from: before.severity ?? null, to: after.severity ?? null });
    if (!same(before.priority, after.priority)) await log("bug_priority_changed", { from: before.priority ?? null, to: after.priority ?? null });
    if (!same(before.assigneeId, after.assigneeId)) {
      await log("bug_assignee_changed", {
        fromId: before.assigneeId ?? null,
        fromName: before.assigneeName ?? null,
        toId: after.assigneeId ?? null,
        toName: after.assigneeName ?? null
      });
    }
    const linkKey = (bug: Body) =>
      normalizeJsonArray(bug.links)
        .map((l: Body) => `${l.testcaseId ?? ""}|${l.cycleId ?? ""}|${l.executionId ?? ""}`)
        .sort()
        .join(",");
    const fields = ["title", "description", "externalUrl", "integrationProvider", "integrationIssueKey", "betterbugsUrl", "dueDate"].filter(
      (field) => !same(before[field], after[field])
    );
    if (linkKey(before) !== linkKey(after)) fields.push("links");
    if (fields.length) await log("bug_updated", { fields });
  }

  /**
   * Project members named in a comment as `@Display Name` or `@email`. The comment editor's picker
   * inserts exactly that text (the stored body is Markdown, with no mention markup), and a typed one
   * counts the same, so this matches against the project's own members, longest
   * name first so `@Ann Lee` is not also read as `@Ann`. The `@` must start a word, so the middle
   * of an email address typed as prose never counts as a mention.
   */
  private async bugCommentMentions(projectId: string, text: string): Promise<Array<{ id: string; name: string }>> {
    if (!text.includes("@")) return [];
    const members = await this.db.query<{ id: string; name: string | null; email: string }>(
      `SELECT u.id, NULLIF(TRIM(u.name), '') AS name, u.email
       FROM project_members pm JOIN users u ON u.id = pm.user_id
       WHERE pm.project_id = $1`,
      [projectId]
    );
    const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const candidates = members.rows
      .flatMap((m) => [m.name, m.email].filter((label): label is string => !!label).map((label) => ({ m, label })))
      .sort((a, b) => b.label.length - a.label.length);
    let remaining = text;
    const found = new Map<string, { id: string; name: string }>();
    for (const { m, label } of candidates) {
      const pattern = new RegExp(`(^|[^\\p{L}\\p{N}_.@])@${escape(label)}(?![\\p{L}\\p{N}_])`, "giu");
      if (!pattern.test(remaining)) continue;
      // Blank the matched text out so a shorter member name inside it is not matched again.
      remaining = remaining.replace(pattern, (_match, lead: string) => `${lead} `);
      if (!found.has(String(m.id))) found.set(String(m.id), { id: String(m.id), name: m.name || m.email });
    }
    return Array.from(found.values());
  }

  async getBugForUser(userId: string | null | undefined, bugId: string) {
    await this.requireBugAccess(userId, bugId);
    return this.getBug(bugId);
  }

  /**
   * Project-scoped bug lookup for a shareable Bug Details URL: accepts either the row's uuid or
   * its external id (e.g. "PRO-BUG-12"), the same dual-key resolution getTestCaseForUser already
   * uses for test cases. The project id in the URL is what makes the external id (unique only per
   * project, not globally) resolvable without ambiguity, and makes a bug from another project
   * "not found" here rather than readable by whoever guesses or is handed its code.
   */
  async getBugForUserByIdentifier(userId: string | null | undefined, projectId: string, bugId: string) {
    await this.legacy.requireProjectAccess(this.requireUser(userId), projectId);
    const res = isUuid(bugId)
      ? await this.db.query<{ id: string }>("SELECT id FROM bugs WHERE id = $1 AND project_id = $2 AND deleted_at IS NULL", [bugId, projectId])
      : await this.db.query<{ id: string }>("SELECT id FROM bugs WHERE external_id = $1 AND project_id = $2 AND deleted_at IS NULL", [bugId, projectId]);
    if (!res.rows[0]) throw new NotFoundException({ error: "Bug not found" });
    return this.getBug(res.rows[0].id);
  }

  // Flat discussion on a bug (V129) — the KB comment shape minus threading, anchors and resolution.
  // Routed under /api/projects/:projectId so ProjectWriteLockGuard covers the write, which is why
  // the bug is resolved against the URL's project rather than through requireBugAccess alone.

  private static readonly BUG_COMMENT_MAX_LENGTH = 10000;
  // Per comment, across edits — the same ten FilesInterceptor allows in a single request.
  private static readonly BUG_COMMENT_MAX_ATTACHMENTS = 10;
  // How long after posting the author may still edit (text or files). Deleting has no limit.
  private static readonly BUG_COMMENT_EDIT_WINDOW_MINUTES = 60;
  private static readonly BUG_COMMENT_COLUMNS = "id, bug_id, parent_comment_id, author_id, body, created_at, updated_at";

  private bugCommentView(row: Body, attachments: Body[] = []): Body {
    return {
      id: String(row.id),
      bugId: String(row.bug_id),
      // null for a top-level comment; replies are one level deep (V131).
      parentCommentId: row.parent_comment_id ? String(row.parent_comment_id) : null,
      authorId: row.author_id ? String(row.author_id) : null,
      authorName: row.author_name ? String(row.author_name) : "Unknown",
      body: String(row.body || ""),
      // Both timestamps come from the same now() on insert, and updated_at only moves when an edit
      // actually changes the text or the files (a no-op PATCH leaves it alone), so any gap means edited.
      isEdited: new Date(row.updated_at).getTime() > new Date(row.created_at).getTime(),
      // When the author's edit window closes, so the UI can stop offering Edit. Advisory only:
      // updateBugComment enforces it against the database clock, not this value.
      editableUntil: new Date(new Date(row.created_at).getTime() + BugsService.BUG_COMMENT_EDIT_WINDOW_MINUTES * 60_000).toISOString(),
      attachments,
      createdAt: new Date(row.created_at).toISOString(),
      updatedAt: new Date(row.updated_at).toISOString()
    };
  }

  /** The bug, if it is live and belongs to this project; otherwise the same 404 as a missing bug. */
  private async bugInProject(projectId: string, bugId: string): Promise<{ id: string; title: string }> {
    if (!isUuid(bugId)) throw new NotFoundException({ error: "Bug not found" });
    const res = await this.db.query<{ id: string; title: string }>(
      "SELECT id, title FROM bugs WHERE id = $1 AND project_id = $2 AND deleted_at IS NULL",
      [bugId, projectId]
    );
    if (!res.rows[0]) throw new NotFoundException({ error: "Bug not found" });
    return res.rows[0];
  }

  /** A live comment on this bug, or the 404 a missing one gets. */
  private async bugCommentRow(bugId: string, commentId: string): Promise<Body> {
    if (!isUuid(commentId)) throw new NotFoundException({ error: "Comment not found" });
    const res = await this.db.query(
      `SELECT c.id, c.bug_id, c.parent_comment_id, c.author_id, c.body, c.created_at, c.updated_at,
              COALESCE(NULLIF(TRIM(a.name), ''), a.email) AS author_name,
              c.created_at > now() - make_interval(mins => $3) AS within_edit_window
       FROM bug_comments c
       LEFT JOIN users a ON a.id = c.author_id
       WHERE c.id = $1 AND c.bug_id = $2 AND c.is_deleted = false`,
      [commentId, bugId, BugsService.BUG_COMMENT_EDIT_WINDOW_MINUTES]
    );
    if (!res.rows[0]) throw new NotFoundException({ error: "Comment not found" });
    return res.rows[0];
  }

  /*
   * A comment's files live in the generic `attachments` table as entity_type='bug_comment', exactly
   * as bug evidence does with 'bug'. Keeping them out of 'bug' is what keeps them out of the bug's
   * own Attachments list and out of DELETE /api/bugs/attachments/:id, which any project member may
   * call — removing a comment's file goes through the comment, under the comment's permissions.
   */
  private async bugCommentAttachments(commentIds: string[]): Promise<Map<string, Body[]>> {
    const byComment = new Map<string, Body[]>();
    if (!commentIds.length) return byComment;
    const res = await this.db.query(
      `SELECT id, entity_id, file_name, content_type, file_size, storage_path, created_at
       FROM attachments
       WHERE entity_type = 'bug_comment' AND entity_id = ANY($1::uuid[]) AND deleted_at IS NULL
       ORDER BY created_at ASC, id ASC`,
      [commentIds]
    );
    for (const row of res.rows) {
      const key = String(row.entity_id);
      const list = byComment.get(key) ?? [];
      list.push({
        id: String(row.id),
        fileName: String(row.file_name),
        contentType: row.content_type ? String(row.content_type) : "",
        fileSize: Number(row.file_size ?? 0),
        createdAt: new Date(row.created_at).toISOString(),
        storagePath: String(row.storage_path)
      });
      byComment.set(key, list);
    }
    return byComment;
  }

  /** The client-facing shape: the storage key never leaves the server. */
  private static publicCommentAttachments(list: Body[] = []): Body[] {
    return list.map(({ storagePath: _storagePath, ...rest }) => rest);
  }

  /** Comment text, validated the same way on create and edit. */
  private static bugCommentText(raw: unknown): string {
    // String() would store an object as "[object Object]" and a number as its digits — refuse
    // anything that is not text instead.
    if (raw !== undefined && raw !== null && typeof raw !== "string") {
      throw new BadRequestException({ error: "Comment must be text." });
    }
    const text = ((raw as string | null | undefined) ?? "").trim();
    if (!text) throw new BadRequestException({ error: "Comment cannot be empty." });
    if (text.length > BugsService.BUG_COMMENT_MAX_LENGTH) {
      throw new BadRequestException({ error: "Comment is too long (10,000 character limit)." });
    }
    return text;
  }

  /**
   * `removeAttachmentIds` as JSON (an array) or as a multipart field (a JSON-encoded array, or one
   * bare id). Anything else is a malformed request rather than "remove nothing".
   */
  private static attachmentIdList(raw: unknown): string[] {
    if (raw === undefined || raw === null || raw === "") return [];
    let value: unknown = raw;
    if (typeof value === "string") {
      try {
        value = JSON.parse(value);
      } catch {
        value = [value];
      }
    }
    if (typeof value === "string") value = [value];
    if (!Array.isArray(value) || !value.every((id) => typeof id === "string")) {
      throw new BadRequestException({ error: "removeAttachmentIds must be a list of attachment ids." });
    }
    return Array.from(new Set(value as string[]));
  }

  /** Validates a batch of comment files before anything is stored — all or nothing, like bug evidence. */
  private async assertBugCommentFiles(organizationId: string, files: Array<{ originalname: string; size: number }>, existing: number) {
    if (existing + files.length > BugsService.BUG_COMMENT_MAX_ATTACHMENTS) {
      throw new BadRequestException({
        error: `A comment can have at most ${BugsService.BUG_COMMENT_MAX_ATTACHMENTS} attachments.`
      });
    }
    if (!files.length) return;
    LegacyService.assertValidEvidenceFiles(files, LegacyService.BUG_FILE_MAX_SIZE);
    await this.planLimits.assertStorageAvailable(organizationId, files.reduce((sum, file) => sum + file.size, 0));
  }

  /**
   * Stores already-validated files against a comment. If any write fails, the objects and rows this
   * call already made are removed again before the error propagates, so a failed upload never leaves
   * half its files attached (or billed).
   */
  private async storeBugCommentFiles(
    projectId: string,
    bugId: string,
    commentId: string,
    uid: string,
    files: Array<{ buffer: Buffer; originalname: string; mimetype: string; size: number }>
  ) {
    const stored: Array<{ key: string; id?: string }> = [];
    try {
      for (const file of files) {
        const ext = path.extname(file.originalname).replace(/^\./, "").toLowerCase();
        const entry: { key: string; id?: string } = {
          key: `bugs/${projectId}/${bugId}/comments/${commentId}/${randomUUID()}${ext ? `.${ext}` : ""}`
        };
        // The type the uploader's client claimed is never stored: see common/file-delivery.ts.
        const contentType = safeContentType(file.mimetype, file.originalname);
        await this.storage.put(entry.key, file.buffer, contentType);
        stored.push(entry);
        const res = await this.db.query<{ id: string }>(
          `INSERT INTO attachments (project_id, entity_type, entity_id, file_name, content_type, file_size, storage_path, uploaded_by)
           VALUES ($1, 'bug_comment', $2, $3, $4, $5, $6, $7) RETURNING id`,
          [projectId, commentId, LegacyService.displayFileName(file.originalname), contentType, file.size, entry.key, uid]
        );
        entry.id = res.rows[0].id;
      }
    } catch (err) {
      for (const entry of stored) {
        await this.storage.delete(entry.key).catch(() => undefined);
        if (entry.id) await this.db.query("DELETE FROM attachments WHERE id = $1", [entry.id]).catch(() => undefined);
      }
      throw err;
    }
  }

  /** Destroys the stored objects and soft-deletes the rows, as deleteBugAttachment does for evidence. */
  private async removeBugCommentFiles(files: Body[], uid: string) {
    for (const file of files) {
      await this.storage.delete(String(file.storagePath));
      await this.db.query("UPDATE attachments SET deleted_at = now(), deleted_by = $2 WHERE id = $1 AND deleted_at IS NULL", [file.id, uid]);
    }
  }

  async listBugComments(projectId: string, userId: string | null | undefined, bugId: string) {
    await this.legacy.requireProjectAccess(this.requireUser(userId), projectId);
    await this.bugInProject(projectId, bugId);
    // Flat and oldest first, replies included: grouped by parentCommentId, that is each thread's
    // replies in date order. A reply whose parent has been deleted is left out — deleteBugComment
    // removes a thread's replies with it, so this only covers a reply racing that delete.
    const res = await this.db.query(
      `SELECT c.id, c.bug_id, c.parent_comment_id, c.author_id, c.body, c.created_at, c.updated_at,
              COALESCE(NULLIF(TRIM(a.name), ''), a.email) AS author_name
       FROM bug_comments c
       LEFT JOIN users a ON a.id = c.author_id
       LEFT JOIN bug_comments p ON p.id = c.parent_comment_id
       WHERE c.bug_id = $1 AND c.is_deleted = false
         AND (c.parent_comment_id IS NULL OR p.is_deleted = false)
       ORDER BY c.created_at ASC, c.id ASC`,
      [bugId]
    );
    const files = await this.bugCommentAttachments(res.rows.map((row) => String(row.id)));
    const list = res.rows.map((row) => this.bugCommentView(row, BugsService.publicCommentAttachments(files.get(String(row.id)))));
    return { list, total: list.length };
  }

  /**
   * `parentCommentId` as sent (JSON or a multipart field): null for a top-level comment, otherwise
   * a live, top-level comment on this bug — the same rules and messages as Knowledge Base replies.
   */
  private async bugCommentParent(bugId: string, raw: unknown): Promise<string | null> {
    if (raw === undefined || raw === null || raw === "") return null;
    if (typeof raw !== "string") throw new BadRequestException({ error: "parentCommentId must be a comment id." });
    const gone = new NotFoundException({ error: "The comment you're replying to no longer exists." });
    if (!isUuid(raw)) throw gone;
    const parent = await this.db.query<{ parent_comment_id: string | null }>(
      "SELECT parent_comment_id FROM bug_comments WHERE id = $1 AND bug_id = $2 AND is_deleted = false",
      [raw, bugId]
    );
    if (!parent.rows[0]) throw gone;
    // Threads stay one level deep. The UI never sends this — Reply on a reply targets the thread's
    // top comment — so it only reaches a caller of the API itself.
    if (parent.rows[0].parent_comment_id) {
      throw new BadRequestException({ error: "Reply to the top comment of the thread instead of to another reply." });
    }
    return raw;
  }

  /**
   * JSON `{ body }`, or multipart with a `body` field plus up to ten `files` — one request, so a
   * comment and its files are saved together: if storing a file fails, the comment is removed again
   * rather than left posted without the evidence it refers to. With `parentCommentId` it is a reply.
   */
  async createBugComment(
    projectId: string,
    userId: string | null | undefined,
    bugId: string,
    body: Body,
    files: Array<{ buffer: Buffer; originalname: string; mimetype: string; size: number }> = []
  ) {
    const uid = this.requireUser(userId);
    const project = await this.legacy.requireProjectAccess(uid, projectId);
    const bug = await this.bugInProject(projectId, bugId);
    const text = BugsService.bugCommentText(body?.body);
    const parentCommentId = await this.bugCommentParent(bugId, body?.parentCommentId);
    const uploads = files ?? [];
    await this.assertBugCommentFiles(String(project.organization_id), uploads, 0);

    // The parent is re-checked in the INSERT itself, so a thread deleted since bugCommentParent
    // read it gets the same 404 rather than a reply nobody can see.
    const res = await this.db.query(
      `WITH inserted AS (
         INSERT INTO bug_comments (project_id, bug_id, parent_comment_id, author_id, body)
         -- Typed explicitly: INSERT … SELECT does not infer parameter types from the target columns.
         SELECT $1::uuid, $2::uuid, $5::uuid, $3::uuid, $4::text
         WHERE $5::uuid IS NULL OR EXISTS (
           SELECT 1 FROM bug_comments p
           WHERE p.id = $5::uuid AND p.bug_id = $2::uuid AND p.is_deleted = false AND p.parent_comment_id IS NULL
         )
         RETURNING ${BugsService.BUG_COMMENT_COLUMNS}
       )
       SELECT i.*, COALESCE(NULLIF(TRIM(a.name), ''), a.email) AS author_name
       FROM inserted i
       LEFT JOIN users a ON a.id = i.author_id`,
      [projectId, bugId, uid, text, parentCommentId]
    );
    if (!res.rows[0]) throw new NotFoundException({ error: "The comment you're replying to no longer exists." });
    const commentId = String(res.rows[0].id);
    if (uploads.length) {
      try {
        await this.storeBugCommentFiles(projectId, bugId, commentId, uid, uploads);
      } catch (err) {
        await this.db.query("DELETE FROM bug_comments WHERE id = $1", [commentId]);
        throw err;
      }
    }
    // "replied", as Knowledge Base replies are logged.
    await this.legacy.logProjectActivity(projectId, uid, parentCommentId ? "replied" : "commented", "bug", bugId, bug.title, {
      commentId,
      ...(parentCommentId ? { parentCommentId } : {})
    });
    const mentions = await this.bugCommentMentions(projectId, text);
    for (const mentioned of mentions) {
      await this.legacy.logProjectActivity(projectId, uid, "bug_mentioned", "bug", bugId, bug.title, {
        commentId,
        mentionedUserId: mentioned.id,
        mentionedName: mentioned.name
      });
    }
    await this.notifyBugMentions(projectId, uid, bugId, commentId, mentions.map((m) => m.id));
    if (parentCommentId) {
      await this.notifyCommentReply({
        table: "bug_comments",
        parentCommentId,
        commentId,
        projectId,
        actorId: uid,
        link: notificationLinks.bug(projectId, bugId),
        skipUserIds: mentions.map((m) => m.id)
      });
    }
    const attached = await this.bugCommentAttachments([commentId]);
    return this.bugCommentView(res.rows[0], BugsService.publicCommentAttachments(attached.get(commentId)));
  }

  /**
   * Edits a comment's text and/or its files (`removeAttachmentIds`, new multipart `files`). The
   * author's alone, as in the Knowledge Base: a manager rewriting someone else's words would
   * misattribute them. Moderation is deleteBugComment. Only within BUG_COMMENT_EDIT_WINDOW_MINUTES
   * of posting, so a discussion can't be rewritten after others have read and replied to it.
   */
  async updateBugComment(
    projectId: string,
    userId: string | null | undefined,
    bugId: string,
    commentId: string,
    body: Body,
    files: Array<{ buffer: Buffer; originalname: string; mimetype: string; size: number }> = []
  ) {
    const uid = this.requireUser(userId);
    const project = await this.legacy.requireProjectAccess(uid, projectId);
    const bug = await this.bugInProject(projectId, bugId);
    const comment = await this.bugCommentRow(bugId, commentId);
    if (comment.author_id !== uid) throw new ForbiddenException({ error: "You can only edit your own comments" });
    // Judged by the database clock (bugCommentRow), the same clock that stamped created_at.
    if (!comment.within_edit_window) {
      throw new ForbiddenException({ error: "Comments can only be edited within 1 hour of posting." });
    }

    const text = body?.body === undefined ? null : BugsService.bugCommentText(body.body);
    const removeIds = BugsService.attachmentIdList(body?.removeAttachmentIds);
    const current = (await this.bugCommentAttachments([commentId])).get(commentId) ?? [];
    // Only this comment's own files can be removed through it — an id from another comment or from
    // the bug's evidence is simply not found here.
    const removing = current.filter((file) => removeIds.includes(String(file.id)));
    if (removing.length !== removeIds.length) throw new NotFoundException({ error: "Attachment not found" });
    const uploads = files ?? [];
    await this.assertBugCommentFiles(String(project.organization_id), uploads, current.length - removing.length);

    const textChanged = text !== null && text !== String(comment.body);
    if (!textChanged && !removing.length && !uploads.length) {
      return this.bugCommentView(comment, BugsService.publicCommentAttachments(current));
    }

    // New files first: it is the step that can fail, and nothing destructive has happened yet.
    if (uploads.length) await this.storeBugCommentFiles(projectId, bugId, commentId, uid, uploads);
    await this.removeBugCommentFiles(removing, uid);
    const updated = await this.db.query(
      `UPDATE bug_comments SET body = COALESCE($2, body), updated_at = now()
       WHERE id = $1 AND is_deleted = false
       RETURNING ${BugsService.BUG_COMMENT_COLUMNS}`,
      [commentId, textChanged ? text : null]
    );
    // Deleted by someone else between the read above and this write.
    if (!updated.rows[0]) throw new NotFoundException({ error: "Comment not found" });

    await this.legacy.logProjectActivity(projectId, uid, "comment_edited", "bug", bugId, bug.title, {
      commentId,
      ...(comment.parent_comment_id ? { parentCommentId: String(comment.parent_comment_id) } : {}),
      ...(textChanged ? { textChanged: true } : {}),
      ...(uploads.length ? { attachmentsAdded: uploads.length } : {}),
      ...(removing.length ? { attachmentsRemoved: removing.length } : {})
    });
    // Only people the edit newly names — re-saving a comment must not log the same mention again.
    if (textChanged) {
      const before = new Set((await this.bugCommentMentions(projectId, String(comment.body))).map((m) => m.id));
      for (const mentioned of await this.bugCommentMentions(projectId, text!)) {
        if (before.has(mentioned.id)) continue;
        await this.legacy.logProjectActivity(projectId, uid, "bug_mentioned", "bug", bugId, bug.title, {
          commentId,
          mentionedUserId: mentioned.id,
          mentionedName: mentioned.name
        });
      }
    }
    const attached = await this.bugCommentAttachments([commentId]);
    return this.bugCommentView(
      { ...updated.rows[0], author_name: comment.author_name },
      BugsService.publicCommentAttachments(attached.get(commentId))
    );
  }

  /**
   * Soft-deletes a comment and destroys its files. The author, or a project owner/manager. A
   * top-level comment takes its whole thread with it — replies and their files — as Knowledge Base
   * threads do, so no reply is left hanging under a comment that is gone.
   */
  async deleteBugComment(projectId: string, userId: string | null | undefined, bugId: string, commentId: string) {
    const uid = this.requireUser(userId);
    await this.legacy.requireProjectAccess(uid, projectId);
    const bug = await this.bugInProject(projectId, bugId);
    const comment = await this.bugCommentRow(bugId, commentId);
    this.legacy.kbRequireMutateAccess(await this.legacy.kbProjectRole(uid, projectId), comment.author_id ? String(comment.author_id) : null, uid);

    // A reply has no replies of its own, so for one this matches only itself.
    const deleted = await this.db.query<{ id: string }>(
      `UPDATE bug_comments SET is_deleted = true, deleted_at = now(), updated_at = now()
       WHERE (id = $1 OR parent_comment_id = $1) AND is_deleted = false
       RETURNING id`,
      [commentId]
    );
    const deletedIds = deleted.rows.map((row) => String(row.id));
    // Deleted by someone else between the read above and this write.
    if (!deletedIds.includes(commentId)) throw new NotFoundException({ error: "Comment not found" });
    const files = await this.bugCommentAttachments(deletedIds);
    await this.removeBugCommentFiles(deletedIds.flatMap((id) => files.get(id) ?? []), uid);
    const repliesDeleted = deletedIds.length - 1;
    await this.legacy.logProjectActivity(projectId, uid, "comment_deleted", "bug", bugId, bug.title, {
      commentId,
      authorId: comment.author_id ? String(comment.author_id) : null,
      ...(comment.parent_comment_id ? { parentCommentId: String(comment.parent_comment_id) } : {}),
      ...(repliesDeleted ? { repliesDeleted } : {})
    });
    return { success: true };
  }

  /**
   * One bug by id, without a caller check.
   *
   * Kept unguarded for the four callers that re-read a row they have just written through an
   * already-authorized path (create, update, add link, remove link). Route traffic goes through
   * getBugForUser.
   */
  async getBug(bugId: string) {
    const res = await this.db.query(this.bugSelect("b.id = $1"), [bugId]);
    if (!res.rows[0]) throw new NotFoundException({ error: "Bug not found" });
    const row = res.rows[0];
    return { ...toCamel(row), links: normalizeJsonArray(row.links).map(toCamel), attachments: normalizeJsonArray(row.attachments).map(toCamel) };
  }

  async updateBug(userId: string | null | undefined, bugId: string, body: Body) {
    const uid = this.requireUser(userId);
    const projectId = await this.requireBugAccess(userId, bugId);
    // Same refusal as createBug — an unknown severity on edit hit the same constraint and the same
    // opaque 500. Severity can be cleared since V130, with the same explicit-null-or-"" convention as
    // priority below; an absent key still leaves the stored value alone.
    const clearsSeverity = body.severity === null || body.severity === "";
    const severity = this.parseBugSeverity(body.severity);
    validateBoundedField(body.title, "Bug title", BUG_TITLE_MAX_LENGTH);
    validateBoundedField(body.externalUrl, "External URL", BUG_EXTERNAL_URL_MAX_LENGTH);
    /*
     * Priority is the one field here that can be cleared. COALESCE means "absent leaves it alone",
     * which is right for every other column, but an explicitly sent null has to be able to take a
     * bug back to untriaged — so it gets its own flag rather than another COALESCE.
     */
    const clearsPriority = body.priority === null || body.priority === "";
    const priority = this.parseBugPriority(body.priority);
    // Same explicit-clear convention as priority, and the same membership check as createBug/
    // updateExecution — an assignee who isn't a member of this bug's project is refused, not just
    // hidden from the picker.
    const clearsAssignee = body.assigneeId === null || body.assigneeId === "";
    const assigneeId = await this.parseBugAssignee(projectId, body.assigneeId);
    // Same explicit-clear convention: null or "" removes the date, an absent key leaves it alone.
    const clearsDueDate = body.dueDate === null || body.dueDate === "";
    const dueDate = this.parseBugDueDate(body.dueDate);
    const before = await this.getBug(bugId);
    if (dueDate !== ((before as Body).dueDate ?? null)) this.assertBugDueDateNotInPast(dueDate);
    await this.db.query(
      `UPDATE bugs SET title=COALESCE($2,title), description=COALESCE($3,description), external_url=COALESCE($4,external_url),
       status=COALESCE($5,status), severity=CASE WHEN $14::boolean THEN NULL ELSE COALESCE($6,severity) END, priority=CASE WHEN $10::boolean THEN NULL ELSE COALESCE($11,priority) END,
       integration_provider=COALESCE($7,integration_provider), integration_issue_key=COALESCE($8,integration_issue_key),
       betterbugs_url=COALESCE($9,betterbugs_url),
       assignee_id=CASE WHEN $12::boolean THEN NULL ELSE COALESCE($13,assignee_id) END,
       due_date=CASE WHEN $15::boolean THEN NULL ELSE COALESCE($16::date,due_date) END,
       updated_at=now() WHERE id=$1`,
      [
        bugId,
        body.title || null,
        body.description || null,
        body.externalUrl || null,
        body.status || null,
        severity,
        body.integrationProvider || null,
        body.integrationIssueKey || null,
        body.betterbugsUrl || null,
        clearsPriority,
        priority,
        clearsAssignee,
        assigneeId,
        clearsSeverity,
        clearsDueDate,
        dueDate
      ]
    );
    if (Array.isArray(body.links)) {
      const owner = await this.db.query<{ project_id: string }>("SELECT project_id FROM bugs WHERE id = $1", [bugId]);
      const sanitized = await this.sanitizeBugLinks(String(owner.rows[0]?.project_id ?? ""), normalizeJsonArray(body.links));
      await this.db.transaction((client) => this.replaceBugLinks(client, bugId, uid, sanitized));
    }
    const after = await this.getBug(bugId);
    await this.logBugChanges(projectId, uid, before, after);
    await this.notifyBugChange(projectId, uid, before, after);
    return after;
  }

  async addBugLink(userId: string | null | undefined, bugId: string, body: Body) {
    await this.requireBugAccess(userId, bugId);
    if (!body.testcaseId && !body.cycleId) throw new BadRequestException({ error: "testcaseId or cycleId is required." });
    const testcaseId = body.testcaseId || null;
    const cycleId = body.cycleId || null;
    const executionId = body.executionId || null;
    // IS NOT DISTINCT FROM, not ON CONFLICT alone: the partial unique index treats two NULL
    // cycle_id rows as non-duplicates, so a bug already linked to this test case with no run would
    // otherwise pass as "new" and insert a second identical row — same root cause as
    // replaceBugLinks' own comment above.
    const existing = await this.db.query<{ id: string; execution_id: string | null }>(
      `SELECT id, execution_id FROM bug_links WHERE bug_id = $1 AND deleted_at IS NULL
       AND testcase_id IS NOT DISTINCT FROM $2 AND cycle_id IS NOT DISTINCT FROM $3`,
      [bugId, testcaseId, cycleId]
    );
    if (existing.rows[0]) {
      if (executionId !== existing.rows[0].execution_id) {
        await this.db.query("UPDATE bug_links SET execution_id = $2 WHERE id = $1", [existing.rows[0].id, executionId]);
      }
    } else {
      await this.db.query(
        `INSERT INTO bug_links (bug_id, testcase_id, cycle_id, execution_id) VALUES ($1,$2,$3,$4)
         ON CONFLICT (bug_id, testcase_id, cycle_id) WHERE deleted_at IS NULL DO NOTHING`,
        [bugId, testcaseId, cycleId, executionId]
      );
    }
    // requireBugAccess already resolved this bug's project; re-read it rather than trusting the
    // caller's body, which never carries a project id.
    const owner = await this.db.query<{ project_id: string }>("SELECT project_id FROM bugs WHERE id = $1", [bugId]);
    const projectId = owner.rows[0]?.project_id;
    if (projectId) await this.failLinkedExecutions(String(projectId), userId, [body]);
    return this.getBug(bugId);
  }

  async removeBugLink(userId: string | null | undefined, bugId: string, linkId: string) {
    const uid = this.requireUser(userId);
    await this.requireBugAccess(userId, bugId);
    await this.db.query(
      "UPDATE bug_links SET deleted_at = now(), deleted_by = $3 WHERE id = $1 AND bug_id = $2 AND deleted_at IS NULL",
      [linkId, bugId, uid]
    );
    return this.getBug(bugId);
  }

  async deleteBug(userId: string | null | undefined, bugId: string) {
    const uid = this.requireUser(userId);
    const projectId = await this.requireBugAccess(userId, bugId);
    const res = await this.db.query<{ title: string }>(
      "UPDATE bugs SET deleted_at = now(), deleted_by = $2, updated_at = now() WHERE id = $1 AND deleted_at IS NULL RETURNING title",
      [bugId, uid]
    );
    if (res.rows[0]) await this.legacy.logProjectActivity(projectId, uid, "bug_deleted", "bug", bugId, res.rows[0].title, {});
  }

  // Bug evidence uploads — reuses the generic `attachments` table (entity_type='bug') rather
  // than a dedicated table, since it already models exactly this (project-scoped file metadata
  // pointing at a storage key), and nothing else in the app used it yet.
  async uploadBugAttachments(
    projectId: string,
    userId: string | null | undefined,
    bugId: string,
    files: Array<{ buffer: Buffer; originalname: string; mimetype: string; size: number }>
  ) {
    // Uploading writes a file into the workspace's storage and bills it to that workspace's plan
    // allowance, so it needs a caller who is a member of this project — existence of the bug row
    // is not authorization.
    const uid = this.requireUser(userId);
    const project = await this.legacy.requireProjectAccess(uid, projectId);
    if (!files || files.length === 0) throw new BadRequestException({ error: "No files were uploaded" });
    if (!isUuid(bugId)) throw new NotFoundException({ error: "Bug not found" });
    const bug = await this.db.query("SELECT b.id, b.title FROM bugs b WHERE b.id = $1 AND b.project_id = $2 AND b.deleted_at IS NULL", [bugId, projectId]);
    if (!bug.rows[0]) throw new NotFoundException({ error: "Bug not found" });
    // Counted across every upload to this bug, not per request: Report Bug and Edit Bug send files
    // in batches, so a per-request cap alone would never stop the eleventh.
    const existing = await this.db.query<{ count: string }>(
      "SELECT COUNT(*)::text AS count FROM attachments WHERE entity_type = 'bug' AND entity_id = $1 AND deleted_at IS NULL",
      [bugId]
    );
    if (Number(existing.rows[0].count) + files.length > BugsService.BUG_MAX_ATTACHMENTS) {
      throw new BadRequestException({ error: `A bug can have at most ${BugsService.BUG_MAX_ATTACHMENTS} attachments.` });
    }
    LegacyService.assertValidEvidenceFiles(files, LegacyService.BUG_FILE_MAX_SIZE);
    await this.planLimits.assertStorageAvailable(
      project.organization_id,
      files.reduce((sum, file) => sum + file.size, 0)
    );

    const created: Body[] = [];
    for (const file of files) {
      const ext = path.extname(file.originalname).replace(/^\./, "").toLowerCase();
      const storageKey = `bugs/${projectId}/${bugId}/${randomUUID()}${ext ? `.${ext}` : ""}`;
      const contentType = safeContentType(file.mimetype, file.originalname);
      await this.storage.put(storageKey, file.buffer, contentType);
      const res = await this.db.query(
        `INSERT INTO attachments (project_id, entity_type, entity_id, file_name, content_type, file_size, storage_path, uploaded_by)
         VALUES ($1, 'bug', $2, $3, $4, $5, $6, $7) RETURNING *`,
        [projectId, bugId, LegacyService.displayFileName(file.originalname), contentType, file.size, storageKey, uid]
      );
      created.push(toCamel(res.rows[0]));
      await this.legacy.logProjectActivity(projectId, uid, "bug_attachment_added", "bug", bugId, String(bug.rows[0].title ?? ""), {
        attachmentId: String(res.rows[0].id),
        fileName: String(res.rows[0].file_name)
      });
    }
    return { list: created, total: created.length };
  }

  // `scopeProjectId` keeps a lookup by attachment id from crossing into another project's
  // evidence: the caller has already been authorized for that project, so the row has to
  // belong to it too or it simply isn't found. `entityTypes` is 'bug' unless the caller opts in:
  // only the download widens it to comment files, so the delete route can never reach them.
  private async bugAttachment(attachmentId: string, scopeProjectId?: string, entityTypes: string[] = ["bug"]): Promise<Body> {
    if (!isUuid(attachmentId)) throw new NotFoundException({ error: "Attachment not found" });
    const res = await this.db.query(
      `SELECT * FROM attachments WHERE id = $1 AND entity_type = ANY($3::text[]) AND deleted_at IS NULL
       AND ($2::uuid IS NULL OR project_id = $2::uuid)`,
      [attachmentId, scopeProjectId ?? null, entityTypes]
    );
    if (!res.rows[0]) throw new NotFoundException({ error: "Attachment not found" });
    return res.rows[0];
  }

  async getBugAttachmentAccess(projectId: string, userId: string | null | undefined, attachmentId: string, inline: boolean) {
    // Bug evidence is confidential: an attachment id turning up in a link, a log line or an
    // exported report must not be enough to hand the file to whoever holds it.
    await this.legacy.requireProjectAccess(this.requireUser(userId), projectId);
    const file = await this.bugAttachment(attachmentId, projectId, ["bug", "bug_comment"]);
    if (!file.storage_path || !(await this.storage.exists(file.storage_path))) {
      throw new NotFoundException({ error: "File content is not available" });
    }
    const delivery = resolveFileDelivery(file.content_type, file.file_name, inline);
    const access = await this.storage.getAccessUrl(file.storage_path, { filename: file.file_name, ...delivery });
    return withDelivery(access, delivery, file.file_name);
  }

  async deleteBugAttachment(attachmentId: string, userId?: string | null) {
    // This route carries no project id, so the attachment's own project is what the caller is
    // authorized against. It destroys the stored object — an unauthorized caller here doesn't just
    // read someone's evidence, they lose it for them. The row itself is soft-deleted, not removed:
    // metadata-only (who deleted what, when), since the object is already unrecoverable once
    // storage.delete() below returns — see V115's header comment / Q-AT in the progress log.
    const uid = this.requireUser(userId);
    const file = await this.bugAttachment(attachmentId);
    await this.legacy.requireProjectAccess(uid, String(file.project_id));
    await this.storage.delete(file.storage_path);
    const deleted = await this.db.query(
      "UPDATE attachments SET deleted_at = now(), deleted_by = $2 WHERE id = $1 AND deleted_at IS NULL RETURNING id",
      [attachmentId, uid]
    );
    if (deleted.rows[0]) {
      const owner = await this.db.query<{ title: string }>("SELECT title FROM bugs WHERE id = $1", [file.entity_id]);
      await this.legacy.logProjectActivity(String(file.project_id), uid, "bug_attachment_deleted", "bug", String(file.entity_id), owner.rows[0]?.title ?? null, {
        attachmentId,
        fileName: String(file.file_name)
      });
    }
    return { ok: true };
  }

  async exportBugsPdf(
    userId: string | null | undefined,
    projectId: string,
    body: {
      bugIds?: string[];
      includeDetails?: boolean;
      includeEvidence?: boolean;
      filterSummary?: string;
    } = {}
  ): Promise<{ fileName: string; buffer: Buffer }> {
    const uid = this.requireUser(userId);
    const project = (await this.legacy.requireProjectAccess(uid, projectId)) as Record<string, unknown>;
    const projectName = String(project.name || "Project");
    const userRes = await this.db.query<{ name: string | null; email: string | null }>(
      "SELECT name, email FROM users WHERE id = $1 LIMIT 1",
      [uid]
    );
    const generatedBy = userRes.rows[0]?.name || userRes.rows[0]?.email || "QA Team";

    const allBugs = (await this.listBugs(projectId, {})) as Array<Record<string, any>>;
    const requestedIds = Array.isArray(body.bugIds)
      ? new Set(body.bugIds.map((id) => String(id)))
      : null;
    const bugs = requestedIds
      ? allBugs.filter((b) => requestedIds.has(String(b.id)))
      : allBugs;

    const includeDetails = body.includeDetails !== false;
    const includeEvidence = body.includeEvidence !== false;
    const filterSummary =
      String(body.filterSummary || "").trim() || `All findings (${bugs.length} bugs)`;

    const total = bugs.length;
    const openCount = bugs.filter((b) => b.status === "Open").length;
    const inProgressCount = bugs.filter((b) => b.status === "In Progress").length;
    const reopenedCount = bugs.filter((b) => b.status === "Reopened").length;
    const closedCount = bugs.filter((b) => b.status === "Closed").length;
    const criticalCount = bugs.filter((b) => b.severity === "Critical").length;
    const highCount = bugs.filter((b) => b.severity === "High").length;
    const mediumCount = bugs.filter((b) => b.severity === "Medium").length;
    const lowCount = bugs.filter((b) => b.severity === "Low").length;

    const pillStyle = (kind: "status" | "severity" | "priority", value: string) => {
      const v = value.toLowerCase();
      if (kind === "status") {
        if (v === "open" || v === "reopened") return "background:#fee2e2;color:#b91c1c;border-color:#fca5a5;";
        if (v === "in progress") return "background:#dbeafe;color:#1d4ed8;border-color:#93c5fd;";
        if (v === "closed") return "background:#dcfce7;color:#15803d;border-color:#86efac;";
        return "background:#f1f5f9;color:#475569;border-color:#cbd5e1;";
      }
      if (kind === "severity") {
        if (v === "critical") return "background:#fef2f2;color:#991b1b;border-color:#f87171;";
        if (v === "high") return "background:#ffedd5;color:#c2410c;border-color:#fdba74;";
        if (v === "medium") return "background:#fef9c3;color:#a16207;border-color:#fde047;";
        if (v === "low") return "background:#e0f2fe;color:#0369a1;border-color:#7dd3fc;";
        return "background:#f1f5f9;color:#475569;border-color:#cbd5e1;";
      }
      if (v === "urgent") return "background:#fef2f2;color:#991b1b;border-color:#f87171;";
      if (v === "high") return "background:#ffedd5;color:#c2410c;border-color:#fdba74;";
      if (v === "medium") return "background:#e0f2fe;color:#0369a1;border-color:#7dd3fc;";
      return "background:#f1f5f9;color:#475569;border-color:#cbd5e1;";
    };
    const renderPill = (kind: "status" | "severity" | "priority", value: string) =>
      `<span class="pill" style="${pillStyle(kind, value)}">${escHtml(value)}</span>`;

    const fmtDate = (v: unknown) => (v ? new Date(String(v)).toISOString().slice(0, 10) : "—");
    const generatedAt = new Date().toLocaleString("id-ID", {
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit"
    });

    const summaryRows = bugs
      .map((b, idx) => {
        const links = Array.isArray(b.links) ? b.links : [];
        const attachments = Array.isArray(b.attachments) ? b.attachments : [];
        const linkedCases = links
          .filter((l: any) => l.testcaseExternalId || l.testcaseTitle)
          .map((l: any) => [l.testcaseExternalId, l.testcaseTitle].filter(Boolean).join(" "))
          .join(", ");
        const evidenceTotal = attachments.length + (b.betterbugsUrl ? 1 : 0);
        return `<tr>
          <td class="center">${idx + 1}</td>
          <td class="mono">${escHtml(b.externalId || "—")}</td>
          <td>${escHtml(b.title)}</td>
          <td>${renderPill("status", String(b.status || "Open"))}</td>
          <td>${renderPill("severity", String(b.severity ?? "Unspecified"))}</td>
          <td>${renderPill("priority", String(b.priority ?? "—"))}</td>
          <td>${escHtml(b.assigneeName ?? "Unassigned")}</td>
          <td>${escHtml(linkedCases || "—")}</td>
          <td class="center">${evidenceTotal}</td>
          <td>${escHtml(fmtDate(b.createdAt))}</td>
        </tr>`;
      })
      .join("");

    let detailCards = "";
    if (includeDetails) {
      const renderedCards: string[] = [];
      for (let idx = 0; idx < bugs.length; idx++) {
        const b = bugs[idx];
        const links = Array.isArray(b.links) ? b.links : [];
        const attachments = Array.isArray(b.attachments) ? b.attachments : [];
        const descText = String(b.description || "").trim();
        const linkedList = links
          .map((l: any) => {
            const tc = [l.testcaseExternalId, l.testcaseTitle].filter(Boolean).join(" — ");
            const run = l.cycleName ? `Run: ${l.cycleName}` : "";
            return [tc, run].filter(Boolean).join(" | ");
          })
          .filter(Boolean);

        const imageAttachments = includeEvidence
          ? attachments.filter((a: any) => String(a.contentType || "").startsWith("image/"))
          : [];
        const otherAttachments = includeEvidence
          ? attachments.filter((a: any) => !String(a.contentType || "").startsWith("image/"))
          : [];

        const imgCards: string[] = [];
        for (const att of imageAttachments.slice(0, 6)) {
          let imgTag = "";
          if (att.storagePath && Number(att.fileSize || 0) <= 1_500_000) {
            try {
              const buf = await this.storage.getBuffer(String(att.storagePath));
              const mime = safeContentType(String(att.contentType || "image/png"));
              imgTag = `<img src="data:${mime};base64,${buf.toString("base64")}" alt="${escHtml(att.fileName)}" />`;
            } catch {
              imgTag = "";
            }
          }
          if (imgTag) {
            imgCards.push(
              `<div class="evidence-item">${imgTag}<div class="evidence-caption">${escHtml(att.fileName)}</div></div>`
            );
          }
        }

        const evidenceHtml = includeEvidence
          ? `<div class="evidence-section">
              <div class="sub-label">Evidence / Attachments (${attachments.length})</div>
              ${b.betterbugsUrl ? `<div class="meta-line">BetterBugs: <span class="mono">${escHtml(b.betterbugsUrl)}</span></div>` : ""}
              ${imgCards.length > 0 ? `<div class="evidence-grid">${imgCards.join("")}</div>` : ""}
              ${otherAttachments.length > 0 ? `<ul class="file-list">${otherAttachments.map((att: any) => `<li>${escHtml(att.fileName)} (${Math.max(1, Math.round(Number(att.fileSize || 0) / 1024))} KB)</li>`).join("")}</ul>` : ""}
              ${attachments.length === 0 && !b.betterbugsUrl ? `<div class="muted-note">No evidence attached.</div>` : ""}
            </div>`
          : "";

        renderedCards.push(`
          <div class="bug-card">
            <div class="bug-card-header">
              <div>
                <span class="bug-index">#${idx + 1}</span>
                <span class="bug-key">${escHtml(b.externalId || "BUG")}</span>
                <span class="bug-title">${escHtml(b.title)}</span>
              </div>
              <div class="bug-pills">
                ${renderPill("status", String(b.status || "Open"))}
                ${renderPill("severity", String(b.severity ?? "Unspecified"))}
                ${b.priority ? renderPill("priority", String(b.priority)) : ""}
              </div>
            </div>
            <table class="meta-table">
              <tr>
                <th>Reporter</th><td>${escHtml(b.reporterName || b.reporterEmail || "—")}</td>
                <th>Assignee</th><td>${escHtml(b.assigneeName ?? "Unassigned")}</td>
              </tr>
              <tr>
                <th>Created Date</th><td>${escHtml(fmtDate(b.createdAt))}</td>
                <th>Due Date</th><td>${escHtml(b.dueDate || "—")}</td>
              </tr>
              ${b.integrationIssueKey || b.externalUrl ? `<tr><th>External Tracker</th><td colspan="3">${escHtml([b.integrationIssueKey, b.externalUrl].filter(Boolean).join(" — "))}</td></tr>` : ""}
              ${linkedList.length > 0 ? `<tr><th>Linked Test Cases / Runs</th><td colspan="3">${linkedList.map(escHtml).join("<br/>")}</td></tr>` : ""}
            </table>
            <div class="desc-box">
              <div class="sub-label">Description / Steps &amp; Findings</div>
              <div class="desc-text">${descText ? escHtml(descText).replaceAll("\n", "<br/>") : '<span class="muted-note">No description provided.</span>'}</div>
            </div>
            ${evidenceHtml}
          </div>`);
      }
      detailCards = renderedCards.join("");
    }

    const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Bug Findings Report - ${escHtml(projectName)}</title>
  <style>
    * { box-sizing: border-box; }
    body { font-family: Arial, Helvetica, sans-serif; font-size: 9.5pt; line-height: 1.4; color: #1e293b; margin: 0; }
    .doc-header { border-bottom: 2.5px solid #2b4c7e; padding-bottom: 10px; margin-bottom: 14px; display: flex; justify-content: space-between; align-items: flex-end; gap: 12px; }
    .doc-title { font-size: 14pt; font-weight: 700; color: #1e3a5f; margin: 0 0 3px 0; }
    .doc-subtitle { font-size: 9pt; color: #475569; margin: 0; }
    .doc-meta { text-align: right; font-size: 8pt; color: #475569; }
    .stats-grid { display: grid; grid-template-columns: repeat(5, 1fr); gap: 8px; margin-bottom: 10px; }
    .stat-box { border: 1px solid #cbd5e1; border-radius: 4px; padding: 6px 8px; background: #f8fafc; text-align: center; }
    .stat-label { font-size: 7.5pt; color: #64748b; text-transform: uppercase; font-weight: 700; }
    .stat-val { font-size: 12pt; font-weight: 700; color: #0f172a; margin-top: 2px; }
    .severity-bar { font-size: 8pt; color: #334155; background: #f1f5f9; border: 1px solid #cbd5e1; border-radius: 4px; padding: 5px 10px; margin-bottom: 14px; }
    .section-heading { font-size: 10.5pt; font-weight: 700; color: #1e3a5f; margin: 14px 0 6px 0; border-left: 3.5px solid #3b6998; padding-left: 8px; }
    table.summary-table { width: 100%; border-collapse: collapse; font-size: 8pt; margin-bottom: 16px; }
    table.summary-table th, table.summary-table td { border: 1px solid #cbd5e1; padding: 4px 5px; vertical-align: top; text-align: left; }
    table.summary-table th { background: #3b6998; color: #ffffff; font-weight: 700; }
    table.summary-table tr:nth-child(even) td { background: #f8fafc; }
    .center { text-align: center !important; }
    .mono { font-family: "Courier New", Courier, monospace; font-size: 8pt; }
    .pill { display: inline-block; padding: 1px 6px; border-radius: 999px; border: 1px solid transparent; font-size: 7pt; font-weight: 700; white-space: nowrap; }
    .bug-card { border: 1px solid #cbd5e1; border-radius: 5px; margin-bottom: 12px; break-inside: avoid; page-break-inside: avoid; overflow: hidden; }
    .bug-card-header { background: #f1f5f9; border-bottom: 1px solid #cbd5e1; padding: 6px 10px; display: flex; justify-content: space-between; align-items: center; gap: 8px; }
    .bug-index { font-size: 8pt; color: #64748b; font-weight: 700; margin-right: 5px; }
    .bug-key { font-family: "Courier New", Courier, monospace; font-size: 8.5pt; font-weight: 700; color: #1e3a5f; margin-right: 6px; }
    .bug-title { font-weight: 700; font-size: 9pt; color: #0f172a; }
    .bug-pills { display: flex; gap: 4px; flex-shrink: 0; }
    table.meta-table { width: 100%; border-collapse: collapse; font-size: 8pt; }
    table.meta-table th, table.meta-table td { border-bottom: 1px solid #e2e8f0; border-right: 1px solid #e2e8f0; padding: 4px 8px; text-align: left; }
    table.meta-table th { width: 15%; background: #f8fafc; color: #475569; font-weight: 700; }
    table.meta-table td { width: 35%; }
    .desc-box { padding: 8px 10px; border-bottom: 1px solid #e2e8f0; }
    .sub-label { font-size: 7.5pt; font-weight: 700; text-transform: uppercase; color: #475569; margin-bottom: 4px; }
    .desc-text { font-size: 8.5pt; color: #1e293b; word-break: break-word; }
    .evidence-section { padding: 8px 10px; background: #fcfcfd; }
    .evidence-grid { display: grid; grid-template-columns: repeat(2, 1fr); gap: 8px; margin-top: 6px; }
    .evidence-item { border: 1px solid #cbd5e1; border-radius: 4px; padding: 4px; background: #ffffff; text-align: center; }
    .evidence-item img { max-width: 100%; max-height: 220px; object-fit: contain; display: block; margin: 0 auto 4px auto; }
    .evidence-caption { font-size: 7.5pt; color: #475569; word-break: break-all; }
    .file-list { margin: 4px 0 0 18px; padding: 0; font-size: 8pt; color: #334155; }
    .muted-note { font-size: 8pt; color: #94a3b8; font-style: italic; }
  </style>
</head>
<body>
  <div class="doc-header">
    <div>
      <h1 class="doc-title">BUG FINDINGS &amp; EVIDENCE REPORT</h1>
      <p class="doc-subtitle">Project: <strong>${escHtml(projectName)}</strong> &bull; Scope: ${escHtml(filterSummary)}</p>
    </div>
    <div class="doc-meta">
      <div><strong>Generated by:</strong> ${escHtml(generatedBy)}</div>
      <div><strong>Generated at:</strong> ${escHtml(generatedAt)}</div>
    </div>
  </div>
  <div class="stats-grid">
    <div class="stat-box"><div class="stat-label">Total Bugs</div><div class="stat-val">${total}</div></div>
    <div class="stat-box"><div class="stat-label">Open</div><div class="stat-val" style="color:#b91c1c;">${openCount}</div></div>
    <div class="stat-box"><div class="stat-label">In Progress</div><div class="stat-val" style="color:#1d4ed8;">${inProgressCount}</div></div>
    <div class="stat-box"><div class="stat-label">Reopened</div><div class="stat-val" style="color:#c2410c;">${reopenedCount}</div></div>
    <div class="stat-box"><div class="stat-label">Closed</div><div class="stat-val" style="color:#15803d;">${closedCount}</div></div>
  </div>
  <div class="severity-bar">
    <strong>Severity Breakdown:</strong> &nbsp;
    Critical: <strong>${criticalCount}</strong> &nbsp;&bull;&nbsp;
    High: <strong>${highCount}</strong> &nbsp;&bull;&nbsp;
    Medium: <strong>${mediumCount}</strong> &nbsp;&bull;&nbsp;
    Low: <strong>${lowCount}</strong>
  </div>
  <div class="section-heading">1. Summary Matrix</div>
  <table class="summary-table">
    <thead>
      <tr>
        <th class="center" style="width:26px;">No</th>
        <th style="width:74px;">Bug ID</th>
        <th>Title</th>
        <th style="width:72px;">Status</th>
        <th style="width:66px;">Severity</th>
        <th style="width:62px;">Priority</th>
        <th style="width:88px;">Assignee</th>
        <th style="width:105px;">Linked Cases</th>
        <th class="center" style="width:52px;">Evidence</th>
        <th style="width:68px;">Created</th>
      </tr>
    </thead>
    <tbody>${summaryRows || `<tr><td colspan="10" class="center">No bugs in current scope.</td></tr>`}</tbody>
  </table>
  ${includeDetails ? `<div class="section-heading">2. Detailed Findings &amp; Evidence</div>${detailCards}` : ""}
</body>
</html>`;

    const buffer = await renderPdfFromHtml({
      html,
      footerTemplate: `<div style="width:100%;font-size:8px;color:#64748b;padding:0 12mm;display:flex;justify-content:space-between;"><span>Bug Findings Report — ${escHtml(projectName)}</span><span>Page <span class="pageNumber"></span> of <span class="totalPages"></span></span></div>`,
      margin: { top: "14mm", bottom: "14mm", left: "12mm", right: "12mm" }
    });
    const slug = projectName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "project";
    return { fileName: `bug-report-${slug}.pdf`, buffer };
  }
}
