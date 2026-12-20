import { BadRequestException, ConflictException, ForbiddenException, forwardRef, HttpException, Inject, Injectable, Logger, NotFoundException } from "@nestjs/common";
import type { PoolClient } from "pg";
import { DatabaseService } from "../database/database.service";
import { CustomFieldsService, CustomFieldWriteContext } from "../custom-fields/custom-fields.service";
import { CustomTagsService } from "../custom-tags/custom-tags.service";
import { CustomFieldDefinitionDto } from "../custom-fields/custom-fields.types";
import { SuitesCacheService } from "../cache/suites-cache.service";
import { TestcasesListCacheService } from "../cache/testcases-list-cache.service";
import { canonicalizeImportValue } from "../common/export-i18n";
import { renderPdfFromHtml } from "../common/playwright-rpc.util";
import { buildTestSuiteCasesPdfHtml, escHtml, type SignatureStepForPdf, type TestSuitePdfCaseItem } from "./document-pdf.templates";
import { notificationLinks, notificationMessages } from "./notification-events";
import { IntegrationsLegacyService } from "./integrations-legacy.service";
import { notionPageKey } from "../integration-sync/notion-api";
import { ImportContext, formatCustomFieldExportValue, importSuiteKey, type IntegrationProvider, isUuid, normalizeImportName, normalizeTestcaseIdPrefix, pageNumber, parseSettings, PreparedImportRow, SUITE_NAME_MAX_LENGTH, SUITE_TEXT_MAX_LENGTH, TESTCASE_PRIORITY_NOT_SET, toCamel, UNASSIGNED_SUITE_ID, validateBoundedField, ZYRA_AGENT_NAMES, type Body } from "./legacy.helpers";
import { LegacyService } from "./legacy.service";

@Injectable()
export class TestcasesService {
  private readonly logger = new Logger(TestcasesService.name);

  constructor(
    private readonly db: DatabaseService,
    private readonly suitesCache: SuitesCacheService,
    private readonly testcasesListCache: TestcasesListCacheService,
    @Inject(forwardRef(() => CustomFieldsService)) private readonly customFields: CustomFieldsService,
    @Inject(forwardRef(() => CustomTagsService)) private readonly customTags: CustomTagsService,
    @Inject(forwardRef(() => IntegrationsLegacyService)) private readonly integrations: IntegrationsLegacyService,
    @Inject(forwardRef(() => LegacyService)) private readonly legacy: LegacyService
  ) {}

  private requireUser(userId?: string | null): string {
    if (!userId) throw new BadRequestException({ error: "Authentication required" });
    return userId;
  }

  private async requireSuiteAccess(userId: string | null | undefined, suiteId: string): Promise<string> {
    const uid = this.requireUser(userId);
    // Same answer for a malformed id as for one that doesn't exist — see requireProjectAccess.
    if (!isUuid(suiteId)) throw new NotFoundException({ error: "Suite not found" });
    const res = await this.db.query<{ project_id: string }>(
      "SELECT project_id FROM suites WHERE id = $1 AND deleted_at IS NULL",
      [suiteId]
    );
    if (!res.rows[0]) throw new NotFoundException({ error: "Suite not found" });
    await this.legacy.requireProjectAccess(uid, res.rows[0].project_id);
    return res.rows[0].project_id;
  }

  async listSuitesForUser(userId: string | null | undefined, projectId: string) {
    await this.legacy.requireProjectAccess(this.requireUser(userId), projectId);
    return this.listSuites(projectId);
  }

  /*
   * `test_case_count` stays exactly what it always was — direct children of this suite only —
   * so every existing consumer of it is untouched. `recursive_test_case_count` is additive: the
   * same figure rolled up through the suite's whole subtree, computed via a `WITH RECURSIVE` walk
   * of `suites.parent_id` (the same shape already used for Knowledge Base folders, see
   * `listKnowledgeFolderItems`'s subtree size query).
   *
   * Suites have no write-time cycle guard the way KB folders do (`moveKnowledgeFolder` refuses a
   * move that would create one) — `createSuite`/`updateSuite` accept any `parentId` unconditionally
   * — so this walk carries its own `path` array and stops via `NOT s.id = ANY(path)`. That bounds it
   * to at most one pass over the project's suites even if the data ever contained a cycle, rather
   * than relying on upstream data hygiene this codebase doesn't currently enforce. `project_id = $1`
   * is re-asserted at every step for the same reason: nothing today stops a `parentId` from pointing
   * at another project's suite, so the recursion re-scopes itself rather than trusting the chain.
   */
  async listSuites(projectId: string) {
    const cached = await this.suitesCache.get<ReturnType<typeof toCamel>[]>(projectId);
    if (cached !== undefined) return cached;
    const rows = await this.listSuitesUncached(projectId);
    await this.suitesCache.set(projectId, rows);
    return rows;
  }

  private async listSuitesUncached(projectId: string) {
    const res = await this.db.query(
      `WITH RECURSIVE descendants AS (
         SELECT id AS root_id, id AS node_id, ARRAY[id] AS path FROM suites WHERE project_id = $1 AND deleted_at IS NULL
         UNION ALL
         SELECT d.root_id, s.id, d.path || s.id
         FROM suites s JOIN descendants d ON s.parent_id = d.node_id
         WHERE s.project_id = $1 AND s.deleted_at IS NULL AND NOT s.id = ANY(d.path)
       ),
       recursive_counts AS (
         SELECT d.root_id, COUNT(t.id)::int AS recursive_test_case_count
         FROM descendants d
         LEFT JOIN testcases t ON t.suite_id = d.node_id AND ${LegacyService.countedTestcase("t")}
         GROUP BY d.root_id
       )
       SELECT s.id, s.parent_id, s.name, s.description, s.preconditions, s.position, s.created_at,
              COUNT(t.id)::int AS test_case_count,
              COALESCE(
                (SELECT rc.recursive_test_case_count FROM recursive_counts rc WHERE rc.root_id = s.id),
                0
              )::int AS recursive_test_case_count
       FROM suites s
       LEFT JOIN testcases t ON t.suite_id = s.id AND ${LegacyService.countedTestcase("t")}
       WHERE s.project_id = $1 AND s.deleted_at IS NULL
       GROUP BY s.id
       ORDER BY s.position, s.name`,
      [projectId]
    );
    return res.rows.map(toCamel);
  }

  async createSuiteForUser(userId: string | null | undefined, projectId: string, body: Body) {
    await this.legacy.requireProjectAccess(this.requireUser(userId), projectId);
    return this.createSuite(projectId, body);
  }

  /**
   * The insert itself, without a caller check.
   *
   * Kept unguarded for the three callers that have already decided access: the MCP tool (whose API
   * token is bound to one project, see McpService), the Zyra chat flow, and CSV import — all of which
   * authorized before they got here. Route traffic goes through createSuiteForUser.
   */
  // Once suites were soft-deleted (V110) this stopped being enforced by the database: a parentId
  // pointing at a soft-deleted (or another project's) suite used to raise a loud FK violation on
  // insert; the row still existing now means the FK is satisfied and the write silently succeeds.
  // listSuitesUncached only ever returns live suites, and the frontend's tree builder buckets a
  // suite as either a root (no parentId) or a child listed under its parent (map keyed by
  // parentId) — a suite whose parent is absent from that list is neither, and renders nowhere, for
  // every user, permanently, with no path through the product to notice or recover it. Checked
  // explicitly here rather than left to the FK, which can no longer catch it.
  private async requireLiveSuiteInProject(projectId: string, suiteId: string): Promise<void> {
    if (!isUuid(suiteId)) throw new BadRequestException({ error: "parentId is not a valid suite id" });
    const res = await this.db.query("SELECT id FROM suites WHERE id = $1 AND project_id = $2 AND deleted_at IS NULL", [suiteId, projectId]);
    if (!res.rows[0]) throw new BadRequestException({ error: "parentId does not reference a suite in this project" });
  }

  /**
   * A suite's free-text fields (description, preconditions). `undefined` means "the caller did not send it"
   * and comes back as null, which updateSuite COALESCEs away so the stored text is kept; a string is trimmed
   * and stored ("" clears it); `null` is an explicit clear. Anything else is a client bug, not text.
   */
  private normalizeSuiteText(value: unknown, label: string): string | null {
    if (value === undefined) return null;
    if (value === null) return "";
    if (typeof value !== "string") throw new BadRequestException({ error: `${label} must be a string` });
    const text = value.trim();
    if (text.length > SUITE_TEXT_MAX_LENGTH) {
      throw new BadRequestException({ error: `${label} is too long (${text.length} characters, the limit is ${SUITE_TEXT_MAX_LENGTH})` });
    }
    return text;
  }

  async createSuite(projectId: string, body: Body) {
    const name = String(body.name || "").trim();
    if (!name) throw new BadRequestException({ error: "name is required" });
    validateBoundedField(name, "Suite name", SUITE_NAME_MAX_LENGTH);
    const description = this.normalizeSuiteText(body.description, "Suite description") ?? "";
    const preconditions = this.normalizeSuiteText(body.preconditions, "Suite preconditions") ?? "";
    const parentId = body.parentId || null;
    if (parentId) await this.requireLiveSuiteInProject(projectId, parentId);
    const res = await this.db.query(
      "INSERT INTO suites (project_id, parent_id, name, description, preconditions, position) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id, parent_id, name, description, preconditions, position, created_at",
      [projectId, parentId, name, description, preconditions, Number(body.position || 0)]
    );
    await this.suitesCache.invalidate(projectId);
    await this.testcasesListCache.invalidate(projectId);
    return { ...toCamel(res.rows[0]), testCaseCount: 0, recursiveTestCaseCount: 0 };
  }

  async updateSuite(userId: string | null | undefined, suiteId: string, body: Body) {
    const projectId = await this.requireSuiteAccess(userId, suiteId);
    validateBoundedField(body.name, "Suite name", SUITE_NAME_MAX_LENGTH);
    const description = this.normalizeSuiteText(body.description, "Suite description");
    const preconditions = this.normalizeSuiteText(body.preconditions, "Suite preconditions");
    const parentId = body.parentId ?? null;
    const clearsParentId = body.parentId === null || body.parentId === "";
    if (parentId) await this.requireLiveSuiteInProject(projectId, parentId);
    await this.db.query(
      "UPDATE suites SET name = COALESCE($2, name), parent_id = CASE WHEN $7::boolean THEN NULL ELSE COALESCE($3::uuid, parent_id) END, position = COALESCE($4, position), description = COALESCE($5, description), preconditions = COALESCE($6, preconditions), updated_at = now() WHERE id = $1",
      [suiteId, body.name ?? null, parentId, body.position ?? null, description, preconditions, clearsParentId]
    );
    await this.suitesCache.invalidate(projectId);
    await this.testcasesListCache.invalidate(projectId);
  }

  /**
   * Atomically updates `position` for an ordered list of sibling suites in a single query,
   * preserving hierarchy while persisting drag-and-drop order.
   */
  async reorderSuites(userId: string | null | undefined, projectId: string, body: Body) {
    await this.legacy.requireProjectAccess(this.requireUser(userId), projectId);
    if (!Array.isArray(body.suiteIds) || body.suiteIds.length === 0) {
      throw new BadRequestException("suiteIds must be a non-empty array");
    }
    if (body.suiteIds.length > 500) {
      throw new BadRequestException("Too many suites in reorder request");
    }
    const seen = new Set<string>();
    const orderedIds: string[] = [];
    for (const raw of body.suiteIds) {
      const id = typeof raw === "string" ? raw.trim() : "";
      if (!id || !/^[0-9a-f-]{36}$/i.test(id)) {
        throw new BadRequestException("Each suiteId must be a valid UUID");
      }
      if (!seen.has(id)) {
        seen.add(id);
        orderedIds.push(id);
      }
    }
    const positions = orderedIds.map((_, idx) => idx);
    await this.db.query(
      `UPDATE suites s
       SET position = v.pos, updated_at = now()
       FROM UNNEST($2::uuid[], $3::int[]) AS v(id, pos)
       WHERE s.id = v.id AND s.project_id = $1 AND s.deleted_at IS NULL`,
      [projectId, orderedIds, positions]
    );
    await this.suitesCache.invalidate(projectId);
    await this.testcasesListCache.invalidate(projectId);
    return { ok: true };
  }

  /**
   * Soft-deletes a suite and its whole descendant subtree, instead of the hard `DELETE`s this used
   * to issue (see migrations/V110_suites_soft_delete.sql and the Zyra context integrity progress
   * log's Phase 3/4 inspection for the full audit). `suites.parent_id` used to be `ON DELETE
   * CASCADE`, so the old unconditional `DELETE FROM suites WHERE id = $1` silently destroyed every
   * descendant suite, and — via the further cascade off `testcases` — every version/execution/
   * custom-field/etc. row belonging to a testcase anywhere in that subtree. None of that is a real
   * `DELETE` any more: the subtree is walked explicitly (the same recursive-CTE shape already used
   * by listSuitesUncached/listTestCasesUncached) and both halves become `UPDATE`s.
   *
   * Subtree-wide by design, in both modes — matching what the FK cascade actually did for free
   * before this rewrite, not the one-line literal SQL this replaces (which only ever touched the
   * named suite's *direct* testcases). A narrower, direct-children-only port would leave every
   * descendant suite's testcases pointing at a suite_id that just went invisible (soft-deleted,
   * filtered out of every list) — an active testcase with a ghost suite, unreachable from the tree
   * and not shown as "Unassigned" either. See Q9 in the progress log.
   *
   * mode: "deleteTestcases" soft-deletes every testcase anywhere in the subtree via the exact
   * `deleted_at = now()` idiom deleteTestCase/bulkDeleteTestCases already use — which is what makes
   * this free: V63's BEFORE UPDATE trigger fires on this statement shape already, writing a
   * `change_type='delete'` version row for every affected testcase, so none of
   * testcase_versions/cycle_items→executions/plan_items/custom_field_values/bug_links/
   * testcase_embeddings/automation_sessions/automation_scripts get touched at all — nothing is
   * being DELETEd any more, so nothing cascades away.
   * mode: "moveToDefault" unassigns every testcase anywhere in the subtree (suite_id = NULL) —
   * they survive, just with no suite, matching what "move to default" has always meant, made
   * subtree-wide instead of relying on the FK to do it by accident.
   * Both modes then soft-delete every suite in the subtree, the named one and every descendant,
   * in the same statement.
   */
  async deleteSuite(userId: string | null | undefined, suiteId: string, mode = "moveToDefault") {
    const uid = this.requireUser(userId);
    const projectId = await this.requireSuiteAccess(userId, suiteId);
    await this.db.transaction(async (client) => {
      // Per-project advisory lock, taken first, before anything is read — serializes deleteSuite
      // against itself for a given project (two overlapping-subtree deletes simply queue instead of
      // one reading a subtree the other is mid-mutating). Distinct key namespace from the existing
      // `testcase-external-id:${projectId}` lock so the two never contend over unrelated work.
      //
      // Deliberately narrow (Q12): NOT taken by createSuite/updateSuite(reparent)/resolveImportSuites,
      // so a suite created as a child of this subtree in the small window between this lock being
      // acquired and the subtree being soft-deleted is a real, accepted race — the new suite's
      // parent_id would point at a suite that is about to disappear from every list. This is bounded
      // to the same class of "acted on stale data" race this codebase already tolerates elsewhere
      // (nothing today stops createSuite racing a concurrent updateSuite re-parent either), and is a
      // documented, known gap per Q12's resolution, not an oversight.
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`suite-tree:${projectId}`]);

      const subtree = await client.query<{ id: string }>(
        `WITH RECURSIVE subtree AS (
           SELECT id, ARRAY[id] AS path FROM suites WHERE id = $1 AND project_id = $2 AND deleted_at IS NULL
           UNION ALL
           SELECT s.id, sub.path || s.id
           FROM suites s JOIN subtree sub ON s.parent_id = sub.id
           WHERE s.project_id = $2 AND s.deleted_at IS NULL AND NOT s.id = ANY(sub.path)
         )
         SELECT id FROM subtree`,
        [suiteId, projectId]
      );
      const subtreeIds = subtree.rows.map((row) => row.id);
      // Only reachable via a race: requireSuiteAccess above already confirmed this suite was active,
      // a moment before this transaction's advisory lock was granted. A concurrent deleteSuite on the
      // same suite (or an ancestor) that committed in between makes this re-check under the lock come
      // up empty — treated as "not found" for the same reason an already-soft-deleted suite is,
      // rather than proceeding to update zero rows and reporting success.
      if (!subtreeIds.length) throw new NotFoundException({ error: "Suite not found" });

      if (mode === "deleteTestcases") {
        await client.query(
          `UPDATE testcases SET deleted_at = now(), deleted_by = $2, updated_by = $2, updated_at = now()
           WHERE suite_id = ANY($1::uuid[]) AND deleted_at IS NULL`,
          [subtreeIds, uid]
        );
      } else {
        await client.query(
          `UPDATE testcases SET suite_id = NULL, updated_at = now()
           WHERE suite_id = ANY($1::uuid[]) AND deleted_at IS NULL`,
          [subtreeIds]
        );
      }
      await client.query(
        "UPDATE suites SET deleted_at = now(), deleted_by = $2, updated_at = now() WHERE id = ANY($1::uuid[]) AND deleted_at IS NULL",
        [subtreeIds, uid]
      );
    });
    await this.suitesCache.invalidate(projectId);
    await this.testcasesListCache.invalidate(projectId);
  }

  async listTestCasesForUser(userId: string | null | undefined, projectId: string, query: Body) {
    await this.legacy.requireProjectAccess(this.requireUser(userId), projectId);
    return this.listTestCases(projectId, query);
  }

  /**
   * The rows themselves, without a caller check.
   *
   * Kept unguarded for the MCP tool, whose API token is already bound to a single project. Every row
   * carries the project's custom field values, so route traffic goes through listTestCasesForUser.
   */
  /*
   * Ordered by creation, newest first, with id as the final tiebreaker.
   *
   * Basecamp 10212941059 ("Test Case ID Sequence Is Incorrect After Performing Bulk Actions"): this
   * was `ORDER BY updated_at DESC` alone. A bulk update writes `updated_at = now()` to every selected
   * row in ONE statement, so all of them share a single timestamp — and an ORDER BY whose key is not
   * unique leaves the tied rows in whatever order the plan happens to emit. Under LIMIT/OFFSET that
   * is not merely untidy: the two pages of a 33-case project are two separate queries, so a tied row
   * could be returned on both pages while another was never returned at all.
   *
   * external_id is assigned sequentially at creation, so created_at DESC IS the ID sequence the
   * screen displays, and no edit reshuffles it. exportTestCases deliberately keeps its own
   * most-recently-updated order, which api/import-export.spec.ts pins — it gained only the id
   * tiebreaker, so a bulk update can no longer make two exports of the same data disagree.
   */
  private static encodeTestcaseCursor(createdAt: string | Date, id: string): string {
    const iso = createdAt instanceof Date ? createdAt.toISOString() : new Date(createdAt).toISOString();
    return Buffer.from(JSON.stringify({ c: iso, id }), "utf8").toString("base64url");
  }

  private static decodeTestcaseCursor(raw: string): { createdAt: string; id: string } {
    try {
      const parsed = JSON.parse(Buffer.from(raw, "base64url").toString("utf8"));
      if (
        !parsed ||
        typeof parsed.c !== "string" ||
        Number.isNaN(Date.parse(parsed.c)) ||
        typeof parsed.id !== "string" ||
        !isUuid(parsed.id)
      ) {
        throw new Error("bad cursor shape");
      }
      return { createdAt: parsed.c, id: parsed.id };
    } catch {
      throw new BadRequestException({ error: "Invalid cursor" });
    }
  }

  async listTestCases(projectId: string, query: Body) {
    const limit = pageNumber(query.limit, 100, 0, 500);
    const offset = pageNumber(query.offset, 0, 0, Number.MAX_SAFE_INTEGER);
    const hasCursor = typeof query.cursor === "string" && query.cursor.trim().length > 0;
    // Cacheable only when every filter dimension is absent and cursor is not used — i.e. plain
    // offset pagination through the whole (non-archived) repository.
    const cacheable = !hasCursor && TestcasesService.isNoFilterTestcasesQuery(query);
    if (cacheable) {
      const cached = await this.testcasesListCache.get<{ rows: Body[]; total: number; hasMore?: boolean; nextCursor?: string | null }>(
        projectId,
        limit,
        offset
      );
      if (cached !== undefined) return cached;
    }
    const result = await this.listTestCasesUncached(projectId, query, limit, offset);
    if (cacheable) await this.testcasesListCache.set(projectId, limit, offset, result);
    return result;
  }

  private static isNoFilterTestcasesQuery(query: Body): boolean {
    return (
      !query.suiteId &&
      !query.includeDescendants &&
      !query.status &&
      !query.priority &&
      !query.type &&
      !query.automationStatus &&
      !query.jiraIssueKey &&
      !query.linearIssueKey &&
      !query.notionPageId &&
      !query.search &&
      !query.customFieldFilters &&
      // The cache key is (project, limit, offset) with no sort in it: a sorted page would be answered
      // with the cached default-order rows, so a column sort is never cacheable.
      !query.sortBy &&
      TestcasesService.parseCustomTagIdsParam(query.customTagIds).length === 0 &&
      TestcasesService.parseCommaSeparatedIdsParam(query.ids).length === 0 &&
      String(query.includeArchived ?? "").toLowerCase() !== "true"
    );
  }

  private static parseCustomTagIdsParam(raw: unknown): string[] {
    return TestcasesService.parseCommaSeparatedIdsParam(raw);
  }

  // Shared by customTagIds and ids (buildTestcaseFilterFragments): both accept either the param
  // repeated or one comma-separated value, same as a plain HTML multi-select would produce either
  // way depending on how the caller built the query string.
  private static parseCommaSeparatedIdsParam(raw: unknown): string[] {
    const parts = Array.isArray(raw) ? raw : raw == null ? [] : [raw];
    return [...new Set(parts.flatMap((p) => String(p).split(",")).map((s) => s.trim()).filter(Boolean))];
  }

  /**
   * The WHERE/CTE/join fragments shared by every "which test cases match the current repository
   * filters" caller — the on-screen list (`listTestCasesUncached`) and the CSV/XLSX export
   * (`exportTestCases`), which used to run its own unfiltered query and therefore ignored the suite
   * (and every other) filter a user had selected on screen (Basecamp: "Exporting a specific suite
   * exports all test cases"). Keeping the two in one place means a filter added to one can't quietly
   * stop applying to the other again.
   *
   * All column references are qualified with `testcases.` rather than left bare: `exportTestCases`
   * joins `suites`, which also has `project_id` and `deleted_at` columns, and an unqualified
   * reference to either would be ambiguous. `testcases` itself is always the bare table name (never
   * aliased) in both callers, so `testcases.column` resolves correctly in each.
   */
  private async buildTestcaseFilterFragments(projectId: string, query: Body) {
    const filters: string[] = ["testcases.project_id = $1", "testcases.deleted_at IS NULL"];
    const values: any[] = [projectId];
    /*
     * `suiteId=none` asks for the cases that belong to no suite.
     *
     * There was no way to express that: the filter loop below only builds `suite_id = $n`, and a case
     * with a NULL suite_id therefore matched no suite filter at all — so the "No suites" node in the
     * repository's suite tree had nothing to select with. Cases land unfiled routinely (the create
     * form defaults to no suite, an import with no suite column mapped leaves it null, and Zyra's chat
     * only files a case when the model names a suite), which is Basecamp 10212879823 / 10212867874.
     *
     * Handled before the loop because "none" is a truthy value the loop would otherwise push into a
     * `suite_id = 'none'` comparison against a uuid column.
     */
    const suiteFilter = String(query.suiteId ?? "");
    const wantsUnfiled = suiteFilter.toLowerCase() === UNASSIGNED_SUITE_ID;
    if (wantsUnfiled) filters.push("testcases.suite_id IS NULL");
    /*
     * Anything else in `suiteId` has to be a uuid before it reaches the column. `suite_id` is uuid,
     * so a malformed value (a stale id pasted from a URL, a truncated copy/paste) came back as
     * Postgres 22P02 `invalid input syntax for type uuid` surfacing as a 500 — an unfiltered list
     * request reading to the caller as a server fault rather than a bad parameter.
     */
    if (suiteFilter && !wantsUnfiled && !isUuid(suiteFilter)) {
      throw new BadRequestException({ error: "suiteId must be a valid id" });
    }
    /*
     * `includeDescendants=true` widens a concrete `suiteId` from "this exact suite" to "this suite
     * or any suite nested under it" — parent suites otherwise show none of their children's cases
     * (the repository screen's bug: a parent's badge summed direct children client-side, but the
     * list itself only ever matched `suite_id = $n`).
     *
     * Opt-in and additive on purpose: every other caller of this method (the MCP tool, Zyra, any
     * other e2e spec) keeps matching by exact id unless it asks for the new behavior. It has no
     * effect combined with `suiteId=none` (unfiled has no descendants to speak of) or with no
     * `suiteId` at all (the loop below never reaches the suite column) — both fall through to
     * their existing behavior unchanged.
     *
     * The walk carries its own `path` array and re-asserts `project_id` at every step rather than
     * trusting `suites.parent_id` to behave: nothing in createSuite/updateSuite currently checks
     * that a `parentId` belongs to the same project or refuses one that would form a cycle, so this
     * is the only place that guarantees the recursion can't cross a tenant boundary or spin forever
     * on a cyclic chain — it's bounded to at most one pass over the project's suites either way.
     */
    const includeDescendants = String(query.includeDescendants ?? "").toLowerCase() === "true";
    const wantsSubtree = includeDescendants && !!suiteFilter && !wantsUnfiled;
    let suiteSubtreeCteSql = "";
    if (wantsSubtree) {
      values.push(suiteFilter);
      suiteSubtreeCteSql = `WITH RECURSIVE suite_subtree AS (
         SELECT id, ARRAY[id] AS path FROM suites WHERE id = $${values.length} AND project_id = $1 AND deleted_at IS NULL
         UNION ALL
         SELECT s.id, sub.path || s.id
         FROM suites s JOIN suite_subtree sub ON s.parent_id = sub.id
         WHERE s.project_id = $1 AND s.deleted_at IS NULL AND NOT s.id = ANY(sub.path)
       ) `;
      filters.push("testcases.suite_id IN (SELECT id FROM suite_subtree)");
    }
    /*
     * Archived cases are out of the working list unless they are asked for.
     *
     * "Archived" is the status Zyra's archive operation sets when a user asks it to remove test cases,
     * and it is what the UI's archive action sets. They were still listed by default, so a user who
     * had just archived three cases saw them sitting in the repository and concluded nothing had
     * happened — then asked again and got duplicates (Basecamp 10212766570).
     *
     * Two ways to see them, so nothing is unreachable: `status=Archived` explicitly, or
     * `includeArchived=true` to get the whole repository. repositorySummary is untouched and still
     * counts them into its Deprecated bucket, which is what the screen's DEPRECATED tile reads.
     */
    const statusFilter = String(query.status ?? "").trim();
    const includeArchived =
      statusFilter.toLowerCase() === "archived" || String(query.includeArchived ?? "").toLowerCase() === "true";
    if (!includeArchived) filters.push("testcases.status IS DISTINCT FROM 'Archived'");
    for (const [param, column] of [
      ["suiteId", "suite_id"],
      ["status", "status"],
      ["priority", "priority"],
      ["type", "type"],
      ["testLayer", "test_layer"],
      ["automationStatus", "automation_status"],
      ["jiraIssueKey", "jira_issue_key"],
      ["linearIssueKey", "linear_issue_key"],
      ["notionPageId", "notion_page_id"]
    ] as const) {
      if (param === "suiteId" && (wantsUnfiled || wantsSubtree)) continue;
      if (query[param]) {
        values.push(query[param]);
        // "type" can enter the system with inconsistent casing (e.g. an imported testcase
        // whose source file used "REGRESSION" instead of the app's canonical "Regression") —
        // match case-insensitively so filtering by type still finds it instead of silently
        // returning zero rows.
        filters.push(
          param === "type" || param === "testLayer"
            ? `lower(testcases.${column}) = lower($${values.length})`
            : `testcases.${column} = $${values.length}`
        );
      }
    }
    if (query.search) {
      values.push(`%${String(query.search).toLowerCase()}%`);
      const p = values.length;
      filters.push(
        `(lower(testcases.title) LIKE $${p} OR lower(coalesce(testcases.description, '')) LIKE $${p} OR lower(coalesce(testcases.external_id, '')) LIKE $${p} OR lower(coalesce(testcases.type, '')) LIKE $${p})`
      );
    }

    /*
     * `customTagIds` — comma-separated custom tag ids (or the param repeated). A case matches when it
     * carries ANY of them, the usual meaning of a multi-select filter. An EXISTS rather than a join,
     * so a case with several matching tags is still one row and COUNT(*) OVER () stays honest.
     * Malformed ids are a 400 for the same reason as `suiteId` above: dropping them silently would
     * widen the filter to the whole repository. A well-formed id from another project matches
     * nothing, since testcase_custom_tags only ever links a case to its own project's tags.
     */
    const customTagIds = TestcasesService.parseCustomTagIdsParam(query.customTagIds);
    if (customTagIds.length) {
      if (!customTagIds.every(isUuid)) throw new BadRequestException({ error: "customTagIds must be valid ids" });
      values.push(customTagIds);
      filters.push(
        `EXISTS (SELECT 1 FROM testcase_custom_tags tct WHERE tct.testcase_id = testcases.id AND tct.tag_id = ANY($${values.length}::uuid[]))`
      );
    }

    /*
     * `ids` — an explicit list of test case ids. Used by the repository's "Export" action once the
     * user has ticked specific rows: the on-screen checkboxes previously had no effect on Export at
     * all, which always exported every row matching the suite/column filters regardless of
     * selection. When present, `ids` is meant to scope the result to exactly those rows (the
     * frontend drops every other filter field once something is checked — see getExportUrl), but
     * it is additive here like every other fragment in this method, so a caller that combines it
     * with another filter narrows rather than silently losing the id scoping.
     *
     * Validated the same way as customTagIds above: a malformed id silently ignored would widen an
     * "export only these" request into "export everything" instead of erroring.
     */
    const ids = TestcasesService.parseCommaSeparatedIdsParam(query.ids);
    if (ids.length) {
      if (!ids.every(isUuid)) throw new BadRequestException({ error: "ids must be valid ids" });
      values.push(ids);
      filters.push(`testcases.id = ANY($${values.length}::uuid[])`);
    }

    // Custom field filters join custom_field_values once per condition (each scoped 1:1 by
    // definition_id + testcase_id, so no fan-out risk) — see CustomFieldsService.buildListFilterSql.
    let customFieldJoinSql = "";
    if (query.customFieldFilters) {
      const cf = await this.customFields.buildListFilterSql(projectId, query.customFieldFilters, values.length);
      customFieldJoinSql = cf.joinSql;
      if (cf.whereSql) filters.push(cf.whereSql);
      values.push(...cf.params);
    }

    return { filters, values, suiteSubtreeCteSql, customFieldJoinSql };
  }

  /**
   * Repository table sort (ID/Test case title/Priority) — shared by the on-screen list and export
   * (see exportTestCases) so a sorted export always matches the order the repository is currently
   * showing, the same "export matches the screen" contract the suite/status/etc. filters already
   * follow (buildTestcaseFilterFragments above). `sortBy` is matched against a fixed allow-list
   * rather than interpolated as a column name, so there is no injection surface here even though it
   * lands directly in ORDER BY text.
   *
   * Only three columns are exposed because those are the only three the repository's header offers a
   * sort control for:
   *   - "id": external_id is a text column ("PRO-TC-331"), so a plain text sort would put
   *     "PRO-TC-10" before "PRO-TC-9". Ordering by the numeric suffix instead keeps it a true ID
   *     sequence, matching compareExternalId() on the frontend.
   *   - "priority": ranked P0 (Critical) -> P3 (Low) the same way the priority filter dropdown and
   *     the frontend's comparePriority() already do, not alphabetically (which would put P10-style
   *     values ahead of P2). A legacy/imported value outside P0-P3 sorts after the canonical set;
   *     a missing priority (blank or "Not set") sorts last of all regardless of direction.
   *   - "title": case-insensitive, matching compareTestCaseTitle() on the frontend.
   * `testcases.id` is always the final tiebreaker so paging (and re-exporting the same data) stays
   * stable across identical sort keys.
   *
   * With no `sortBy` at all, this is also the repository's own default view — `created_at DESC` is
   * the ID sequence (external_id is assigned sequentially at creation), newest case first. Export
   * used to hard-code its own, different default (`updated_at DESC` — "most recently updated first"),
   * so editing an old case moved it to the top of every future export while its position on screen
   * never changed ("[Test Cases] Exported Test Cases Lose Their Original Sequence"). Export now
   * shares this same default, so an unsorted export always matches the unsorted repository view.
   */
  private buildTestcaseOrderBySql(query: Body): string {
    const sortDir = String(query.sortDir ?? "").toLowerCase() === "desc" ? "DESC" : "ASC";
    if (query.sortBy === "id") {
      return (
        `(regexp_match(testcases.external_id, '(\\d+)$'))[1]::bigint ${sortDir} NULLS LAST, ` +
        `testcases.external_id ${sortDir}, testcases.id ${sortDir}`
      );
    }
    if (query.sortBy === "title") {
      return `lower(testcases.title) ${sortDir}, testcases.id ${sortDir}`;
    }
    if (query.sortBy === "priority") {
      return (
        // A case with no priority (blank, or the explicit "Not set") sorts after every other case in BOTH
        // directions: it is outside the ranking being reversed, not the lowest rank in it.
        `(CASE WHEN testcases.priority IS NULL OR testcases.priority IN ('', '${TESTCASE_PRIORITY_NOT_SET}') THEN 1 ELSE 0 END) ASC, ` +
        `(CASE WHEN testcases.priority IN ('P0','P1','P2','P3') THEN ` +
        `(CASE testcases.priority WHEN 'P0' THEN 0 WHEN 'P1' THEN 1 WHEN 'P2' THEN 2 WHEN 'P3' THEN 3 END) ` +
        `ELSE 4 END) ${sortDir}, testcases.priority ${sortDir}, testcases.id ${sortDir}`
      );
    }
    return "testcases.created_at ASC, testcases.id ASC";
  }

  private async listTestCasesUncached(projectId: string, query: Body, limit: number, offset: number) {
    await this.legacy.ensureTestcaseCommentsTable();
    const { filters, values, suiteSubtreeCteSql, customFieldJoinSql } = await this.buildTestcaseFilterFragments(projectId, query);
    const cursorRaw = typeof query.cursor === "string" && query.cursor.trim() ? query.cursor.trim() : null;
    if (cursorRaw !== null && query.sortBy) {
      throw new BadRequestException({ error: "cursor pagination is only supported with default sort order" });
    }
    const orderBySql = this.buildTestcaseOrderBySql(query);
    const selectCols = `${suiteSubtreeCteSql}SELECT testcases.id, testcases.external_id, testcases.title, testcases.priority, testcases.type,
              testcases.automation_status, testcases.automation_tags, testcases.status,
              testcases.suite_id, testcases.owner_id, testcases.updated_at, testcases.created_at AS _cursor_created_at,
              testcases.jira_issue_key, testcases.jira_url, testcases.linear_issue_key, testcases.linear_url,
              testcases.notion_page_id, testcases.notion_url,
              testcases.severity, testcases.component, testcases.scenario_type, testcases.test_layer, testcases.description,
              testcases.preconditions, testcases.test_data, testcases.steps, testcases.source_refs,
              COALESCE(
                (SELECT jsonb_object_agg(v.definition_id, v.value) FROM custom_field_values v WHERE v.testcase_id = testcases.id),
                '{}'::jsonb
              ) AS custom_field_values,
              COALESCE(
                (SELECT json_agg(json_build_object('id', ct.id, 'name', ct.name) ORDER BY lower(ct.name))
                 FROM testcase_custom_tags tct JOIN custom_tags ct ON ct.id = tct.tag_id
                 WHERE tct.testcase_id = testcases.id),
                '[]'::json
              ) AS custom_tags,
              COALESCE(
                (SELECT json_agg(json_build_object('id', mr.id, 'reqKey', mr.req_key, 'title', mr.title) ORDER BY mr.created_at ASC, mr.id ASC)
                 FROM testcase_manual_requirements tmr
                 JOIN manual_requirements mr ON mr.id = tmr.requirement_id AND mr.deleted_at IS NULL
                 WHERE tmr.testcase_id = testcases.id),
                '[]'::json
              ) AS manual_requirements,
              (SELECT COUNT(*)::int FROM testcase_comments tc_c WHERE tc_c.testcase_id = testcases.id AND tc_c.resolved = false) AS unresolved_comment_count,
              (SELECT COUNT(*)::int FROM testcase_comments tc_c WHERE tc_c.testcase_id = testcases.id) AS total_comment_count,
              COUNT(*) OVER () AS total_count`;

    if (cursorRaw !== null) {
      const decoded = TestcasesService.decodeTestcaseCursor(cursorRaw);
      values.push(decoded.createdAt, decoded.id);
      filters.push(`(testcases.created_at, testcases.id) > ($${values.length - 1}::timestamptz, $${values.length}::uuid)`);
      const where = filters.join(" AND ");
      values.push(limit + 1);
      const res = await this.db.query(
        `${selectCols} FROM testcases ${customFieldJoinSql} WHERE ${where}
         ORDER BY ${orderBySql} LIMIT $${values.length}`,
        values
      );
      const hasMore = res.rows.length > limit;
      const slice = hasMore ? res.rows.slice(0, limit) : res.rows;
      const last = slice[slice.length - 1];
      const nextCursor =
        hasMore && last && last._cursor_created_at && last.id
          ? TestcasesService.encodeTestcaseCursor(last._cursor_created_at, last.id)
          : null;
      const total = Number(slice[0]?.total_count || 0);
      return {
        rows: slice.map((rawRow) => {
          const row = { ...rawRow };
          delete row.total_count;
          delete row._cursor_created_at;
          return toCamel(row);
        }),
        total,
        hasMore,
        nextCursor,
      };
    }

    const where = filters.join(" AND ");
    values.push(limit, offset);
    // Total comes back as a window function on the same statement rather than a second
    // COUNT(*) query. This endpoint backs the repository table, the suite tree and the run
    // picker, and against a managed Postgres the round trip costs far more than the scan does,
    // so folding two trips into one roughly halves its latency. COUNT(*) OVER () is evaluated
    // after WHERE and before LIMIT, so it still reports every matching row.
    const res = await this.db.query(
      `${selectCols}
       FROM testcases ${customFieldJoinSql} WHERE ${where}
       ORDER BY ${orderBySql} LIMIT $${values.length - 1} OFFSET $${values.length}`,
      values
    );
    let total = Number(res.rows[0]?.total_count || 0);
    if (res.rows.length === 0 && offset > 0) {
      // total_count rides on the returned rows, so a page past the end reports 0 — which a client
      // paging through (or one whose last page was just emptied by a delete) would read as "no
      // matches at all". Ask for the real count so it can step back to the last page that exists.
      const counted = await this.db.query(
        `${suiteSubtreeCteSql}SELECT COUNT(*) AS n FROM testcases ${customFieldJoinSql} WHERE ${where}`,
        values.slice(0, -2)
      );
      total = Number(counted.rows[0]?.n || 0);
    }
    const hasMore = offset + res.rows.length < total;
    const last = res.rows[res.rows.length - 1];
    const nextCursor =
      !query.sortBy && hasMore && last && last._cursor_created_at && last.id
        ? TestcasesService.encodeTestcaseCursor(last._cursor_created_at, last.id)
        : null;
    // total_count and _cursor_created_at are transport metadata, not part of a test case.
    return {
      rows: res.rows.map((rawRow) => {
        const row = { ...rawRow };
        delete row.total_count;
        delete row._cursor_created_at;
        return toCamel(row);
      }),
      total,
      hasMore,
      nextCursor,
    };
  }

  /**
   * `query` carries the same suite/status/priority/type/automationStatus/jira/linear/search/
   * customFieldFilters shape as `listTestCasesForUser` — the repository screen's "Export" button
   * sends whatever suite and filters are currently active on screen, so an export of a selected
   * suite (or a filtered view) matches what the user was looking at instead of silently returning
   * the whole project (Basecamp: "Exporting a specific suite exports all test cases"). An empty/
   * absent query exports the whole project, same as before.
   */
  async exportTestCases(projectId: string, customFieldDefinitions: CustomFieldDefinitionDto[] = [], query: Body = {}): Promise<Body[]> {
    const { filters, values, suiteSubtreeCteSql, customFieldJoinSql } = await this.buildTestcaseFilterFragments(projectId, query);
    const where = filters.join(" AND ");
    // Same order the repository table is currently showing — its default (created_at DESC, the ID
    // sequence) with no sortBy, or its ID/title/priority column sort when one is active. See
    // buildTestcaseOrderBySql for why: export used to hard-code `updated_at DESC` regardless of what
    // was on screen ("[Test Cases] Exported Test Cases Lose Their Original Sequence").
    const orderBySql = this.buildTestcaseOrderBySql(query);
    const res = await this.db.query(
      `${suiteSubtreeCteSql}SELECT testcases.id, testcases.external_id, testcases.title, COALESCE(testcases.description, '') AS description,
              COALESCE(testcases.preconditions, '') AS preconditions,
              testcases.steps, COALESCE(testcases.test_data, '') AS test_data,
              COALESCE(testcases.priority, '') AS priority, COALESCE(testcases.severity, '') AS severity,
              COALESCE(testcases.type, '') AS type, COALESCE(testcases.status, '') AS status,
              COALESCE(s.name, '') AS suite, COALESCE(testcases.component, '') AS component
       FROM testcases
       LEFT JOIN suites s ON s.id = testcases.suite_id AND s.deleted_at IS NULL
       ${customFieldJoinSql}
       WHERE ${where}
       ORDER BY ${orderBySql}`,
      values
    );

    const valuesByTestcase = new Map<string, Map<string, unknown>>();
    if (customFieldDefinitions.length) {
      const valuesRes = await this.db.query<{ testcase_id: string; definition_id: string; value: unknown }>(
        `SELECT cfv.testcase_id, cfv.definition_id, cfv.value
         FROM custom_field_values cfv
         JOIN testcases t ON t.id = cfv.testcase_id
         WHERE t.project_id = $1`,
        [projectId]
      );
      for (const row of valuesRes.rows) {
        if (!valuesByTestcase.has(row.testcase_id)) valuesByTestcase.set(row.testcase_id, new Map());
        valuesByTestcase.get(row.testcase_id)!.set(row.definition_id, row.value);
      }
    }

    return res.rows.map((row) => {
      // safeSteps(), not normalizeJsonArray(): `row.steps` can be either a genuine jsonb array or a
      // JSON-encoded string (the shape the create/edit modal, and now Zyra/MCP, actually persist —
      // see "[Zyra] Test Steps... Missing After Saving Generated Test Cases"), and
      // normalizeJsonArray silently emptied the latter instead of parsing it.
      const parsedSteps = this.legacy.safeSteps(row.steps);
      // Action/Expected Result only take a case with EXACTLY one step, and only when that step has
      // its own action/expectedResult (not a plain legacy string) — the importer's own Action/
      // Expected Result columns are single-step-only (ImportTestCasesModal.tsx's handleImport
      // builds exactly one step from them, with no " | " splitting), so anything joined across
      // several steps into these columns would come back as one garbled step on re-import instead
      // of round-tripping. Every other case (0 steps, a plain-string step, or 2+ steps) keeps using
      // `steps`, in the "action => expected" DSL the importer's Steps column already splits on
      // both "|" and "=>" correctly regardless of step count.
      let steps = "";
      let action = "";
      let expectedResult = "";
      if (parsedSteps.length === 1 && parsedSteps[0] && typeof parsedSteps[0] !== "string") {
        // safeSteps() returns unknown[]; cast like the multi-step branch below (step: any).
        const step: any = parsedSteps[0];
        action = step.action || step.step || step.description || "";
        expectedResult = step.expectedResult || step.expected || "";
      } else {
        steps = parsedSteps
          .map((step: any) => {
            if (typeof step === "string") return step;
            return [step.action || step.step || step.description, step.expectedResult || step.expected]
              .filter(Boolean)
              .join(" => ");
          })
          .filter(Boolean)
          .join(" | ");
      }
      const exportRow: Body = {
        externalId: row.external_id || "",
        title: row.title || "",
        description: row.description || "",
        preconditions: row.preconditions || "",
        steps,
        action,
        expectedResult,
        testData: row.test_data || "",
        priority: row.priority || "",
        severity: row.severity || "",
        type: row.type || "",
        status: row.status || "",
        suite: row.suite || "",
        component: row.component || ""
      };
      for (const definition of customFieldDefinitions) {
        const raw = valuesByTestcase.get(row.id)?.get(definition.id);
        exportRow[`cf_${definition.key}`] = formatCustomFieldExportValue(definition, raw);
      }
      return exportRow;
    });
  }

  async exportTestCasesPdf(
    userId: string | null | undefined,
    projectId: string,
    query: Body = {}
  ): Promise<{ fileName: string; buffer: Buffer }> {
    const uid = this.requireUser(userId);
    const project = (await this.legacy.requireProjectAccess(uid, projectId)) as Record<string, unknown>;
    const projectName = String(project.name || "Project");

    const rawSuiteId = typeof query.suiteId === "string" ? query.suiteId.trim() : "";
    if (!rawSuiteId || !isUuid(rawSuiteId)) {
      throw new BadRequestException({ error: "Pilih Test Suite terlebih dahulu untuk export PDF." });
    }

    const suiteRes = await this.db.query<{ id: string; name: string }>(
      `SELECT id, name FROM suites WHERE id = $1 AND project_id = $2 AND deleted_at IS NULL LIMIT 1`,
      [rawSuiteId, projectId]
    );
    const suite = suiteRes.rows[0];
    if (!suite) {
      throw new NotFoundException({ error: "Test suite not found." });
    }

    const { filters, values, suiteSubtreeCteSql, customFieldJoinSql } = await this.buildTestcaseFilterFragments(projectId, query);
    const where = filters.join(" AND ");
    const orderBySql = this.buildTestcaseOrderBySql(query);

    const casesRes = await this.db.query<{
      id: string;
      external_id: string | null;
      title: string | null;
      component: string | null;
      preconditions: string | null;
      steps: unknown;
      priority: string | null;
      type: string | null;
      scenario_type: string | null;
      status: string | null;
      automation_status: string | null;
    }>(
      `${suiteSubtreeCteSql}SELECT testcases.id, testcases.external_id, testcases.title,
              COALESCE(testcases.component, '') AS component,
              COALESCE(testcases.preconditions, '') AS preconditions,
              testcases.steps,
              COALESCE(testcases.priority, '') AS priority,
              COALESCE(testcases.type, '') AS type,
              COALESCE(testcases.scenario_type, '') AS scenario_type,
              COALESCE(testcases.status, '') AS status,
              COALESCE(testcases.automation_status, '') AS automation_status
       FROM testcases
       LEFT JOIN suites s ON s.id = testcases.suite_id AND s.deleted_at IS NULL
       ${customFieldJoinSql}
       WHERE ${where}
       ORDER BY ${orderBySql}`,
      values
    );

    const tcIds = casesRes.rows.map((r) => r.id);
    const latestExecByTc = new Map<
      string,
      { status: string; actualResult: string; environment: string; buildVersion: string; executedAt: string | null }
    >();
    const defectsByTc = new Map<string, string[]>();
    const defectSeen = new Set<string>();
    const defectCounts = { critical: 0, high: 0, medium: 0, low: 0 };
    let latestEnvironment = "";
    let latestBuildVersion = "";
    let latestTestDate: string | null = null;

    if (tcIds.length > 0) {
      const execRes = await this.db
        .query<{
          testcase_id: string;
          status: string | null;
          actual_result: string | null;
          environment: string | null;
          build_version: string | null;
          executed_at: string | null;
        }>(
          `SELECT DISTINCT ON (ci.testcase_id)
                  ci.testcase_id,
                  e.status,
                  e.actual_result,
                  c.environment,
                  c.build_version,
                  COALESCE(e.executed_at, e.updated_at)::text AS executed_at
           FROM executions e
           JOIN cycle_items ci ON ci.id = e.cycle_item_id
           JOIN cycles c ON c.id = ci.cycle_id
           WHERE ci.testcase_id = ANY($1::uuid[])
             AND e.deleted_at IS NULL
             AND ci.deleted_at IS NULL
             AND c.deleted_at IS NULL
           ORDER BY ci.testcase_id, COALESCE(e.executed_at, e.updated_at) DESC NULLS LAST`,
          [tcIds]
        )
        .catch(() => ({ rows: [] }));

      for (const ex of execRes.rows) {
        latestExecByTc.set(ex.testcase_id, {
          status: ex.status || "",
          actualResult: ex.actual_result || "",
          environment: ex.environment || "",
          buildVersion: ex.build_version || "",
          executedAt: ex.executed_at || null,
        });
        if (!latestEnvironment && ex.environment) latestEnvironment = ex.environment;
        if (!latestBuildVersion && ex.build_version) latestBuildVersion = ex.build_version;
        if (ex.executed_at && (!latestTestDate || ex.executed_at > latestTestDate)) {
          latestTestDate = ex.executed_at;
        }
      }

      const bugRes = await this.db
        .query<{
          bug_id: string;
          testcase_id: string;
          external_id: string | null;
          title: string | null;
          severity: string | null;
        }>(
          `SELECT b.id AS bug_id,
                  bl.testcase_id,
                  b.external_id,
                  b.title,
                  b.severity
           FROM bug_links bl
           JOIN bugs b ON b.id = bl.bug_id
           WHERE bl.testcase_id = ANY($1::uuid[])
             AND bl.deleted_at IS NULL
             AND b.deleted_at IS NULL`,
          [tcIds]
        )
        .catch(() => ({ rows: [] }));

      for (const bug of bugRes.rows) {
        const label = bug.external_id || bug.title || "BUG";
        const list = defectsByTc.get(bug.testcase_id) ?? [];
        if (!list.includes(label)) list.push(label);
        defectsByTc.set(bug.testcase_id, list);

        if (!defectSeen.has(bug.bug_id)) {
          defectSeen.add(bug.bug_id);
          const sev = String(bug.severity || "").trim().toLowerCase();
          if (sev === "critical") defectCounts.critical += 1;
          else if (sev === "high") defectCounts.high += 1;
          else if (sev === "medium") defectCounts.medium += 1;
          else if (sev === "low") defectCounts.low += 1;
        }
      }
    }

    const cases: TestSuitePdfCaseItem[] = casesRes.rows.map((row) => {
      const parsedSteps = this.legacy.safeSteps(row.steps);
      const formattedSteps = parsedSteps
        .map((step: any) => {
          if (typeof step === "string") {
            return { action: step, expectedResult: "" };
          }
          const action = String(step?.action || step?.step || step?.description || "").trim();
          const expectedResult = String(step?.expectedResult || step?.expected || "").trim();
          return { action, expectedResult };
        })
        .filter((s) => s.action || s.expectedResult);

      const latestExec = latestExecByTc.get(row.id);

      return {
        externalId: row.external_id || "",
        title: row.title || "",
        moduleName: row.component || suite.name || "",
        preconditions: row.preconditions || "",
        testData: "",
        steps: formattedSteps,
        priority: row.priority || "",
        type: row.scenario_type || row.type || "",
        status: row.status || "",
        automationStatus: row.automation_status || "",
        actualResult: latestExec?.actualResult || "",
        executionResult: latestExec?.status || "",
        defectLinks: defectsByTc.get(row.id) ?? [],
        evidence: "",
        notes: "",
      };
    });

    const sigRes = await this.db.query<{
      slot_key: string;
      status: string;
      signed_name: string | null;
      signature_data_url: string | null;
      signed_at: string | null;
    }>(
      `SELECT s.slot_key, s.status, s.signed_name, s.signature_data_url, s.signed_at
       FROM document_signature_workflows w
       JOIN document_signature_steps s ON s.workflow_id = w.id
       WHERE w.project_id = $1 AND w.doc_type = 'test_suite_cases' AND w.doc_id = $2
       ORDER BY s.step_order ASC`,
      [projectId, suite.id]
    );

    const sigSteps: SignatureStepForPdf[] = sigRes.rows.map((r) => ({
      slotKey: r.slot_key,
      status: r.status,
      signedName: r.signed_name,
      signatureDataUrl: r.signature_data_url,
      signedAt: r.signed_at,
    }));

    const hasIdsFilter = Boolean(typeof query.ids === "string" && query.ids.trim());
    const selectionNote = hasIdsFilter ? `${cases.length} test case terpilih` : undefined;
    const rawIncludePo = typeof query.includePo === "string" ? query.includePo.trim().toLowerCase() : "";
    const includePo =
      rawIncludePo === "true" || rawIncludePo === "1"
        ? true
        : rawIncludePo === "false" || rawIncludePo === "0"
        ? false
        : /\buat\b/i.test(suite.name || "");
    const poName = typeof query.poName === "string" ? query.poName.trim().slice(0, 120) : "";
    const exportedAtLabel = new Date().toLocaleDateString("id-ID", {
      day: "2-digit",
      month: "long",
      year: "numeric",
    });

    const testDateLabel = latestTestDate
      ? new Date(latestTestDate).toLocaleDateString("id-ID", {
          day: "2-digit",
          month: "short",
          year: "numeric",
        })
      : exportedAtLabel;

    const html = buildTestSuiteCasesPdfHtml({
      projectName,
      suiteName: suite.name || "Test Suite",
      exportedAtLabel,
      selectionNote,
      includePo,
      poName,
      environment: latestEnvironment,
      buildVersion: latestBuildVersion,
      testingType: typeof query.testingType === "string" ? query.testingType.trim() : "",
      testDateLabel,
      defectCounts,
      cases,
      steps: sigSteps,
    });

    const buffer = await renderPdfFromHtml({
      html,
      landscape: true,
      footerTemplate: `<div style="width:100%;font-size:7.5px;color:#64748b;padding:0 7mm;display:flex;justify-content:space-between;"><span>${escHtml(projectName)} · ${escHtml(suite.name || "Test Suite")}</span><span>Page <span class="pageNumber"></span> of <span class="totalPages"></span></span></div>`,
      margin: { top: "8mm", bottom: "11mm", left: "7mm", right: "7mm" },
    });

    const safeSuiteName = String(suite.name || "Suite")
      .replace(/[\\/:*?"<>|]+/g, " ")
      .replace(/\s+/g, " ")
      .trim() || "Suite";

    void this.legacy.logProjectActivity(projectId, uid, "exported_pdf", "suite", suite.id, suite.name, {
      count: cases.length,
    });

    return {
      fileName: `Test Scenario - ${safeSuiteName}.pdf`,
      buffer,
    };
  }

  /**
   * One test case, scoped to a project the caller can reach.
   *
   * The project id is not redundant with the test case id: it is what makes this answerable without
   * a second round trip, and it means a case belonging to another project is "not found" here rather
   * than readable by whoever guesses its uuid.
   *
   * Accepts either the row's uuid or its external id (e.g. "PRO-TC-319") — the latter is what a Zyra
   * citation actually carries (see zyraSourceRefIndex, which keys a testcase ref by externalId, never
   * the uuid), so a testcaseId that isn't a uuid falls back to matching external_id instead of 404ing
   * outright. Same dual-key resolution findProjectTestcase already uses for Zyra's own operations.
   */
  async getTestCaseForUser(userId: string | null | undefined, projectId: string, testcaseId: string) {
    await this.legacy.requireProjectAccess(this.requireUser(userId), projectId);
    const res = isUuid(testcaseId)
      ? await this.db.query("SELECT * FROM testcases WHERE id = $1 AND project_id = $2 AND deleted_at IS NULL", [testcaseId, projectId])
      : await this.db.query("SELECT * FROM testcases WHERE external_id = $1 AND project_id = $2 AND deleted_at IS NULL", [testcaseId, projectId]);
    if (!res.rows[0]) throw new NotFoundException({ error: "Test case not found" });
    return this.attachManualRequirements(res.rows[0]);
  }

  /**
   * One test case by id alone, without a caller check.
   *
   * Kept unguarded for the Zyra chat flow, which re-reads a row it has just written through an
   * already-authorized path. Route traffic goes through getTestCaseForUser.
   */
  async getTestCase(id: string): Promise<Body> {
    const res = await this.db.query("SELECT * FROM testcases WHERE id = $1 AND deleted_at IS NULL", [id]);
    if (!res.rows[0]) throw new NotFoundException({ error: "Test case not found" });
    return this.attachManualRequirements(res.rows[0]);
  }

  private async attachManualRequirements(tcRow: Record<string, unknown>): Promise<Body> {
    const tc: Body = toCamel(tcRow);
    const reqRes = await this.db.query<{ id: string; req_key: string; title: string }>(
      `SELECT mr.id, mr.req_key, mr.title
       FROM testcase_manual_requirements tmr
       JOIN manual_requirements mr ON mr.id = tmr.requirement_id AND mr.deleted_at IS NULL
       WHERE tmr.testcase_id = $1
       ORDER BY mr.created_at ASC, mr.id ASC`,
      [tc.id]
    );
    tc.manualRequirements = reqRes.rows.map((r) => ({ id: r.id, reqKey: r.req_key, title: r.title }));
    return tc;
  }

  private async syncManualRequirementsForTestCase(
    projectId: string,
    testcaseId: string,
    rawIds: unknown,
    client: PoolClient
  ) {
    const ids = Array.isArray(rawIds)
      ? Array.from(new Set(rawIds.filter((v): v is string => typeof v === "string" && isUuid(v))))
      : [];
    await client.query(
      `DELETE FROM testcase_manual_requirements WHERE project_id = $1 AND testcase_id = $2`,
      [projectId, testcaseId]
    );
    if (ids.length === 0) return;
    const validRes = await client.query<{ id: string }>(
      `SELECT id FROM manual_requirements WHERE project_id = $1 AND id = ANY($2::uuid[]) AND deleted_at IS NULL`,
      [projectId, ids]
    );
    for (const row of validRes.rows) {
      await client.query(
        `INSERT INTO testcase_manual_requirements (project_id, requirement_id, testcase_id)
         VALUES ($1, $2, $3)
         ON CONFLICT (requirement_id, testcase_id) DO NOTHING`,
        [projectId, row.id, testcaseId]
      );
    }
  }

  /**
   * Confirms the caller may reach this project AND that the case actually belongs to it.
   *
   * Both halves matter. requireUser alone — which is all these handlers used to do — lets any signed-in
   * user edit or delete another tenant's case by uuid. Authorizing only the project in the URL is not
   * enough either: the case id is separate input, so a caller could pass their own project alongside
   * someone else's case id and have the check pass.
   */
  private async requireTestCaseAccess(userId: string | null | undefined, projectId: string, testcaseId: string) {
    await this.legacy.requireProjectAccess(this.requireUser(userId), projectId);
    if (!isUuid(testcaseId)) throw new NotFoundException({ error: "Test case not found" });
    const res = await this.db.query("SELECT id FROM testcases WHERE id = $1 AND project_id = $2 AND deleted_at IS NULL", [
      testcaseId,
      projectId
    ]);
    if (!res.rows[0]) throw new NotFoundException({ error: "Test case not found" });
  }

  async createTestCaseForUser(userId: string | null | undefined, projectId: string, body: Body) {
    await this.legacy.requireProjectAccess(this.requireUser(userId), projectId);
    return this.createTestCase(projectId, userId, body);
  }

  async updateTestCaseForUser(userId: string | null | undefined, projectId: string, testcaseId: string, body: Body) {
    await this.requireTestCaseAccess(userId, projectId, testcaseId);
    if (body.externalId !== undefined) {
      await this.legacy.requireProjectAccess(userId, projectId);
    }
    return this.updateTestCase(testcaseId, userId, body);
  }

  async duplicateTestCaseForUser(userId: string | null | undefined, projectId: string, testcaseId: string) {
    await this.requireTestCaseAccess(userId, projectId, testcaseId);
    return this.duplicateTestCase(testcaseId, userId);
  }

  async deleteTestCaseForUser(userId: string | null | undefined, projectId: string, testcaseId: string) {
    await this.requireTestCaseAccess(userId, projectId, testcaseId);
    return this.deleteTestCase(testcaseId, userId);
  }

  /**
   * The insert itself, without a project check.
   *
   * Kept unguarded for the callers that have already decided access: the MCP tool (token bound to one
   * project), the Zyra chat flow, and CSV import. Route traffic goes through createTestCaseForUser.
   */
  /*
   * Every length-bounded column on `testcases`, with the width its migration actually declares.
   *
   * Basecamp 10226376787 came in as "Internal Server Error When Adding a Long Description to Test Case
   * Details". The description is TEXT and cannot overflow — the screenshot shows the long text was in
   * the TITLE, which is VARCHAR(512). Nothing bounded it, so Postgres raised 22001
   * (string_data_right_truncation) and, with no handler for that code, the create answered 500.
   *
   * Title was simply the field the reporter happened to use. All fourteen of these are reachable
   * through the API with no validation between the caller and the column, so each one was its own
   * latent 500 — the same defect class as the Knowledge Base folder rename (Basecamp 10199204536).
   *
   * Kept as data next to the widths rather than as scattered `if` blocks so a future ALTER that widens
   * or adds a column has exactly one place to stay in step with.
   */
  static readonly TESTCASE_FIELD_LIMITS: ReadonlyArray<{ field: string; label: string; max: number }> = [
    { field: "automationRepo", label: "Automation repo", max: 1024 },
    { field: "title", label: "Title", max: 512 },
    { field: "automationPath", label: "Automation path", max: 512 },
    { field: "automationTestName", label: "Automation test name", max: 512 },
    { field: "automationTags", label: "Automation tags", max: 512 },
    { field: "component", label: "Component", max: 255 },
    { field: "automationFramework", label: "Automation framework", max: 64 },
    { field: "estimatedDuration", label: "Estimated duration", max: 64 },
    { field: "severity", label: "Severity", max: 32 },
    { field: "type", label: "Type", max: 32 },
    { field: "status", label: "Status", max: 32 },
    { field: "automationStatus", label: "Automation type", max: 32 },
    { field: "externalId", label: "Test case ID", max: 32 },
    { field: "priority", label: "Priority", max: 8 }
  ];

  /*
   * Estimated duration: plain minutes ("90") or an hours/minutes form ("2h", "45m", "2h 30m").
   *
   * Basecamp 10226363759 reported that this field "accepts invalid text and special characters". It was
   * worse than that: the frontend has always sent `estimatedDuration` on create and update, and the
   * backend had NO reference to it anywhere, so the V7 `estimated_duration VARCHAR(64)` column was dead
   * and every value typed was silently discarded. It accepted anything because it stored nothing.
   *
   * Now persisted and bounded to a shape a report could add up. An empty value is allowed and clears
   * the field, because "no estimate yet" is a legitimate answer.
   */
  private static readonly DURATION_MINUTES = "m|min|mins|minute|minutes";
  private static readonly DURATION_HOURS = "h|hr|hrs|hour|hours";
  /*
   * Deliberately accepts the spellings the form itself suggests. The input's placeholder is "e.g. 10 min",
   * so a pattern that took only "10m" would have made the product's own guidance invalid — the field
   * would reject exactly what it told the user to type.
   */
  private static readonly ESTIMATED_DURATION_RE = new RegExp(
    `^(?:\\d{1,4}` +
    `|\\d{1,4}\\s*(?:${TestcasesService.DURATION_HOURS})(?:\\s*\\d{1,2}\\s*(?:${TestcasesService.DURATION_MINUTES}))?` +
    `|\\d{1,4}\\s*(?:${TestcasesService.DURATION_MINUTES}))$`,
    "i"
  );

  private normalizeEstimatedDuration(raw: unknown): string | null {
    if (raw === undefined || raw === null) return null;
    const value = String(raw).trim();
    if (!value) return "";
    if (!TestcasesService.ESTIMATED_DURATION_RE.test(value)) {
      throw new BadRequestException({
        error: 'Estimated duration must be minutes ("90") or hours and minutes ("2h", "2h 30m")'
      });
    }
    return value;
  }

  /**
   * Refuses an over-long value before it can reach a bounded column.
   *
   * Only fields actually present in the body are checked, so a PATCH that omits a field is untouched.
   * The message names the field and the limit — a bare "Internal server error" told the reporter
   * nothing about which of fourteen inputs to shorten.
   */
  assertTestcaseFieldLengths(body: Body): void {
    for (const { field, label, max } of TestcasesService.TESTCASE_FIELD_LIMITS) {
      const raw = body[field];
      if (raw === undefined || raw === null) continue;
      const value = String(raw);
      if (value.length > max) {
        throw new BadRequestException({ error: `${label} must be at most ${max} characters` });
      }
    }
  }

  /**
   * Converts a truncation error into a field-level 400 instead of a 500.
   *
   * A backstop, not the primary guard: assertTestcaseFieldLengths above is what callers should hit.
   * This exists because the same tables are written by import, Zyra and the MCP tool, and any path
   * that grows a new column tomorrow would otherwise reintroduce the 500 this card was raised for.
   */
  private rethrowTruncationAs400(error: unknown): never {
    if ((error as { code?: string })?.code === "22001") {
      throw new BadRequestException({
        error: "One of the fields is too long for the field it is stored in. Shorten it and try again."
      });
    }
    throw error as Error;
  }

  async createTestCase(projectId: string, actorId: string | null | undefined, body: Body) {
    const uid = this.requireUser(actorId);
    this.assertTestcaseFieldLengths(body);
    // nextExternalId reads MAX(trailing number) + 1 in a separate statement from the INSERT below,
    // so two creates racing in the same project both read the same MAX and both try to write
    // "<KEY>-TC-<n>". idx_testcases_project_external then rejects the loser, and the caller got a
    // bare 500 — reachable by two people adding cases at once, a double-clicked Save, or an import
    // running while someone types. Retry on exactly that collision, recomputing the id each time,
    // which is the same shape insertProjectWithUniqueKey already uses for project keys.
    //
    // Only when the id was allocated for the caller: an externalId they supplied themselves that
    // collides is their input to correct, and silently renumbering it would lose what they asked for.
    for (let attempt = 1; ; attempt++) {
      try {
        return await this.insertTestCase(projectId, uid, body);
      } catch (error) {
        const collided =
          !body.externalId &&
          (error as { code?: string })?.code === "23505" &&
          String((error as { constraint?: string })?.constraint || "") === "idx_testcases_project_external";
        // A value too long for its column is the caller's to fix, not something to retry.
        if ((error as { code?: string })?.code === "22001") this.rethrowTruncationAs400(error);
        if (!collided || attempt >= 5) throw error;
      }
    }
  }

  // Extracted so a caller that needs several inserts atomic with each other (the Zyra review-batch
  // save, below) can run them all against one shared client/transaction instead of each opening its
  // own — insertTestCase itself just wraps this in a single-statement transaction as before.
  async insertTestCaseWithClient(client: PoolClient, projectId: string, uid: string, body: Body) {
    // Serialize id allocation per project. Reading MAX(n)+1 and inserting are two statements, so
    // without this every concurrent create in a project reads the same MAX and all but one lose to
    // idx_testcases_project_external. Retrying alone does not converge: the losers re-read the same
    // MAX together and collide again, which is why this lock — not the retry above — is the fix.
    //
    // Transaction-scoped, so it releases on COMMIT or ROLLBACK with no unlock to leak, and keyed on
    // the project so creates in different projects never wait on each other. Skipped entirely when
    // the caller pinned their own externalId, since nothing is being allocated. Re-acquiring this same
    // lock more than once for the same project within one transaction (e.g. several creates in a
    // Zyra batch save) is safe — pg_advisory_xact_lock is re-entrant for the same backend/transaction.
    if (!body.externalId) {
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1)::bigint)", [`testcase-external-id:${projectId}`]);
    }
    const externalId =
      body.externalId ||
      (await this.legacy.nextExternalId(projectId, body.testcaseIdPrefix, client, body.testcaseIdCategoryPrefix));
    const res = await client.query(
      `INSERT INTO testcases
       (project_id, suite_id, external_id, title, description, preconditions, postconditions, steps, test_data,
        priority, severity, type, automation_status, automation_repo, automation_path, automation_test_name,
        automation_framework, automation_tags, owner_id, component, status, jira_issue_key, jira_url,
        linear_issue_key, linear_url, attachments, created_by, updated_by, estimated_duration, source_refs,
        notion_page_id, notion_url, scenario_type, test_layer)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$27,$28,$29::jsonb,$30,$31,$32,$33)
       RETURNING *`,
      [
        projectId,
        body.suiteId || null,
        externalId,
        body.title || "Untitled test case",
        body.description || "",
        body.preconditions || "",
        body.postconditions || "",
        JSON.stringify(body.steps || body.stepsJson || []),
        body.testData || "",
        // `priority`/`type`/`automationStatus` only fall back to their defaults when the caller
        // never mentioned the field at all (import, Zyra and the MCP tool all either resolve a
        // real value themselves or omit the key entirely, relying on this default). A caller that
        // sends the key with an empty/falsy value — the Create Test Case form, whose Suite/Type/
        // Priority/Automation Type start on an unselected placeholder — means it explicitly, and
        // that must be honored rather than silently replaced with a value the user never chose.
        // priority is NOT NULL (V2_test_cases_and_suites.sql), so "explicitly blank" is "" here,
        // not null; type/automation_status are nullable and use null the same way severity/
        // component already do below.
        body.priority !== undefined ? body.priority || "" : TESTCASE_PRIORITY_NOT_SET,
        body.severity || null,
        body.type !== undefined ? body.type || null : "Functional",
        body.automationStatus !== undefined ? body.automationStatus || null : "Not Automated",
        body.automationRepo || null,
        body.automationPath || null,
        body.automationTestName || null,
        body.automationFramework || null,
        body.automationTags || null,
        body.ownerId || null,
        body.component || null,
        body.status || "Draft",
        body.jiraIssueKey || null,
        body.jiraUrl || null,
        body.linearIssueKey || null,
        body.linearUrl || null,
        body.attachments || null,
        uid,
        this.normalizeEstimatedDuration(body.estimatedDuration),
        JSON.stringify(LegacyService.sanitizeSourceRefsInput(body.sourceRefs)),
        body.notionPageId || null,
        body.notionUrl || null,
        body.scenarioType || null,
        body.testLayer || null
      ]
    );
    const row = res.rows[0];
    // "skip-if-disabled": on a Launch-plan project this silently no-ops rather than
    // throwing, so ordinary test case creation is never blocked by billing state.
    // testCaseIsNew: true — row.id was just returned by the INSERT above in this same
    // transaction, so it cannot already have custom field values; skips the pointless
    // "existing values" read setValuesWithContext would otherwise always find empty.
    await this.customFields.setValuesForTestCase(uid, projectId, row.id, body.customFieldValues || {}, client, "skip-if-disabled", {
      testCaseIsNew: true
    });
    await this.customTags.setTagsForTestCase(projectId, row.id, Array.isArray(body.customTagIds) ? body.customTagIds : [], client);
    if (body.manualRequirementIds !== undefined) {
      await this.syncManualRequirementsForTestCase(projectId, row.id, body.manualRequirementIds, client);
    }
    // NOT enqueued here: this method also runs nested inside zyraSave's shared transaction
    // (via processZyraSaveEntriesSequential/Batched), where the embedding worker — a separate
    // connection — could query for this row before that outer transaction commits and find
    // nothing, mismarking it 'unsupported' (terminal, per rag-embedding.processor.ts's own
    // comment on that status). Every caller of this method enqueues itself once its own
    // outermost transaction has actually committed: insertTestCase below, and zyraSave.
    return row;
  }

  private async insertTestCase(projectId: string, uid: string, body: Body) {
    const created = await this.db.transaction(async (client) => this.insertTestCaseWithClient(client, projectId, uid, body));
    await this.legacy.logProjectActivity(projectId, uid, "testcase_created", "testcase", created.id, `${created.external_id} - ${created.title}`, { after: toCamel(created) });
    await this.suitesCache.invalidate(projectId);
    await this.testcasesListCache.invalidate(projectId);
    this.legacy.enqueueTestcaseEmbedding(projectId, created.id, "created");
    return toCamel(created);
  }

  // Import used to create test cases one HTTP request at a time, each costing ~5 DB round
  // trips (prefix lookup, MAX(external_id), insert, custom fields, activity row) — a
  // 500-row sheet meant thousands of sequential round trips, which is why importing crawled.
  // A batch now costs one request and a handful of statements.
  static readonly MAX_BULK_TESTCASES = 500;

  async bulkCreateTestCases(projectId: string, actorId: string | null | undefined, body: Body) {
    const uid = this.requireUser(actorId);
    const incoming: Body[] = Array.isArray(body.testcases)
      ? body.testcases.filter((row: unknown): row is Body => !!row && typeof row === "object")
      : [];
    if (!incoming.length) return { created: [], createdCount: 0 };
    if (incoming.length > TestcasesService.MAX_BULK_TESTCASES) {
      throw new BadRequestException({
        error: `A batch is limited to ${TestcasesService.MAX_BULK_TESTCASES} test cases — send larger imports as several batches.`
      });
    }

    /*
     * Every row is bounded before the batch runs, and the row number is named.
     *
     * The INSERT ... SELECT below casts each text column to its varchar width, so one over-long value
     * anywhere in the batch raises 22001 and — as the comment on that statement already noted — fails
     * exactly like the single insert did, i.e. as a 500. Worse here: the whole transaction rolls back,
     * so an import of 500 rows dies on row 400 with nothing written and no indication which row or
     * which field was at fault. Checked up front, and the message names both.
     */
    for (const [index, row] of incoming.entries()) {
      try {
        this.assertTestcaseFieldLengths(row);
      } catch (error) {
        const detail = (error as { response?: { error?: string } })?.response?.error ?? "a field is too long";
        throw new BadRequestException({ error: `Row ${index + 1}: ${detail}` });
      }
    }

    const created = await this.db.transaction(async (client) => {
      // Serialize external-id allocation per project: MAX()+1 alone lets two concurrent
      // imports claim the same block and lose one to the (project_id, external_id) unique
      // index. Advisory lock is transaction-scoped, so it releases on commit or rollback.
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`testcase-external-id:${projectId}`]);
      const key = await this.legacy.externalIdPrefix(projectId, body.testcaseIdPrefix, client);
      const startSeq = await this.legacy.maxExternalIdSeq(projectId, key, client);

      // external_id is derived from the row's index, so it also keys created rows back to
      // their source row below — RETURNING order is not guaranteed to match the input.
      const externalIdFor = (index: number) => `${key}-TC-${startSeq + index + 1}`;
      const payload = incoming.map((row, index) => ({
        ord: index,
        suite_id: row.suiteId || null,
        external_id: row.externalId || externalIdFor(index),
        title: row.title || "Untitled test case",
        description: row.description || "",
        preconditions: row.preconditions || "",
        postconditions: row.postconditions || "",
        steps: row.steps || row.stepsJson || [],
        test_data: row.testData || "",
        priority: row.priority || TESTCASE_PRIORITY_NOT_SET,
        severity: row.severity || null,
        type: row.type || "Functional",
        automation_status: row.automationStatus || "Not Automated",
        automation_repo: row.automationRepo || null,
        automation_path: row.automationPath || null,
        automation_test_name: row.automationTestName || null,
        automation_framework: row.automationFramework || null,
        automation_tags: row.automationTags || null,
        owner_id: row.ownerId || null,
        component: row.component || null,
        scenario_type: row.scenarioType || null,
        test_layer: row.testLayer || null,
        status: row.status || "Draft",
        jira_issue_key: row.jiraIssueKey || null,
        jira_url: row.jiraUrl || null,
        linear_issue_key: row.linearIssueKey || null,
        linear_url: row.linearUrl || null,
        notion_page_id: row.notionPageId || null,
        notion_url: row.notionUrl || null,
        attachments: row.attachments || null
      }));

      // Whole batch as one jsonb parameter rather than 26 placeholders per row, which would
      // otherwise approach Postgres' parameter ceiling on a full batch. The BEFORE INSERT
      // trigger still fills search_vector per row, and text columns take the assignment cast
      // to their varchar widths (over-long values raise the same error as the single insert).
      const res = await client.query(
        `INSERT INTO testcases
           (project_id, suite_id, external_id, title, description, preconditions, postconditions, steps, test_data,
            priority, severity, type, automation_status, automation_repo, automation_path, automation_test_name,
            automation_framework, automation_tags, owner_id, component, scenario_type, test_layer, status, jira_issue_key, jira_url,
            linear_issue_key, linear_url, notion_page_id, notion_url, attachments, created_by, updated_by, created_at)
         SELECT $1::uuid, r.suite_id, r.external_id, r.title, r.description, r.preconditions, r.postconditions,
                r.steps, r.test_data, r.priority, r.severity, r.type, r.automation_status, r.automation_repo,
                r.automation_path, r.automation_test_name, r.automation_framework, r.automation_tags, r.owner_id,
                r.component, r.scenario_type, r.test_layer, r.status, r.jira_issue_key, r.jira_url, r.linear_issue_key, r.linear_url,
                r.notion_page_id, r.notion_url, r.attachments, $2::uuid, $2::uuid,
                now() + (r.ord * interval '1 millisecond')
         FROM jsonb_to_recordset($3::jsonb) AS r(
           ord int, suite_id uuid, external_id text, title text, description text, preconditions text,
           postconditions text, steps jsonb, test_data text, priority text, severity text, type text,
           automation_status text, automation_repo text, automation_path text, automation_test_name text,
           automation_framework text, automation_tags text, owner_id uuid, component text, scenario_type text, test_layer text, status text,
           jira_issue_key text, jira_url text, linear_issue_key text, linear_url text, notion_page_id text, notion_url text, attachments text
         )
         ORDER BY r.ord
         RETURNING *`,
        [projectId, uid, JSON.stringify(payload)]
      );

      // Only rows that actually carry custom field values pay for a round trip here, so a
      // plain import (the common case) stays at the statement count above.
      const idByExternalId = new Map<string, string>(res.rows.map((row) => [row.external_id, row.id]));
      for (const [index, row] of incoming.entries()) {
        const values = row.customFieldValues;
        if (!values || typeof values !== "object" || !Object.keys(values).length) continue;
        const testcaseId = idByExternalId.get(payload[index].external_id);
        if (!testcaseId) continue;
        // testCaseIsNew: true — testcaseId came straight out of the bulk INSERT's own
        // RETURNING rows a few lines up, in this same transaction: it cannot have prior values.
        await this.customFields.setValuesForTestCase(uid, projectId, testcaseId, values, client, "skip-if-disabled", {
          testCaseIsNew: true
        });
      }
      return res.rows;
    });

    // One activity row for the batch, matching how bulk delete records itself — an entry per
    // imported case would bury the rest of the project's history.
    await this.legacy.logProjectActivity(projectId, uid, "testcase_bulk_created", "testcase", null, null, {
      testcaseIds: created.map((row) => row.id),
      count: created.length
    });
    await this.suitesCache.invalidate(projectId);
    await this.testcasesListCache.invalidate(projectId);
    return { created: created.map(toCamel), createdCount: created.length };
  }

  /**
   * Imports a whole file's worth of test cases in a fixed handful of database round trips.
   *
   * Each row used to be its own POST /testcases from the browser, and each of those ran a dozen
   * statements of its own — the access check, the id allocation, the insert, the custom field writes,
   * an activity log entry. On this deployment that is essentially the entire cost of the feature: the
   * database is remote and answers a statement in roughly 290ms, against the ~3ms it spends actually
   * running one, so a 500-row file spent something close to half an hour waiting on the network to
   * repeat work that never varied per row.
   *
   * So nothing here is per row. Everything checkable without the database is checked in memory first,
   * and what survives is written with a set-based statement per kind of thing: the suites, the test
   * cases, their custom field values and the activity log entries each go in as one
   * jsonb_to_recordset insert no matter how many rows the chunk holds.
   *
   * Row-level reporting is unchanged — a row that cannot be imported is named in `errors` and every
   * other row still lands. Validation catches that up front. In the rare case where the batch insert
   * itself is rejected, the chunk is rolled back and replayed a row at a time, so the responsible row
   * is named instead of taking its thousand neighbours down with it.
   */
  async importTestCases(userId: string | null | undefined, projectId: string, body: Body) {
    // Refuses outright rather than tying up a connection on a file nobody meant to send.
    const MAX_ROWS = 20000;
    // Rows per transaction. The statement count per chunk is fixed, so this no longer buys much time;
    // it bounds how long the per-project id lock is held against other people adding test cases, and
    // how large a single jsonb payload gets.
    const CHUNK_SIZE = 1000;

    const uid = this.requireUser(userId);
    const project = await this.legacy.requireProjectAccess(uid, projectId);

    const rows: Body[] = Array.isArray(body?.rows) ? body.rows : [];
    if (!rows.length) throw new BadRequestException({ error: "rows must be a non-empty array" });
    if (rows.length > MAX_ROWS) {
      throw new BadRequestException({ error: `An import is limited to ${MAX_ROWS} rows per request.` });
    }

    // The suite the user had open when they hit Import. Rows that leave the suite column blank are
    // parented directly to it; rows that name a suite of their own get that suite created/resolved
    // as a CHILD of this one instead of at the project root, so importing from inside a suite always
    // lands the file's structure under it rather than scattering new root-level suites. It arrives as
    // client input like everything else, so it is confirmed to be a suite in THIS project before any
    // row is parented to it.
    let defaultSuiteId: string | null = null;
    if (body?.defaultSuiteId) {
      const candidate = String(body.defaultSuiteId);
      const owned = isUuid(candidate)
        ? await this.db.query("SELECT 1 FROM suites WHERE id = $1 AND project_id = $2 AND deleted_at IS NULL", [candidate, projectId])
        : { rows: [] };
      if (!owned.rows[0]) throw new BadRequestException({ error: "defaultSuiteId is not a suite in this project" });
      defaultSuiteId = candidate;
    }

    // One query in place of the client's paginated walk of the entire project, 500 rows per HTTP
    // request. Titles come back raw and are normalized here rather than in SQL because Postgres's \s
    // class and JavaScript's do not cover the same code points, and this set has to agree exactly
    // with the browser's own duplicate preview.
    const existingTitles = await this.db.query<{ title: string }>(
      "SELECT title FROM testcases WHERE project_id = $1 AND deleted_at IS NULL",
      [projectId]
    );
    const titlesInProject = new Set(existingTitles.rows.map((row) => normalizeImportName(row.title)));
    const titlesInFile = new Set<string>();

    const suiteRows = await this.db.query<{ id: string; parent_id: string | null; name: string }>(
      "SELECT id, parent_id, name FROM suites WHERE project_id = $1 AND deleted_at IS NULL",
      [projectId]
    );
    const suiteIdByKey = new Map(suiteRows.rows.map((row) => [importSuiteKey(row.name, row.parent_id), row.id]));

    // Null when the workspace's plan has custom fields switched off, which is the same "silently skip
    // rather than block the import" answer createTestCase gives through its "skip-if-disabled" mode.
    const customFieldContext = await this.customFields.loadWriteContext(projectId);

    const settings = parseSettings(project.settings);
    const idPrefix =
      normalizeTestcaseIdPrefix(body?.testcaseIdPrefix) ||
      normalizeTestcaseIdPrefix(settings.testcaseIdPrefix) ||
      normalizeTestcaseIdPrefix(project.key) ||
      "TC";

    const errors: { row: number; message: string }[] = [];
    const expandSuiteIds = new Set<string>();
    let imported = 0;

    const ctx: ImportContext = {
      projectId,
      uid,
      organizationId: project.organization_id,
      idPrefix,
      defaultSuiteId,
      suiteIdByKey,
      expandSuiteIds,
      customFieldContext
    };

    for (let start = 0; start < rows.length; start += CHUNK_SIZE) {
      const chunk = rows.slice(start, start + CHUNK_SIZE);

      // Validated before a connection is even opened. None of it needs the database, and a chunk that
      // turns out to be entirely invalid then costs no round trips at all.
      const prepared: PreparedImportRow[] = [];
      for (const [index, raw] of chunk.entries()) {
        const outcome = this.prepareImportRow(raw, start + index, titlesInProject, titlesInFile, customFieldContext);
        if (outcome.error) errors.push({ row: outcome.rowNumber, message: outcome.error });
        else if (outcome.prepared) prepared.push(outcome.prepared);
      }
      if (!prepared.length) continue;

      await this.db.transaction(async (client) => {
        // The same lock createTestCase takes, held once for the chunk instead of once per row. It is
        // what actually serialises id allocation for a project.
        await client.query("SELECT pg_advisory_xact_lock(hashtext($1)::bigint)", [`testcase-external-id:${projectId}`]);
        // Re-read per chunk, not once for the import: the lock only lives as long as this
        // transaction, so another writer can allocate ids between chunks.
        const maxRes = await client.query<{ n: string }>(
          "SELECT COALESCE(MAX((regexp_match(external_id, '\\d+$'))[1]::int), 0) AS n FROM testcases WHERE project_id = $1 AND external_id LIKE $2",
          [projectId, `${idPrefix}-TC-%`]
        );
        const startNumber = Number(maxRes.rows[0]?.n || 0) + 1;

        // Both caches are written to while the chunk is being inserted, so they are snapshotted to be
        // put back if it rolls back — otherwise the replay below would resolve suite names to ids
        // that the rollback has just taken away.
        const suiteSnapshot = new Map(ctx.suiteIdByKey);
        const expandSnapshot = new Set(ctx.expandSuiteIds);

        await client.query("SAVEPOINT import_chunk");
        try {
          await this.resolveImportSuites(client, ctx, prepared);
          const created = await this.insertImportChunk(client, ctx, prepared, startNumber);
          await client.query("RELEASE SAVEPOINT import_chunk");
          imported += created;
        } catch (error) {
          await client.query("ROLLBACK TO SAVEPOINT import_chunk");
          await client.query("RELEASE SAVEPOINT import_chunk");
          ctx.suiteIdByKey.clear();
          for (const [key, id] of suiteSnapshot) ctx.suiteIdByKey.set(key, id);
          ctx.expandSuiteIds.clear();
          for (const id of expandSnapshot) ctx.expandSuiteIds.add(id);

          // A batch insert is all or nothing, so anything that got past validation would otherwise
          // cost the whole chunk. Replaying a row at a time is slow, but it only happens when
          // something genuinely unexpected is in the file, and it is the only way to name the row
          // responsible rather than failing its thousand neighbours alongside it.
          this.logger.warn(
            `Import batch of ${prepared.length} rows failed for project ${projectId}, replaying row by row: ${error instanceof Error ? error.message : String(error)
            }`
          );
          const replay = await this.insertImportRowsIndividually(client, ctx, prepared, startNumber);
          imported += replay.imported;
          errors.push(...replay.errors);
        }
      });
      // Per chunk, not once after the whole loop — a later chunk failing (and falling back to the
      // row-by-row replay above) must not suppress invalidation for earlier chunks that already
      // committed real testcases/suites writes.
      await this.suitesCache.invalidate(projectId);
      await this.testcasesListCache.invalidate(projectId);
    }

    errors.sort((a, b) => a.row - b.row);
    return { imported, total: rows.length, errors, expandSuiteIds: Array.from(expandSuiteIds) };
  }

  /**
   * Everything about one spreadsheet row that can be decided without asking the database.
   *
   * Pulled ahead of the inserts on purpose. The batch insert below is all or nothing, so a cell that
   * Postgres would reject has to be caught here — otherwise it is raised against the whole chunk and
   * every other row in it pays for the replay needed to work out which cell was at fault.
   */
  private prepareImportRow(
    raw: Body,
    fallbackIndex: number,
    titlesInProject: Set<string>,
    titlesInFile: Set<string>,
    customFieldContext: CustomFieldWriteContext | null
  ): { rowNumber: number; error?: string; prepared?: PreparedImportRow } {
    const reported = Number(raw?.rowNumber);
    const rowNumber = Number.isFinite(reported) ? reported : fallbackIndex + 1;

    const title = String(raw?.title ?? "").trim();
    if (!title) return { rowNumber, error: "Title is required" };

    const priority = canonicalizeImportValue("priority", String(raw?.priority ?? "").trim()) || TESTCASE_PRIORITY_NOT_SET;
    // A Russian export or template carries translated labels ("Черновик", "Высокая"). These columns
    // are stored unvalidated, so without mapping them back a re-import would create "Черновик" as a
    // status every count and filter (which match 'Draft') silently misses. Anything that isn't a
    // known translation — every English value included — is stored exactly as before.
    const severity = canonicalizeImportValue("severity", String(raw?.severity ?? "").trim()) || null;
    const type = canonicalizeImportValue("type", String(raw?.type ?? "").trim()) || "Functional";
    const status = canonicalizeImportValue("testcaseStatus", String(raw?.status ?? "").trim()) || "Draft";
    const automationStatus =
      canonicalizeImportValue("automationStatus", String(raw?.automationStatus ?? "").trim()) || "Not Automated";
    const component = String(raw?.component ?? "").trim() || null;
    const suiteName = String(raw?.suite ?? "").trim();

    // Reuses the same shape check createTestCase/updateTestCase already enforce, so an import can't
    // silently accept a duration the rest of the product would reject. Caught here rather than left
    // to throw: every other rejection in this function returns a per-row error so one bad cell costs
    // only its own row, not the whole file.
    let estimatedDuration: string | null;
    try {
      estimatedDuration = this.normalizeEstimatedDuration(raw?.estimatedDuration);
    } catch (error) {
      const message =
        error instanceof BadRequestException
          ? String((error.getResponse() as { error?: string })?.error ?? "Invalid estimated duration")
          : "Invalid estimated duration";
      return { rowNumber, error: message };
    }

    // Mirrors the column widths in the testcases and suites tables. A message naming the field beats
    // a driver error naming a constraint.
    const limits: [string, string | null, number][] = [
      ["Title", title, 512],
      ["Priority", priority, 8],
      ["Severity", severity, 32],
      ["Type", type, 32],
      ["Status", status, 32],
      ["Automation type", automationStatus, 32],
      ["Component", component, 255],
      ["Suite", suiteName, 255]
    ];
    for (const [label, value, limit] of limits) {
      if (value && value.length > limit) {
        return { rowNumber, error: `${label} is longer than the ${limit} character limit` };
      }
    }

    const normalizedTitle = normalizeImportName(title);
    if (titlesInProject.has(normalizedTitle)) {
      return { rowNumber, error: "Skipped duplicate title: already exists in this project" };
    }
    if (titlesInFile.has(normalizedTitle)) {
      return { rowNumber, error: "Skipped duplicate title: repeated in this import file" };
    }
    // Claimed before the row is known to be importable, matching the browser's original order: a
    // title that fails for some other reason still counts as spoken for, so a later identical row
    // reads as a duplicate within the file rather than being attempted a second time.
    titlesInFile.add(normalizedTitle);

    let customFieldValues: Body = {};
    if (customFieldContext) {
      const { normalized, errors } = this.customFields.normalizeValues(raw?.customFieldValues || {}, customFieldContext);
      if (errors.length) return { rowNumber, error: errors.map((entry) => entry.message).join("; ") };
      customFieldValues = normalized;
    }

    return {
      rowNumber,
      prepared: {
        rowNumber,
        title,
        description: String(raw?.description ?? ""),
        preconditions: String(raw?.preconditions ?? ""),
        postconditions: String(raw?.postconditions ?? ""),
        steps: Array.isArray(raw?.steps) ? raw.steps : [],
        testData: String(raw?.testData ?? ""),
        priority,
        severity,
        type,
        status,
        automationStatus,
        attachments: String(raw?.attachments ?? ""),
        component,
        estimatedDuration,
        suiteName,
        componentName: component ?? "",
        customFieldValues,
        parentSuiteId: null,
        suiteId: null
      }
    };
  }

  /**
   * Creates every suite the chunk names but does not have yet, in at most two statements, and settles
   * which suite each row belongs in.
   *
   * Import files name suites by name rather than id, and the browser used to create them one POST at
   * a time as it walked the rows. The whole chunk's names are known up front, so the missing ones go
   * in one insert per level — the top-level suites first, since the components need their parents to
   * exist before they can point at them.
   *
   * "Top-level" here means "child of the suite the user had open" (ctx.defaultSuiteId), not
   * necessarily the project root: a row's own Suite column nests under wherever Import was launched
   * from, exactly like a Component column nests under its row's resolved suite. When no suite was
   * open (ctx.defaultSuiteId is null — the "All test cases" / project-root view), that parent is null
   * and suite-named rows land at the root, same as before this nested behaviour existed.
   *
   * ctx.suiteIdByKey starts as a snapshot taken once at the top of importTestCases, before any lock
   * is held — a second import into the same project, running concurrently and naming the same new
   * suite, would see the same gap and (without the rescans below) both insert it, leaving two
   * same-named siblings. By the time this method runs, the caller already holds
   * pg_advisory_xact_lock(hashtext(`testcase-external-id:<projectId>`)) for the rest of this
   * transaction, so any concurrent import for this project is either done and committed or still
   * queued behind that same lock — never interleaved with what follows. Re-querying just the
   * candidate parent(s) here, rather than trusting the stale snapshot, is what actually closes the
   * race: a sibling a concurrent import just committed is now visible and reused instead of
   * recreated. (This does not cover a plain "New Suite" click racing an import — that path takes no
   * such lock, and already tolerates duplicate sibling names today; unchanged here.)
   */
  private async resolveImportSuites(client: PoolClient, ctx: ImportContext, prepared: PreparedImportRow[]): Promise<void> {
    const missingTop = new Map<string, string>();
    for (const row of prepared) {
      if (!row.suiteName) continue;
      const key = importSuiteKey(row.suiteName, ctx.defaultSuiteId);
      if (!ctx.suiteIdByKey.has(key)) missingTop.set(key, row.suiteName);
    }
    if (missingTop.size) {
      const rescan = await client.query<{ id: string; name: string }>(
        ctx.defaultSuiteId
          ? "SELECT id, name FROM suites WHERE project_id = $1 AND parent_id = $2 AND deleted_at IS NULL"
          : "SELECT id, name FROM suites WHERE project_id = $1 AND parent_id IS NULL AND deleted_at IS NULL",
        ctx.defaultSuiteId ? [ctx.projectId, ctx.defaultSuiteId] : [ctx.projectId]
      );
      for (const row of rescan.rows) {
        const key = importSuiteKey(row.name, ctx.defaultSuiteId);
        ctx.suiteIdByKey.set(key, row.id);
        missingTop.delete(key);
      }
    }
    if (missingTop.size) {
      const created = await client.query<{ id: string; name: string }>(
        `INSERT INTO suites (project_id, parent_id, name, position)
         SELECT $1, $3::uuid, v.name, 0 FROM jsonb_to_recordset($2::jsonb) AS v(name text)
         RETURNING id, name`,
        [ctx.projectId, JSON.stringify(Array.from(missingTop.values(), (name) => ({ name }))), ctx.defaultSuiteId]
      );
      for (const row of created.rows) ctx.suiteIdByKey.set(importSuiteKey(row.name, ctx.defaultSuiteId), row.id);
    }

    const missingChild = new Map<string, { parent_id: string; name: string }>();
    for (const row of prepared) {
      row.parentSuiteId = row.suiteName
        ? ctx.suiteIdByKey.get(importSuiteKey(row.suiteName, ctx.defaultSuiteId)) ?? ctx.defaultSuiteId
        : ctx.defaultSuiteId;
      if (!row.componentName || !row.parentSuiteId) continue;
      // A row that names a component but no suite nests under whatever the user had open, and that
      // folder wants expanding afterwards whether or not the component itself turned out to be new.
      if (!row.suiteName) ctx.expandSuiteIds.add(row.parentSuiteId);
      const key = importSuiteKey(row.componentName, row.parentSuiteId);
      if (!ctx.suiteIdByKey.has(key)) missingChild.set(key, { parent_id: row.parentSuiteId, name: row.componentName });
    }
    if (missingChild.size) {
      const parentIds = Array.from(new Set(Array.from(missingChild.values(), (v) => v.parent_id)));
      const rescan = await client.query<{ id: string; parent_id: string; name: string }>(
        "SELECT id, parent_id, name FROM suites WHERE project_id = $1 AND parent_id = ANY($2::uuid[]) AND deleted_at IS NULL",
        [ctx.projectId, parentIds]
      );
      for (const row of rescan.rows) {
        const key = importSuiteKey(row.name, row.parent_id);
        ctx.suiteIdByKey.set(key, row.id);
        missingChild.delete(key);
      }
    }
    if (missingChild.size) {
      const created = await client.query<{ id: string; parent_id: string; name: string }>(
        `INSERT INTO suites (project_id, parent_id, name, position)
         SELECT $1, v.parent_id, v.name, 0 FROM jsonb_to_recordset($2::jsonb) AS v(parent_id uuid, name text)
         RETURNING id, parent_id, name`,
        [ctx.projectId, JSON.stringify(Array.from(missingChild.values()))]
      );
      for (const row of created.rows) {
        ctx.suiteIdByKey.set(importSuiteKey(row.name, row.parent_id), row.id);
        ctx.expandSuiteIds.add(row.parent_id);
      }
    }

    for (const row of prepared) {
      row.suiteId =
        row.componentName && row.parentSuiteId
          ? ctx.suiteIdByKey.get(importSuiteKey(row.componentName, row.parentSuiteId)) ?? row.parentSuiteId
          : row.parentSuiteId;
    }
  }

  /**
   * Writes a prepared chunk: the test cases, their custom field values and the activity log, as one
   * statement each. Returns how many test cases landed.
   *
   * Rows are matched back to what came out of the insert by external id rather than by position —
   * RETURNING makes no promise about ordering, and the ids are what the custom field values and audit
   * rows have to hang off.
   */
  private async insertImportChunk(
    client: PoolClient,
    ctx: ImportContext,
    prepared: PreparedImportRow[],
    startNumber: number
  ): Promise<number> {
    const payload = prepared.map((row, index) => ({
      external_id: `${ctx.idPrefix}-TC-${startNumber + index}`,
      suite_id: row.suiteId,
      title: row.title,
      description: row.description,
      preconditions: row.preconditions,
      postconditions: row.postconditions,
      steps: row.steps,
      test_data: row.testData,
      priority: row.priority,
      severity: row.severity,
      type: row.type,
      status: row.status,
      automation_status: row.automationStatus,
      attachments: row.attachments,
      component: row.component,
      estimated_duration: row.estimatedDuration
    }));

    const inserted = await client.query<Body>(
      `INSERT INTO testcases
         (project_id, suite_id, external_id, title, description, preconditions, postconditions, steps,
          test_data, priority, severity, type, status, automation_status, attachments, component,
          estimated_duration, created_by, updated_by)
       SELECT $1, v.suite_id, v.external_id, v.title, v.description, v.preconditions, v.postconditions,
              v.steps, v.test_data, v.priority, v.severity, v.type, v.status, v.automation_status,
              v.attachments, v.component, v.estimated_duration, $2, $2
       FROM jsonb_to_recordset($3::jsonb) AS v(
         external_id text, suite_id uuid, title text, description text, preconditions text,
         postconditions text, steps jsonb, test_data text, priority text, severity text,
         type text, status text, automation_status text, attachments text, component text,
         estimated_duration text)
       RETURNING *`,
      [ctx.projectId, ctx.uid, JSON.stringify(payload)]
    );

    const createdByExternalId = new Map(inserted.rows.map((row) => [row.external_id, row]));
    const auditRows: { action: string; entity_id: string; entity_name: string; diff: Body }[] = inserted.rows.map((row) => ({
      action: "testcase_created",
      entity_id: row.id,
      entity_name: `${row.external_id} - ${row.title}`,
      diff: { after: toCamel(row) }
    }));

    const valueRows: { definition_id: string; testcase_id: string; value: unknown }[] = [];
    if (ctx.customFieldContext) {
      for (const [index, row] of prepared.entries()) {
        const created = createdByExternalId.get(payload[index].external_id);
        if (!created) continue;
        for (const { definitionId, value } of this.customFields.writableValuesForNewTestCase(row.customFieldValues)) {
          valueRows.push({ definition_id: definitionId, testcase_id: created.id, value });
          const definition = ctx.customFieldContext.definitionsById.get(definitionId);
          auditRows.push({
            action: "testcase_custom_field_updated",
            entity_id: created.id,
            entity_name: `${created.external_id} - ${created.title}`,
            diff: {
              fieldId: definitionId,
              fieldKey: definition?.key,
              fieldName: definition?.name,
              before: null,
              after: value
            }
          });
        }
      }
    }

    if (valueRows.length) {
      await client.query(
        `INSERT INTO custom_field_values (definition_id, testcase_id, value, created_by, updated_by)
         SELECT v.definition_id, v.testcase_id, v.value, $1, $1
         FROM jsonb_to_recordset($2::jsonb) AS v(definition_id uuid, testcase_id uuid, value jsonb)
         ON CONFLICT (definition_id, testcase_id) DO UPDATE
           SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`,
        [ctx.uid, JSON.stringify(valueRows)]
      );
    }

    if (auditRows.length) {
      // Both kinds of entry go in together — one statement for the chunk in place of
      // logProjectActivity's insert per test case and per changed field.
      await client.query(
        `INSERT INTO audit_logs (project_id, actor_id, action, entity_type, entity_id, entity_name, diff, organization_id)
         SELECT $1, $2, v.action, 'testcase', v.entity_id, v.entity_name, v.diff, $3
         FROM jsonb_to_recordset($4::jsonb) AS v(action text, entity_id uuid, entity_name text, diff jsonb)`,
        [ctx.projectId, ctx.uid, ctx.organizationId, JSON.stringify(auditRows)]
      );
    }

    return inserted.rowCount ?? inserted.rows.length;
  }

  /**
   * The slow path, taken only after a batch insert was rejected: the same rows again, one at a time,
   * each inside its own SAVEPOINT so the failure can be pinned on the row that caused it.
   *
   * A chunk of one goes through exactly the same code as a chunk of a thousand, which is the point —
   * there is no second implementation of the insert to keep in step with the first.
   */
  private async insertImportRowsIndividually(
    client: PoolClient,
    ctx: ImportContext,
    prepared: PreparedImportRow[],
    startNumber: number
  ): Promise<{ imported: number; errors: { row: number; message: string }[] }> {
    const errors: { row: number; message: string }[] = [];
    let imported = 0;
    let nextNumber = startNumber;

    for (const row of prepared) {
      const suiteSnapshot = new Map(ctx.suiteIdByKey);
      const expandSnapshot = new Set(ctx.expandSuiteIds);
      await client.query("SAVEPOINT import_row");
      try {
        await this.resolveImportSuites(client, ctx, [row]);
        await this.insertImportChunk(client, ctx, [row], nextNumber);
        await client.query("RELEASE SAVEPOINT import_row");
        // Advanced only once the row is safely in, so a rejected row leaves no gap in the numbering.
        nextNumber += 1;
        imported += 1;
      } catch (error) {
        await client.query("ROLLBACK TO SAVEPOINT import_row");
        await client.query("RELEASE SAVEPOINT import_row");
        ctx.suiteIdByKey.clear();
        for (const [key, id] of suiteSnapshot) ctx.suiteIdByKey.set(key, id);
        ctx.expandSuiteIds.clear();
        for (const id of expandSnapshot) ctx.expandSuiteIds.add(id);
        errors.push({ row: row.rowNumber, message: this.importRowErrorMessage(ctx.projectId, row.rowNumber, error) });
      }
    }

    return { imported, errors };
  }

  /**
   * The one line the import result shows against a row that failed.
   *
   * Validation rejections carry a message written for the person importing, so those are passed
   * through. Anything else is a driver or constraint error whose text describes our schema, not their
   * spreadsheet — it gets logged and reported generically rather than shipped to the browser.
   */
  private importRowErrorMessage(projectId: string, rowNumber: number, error: unknown): string {
    if (error instanceof HttpException) {
      const response = error.getResponse() as
        | string
        | { error?: string; message?: unknown; errors?: { message?: string }[] };
      if (typeof response === "string") return response;
      if (response?.error) return String(response.error);
      const fieldErrors = Array.isArray(response?.errors)
        ? response.errors.map((entry) => entry?.message).filter(Boolean)
        : [];
      if (fieldErrors.length) return fieldErrors.join("; ");
      if (response?.message) return String(response.message);
    }
    this.logger.warn(
      `Import row ${rowNumber} failed for project ${projectId}: ${error instanceof Error ? error.message : String(error)}`
    );
    return "Failed to import row";
  }

  // Extracted for the same reason as insertTestCaseWithClient above — lets a multi-row Zyra
  // review-batch save run several updates atomically with each other (and with any creates in the
  // same batch) against one shared client, instead of one transaction per row.
  async updateTestCaseWithClient(client: PoolClient, projectId: string, id: string, uid: string, body: Body, newExternalId: string | null = null) {
    /*
     * jiraIssueKey/jiraUrl and linearIssueKey/linearUrl were COALESCE-only, like every other field
     * here — but unlike the rest, there was genuinely no way to ever clear them: `body.jiraIssueKey
     * ?? null` collapses "omitted" and "explicitly null" onto the same bound parameter, so an
     * explicit null was silently indistinguishable from not sending the field at all. No existing
     * caller (REST PUT, Zyra's write paths, CSV import) ever sends an explicit null for these — they
     * either send a real string or omit the key — so redefining explicit null/"" to mean "clear"
     * changes behavior for no caller that exists today. Added for unlink_requirement_from_testcase
     * (MCP), which needs to actually remove a requirement link, not just leave it alone. Same
     * explicit-clear convention updateBug already uses for priority/assigneeId.
     */
    const clearsJira = body.jiraIssueKey === null || body.jiraIssueKey === "";
    const clearsLinear = body.linearIssueKey === null || body.linearIssueKey === "";
    const clearsNotion = body.notionPageId === null || body.notionPageId === "";
    const clearsScenarioType = body.scenarioType === null || body.scenarioType === "";
    const clearsTestLayer = body.testLayer === null || body.testLayer === "";
    const clearsSuiteId = body.suiteId === null || body.suiteId === "";
    const clearsOwnerId = body.ownerId === null || body.ownerId === "";
    const res = await client.query(
      `UPDATE testcases SET
       suite_id=CASE WHEN $37::boolean THEN NULL ELSE COALESCE($2::uuid,suite_id) END,
       title=COALESCE($3,title), description=COALESCE($4,description),
       preconditions=COALESCE($5,preconditions), postconditions=COALESCE($6,postconditions),
       steps=COALESCE($7::jsonb,steps), test_data=COALESCE($8,test_data), priority=COALESCE($9,priority),
       severity=COALESCE($10,severity), type=COALESCE($11,type), automation_status=COALESCE($12,automation_status),
       automation_repo=COALESCE($13,automation_repo), automation_path=COALESCE($14,automation_path),
       automation_test_name=COALESCE($15,automation_test_name), automation_framework=COALESCE($16,automation_framework),
       automation_tags=COALESCE($17,automation_tags),
       owner_id=CASE WHEN $38::boolean THEN NULL ELSE COALESCE($18::uuid,owner_id) END,
       component=COALESCE($19,component),
       status=COALESCE($20,status),
       jira_issue_key=CASE WHEN $29::boolean THEN NULL ELSE COALESCE($21,jira_issue_key) END,
       jira_url=CASE WHEN $29::boolean THEN NULL ELSE COALESCE($22,jira_url) END,
       linear_issue_key=CASE WHEN $30::boolean THEN NULL ELSE COALESCE($23,linear_issue_key) END,
       linear_url=CASE WHEN $30::boolean THEN NULL ELSE COALESCE($24,linear_url) END,
       notion_page_id=CASE WHEN $33::boolean THEN NULL ELSE COALESCE($31,notion_page_id) END,
       notion_url=CASE WHEN $33::boolean THEN NULL ELSE COALESCE($32,notion_url) END,
       attachments=COALESCE($25,attachments), updated_by=$26,
       estimated_duration=COALESCE($27,estimated_duration),
       source_refs=COALESCE($28::jsonb,source_refs), external_id=COALESCE($34,external_id),
       scenario_type=CASE WHEN $36::boolean THEN NULL ELSE COALESCE($35,scenario_type) END,
       test_layer=CASE WHEN $40::boolean THEN NULL ELSE COALESCE($39,test_layer) END,
       updated_at=now()
       WHERE id=$1 AND deleted_at IS NULL
       RETURNING *`,
      [
        id,
        body.suiteId ?? null,
        body.title ?? null,
        body.description ?? null,
        body.preconditions ?? null,
        body.postconditions ?? null,
        body.steps || body.stepsJson ? JSON.stringify(body.steps || body.stepsJson) : null,
        body.testData ?? null,
        body.priority ?? null,
        body.severity ?? null,
        body.type ?? null,
        body.automationStatus ?? null,
        body.automationRepo ?? null,
        body.automationPath ?? null,
        body.automationTestName ?? null,
        body.automationFramework ?? null,
        body.automationTags ?? null,
        body.ownerId ?? null,
        body.component ?? null,
        body.status ?? null,
        body.jiraIssueKey ?? null,
        body.jiraUrl ?? null,
        body.linearIssueKey ?? null,
        body.linearUrl ?? null,
        body.attachments ?? null,
        uid,
        this.normalizeEstimatedDuration(body.estimatedDuration),
        // Every plain UI/API edit omits this, so COALESCE keeps whatever citations already existed
        // on the row — an update never silently clears them. Only a Zyra save that explicitly
        // resolved new citations (zyraSaveAttempt) passes a real array here. sanitizeSourceRefsInput
        // both validates shape and caps length before it overwrites the column.
        Array.isArray(body.sourceRefs) ? JSON.stringify(LegacyService.sanitizeSourceRefsInput(body.sourceRefs)) : null,
        clearsJira,
        clearsLinear,
        body.notionPageId ?? null,
        body.notionUrl ?? null,
        clearsNotion,
        newExternalId,
        body.scenarioType ?? null,
        clearsScenarioType,
        clearsSuiteId,
        clearsOwnerId,
        body.testLayer ?? null,
        clearsTestLayer
      ]
    );
    const row = res.rows[0];
    // Always called (even with an empty body.customFieldValues) so required-field
    // enforcement re-checks against currently-active-required fields using existing
    // stored values — correct for "field made required after the fact".
    await this.customFields.setValuesForTestCase(uid, projectId, id, body.customFieldValues || {}, client, "skip-if-disabled");
    if (body.customTagIds !== undefined) {
      await this.customTags.setTagsForTestCase(projectId, id, Array.isArray(body.customTagIds) ? body.customTagIds : [], client);
    }
    if (body.manualRequirementIds !== undefined) {
      await this.syncManualRequirementsForTestCase(projectId, id, body.manualRequirementIds, client);
    }
    // NOT enqueued here — same reasoning as insertTestCaseWithClient's comment (this method is
    // also called nested inside zyraSave's shared transaction). Callers enqueue post-commit.
    return row;
  }

  /**
   * Renames a case's `<KEY>-TC-<n>` id. `undefined` = not sent, leave it.
   *
   * Takes the same advisory lock as id allocation, so a create cannot hand out the id being claimed.
   * The unique index is case-sensitive but CI ingest resolves cases by lower(external_id), so the
   * check is case-insensitive and also sees soft-deleted rows (they still hold their id). Any
   * non-blank, whitespace-free value is accepted (length is bounded by assertTestcaseFieldLengths),
   * which is what lets a bulk renumber park cases on a scratch id first, since the index is not
   * deferrable. Only checks and returns the new id: updateTestCaseWithClient writes it in the same
   * UPDATE as the rest of the edit, so the version trigger records one snapshot, attributed to the
   * editor. The caller updates the run snapshots, which carry a copy of the id.
   */
  private async checkTestCaseExternalIdChange(client: PoolClient, projectId: string, id: string, current: string, raw: unknown): Promise<string | null> {
    if (raw === undefined) return null;
    const next = typeof raw === "string" ? raw.trim() : "";
    if (!next || /\s/.test(next)) throw new BadRequestException({ error: "Test case ID must be a non-empty value without spaces" });
    if (next === current) return null;
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1)::bigint)", [`testcase-external-id:${projectId}`]);
    const taken = await client.query("SELECT 1 FROM testcases WHERE project_id = $1 AND lower(external_id) = lower($2) AND id <> $3 LIMIT 1", [
      projectId,
      next,
      id
    ]);
    if (taken.rows[0]) throw new ConflictException({ error: `Test case ID ${next} is already used in this project` });
    return next;
  }

  async updateTestCase(id: string, actorId: string | null | undefined, body: Body) {
    const uid = this.requireUser(actorId);
    // Same guard as create: an over-long value here hit the bounded column and answered 500.
    this.assertTestcaseFieldLengths(body);
    const before = await this.db.query("SELECT * FROM testcases WHERE id = $1 AND deleted_at IS NULL", [id]);
    if (!before.rows[0]) throw new NotFoundException({ error: "Test case not found" });
    const projectId = before.rows[0].project_id;
    const after = await this.db.transaction(async (client) => {
      const newExternalId = await this.checkTestCaseExternalIdChange(client, projectId, id, before.rows[0].external_id, body.externalId);
      const row = await this.updateTestCaseWithClient(client, projectId, id, uid, body, newExternalId);
      if (newExternalId) await client.query("UPDATE cycle_items SET snapshot_external_id = $2 WHERE testcase_id = $1", [id, newExternalId]);
      return row;
    });
    await this.legacy.logProjectActivity(projectId, uid, "testcase_updated", "testcase", id, `${after?.external_id} - ${after?.title}`, {
      before: toCamel(before.rows[0]),
      after: toCamel(after)
    });
    await this.suitesCache.invalidate(projectId);
    await this.testcasesListCache.invalidate(projectId);
    // Same "outer transaction has actually committed" reasoning as insertTestCase — see
    // insertTestCaseWithClient's comment. updateTestCaseWithClient is also called nested inside
    // zyraSave's shared transaction, which enqueues for its own touched rows separately below.
    if (after?.id) this.legacy.enqueueTestcaseEmbedding(projectId, after.id, "updated");
    await this.notifyIssueLinked(projectId, uid, before.rows[0], after);
  }

  /**
   * "[Issue ID] has been linked successfully." when an external issue or page is attached to a test
   * case (or swapped for a different one). A link is just three columns on `testcases` — there is no
   * link record or event — so it is detected here by comparing the row before and after an edit, which
   * means only that path is covered: the bulk, import and Zyra writers set the same columns without
   * going through updateTestCase. Told: the case's owner and creator (the people responsible for it),
   * never the person who linked it.
   */
  private async notifyIssueLinked(projectId: string, actorId: string, before: Body, after: Body | undefined): Promise<void> {
    try {
      if (!after?.id) return;
      const notionKeys = await this.integrations.notionKeysByPageId(projectId, [String(after.notion_page_id ?? "")]);
      const links: Array<{ provider: IntegrationProvider; was: unknown; now: unknown; label: (v: string) => string }> = [
        { provider: "jira", was: before.jira_issue_key, now: after.jira_issue_key, label: (v) => v },
        { provider: "linear", was: before.linear_issue_key, now: after.linear_issue_key, label: (v) => v },
        { provider: "notion", was: before.notion_page_id, now: after.notion_page_id, label: (v) => notionKeys.get(v) || notionPageKey(v) }
      ];
      for (const link of links) {
        const now = String(link.now ?? "").trim();
        if (!now || now === String(link.was ?? "").trim()) continue;
        await this.legacy.notifyUsers([after.owner_id, after.created_by], {
          type: "integration_issue_linked",
          title: notificationMessages.integrationIssueLinked(link.label(now)),
          link: notificationLinks.testCase(projectId, String(after.id)),
          dedupeKey: `issue_linked:${after.id}:${link.provider}:${now}`,
          actorId,
          memberOf: { projectId }
        });
      }
    } catch (err) {
      this.logger.error(`Issue-link notification failed — ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  // No duplicate/clone endpoint existed before this feature. Added so "custom field
  // values are preserved when a test case is duplicated" (spec requirement) is actually
  // satisfiable end-to-end, rather than a requirement about an operation that didn't exist.
  async duplicateTestCase(id: string, actorId: string | null | undefined): Promise<Body> {
    const uid = this.requireUser(actorId);
    const source = await this.db.query("SELECT * FROM testcases WHERE id = $1 AND deleted_at IS NULL", [id]);
    if (!source.rows[0]) throw new NotFoundException({ error: "Test case not found" });
    const src = source.rows[0];
    const externalId = await this.legacy.nextExternalId(src.project_id);

    const duplicated = await this.db.transaction(async (client) => {
      const res = await client.query(
        `INSERT INTO testcases
         (project_id, suite_id, external_id, title, description, preconditions, postconditions, steps, test_data,
          priority, severity, type, automation_status, automation_repo, automation_path, automation_test_name,
          automation_framework, automation_tags, owner_id, component, status, jira_issue_key, jira_url,
          linear_issue_key, linear_url, attachments, created_by, updated_by, notion_page_id, notion_url, scenario_type, test_layer)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$27,$28,$29,$30,$31)
         RETURNING *`,
        [
          src.project_id,
          src.suite_id,
          externalId,
          `${src.title} (copy)`,
          src.description,
          src.preconditions,
          src.postconditions,
          JSON.stringify(src.steps || []),
          src.test_data,
          src.priority,
          src.severity,
          src.type,
          src.automation_status,
          src.automation_repo,
          src.automation_path,
          src.automation_test_name,
          src.automation_framework,
          src.automation_tags,
          src.owner_id,
          src.component,
          src.status,
          src.jira_issue_key,
          src.jira_url,
          src.linear_issue_key,
          src.linear_url,
          src.attachments,
          uid,
          src.notion_page_id,
          src.notion_url,
          src.scenario_type,
          src.test_layer
        ]
      );
      const row = res.rows[0];
      await this.customFields.copyValues(id, row.id, uid, client);
      await this.customTags.copyTags(id, row.id, client);
      return row;
    });

    await this.legacy.logProjectActivity(src.project_id, uid, "testcase_duplicated", "testcase", duplicated.id, `${duplicated.external_id} - ${duplicated.title}`, {
      sourceId: id
    });
    await this.suitesCache.invalidate(src.project_id);
    await this.testcasesListCache.invalidate(src.project_id);
    return toCamel(duplicated);
  }

  async deleteTestCase(id: string, actorId: string | null | undefined) {
    const uid = this.requireUser(actorId);
    const before = await this.db.query("SELECT * FROM testcases WHERE id = $1 AND deleted_at IS NULL", [id]);
    if (!before.rows[0]) throw new NotFoundException({ error: "Test case not found" });
    await this.db.query(
      "UPDATE testcases SET deleted_at = now(), deleted_by = $2, updated_by = $2, updated_at = now() WHERE id = $1 AND deleted_at IS NULL",
      [id, uid]
    );
    await this.legacy.logProjectActivity(before.rows[0].project_id, uid, "testcase_deleted", "testcase", id, `${before.rows[0].external_id} - ${before.rows[0].title}`, {
      before: toCamel(before.rows[0])
    });
    await this.suitesCache.invalidate(before.rows[0].project_id);
    await this.testcasesListCache.invalidate(before.rows[0].project_id);
  }

  async bulkUpdateTestCases(projectId: string, actorId: string | null | undefined, body: Body) {
    const uid = this.requireUser(actorId);
    await this.legacy.requireProjectAccess(uid, projectId);
    const ids = Array.isArray(body.testcaseIds) ? body.testcaseIds : [];
    if (!ids.length) return;
    // Bulk writes priority/status/automationStatus into the same bounded columns as a single update,
    // so it needs the same guard — otherwise the 500 is simply reachable a different way.
    this.assertTestcaseFieldLengths(body);
    /*
     * `suiteId: "none"` clears the suite; an absent suiteId leaves it alone.
     *
     * COALESCE alone cannot express the difference, and the repository's bulk-move modal offers
     * "Unassigned (no suite)" as its first option — which sent an empty string, became `undefined`, and
     * then COALESCE'd back to the case's existing suite. So choosing it moved nothing at all while the
     * modal reported success, and the suite counts did not budge: Basecamp 10194174342, "test cases
     * count and test cases discrepancy after suite move".
     *
     * "none" is the same sentinel listTestCases reads as `suite_id IS NULL`, so the value that filters
     * to unfiled cases is also the value that makes a case unfiled.
     */
    const clearSuite = String(body.suiteId ?? "").toLowerCase() === "none";
    const clearTestLayer = String(body.testLayer ?? "").toLowerCase() === "none";
    await this.db.query(
      `UPDATE testcases SET priority=COALESCE($2,priority),
       suite_id = CASE WHEN $8::boolean THEN NULL ELSE COALESCE($3::uuid, suite_id) END,
       status=COALESCE($4,status), owner_id=COALESCE($5,owner_id), automation_status=COALESCE($6,automation_status),
       severity=COALESCE($9,severity),
       test_layer = CASE WHEN $11::boolean THEN NULL ELSE COALESCE($10, test_layer) END,
       updated_by=$7, updated_at=now()
       WHERE id = ANY($1::uuid[]) AND deleted_at IS NULL`,
      [
        ids,
        body.priority || null,
        clearSuite ? null : body.suiteId || null,
        body.status || null,
        body.ownerId || null,
        body.automationStatus || null,
        uid,
        clearSuite,
        body.severity || null,
        clearTestLayer ? null : body.testLayer || null,
        clearTestLayer
      ]
    );
    await this.legacy.logProjectActivity(projectId, uid, "testcase_bulk_updated", "testcase", null, null, {
      testcaseIds: ids,
      fields: { priority: body.priority || null, suiteId: body.suiteId || null, status: body.status || null, ownerId: body.ownerId || null, automationStatus: body.automationStatus || null, severity: body.severity || null, testLayer: body.testLayer || null }
    });
    await this.suitesCache.invalidate(projectId);
    await this.testcasesListCache.invalidate(projectId);
  }

  async bulkDeleteTestCases(projectId: string, actorId: string | null | undefined, ids: string[]) {
    const uid = this.requireUser(actorId);
    await this.legacy.requireProjectAccess(uid, projectId);
    if (!ids.length) return;
    await this.db.query(
      "UPDATE testcases SET deleted_at = now(), deleted_by = $2, updated_by = $2, updated_at = now() WHERE id = ANY($1::uuid[]) AND deleted_at IS NULL",
      [ids, uid]
    );
    await this.legacy.logProjectActivity(projectId, uid, "testcase_bulk_deleted", "testcase", null, null, { testcaseIds: ids });
    await this.suitesCache.invalidate(projectId);
    await this.testcasesListCache.invalidate(projectId);
  }

  /**
   * The most recent Zyra task touching each issue key, regardless of whether it has produced any
   * saved testcase yet. `linkedJiraKeys`/`linkedLinearKeys` only sees a ticket once a testcase
   * references it — which under-reports "assigned to Zyra" for the whole todo/in_progress/in_review
   * window before drafts are saved. `chat_session_id IS NULL` scopes this to task-board assignments
   * (the Requirements page's "Assign to Zyra"), not incidental Jira keys mentioned in Zyra chat.
   */
  private async zyraTaskStatusesByIssueKey(
    projectId: string,
    column: "jira_issue_keys" | "linear_issue_keys" | "notion_page_ids"
  ): Promise<Record<string, { taskId: string; status: string }>> {
    const res = await this.db.query(
      `SELECT DISTINCT ON (key) key, id, task_status
         FROM (
           SELECT id, task_status, updated_at, jsonb_array_elements_text(${column}) AS key
           FROM ai_generation_requests
           WHERE project_id = $1 AND agent_name = ANY($2::text[]) AND chat_session_id IS NULL
         ) t
         ORDER BY key, updated_at DESC`,
      [projectId, ZYRA_AGENT_NAMES]
    );
    return Object.fromEntries(res.rows.map((r) => [r.key, { taskId: r.id, status: r.task_status }]));
  }

  async linkedJiraKeys(projectId: string, userId?: string | null) {
    await this.legacy.requireProjectAccess(userId, projectId);
    const [res, tasks] = await Promise.all([
      this.db.query(
        `SELECT jira_issue_key, COUNT(*)::int AS count FROM testcases WHERE project_id = $1 AND jira_issue_key IS NOT NULL AND ${LegacyService.countedTestcase()} GROUP BY jira_issue_key`,
        [projectId]
      ),
      this.zyraTaskStatusesByIssueKey(projectId, "jira_issue_keys")
    ]);
    const keys = res.rows.map((r) => r.jira_issue_key);
    return { keys, counts: Object.fromEntries(res.rows.map((r) => [r.jira_issue_key, r.count])), tasks };
  }

  // Notion test cases link by page id, so `keys` are page ids (ticket lists expose them as externalId).
  async linkedNotionPages(projectId: string, userId?: string | null) {
    await this.legacy.requireProjectAccess(userId, projectId);
    const [res, tasks] = await Promise.all([
      this.db.query(
        `SELECT notion_page_id, COUNT(*)::int AS count FROM testcases WHERE project_id = $1 AND notion_page_id IS NOT NULL AND ${LegacyService.countedTestcase()} GROUP BY notion_page_id`,
        [projectId]
      ),
      this.zyraTaskStatusesByIssueKey(projectId, "notion_page_ids")
    ]);
    const keys = res.rows.map((r) => r.notion_page_id);
    return { keys, counts: Object.fromEntries(res.rows.map((r) => [r.notion_page_id, r.count])), tasks };
  }

  async linkedLinearKeys(projectId: string, userId?: string | null) {
    await this.legacy.requireProjectAccess(userId, projectId);
    const [res, tasks] = await Promise.all([
      this.db.query(
        `SELECT linear_issue_key, COUNT(*)::int AS count FROM testcases WHERE project_id = $1 AND linear_issue_key IS NOT NULL AND ${LegacyService.countedTestcase()} GROUP BY linear_issue_key`,
        [projectId]
      ),
      this.zyraTaskStatusesByIssueKey(projectId, "linear_issue_keys")
    ]);
    const keys = res.rows.map((r) => r.linear_issue_key);
    return { keys, counts: Object.fromEntries(res.rows.map((r) => [r.linear_issue_key, r.count])), tasks };
  }

  /**
   * Resolves a plan and confirms the caller may reach the project it belongs to.
   *
   * /api/plans/* is addressed by plan id with no project in the URL — get, update, delete, its items,
   * its runs and its progress rollup all took no caller at all, so a guessed plan id exposed the
   * project's test coverage and let anyone rewrite or delete the plan.
   */

  private testcaseCommentsTableReady = false;

  async ensureTestcaseCommentsTable(): Promise<void> {
    if (this.testcaseCommentsTableReady) return;
    await this.db.query(`
      CREATE TABLE IF NOT EXISTS testcase_comments (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        project_id UUID NOT NULL,
        testcase_id UUID NOT NULL,
        author_id UUID NOT NULL,
        target_field VARCHAR(64) NOT NULL DEFAULT 'General',
        body TEXT NOT NULL,
        resolved BOOLEAN NOT NULL DEFAULT false,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
      CREATE INDEX IF NOT EXISTS idx_testcase_comments_tc ON testcase_comments (testcase_id, created_at);
    `);
    this.testcaseCommentsTableReady = true;
  }

  async listTestCaseComments(userId: string | null | undefined, projectId: string, testcaseId: string) {
    await this.legacy.requireProjectAccess(userId, projectId);
    await this.ensureTestcaseCommentsTable();
    const res = await this.db.query(
      `SELECT c.id, c.project_id, c.testcase_id, c.author_id, c.target_field, c.body, c.resolved, c.created_at, c.updated_at,
              COALESCE(u.name, u.email, 'Unknown') AS author_name
       FROM testcase_comments c
       LEFT JOIN users u ON u.id = c.author_id
       WHERE c.project_id = $1 AND c.testcase_id = $2
       ORDER BY c.created_at ASC`,
      [projectId, testcaseId]
    );
    return { list: res.rows.map((r) => toCamel(r)), total: res.rows.length };
  }

  async createTestCaseComment(userId: string | null | undefined, projectId: string, testcaseId: string, body: Body) {
    const uid = this.requireUser(userId);
    await this.legacy.requireProjectAccess(uid, projectId);
    await this.ensureTestcaseCommentsTable();
    const text = String(body.body || "").trim();
    if (!text) throw new BadRequestException({ error: "Comment body is required." });
    const targetField = String(body.targetField || "General").trim().slice(0, 64) || "General";

    const inserted = await this.db.query(
      `INSERT INTO testcase_comments (project_id, testcase_id, author_id, target_field, body)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING *`,
      [projectId, testcaseId, uid, targetField, text]
    );

    const markStatus = typeof body.markStatus === "string" ? body.markStatus.trim() : "";
    if (markStatus === "In Review" || markStatus === "Approved") {
      await this.db.query(
        `UPDATE testcases SET status = $2, updated_by = $3, updated_at = now() WHERE id = $1 AND project_id = $4 AND deleted_at IS NULL`,
        [testcaseId, markStatus, uid, projectId]
      );
      await this.suitesCache.invalidate(projectId);
    }
    await this.testcasesListCache.invalidate(projectId);

    const userRes = await this.db.query(`SELECT COALESCE(name, email, 'Unknown') AS author_name FROM users WHERE id = $1`, [uid]);
    return toCamel({ ...inserted.rows[0], author_name: userRes.rows[0]?.author_name ?? "Unknown" });
  }

  async updateTestCaseComment(
    userId: string | null | undefined,
    projectId: string,
    testcaseId: string,
    commentId: string,
    body: Body
  ) {
    await this.legacy.requireProjectAccess(userId, projectId);
    await this.ensureTestcaseCommentsTable();
    const resolved = typeof body.resolved === "boolean" ? body.resolved : undefined;
    const text = typeof body.body === "string" ? body.body.trim() : undefined;
    const res = await this.db.query(
      `UPDATE testcase_comments
       SET resolved = COALESCE($4, resolved),
           body = COALESCE($5, body),
           updated_at = now()
       WHERE id = $1 AND project_id = $2 AND testcase_id = $3
       RETURNING *`,
      [commentId, projectId, testcaseId, resolved ?? null, text || null]
    );
    if (!res.rows[0]) throw new NotFoundException({ error: "Comment not found" });
    await this.testcasesListCache.invalidate(projectId);
    return toCamel(res.rows[0]);
  }

  async deleteTestCaseComment(
    userId: string | null | undefined,
    projectId: string,
    testcaseId: string,
    commentId: string
  ) {
    await this.legacy.requireProjectAccess(userId, projectId);
    await this.ensureTestcaseCommentsTable();
    await this.db.query(
      `DELETE FROM testcase_comments WHERE id = $1 AND project_id = $2 AND testcase_id = $3`,
      [commentId, projectId, testcaseId]
    );
    await this.testcasesListCache.invalidate(projectId);
    return { ok: true };
  }

}
