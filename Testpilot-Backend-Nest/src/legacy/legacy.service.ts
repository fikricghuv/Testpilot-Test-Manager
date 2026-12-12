import { BadRequestException, ConflictException, ForbiddenException, forwardRef, Inject, Injectable, Logger, NotFoundException, OnModuleInit, Optional } from "@nestjs/common";
import { createHash, randomUUID } from "crypto";
import * as path from "path";
import type { PoolClient } from "pg";
import { EmailService } from "../auth/email.service";
import { PasswordService } from "../auth/password.service";
import { AppConfigService } from "../config/app-config.service";
import { DatabaseService } from "../database/database.service";
import { endZyraTurn, recordExistingCoverage, recordGeneration, recordJiraContext, recordKnowledgeContext, recordReconciliation, startZyraTurn, type TurnHandle } from "../observability/ai-trace";
import { StorageService } from "../storage/storage.service";
import { externallyReachableBaseUrl } from "../common/external-url.util";
import { safeFetch } from "../common/safe-fetch";
import { escapeHtml, jiraDescriptionToText } from "../common/integration-text.util";
import { ExportLocale } from "../common/export-i18n";
import { detectScriptLanguage } from "../common/script-language";
import { writeNotifications } from "./notification-writer";
import { dispatchProjectTelegramNotification } from "./telegram-notifier";
import { isCoverageAnalysisRequest, notificationLinks, notificationMessages, runLabel, zyraSubject, type NotificationLink, type NotificationType } from "./notification-events";
import { runInZyraLanguage, zyraReplyLanguage } from "./zyra-language-context";
import { ZyraChatSessionService } from "./zyra-chat-session.service";
import { AutomationAgentsService } from "../automation-agents/automation-agents.service";
import { PerformanceTestsService } from "../performance-tests/performance-tests.service";
import { ScriptRunnerService } from "../script-runner/script-runner.service";
import { foldRu, ZYRA_RU, ZYRA_RU_RESUME } from "./zyra-replies-ru";
import { ApiTokenService } from "../auth/api-token.service";
import { RagIngestionService } from "../rag/rag-ingestion.service";
import { RagRetrievalService } from "../rag/rag-retrieval.service";
import { RAG_GENERATION_CHAR_BUDGET, TESTCASE_UPDATE_THRESHOLD } from "../rag/rag.constants";
import type { RagRetrievalConfidence } from "../rag/rag.types";
import { IntegrationSyncService } from "../integration-sync/integration-sync.service";
import { JIRA_PAGE_SIZE } from "../integration-sync/integration-sync.constants";
import { notionPageKey } from "../integration-sync/notion-api";
import { PlanLimitsService } from "../plan-limits/plan-limits.service";
import { RequestCacheService } from "../request-cache/request-cache.service";
import { ProjectLookupService } from "../request-cache/project-lookup.service";
import { CustomFieldsService } from "../custom-fields/custom-fields.service";
import { CustomTagsService } from "../custom-tags/custom-tags.service";
import { CustomFieldDefinitionDto, QueryRunner } from "../custom-fields/custom-fields.types";
import { KbExtractionRunnerService } from "./kb-extraction-runner.service";
import { DocumentWorkflowService } from "./document-workflow.service";
import { BugsService } from "./bugs.service";
import { ReportsService } from "./reports.service";
import { KnowledgeService } from "./knowledge.service";
import { PlansCyclesService } from "./plans-cycles.service";
import { IntegrationsLegacyService } from "./integrations-legacy.service";
import { TestcasesService } from "./testcases.service";
import { WorkspaceProjectsService } from "./workspace-projects.service";
import { ZyraAiService } from "./zyra-ai.service";
import { SuitesCacheService } from "../cache/suites-cache.service";
import { TestcasesListCacheService } from "../cache/testcases-list-cache.service";
import { ProjectOverviewCacheService } from "../cache/project-overview-cache.service";
import { ZYRA_TRACE_CURRENT_STEP, ZyraTurnTraceRecorder, type ZyraOnStage, type ZyraTurnTrace } from "./zyra-turn-trace";
import { runWithZyraDraftSink, runWithoutZyraDraftSink, runWithZyraLiveBatch, zyraLiveBatch, type ZyraDraftSink, type ZyraLiveBatch } from "./zyra-draft-stream";
import { Subject } from "rxjs";

import { Body, TicketProvider, TICKET_PROVIDER_LABELS, IntegrationConnectionLoadOptions, ZYRA_TICKET_COMMENT_MAX_ITEMS, ZyraSaveEntryContext, TESTCASE_PRIORITY_NOT_SET, InvitationRow, normalizeTestcaseIdPrefix, parseSettings, ZYRA_AGENT_NAME, ZYRA_AGENT_NAMES, ZYRA_ARCHIVE_SWEEP_PROVIDER, ZyraTechnique, DEFAULT_BRAND_LOGO_URL, ZyraSourceRef, ZyraKnowledgeCitation, ZyraGenerationInput, ZyraAiUsage, ZyraAiResult, ZyraChatDecision, ZyraLiveStaged, ZyraSuiteCache, ZyraTurnContextRefs, ZyraTurnSources, ZyraRoutedScope, ZyraRoutedCount, ZyraTicketScopeEstimate, ZyraPlanTicketScope, ZyraPlanRound, ZyraChatOptions, ZyraResolvedChoice, ZyraResumeCheckpoint, ZyraAppliedOperations, ZyraQueryClient, ZyraChatIntent, ZyraCapabilities, ZyraChatProjectSnapshot, toCamel, pageNumber, isUuid, maskSecret, estimateTokens, normalizeJsonArray, truncateAtWordBoundary, escapeJql, IntegrationProvider, NormalizedTicketDoneness, TicketCategoryLookup, NOT_CONNECTED_RESULT, NOT_FOUND_RESULT, extractHttpStatus, providerDefinition, providerWire, isCatalogProvider, normalizeProviderModel, providerModelCandidates, providerChatUrl, normalizeAnthropicMessagesUrlFor } from "./legacy.helpers";
export { BUG_SEVERITIES, UNASSIGNED_SUITE_ID, InvitationRow, toCamel, pageNumber, isUuid, normalizeJsonArray } from "./legacy.helpers";

@Injectable()
export class LegacyService implements OnModuleInit {
  private readonly logger = new Logger(LegacyService.name);

  constructor(
    private readonly db: DatabaseService,
    private readonly email: EmailService,
    private readonly password: PasswordService,
    private readonly config: AppConfigService,
    private readonly storage: StorageService,
    private readonly ragIngestion: RagIngestionService,
    private readonly ragRetrieval: RagRetrievalService,
    private readonly integrationSync: IntegrationSyncService,
    private readonly apiTokens: ApiTokenService,
    private readonly planLimits: PlanLimitsService,
    private readonly requestCache: RequestCacheService,
    private readonly projectLookup: ProjectLookupService,
    private readonly kbExtractionRunner: KbExtractionRunnerService,
    private readonly suitesCache: SuitesCacheService,
    private readonly testcasesListCache: TestcasesListCacheService,
    private readonly projectOverviewCache: ProjectOverviewCacheService,
    @Inject(forwardRef(() => CustomFieldsService)) private readonly customFields: CustomFieldsService,
    @Inject(forwardRef(() => CustomTagsService)) private readonly customTags: CustomTagsService,
    @Optional() @Inject(forwardRef(() => AutomationAgentsService)) private readonly automationAgents?: AutomationAgentsService,
    @Optional() @Inject(forwardRef(() => PerformanceTestsService)) private readonly performanceTests?: PerformanceTestsService,
    @Optional() @Inject(forwardRef(() => ScriptRunnerService)) private readonly scriptRunner?: ScriptRunnerService,
    @Optional() private readonly zyraChatSessionSvc?: ZyraChatSessionService,
    @Optional() @Inject(forwardRef(() => DocumentWorkflowService)) private readonly documentWorkflowSvc?: DocumentWorkflowService,
    @Optional() @Inject(forwardRef(() => BugsService)) private readonly bugsSvc?: BugsService,
    @Optional() @Inject(forwardRef(() => ReportsService)) private readonly reportsSvc?: ReportsService,
    @Optional() @Inject(forwardRef(() => KnowledgeService)) private readonly knowledgeSvc?: KnowledgeService,
    @Optional() @Inject(forwardRef(() => PlansCyclesService)) private readonly plansCyclesSvc?: PlansCyclesService,
    @Optional() @Inject(forwardRef(() => IntegrationsLegacyService)) private readonly integrationsSvc?: IntegrationsLegacyService,
    @Optional() @Inject(forwardRef(() => TestcasesService)) private readonly testcasesSvc?: TestcasesService,
    @Optional() @Inject(forwardRef(() => WorkspaceProjectsService)) private readonly workspaceProjectsSvc?: WorkspaceProjectsService,
    @Optional() @Inject(forwardRef(() => ZyraAiService)) private readonly zyraAiSvc?: ZyraAiService
  ) { }

  private _zyraChatSessionFallback?: ZyraChatSessionService;
  private get zyraChatSessionService(): ZyraChatSessionService {
    return this.zyraChatSessionSvc ?? (this._zyraChatSessionFallback ??= new ZyraChatSessionService(this.db));
  }

  private _documentWorkflowFallback?: DocumentWorkflowService;
  private get documentWorkflowService(): DocumentWorkflowService {
    return this.documentWorkflowSvc ?? (this._documentWorkflowFallback ??= new DocumentWorkflowService(this.db, this));
  }

  private _bugsFallback?: BugsService;
  private get bugsService(): BugsService {
    return this.bugsSvc ?? (this._bugsFallback ??= new BugsService(this.db, this.storage, this.planLimits, this));
  }

  private _reportsFallback?: ReportsService;
  private get reportsService(): ReportsService {
    return this.reportsSvc ?? (this._reportsFallback ??= new ReportsService(this.db, this.config, this));
  }

  private _knowledgeFallback?: KnowledgeService;
  private get knowledgeService(): KnowledgeService {
    return this.knowledgeSvc ?? (this._knowledgeFallback ??= new KnowledgeService(this.db, this.storage, this.planLimits, this.integrationSync, this.kbExtractionRunner, this.bugsService, this));
  }

  private _plansCyclesFallback?: PlansCyclesService;
  private get plansCyclesService(): PlansCyclesService {
    return this.plansCyclesSvc ?? (this._plansCyclesFallback ??= new PlansCyclesService(this.db, this.storage, this.planLimits, this.bugsService, this.documentWorkflowService, this));
  }

  private _integrationsFallback?: IntegrationsLegacyService;
  private get integrationsService(): IntegrationsLegacyService {
    return this.integrationsSvc ?? (this._integrationsFallback ??= new IntegrationsLegacyService(this.db, this.planLimits, this.integrationSync, this.documentWorkflowService, this));
  }

  private _testcasesFallback?: TestcasesService;
  private get testcasesService(): TestcasesService {
    return this.testcasesSvc ?? (this._testcasesFallback ??= new TestcasesService(this.db, this.suitesCache, this.testcasesListCache, this.customFields, this.customTags, this.integrationsService, this));
  }

  private _workspaceProjectsFallback?: WorkspaceProjectsService;
  private get workspaceProjectsService(): WorkspaceProjectsService {
    return this.workspaceProjectsSvc ?? (this._workspaceProjectsFallback ??= new WorkspaceProjectsService(this.db, this.email, this.password, this.config, this.planLimits, this.requestCache, this.projectOverviewCache, this));
  }

  private _zyraAiFallback?: ZyraAiService;
  private get zyraAiService(): ZyraAiService {
    return this.zyraAiSvc ?? (this._zyraAiFallback ??= new ZyraAiService(this.db, this.ragRetrieval, this.projectLookup, this.integrationsService, this));
  }

  private async authorizeZyraProject(userId: string | null | undefined, projectId: string): Promise<string> {
    const uid = this.requireUser(userId);
    await this.requireProjectAccess(uid, projectId);
    return uid;
  }

  /*
   * Live events of background plan batches — the batch's review panel appearing, each draft as it is
   * staged into it, and the batch finishing — for the chat page's plan stream (LegacyController's
   * plan/events route). Best-effort and in-process: the page still polls the session, which stays the
   * source of truth.
   */
  readonly zyraPlanEvents = new Subject<{ projectId: string; sessionId: string; event: Body }>();

  /*
   * The review batch filled while it is generated ("[Zyra] Stream Main Test Case Review UI
   * Progressively During Generation"). Each finished draft is staged through applyZyraChatOperations —
   * the same checks, suite filing and storage as a whole batch — into ONE ai_generation_requests row:
   * the first draft creates it (onRowCreated), every later one is appended under the row lock that
   * Edit, Discard and Save already take. So the review panel shows exactly what Save saves, while the
   * rest is still being written. Staging is one draft at a time, in arrival order; a failure to stage
   * one draft costs only that draft, never the generation. A batch the user closed ("Discard all")
   * takes nothing more.
   */
  private createZyraLiveBatch(params: {
    projectId: string;
    userId: string | null;
    sessionId: string;
    emit: (event: { reviewRequestId: string; row: Body; staged: number; total: number }) => void;
    onRowCreated?: (reviewRequestId: string) => Promise<void>;
  }): ZyraLiveBatch {
    const { projectId, userId, sessionId } = params;
    let rowId: string | null = null;
    let closed = false;
    let chain: Promise<unknown> = Promise.resolve();
    const tracked = new Set<Promise<unknown>>();
    let activity: Body[] = [];
    const scenarios: number[] = [];
    let staged = 0;
    const suiteCache: ZyraSuiteCache = { byId: new Map(), byName: new Map() };
    const batch: ZyraLiveBatch = {
      total: 0,
      stage: (operation, scenario) => {
        const run = chain.then(async (): Promise<Body | null> => {
          if (closed) return null;
          const applied = await this.applyZyraChatOperations(projectId, userId, sessionId, [operation as ZyraChatDecision["operations"][number]], {
            appendTo: rowId ?? undefined,
            suiteCache
          });
          if (applied.appendClosed) {
            closed = true;
            return null;
          }
          const row = applied.testcases.find((tc) => typeof tc.draftIndex === "number" && tc.reviewRequestId) ?? null;
          if (!row || !applied.reviewRequestId) return null;
          if (!rowId) {
            rowId = applied.reviewRequestId;
            await params.onRowCreated?.(rowId).catch((err) => this.logger.warn(`Live batch ${rowId} could not announce itself: ${err instanceof Error ? err.message : err}`));
          }
          activity.push(...applied.activity);
          staged += 1;
          if (scenario !== null) scenarios.push(scenario);
          try {
            params.emit({ reviewRequestId: rowId, row, staged, total: Math.max(batch.total, staged) });
          } catch {
            // The live view is best-effort.
          }
          return row;
        });
        chain = run.catch(() => undefined);
        return run.catch((err) => {
          this.logger.warn(`A live draft could not be staged for project ${projectId}: ${err instanceof Error ? err.message : err}`);
          return null;
        });
      },
      track: (work) => {
        let entry: Promise<unknown> = Promise.resolve();
        entry = work.catch(() => undefined).finally(() => tracked.delete(entry));
        tracked.add(entry);
      },
      idle: async () => {
        while (tracked.size) await Promise.all([...tracked]);
        await chain;
      },
      reviewRequestId: () => rowId,
      takeActivity: () => {
        const out = activity;
        activity = [];
        return out;
      },
      stagedScenarios: () => [...scenarios],
      stagedCount: () => staged
    };
    return batch;
  }

  /** A batch's staged drafts, as the review panel and a chat message show them. */
  private async zyraReviewRows(reviewRequestId: string): Promise<{ rows: Body[]; savedCount: number }> {
    const res = await this.db.query<{ generated_payload: unknown; saved_count: number | null }>(
      "SELECT generated_payload, saved_count FROM ai_generation_requests WHERE id = $1",
      [reviewRequestId]
    );
    const payload = normalizeJsonArray(res.rows[0]?.generated_payload);
    const rows = await Promise.all(payload.map(async (entry, index) => ({ ...(await this.normalizeAiTaskDraftEntry(entry as Body)), draftIndex: index, reviewRequestId })));
    return { rows, savedCount: Number(res.rows[0]?.saved_count || 0) };
  }

  /*
   * Appends staged proposals to a live batch's row, under the same row lock Edit, Discard and Save
   * take, and reports where they start. A batch the user closed takes nothing (`closed`); one that was
   * emptied by a Save while still generating is reopened for the drafts still coming.
   */
  private async appendZyraReviewProposals(projectId: string, sessionId: string, reviewRequestId: string, proposals: Body[]): Promise<{ closed: boolean; base: number }> {
    const result = await this.db.transaction(async (client) => {
      const res = await client.query("SELECT task_status, generated_payload, activity_log FROM ai_generation_requests WHERE id = $1 AND project_id = $2 FOR UPDATE", [reviewRequestId, projectId]);
      const row = res.rows[0];
      if (!row) return { closed: true, base: 0, reopened: false };
      const log = normalizeJsonArray(row.activity_log) as Body[];
      if (row.task_status === "done" && log[log.length - 1]?.title === "Closed task") return { closed: true, base: 0, reopened: false };
      const existing = normalizeJsonArray(row.generated_payload);
      const statusBefore = String(row.task_status);
      if (proposals.length) {
        const merged = [...existing, ...proposals];
        await client.query(
          `UPDATE ai_generation_requests
           SET generated_payload = $3::jsonb, generated_count = $4, requested_count = GREATEST(requested_count, $4),
               task_status = 'in_review', updated_at = now()
           WHERE id = $1 AND project_id = $2`,
          [reviewRequestId, projectId, JSON.stringify(merged), merged.length]
        );
      }
      return { closed: false, base: existing.length, reopened: proposals.length > 0 && statusBefore !== "in_review" };
    });
    if (result.reopened) await this.recordZyraPendingReviewRequest(sessionId, reviewRequestId);
    return { closed: result.closed, base: result.base };
  }

  /*
   * After a watched turn: drafts staged live must stay reachable however the turn ended. A turn whose
   * reply references the batch needs nothing; a reply that doesn't (it timed out, or failed after
   * drafting) is pointed at it; a turn that wrote no reply at all gets one holding the batch.
   */
  private async keepZyraLiveBatch(turn: { projectId: string; uid: string; sessionId: string }, live: ZyraLiveBatch, message: Body | null): Promise<void> {
    await live.idle();
    const reviewRequestId = live.reviewRequestId();
    if (!reviewRequestId || message?.reviewRequestId === reviewRequestId) return;
    const { rows } = await this.zyraReviewRows(reviewRequestId);
    if (message?.id && message.role === "assistant" && !message.reviewRequestId) {
      await this.db.query(
        "UPDATE zyra_chat_messages SET review_request_id = $2, testcases = $3::jsonb WHERE id = $1 AND review_request_id IS NULL",
        [message.id, reviewRequestId, JSON.stringify(rows)]
      );
      message.reviewRequestId = reviewRequestId;
      message.testcases = rows;
      return;
    }
    const ru = zyraReplyLanguage() === "ru";
    await this.db.query(
      `INSERT INTO zyra_chat_messages (session_id, project_id, user_id, role, content, reasoning_summary, action_type, status, testcases, activity, review_request_id)
       VALUES ($1,$2,$3,'assistant',$4,$5,'create','completed',$6::jsonb,'[]'::jsonb,$7)`,
      [
        turn.sessionId,
        turn.projectId,
        turn.uid,
        ru ? ZYRA_RU.liveTurnStopped(rows.length) : `Generation stopped before it finished — the ${rows.length} test case(s) written so far are below, ready for review.`,
        ru ? ZYRA_RU.liveTurnStoppedReasoning : "This turn failed after some test cases were already drafted; they were kept.",
        JSON.stringify(rows),
        reviewRequestId
      ]
    );
  }

  /** A draft's identity for matching a live-staged draft to the final parse's copy of it. */
  private static zyraDraftKey(draft: Body): string {
    return `${String(draft.title || "").trim().toLowerCase()}\n${String(draft.stepsJson || "")}`;
  }

  /** A streamed draft normalized exactly as the final parse will normalize it at the same position. */
  private zyraNormalizeLiveDraft(raw: Body, element: number): Body | null {
    if (typeof raw.title !== "string" || !raw.title.trim()) return null;
    try {
      const padded = [...Array.from({ length: element }, () => ({ title: "-" })), raw];
      return this.normalizeAiDrafts({ drafts: padded }, element + 1)[element] ?? null;
    } catch {
      return null;
    }
  }

  /*
   * One streamed draft into the live batch: normalized and source-checked like the final drafts, then
   * staged as the same create operation the final mapping builds. A draft that resembles an existing
   * test case is held back — its piece's similarity revision decides it, and it is staged with the
   * rest when the piece finishes (only when the project has test case embeddings at all).
   */
  private async stageZyraLiveDraft(p: {
    live: ZyraLiveBatch;
    record: { keys: string[]; elements: number[] };
    raw: Body;
    element: number;
    size: number;
    scenarioOffset: number;
    projectId: string;
    sourceRefIndex: Map<string, ZyraSourceRef>;
    createOperation: (draft: Body) => Body;
  }): Promise<void> {
    if (p.element >= p.size) return;
    const draft = this.zyraNormalizeLiveDraft(p.raw, p.element);
    if (!draft) return;
    draft.sourceRefs = LegacyService.sanitizeZyraSourceRefs(draft.sourceRefs, p.sourceRefIndex);
    const { matchesByIndex } = await this.zyraSimilarityFeedbackForDrafts(p.projectId, [draft]);
    if (matchesByIndex[0]) return;
    const scenario = typeof draft.scenario === "number" && draft.scenario >= 1 && draft.scenario <= p.size ? draft.scenario + p.scenarioOffset : null;
    const row = await p.live.stage(p.createOperation(draft), scenario);
    if (row) {
      p.record.keys.push(LegacyService.zyraDraftKey(draft));
      p.record.elements.push(p.element);
    }
  }

  // --- API tokens (project-scoped machine credentials) -------------------
  // Backs GET/POST/DELETE /api/projects/:id/apikeys. Access is gated by the
  // same project-membership check used across the rest of the API.

  async listApiKeys(userId: string | null | undefined, projectId: string) {
    await this.requireProjectAccess(userId, projectId);
    return this.apiTokens.listTokens(projectId);
  }

  // The Settings page already hides token management from QA engineers; this is the same rule where
  // it can't be bypassed. Without it any project member could POST /apikeys directly, and a token is
  // a standing credential that outlives the member's session.
  private assertCanManageApiKeys(project: { caller_role?: string }, action: string) {
    if (this.normalizeRole(project.caller_role ?? "") === "qa_engineer") {
      throw new ForbiddenException({ error: `Only project owners and managers can ${action} API tokens` });
    }
  }

  async createApiKey(userId: string | null | undefined, projectId: string, body: Body) {
    const uid = this.requireUser(userId);
    const project = await this.requireProjectAccess(uid, projectId);
    this.assertCanManageApiKeys(project, "create");
    const name = String(body?.name || "").trim();
    if (!name) throw new BadRequestException({ error: "name is required" });
    return this.apiTokens.issueToken(uid, projectId, name, body?.scopes, body?.expiresInDays);
  }

  async revokeApiKey(userId: string | null | undefined, projectId: string, keyId: string) {
    const project = await this.requireProjectAccess(userId, projectId);
    this.assertCanManageApiKeys(project, "revoke");
    if (!isUuid(keyId)) throw new NotFoundException({ error: "API key not found" });
    const removed = await this.apiTokens.revokeToken(projectId, keyId);
    if (!removed) throw new NotFoundException({ error: "API key not found" });
    return { ok: true };
  }

  enqueueEmbedding(organizationId: string, projectId: string, sourceType: "document" | "file", sourceId: string, reason: "created" | "updated" | "transcribed"): void {
    void this.ragIngestion.enqueueEmbedding({ organizationId, projectId, sourceType, sourceId, reason }).catch(() => undefined);
  }

  // Test-case counterpart of enqueueEmbedding. Called from insertTestCaseWithClient,
  // updateTestCaseWithClient, and patchTestCaseFromZyraWithClient — the three low-level methods
  // createTestCase(), updateTestCase(), and patchTestCaseFromZyra() all funnel through (including
  // the Zyra chat/task review-batch save loops, which call the WithClient variants directly).
  // Not called from bulkCreateTestCases (import) or zyraBatchInsertTestCases (staged Zyra
  // drafts, not yet written to testcases) — see rag-ingestion.service.ts's enqueueTestcaseEmbedding
  // comment for why that's a deliberate scope limit, not an oversight.
  enqueueTestcaseEmbedding(projectId: string, testcaseId: string, reason: "created" | "updated"): void {
    void this.ragIngestion.enqueueTestcaseEmbedding({ projectId, testcaseId, reason }).catch(() => undefined);
  }

  // "Auto-comment on Jira/Linear/Notion ticket" (projects.settings.jiraAutoComment / linearAutoComment /
  // notionAutoComment,
  // IntegrationAiGenerationSettings.tsx). Called from zyraSave once a save has committed: posts ONE
  // comment per ticket, listing exactly the test cases that save wrote for it. The list is grouped
  // from the committed rows themselves (their own jira_issue_key/linear_issue_key), so a test case
  // from another task, or from an earlier save of this one, can never appear in it.
  //
  // Replaces the earlier per-row sync (one "Test case added by Zyra" comment per test case, posted
  // whether or not the setting was on). Every outcome — including the skips — is recorded in
  // integration_ticket_comments before anything leaves the building (V123 says why), and that claim
  // is what makes this idempotent: it is keyed on the save event, so a second pass over the same save
  // finds its claim already taken and posts nothing. Only the provider call itself runs in the
  // background; the decision and the claim are cheap DB work finished before zyraSave returns.
  //
  // Never throws — a comment is a side effect of a save that has already succeeded.
  private async queueZyraTicketComments(
    projectId: string,
    uid: string,
    taskId: string,
    saveEventId: string,
    rows: Body[],
    actions: Array<"add" | "update" | "archive">
  ): Promise<void> {
    try {
      const groups = this.zyraTicketCommentGroups(rows, actions);
      if (!groups.length) return;
      const settings = this.parseProjectSettings((await this.getProject(projectId)).settings);
      const connected = new Map<TicketProvider, boolean>();
      for (const group of groups) {
        // Each ticket on its own: a failure claiming or recording one ticket's comment must not
        // stop the save's other tickets from being commented on.
        try {
          const enabled = settings[`${group.provider}AutoComment`] === true;
          if (enabled && !connected.has(group.provider)) {
            connected.set(group.provider, await this.ticketProviderConnected(projectId, group.provider));
          }
          const status = !enabled ? "skipped_disabled" : connected.get(group.provider) ? "pending" : "skipped_not_connected";
          // A Notion "issue key" is the page id, which means nothing to a reader: the comment and the
          // task activity name the page by its title instead.
          const ticketLabel = group.provider === "notion" ? await this.notionPageLabel(projectId, group.issueKey) : group.issueKey;
          const content = this.zyraTicketCommentContent(projectId, group.issueKey, group.entries, ticketLabel);
          const claim = await this.db.query<{ id: string }>(
            `INSERT INTO integration_ticket_comments
               (project_id, generation_request_id, save_event_id, provider, issue_key, testcase_ids, status, comment_text, posted_by)
             VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, $9)
             ON CONFLICT (generation_request_id, save_event_id, provider, issue_key) DO NOTHING
             RETURNING id`,
            [
              projectId,
              taskId,
              saveEventId,
              group.provider,
              group.issueKey,
              JSON.stringify(group.entries.map((entry) => String(entry.row.id))),
              status,
              content.markdown,
              uid
            ]
          );
          const claimId = claim.rows[0]?.id;
          if (!claimId) continue;
          const label = TICKET_PROVIDER_LABELS[group.provider];
          if (status === "pending") {
            void this.deliverZyraTicketComment(projectId, taskId, claimId, group.provider, group.issueKey, group.entries.length, content).catch(() => undefined);
          } else if (status === "skipped_disabled") {
            await this.appendZyraTaskActivity(projectId, taskId, `No ${label} comment posted`, `Auto-comment on ${label} ticket is off for this project, so ${ticketLabel} was not commented on.`);
          } else {
            await this.appendZyraTaskActivity(projectId, taskId, `No ${label} comment posted`, `${label} is not connected, so ${ticketLabel} was not commented on.`);
          }
        } catch (err) {
          this.logger.warn(`Failed to queue the ${group.provider} comment for ${group.issueKey} (task ${taskId}): ${err instanceof Error ? err.message : String(err)}`);
        }
      }
    } catch (err) {
      this.logger.warn(`Failed to queue Zyra ticket comments for task ${taskId}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  // Which ticket(s) each committed row belongs to. Keyed per provider + key: a row carries the key it
  // was actually written with, so a chat save that touched test cases of two tickets yields two
  // groups, each listing only its own rows.
  private zyraTicketCommentGroups(
    rows: Body[],
    actions: Array<"add" | "update" | "archive">
  ): Array<{ provider: TicketProvider; issueKey: string; entries: Array<{ row: Body; action: "add" | "update" | "archive" }> }> {
    const groups = new Map<string, { provider: TicketProvider; issueKey: string; entries: Array<{ row: Body; action: "add" | "update" | "archive" }> }>();
    rows.forEach((row, index) => {
      const action = actions[index];
      if (!row?.id || !action) return;
      for (const provider of ["jira", "linear", "notion"] as const) {
        const linked = provider === "jira" ? row.jiraIssueKey : provider === "linear" ? row.linearIssueKey : row.notionPageId;
        const issueKey = String(linked || "").trim();
        if (!issueKey) continue;
        const mapKey = `${provider}:${issueKey}`;
        const group = groups.get(mapKey) ?? { provider, issueKey, entries: [] };
        // Listed once per ticket even if the batch touched the same row twice — the later action wins.
        group.entries = group.entries.filter((entry) => String(entry.row.id) !== String(row.id));
        group.entries.push({ row, action });
        groups.set(mapKey, group);
      }
    });
    return Array.from(groups.values());
  }

  // A task that names more than one ticket (the Feedback tab's pickers, or several keys passed to
  // createZyraTask) is generated in ONE provider call, so which ticket each draft belongs to can only
  // come from the draft itself: the ticket labels it cites in sourceRefs (the prompt labels every
  // Jira/Linear ticket by its key). A draft is stamped with a provider's key only when it cites
  // exactly one of THIS task's tickets on that provider — never a key the model made up, never a
  // guess between two. A single-ticket task is left untouched: zyraSaveAttempt links every draft to
  // that one ticket, exactly as it always has. Mutates `drafts`; returns how many of them could not
  // be attributed to any ticket.
  //
  // `knowledgeLabels` (zyraKnowledgeTicketLabels) adds the "KB N" label of each ticket's Knowledge
  // Base mirror: a ticket picked through the KB reaches the prompt under both, and citing either
  // means that ticket — but only a ticket this task actually names, never one a stray document
  // happens to mirror.
  private zyraAttributeDraftsToTickets(
    drafts: Body[],
    jiraIssueKeys: string[],
    linearIssueKeys: string[],
    notionPageIds: string[],
    knowledgeLabels: Map<string, { provider: TicketProvider; issueKey: string }> = new Map(),
    notionKeys: Map<string, string> = new Map()
  ): number {
    if (jiraIssueKeys.length + linearIssueKeys.length + notionPageIds.length <= 1) return 0;
    const byLabel = new Map<string, { provider: TicketProvider; issueKey: string }>();
    for (const issueKey of jiraIssueKeys) byLabel.set(issueKey.trim().toLowerCase(), { provider: "jira", issueKey });
    for (const issueKey of linearIssueKeys) byLabel.set(issueKey.trim().toLowerCase(), { provider: "linear", issueKey });
    // The prompt labels a Notion page by its short display key (notionPageKey), not its page id.
    for (const issueKey of notionPageIds) byLabel.set((notionKeys.get(issueKey) || notionPageKey(issueKey)).toLowerCase(), { provider: "notion", issueKey });
    for (const [label, ticket] of knowledgeLabels) {
      const own = (ticket.provider === "jira" ? jiraIssueKeys : ticket.provider === "linear" ? linearIssueKeys : notionPageIds).find((key) => key.trim().toLowerCase() === ticket.issueKey.trim().toLowerCase());
      if (own) byLabel.set(label, { provider: ticket.provider, issueKey: own });
    }
    let unattributed = 0;
    for (const draft of drafts) {
      const cited: Record<TicketProvider, Set<string>> = { jira: new Set(), linear: new Set(), notion: new Set() };
      for (const ref of Array.isArray(draft.sourceRefs) ? draft.sourceRefs : []) {
        // A raw label on the task-board path; a resolved {type, id, title} wherever refs were sanitized.
        const label = typeof ref === "string" ? ref : ref && typeof ref === "object" ? String((ref as Body).id ?? "") : "";
        const match = byLabel.get(label.trim().toLowerCase());
        if (match) cited[match.provider].add(match.issueKey);
      }
      draft.jiraIssueKey = cited.jira.size === 1 ? Array.from(cited.jira)[0] : null;
      draft.linearIssueKey = cited.linear.size === 1 ? Array.from(cited.linear)[0] : null;
      draft.notionPageId = cited.notion.size === 1 ? Array.from(cited.notion)[0] : null;
      if (!draft.jiraIssueKey && !draft.linearIssueKey && !draft.notionPageId) unattributed += 1;
    }
    return unattributed;
  }

  private zyraUnattributedDraftsActivity(unattributed: number, total: number, createdAt: string): Body[] {
    if (!unattributed) return [];
    return [{
      actor: "system",
      stage: "in_review",
      title: "Some drafts not linked to a ticket",
      detail: `${unattributed} of ${total} draft(s) don't cite exactly one of this task's tickets, so they will be saved without a ticket link and won't appear in any ticket comment.`,
      createdAt
    }];
  }

  // Which ticket one create-type draft is written against, and which already-linked test case (if
  // any) it regenerates in place. `ctx.jiraIssueKey`/`linearIssueKey` are the task's ticket only when
  // it has exactly one — every other draft carries its own key (zyraAttributeDraftsToTickets, or a
  // chat draft's). Already-linked rows are paired per ticket, oldest first: the Nth draft for ticket
  // K updates the Nth row already linked to K — the same positional pairing a single-ticket task has
  // always used, kept within one ticket so a regeneration never rewrites another ticket's case. A
  // row is claimed at most once per save, even if it is linked to two of this task's tickets.
  private zyraDraftTicketLink(ctx: ZyraSaveEntryContext, draft: Body) {
    const jiraIssueKey = String(draft.jiraIssueKey || ctx.jiraIssueKey || "").trim() || null;
    const linearIssueKey = String(draft.linearIssueKey || ctx.linearIssueKey || "").trim() || null;
    const notionPageId = String(draft.notionPageId || ctx.notionPageId || "").trim() || null;
    const poolKey = jiraIssueKey ? `jira:${jiraIssueKey}` : linearIssueKey ? `linear:${linearIssueKey}` : notionPageId ? `notion:${notionPageId}` : null;
    let existingLinkedRow: Body | undefined;
    if (poolKey) {
      const pool = ctx.existingLinkedByTicket.get(poolKey) || [];
      let position = ctx.linkedPositions.get(poolKey) ?? 0;
      while (position < pool.length && ctx.claimedLinkedIds.has(String(pool[position].id))) position += 1;
      existingLinkedRow = pool[position];
      ctx.linkedPositions.set(poolKey, position + 1);
      if (existingLinkedRow?.id) ctx.claimedLinkedIds.add(String(existingLinkedRow.id));
    }
    return {
      jiraIssueKey,
      jiraUrl: jiraIssueKey ? ctx.ticketUrls.get(`jira:${jiraIssueKey}`) ?? null : null,
      linearIssueKey,
      linearUrl: linearIssueKey ? ctx.ticketUrls.get(`linear:${linearIssueKey}`) ?? null : null,
      notionPageId,
      notionUrl: notionPageId ? ctx.ticketUrls.get(`notion:${notionPageId}`) ?? null : null,
      existingLinkedRow
    };
  }

  // The link a ticket comment gives each test case — read by people other than this deployment's
  // own user, on their own machines. PUBLIC_APP_URL when set, else FRONTEND_URL (already the public
  // address on stage/production). Null when that address could only work on this machine or
  // network (a local stack's http://localhost:1020): the comment then lists the test case as plain
  // text instead of a link that opens each reader's own localhost.
  private zyraTestcaseKbUrl(projectId: string, testcaseId: string): string | null {
    const base = externallyReachableBaseUrl(this.config.publicAppUrl || this.config.frontendUrl);
    return base ? `${base}/projects/${projectId}/testcases/${testcaseId}` : null;
  }

  // One comment body, rendered twice from the same sections: Atlassian Document Format for Jira
  // (REST v3 only accepts ADF — the same shape jiraComment already sends) and markdown for Linear,
  // which is also what the ledger stores as comment_text. Capped so a very large save still fits
  // comfortably under Jira's comment size limit; the overflow is counted, not silently dropped.
  private zyraTicketCommentContent(
    projectId: string,
    issueKey: string,
    entries: Array<{ row: Body; action: "add" | "update" | "archive" }>,
    ticketLabel: string = issueKey
  ): { markdown: string; adf: Body } {
    let budget = ZYRA_TICKET_COMMENT_MAX_ITEMS;
    const sections = (
      [["add", "Added"], ["update", "Updated"], ["archive", "Archived"]] as const
    ).map(([action, label]) => {
      const all = entries.filter((entry) => entry.action === action);
      const shown = all.slice(0, Math.max(0, budget));
      budget -= shown.length;
      return {
        label: `${label} (${all.length})`,
        items: shown.map(({ row }) => ({
          externalId: String(row.externalId || "").trim(),
          title: String(row.title || "").trim() || "Untitled test case",
          url: this.zyraTestcaseKbUrl(projectId, String(row.id))
        }))
      };
    }).filter((section) => section.items.length);
    const total = entries.length;
    const hidden = total - sections.reduce((sum, section) => sum + section.items.length, 0);
    const heading = "Generated by RuangQA";
    const summary = `Asisten QA saved ${total} test case${total === 1 ? "" : "s"} for ${ticketLabel} in RuangQA.`;
    const overflow = hidden > 0 ? `…and ${hidden} more in RuangQA.` : "";

    const escapeLinkText = (text: string) => text.replace(/([\[\]\\])/g, "\\$1");
    // No reachable URL (see zyraTestcaseKbUrl): the same line, as plain text.
    const markdownItem = (item: { externalId: string; title: string; url: string | null }) => {
      const label = item.externalId || item.title;
      const head = item.url ? `[${escapeLinkText(label)}](${item.url})` : label;
      return item.externalId ? `- ${head} — ${item.title}` : `- ${head}`;
    };
    const markdown = [
      `**${heading}**`,
      summary,
      ...sections.map((section) => [
        `**${section.label}**`,
        ...section.items.map(markdownItem)
      ].join("\n")),
      ...(overflow ? [overflow] : [])
    ].join("\n\n");

    const text = (value: string, marks?: Body[]) => (marks ? { type: "text", text: value, marks } : { type: "text", text: value });
    const paragraph = (...content: Body[]) => ({ type: "paragraph", content });
    const adf = {
      type: "doc",
      version: 1,
      content: [
        paragraph(text(heading, [{ type: "strong" }])),
        paragraph(text(summary)),
        ...sections.flatMap((section) => [
          paragraph(text(section.label, [{ type: "strong" }])),
          {
            type: "bulletList",
            content: section.items.map((item) => ({
              type: "listItem",
              content: [(() => {
                const marks = item.url ? [{ type: "link", attrs: { href: item.url } }] : undefined;
                return item.externalId
                  ? paragraph(text(item.externalId, marks), text(` — ${item.title}`))
                  : paragraph(text(item.title, marks));
              })()]
            }))
          }
        ]),
        ...(overflow ? [paragraph(text(overflow))] : [])
      ]
    };
    return { markdown, adf };
  }

  private async deliverZyraTicketComment(
    projectId: string,
    taskId: string,
    claimId: string,
    provider: TicketProvider,
    issueKey: string,
    count: number,
    content: { markdown: string; adf: Body }
  ): Promise<void> {
    const label = TICKET_PROVIDER_LABELS[provider];
    try {
      const remoteId = provider === "jira"
        ? await this.jiraPostComment(projectId, issueKey, content.adf)
        : provider === "notion"
          ? await this.notionPostComment(projectId, issueKey, content.markdown)
          : await this.linearPostComment(projectId, issueKey, content.markdown);
      await this.db.query(
        "UPDATE integration_ticket_comments SET status = 'posted', remote_comment_id = $2, posted_at = now(), updated_at = now() WHERE id = $1",
        [claimId, remoteId]
      );
      await this.appendZyraTaskActivity(projectId, taskId, `Posted ${label} comment`, `Listed ${count} test case${count === 1 ? "" : "s"} on ${provider === "notion" ? await this.notionPageLabel(projectId, issueKey) : issueKey}.`);
    } catch (err) {
      const reason = this.integrationErrorReason(err, label, issueKey);
      this.logger.warn(`Failed to post Zyra ticket comment to ${label} ${issueKey}: ${reason}`);
      await this.db.query(
        "UPDATE integration_ticket_comments SET status = 'failed', reason = $2, updated_at = now() WHERE id = $1",
        [claimId, reason.slice(0, 2000)]
      ).catch(() => undefined);
      await this.appendZyraTaskActivity(projectId, taskId, `${label} comment failed`, `Couldn't post the test case list to ${issueKey}: ${reason}`);
    }
  }

  private formatTicketComment(row: Body): Body {
    return {
      id: String(row.id),
      provider: row.provider,
      issueKey: row.issue_key,
      status: row.status,
      reason: row.reason ?? null,
      testcaseCount: normalizeJsonArray(row.testcase_ids).length,
      postedAt: row.posted_at ?? null,
      createdAt: row.created_at,
      updatedAt: row.updated_at
    };
  }

  // The ticket comments one task's saves produced — what the task page shows next to its Retry action.
  async zyraTaskTicketComments(projectId: string, userId: string | null | undefined, taskId: string) {
    await this.requireProjectAccess(this.requireUser(userId), projectId);
    if (!isUuid(taskId)) throw new NotFoundException({ error: "Asisten QA task not found" });
    const res = await this.db.query(
      `SELECT id, provider, issue_key, status, reason, testcase_ids, posted_at, created_at, updated_at
       FROM integration_ticket_comments WHERE project_id = $1 AND generation_request_id = $2
       ORDER BY created_at ASC`,
      [projectId, taskId]
    );
    return { list: res.rows.map((row) => this.formatTicketComment(row)) };
  }

  // Re-sends ONE failed ticket comment — e.g. after reconnecting Jira. Only 'failed' is retryable: a
  // 'posted' comment is already on the ticket, 'pending' is in flight, and a skip was a decision (the
  // setting was off, or nothing was connected), not an error. The failed -> pending UPDATE is the
  // claim, so a double-click or a second tab can never post the same comment twice.
  //
  // The comment is rebuilt from the test cases' current titles, not replayed byte for byte, so a
  // rename since the save is reflected, and a test case deleted since is left out.
  async zyraRetryTicketComment(projectId: string, userId: string | null | undefined, taskId: string, commentId: string) {
    const uid = this.requireUser(userId);
    await this.requireProjectAccess(uid, projectId);
    if (!isUuid(taskId) || !isUuid(commentId)) throw new NotFoundException({ error: "Ticket comment not found" });
    const claimed = await this.db.query(
      `UPDATE integration_ticket_comments SET status = 'pending', reason = NULL, posted_by = $4, updated_at = now()
       WHERE id = $1 AND project_id = $2 AND generation_request_id = $3 AND status = 'failed'
       RETURNING *`,
      [commentId, projectId, taskId, uid]
    );
    const row = claimed.rows[0];
    if (!row) {
      const existing = await this.db.query(
        "SELECT status FROM integration_ticket_comments WHERE id = $1 AND project_id = $2 AND generation_request_id = $3",
        [commentId, projectId, taskId]
      );
      if (!existing.rows[0]) throw new NotFoundException({ error: "Ticket comment not found" });
      throw new ConflictException({ error: `This comment is "${existing.rows[0].status}" — only a failed comment can be retried.` });
    }
    const provider = row.provider as TicketProvider;
    const label = TICKET_PROVIDER_LABELS[provider];
    const content = await this.rebuildZyraTicketCommentContent(projectId, row);
    if (!content) {
      const reason = "None of the test cases in this comment exist anymore, so there is nothing to post.";
      await this.db.query("UPDATE integration_ticket_comments SET status = 'failed', reason = $2, updated_at = now() WHERE id = $1", [row.id, reason]);
      await this.appendZyraTaskActivity(projectId, taskId, `${label} comment failed`, `Couldn't post the test case list to ${row.issue_key}: ${reason}`);
    } else {
      await this.db.query("UPDATE integration_ticket_comments SET comment_text = $2 WHERE id = $1", [row.id, content.markdown]);
      await this.appendZyraTaskActivity(projectId, taskId, `Retrying ${label} comment`, `Re-sending the test case list to ${row.issue_key}.`);
      // Awaited here (unlike after a save), so the caller gets the outcome in the response.
      await this.deliverZyraTicketComment(projectId, taskId, String(row.id), provider, String(row.issue_key), content.count, content);
    }
    const fresh = await this.db.query("SELECT * FROM integration_ticket_comments WHERE id = $1", [row.id]);
    return this.formatTicketComment(fresh.rows[0]);
  }

  private async rebuildZyraTicketCommentContent(projectId: string, row: Body): Promise<{ markdown: string; adf: Body; count: number } | null> {
    const ids = normalizeJsonArray(row.testcase_ids).map(String).filter((id) => isUuid(id));
    if (!ids.length) return null;
    const res = await this.db.query(
      "SELECT id, external_id, title FROM testcases WHERE project_id = $1 AND id = ANY($2::uuid[]) AND deleted_at IS NULL",
      [projectId, ids]
    );
    const byId = new Map(res.rows.map((tc) => [String(tc.id), tc]));
    const actions = this.zyraTicketCommentActions(String(row.comment_text || ""));
    const entries = ids
      .filter((id) => byId.has(id))
      .map((id) => ({
        row: { id, externalId: byId.get(id)!.external_id, title: byId.get(id)!.title },
        // Recovered from the section it was listed under when first built. A case past the list cap
        // (never listed by name) was not recorded under any section and falls back to "add".
        action:
          actions.get(id.toLowerCase()) ??
          actions.get(`ext:${String(byId.get(id)!.external_id || "").toLowerCase()}`) ??
          ("add" as const)
      }));
    if (!entries.length) return null;
    const ticketLabel = row.provider === "notion" ? await this.notionPageLabel(projectId, String(row.issue_key)) : String(row.issue_key);
    return { ...this.zyraTicketCommentContent(projectId, String(row.issue_key), entries, ticketLabel), count: entries.length };
  }

  // Which section (Added / Updated / Archived) each test case was listed under in a comment
  // zyraTicketCommentContent built — read back from its own markdown. A linked line is keyed by the
  // test case id in its URL; a plain line (no reachable URL, see zyraTestcaseKbUrl) by the external
  // id it starts with, as "ext:<id>".
  private zyraTicketCommentActions(markdown: string): Map<string, "add" | "update" | "archive"> {
    const sectionAction: Record<string, "add" | "update" | "archive"> = { Added: "add", Updated: "update", Archived: "archive" };
    const actions = new Map<string, "add" | "update" | "archive">();
    let current: "add" | "update" | "archive" | null = null;
    for (const line of markdown.split("\n")) {
      const heading = /^\*\*(Added|Updated|Archived) \(\d+\)\*\*$/.exec(line.trim());
      if (heading) {
        current = sectionAction[heading[1]];
        continue;
      }
      if (!current) continue;
      const id = /\/testcases\/([0-9a-f-]{36})\)/i.exec(line)?.[1];
      if (id) {
        actions.set(id.toLowerCase(), current);
        continue;
      }
      const plain = /^- ([^\s[\]]+) — /.exec(line.trim())?.[1];
      if (plain) actions.set(`ext:${plain.toLowerCase()}`, current);
    }
    return actions;
  }

  // Connection check only (no token refresh, no network) — the refresh happens at post time.
  private async ticketProviderConnected(projectId: string, provider: TicketProvider): Promise<boolean> {
    if (provider === "jira") return Boolean(await this.getJiraConnection(projectId, false));
    const organizationId = await this.projectOrganizationId(projectId);
    return Boolean(await this.getIntegrationConnection(organizationId, provider, false));
  }

  private async appendZyraTaskActivity(projectId: string, taskId: string, title: string, detail: string): Promise<void> {
    const entry = [{ actor: "system", stage: "info", title, detail, createdAt: new Date().toISOString() }];
    await this.db.query(
      "UPDATE ai_generation_requests SET activity_log = activity_log || $3::jsonb WHERE id = $1 AND project_id = $2",
      [taskId, projectId, JSON.stringify(entry)]
    ).catch(() => undefined);
  }

  // The user-facing half of a provider error: HttpExceptions thrown by jiraFetch/linearGraphQL carry
  // it as `error` on their response body rather than as the exception's own message. 401 and 403
  // share one generic message everywhere else (cleanAuthErrorOrNull); for a ticket comment they need
  // different fixes, so they get different reasons here.
  private integrationErrorReason(err: unknown, provider: string, issueKey?: string): string {
    const providerStatus = (err as { providerStatus?: number })?.providerStatus;
    // Notion's 403 is about the integration's capabilities or what is shared with it, and
    // notionFetch already wrote the exact remedy (insert-comment capability, share the page) into
    // the error, so that text is the reason rather than the Jira/Linear permission wording below.
    if (provider === "Notion" && providerStatus === 403) {
      const detail = (err as { getResponse?: () => unknown })?.getResponse?.();
      if (detail && typeof detail === "object" && typeof (detail as Body).error === "string") return String((detail as Body).error);
    }
    if (providerStatus === 401) {
      return `${provider} rejected the connection's credentials (401) — the authorization has expired or been revoked. Reconnect ${provider} in workspace settings, then retry.`;
    }
    if (providerStatus === 403) {
      return `${provider} refused the comment (403) — the connected ${provider} account doesn't have permission to comment on this issue. Give that account comment permission in the ${provider} project, or reconnect with an account that has it, then retry.`;
    }
    // Jira answers 404 both when the key does not exist on the connected site and when the connected
    // account cannot see it. After a reconnect to another Jira site, every ticket linked on the old
    // one lands here, so the reason names the key and both causes instead of a bare status.
    if (provider === "Jira" && providerStatus === 404) {
      return `Jira could not find ${issueKey || "this issue"} (404) — it does not exist on the connected Jira site, or the connected account cannot see it. If Jira was reconnected to a different site, link a ticket from the new site; otherwise give the connected account access to the project, then retry.`;
    }
    const response = (err as { getResponse?: () => unknown })?.getResponse?.();
    if (response && typeof response === "object" && typeof (response as Body).error === "string") return String((response as Body).error);
    return err instanceof Error ? err.message : String(err);
  }

  // Which ticket each Knowledge Base document is the mirror of. Only mirror documents count — a
  // user's own note that mentions a key is not the ticket — and they resolve to a key through the
  // ticket table the mirror was written from, because a mirror stores the provider's issue id in
  // source_external_id, not the key. Project-scoped on both sides, so a document id from another
  // project resolves to nothing. Keyed by document id; a document that isn't a ticket mirror is
  // simply absent.
  private async zyraMirrorTicketsByDocument(
    projectId: string,
    documentIds: string[]
  ): Promise<Map<string, { provider: TicketProvider; issueKey: string }>> {
    const ids = Array.from(new Set(documentIds.filter((id) => isUuid(id))));
    const byDocument = new Map<string, { provider: TicketProvider; issueKey: string }>();
    if (!ids.length) return byDocument;
    const res = await this.db.query<{ id: string; provider: TicketProvider; issue_key: string }>(
      `SELECT d.id, d.source_provider AS provider, COALESCE(j.jira_issue_key, l.linear_issue_key, n.notion_page_id) AS issue_key
       FROM knowledge_documents d
       LEFT JOIN jira_tickets j
         ON d.source_provider = 'jira' AND j.project_id = d.project_id AND j.jira_issue_id = d.source_external_id
       LEFT JOIN linear_tickets l
         ON d.source_provider = 'linear' AND l.project_id = d.project_id AND l.linear_issue_id = d.source_external_id
       LEFT JOIN notion_pages n
         ON d.source_provider = 'notion' AND n.project_id = d.project_id AND n.notion_page_id = d.source_external_id
       WHERE d.project_id = $1 AND d.id = ANY($2::uuid[]) AND d.is_deleted = false
         AND d.source_role = 'mirror' AND d.source_provider IN ('jira', 'linear', 'notion')
         AND COALESCE(j.jira_issue_key, l.linear_issue_key, n.notion_page_id) IS NOT NULL`,
      [projectId, ids]
    );
    for (const row of res.rows) byDocument.set(String(row.id), { provider: row.provider, issueKey: String(row.issue_key) });
    return byDocument;
  }

  // Every ticket a Task-board task's Knowledge Base selection mirrors (see aiGenerate), one entry
  // per ticket however many of its documents were picked, ordered by provider then key.
  private async zyraTicketsFromKnowledgeSelection(
    projectId: string,
    knowledgeItemIds: string[]
  ): Promise<Array<{ provider: TicketProvider; issueKey: string }>> {
    const unique = new Map<string, { provider: TicketProvider; issueKey: string }>();
    for (const ticket of (await this.zyraMirrorTicketsByDocument(projectId, knowledgeItemIds)).values()) {
      unique.set(`${ticket.provider}:${ticket.issueKey}`, ticket);
    }
    return Array.from(unique.values()).sort((a, b) => a.provider.localeCompare(b.provider) || a.issueKey.localeCompare(b.issueKey));
  }

  // "KB N" prompt label (lower-cased, as zyraAttributeDraftsToTickets matches labels) -> the ticket
  // that knowledge item is the mirror of. A ticket picked through the Knowledge Base reaches the
  // prompt twice — as "KB N" and under its own key — and a draft may cite either.
  private async zyraKnowledgeTicketLabels(
    projectId: string,
    knowledge: Array<{ citation?: ZyraKnowledgeCitation }>
  ): Promise<Map<string, { provider: TicketProvider; issueKey: string }>> {
    const documentIds = knowledge.map((item) => (item.citation?.sourceType === "document" ? item.citation.sourceId : "")).filter(Boolean);
    const byDocument = await this.zyraMirrorTicketsByDocument(projectId, documentIds);
    const labels = new Map<string, { provider: TicketProvider; issueKey: string }>();
    knowledge.forEach((item, index) => {
      const ticket = item.citation?.sourceType === "document" ? byDocument.get(item.citation.sourceId) : undefined;
      if (ticket) labels.set(`kb ${index + 1}`, ticket);
    });
    return labels;
  }

  async onModuleInit(): Promise<void> {
    this.resumeInterruptedZyraChatPlans().catch((err) => {
      this.logger.warn(`Failed to resume Zyra chat plans on startup: ${err instanceof Error ? err.message : err}`);
    });
  }

  // A backend restart kills any in-flight continueZyraChatPlan loop instantly — it's an
  // in-memory fire-and-forget task, not a durable job — leaving the session's active_plan
  // set with no further batches ever posting and no error message, until the user happens
  // to send an unrelated message (which just cancels it as a side effect). Resume every
  // plan that was genuinely still running (not one a user or a graceful error already
  // paused — those wait for an explicit "continue") once at boot so a deploy/crash mid-plan
  // self-heals instead of stalling silently.
  private async resumeInterruptedZyraChatPlans(): Promise<void> {
    const res = await this.db.query(
      "SELECT id, project_id, user_id, active_plan FROM zyra_chat_sessions WHERE deleted_at IS NULL AND active_plan IS NOT NULL AND active_plan->>'status' = 'running'"
    ).catch(() => ({ rows: [] as Body[] }));
    for (const row of res.rows) {
      const plan = row.active_plan as Body | null;
      const planId = plan?.planId ? String(plan.planId) : "";
      if (!planId) continue;
      this.logger.log(`Resuming interrupted Zyra chat plan for session ${row.id} (${Number(plan?.doneCount) || 0}/${Number(plan?.totalCount) || 0} done)`);
      void this.continueZyraChatPlan(String(row.project_id), row.user_id ? String(row.user_id) : null, String(row.id), planId).catch(() => undefined);
    }
  }

  /**
   * "There is a signed-in caller" on its own, for routes with nothing else to authorize against.
   *
   * requireUser is private; this is the same check exposed for the notification routes, which have no
   * project or workspace in their URL to resolve.
   */
  requireSession(userId?: string | null): string {
    return this.requireUser(userId);
  }

  private requireUser(userId?: string | null): string {
    if (!userId) throw new BadRequestException({ error: "Authentication required" });
    return userId;
  }

  private async requirePlatformAdmin(userId?: string | null): Promise<string> {
    const uid = this.requireUser(userId);
    const result = await this.db.query("SELECT 1 FROM platform_admins WHERE user_id = $1 LIMIT 1", [uid]);
    if (!result.rows[0]) throw new ForbiddenException({ error: "Platform admin access required" });
    return uid;
  }

  async logProjectActivity(projectId: string, actorId: string | null, action: string, entityType: string, entityId: string | null, entityName: string | null, diff: Body) {
    await this.db.query(
      `INSERT INTO audit_logs (project_id, actor_id, action, entity_type, entity_id, entity_name, diff, organization_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb, (SELECT organization_id FROM projects WHERE id = $1))`,
      [projectId, actorId, action, entityType, entityId, entityName, JSON.stringify(diff)]
    ).catch(() => undefined);
  }

  // Sibling to logProjectActivity for pure workspace-level events with no project
  // context (membership/invite lifecycle) — project_id stays NULL.
  async logWorkspaceActivity(organizationId: string, actorId: string | null, action: string, entityType: string, entityId: string | null, entityName: string | null, diff: Body) {
    await this.db.query(
      `INSERT INTO audit_logs (organization_id, actor_id, action, entity_type, entity_id, entity_name, diff)
       VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb)`,
      [organizationId, actorId, action, entityType, entityId, entityName, JSON.stringify(diff)]
    ).catch(() => undefined);
  }

  // Cached lookup for the well-known Zyra agent's actor id — resolved once and reused, since
  // this never changes at runtime. Used to attribute testcase mutations to Zyra itself on any
  // code path that has no originating human request in scope (e.g. a resumed background plan).
  private zyraActorIdPromise: Promise<string | null> | null = null;
  private async getZyraActorId(): Promise<string | null> {
    if (!this.zyraActorIdPromise) {
      this.zyraActorIdPromise = this.db
        .query<{ id: string }>("SELECT a.id FROM actors a JOIN agents g ON g.id = a.id WHERE g.slug = 'zyra'")
        .then((res) => res.rows[0]?.id || null)
        .catch(() => null);
    }
    return this.zyraActorIdPromise;
  }

  // Resolves the actor to attribute a Zyra-driven mutation to: the real human user when one
  // originated the request, otherwise Zyra's own agent actor id.
  private async resolveZyraActor(userId: string | null): Promise<string | null> {
    return userId || (await this.getZyraActorId());
  }

  async zyraAiAllocation(projectId: string): Promise<{ key: Body | null; reason: string }> {
    const allocation = await this.db.query(
      `SELECT k.id, k.name, k.provider, k.default_model, k.base_url, k.auth_header_name, k.auth_scheme, k.is_active, k.api_key
       FROM project_ai_key_allocations a
       JOIN workspace_ai_keys k ON k.id = a.workspace_ai_key_id
       WHERE a.project_id = $1`,
      [projectId]
    );
    const key = allocation.rows[0] || null;
    if (key?.is_active) return { key, reason: "Workspace AI key allocated to this project." };
    if (key && !key.is_active) return { key: null, reason: `AI key "${key.name}" is allocated to this project but is inactive.` };

    const project = await this.db.query("SELECT organization_id FROM projects WHERE id = $1", [projectId]);
    const organizationId = project.rows[0]?.organization_id;
    if (!organizationId) return { key: null, reason: "Project was not found while checking AI key allocation." };
    const workspaceKeys = await this.db.query(
      `SELECT provider, COUNT(*)::int AS count
       FROM workspace_ai_keys
       WHERE organization_id = $1 AND is_active = true
       GROUP BY provider`,
      [organizationId]
    );
    if (workspaceKeys.rows.length) {
      const providers = workspaceKeys.rows.map((row) => `${row.provider} (${row.count})`).join(", ");
      return { key: null, reason: `Active workspace AI key(s) exist (${providers}), but none is allocated to this project.` };
    }
    return { key: null, reason: "No active workspace AI key is available for this project." };
  }

  buildAnthropicAuthHeaders(apiKey: string, authHeaderName: string | null, authScheme: string | null): Record<string, string> {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      "anthropic-version": "2023-06-01"
    };
    // Strip any accidental "Bearer " prefix that may have been stored with the key
    const cleanKey = String(apiKey || "").replace(/^bearer\s+/i, "").trim();
    // "Authorization" is the legacy DB default for known providers — treat it the same as null.
    // Only respect a custom header name when the user explicitly set something non-standard.
    const hasCustomHeader = authHeaderName && authHeaderName.toLowerCase() !== "authorization";
    if (hasCustomHeader) {
      const scheme = authScheme ? String(authScheme).trim() : "";
      headers[String(authHeaderName)] = scheme ? `${scheme} ${cleanKey}` : cleanKey;
    } else {
      headers["x-api-key"] = cleanKey;
    }
    return headers;
  }

  // Single place that knows how each wire authenticates. Custom providers keep their
  // explicit header/scheme overrides; catalog providers get their wire's convention.
  providerAuthHeaders(provider: string, apiKey: string, authHeaderName: string | null, authScheme: string | null): Record<string, string> {
    const wire = providerWire(provider);
    if (wire === "anthropic") return this.buildAnthropicAuthHeaders(apiKey, authHeaderName, authScheme);
    if (wire === "azure") {
      // Azure authenticates with a bare api-key header — not Bearer.
      return { "Content-Type": "application/json", [authHeaderName || "api-key"]: apiKey };
    }
    return this.buildBearerAuthHeaders(apiKey, authHeaderName, authScheme);
  }

  isProviderAuthError(status: number, message?: string): boolean {
    if (status === 401 || status === 403) return true;
    return /invalid x-api-key|authentication_error|invalid[_ ]api[_ ]key|incorrect api key|unauthorized|permission_error|forbidden/i.test(String(message || ""));
  }

  // Turn a raw provider HTTP failure into a clear, actionable message for the user.
  // Returns "" when the failure isn't a recognized auth/permission/rate-limit case.
  describeProviderError(provider: string, status: number, rawMessage?: string): string {
    const label = providerDefinition(provider)?.label || provider || "AI provider";
    const message = String(rawMessage || "");
    if (status === 401 || /invalid x-api-key|authentication_error|invalid[_ ]api[_ ]key|incorrect api key|unauthorized/i.test(message)) {
      return `The ${label} API key is invalid or has been revoked. Update it in Workspace → Integrations, then use "Test connection" to verify.`;
    }
    if (status === 403 || /permission_error|forbidden|does not have access|not allowed/i.test(message)) {
      return `The ${label} API key was rejected for permissions — check the account's plan, billing, or model access, then update the key in Workspace → Integrations.`;
    }
    if (status === 429 || /rate.?limit|overloaded|quota|insufficient_quota/i.test(message)) {
      return `${label} is rate-limited or out of quota right now. Wait a moment and retry, or check the account's usage limits.`;
    }
    return "";
  }

  // Pull a clean, user-facing message out of any thrown error (incl. Nest HttpException payloads).
  extractAiErrorMessage(err: unknown): string {
    const anyErr = err as { getResponse?: () => unknown; message?: string };
    if (anyErr && typeof anyErr.getResponse === "function") {
      const resp = anyErr.getResponse();
      if (resp && typeof resp === "object") {
        const obj = resp as Record<string, unknown>;
        return String(obj.error || obj.message || anyErr.message || "AI request failed.");
      }
      if (typeof resp === "string") return resp;
    }
    return err instanceof Error ? err.message : String(err);
  }

  async createWorkspace(userId: string | null | undefined, body: Body) {
    return this.workspaceProjectsService.createWorkspace(userId, body);
  }

  async createOrgAndProject(userId: string | null | undefined, body: Body) {
    return this.workspaceProjectsService.createOrgAndProject(userId, body);
  }

  async workspace(userId: string | null | undefined) {
    return this.workspaceProjectsService.workspace(userId);
  }

  async listWorkspaces(userId: string | null | undefined) {
    return this.workspaceProjectsService.listWorkspaces(userId);
  }

  async switchWorkspace(userId: string | null | undefined, organizationId: string) {
    return this.workspaceProjectsService.switchWorkspace(userId, organizationId);
  }

  async updateWorkspace(userId: string | null | undefined, body: Body) {
    return this.workspaceProjectsService.updateWorkspace(userId, body);
  }

  async workspaceMembers(userId: string | null | undefined) {
    return this.workspaceProjectsService.workspaceMembers(userId);
  }

  async workspaceProjectAccess(userId: string | null | undefined) {
    return this.workspaceProjectsService.workspaceProjectAccess(userId);
  }

  async addWorkspaceMember(userId: string | null | undefined, body: Body) {
    return this.workspaceProjectsService.addWorkspaceMember(userId, body);
  }

  async removeWorkspaceMember(userId: string | null | undefined, targetUserId: string) {
    return this.workspaceProjectsService.removeWorkspaceMember(userId, targetUserId);
  }

  hashToken(raw: string): string {
    return this.workspaceProjectsService.hashToken(raw);
  }

  async getInvitationRowOrThrow(rawToken: string): Promise<InvitationRow> {
    return this.workspaceProjectsService.getInvitationRowOrThrow(rawToken);
  }

  normalizeRole(role: string): "owner" | "manager" | "qa_engineer" {
    return this.workspaceProjectsService.normalizeRole(role);
  }

  parseRole(role: unknown): "owner" | "manager" | "qa_engineer" | null {
    return this.workspaceProjectsService.parseRole(role);
  }

  async createInvitation(userId: string | null | undefined, body: Body) {
    return this.workspaceProjectsService.createInvitation(userId, body);
  }

  async listInvitations(userId: string | null | undefined) {
    return this.workspaceProjectsService.listInvitations(userId);
  }

  async cancelInvitation(userId: string | null | undefined, inviteId: string) {
    return this.workspaceProjectsService.cancelInvitation(userId, inviteId);
  }

  async resendInvitation(userId: string | null | undefined, inviteId: string) {
    return this.workspaceProjectsService.resendInvitation(userId, inviteId);
  }

  async getInvitationByToken(rawToken: string) {
    return this.workspaceProjectsService.getInvitationByToken(rawToken);
  }

  async acceptInvitation(userId: string | null | undefined, rawToken: string) {
    return this.workspaceProjectsService.acceptInvitation(userId, rawToken);
  }

  async declineInvitation(userId: string | null | undefined, rawToken: string) {
    return this.workspaceProjectsService.declineInvitation(userId, rawToken);
  }

  async registerFromInvitation(rawToken: string, body: Body) {
    return this.workspaceProjectsService.registerFromInvitation(rawToken, body);
  }

  async changeWorkspaceMemberRole(userId: string | null | undefined, targetUserId: string, newRoleRaw: string) {
    return this.workspaceProjectsService.changeWorkspaceMemberRole(userId, targetUserId, newRoleRaw);
  }

  async aiKeys(userId: string | null | undefined) {
    return this.workspaceProjectsService.aiKeys(userId);
  }

  async getWorkspaceAiKeyBalance(userId: string | null | undefined, keyId: string) {
    return this.workspaceProjectsService.getWorkspaceAiKeyBalance(userId, keyId);
  }

  async createAiKey(userId: string | null | undefined, body: Body) {
    return this.workspaceProjectsService.createAiKey(userId, body);
  }

  async deleteAiKey(userId: string | null | undefined, keyId: string) {
    return this.workspaceProjectsService.deleteAiKey(userId, keyId);
  }

  listAiProviders() {
    return this.workspaceProjectsService.listAiProviders();
  }

  async listProviderModels(userId: string | null | undefined, body: Body) {
    return this.workspaceProjectsService.listProviderModels(userId, body);
  }

  private buildBearerAuthHeaders(apiKey: string, authHeaderName: string | null, authScheme: string | null): Record<string, string> {
    return this.workspaceProjectsService.buildBearerAuthHeaders(apiKey, authHeaderName, authScheme);
  }

  private async fetchProviderModels(
    provider: string,
    apiKey: string,
    baseUrl: string | null = null,
    authHeaderName: string | null = null,
    authScheme: string | null = null
  ): Promise<{ id: string; displayName: string }[]> {
    return this.workspaceProjectsService.fetchProviderModels(provider, apiKey, baseUrl, authHeaderName, authScheme);
  }

  async allocateAiKey(userId: string | null | undefined, body: Body) {
    return this.workspaceProjectsService.allocateAiKey(userId, body);
  }

  async listProjects(userId: string | null | undefined) {
    return this.workspaceProjectsService.listProjects(userId);
  }

  async projectsOverview(userId: string | null | undefined) {
    return this.workspaceProjectsService.projectsOverview(userId);
  }

  async createProject(userId: string | null | undefined, body: Body) {
    return this.workspaceProjectsService.createProject(userId, body);
  }

  async getProject(id: string) {
    return this.workspaceProjectsService.getProject(id);
  }

  async requireProjectAccess(userId: string | null | undefined, projectId: string) {
    return this.workspaceProjectsService.requireProjectAccess(userId, projectId);
  }

  private invalidateProjectAccessCache(projectId: string): void {
    return this.workspaceProjectsService.invalidateProjectAccessCache(projectId);
  }

  async resolveRoute(userId: string | null | undefined, q: Body) {
    return this.workspaceProjectsService.resolveRoute(userId, q);
  }

  async getProjectForUser(userId: string | null | undefined, id: string) {
    return this.workspaceProjectsService.getProjectForUser(userId, id);
  }

  async updateProject(id: string, body: Body) {
    return this.workspaceProjectsService.updateProject(id, body);
  }

  async updateProjectForUser(userId: string | null | undefined, id: string, body: Body) {
    return this.workspaceProjectsService.updateProjectForUser(userId, id, body);
  }

  async deleteProject(id: string) {
    return this.workspaceProjectsService.deleteProject(id);
  }

  async deleteProjectForUser(userId: string | null | undefined, id: string) {
    return this.workspaceProjectsService.deleteProjectForUser(userId, id);
  }

  async projectMembers(userId: string | null | undefined, projectId: string) {
    return this.workspaceProjectsService.projectMembers(userId, projectId);
  }

  async addProjectMember(userId: string | null | undefined, projectId: string, body: Body) {
    return this.workspaceProjectsService.addProjectMember(userId, projectId, body);
  }

  async removeProjectMember(userId: string | null | undefined, projectId: string, targetUserId: string) {
    return this.workspaceProjectsService.removeProjectMember(userId, projectId, targetUserId);
  }

  async listSuitesForUser(userId: string | null | undefined, projectId: string) {
    return this.testcasesService.listSuitesForUser(userId, projectId);
  }

  async listSuites(projectId: string) {
    return this.testcasesService.listSuites(projectId);
  }

  async createSuiteForUser(userId: string | null | undefined, projectId: string, body: Body) {
    return this.testcasesService.createSuiteForUser(userId, projectId, body);
  }

  async createSuite(projectId: string, body: Body) {
    return this.testcasesService.createSuite(projectId, body);
  }

  async updateSuite(userId: string | null | undefined, suiteId: string, body: Body) {
    return this.testcasesService.updateSuite(userId, suiteId, body);
  }

  async deleteSuite(userId: string | null | undefined, suiteId: string, mode = "moveToDefault") {
    return this.testcasesService.deleteSuite(userId, suiteId, mode);
  }

  async listTestCasesForUser(userId: string | null | undefined, projectId: string, query: Body) {
    return this.testcasesService.listTestCasesForUser(userId, projectId, query);
  }

  async listTestCases(projectId: string, query: Body) {
    return this.testcasesService.listTestCases(projectId, query);
  }

  async exportTestCases(projectId: string, customFieldDefinitions: CustomFieldDefinitionDto[] = [], query: Body = {}) {
    return this.testcasesService.exportTestCases(projectId, customFieldDefinitions, query);
  }

  async getTestCaseForUser(userId: string | null | undefined, projectId: string, testcaseId: string) {
    return this.testcasesService.getTestCaseForUser(userId, projectId, testcaseId);
  }

  async getTestCase(id: string): Promise<Body> {
    return this.testcasesService.getTestCase(id);
  }

  async createTestCaseForUser(userId: string | null | undefined, projectId: string, body: Body) {
    return this.testcasesService.createTestCaseForUser(userId, projectId, body);
  }

  async updateTestCaseForUser(userId: string | null | undefined, projectId: string, testcaseId: string, body: Body) {
    return this.testcasesService.updateTestCaseForUser(userId, projectId, testcaseId, body);
  }

  async duplicateTestCaseForUser(userId: string | null | undefined, projectId: string, testcaseId: string) {
    return this.testcasesService.duplicateTestCaseForUser(userId, projectId, testcaseId);
  }

  async deleteTestCaseForUser(userId: string | null | undefined, projectId: string, testcaseId: string) {
    return this.testcasesService.deleteTestCaseForUser(userId, projectId, testcaseId);
  }

  assertTestcaseFieldLengths(body: Body): void {
    return this.testcasesService.assertTestcaseFieldLengths(body);
  }

  async createTestCase(projectId: string, actorId: string | null | undefined, body: Body) {
    return this.testcasesService.createTestCase(projectId, actorId, body);
  }

  async insertTestCaseWithClient(client: PoolClient, projectId: string, uid: string, body: Body) {
    return this.testcasesService.insertTestCaseWithClient(client, projectId, uid, body);
  }

  async bulkCreateTestCases(projectId: string, actorId: string | null | undefined, body: Body) {
    return this.testcasesService.bulkCreateTestCases(projectId, actorId, body);
  }

  async importTestCases(userId: string | null | undefined, projectId: string, body: Body) {
    return this.testcasesService.importTestCases(userId, projectId, body);
  }

  async updateTestCaseWithClient(client: PoolClient, projectId: string, id: string, uid: string, body: Body) {
    return this.testcasesService.updateTestCaseWithClient(client, projectId, id, uid, body);
  }

  async updateTestCase(id: string, actorId: string | null | undefined, body: Body) {
    return this.testcasesService.updateTestCase(id, actorId, body);
  }

  async duplicateTestCase(id: string, actorId: string | null | undefined): Promise<Body> {
    return this.testcasesService.duplicateTestCase(id, actorId);
  }

  async deleteTestCase(id: string, actorId: string | null | undefined) {
    return this.testcasesService.deleteTestCase(id, actorId);
  }

  async bulkUpdateTestCases(projectId: string, actorId: string | null | undefined, body: Body) {
    return this.testcasesService.bulkUpdateTestCases(projectId, actorId, body);
  }

  async bulkDeleteTestCases(projectId: string, actorId: string | null | undefined, ids: string[]) {
    return this.testcasesService.bulkDeleteTestCases(projectId, actorId, ids);
  }

  async linkedJiraKeys(projectId: string, userId?: string | null) {
    return this.testcasesService.linkedJiraKeys(projectId, userId);
  }

  async linkedNotionPages(projectId: string, userId?: string | null) {
    return this.testcasesService.linkedNotionPages(projectId, userId);
  }

  async linkedLinearKeys(projectId: string, userId?: string | null) {
    return this.testcasesService.linkedLinearKeys(projectId, userId);
  }

  async listPlansForUser(userId: string | null | undefined, projectId: string) {
    return this.plansCyclesService.listPlansForUser(userId, projectId);
  }

  async listPlans(projectId: string) {
    return this.plansCyclesService.listPlans(projectId);
  }

  async createPlan(userId: string | null | undefined, projectId: string, body: Body) {
    return this.plansCyclesService.createPlan(userId, projectId, body);
  }

  async getPlan(userId: string | null | undefined, planId: string) {
    return this.plansCyclesService.getPlan(userId, planId);
  }

  async updatePlan(userId: string | null | undefined, planId: string, body: Body) {
    return this.plansCyclesService.updatePlan(userId, planId, body);
  }

  async deletePlan(userId: string | null | undefined, planId: string) {
    return this.plansCyclesService.deletePlan(userId, planId);
  }

  async planItems(userId: string | null | undefined, planId: string) {
    return this.plansCyclesService.planItems(userId, planId);
  }

  async addPlanItem(userId: string | null | undefined, planId: string, body: Body) {
    return this.plansCyclesService.addPlanItem(userId, planId, body);
  }

  async deletePlanItem(userId: string | null | undefined, planId: string, itemId: string) {
    return this.plansCyclesService.deletePlanItem(userId, planId, itemId);
  }

  async planRuns(userId: string | null | undefined, planId: string) {
    return this.plansCyclesService.planRuns(userId, planId);
  }

  async planProgress(userId: string | null | undefined, planId: string) {
    return this.plansCyclesService.planProgress(userId, planId);
  }

  async listCyclesForUser(userId: string | null | undefined, projectId: string, opts: { limit?: number } = {}) {
    return this.plansCyclesService.listCyclesForUser(userId, projectId, opts);
  }

  async listCycles(projectId: string, opts: { limit?: number } = {}) {
    return this.plansCyclesService.listCycles(projectId, opts);
  }

  async createCycleForUser(userId: string | null | undefined, projectId: string, body: Body) {
    return this.plansCyclesService.createCycleForUser(userId, projectId, body);
  }

  async createCycle(projectId: string, body: Body) {
    return this.plansCyclesService.createCycle(projectId, body);
  }

  async requireCycleAccessForUser(userId: string | null | undefined, cycleId: string): Promise<string> {
    return this.plansCyclesService.requireCycleAccessForUser(userId, cycleId);
  }

  async getCycle(cycleId: string, userId?: string | null) {
    return this.plansCyclesService.getCycle(cycleId, userId);
  }

  async shareCycle(cycleId: string, userId: string | null | undefined, body: Body) {
    return this.plansCyclesService.shareCycle(cycleId, userId, body);
  }

  async publicCycle(token: string) {
    return this.plansCyclesService.publicCycle(token);
  }

  async publicCycleExecutions(token: string) {
    return this.plansCyclesService.publicCycleExecutions(token);
  }

  async updateCycle(cycleId: string, userId: string | null | undefined, body: Body) {
    return this.plansCyclesService.updateCycle(cycleId, userId, body);
  }

  async deleteCycle(cycleId: string, userId?: string | null) {
    return this.plansCyclesService.deleteCycle(cycleId, userId);
  }

  async addCycleTestCases(cycleId: string, userId: string | null | undefined, body: Body) {
    return this.plansCyclesService.addCycleTestCases(cycleId, userId, body);
  }

  async removeCycleTestCase(cycleId: string, userId: string | null | undefined, testcaseId: string) {
    return this.plansCyclesService.removeCycleTestCase(cycleId, userId, testcaseId);
  }

  async removeCycleTestCases(cycleId: string, userId: string | null | undefined, body: Body) {
    return this.plansCyclesService.removeCycleTestCases(cycleId, userId, body);
  }

  async reorderCycleItems(cycleId: string, userId: string | null | undefined, body: Body) {
    return this.plansCyclesService.reorderCycleItems(cycleId, userId, body);
  }

  async executionsForUser(cycleId: string, userId: string | null | undefined, query: Body = {}) {
    return this.plansCyclesService.executionsForUser(cycleId, userId, query);
  }

  async executions(cycleId: string): Promise<Body[]>;
  async executions(
    cycleId: string,
    query: Body
  ): Promise<Body[] | { list: Body[]; total?: number; page?: number; limit: number; totalPages?: number; hasMore: boolean; nextCursor: string | null }>;
  async executions(cycleId: string, query?: Body) {
    return this.plansCyclesService.executions(cycleId, query ?? {});
  }

  async testcaseExecutions(projectId: string, testcaseId: string) {
    return this.plansCyclesService.testcaseExecutions(projectId, testcaseId);
  }

  async bulkUpdateExecutionStatus(cycleId: string, userId: string | null | undefined, body: Body) {
    return this.plansCyclesService.bulkUpdateExecutionStatus(cycleId, userId, body);
  }

  async bulkAssignExecutions(cycleId: string, userId: string | null | undefined, body: Body) {
    return this.plansCyclesService.bulkAssignExecutions(cycleId, userId, body);
  }

  async exportCycleExecutions(userId: string | null | undefined, cycleId: string) {
    return this.plansCyclesService.exportCycleExecutions(userId, cycleId);
  }

  async updateExecution(executionId: string, actorId: string | null | undefined, body: Body, opts: { quietStatus?: boolean } = {}) {
    return this.plansCyclesService.updateExecution(executionId, actorId, body, opts);
  }

  async importRunHistory(userId: string | null | undefined, cycleId: string, body: Body) {
    return this.plansCyclesService.importRunHistory(userId, cycleId, body);
  }

  async listBugsForUser(userId: string | null | undefined, projectId: string, query: Body = {}) {
    return this.bugsService.listBugsForUser(userId, projectId, query);
  }

  async listBugs(projectId: string, query: Body = {}) {
    return this.bugsService.listBugs(projectId, query);
  }

  async createBug(projectId: string, userId: string | null | undefined, body: Body) {
    return this.bugsService.createBug(projectId, userId, body);
  }

  async getBugForUser(userId: string | null | undefined, bugId: string) {
    return this.bugsService.getBugForUser(userId, bugId);
  }

  async getBugForUserByIdentifier(userId: string | null | undefined, projectId: string, bugId: string) {
    return this.bugsService.getBugForUserByIdentifier(userId, projectId, bugId);
  }

  async listBugComments(projectId: string, userId: string | null | undefined, bugId: string) {
    return this.bugsService.listBugComments(projectId, userId, bugId);
  }

  async createBugComment(
    projectId: string,
    userId: string | null | undefined,
    bugId: string,
    body: Body,
    files: Array<{ buffer: Buffer; originalname: string; mimetype: string; size: number }> = []
  ) {
    return this.bugsService.createBugComment(projectId, userId, bugId, body, files);
  }

  async updateBugComment(
    projectId: string,
    userId: string | null | undefined,
    bugId: string,
    commentId: string,
    body: Body,
    files: Array<{ buffer: Buffer; originalname: string; mimetype: string; size: number }> = []
  ) {
    return this.bugsService.updateBugComment(projectId, userId, bugId, commentId, body, files);
  }

  async deleteBugComment(projectId: string, userId: string | null | undefined, bugId: string, commentId: string) {
    return this.bugsService.deleteBugComment(projectId, userId, bugId, commentId);
  }

  async getBug(bugId: string) {
    return this.bugsService.getBug(bugId);
  }

  async updateBug(userId: string | null | undefined, bugId: string, body: Body) {
    return this.bugsService.updateBug(userId, bugId, body);
  }

  async addBugLink(userId: string | null | undefined, bugId: string, body: Body) {
    return this.bugsService.addBugLink(userId, bugId, body);
  }

  async removeBugLink(userId: string | null | undefined, bugId: string, linkId: string) {
    return this.bugsService.removeBugLink(userId, bugId, linkId);
  }

  async deleteBug(userId: string | null | undefined, bugId: string) {
    return this.bugsService.deleteBug(userId, bugId);
  }

  // The client controls the uploaded filename completely, and it is only ever a display label —
  // the storage key is built from ids plus a fresh uuid, taking nothing but the extension. So the
  // name is normalised rather than trusted: directory components are stripped (a screenshot named
  // `../../etc/passwd` is just `passwd`), control characters are dropped so they can't be smuggled
  // into a Content-Disposition header, and the result is cut to fit file_name's varchar(255).
  // Without that last step a long-but-legitimate name (240 chars is well inside the filesystem's
  // own ceiling) makes Postgres reject the insert and the whole upload answers with a 500.
  // Public rather than private only so the automation ingest can sanitise the file names a CI
  // process supplies with the same rules the human upload paths use; duplicating it would let the
  // two drift.
  static displayFileName(originalName: string, max = 255): string {
    const base = path
      .basename(String(originalName ?? "").replace(/\\/g, "/"))
      // eslint-disable-next-line no-control-regex
      .replace(/[\u0000-\u001f\u007f]/g, "")
      .trim();
    if (!base || base === "." || base === "..") return "upload";
    if (base.length <= max) return base;
    // Keep the extension attached to the truncated stem — it is what tells the browser and the
    // person downloading it what the file actually is.
    const ext = path.extname(base);
    return ext.length > 0 && ext.length < max ? `${base.slice(0, max - ext.length)}${ext}` : base.slice(0, max);
  }

  /*
   * Evidence uploads — bug attachments and execution attachments — validate what they accept.
   *
   * Basecamp 10226296533 ("[Bug Attachments] Missing File Type and Size Validations Cause Upload to
   * Get Stuck on Saving"): nothing here checked type or size. Every extension was accepted, and the
   * only ceiling was the interceptor's MAX_UPLOAD_SIZE — the 100MB the knowledge base uses — which
   * multer enforces mid-stream, so the caller got a failure with no field-level reason and the modal
   * simply sat there. Both gaps are one function now, and both evidence routes call it, because
   * uploadExecutionAttachments had exactly the same hole.
   *
   * The allowlist is deliberately the knowledge base's: it already excludes zip and exe on purpose
   * (a zip hides anything past an extension check) and evidence has no reason to accept more than a
   * knowledge base document does.
   *
   * The size cap is its own, lower value. Evidence is screenshots, logs and short clips; a
   * full-length recording belongs in the BetterBugs session a bug can already link to, not in a
   * 100MB upload billed against the workspace's storage allowance. MAX_EVIDENCE_FILE_SIZE overrides
   * it without a code change.
   */
  static readonly EVIDENCE_MAX_FILE_SIZE = Number(process.env.MAX_EVIDENCE_FILE_SIZE) || 25 * 1024 * 1024;

  // Bugs and their comments take less than test-run evidence: 20MB a file, and at most ten files on
  // a bug (its own evidence) or on any one comment (BUG_COMMENT_MAX_ATTACHMENTS). Test-run evidence
  // keeps EVIDENCE_MAX_FILE_SIZE. MAX_BUG_FILE_SIZE overrides the size without a code change.
  static readonly BUG_FILE_MAX_SIZE = Number(process.env.MAX_BUG_FILE_SIZE) || 20 * 1024 * 1024;
  private static readonly BUG_MAX_ATTACHMENTS = 10;
  static get KB_MAX_UPLOAD_SIZE() { return KnowledgeService.KB_MAX_UPLOAD_SIZE; }
  static get KB_ALLOWED_EXTENSIONS() { return KnowledgeService.KB_ALLOWED_EXTENSIONS; }
  static countedTestcase(alias?: string) { return PlansCyclesService.countedTestcase(alias); }
  static get EXECUTION_BUCKET_COUNTS() { return PlansCyclesService.EXECUTION_BUCKET_COUNTS; }
  static computeExecutionMetrics(counts: Parameters<typeof PlansCyclesService.computeExecutionMetrics>[0]) {
    return PlansCyclesService.computeExecutionMetrics(counts);
  }
  static get EXECUTION_STATUSES() { return PlansCyclesService.EXECUTION_STATUSES; }
  static get TESTCASE_FIELD_LIMITS() { return TestcasesService.TESTCASE_FIELD_LIMITS; }
  static get MAX_BULK_TESTCASES() { return TestcasesService.MAX_BULK_TESTCASES; }
  static get ZYRA_GEN_MAX_TOKENS() { return ZyraAiService.ZYRA_GEN_MAX_TOKENS; }
  static get ZYRA_RETRY_BATCH() { return ZyraAiService.ZYRA_RETRY_BATCH; }
  static get ZYRA_DRAFT_SUITE_NAME() { return ZyraAiService.ZYRA_DRAFT_SUITE_NAME; }
  static get ZYRA_CAPABILITY_OFF_REASON() { return ZyraAiService.ZYRA_CAPABILITY_OFF_REASON; }
  static get ZYRA_ROUTER_TIMEOUT_MS() { return ZyraAiService.ZYRA_ROUTER_TIMEOUT_MS; }
  static get ZYRA_TICKET_DOCS_SQL() { return ZyraAiService.ZYRA_TICKET_DOCS_SQL; }

  private static formatFileSize(bytes: number): string {
    if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)}MB`;
    return `${Math.max(1, Math.round(bytes / 1024))}KB`;
  }

  /*
   * Validates the whole batch before a single byte is stored: the upload loops over the files
   * calling storage.put per file, so rejecting halfway would leave the accepted ones written and
   * billed while the request answers 400. All-or-nothing is the only defensible outcome.
   */
  static assertValidEvidenceFiles(
    files: Array<{ originalname: string; size: number }>,
    maxSize: number = LegacyService.EVIDENCE_MAX_FILE_SIZE
  ) {
    const supported = [...LegacyService.KB_ALLOWED_EXTENSIONS].sort().join(", ");
    for (const file of files) {
      const name = LegacyService.displayFileName(file.originalname);
      const ext = path.extname(file.originalname).replace(/^\./, "").toLowerCase();
      if (!ext) {
        throw new BadRequestException({
          error: `${name} has no file extension, so its type can't be determined. Supported types: ${supported}.`
        });
      }
      if (!LegacyService.KB_ALLOWED_EXTENSIONS.has(ext)) {
        throw new BadRequestException({ error: `${name}: .${ext} files aren't supported. Supported types: ${supported}.` });
      }
      // A zero-byte file is almost always a failed drag-and-drop or a still-being-written file, and
      // it stores nothing useful while still consuming an attachment row and a storage key.
      if (file.size <= 0) throw new BadRequestException({ error: `${name} is empty (0 bytes).` });
      if (file.size > maxSize) {
        throw new BadRequestException({
          error:
            `${name} is ${LegacyService.formatFileSize(file.size)}, which is over the ` +
            `${LegacyService.formatFileSize(maxSize)} limit for evidence files.`
        });
      }
    }
  }

  async uploadBugAttachments(
    projectId: string,
    userId: string | null | undefined,
    bugId: string,
    files: Array<{ buffer: Buffer; originalname: string; mimetype: string; size: number }>
  ) {
    return this.bugsService.uploadBugAttachments(projectId, userId, bugId, files);
  }

  async getBugAttachmentAccess(projectId: string, userId: string | null | undefined, attachmentId: string, inline: boolean) {
    return this.bugsService.getBugAttachmentAccess(projectId, userId, attachmentId, inline);
  }

  async deleteBugAttachment(attachmentId: string, userId?: string | null) {
    return this.bugsService.deleteBugAttachment(attachmentId, userId);
  }

  async uploadExecutionAttachments(
    cycleId: string,
    userId: string | null | undefined,
    executionId: string,
    files: Array<{ buffer: Buffer; originalname: string; mimetype: string; size: number }>
  ) {
    return this.plansCyclesService.uploadExecutionAttachments(cycleId, userId, executionId, files);
  }

  async getExecutionAttachmentAccess(
    cycleId: string,
    userId: string | null | undefined,
    executionId: string,
    attachmentId: string,
    inline: boolean
  ) {
    return this.plansCyclesService.getExecutionAttachmentAccess(cycleId, userId, executionId, attachmentId, inline);
  }

  async getExecutionApiEvidence(
    cycleId: string,
    userId: string | null | undefined,
    executionId: string,
    attachmentId: string
  ) {
    return this.plansCyclesService.getExecutionApiEvidence(cycleId, userId, executionId, attachmentId);
  }

  async deleteExecutionAttachment(
    cycleId: string,
    userId: string | null | undefined,
    executionId: string,
    attachmentId: string
  ) {
    return this.plansCyclesService.deleteExecutionAttachment(cycleId, userId, executionId, attachmentId);
  }

  async createExecutionTraceLink(
    cycleId: string,
    userId: string | null | undefined,
    executionId: string,
    attachmentId: string
  ) {
    return this.plansCyclesService.createExecutionTraceLink(cycleId, userId, executionId, attachmentId);
  }

  async getPublicTraceContent(token: string) {
    return this.plansCyclesService.getPublicTraceContent(token);
  }

  async getExecutionTraceSummary(
    cycleId: string,
    userId: string | null | undefined,
    executionId: string,
    attachmentId: string
  ) {
    return this.plansCyclesService.getExecutionTraceSummary(cycleId, userId, executionId, attachmentId);
  }

  async listExecutionAttachments(cycleId: string, userId: string | null | undefined, executionId: string) {
    return this.plansCyclesService.listExecutionAttachments(cycleId, userId, executionId);
  }

  async projectAnalyticsForUser(userId: string | null | undefined, projectId: string) {
    return this.reportsService.projectAnalyticsForUser(userId, projectId);
  }

  async executionReportForUser(userId: string | null | undefined, projectId: string, query: Body) {
    return this.reportsService.executionReportForUser(userId, projectId, query);
  }

  async requirementMatrixForUser(
    userId: string | null | undefined,
    projectId: string,
    opts: { limit?: number; offset?: number; search?: string } = {}
  ) {
    return this.reportsService.requirementMatrixForUser(userId, projectId, opts);
  }

  async repositorySummaryForUser(userId: string | null | undefined, projectId: string) {
    return this.reportsService.repositorySummaryForUser(userId, projectId);
  }

  async reportsOverviewForUser(userId: string | null | undefined, projectId: string) {
    return this.reportsService.reportsOverviewForUser(userId, projectId);
  }

  async reportsInsightsForUser(userId: string | null | undefined, projectId: string) {
    return this.reportsService.reportsInsightsForUser(userId, projectId);
  }

  async reportsTrendsForUser(userId: string | null | undefined, projectId: string) {
    return this.reportsService.reportsTrendsForUser(userId, projectId);
  }

  async executionReport(projectId: string, query: Body) {
    return this.reportsService.executionReport(projectId, query);
  }

  async requirementMatrix(projectId: string, opts: { limit?: number; offset?: number; search?: string } = {}) {
    return this.reportsService.requirementMatrix(projectId, opts);
  }

  async analytics(projectId?: string, organizationId?: string, userId?: string | null) {
    return this.reportsService.analytics(projectId, organizationId, userId);
  }

  async repositorySummary(projectId: string) {
    return this.reportsService.repositorySummary(projectId);
  }

  async reportsOverview(projectId: string) {
    return this.reportsService.reportsOverview(projectId);
  }

  async reportsInsights(projectId: string) {
    return this.reportsService.reportsInsights(projectId);
  }

  async reportsTrends(projectId: string) {
    return this.reportsService.reportsTrends(projectId);
  }

  async projectDashboardSummary(userId: string | null | undefined, projectId: string) {
    return this.reportsService.projectDashboardSummary(userId, projectId);
  }

  async listActivityForUser(userId: string | null | undefined, projectId: string, query: Body) {
    return this.reportsService.listActivityForUser(userId, projectId, query);
  }

  async activitySummaryForUser(userId: string | null | undefined, projectId: string) {
    return this.reportsService.activitySummaryForUser(userId, projectId);
  }

  async listActivity(projectId: string, query: Body) {
    return this.reportsService.listActivity(projectId, query);
  }

  async activitySummary(projectId: string) {
    return this.reportsService.activitySummary(projectId);
  }

  async workspaceActivity(userId: string | null | undefined, query: Body) {
    return this.reportsService.workspaceActivity(userId, query);
  }

  async workspaceActivitySummaryForUser(userId: string | null | undefined) {
    return this.reportsService.workspaceActivitySummaryForUser(userId);
  }

  async listKnowledge(projectId: string, userId: string | null | undefined, query: Body) {
    return this.knowledgeService.listKnowledge(projectId, userId, query);
  }

  async createKnowledge(projectId: string, userId: string | null | undefined, body: Body) {
    return this.knowledgeService.createKnowledge(projectId, userId, body);
  }

  async getKnowledge(projectId: string, userId: string | null | undefined, itemId: string) {
    return this.knowledgeService.getKnowledge(projectId, userId, itemId);
  }

  async updateKnowledge(projectId: string, userId: string | null | undefined, itemId: string, body: Body) {
    return this.knowledgeService.updateKnowledge(projectId, userId, itemId, body);
  }

  async deleteKnowledge(projectId: string, userId: string | null | undefined, itemId: string) {
    return this.knowledgeService.deleteKnowledge(projectId, userId, itemId);
  }

  async knowledgeItemFile(projectId: string, userId: string | null | undefined, itemId: string) {
    return this.knowledgeService.knowledgeItemFile(projectId, userId, itemId);
  }

  async kbProjectRole(userId: string, projectId: string): Promise<"owner" | "manager" | "qa_engineer"> {
    return this.knowledgeService.kbProjectRole(userId, projectId);
  }

  kbRequireMutateAccess(role: string, ownerId: string | null, userId: string) {
    return this.knowledgeService.kbRequireMutateAccess(role, ownerId, userId);
  }

  async createKnowledgeFolder(projectId: string, userId: string | null | undefined, body: Body) {
    return this.knowledgeService.createKnowledgeFolder(projectId, userId, body);
  }

  async getKnowledgeFolderTree(projectId: string, userId: string | null | undefined) {
    return this.knowledgeService.getKnowledgeFolderTree(projectId, userId);
  }

  async getKnowledgeFolder(projectId: string, userId: string | null | undefined, folderId: string) {
    return this.knowledgeService.getKnowledgeFolder(projectId, userId, folderId);
  }

  async knowledgeBaseSummary(projectId: string, userId: string | null | undefined) {
    return this.knowledgeService.knowledgeBaseSummary(projectId, userId);
  }

  async updateKnowledgeFolder(projectId: string, userId: string | null | undefined, folderId: string, body: Body) {
    return this.knowledgeService.updateKnowledgeFolder(projectId, userId, folderId, body);
  }

  async moveKnowledgeFolder(projectId: string, userId: string | null | undefined, folderId: string, body: Body) {
    return this.knowledgeService.moveKnowledgeFolder(projectId, userId, folderId, body);
  }

  async deleteKnowledgeFolder(projectId: string, userId: string | null | undefined, folderId: string) {
    return this.knowledgeService.deleteKnowledgeFolder(projectId, userId, folderId);
  }

  async restoreKnowledgeFolder(projectId: string, userId: string | null | undefined, folderId: string) {
    return this.knowledgeService.restoreKnowledgeFolder(projectId, userId, folderId);
  }

  async exportKnowledgeFolder(projectId: string, userId: string | null | undefined, folderId: string) {
    return this.knowledgeService.exportKnowledgeFolder(projectId, userId, folderId);
  }

  async listKnowledgeFolderItems(projectId: string, userId: string | null | undefined, folderId: string, query: Body) {
    return this.knowledgeService.listKnowledgeFolderItems(projectId, userId, folderId, query);
  }

  async listKnowledgeDocuments(projectId: string, userId: string | null | undefined, query: Body) {
    return this.knowledgeService.listKnowledgeDocuments(projectId, userId, query);
  }

  async createKnowledgeDocument(projectId: string, userId: string | null | undefined, body: Body) {
    return this.knowledgeService.createKnowledgeDocument(projectId, userId, body);
  }

  async kbDocument(projectId: string, documentId: string): Promise<Body> {
    return this.knowledgeService.kbDocument(projectId, documentId);
  }

  async getKnowledgeDocument(projectId: string, userId: string | null | undefined, documentId: string) {
    return this.knowledgeService.getKnowledgeDocument(projectId, userId, documentId);
  }

  async getKnowledgeDocumentHistory(projectId: string, userId: string | null | undefined, documentId: string) {
    return this.knowledgeService.getKnowledgeDocumentHistory(projectId, userId, documentId);
  }

  async updateKnowledgeDocument(projectId: string, userId: string | null | undefined, documentId: string, body: Body) {
    return this.knowledgeService.updateKnowledgeDocument(projectId, userId, documentId, body);
  }

  async moveKnowledgeDocument(projectId: string, userId: string | null | undefined, documentId: string, body: Body) {
    return this.knowledgeService.moveKnowledgeDocument(projectId, userId, documentId, body);
  }

  async duplicateKnowledgeDocument(projectId: string, userId: string | null | undefined, documentId: string) {
    return this.knowledgeService.duplicateKnowledgeDocument(projectId, userId, documentId);
  }

  async deleteKnowledgeDocument(projectId: string, userId: string | null | undefined, documentId: string) {
    return this.knowledgeService.deleteKnowledgeDocument(projectId, userId, documentId);
  }

  async updateZyraMemoryEntry(projectId: string, userId: string | null | undefined, documentId: string, entryId: string, body: Body) {
    return this.knowledgeService.updateZyraMemoryEntry(projectId, userId, documentId, entryId, body);
  }

  async deleteZyraMemoryEntry(projectId: string, userId: string | null | undefined, documentId: string, entryId: string) {
    return this.knowledgeService.deleteZyraMemoryEntry(projectId, userId, documentId, entryId);
  }

  async restoreKnowledgeDocument(projectId: string, userId: string | null | undefined, documentId: string) {
    return this.knowledgeService.restoreKnowledgeDocument(projectId, userId, documentId);
  }

  async listKnowledgeDocumentComments(projectId: string, userId: string | null | undefined, documentId: string) {
    return this.knowledgeService.listKnowledgeDocumentComments(projectId, userId, documentId);
  }

  async createKnowledgeDocumentComment(projectId: string, userId: string | null | undefined, documentId: string, body: Body) {
    return this.knowledgeService.createKnowledgeDocumentComment(projectId, userId, documentId, body);
  }

  async updateKnowledgeDocumentComment(projectId: string, userId: string | null | undefined, commentId: string, body: Body) {
    return this.knowledgeService.updateKnowledgeDocumentComment(projectId, userId, commentId, body);
  }

  async deleteKnowledgeDocumentComment(projectId: string, userId: string | null | undefined, commentId: string) {
    return this.knowledgeService.deleteKnowledgeDocumentComment(projectId, userId, commentId);
  }

  async uploadKnowledgeFiles(
    projectId: string,
    userId: string | null | undefined,
    folderId: string,
    files: Array<{ buffer: Buffer; originalname: string; mimetype: string; size: number }>
  ) {
    return this.knowledgeService.uploadKnowledgeFiles(projectId, userId, folderId, files);
  }

  async getKnowledgeFile(projectId: string, userId: string | null | undefined, fileId: string) {
    return this.knowledgeService.getKnowledgeFile(projectId, userId, fileId);
  }

  async updateKnowledgeFile(projectId: string, userId: string | null | undefined, fileId: string, body: Body) {
    return this.knowledgeService.updateKnowledgeFile(projectId, userId, fileId, body);
  }

  async moveKnowledgeFile(projectId: string, userId: string | null | undefined, fileId: string, body: Body) {
    return this.knowledgeService.moveKnowledgeFile(projectId, userId, fileId, body);
  }

  async deleteKnowledgeFile(projectId: string, userId: string | null | undefined, fileId: string) {
    return this.knowledgeService.deleteKnowledgeFile(projectId, userId, fileId);
  }

  async restoreKnowledgeFile(projectId: string, userId: string | null | undefined, fileId: string) {
    return this.knowledgeService.restoreKnowledgeFile(projectId, userId, fileId);
  }

  async getKnowledgeFileAccess(projectId: string, userId: string | null | undefined, fileId: string, inline: boolean) {
    return this.knowledgeService.getKnowledgeFileAccess(projectId, userId, fileId, inline);
  }

  async searchKnowledgeBase(projectId: string, userId: string | null | undefined, query: Body) {
    return this.knowledgeService.searchKnowledgeBase(projectId, userId, query);
  }

  async listKnowledgeDocumentVersions(projectId: string, userId: string | null | undefined, documentId: string) {
    return this.knowledgeService.listKnowledgeDocumentVersions(projectId, userId, documentId);
  }

  async restoreKnowledgeDocumentVersion(projectId: string, userId: string | null | undefined, documentId: string, body: Body) {
    return this.knowledgeService.restoreKnowledgeDocumentVersion(projectId, userId, documentId, body);
  }

  async approveAiMemory(projectId: string, userId: string | null | undefined, documentId: string) {
    return this.knowledgeService.approveAiMemory(projectId, userId, documentId);
  }

  async rejectAiMemory(projectId: string, userId: string | null | undefined, documentId: string) {
    return this.knowledgeService.rejectAiMemory(projectId, userId, documentId);
  }

  async adminCustomers(userId: string | null | undefined) {
    await this.requirePlatformAdmin(userId);
    // Archived projects and deleted/Archived cases are excluded like every other count (the joins used
    // to have no filter at all), and the summary is derived from these same rows instead of a mix of
    // analytics() and hardcoded zeros — it reported the project count as totalOrganizations, and 0
    // for members, automated cases and coverage regardless of the data.
    const [customers, members] = await Promise.all([
      this.db.query(
        `SELECT o.id, o.name, o.slug, o.created_at,
                COUNT(DISTINCT om.user_id)::int AS member_count,
                COUNT(DISTINCT p.id)::int AS project_count,
                COUNT(DISTINCT t.id)::int AS test_case_count,
                COUNT(DISTINCT t.id) FILTER (WHERE t.automation_status NOT IN ('Not Automated', 'To Be Automated'))::int AS automated_count,
                MAX(GREATEST(o.updated_at, p.updated_at, t.updated_at)) AS last_activity_at
         FROM organizations o
         LEFT JOIN organization_members om ON om.organization_id = o.id
         LEFT JOIN projects p ON p.organization_id = o.id AND p.archived_at IS NULL
         LEFT JOIN testcases t ON t.project_id = p.id AND ${LegacyService.countedTestcase("t")}
         GROUP BY o.id ORDER BY o.created_at DESC`
      ),
      // Distinct across workspaces: summing member_count would count a user in two workspaces twice.
      this.db.query<{ count: number }>("SELECT COUNT(DISTINCT user_id)::int AS count FROM organization_members")
    ]);
    const rows = customers.rows.map((row) => {
      const item = toCamel(row);
      const total = Number(item.testCaseCount || 0);
      const automated = Number(item.automatedCount || 0);
      return { ...item, automationCoverage: total ? Math.round((automated / total) * 100) : 0 };
    });
    const sum = (key: string) => rows.reduce((acc, row) => acc + Number((row as Body)[key] || 0), 0);
    const totalTestCases = sum("testCaseCount");
    const totalAutomated = sum("automatedCount");
    return {
      summary: {
        totalOrganizations: rows.length,
        totalMembers: Number(members.rows[0]?.count || 0),
        totalProjects: sum("projectCount"),
        totalTestCases,
        totalAutomated,
        overallAutomationCoverage: totalTestCases ? Math.round((totalAutomated / totalTestCases) * 100) : 0
      },
      customers: rows
    };
  }

  async adminList(userId: string | null | undefined) {
    await this.requirePlatformAdmin(userId);
    const res = await this.db.query(
      `SELECT pa.id, pa.user_id, pa.role, u.email, u.name, u.avatar_url, pa.granted_by,
              gb.email AS granted_by_email, gb.name AS granted_by_name, pa.created_at
       FROM platform_admins pa
       JOIN users u ON u.id = pa.user_id
       LEFT JOIN users gb ON gb.id = pa.granted_by
       ORDER BY pa.created_at`
    );
    return res.rows.map((row) => {
      const item = toCamel(row);
      if (row.granted_by) {
        item.grantedBy = { email: row.granted_by_email, name: row.granted_by_name };
      }
      delete item.grantedByEmail;
      delete item.grantedByName;
      return item;
    });
  }

  async publicBranding() {
    const res = await this.db.query("SELECT value FROM platform_settings WHERE key = 'branding'").catch(() => ({ rows: [] as Body[] }));
    const value = res.rows[0]?.value || {};
    const rawName = String(value.productName || "").trim();
    const rawLogo = String(value.logoUrl || "").trim();
    const lowerName = rawName.toLowerCase();
    const isLegacyName =
      !rawName ||
      lowerName.includes("test manager") ||
      lowerName === "testpilot" ||
      lowerName === "tesbo";
    const isBuiltInOrLegacyLogo =
      !rawLogo ||
      rawLogo.startsWith("/brand/") ||
      rawLogo.endsWith("-test-manager-logo.png");
    return {
      productName: isLegacyName ? "RuangQA" : rawName,
      logoUrl: isBuiltInOrLegacyLogo ? DEFAULT_BRAND_LOGO_URL : rawLogo
    };
  }

  async adminBranding(userId: string | null | undefined) {
    await this.requirePlatformAdmin(userId);
    return this.publicBranding();
  }

  async updateAdminBranding(userId: string | null | undefined, body: Body) {
    const uid = await this.requirePlatformAdmin(userId);
    const logoUrl = String(body.logoUrl || "").trim();
    const productName = String(body.productName || "RuangQA").trim() || "RuangQA";
    if (logoUrl && !/^data:image\/(png|jpe?g|webp|svg\+xml);base64,/i.test(logoUrl) && !logoUrl.startsWith("/")) {
      throw new BadRequestException({ error: "Logo must be an uploaded image data URL or a public app asset path." });
    }
    if (logoUrl.length > 2_500_000) {
      throw new BadRequestException({ error: "Logo is too large. Upload an image below 2 MB." });
    }
    const value = {
      productName,
      logoUrl: logoUrl || DEFAULT_BRAND_LOGO_URL
    };
    await this.db.query(
      `INSERT INTO platform_settings (key, value, updated_by, updated_at)
       VALUES ('branding', $1::jsonb, $2, now())
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`,
      [JSON.stringify(value), uid]
    );
    return value;
  }

  async addAdmin(userId: string | null | undefined, body: Body) {
    const grantedBy = await this.requirePlatformAdmin(userId);
    const email = String(body.email || "").trim().toLowerCase();
    if (!email) throw new BadRequestException({ error: "email is required" });
    const uid = await this.upsertUser(email);
    const res = await this.db.query(
      "INSERT INTO platform_admins (user_id, role, granted_by) VALUES ($1, 'admin', $2) ON CONFLICT (user_id) DO UPDATE SET role = EXCLUDED.role RETURNING id, user_id, role",
      [uid, grantedBy]
    );
    return { ...toCamel(res.rows[0]), email };
  }

  async deleteAdmin(userId: string | null | undefined, adminId: string) {
    await this.requirePlatformAdmin(userId);
    await this.db.query("DELETE FROM platform_admins WHERE id = $1 AND role <> 'owner'", [adminId]);
  }

  async genericEmptyList() {
    return [];
  }

  // ── App integrations (Jira, Linear, Notion) ──
  // The OAuth connection (and its client id/secret) is workspace-scoped — one per organization
  // per provider — so a customer connects Jira/Linear once instead of re-authenticating every
  // project. Which remote project/team feeds which TestPilot project is a separate per-project mapping
  // on top of that shared connection (jira_project_mappings / linear_project_mappings).

  // The platform OAuth app: TestPilot registers one app per provider and supplies its credentials
  // through the environment, so a workspace owner just clicks Connect. `*_REDIRECT_URI` is
  // optional — the callback path is fixed by the frontend route, so it is derived from FRONTEND_URL
  // unless an operator overrides it (e.g. a proxy that terminates on a different host).
  private async projectOrganizationId(projectId: string): Promise<string> {
    return this.integrationsService.projectOrganizationId(projectId);
  }

  async integrationConfigStatus(userId: string | null | undefined, provider: string) {
    return this.integrationsService.integrationConfigStatus(userId, provider);
  }

  async integrationAuthUrl(userId: string | null | undefined, provider: string) {
    return this.integrationsService.integrationAuthUrl(userId, provider);
  }

  async integrationCallback(userId: string | null | undefined, provider: string, body: Body) {
    return this.integrationsService.integrationCallback(userId, provider, body);
  }

  async integrationDisconnect(userId: string | null | undefined, provider: string) {
    return this.integrationsService.integrationDisconnect(userId, provider);
  }

  async integrationStatus(userId: string | null | undefined, provider: string) {
    return this.integrationsService.integrationStatus(userId, provider);
  }

  async jiraStatus(projectId: string, userId: string | null | undefined) {
    return this.integrationsService.jiraStatus(projectId, userId);
  }

  async jiraStatusForProject(projectId: string) {
    return this.integrationsService.jiraStatusForProject(projectId);
  }

  async jiraProjects(projectId: string, userId: string | null | undefined) {
    return this.integrationsService.jiraProjects(projectId, userId);
  }

  async connectJiraProjects(projectId: string, userId: string | null | undefined, body: Body) {
    return this.integrationsService.connectJiraProjects(projectId, userId, body);
  }

  async syncJira(userId: string | null | undefined, projectId: string) {
    return this.integrationsService.syncJira(userId, projectId);
  }

  async integrationSyncStatus(userId: string | null | undefined, projectId: string, provider: string) {
    return this.integrationsService.integrationSyncStatus(userId, projectId, provider);
  }

  async integrationSyncHistory(userId: string | null | undefined, projectId: string) {
    return this.integrationsService.integrationSyncHistory(userId, projectId);
  }

  async jiraTickets(projectId: string, userId: string | null | undefined, query: Body) {
    return this.integrationsService.jiraTickets(projectId, userId, query);
  }

  async jiraTicketByKey(projectId: string, userId: string | null | undefined, issueKey: string) {
    return this.integrationsService.jiraTicketByKey(projectId, userId, issueKey);
  }

  async jiraComment(projectId: string, userId: string | null | undefined, body: Body) {
    return this.integrationsService.jiraComment(projectId, userId, body);
  }

  private async jiraPostComment(projectId: string, issueKey: string, adf: Body): Promise<string | null> {
    return this.integrationsService.jiraPostComment(projectId, issueKey, adf);
  }

  async jiraSearchIssues(projectId: string, userId: string | null | undefined, query: Body) {
    return this.integrationsService.jiraSearchIssues(projectId, userId, query);
  }

  private async getJiraConnection(projectId: string, refresh: boolean, options: IntegrationConnectionLoadOptions = {}): Promise<Body | null> {
    return this.integrationsService.getJiraConnection(projectId, refresh, options);
  }

  private async getIntegrationConnection(
    projectId: string,
    provider: TicketProvider,
    refresh: boolean,
    options: IntegrationConnectionLoadOptions = {}
  ): Promise<Body | null> {
    return this.integrationsService.getIntegrationConnection(projectId, provider, refresh, options);
  }

  private async providerTokenFetch<T = unknown>(url: string, init: RequestInit, providerLabel: "Jira" | "Linear"): Promise<T> {
    return this.integrationsService.providerTokenFetch<T>(url, init, providerLabel);
  }

  private jiraBaseUrlAndAuth(connection: Body): { baseUrl: string; headers: Record<string, string> } {
    return this.integrationsService.jiraBaseUrlAndAuth(connection);
  }

  private linearAuthHeader(connection: Body): string {
    return this.integrationsService.linearAuthHeader(connection);
  }

  private cleanAuthErrorOrNull(provider: "Jira" | "Linear" | "Notion", status: number): BadRequestException | null {
    return this.integrationsService.cleanAuthErrorOrNull(provider, status);
  }

  private async jiraFetch<T = unknown>(url: string, init: RequestInit = {}): Promise<T> {
    return this.integrationsService.jiraFetch<T>(url, init);
  }

  private async linearGraphQL<T = unknown>(authHeader: string, query: string, variables?: Body): Promise<T> {
    return this.integrationsService.linearGraphQL<T>(authHeader, query, variables);
  }

  async linearStatus(projectId: string, userId: string | null | undefined) {
    return this.integrationsService.linearStatus(projectId, userId);
  }

  async linearTeams(projectId: string, userId: string | null | undefined) {
    return this.integrationsService.linearTeams(projectId, userId);
  }

  async connectLinearTeams(projectId: string, userId: string | null | undefined, body: Body) {
    return this.integrationsService.connectLinearTeams(projectId, userId, body);
  }

  async syncLinear(userId: string | null | undefined, projectId: string) {
    return this.integrationsService.syncLinear(userId, projectId);
  }

  async linearTickets(projectId: string, userId: string | null | undefined, query: Body) {
    return this.integrationsService.linearTickets(projectId, userId, query);
  }

  async allTickets(projectId: string, userId: string | null | undefined, query: Body) {
    return this.integrationsService.allTickets(projectId, userId, query);
  }

  async requirementsSummary(projectId: string, userId: string | null | undefined) {
    return this.integrationsService.requirementsSummary(projectId, userId);
  }

  async listDocumentChecklist(projectId: string, userId: string | null | undefined) {
    return this.documentWorkflowService.listDocumentChecklist(projectId, userId);
  }

  async createDocumentChecklistItem(projectId: string, userId: string | null | undefined, body: Body) {
    return this.documentWorkflowService.createDocumentChecklistItem(projectId, userId, body);
  }

  async seedDefaultDocumentChecklist(projectId: string, userId: string | null | undefined, scope?: string) {
    return this.documentWorkflowService.seedDefaultDocumentChecklist(projectId, userId, scope);
  }

  async updateDocumentChecklistItem(projectId: string, itemId: string, userId: string | null | undefined, body: Body) {
    return this.documentWorkflowService.updateDocumentChecklistItem(projectId, itemId, userId, body);
  }

  async deleteDocumentChecklistItem(projectId: string, itemId: string, userId: string | null | undefined) {
    return this.documentWorkflowService.deleteDocumentChecklistItem(projectId, itemId, userId);
  }

  async getReleaseReadiness(projectId: string, userId: string | null | undefined) {
    return this.documentWorkflowService.getReleaseReadiness(projectId, userId);
  }

  async saveReleaseReadiness(projectId: string, userId: string | null | undefined, body: Body) {
    return this.documentWorkflowService.saveReleaseReadiness(projectId, userId, body);
  }

  async listManualRequirements(projectId: string, userId: string | null | undefined, query: Body = {}) {
    return this.integrationsService.listManualRequirements(projectId, userId, query);
  }

  async createManualRequirement(projectId: string, userId: string | null | undefined, body: Body) {
    return this.integrationsService.createManualRequirement(projectId, userId, body);
  }

  async updateManualRequirement(projectId: string, requirementId: string, userId: string | null | undefined, body: Body) {
    return this.integrationsService.updateManualRequirement(projectId, requirementId, userId, body);
  }

  async deleteManualRequirement(projectId: string, requirementId: string, userId: string | null | undefined) {
    return this.integrationsService.deleteManualRequirement(projectId, requirementId, userId);
  }

  async linkManualRequirementTestCases(
    projectId: string,
    requirementId: string,
    userId: string | null | undefined,
    body: Body
  ) {
    return this.integrationsService.linkManualRequirementTestCases(projectId, requirementId, userId, body);
  }

  async unlinkManualRequirementTestCase(
    projectId: string,
    requirementId: string,
    testcaseId: string,
    userId: string | null | undefined
  ) {
    return this.integrationsService.unlinkManualRequirementTestCase(projectId, requirementId, testcaseId, userId);
  }

  async linearComment(projectId: string, userId: string | null | undefined, body: Body) {
    return this.integrationsService.linearComment(projectId, userId, body);
  }

  private async linearPostComment(projectId: string, issueKey: string, body: string): Promise<string | null> {
    return this.integrationsService.linearPostComment(projectId, issueKey, body);
  }

  async linearSearchIssues(projectId: string, userId: string | null | undefined, query: Body) {
    return this.integrationsService.linearSearchIssues(projectId, userId, query);
  }

  private async notionFetch<T = unknown>(
    connection: Body,
    method: "GET" | "POST",
    endpointPath: string,
    body?: unknown
  ): Promise<T> {
    return this.integrationsService.notionFetch<T>(connection, method, endpointPath, body);
  }

  async notionStatus(projectId: string, userId: string | null | undefined) {
    return this.integrationsService.notionStatus(projectId, userId);
  }

  async notionDatabases(projectId: string, userId: string | null | undefined) {
    return this.integrationsService.notionDatabases(projectId, userId);
  }

  async connectNotionDatabase(projectId: string, userId: string | null | undefined, body: Body) {
    return this.integrationsService.connectNotionDatabase(projectId, userId, body);
  }

  async syncNotion(userId: string | null | undefined, projectId: string) {
    return this.integrationsService.syncNotion(userId, projectId);
  }

  async notionPages(projectId: string, userId: string | null | undefined, query: Body) {
    return this.integrationsService.notionPages(projectId, userId, query);
  }

  async notionComment(projectId: string, userId: string | null | undefined, body: Body) {
    return this.integrationsService.notionComment(projectId, userId, body);
  }

  private async notionPostComment(projectId: string, pageId: string, body: string): Promise<string | null> {
    return this.integrationsService.notionPostComment(projectId, pageId, body);
  }

  async notionSearchPages(projectId: string, userId: string | null | undefined, query: Body) {
    return this.integrationsService.notionSearchPages(projectId, userId, query);
  }

  private async notionSnapshot(projectId: string, pageIds: string[]) {
    return this.integrationsService.notionSnapshot(projectId, pageIds);
  }

  private async notionKeysByPageId(projectId: string, pageIds: string[]): Promise<Map<string, string>> {
    return this.integrationsService.notionKeysByPageId(projectId, pageIds);
  }

  private async notionPageLabel(projectId: string, pageId: string): Promise<string> {
    return this.integrationsService.notionPageLabel(projectId, pageId);
  }

  private async fetchLiveNotionPageCategory(projectId: string, pageId: string) {
    return this.integrationsService.fetchLiveNotionPageCategory(projectId, pageId);
  }

  async zyraAgent(projectId: string, userId: string | null | undefined) {
    await this.requireProjectAccess(this.requireUser(userId), projectId);
    const [project, allocation, usage, tasks, chatActivity, approval] = await Promise.all([
      this.getProject(projectId),
      this.zyraAiAllocation(projectId),
      // Reads the zyra_token_usage ledger, not ai_generation_requests.token_total — that column
      // only ever reflects the task-board flow. The ledger is written by every provider call Zyra
      // makes, chat included, so this total is real usage rather than the permanent 0 a chat-only
      // project used to see. See V87_zyra_token_usage.sql / recordZyraTokenUsage.
      this.db.query<{ total: string }>(
        "SELECT COALESCE(SUM(token_total), 0) AS total FROM zyra_token_usage WHERE project_id = $1",
        [projectId]
      ),
      // chat_session_id IS NULL: a chat-staged review batch's generated_payload holds
      // {opType, draft|fields} wrapper objects, not the flat AiGeneratedDraft shape this board
      // renders — surfacing one here would show a task card with blank title/priority/steps.
      // Chat's own review panel (in the Zyra chat page) is where those get reviewed instead.
      this.db.query(
        `SELECT id, requested_by, provider, model, user_story, acceptance_criteria, custom_prompt, style,
                requested_count, generated_count, generated_payload, saved_count, save_events, created_at, updated_at,
                agent_name, task_status, feedback, context, jira_issue_keys, token_input, token_output, token_total,
                source_summary, activity_log
         FROM ai_generation_requests
         WHERE project_id = $1 AND agent_name = ANY($2::text[]) AND chat_session_id IS NULL
         ORDER BY updated_at DESC LIMIT 50`,
        [projectId, ZYRA_AGENT_NAMES]
      ),
      // Restricted to sessions that actually hold a message, matching has_messages in
      // zyraChatSessions above: opening the chat auto-creates an empty session to type into
      // (ZYU-26/27), and that alone must not read as "last used" any more than an
      // ai_generation_requests row would before a user asked for anything.
      this.db.query<{ last_used: string | null }>(
        `SELECT MAX(s.updated_at) AS last_used
           FROM zyra_chat_sessions s
          WHERE s.project_id = $1 AND s.deleted_at IS NULL
            AND EXISTS (SELECT 1 FROM zyra_chat_messages m WHERE m.session_id = s.id)`,
        [projectId]
      ),
      // All-time, unlike `tasks` above which is capped to the 50 most recently updated rows for
      // display — a project with a long Zyra history must not have its approval rate silently
      // reset once older runs scroll out of that window. task_status = 'done' (not merely
      // <> 'failed') is deliberate: a 'in_review' task has drafts generated and saved_count still
      // 0 simply because the user hasn't finished reviewing it yet, not because they rejected
      // anything — counting it here would drag the rate down for work that is still pending, not
      // decided. 'done' is only ever reached via aiSave or zyraCloseTask, an explicit save-or-close
      // action, which is what "approved and saved" in the ticket actually means. Excludes 'failed'
      // the same way, since a generation error leaves nothing to approve or reject.
      //
      // Deliberately NOT filtered on chat_session_id, unlike `tasks` above: a chat-staged batch is
      // not display-list material (it has no task-board card to show), but it is saved through the
      // exact same aiSave route as a task-board batch once approved from the Agent workspace, so it
      // ends up with the same valid saved_count/generated_count pair at task_status = 'done'.
      // Scoping this aggregate to task-board rows only left the tile permanently frozen for any
      // workflow that approves test cases through chat instead — see "[Zyra] Approval Rate does not
      // update after approving additional test cases".
      this.db.query<{ saved: string; generated: string }>(
        `SELECT COALESCE(SUM(saved_count), 0) AS saved, COALESCE(SUM(generated_count), 0) AS generated
           FROM ai_generation_requests
          WHERE project_id = $1 AND agent_name = ANY($2::text[]) AND task_status = 'done'`,
        [projectId, ZYRA_AGENT_NAMES]
      )
    ]);
    const settings = this.parseProjectSettings(project.settings).zyraAgent || {};
    const key = allocation.key;
    // Draft tasks (task-board flow) and chat sessions each carry their own activity
    // timestamp, and only one of the two moves depending on which mode was used — see
    // zyraCreatedTestcaseCount above for the same split. "Last used" is whichever is newer.
    const lastTaskActivity = tasks.rows[0]?.updated_at as string | undefined;
    const lastChatActivity = chatActivity.rows[0]?.last_used ?? undefined;
    const lastUsedAt = [lastTaskActivity, lastChatActivity]
      .filter((v): v is string => Boolean(v))
      .sort((a, b) => new Date(b).getTime() - new Date(a).getTime())[0] ?? null;
    return {
      agent: {
        name: ZYRA_AGENT_NAME,
        role: "AI testcase generation agent",
        active: Boolean(key),
        activationReason: key ? "Workspace AI key allocated to this project." : allocation.reason,
        lastUsedAt
      },
      settings: {
        // Derived from the range rather than read from the stored snapshot, which is written only on
        // save — a project saved before a tier's count changed (or never saved at all) would report a
        // count generation no longer uses.
        testcaseCount: this.testcaseRangeConfig(String(settings.testcaseRange || "all")).requestedCount,
        testcaseRange: String(settings.testcaseRange || "all"),
        capabilities: this.normalizeZyraCapabilities(settings.capabilities)
      },
      aiKey: key
        ? {
          id: key.id,
          name: key.name,
          provider: key.provider,
          defaultModel: key.default_model,
          baseUrl: key.base_url,
          authHeaderName: key.auth_header_name,
          authScheme: key.auth_scheme,
          maskedKey: maskSecret(String(key.api_key || ""))
        }
        : null,
      tokenUsage: {
        total: Number(usage.rows[0]?.total || 0)
      },
      testcasesCreated: await this.zyraCreatedTestcaseCount(projectId),
      approvalRate: (() => {
        const generated = Number(approval.rows[0]?.generated || 0);
        return generated > 0 ? Math.round((Number(approval.rows[0]?.saved || 0) / generated) * 100) : null;
      })(),
      tasks: await Promise.all(tasks.rows.map((row) => this.formatAiTask(row)))
    };
  }

  async runProjectAiPrompt(
    projectId: string,
    systemPrompt: string,
    userPrompt: string,
    maxTokens = 4096
  ): Promise<{ text: string; provider: string; model: string }> {
    const allocation = await this.zyraAiAllocation(projectId);
    if (!allocation.key) {
      throw new BadRequestException({ error: allocation.reason || "No AI key is configured for this project." });
    }
    const { key } = allocation;
    const provider = String(key.provider || "openai").toLowerCase();
    const model = normalizeProviderModel(provider, key.default_model);

    if (providerWire(provider) === "anthropic") {
      const headers = this.providerAuthHeaders(provider, key.api_key, key.auth_header_name, key.auth_scheme);
      const res = await safeFetch(normalizeAnthropicMessagesUrlFor(provider, key.base_url), {
        method: "POST",
        headers,
        body: JSON.stringify({
          model: providerModelCandidates(provider, model)[0],
          max_tokens: maxTokens,
          system: systemPrompt,
          messages: [{ role: "user", content: userPrompt }]
        })
      });
      const body = (await res.json().catch(() => ({}))) as Body;
      if (!res.ok) {
        const raw = String(body.error?.message || body.error || res.statusText);
        throw new BadRequestException({ error: this.describeProviderError(provider, res.status, raw) || raw });
      }
      const text = Array.isArray(body.content)
        ? body.content.map((c: Body) => (typeof c?.text === "string" ? c.text : "")).join("")
        : "";
      return { text, provider, model };
    }

    const authHeaders = this.providerAuthHeaders(provider, String(key.api_key || ""), key.auth_header_name, key.auth_scheme);
    const res = await safeFetch(providerChatUrl(provider, key.base_url, model), {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({
        model,
        max_tokens: maxTokens,
        temperature: 0.1,
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: userPrompt }
        ]
      })
    });
    const body = (await res.json().catch(() => ({}))) as Body;
    if (!res.ok) {
      const raw = String(body.error?.message || body.error || res.statusText);
      throw new BadRequestException({ error: this.describeProviderError(provider, res.status, raw) || raw });
    }
    const text = String(body.choices?.[0]?.message?.content || "");
    return { text, provider, model };
  }

  async testZyraAiConnection(projectId: string, userId: string | null | undefined): Promise<{ ok: boolean; provider: string; model: string; error?: string; latencyMs: number }> {
    await this.requireProjectAccess(this.requireUser(userId), projectId);
    const allocation = await this.zyraAiAllocation(projectId);
    if (!allocation.key) {
      return { ok: false, provider: "none", model: "none", error: allocation.reason, latencyMs: 0 };
    }
    const { key } = allocation;
    const provider = String(key.provider || "openai").toLowerCase();
    const model = normalizeProviderModel(provider, key.default_model);
    const start = performance.now();
    try {
      // For first-party providers on the default endpoint, probe /v1/models instead of
      // burning an inference call: it validates the key AND proves the configured model
      // is still served, which is exactly the failure an inference probe reports late
      // and obscurely. Custom gateways may not implement it, so they keep the old path.
      if (isCatalogProvider(provider)) {
        const served = await this.fetchProviderModels(provider, String(key.api_key || ""), key.base_url, key.auth_header_name, key.auth_scheme);
        const latencyMs = Math.round(performance.now() - start);
        if (served.length && !served.some((item) => item.id === model)) {
          return {
            ok: false,
            provider,
            model,
            error: `This key can't reach "${model}" — it may have been retired or the account lacks access. Pick another model in Workspace → Integrations.`,
            latencyMs
          };
        }
        return { ok: true, provider, model, latencyMs };
      }
      if (providerWire(provider) === "anthropic") {
        const headers = this.providerAuthHeaders(provider, key.api_key, key.auth_header_name, key.auth_scheme);
        const res = await safeFetch(normalizeAnthropicMessagesUrlFor(provider, key.base_url), {
          method: "POST",
          headers,
          body: JSON.stringify({
            model: providerModelCandidates(provider, model)[0],
            max_tokens: 5,
            messages: [{ role: "user", content: "hi" }]
          })
        });
        const body = await res.json().catch(() => ({} as Body)) as Body;
        if (!res.ok) {
          const raw = String(body.error?.message || body.error || res.statusText);
          return { ok: false, provider, model, error: this.describeProviderError(provider, res.status, raw) || raw, latencyMs: Math.round(performance.now() - start) };
        }
        return { ok: true, provider, model, latencyMs: Math.round(performance.now() - start) };
      }
      const authHeaders = this.providerAuthHeaders(provider, String(key.api_key || ""), key.auth_header_name, key.auth_scheme);
      const res = await safeFetch(providerChatUrl(provider, key.base_url, model), {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({ model, max_tokens: 5, messages: [{ role: "user", content: "hi" }] })
      });
      const body = await res.json().catch(() => ({} as Body)) as Body;
      if (!res.ok) {
        const raw = String(body.error?.message || body.error || res.statusText);
        return { ok: false, provider, model, error: this.describeProviderError(provider, res.status, raw) || raw, latencyMs: Math.round(performance.now() - start) };
      }
      return { ok: true, provider, model, latencyMs: Math.round(performance.now() - start) };
    } catch (err) {
      return { ok: false, provider, model, error: err instanceof Error ? err.message : String(err), latencyMs: Math.round(performance.now() - start) };
    }
  }

  /**
   * How many test cases Zyra has put into this project, across BOTH of its modes.
   *
   * Basecamp 10212918496 ("Zyra Test Generator Displays 0 Tests Generated After Creating 33 Test
   * Cases"): the tile summed `generated_count` over ai_generation_requests, a column only the
   * task-board draft flow ever writes. Chat mode creates test cases directly through
   * applyZyraChatOperations and touches no generation row at all, so every case made by talking to
   * Zyra — which is how the reporter made all 33 — counted as zero.
   *
   * Counted from the `zyra_created` audit action, which both modes now write, and restricted to cases
   * that still exist so deleting a Zyra case takes it back out of the number. DISTINCT because a
   * re-save of the same draft must not count the case twice.
   */
  private async zyraCreatedTestcaseCount(projectId: string): Promise<number> {
    const res = await this.db.query<{ count: string }>(
      `SELECT COUNT(DISTINCT a.entity_id) AS count
         FROM audit_logs a
         JOIN testcases t ON t.id::text = a.entity_id AND ${LegacyService.countedTestcase("t")}
        WHERE a.project_id = $1 AND a.action = 'zyra_created' AND a.entity_type = 'testcase'`,
      [projectId]
    );
    return Number(res.rows[0]?.count || 0);
  }

  /**
   * Logs one provider call's worth of tokens to the zyra_token_usage ledger, backing the "Token
   * usage" tile on Zyra settings (zyraAgent()). Deliberately INSERT-only and a single standalone
   * statement — never combined with another write in one transaction, so it can't introduce a
   * lock-ordering hazard, and a new row's server-generated id never contends with any other
   * transaction's held locks. This is observability, not the critical path: a failure here is
   * logged and swallowed, never allowed to fail the chat reply or generation the caller is waiting
   * on that made the provider call in the first place.
   */
  async recordZyraTokenUsage(
    projectId: string,
    source: "task_generate" | "task_regenerate" | "chat_router" | "chat_generate" | "chat_plan" | "chat_tool_finalize",
    provider: string,
    model: string,
    usage: { input?: number; output?: number; total?: number }
  ): Promise<void> {
    const input = Number(usage.input || 0);
    const output = Number(usage.output || 0);
    const total = Number(usage.total || input + output);
    if (!total) return;
    try {
      await this.db.query(
        `INSERT INTO zyra_token_usage (project_id, source, provider, model, token_input, token_output, token_total)
         VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [projectId, source, provider || "unknown", model || "unknown", input, output, total]
      );
    } catch (err) {
      this.logger.warn(`zyra token usage not recorded (${source}, project ${projectId}): ${err instanceof Error ? err.message : err}`);
    }
  }

  async zyraTask(projectId: string, userId: string | null | undefined, taskId: string) {
    await this.requireProjectAccess(this.requireUser(userId), projectId);
    if (!isUuid(taskId)) throw new NotFoundException({ error: "Asisten QA task not found" });
    const res = await this.db.query(
      `SELECT id, requested_by, provider, model, user_story, acceptance_criteria, custom_prompt, style,
              requested_count, generated_count, generated_payload, saved_count, save_events, created_at, updated_at,
              agent_name, task_status, feedback, context, jira_issue_keys, token_input, token_output, token_total,
              source_summary, activity_log
       FROM ai_generation_requests
       WHERE id = $1 AND project_id = $2 AND agent_name = ANY($3::text[])`,
      [taskId, projectId, ZYRA_AGENT_NAMES]
    );
    if (!res.rows[0]) throw new NotFoundException({ error: "Asisten QA task not found" });
    return await this.formatAiTask(res.rows[0]);
  }

  async updateZyraSettings(projectId: string, userId: string | null | undefined, body: Body) {
    await this.requireProjectAccess(this.requireUser(userId), projectId);
    const project = await this.getProject(projectId);
    const settings = this.parseProjectSettings(project.settings);
    const current = (settings.zyraAgent || {}) as Body;
    const validRanges = ["1-10", "10-30", "30-50", "all"];
    const testcaseRange = validRanges.includes(String(body.testcaseRange))
      ? String(body.testcaseRange)
      : String(current.testcaseRange || "all");
    const { requestedCount } = this.testcaseRangeConfig(testcaseRange);
    // Capabilities: merge the incoming partial over current, then normalize to strict booleans.
    const capabilities = this.normalizeZyraCapabilities({
      ...this.normalizeZyraCapabilities(current.capabilities),
      ...(body.capabilities && typeof body.capabilities === "object" ? body.capabilities : {})
    });
    settings.zyraAgent = { ...current, testcaseCount: requestedCount, testcaseRange, capabilities };
    await this.db.query("UPDATE projects SET settings = $2::jsonb, updated_at = now() WHERE id = $1", [projectId, JSON.stringify(settings)]);
    this.requestCache.invalidate(`projectBasics:${projectId}`);
    // requireProjectAccess (line above, at entry) memoized this project's row including the settings
    // just overwritten — without this, a second requireProjectAccess call later in this same request
    // would still see the pre-write settings, same hazard updateProject/deleteProject already guard.
    this.invalidateProjectAccessCache(projectId);
    return { testcaseCount: requestedCount, testcaseRange, capabilities };
  }

  async zyraChatSessions(projectId: string, userId: string | null | undefined) {
    return this.zyraChatSessionService.listSessions(projectId, userId, (u, p) => this.authorizeZyraProject(u, p));
  }

  async zyraChatSession(projectId: string, userId: string | null | undefined, sessionId: string) {
    return this.zyraChatSessionService.getSession(projectId, userId, sessionId, (u, p) => this.authorizeZyraProject(u, p));
  }

  async createZyraChatSession(projectId: string, userId: string | null | undefined, body: Body) {
    return this.zyraChatSessionService.createSession(projectId, userId, body, (u, p) => this.authorizeZyraProject(u, p));
  }

  async renameZyraChatSession(projectId: string, userId: string | null | undefined, sessionId: string, body: Body) {
    return this.zyraChatSessionService.renameSession(projectId, userId, sessionId, body, (u, p) => this.authorizeZyraProject(u, p));
  }

  async deleteZyraChatSession(projectId: string, userId: string | null | undefined, sessionId: string) {
    return this.zyraChatSessionService.deleteSession(projectId, userId, sessionId, (u, p) => this.authorizeZyraProject(u, p));
  }

  /** User-message status while a background turn (startZyraChatMessage) is still running. */
  private static readonly ZYRA_USER_MESSAGE_PROCESSING = "processing";
  /** User-message status when a background turn threw before it could post a reply. */
  private static readonly ZYRA_USER_MESSAGE_FAILED = "failed";

  /**
   * The synchronous form: holds the HTTP request open for the whole turn and returns the reply.
   * Kept byte-for-byte for every caller that does not opt into background mode (API tokens, MCP,
   * scripts). The Zyra chat page uses startZyraChatMessage instead — see that method for why.
   */
  async sendZyraChatMessage(projectId: string, userId: string | null | undefined, sessionId: string, body: Body, onStage?: ZyraOnStage) {
    const recorder = new ZyraTurnTraceRecorder(onStage);
    const turn = await this.beginZyraChatTurn(projectId, userId, sessionId, body, "sent", recorder);
    return this.runZyraChatTurn(turn, recorder);
  }

  /**
   * Background form of sendZyraChatMessage: validates, claims the session and records the user's
   * message synchronously (so every 4xx — empty message, unknown session, a turn already running —
   * still reaches the caller as a real HTTP error), then runs the turn detached and returns at once.
   *
   * Why: a turn that generates test cases routinely runs 1–5 minutes (stage, week of 2026-09-24:
   * 14 of 43 create turns and 2 of 33 answer turns took over 100 s). Stage and production sit behind
   * Cloudflare, which gives up on an origin after 100 s and answers with its own 524 page — no CORS
   * headers, so the browser can only report "Failed to fetch" while the backend carries on and saves
   * a reply nobody is waiting for. Returning immediately means no request lives long enough to hit it.
   *
   * Completion is observable without the SSE stream: the user message is stored as `processing` and
   * flipped to `sent` only after the assistant reply is written (or `failed` if the turn threw), so
   * polling getZyraChatSession is authoritative. Same shape as continueZyraChatMessage.
   */
  /**
   * "Zyra has completed coverage analysis." when a chat turn that asked for one (the "Find coverage
   * gaps" quick action, or the same request typed) finishes with a real answer. The chat runs in the
   * background, so the person may have left the page — they are the requester, and there is no actor:
   * nobody pressed anything at this moment. A timed-out turn has not finished its analysis (it can
   * be continued), so it says nothing yet. Never throws, and never delays the turn's own result.
   */
  private async notifyCoverageAnalysis(
    turn: { projectId: string; uid: string; message: string; userMessageId: string },
    payload: { message: Body } | undefined
  ): Promise<void> {
    try {
      if (!isCoverageAnalysisRequest(turn.message) || payload?.message?.status === "timed_out") return;
      await this.notifyUsers([turn.uid], {
        type: "zyra_coverage_completed",
        title: notificationMessages.zyraCoverageCompleted(),
        link: notificationLinks.zyraChat(turn.projectId),
        dedupeKey: `zyra_coverage:${turn.userMessageId}`,
        memberOf: { projectId: turn.projectId }
      });
    } catch (err) {
      this.logger.error(`Coverage-analysis notification failed — ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  async startZyraChatMessage(
    projectId: string,
    userId: string | null | undefined,
    sessionId: string,
    body: Body,
    onStage?: ZyraOnStage,
    onSettled?: (result: { ok: true; payload: unknown } | { ok: false; message: string }) => void
  ): Promise<{ accepted: true; userMessageId: string; session: Body }> {
    const recorder = new ZyraTurnTraceRecorder(onStage);
    const turn = await this.beginZyraChatTurn(projectId, userId, sessionId, body, LegacyService.ZYRA_USER_MESSAGE_PROCESSING, recorder);
    void this.runZyraChatTurn(turn, recorder).then(
      (payload) => {
        void this.notifyCoverageAnalysis(turn, payload);
        onSettled?.({ ok: true, payload });
      },
      (err) => {
        this.logger.warn(`Background Zyra turn failed (session ${sessionId}, message ${turn.userMessageId}): ${err instanceof Error ? err.message : String(err)}`);
        onSettled?.({ ok: false, message: "This turn did not complete." });
      }
    );
    return { accepted: true, userMessageId: turn.userMessageId, session: await this.zyraChatSession(projectId, userId, sessionId) };
  }

  /**
   * Everything a turn must settle before any slow work starts: auth, validation, the per-session
   * claim, and the user message row. Throws the same HTTP errors sendZyraChatMessage always has.
   */
  private async beginZyraChatTurn(
    projectId: string,
    userId: string | null | undefined,
    sessionId: string,
    body: Body,
    userMessageStatus: string,
    recorder: ZyraTurnTraceRecorder
  ): Promise<{ projectId: string; userId: string | null | undefined; uid: string; sessionId: string; message: string; userMessageId: string; userMessageStatus: string; sessionRow: Body; claimToken: string; choice: ZyraResolvedChoice | null; selectedTestcaseIds: string[] }> {
    const uid = this.requireUser(userId);
    await this.requireProjectAccess(uid, projectId);
    if (!isUuid(sessionId)) throw new NotFoundException({ error: "Asisten QA chat session not found" });
    const message = String(body.message || "").trim();
    if (!message) throw new BadRequestException({ error: "message is required" });
    const selectedTestcaseIds = Array.isArray(body?.selectedTestcaseIds)
      ? Array.from(new Set(body.selectedTestcaseIds.map((id: unknown) => String(id || "").trim()).filter((id: string) => isUuid(id)))).slice(0, 20)
      : [];
    const sessionRes = await this.db.query("SELECT * FROM zyra_chat_sessions WHERE id = $1 AND project_id = $2 AND deleted_at IS NULL", [sessionId, projectId]);
    if (!sessionRes.rows[0]) throw new NotFoundException({ error: "Asisten QA chat session not found" });
    // The language of what the user just typed (detectScriptLanguage). A message with no signal —
    // "ok", "да", a bare ticket key — leaves the session's language as it was.
    await this.rememberZyraSessionLanguage(projectId, sessionId, detectScriptLanguage(message));

    // Claim this session for the duration of one turn. Without this, two overlapping requests for
    // the same session (a double-click on "yes", a client retry after a slow reply, two open tabs)
    // each read the same active_plan/history state independently and each write their own assistant
    // message — a real race, not a hypothetical one, and it directly compounds the "confirmed twice,
    // staged twice" shape of this bug. The claim is a single atomic UPDATE...RETURNING (same idiom as
    // continueZyraChatMessage's checkpoint claim below), not a held transaction/advisory lock — the
    // rest of this turn makes a live LLM call that can legitimately take up to
    // ZYRA_GENERATE_TIMEOUT_MS, and holding a DB lock or connection across that would serialize every
    // concurrent turn on this LLM call's latency for no benefit. The 5-minute staleness window means
    // a request that crashed before reaching runZyraChatTurn's `finally` release self-heals instead of
    // locking the session out permanently — no manual unlock, no deadlock possible.
    //
    // A live turn can outlast that window (router 60s + a salvage retry, then generation up to
    // ZYRA_GENERATE_TIMEOUT_MAX_MS and a narrowed retry), so runZyraChatTurn heartbeats
    // processing_since while it runs — the window now measures "time since the owning process was
    // last alive", not "time since the turn started". claimToken makes the release owner-only: a turn
    // whose claim was ever taken over can no longer clear the newer turn's claim on its way out.
    const claimToken = randomUUID();
    const claimRes = await this.db.query(
      `UPDATE zyra_chat_sessions SET processing_since = now(), processing_token = $2
       WHERE id = $1 AND (processing_since IS NULL OR processing_since < now() - interval '${LegacyService.ZYRA_CLAIM_STALE_MINUTES} minutes')
       RETURNING id`,
      [sessionId, claimToken]
    );
    if (!claimRes.rows[0]) {
      throw new ConflictException({ error: "Asisten QA is still working on your previous message in this session — wait for it to finish before sending another." });
    }
    try {
      // Winning the claim means no turn is live in this session, so any user message still marked
      // `processing` belongs to a background turn whose process died (restart, crash) before it could
      // settle — close it out so a polling client stops waiting on it.
      await this.db.query(
        "UPDATE zyra_chat_messages SET status = $2 WHERE session_id = $1 AND role = 'user' AND status = $3",
        [sessionId, LegacyService.ZYRA_USER_MESSAGE_FAILED, LegacyService.ZYRA_USER_MESSAGE_PROCESSING]
      );
      // Settled here, inside the claim, so a clicked option that is stale or already answered is a
      // real 4xx for the caller and an option can only ever be acted on once.
      const choice = await this.zyraResolveChoice(projectId, sessionId, body.choice, message);
      recorder.onStage("received");
      // id is returned because it seeds this turn's Langfuse trace id (see startZyraTurn). It is the
      // only stable identifier for the turn: seeding off the message text instead would give two
      // identical messages in one session the same deterministic trace id, collapsing both turns
      // into one trace.
      const userMessageRes = await this.db.query(
        `INSERT INTO zyra_chat_messages (session_id, project_id, user_id, role, content, status)
         VALUES ($1,$2,$3,'user',$4,$5)
         RETURNING id`,
        [sessionId, projectId, uid, message, userMessageStatus]
      );
      const userMessageId = String(userMessageRes.rows[0]?.id ?? "");
      // The request's trace lives on the user message that asked for it — the one row that exists
      // for the whole turn, success or failure — and is written as each step happens, so a reload
      // mid-turn (or a progress stream that never attached) still reads where the turn has got to.
      recorder.attach((trace) =>
        this.db.query("UPDATE zyra_chat_messages SET trace = $2::jsonb WHERE id = $1", [userMessageId, JSON.stringify(trace)])
      );
      return { projectId, userId, uid, sessionId, message, userMessageId, userMessageStatus, sessionRow: sessionRes.rows[0], claimToken, choice, selectedTestcaseIds };
    } catch (err) {
      await this.releaseZyraSessionClaim(sessionId, claimToken);
      throw err;
    }
  }

  /*
   * Which answer, if any, this message gives to the question on the session's latest assistant message
   * (ZyraChatOptions). A clicked option arrives as `choice: {messageId, optionId}`; a typed one is
   * matched by its number ("2") or its exact label, and anything else is an ordinary message. The
   * question is marked answered by the same statement that checks it is still open, so one answer is
   * ever acted on. A clicked option that is malformed (400), not on the latest message, or already
   * answered (409) is refused rather than quietly run as a new request.
   */
  private async zyraResolveChoice(projectId: string, sessionId: string, rawChoice: unknown, message: string): Promise<ZyraResolvedChoice | null> {
    let requested: { messageId: string; optionId: string } | null = null;
    if (rawChoice !== undefined && rawChoice !== null) {
      const candidate = (typeof rawChoice === "object" ? rawChoice : {}) as Body;
      const optionId = candidate.optionId;
      if (!isUuid(String(candidate.messageId || "")) || typeof optionId !== "string" || !optionId || optionId.length > 64) {
        throw new BadRequestException({ error: "choice must be { messageId, optionId }" });
      }
      requested = { messageId: String(candidate.messageId), optionId };
    }
    const latestRes = await this.db.query<{ id: string; options: ZyraChatOptions | null }>(
      "SELECT id, options FROM zyra_chat_messages WHERE session_id = $1 AND project_id = $2 AND role = 'assistant' ORDER BY created_at DESC LIMIT 1",
      [sessionId, projectId]
    );
    const latest = latestRes.rows[0];
    const choices = normalizeJsonArray(latest?.options?.choices) as ZyraChatOptions["choices"];
    let choice: ZyraChatOptions["choices"][number] | undefined;
    if (requested) {
      if (!latest?.options || latest.id !== requested.messageId) throw new ConflictException({ error: "That question is no longer current — send your request again." });
      if (latest.options.answeredId) throw new ConflictException({ error: "That question has already been answered." });
      choice = choices.find((option) => option.id === requested.optionId);
      if (!choice) throw new BadRequestException({ error: "Unknown option for this question." });
    } else {
      if (!latest?.options || latest.options.answeredId) return null;
      const typed = message.trim().replace(/[.!)\s]+$/, "");
      choice = /^\d{1,2}$/.test(typed)
        ? choices[Number(typed) - 1]
        : choices.find((option) => String(option.label || "").trim().toLowerCase() === typed.toLowerCase());
      // "Which tickets?" is answered by naming them: any ticket id or range typed while it is open.
      if (!choice && latest.options.kind === "ticket_selection") {
        const selection = this.zyraParseTicketSelection(message);
        if (selection.keys.length || selection.oversizedRange) choice = { id: LegacyService.ZYRA_TYPED_SELECTION, label: message };
      }
      if (!choice) return null;
    }
    const claimed = await this.db.query<{ options: ZyraChatOptions }>(
      `UPDATE zyra_chat_messages SET options = jsonb_set(options, '{answeredId}', to_jsonb($2::text))
       WHERE id = $1 AND options IS NOT NULL AND options->>'answeredId' IS NULL
       RETURNING options`,
      [latest.id, choice.id]
    );
    if (!claimed.rows[0]) {
      if (requested) throw new ConflictException({ error: "That question has already been answered." });
      return null;
    }
    return { options: claimed.rows[0].options, choice };
  }

  /** The choice id a typed ticket list or range answers a "which tickets?" question with — never offered as a button. */
  private static readonly ZYRA_TYPED_SELECTION = "typed";
  /** The most tickets one typed range may expand to, so one message can't name thousands. */
  static readonly ZYRA_TICKET_RANGE_MAX = 500;

  /*
   * Acting on an answer. "Generate all tickets in batches" (on either question) re-enters the create
   * path for the original request with its routing already decided (the `resume` route, which skips
   * the router) and is not asked about again: named tickets become a ticket-scoped plan, one ticket at
   * a time; "all the tickets" is the existing paged plan, which walks every synced ticket page by page
   * and is the affordable way through thousands of them. "Smaller batches" asks which tickets to do
   * (zyraTicketSelectionPrompt), and the tickets typed in reply run as a ticket-scoped plan of their own.
   */
  private async zyraDecisionForChoice(
    turn: Awaited<ReturnType<LegacyService["beginZyraChatTurn"]>>,
    answer: ZyraResolvedChoice,
    onStage?: ZyraOnStage
  ): Promise<ZyraChatDecision> {
    const { projectId, uid, sessionId, message, userMessageId } = turn;
    const context = (answer.options.context || {}) as Body;
    const { kind } = answer.options;
    const routedSuite = (context.routedSuite as { id?: string; name?: string } | null) ?? null;
    if ((kind === "ticket_scope" || kind === "ticket_selection") && answer.choice.id === "all") {
      const ticketKeys = Array.isArray(context.ticketKeys) ? (context.ticketKeys as unknown[]).map(String) : null;
      return this.buildZyraChatDecision(projectId, uid, sessionId, String(context.originalMessage || message), userMessageId, {
        routedSuite,
        routedCount: ticketKeys
          ? { exhaustive: true, scopeDecided: true, ticketScope: { ticketKeys, perTicket: Number(context.perTicket) || undefined } }
          : // Every ticket, stated explicitly: the original message may never have said "tickets"
          // ("write all test cases"), and the paged plan reads this rather than the wording.
          { exhaustive: true, scopeDecided: true, scope: "all_tickets" }
      }, undefined, onStage);
    }
    // "Just what this request matched" (offered when the scope was unstated): the narrow reading, the
    // plan built from what the search matched — decided, so not asked again.
    if (kind === "ticket_scope" && answer.choice.id === "matched") {
      return this.buildZyraChatDecision(projectId, uid, sessionId, String(context.originalMessage || message), userMessageId, {
        routedSuite,
        routedCount: { exhaustive: context.exhaustive === true, scopeDecided: true, scope: "feature" }
      }, undefined, onStage);
    }
    if (kind === "ticket_scope") return this.zyraTicketSelectionPrompt(projectId, context);
    if (kind === "ticket_selection") {
      const selection = this.zyraParseTicketSelection(message);
      if (selection.oversizedRange) return this.zyraTicketSelectionPrompt(projectId, context, { oversizedRange: selection.oversizedRange });
      const synced = new Set(await this.zyraSyncedTicketKeys(projectId, selection.keys));
      if (!selection.keys.some((key) => synced.has(key))) return this.zyraTicketSelectionPrompt(projectId, context, { unknown: selection.keys });
      // Every typed key goes into the plan, synced or not — the plan names the ones it has to skip
      // (startZyraTicketScopedPlan), so nothing typed is dropped silently.
      const exhaustive = context.exhaustive === true;
      const request = zyraReplyLanguage() === "ru"
        ? ZYRA_RU.selectionRequest(selection.keys.join(", "), exhaustive)
        : `Generate ${exhaustive ? "all possible test cases" : "test cases"} for ${selection.keys.join(", ")}`;
      return this.buildZyraChatDecision(projectId, uid, sessionId, request, userMessageId, {
        routedSuite,
        routedCount: { exhaustive, scopeDecided: true, ticketScope: { ticketKeys: selection.keys, perTicket: Number(context.perTicket) || undefined } }
      }, undefined, onStage);
    }
    // A ticket group from before groups were replaced by typing: its ready-made request, run like any message.
    return this.buildZyraChatDecision(projectId, uid, sessionId, String(answer.choice.message || message), userMessageId, undefined, undefined, onStage);
  }

  /*
   * The tickets a message names: ids (any provider's "KEY-123") and ranges — "KAN-1 to KAN-20",
   * "KAN-1..KAN-20", "KAN-1 - KAN-20", or "KAN-1 to 20" — expanded in number order, deduplicated in
   * the order typed. A range over ZYRA_TICKET_RANGE_MAX is not expanded; it is reported, so the
   * reply can say so instead of quietly generating for part of it.
   */
  private zyraParseTicketSelection(message: string): { keys: string[]; oversizedRange?: { from: string; to: string; size: number } } {
    const keys: string[] = [];
    let oversizedRange: { from: string; to: string; size: number } | undefined;
    const rangeRe = /\b([A-Za-z][A-Za-z0-9]*)-(\d+)\s*(?:\.\.|to|through|thru|–|—|-)\s*(?:([A-Za-z][A-Za-z0-9]*)-)?(\d+)\b/gi;
    const rest = message.replace(rangeRe, (whole, prefix: string, fromText: string, toPrefix: string | undefined, toText: string) => {
      // "KAN-1 - OPS-4" is two tickets, not a range.
      if (toPrefix && toPrefix.toUpperCase() !== prefix.toUpperCase()) return whole;
      const key = prefix.toUpperCase();
      const [low, high] = [Number(fromText), Number(toText)].sort((a, b) => a - b);
      const size = high - low + 1;
      if (size > LegacyService.ZYRA_TICKET_RANGE_MAX) {
        oversizedRange = { from: `${key}-${low}`, to: `${key}-${high}`, size };
        return " ";
      }
      for (let n = low; n <= high; n++) keys.push(`${key}-${n}`);
      return " ";
    });
    keys.push(...this.extractJiraIssueKeys(rest));
    return { keys: [...new Set(keys)], ...(oversizedRange ? { oversizedRange } : {}) };
  }

  /** How long a session claim / resume claim survives without a heartbeat before it counts as dead. */
  private static readonly ZYRA_CLAIM_STALE_MINUTES = 5;
  private static readonly ZYRA_HEARTBEAT_MS = 60_000;
  // Longer than any turn can legitimately run (and than the page's own 15-minute wait), so a turn
  // stuck on an await that never settles stops heartbeating and its claim goes stale on its own,
  // rather than holding the session forever.
  private static readonly ZYRA_HEARTBEAT_MAX_MS = 15 * 60_000;

  /**
   * Keeps a claim's timestamp fresh while its owner is alive. Best-effort: a missed beat costs at
   * most one interval of the staleness window. Returns the stop function; always call it in `finally`.
   */
  private startZyraHeartbeat(sql: string, params: unknown[]): () => void {
    const startedAt = Date.now();
    const timer = setInterval(() => {
      if (Date.now() - startedAt > LegacyService.ZYRA_HEARTBEAT_MAX_MS) {
        clearInterval(timer);
        return;
      }
      this.db.query(sql, params).catch(() => undefined);
    }, LegacyService.ZYRA_HEARTBEAT_MS);
    timer.unref?.();
    return () => clearInterval(timer);
  }

  /** Owner-only release — a no-op when this turn's claim was already superseded. */
  private releaseZyraSessionClaim(sessionId: string, claimToken: string): Promise<unknown> {
    return this.db
      .query("UPDATE zyra_chat_sessions SET processing_since = NULL, processing_token = NULL WHERE id = $1 AND processing_token = $2", [sessionId, claimToken])
      .catch(() => undefined);
  }

  /**
   * The slow part of a turn — routing, generation, applying operations, writing the reply. Always
   * releases the session claim, and, for a background turn, settles the user message's status only
   * AFTER the reply row exists, so a client polling for `sent` never sees it before the answer.
   */
  // Runs the turn inside the session's language (zyra-language-context.ts), so every reply builder
  // below it writes Russian for a Russian session without each one needing the session. Read after
  // beginZyraChatTurn stored this message's language, so it is this turn's.
  private async runZyraChatTurn(
    turn: Awaited<ReturnType<LegacyService["beginZyraChatTurn"]>>,
    recorder: ZyraTurnTraceRecorder
  ): Promise<{ message: Body; session: Body }> {
    const language = await this.zyraSessionLanguage(turn.projectId, turn.sessionId);
    return runInZyraLanguage(language, () => this.runZyraChatTurnInLanguage(turn, recorder));
  }

  private async runZyraChatTurnInLanguage(
    turn: Awaited<ReturnType<LegacyService["beginZyraChatTurn"]>>,
    recorder: ZyraTurnTraceRecorder
  ): Promise<{ message: Body; session: Body }> {
    const background = turn.userMessageStatus === LegacyService.ZYRA_USER_MESSAGE_PROCESSING;
    // One statement for both, so a polling client can never see the settled status without the
    // final trace. The trace is written whatever the status; the status only moves off
    // `processing` (a sync turn's user row was never `processing` to begin with).
    const settleUserMessage = async (status: string, trace: ZyraTurnTrace) => {
      await recorder.drain();
      await this.db.query(
        `UPDATE zyra_chat_messages
         SET trace = $4::jsonb, status = CASE WHEN $5::boolean AND status = $3 THEN $2 ELSE status END
         WHERE id = $1`,
        [turn.userMessageId, status, LegacyService.ZYRA_USER_MESSAGE_PROCESSING, JSON.stringify(trace), background]
      );
    };
    const stopHeartbeat = this.startZyraHeartbeat(
      "UPDATE zyra_chat_sessions SET processing_since = now() WHERE id = $1 AND processing_token = $2",
      [turn.sessionId, turn.claimToken]
    );
    try {
      // A watched turn stages its drafts into the review batch as the model finishes them, and tells the
      // page each time (createZyraLiveBatch). An unwatched one stages the batch whole, as before.
      const live = recorder.live
        ? this.createZyraLiveBatch({
          projectId: turn.projectId,
          userId: turn.uid,
          sessionId: turn.sessionId,
          emit: (event) => recorder.onStage("draft", event, "draft"),
          // Recorded on the turn's own trace (saved and polled), so the batch is found without this
          // tab's event stream — after a conversation switch, a reload, or from another tab.
          onRowCreated: async (reviewRequestId) => recorder.onStage("generating", { reviewRequestId }, "update")
        })
        : undefined;
      let result: Awaited<ReturnType<LegacyService["executeZyraChatTurn"]>>;
      try {
        result = await runWithZyraLiveBatch(live, () => this.executeZyraChatTurn(turn, recorder.onStage));
      } catch (err) {
        if (live) await this.keepZyraLiveBatch(turn, live, null).catch(() => undefined);
        throw err;
      }
      if (live) await this.keepZyraLiveBatch(turn, live, result.message);
      await settleUserMessage("sent", recorder.finish(result.message?.status === "timed_out" ? "timed_out" : undefined));
      return { message: result.message, session: background ? await this.zyraChatSession(turn.projectId, turn.userId, turn.sessionId) : result.session };
    } catch (err) {
      // The reason is deliberately generic: `err` can be anything (a SQL error included), and the
      // trace is shown to the user. The detail still reaches the logs and, for a sync turn, the
      // caller's own HTTP error response.
      await settleUserMessage(LegacyService.ZYRA_USER_MESSAGE_FAILED, recorder.fail("This turn did not complete.")).catch(() => undefined);
      throw err;
    } finally {
      stopHeartbeat();
      // Best-effort: if this fails to run at all (process crash), the heartbeat stops with the
      // process and the staleness window in beginZyraChatTurn is what prevents a permanent lockout.
      await this.releaseZyraSessionClaim(turn.sessionId, turn.claimToken);
    }
  }

  private async executeZyraChatTurn(
    turn: Awaited<ReturnType<LegacyService["beginZyraChatTurn"]>>,
    onStage?: ZyraOnStage
  ): Promise<{ message: Body; session: Body }> {
    const { projectId, userId, uid, sessionId, message, userMessageId, sessionRow } = turn;
    {
      // A paused plan (stopped by the user, or paused after a batch failure) can be picked
      // back up with a plain "continue" — resolved before any other decision-making so it
      // doesn't get treated as a normal analytical question.
      const existingPlan = sessionRow.active_plan as Body | undefined;
      if (!turn.choice && existingPlan?.status === "paused" && this.isZyraResumeIntent(message)) {
        const resumed = await this.resumeZyraChatPlan(projectId, uid, sessionId);
        const lastMessage = resumed.messages[resumed.messages.length - 1];
        return { message: lastMessage, session: resumed };
      }
      // Any other new message supersedes an in-flight or paused plan — the background loop
      // checks the plan id (and, atomically, doneCount) before writing anything about a batch (see
      // continueZyraChatPlan / zyraPlanTransition). This clear takes the same row lock so a batch
      // mid-commit can't race this message and resurrect a plan the user just walked away from.
      if (existingPlan) {
        await this.zyraSupersedePlan(sessionId);
        // The one way a running plan is cancelled besides Stop — recorded so the trace says this
        // message is what ended it, rather than the plan's batches just silently stopping.
        onStage?.("plan:superseded", {
          planStatus: String(existingPlan.status || ""),
          doneCount: Number(existingPlan.doneCount || 0),
          totalCount: Number(existingPlan.totalCount || 0)
        });
      }
      // A genuinely new message means the user has moved on from whatever turn timed out earlier in
      // this session — expire any dangling checkpoint so Continue can no longer resolve to context this
      // message has superseded. Deliberately scoped to 'timed_out' only: a checkpoint a concurrent
      // continueZyraChatMessage call has already claimed (status 'resuming') is left alone so that
      // in-flight resume can still finish and post its own message — see continueZyraChatMessage.
      // A 'resuming' claim whose heartbeat has lapsed has no live resume behind it any more (its
      // process died) — it reads as timed_out (zyraChatSession), so it expires like one.
      await this.db.query(
        `UPDATE zyra_chat_messages SET status = 'expired'
         WHERE session_id = $1
           AND (status = 'timed_out' OR (status = 'resuming' AND resuming_since < now() - interval '${LegacyService.ZYRA_CLAIM_STALE_MINUTES} minutes'))`,
        [sessionId]
      );

      let decision = turn.choice
        ? await this.zyraDecisionForChoice(turn, turn.choice, onStage)
        : await this.buildZyraChatDecision(projectId, uid, sessionId, message, userMessageId, undefined, undefined, onStage, turn.selectedTestcaseIds);
      // Which trace the FINAL decision actually came from — see the reassignment below.
      // buildZyraChatDecision suffixes its trace id with ":confirm-retry" whenever confirmationHint
      // is set (so the retry's own router span never collides with the first attempt's), but only
      // when that retry actually produced the decision being persisted, not when it was exhausted
      // and the original (unsuffixed-trace) decision is what shipped.
      let traceMessageId = userMessageId;
      // Confirmation retry: a turn that answered with zero operations despite the user's message
      // being an unmistakable "yes" to a proposal/offer the immediately preceding turn made is the
      // exact failure shape behind this bug (Basecamp 10231190735 and its recurrences) — the model
      // had a clear confirmation to act on and didn't. This never overrides a model decision that
      // already produced operations; it only re-asks, once, when the model plainly didn't.
      if (!turn.choice && decision.actionType === "answer" && !decision.operations.length && this.zyraIsConfirmation(message)) {
        const lastAssistantRes = await this.db.query(
          `SELECT content, action_type, testcases FROM zyra_chat_messages
           WHERE session_id = $1 AND project_id = $2 AND role = 'assistant'
           ORDER BY created_at DESC LIMIT 1`,
          [sessionId, projectId]
        );
        const pending = lastAssistantRes.rows[0] ? this.zyraPendingConfirmation(lastAssistantRes.rows[0]) : null;
        if (pending) {
          const hint = pending.kind === "proposal"
            ? `the previous turn was routed as '${pending.actionType}' but staged/wrote nothing — it was a PROPOSAL. The user's message you are answering now ("${message.slice(0, 120)}") is the confirmation for it. Emit the '${pending.actionType}' operation(s) for exactly what was proposed.`
            : `the previous turn ended with an offer to act ("${pending.content.slice(0, 300)}"). The user's message you are answering now ("${message.slice(0, 120)}") confirms that offer. Work out exactly what was offered and emit the corresponding operation(s) (create/update/archive/move_to_suite as appropriate).`;
          // A full second pass through context-gathering/routing/generating. Narrated behind its own
          // `retrying` step, so its steps read as attempt 2 of each rather than as unexplained
          // duplicates — and so the trace shows the context the persisted decision actually used,
          // not only the discarded first attempt's.
          onStage?.("retrying", { reason: "confirmation", previousAction: pending.actionType || null });
          const retried = await this.buildZyraChatDecision(projectId, uid, sessionId, message, userMessageId, undefined, hint, onStage, turn.selectedTestcaseIds);
          const fired = retried.operations.length > 0;
          onStage?.("retrying", { fired }, "update");
          const marker = fired ? "confirmation-retry:fired" : "confirmation-retry:exhausted";
          decision = { ...(fired ? retried : decision), reasoningSummary: `[${marker}] ${(fired ? retried : decision).reasoningSummary || ""}`.trim() };
          // Found by review: recordReconciliation used to always point at the FIRST attempt's trace
          // even when the retry is what actually produced the persisted decision — an engineer
          // investigating "why did this banner fire" followed the reconciliation span straight to the
          // wrong (discarded, "answer, 0 operations") router decision instead of the one that shipped.
          if (fired) traceMessageId = `${userMessageId}:confirm-retry`;
        }
      }
      // Only a turn that has operations to apply stages anything — an answer turn never reaches
      // this step, so its trace doesn't claim a staging pass that did nothing.
      if (decision.operations.length) onStage?.("staging", { operationCounts: LegacyService.tallyZyraOperationTypes(decision.operations) });
      // A confirmed archive is applied now rather than staged — but only when THIS message really is
      // the user's confirmation (zyraIsArchiveConfirmation), never on the model's word alone.
      const applied = await this.applyZyraChatOperations(projectId, uid, sessionId, decision.operations, { archiveConfirmed: this.zyraIsArchiveConfirmation(message), live: decision.liveStaged });
      const activity = [
        { actor: "user", title: "Asked Asisten QA", detail: message.slice(0, 320), createdAt: new Date().toISOString() },
        ...applied.activity
      ];
      const testcases = applied.testcases.length ? applied.testcases : decision.testcases;
      // last_completed_plan tracking for a `create` turn now happens inside applyZyraChatOperations
      // (recordZyraPendingReviewRequest, at proposal time) and zyraSaveAttempt (real ids, at actual
      // save time) — a `create` is staged, not written, so `applied.testcases[].id` is always null
      // here and a block like this used to unconditionally overwrite last_completed_plan with
      // `{testcaseIds: [], totalCount: 0}` on every create turn, silently erasing the
      // pendingReviewRequestIds recordZyraPendingReviewRequest had just set moments earlier in the
      // SAME call. See the changelog entry this was fixed alongside.
      onStage?.("finalizing", {
        savedCount: applied.testcases.filter((tc) => !(typeof tc.action === "string" && tc.action.startsWith("proposed-"))).length,
        proposedCount: applied.testcases.filter((tc) => typeof tc.action === "string" && tc.action.startsWith("proposed-")).length
      });
      const synthesizedDecision = await this.synthesizeZyraPostApplyReply(projectId, message, decision, applied);
      const item = await this.insertZyraAssistantMessage({ sessionId, projectId, uid, decision: synthesizedDecision, applied, testcases, activity, traceMessageId });
      const title = this.compactTitle(message);
      await this.db.query(
        "UPDATE zyra_chat_sessions SET title = CASE WHEN title IN ('Zyra chat', 'Asisten QA chat') THEN $3 ELSE title END, updated_at = now() WHERE id = $1 AND project_id = $2",
        [sessionId, projectId, title]
      );
      return { message: item, session: await this.zyraChatSession(projectId, userId, sessionId) };
    }
  }

  /*
   * Shared by sendZyraChatMessage and continueZyraChatMessage — the only two places an assistant
   * turn is ever written. One place means the column list (and the timed_out/resume_checkpoint
   * branch) can't drift between a fresh turn and a resumed one.
   */
  private async insertZyraAssistantMessage(params: {
    sessionId: string;
    projectId: string;
    uid: string;
    decision: ZyraChatDecision;
    applied: ZyraAppliedOperations;
    testcases: Body[];
    activity: Body[];
    // The trace id this turn's router call used (see startZyraTurn/buildZyraChatDecision) — not the
    // id of the assistant row being inserted here, which doesn't exist yet. Optional so callers with
    // no live trace (tracing off, or a path that genuinely has none) simply skip recordReconciliation
    // below rather than needing a dummy value.
    traceMessageId?: string;
    // How many consecutive resume attempts this message's chain has already burned through — 0 for
    // every ordinary sendZyraChatMessage insert (a fresh turn), or priorAttempts+1/0 from
    // processZyraChatResume depending on whether this attempt itself timed out again. See
    // continueZyraChatMessage's ZYRA_RESUME_ATTEMPT_CAP check.
    resumeAttempt?: number;
    // Only for a reply that is NOT the direct answer to a user message in this session (a resumed
    // turn) — an ordinary turn's trace lives on the user message that asked for it.
    trace?: ZyraTurnTrace | null;
  }): Promise<Body> {
    const { sessionId, projectId, uid, decision, applied, testcases, activity, traceMessageId, resumeAttempt, trace } = params;
    const status = decision.timedOut ? "timed_out" : "completed";
    const resumeCheckpoint = decision.timedOut && decision.resumeCheckpoint ? JSON.stringify(decision.resumeCheckpoint) : null;
    const finalReply = this.finalizeZyraChatReply(decision, applied, testcases);
    if (traceMessageId) {
      // Diagnostics for the trace only — categorizes the OUTCOME a viewer would see by inspecting
      // the final persisted reply, rather than re-deriving reconcileZyraReply's own decision logic a
      // second time (which stays the single source of truth, unit-tested in
      // zyra-response-parsing.spec.ts). A mismatch here only makes a debugging aid slightly less
      // precise, never changes what actually gets saved or shown to the user.
      const requested = decision.operations.filter((op) => op.type !== "create_suite").length;
      const appliedCount = applied.testcases.length;
      const proposedCount = applied.testcases.filter((tc) => typeof tc.action === "string" && tc.action.startsWith("proposed-")).length;
      let bannerFired: string | null = null;
      // Recognises the Russian banners too, so a Russian turn's trace records the same outcome.
      if (finalReply.includes("Sorry! Nothing was saved") || finalReply.includes(ZYRA_RU.falseClaimBanner.split("\n")[0])) bannerFired = "false-completion-claim";
      else if (finalReply.includes("⚠️ Nothing was saved.") || finalReply.startsWith("⚠️ Ничего не сохранено.")) bannerFired = "zero-applied";
      else if (/were drafted for review\.?$/m.test(finalReply.split("\n")[0] || "") || (finalReply.split("\n")[0] || "").includes("Подготовлено для проверки операций с тест-кейсами")) bannerFired = "partial-application";
      await recordReconciliation(
        { messageId: traceMessageId, sessionId, projectId, userId: uid },
        {
          bannerFired,
          reason: bannerFired ? `${bannerFired} — ${appliedCount} of ${requested} applied, ${proposedCount} proposed` : "reply passed through unmodified",
          requested,
          appliedCount,
          proposedCount,
          reply: finalReply
        }
      );
    }
    const assistant = await this.db.query(
      `INSERT INTO zyra_chat_messages
       (session_id, project_id, user_id, role, content, reasoning_summary, action_type, status, testcases, activity, review_request_id, resume_checkpoint, resume_attempt, context_refs, trace, options)
       VALUES ($1,$2,$3,'assistant',$4,$5,$6,$7,$8::jsonb,$9::jsonb,$10,$11::jsonb,$12,$13::jsonb,$14::jsonb,$15::jsonb)
       RETURNING id, session_id, project_id, user_id, role, content, reasoning_summary, action_type, status, testcases, activity, created_at, review_request_id, resume_attempt, trace, options`,
      [
        sessionId,
        projectId,
        uid,
        finalReply,
        decision.reasoningSummary,
        decision.actionType,
        status,
        JSON.stringify(testcases),
        JSON.stringify(activity),
        applied.reviewRequestId || null,
        resumeCheckpoint,
        resumeAttempt || 0,
        // Read back by the next turn in this session (zyraPriorTurnContextRefs) — never returned to
        // the frontend, same as resume_checkpoint.
        decision.contextRefs ? JSON.stringify(decision.contextRefs) : null,
        trace ? JSON.stringify(trace) : null,
        decision.options ? JSON.stringify(decision.options) : null
      ]
    );
    const item = toCamel(assistant.rows[0]);
    item.testcases = normalizeJsonArray(assistant.rows[0].testcases);
    item.activity = normalizeJsonArray(assistant.rows[0].activity);
    item.options = LegacyService.zyraPublicOptions(assistant.rows[0].options);
    return item;
  }

  /** How many consecutive timeouts/failures a single resume chain tolerates before Continue stops
   *  offering the identical-size retry and requires an explicit narrowed batch instead. */
  private static readonly ZYRA_RESUME_ATTEMPT_CAP = 2;

  /*
   * Picks a timed-out turn back up. Basecamp-reported symptom: the provider stalled, the request
   * held open with no reply and no error, indistinguishable from "Zyra doesn't respond" (see
   * ZYRA_ROUTER_TIMEOUT_MS/zyraGenerateTimeoutMs). This is what the chat's Continue button calls.
   *
   * Fire-and-forget, NOT synchronous: a resume can legitimately run for minutes (the same budget
   * the original attempt had), and holding this HTTP request open for that long is exactly what
   * made the "Resuming…" button look hung with zero feedback (Basecamp: misleading UX, not a
   * bug in the generation itself). This claims the row, kicks off the real work in the
   * background via processZyraChatResume, and returns immediately — the frontend polls
   * getZyraChatSession (and optionally watches the turnId's SSE progress stream) for the result.
   *
   * Race safety: the UPDATE ... WHERE status = 'timed_out' below is the only thing that decides who
   * gets to resume a given checkpoint. It is a single atomic statement, so a double-click or two
   * browser tabs hitting this at once can only have one request see rowCount 1 — the other sees 0 and
   * is treated as "already resumed" rather than erroring, which is the correct answer for a UI action
   * a user might reasonably fire twice. sendZyraChatMessage separately expires a checkpoint the moment
   * the user sends a new message, so Continue can never resolve to a turn the conversation has since
   * moved past.
   */
  async continueZyraChatMessage(
    projectId: string,
    userId: string | null | undefined,
    sessionId: string,
    messageId: string,
    onStage?: ZyraOnStage,
    onSettled?: (result: { ok: true; payload: unknown } | { ok: false; message: string }) => void,
    narrow?: boolean
  ): Promise<{ session: Body; accepted: boolean }> {
    const uid = this.requireUser(userId);
    await this.requireProjectAccess(uid, projectId);
    if (!isUuid(sessionId) || !isUuid(messageId)) throw new NotFoundException({ error: "Asisten QA chat message not found" });

    const current = await this.db.query<{ resume_attempt: number }>(
      "SELECT resume_attempt FROM zyra_chat_messages WHERE id = $1 AND session_id = $2 AND project_id = $3",
      [messageId, sessionId, projectId]
    );
    if (!current.rows[0]) throw new NotFoundException({ error: "Asisten QA chat message not found" });
    const priorAttempts = Number(current.rows[0].resume_attempt) || 0;
    // Defensive server-side re-check: the frontend hides the plain Continue button once the cap is
    // hit, but a stale tab or a direct API call must not be able to bypass it — same "never trust
    // the client alone" stance as the testcaseRange allow-list.
    if (priorAttempts >= LegacyService.ZYRA_RESUME_ATTEMPT_CAP && !narrow) {
      throw new BadRequestException({
        error: "This turn has timed out repeatedly — try a smaller batch instead of the same size again.",
        code: "zyra_resume_cap_exceeded"
      });
    }

    const claim = await this.db.query(
      // Also reclaims a 'resuming' row whose heartbeat has lapsed: its resume died with its process
      // (zyraChatSession already shows it as timed_out, with Continue), so nothing live owns it.
      `UPDATE zyra_chat_messages SET status = 'resuming', resuming_since = now()
       WHERE id = $1 AND session_id = $2 AND project_id = $3
         AND (status = 'timed_out' OR (status = 'resuming' AND resuming_since < now() - interval '${LegacyService.ZYRA_CLAIM_STALE_MINUTES} minutes'))
       RETURNING resume_checkpoint`,
      [messageId, sessionId, projectId]
    );
    if (!claim.rows[0]) {
      // Not (or no longer) claimable: already resumed by an earlier click, currently being resumed by
      // a concurrent one, expired by a newer message, or never existed. None of these are errors the
      // user caused right now — hand back the current session so the UI just reflects reality.
      return { session: await this.zyraChatSession(projectId, userId, sessionId), accepted: false };
    }

    const checkpoint = (claim.rows[0].resume_checkpoint || {}) as Partial<ZyraResumeCheckpoint>;
    const resumeMessage = String(checkpoint.message || "");
    if (!resumeMessage) {
      // A checkpoint with no message text is unusable — revert rather than strand it in 'resuming'.
      await this.db.query("UPDATE zyra_chat_messages SET status = 'timed_out' WHERE id = $1 AND status = 'resuming'", [messageId]);
      throw new BadRequestException({ error: "This turn has no context to resume from — send a new message instead." });
    }
    if (narrow) {
      checkpoint.routedCount = { requestedCount: LegacyService.ZYRA_RETRY_BATCH, exhaustive: false };
    }

    void this.processZyraChatResume(projectId, uid, userId, sessionId, messageId, checkpoint, priorAttempts, onStage, onSettled)
      .catch(() => undefined);
    return { session: await this.zyraChatSession(projectId, userId, sessionId), accepted: true };
  }

  /**
   * The actual resume work, detached from continueZyraChatMessage's HTTP request — see that
   * method's doc comment for why. Identical logic to what continueZyraChatMessage used to run
   * inline, plus threading onStage through for SSE narration and tracking resume_attempt so
   * repeated failures can eventually be capped.
   */
  // Same as runZyraChatTurn: a resumed turn writes in the session's language.
  private async processZyraChatResume(
    projectId: string,
    uid: string,
    userId: string | null | undefined,
    sessionId: string,
    messageId: string,
    checkpoint: Partial<ZyraResumeCheckpoint>,
    priorAttempts: number,
    onStage?: ZyraOnStage,
    onSettled?: (result: { ok: true; payload: unknown } | { ok: false; message: string }) => void
  ): Promise<void> {
    const language = await this.zyraSessionLanguage(projectId, sessionId);
    return runInZyraLanguage(language, () =>
      this.processZyraChatResumeInLanguage(projectId, uid, userId, sessionId, messageId, checkpoint, priorAttempts, onStage, onSettled)
    );
  }

  private async processZyraChatResumeInLanguage(
    projectId: string,
    uid: string,
    userId: string | null | undefined,
    sessionId: string,
    messageId: string,
    checkpoint: Partial<ZyraResumeCheckpoint>,
    priorAttempts: number,
    onStage?: ZyraOnStage,
    onSettled?: (result: { ok: true; payload: unknown } | { ok: false; message: string }) => void
  ): Promise<void> {
    const resumeMessage = String(checkpoint.message || "");
    const checkpointUserMessageId = String(checkpoint.userMessageId || "") || undefined;
    // This attempt's trace is written live onto the message being resumed (the one row that exists
    // throughout, and the one a reload mid-resume renders), then moved onto the new reply on success.
    // Guarded on 'resuming' so a write can never land after this attempt has already settled.
    const recorder = new ZyraTurnTraceRecorder(onStage);
    recorder.attach((trace) =>
      this.db.query("UPDATE zyra_chat_messages SET trace = $2::jsonb WHERE id = $1 AND status = 'resuming'", [messageId, JSON.stringify(trace)])
    );
    const stage = recorder.onStage;
    stage("resuming", {
      attempt: priorAttempts + 1,
      fromStage: checkpoint.stage || null,
      requestedCount: typeof checkpoint.routedCount?.requestedCount === "number" ? checkpoint.routedCount.requestedCount : null
    });
    const stopHeartbeat = this.startZyraHeartbeat(
      "UPDATE zyra_chat_messages SET resuming_since = now() WHERE id = $1 AND status = 'resuming'",
      [messageId]
    );
    try {
      const decision = checkpoint.stage === "generate"
        ? await this.buildZyraChatDecision(projectId, uid, sessionId, resumeMessage, checkpointUserMessageId, {
          routedSuite: checkpoint.routedSuite ?? null,
          routedCount: checkpoint.routedCount ?? {}
        }, undefined, stage)
        : await this.buildZyraChatDecision(projectId, uid, sessionId, resumeMessage, checkpointUserMessageId, undefined, undefined, stage);
      // Same two stages sendZyraChatMessage narrates, mirrored here so a resumed turn's backlog has
      // the identical shape as a fresh one — see the "unify both flows" design.
      if (decision.operations.length) stage("staging", { operationCounts: LegacyService.tallyZyraOperationTypes(decision.operations) });
      const applied = await this.applyZyraChatOperations(projectId, uid, sessionId, decision.operations, { live: decision.liveStaged });
      const activity = [
        { actor: "user", title: "Continued after timeout", detail: resumeMessage.slice(0, 320), createdAt: new Date().toISOString() },
        ...applied.activity
      ];
      const testcases = applied.testcases.length ? applied.testcases : decision.testcases;
      if (decision.actionType === "create" && applied.testcases.length) {
        const ids = applied.testcases.map((tc) => tc.id).filter(Boolean);
        await this.db.query(
          "UPDATE zyra_chat_sessions SET last_completed_plan = $2::jsonb WHERE id = $1",
          [sessionId, JSON.stringify({ testcaseIds: ids, totalCount: ids.length })]
        );
      }
      stage("finalizing", {
        savedCount: applied.testcases.filter((tc) => !(typeof tc.action === "string" && tc.action.startsWith("proposed-"))).length,
        proposedCount: applied.testcases.filter((tc) => typeof tc.action === "string" && tc.action.startsWith("proposed-")).length
      });
      const synthesizedDecision = await this.synthesizeZyraPostApplyReply(projectId, resumeMessage, decision, applied);
      const trace = recorder.finish(decision.timedOut ? "timed_out" : undefined);
      await recorder.drain();
      // A fresh timeout on THIS attempt (decision.timedOut) chains the streak forward on the new
      // row; a genuine completion resets it to 0 — see insertZyraAssistantMessage's resumeAttempt
      // param and the "cap is per-chain" note on continueZyraChatMessage.
      const nextResumeAttempt = decision.timedOut ? priorAttempts + 1 : 0;
      const item = await this.insertZyraAssistantMessage({
        sessionId, projectId, uid, decision: synthesizedDecision, applied, testcases, activity,
        traceMessageId: checkpointUserMessageId, resumeAttempt: nextResumeAttempt, trace
      });
      // Terminal — this checkpoint has now produced its follow-up message and cannot be resumed
      // again. A fresh timeout (decision.timedOut again) instead lands on the NEW message's own
      // resume_checkpoint, so Continue keeps working across repeated timeouts. Its live trace is
      // cleared now the new reply carries it, so the original message reads as its first attempt again.
      await this.db.query("UPDATE zyra_chat_messages SET status = 'resumed', trace = NULL WHERE id = $1 AND status = 'resuming'", [messageId]);
      onSettled?.({ ok: true, payload: { message: item, session: await this.zyraChatSession(projectId, userId, sessionId) } });
    } catch {
      // Anything that throws here (not a timeout — those are caught inside buildZyraChatDecision and
      // returned as another timed-out decision, not thrown) leaves this checkpoint resumable again
      // rather than stranding it in 'resuming' forever. Still counts toward the cap: the user's
      // experience (clicked Continue, still failed, offered Continue again) is the same either way.
      // The failed attempt's trace stays on the message, next to the Continue it offers again.
      const trace = recorder.fail("This resume did not complete.");
      await recorder.drain();
      await this.db.query(
        "UPDATE zyra_chat_messages SET status = 'timed_out', resume_attempt = $2, trace = $3::jsonb WHERE id = $1 AND status = 'resuming'",
        [messageId, priorAttempts + 1, JSON.stringify(trace)]
      ).catch(() => undefined);
      onSettled?.({ ok: false, message: "This turn did not complete." });
    } finally {
      stopHeartbeat();
    }
  }

  // Lets the user cut short a batched "all possible cases" plan. A batch already in flight
  // when this is called can't be aborted mid-request — it still finishes and posts its own
  // message — but continueZyraChatPlan checks active_plan's status before starting the next
  // batch (see that method's own comment — this used to only be true in wording, not in code).
  // This pauses (rather than discards) the plan, preserving remainingScenarios/doneCount so
  // resumeZyraChatPlan — or just typing "continue" — can pick it back up later.
  async stopZyraChatPlan(projectId: string, userId: string | null | undefined, sessionId: string) {
    const uid = this.requireUser(userId);
    await this.requireProjectAccess(uid, projectId);
    if (!isUuid(sessionId)) throw new NotFoundException({ error: "Asisten QA chat session not found" });
    // Unlocked read is a fast-path check only ("is there anything to stop at all") — the actual
    // pause, if any, is decided and applied under the row lock in zyraPlanTransition below, the
    // same guard continueZyraChatPlan's own batch commits use, so a Stop click landing the same
    // moment a batch is mid-commit can't race it (see zyraPlanTransition's own comment).
    const sessionRes = await this.db.query("SELECT active_plan, language FROM zyra_chat_sessions WHERE id = $1 AND project_id = $2 AND deleted_at IS NULL", [sessionId, projectId]);
    if (!sessionRes.rows[0]) throw new NotFoundException({ error: "Asisten QA chat session not found" });
    // Stop/Resume are clicks, not turns, so no language context is set around them — the plan
    // message they post reads the session's language directly.
    const sessionLanguage = LegacyService.zyraStoredLanguage(sessionRes.rows[0].language);
    const plan = sessionRes.rows[0].active_plan as Body | undefined;
    if (plan && plan.status !== "paused") {
      await this.zyraPlanTransition(sessionId, String(plan.planId || ""), null, async (client, current) => {
        // Report progress from the LOCKED read, not the fast-path one above — a batch may have
        // just committed doneCount forward between the two.
        // Covered scenarios, and the real queue length — retried scenarios make totalCount - doneCount wrong.
        const doneCount = LegacyService.zyraPlanCovered(current);
        const totalCount = Number(current.totalCount || 0);
        const remainingCount = normalizeJsonArray(current.remainingScenarios).length;
        await client.query(
          "UPDATE zyra_chat_sessions SET active_plan = $2::jsonb WHERE id = $1",
          [sessionId, JSON.stringify({ ...current, status: "paused" })]
        );
        await this.postZyraPlanMessage(
          client,
          projectId,
          sessionId,
          uid,
          sessionLanguage === "ru"
            ? ZYRA_RU.planStopped(doneCount, totalCount, remainingCount)
            : `Stopped at your request — ${doneCount}/${totalCount} scenarios covered. Say "continue" any time and I'll pick back up with the remaining ${remainingCount}.`,
          [],
          [],
          "answer",
          LegacyService.zyraSingleStepTrace("plan:stop", { doneCount, totalCount, remainingCount })
        );
      });
    }
    return this.zyraChatSession(projectId, userId, sessionId);
  }

  private isZyraResumeIntent(message: string): boolean {
    return /\b(continue|resume|keep going|carry on|go ahead|proceed|pick up where)\b/i.test(message) || ZYRA_RU_RESUME.test(foldRu(message));
  }

  // Reactivates a paused plan under a fresh planId (so any stale in-flight batch from before
  // the pause can never collide with the resumed loop) and hands it back to
  // continueZyraChatPlan. No-ops quietly if there's nothing paused to resume.
  async resumeZyraChatPlan(projectId: string, userId: string | null | undefined, sessionId: string) {
    const uid = this.requireUser(userId);
    await this.requireProjectAccess(uid, projectId);
    if (!isUuid(sessionId)) throw new NotFoundException({ error: "Asisten QA chat session not found" });
    // Fast-path check only, same reasoning as stopZyraChatPlan — the actual reactivation is decided
    // and applied under the row lock below.
    const sessionRes = await this.db.query("SELECT active_plan, language FROM zyra_chat_sessions WHERE id = $1 AND project_id = $2 AND deleted_at IS NULL", [sessionId, projectId]);
    if (!sessionRes.rows[0]) throw new NotFoundException({ error: "Asisten QA chat session not found" });
    // Stop/Resume are clicks, not turns, so no language context is set around them — the plan
    // message they post reads the session's language directly.
    const sessionLanguage = LegacyService.zyraStoredLanguage(sessionRes.rows[0].language);
    const plan = sessionRes.rows[0].active_plan as Body | undefined;
    const remainingScenarios = normalizeJsonArray(plan?.remainingScenarios).map(String);
    // A paged plan paused while planning its next ticket page has an empty queue but is still resumable.
    if (!plan || plan.status !== "paused" || (!remainingScenarios.length && !plan.ticketsHasMore)) {
      return this.zyraChatSession(projectId, userId, sessionId);
    }
    const planId = randomUUID();
    // Two triggers can race to resume the SAME paused plan — an explicit click here, and a server
    // restart's resumeInterruptedZyraChatPlans — hence the lock: only one can win the planId change,
    // and a loser sees `resumed` false below and posts nothing / launches nothing.
    let doneCount = 0;
    let totalCount = 0;
    let scenariosRemaining = 0;
    const resumed = await this.zyraPlanTransition(sessionId, String(plan.planId || ""), null, async (client, current) => {
      doneCount = LegacyService.zyraPlanCovered(current);
      totalCount = Number(current.totalCount || 0);
      scenariosRemaining = normalizeJsonArray(current.remainingScenarios).length;
      if (current.status !== "paused" || (!scenariosRemaining && !current.ticketsHasMore)) throw new Error("ZYRA_PLAN_NOT_PAUSED");
      await client.query(
        "UPDATE zyra_chat_sessions SET active_plan = $2::jsonb, updated_at = now() WHERE id = $1",
        [sessionId, JSON.stringify({ ...current, planId, status: "running" })]
      );
      await this.postZyraPlanMessage(
        client,
        projectId,
        sessionId,
        uid,
        sessionLanguage === "ru"
          ? ZYRA_RU.planResuming(doneCount, totalCount, scenariosRemaining)
          : `Resuming — ${doneCount}/${totalCount} scenarios covered so far, continuing with the remaining ${scenariosRemaining}.`,
        [],
        [],
        "answer",
        LegacyService.zyraSingleStepTrace("plan:resume", { doneCount, totalCount, remainingCount: scenariosRemaining })
      );
    }).catch((err) => {
      // Thrown deliberately above when the LOCKED read shows the plan is no longer resumable
      // (already resumed by the other trigger, or drained) — not a real failure, just "someone else
      // already handled this," which is exactly what a losing racer should observe.
      if (err instanceof Error && err.message === "ZYRA_PLAN_NOT_PAUSED") return false;
      throw err;
    });
    if (resumed) void this.continueZyraChatPlan(projectId, uid, sessionId, planId).catch(() => undefined);
    return this.zyraChatSession(projectId, userId, sessionId);
  }

  /**
   * The accuracy-critical branch for the live progress backlog: a capability-gated step (knowledge
   * base, bugs) must never report `items`/`count` when the capability is OFF, even though the raw
   * data was already fetched — reporting what was gathered regardless of the gate is exactly the
   * "claims don't match what was actually used" failure this feature exists to prevent. Pulled out
   * as its own pure function specifically so this branch has direct unit coverage, independent of
   * buildZyraChatDecision's much larger surface.
   */
  private static zyraGatedBacklogMeta(enabled: boolean, items: Array<Record<string, unknown>>, disabledReason: string): Record<string, unknown> {
    return enabled ? { items, count: items.length } : { skipped: true, reason: disabledReason };
  }

  /**
   * Stands in for RagRetrievalService.retrieveWithDiagnostics when knowledge-base access is OFF, so
   * the retrieval is never started (no FTS query, no embeddings call on the user's message) while the
   * trace still records why nothing was retrieved, rather than looking like an empty search.
   */
  private static zyraKnowledgeDisabledRetrieval(): Awaited<ReturnType<RagRetrievalService["retrieveWithDiagnostics"]>> {
    return { items: [], semanticSearchRan: false, reason: "Knowledge base access is disabled for Asisten QA in this project.", topScore: null, confidence: "none" };
  }

  /**
   * The four context steps, from exactly what was gathered and handed on — shared by a chat turn
   * and a background plan batch so the two can't drift in what they claim was read.
   */
  private static emitZyraContextSteps(
    onStage: ZyraOnStage | undefined,
    capabilities: ZyraCapabilities,
    gathered: {
      knowledge: Array<{ title: string }>;
      jira: Array<{ key: string; summary: string }>;
      existingTestcases: Array<{ externalId?: unknown; title?: unknown }>;
      bugs: Array<{ id?: unknown; title?: unknown }>;
      manualRequirements?: Array<{ key: string; title: string }>;
      qaAssessment?: boolean;
      recentCycles?: Array<{ key: string; title: string }>;
      releaseChecklist?: boolean;
    }
  ): void {
    if (!onStage) return;
    const kbOff = "Knowledge base access is off for this project";
    onStage("context:knowledge", LegacyService.zyraGatedBacklogMeta(capabilities.knowledgeBase, gathered.knowledge.map((k) => ({ title: k.title })), kbOff));
    onStage("context:jira", { items: gathered.jira.map((j) => ({ key: j.key, summary: j.summary })), count: gathered.jira.length });
    onStage("context:testcases", { items: gathered.existingTestcases.map((tc) => ({ externalId: tc.externalId, title: tc.title })), count: gathered.existingTestcases.length });
    onStage("context:bugs", LegacyService.zyraGatedBacklogMeta(capabilities.knowledgeBase, gathered.bugs.map((b) => ({ id: b.id, title: b.title })), kbOff));
    if (gathered.manualRequirements !== undefined) {
      onStage(
        "context:requirements",
        LegacyService.zyraGatedBacklogMeta(
          capabilities.manualRequirements,
          gathered.manualRequirements.map((r) => ({ key: r.key, title: r.title })),
          "Manual requirements access is off for this project"
        )
      );
    }
    if (gathered.qaAssessment !== undefined) {
      onStage(
        "context:qa_assessment",
        LegacyService.zyraGatedBacklogMeta(
          capabilities.qaAssessment,
          gathered.qaAssessment ? [{ key: "QA", title: "QA Assessment loaded" }] : [],
          "QA Assessment access is off for this project"
        )
      );
    }
    if (gathered.recentCycles !== undefined) {
      onStage("context:cycles", {
        items: gathered.recentCycles.map((c) => ({ key: c.key, title: c.title })),
        count: gathered.recentCycles.length
      });
    }
    if (gathered.releaseChecklist !== undefined) {
      onStage(
        "context:release",
        LegacyService.zyraGatedBacklogMeta(
          capabilities.releaseReadiness,
          gathered.releaseChecklist ? [{ key: "REL", title: "Release readiness & document checklist loaded" }] : [],
          "Release readiness & document checklist access is off for this project"
        )
      );
    }
  }

  /** How many drafts a generation call actually returned — read off its create operations. */
  private static zyraDraftedCount(decision: ZyraChatDecision): number {
    return decision.operations.filter((op) => op.type === "create").length;
  }

  /** The whole trace of a request that is one step (Stop / Resume on a plan) — still recorded, not invented. */
  private static zyraSingleStepTrace(stage: string, meta: Record<string, unknown>): ZyraTurnTrace {
    const recorder = new ZyraTurnTraceRecorder();
    recorder.onStage(stage, meta);
    return recorder.finish();
  }

  /** Counts by `type` for the live progress backlog's "staging" step — e.g. `{ create: 5 }`. */
  private static tallyZyraOperationTypes(operations: Array<{ type: string }>): Record<string, number> {
    const counts: Record<string, number> = {};
    for (const op of operations) counts[op.type] = (counts[op.type] || 0) + 1;
    return counts;
  }

  /**
   * The `knowledge` array can carry the same document twice — once from an explicit folder-name
   * match, once from RAG/recency (`[...folderKnowledge, ...(ragKnowledge.length ? ragKnowledge :
   * knowledgeFallback)]`, no dedup) — so the live progress backlog's "Knowledge Base" step would
   * otherwise list one document twice. Keyed on the citation's real source id when present
   * (title alone is not guaranteed unique — two docs can share a name), falling back to title.
   */
  private static dedupeZyraKnowledgeItems<T extends { title: string; citation?: { sourceId?: string } }>(items: T[]): T[] {
    const seen = new Set<string>();
    const out: T[] = [];
    for (const item of items) {
      const key = item.citation?.sourceId || item.title;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(item);
    }
    return out;
  }

  // One AI call understands the request, then the system executes it. There is deliberately no
  // keyword router in front of the model: a regex table cannot tell "start generating" from
  // "generate", or know that "save it" means create-these when the cases were never written and
  // move-these when they were. What the model gets instead of a keyword hint is *state* — which
  // of its own previous turns actually persisted testcases (see zyraTranscript) — and what the
  // system does with the answer is validated, capability-gated, and reconciled against reality
  // (applyZyraChatOperations, reconcileZyraReply). The model decides; it never writes.
  //
  // A thin wrapper so the sources the turn resolved ride out on EVERY decision it returns — answer,
  // create, degraded, timed out — without touching each of decideZyraChatTurn's many return sites.
  private async buildZyraChatDecision(
    projectId: string,
    userId: string,
    sessionId: string,
    message: string,
    userMessageId?: string,
    resume?: { routedSuite: { id?: string; name?: string } | null; routedCount: ZyraRoutedCount },
    confirmationHint?: string,
    onStage?: ZyraOnStage,
    selectedTestcaseIds?: string[]
  ): Promise<ZyraChatDecision> {
    const turn: { contextRefs?: ZyraTurnContextRefs } = {};
    const decision = await this.decideZyraChatTurn(projectId, userId, sessionId, message, userMessageId, resume, confirmationHint, onStage, turn, selectedTestcaseIds);
    return turn.contextRefs ? { ...decision, contextRefs: turn.contextRefs } : decision;
  }

  private async decideZyraChatTurn(
    projectId: string,
    userId: string,
    sessionId: string,
    message: string,
    userMessageId?: string,
    // Set only by continueZyraChatMessage, when the router already resolved this turn to a create
    // before the drafting call timed out. Its presence skips the router call entirely — that is the
    // whole point of resuming rather than restarting: the routing decision the user already waited
    // for is not repeated.
    resume?: { routedSuite: { id?: string; name?: string } | null; routedCount: ZyraRoutedCount },
    // Set only by sendZyraChatMessage's confirmation retry: a single extra call made when a turn
    // routed `answer` with zero operations despite the transcript showing a clear, just-confirmed
    // PROPOSAL or OFFER from the immediately preceding assistant turn (see zyraPendingConfirmation).
    // Injected as one more system-prompt line rather than a new code path, so the model — not a
    // keyword matcher — still decides what to actually emit; this only tells it plainly that this
    // specific turn already had its confirmation and should stop describing the action and do it.
    confirmationHint?: string,
    // Optional progress narration (see ZyraOnStage) — undefined for every caller that doesn't pass
    // one, which is every caller except sendZyraChatMessage's turnId-bearing path.
    onStage?: ZyraOnStage,
    // Filled in once this turn's sources are resolved — see buildZyraChatDecision.
    turn: { contextRefs?: ZyraTurnContextRefs } = {},
    selectedTestcaseIds?: string[]
  ): Promise<ZyraChatDecision> {
    // No onStage call here — the old single "context" announcement fired before any gathering even
    // started, and provably said nothing about what was actually found. See the granular
    // context:knowledge/jira/testcases/bugs calls below, once capabilities are known.
    // Computed here, before context-gathering, purely so the retrieval-time query-embedding call
    // below can attach to the SAME trace startZyraTurn opens later (once gathered context exists —
    // see that call's own comment for why the turn itself still opens down there, unchanged). Same
    // deterministic-seed value either way; only the moment it's computed moved earlier.
    const traceMessageId = userMessageId || `${sessionId}:${Date.now()}`;
    const zyraTurnTraceSeed = confirmationHint ? `${traceMessageId}:confirm-retry` : traceMessageId;
    const jiraKeyResolution = await this.resolveJiraIssueKeysDetailed(projectId, message);
    // Only the keys THIS message names; merged with the previous turn's below (see turnSources).
    const ownJiraKeys = jiraKeyResolution.keys;
    // Read before gathering, not after: with knowledge-base access OFF, no knowledge-base or bug
    // lookup may run at all — not the recency snapshot, not the folder match, not the semantic
    // search (which also spends an embeddings call on the user's message). This used to be read
    // only after all four had already run, and their results were merely hidden from the prompt.
    const zyraAgentSettings = await this.zyraAgentSettings(projectId);
    const capabilities = this.normalizeZyraCapabilities(zyraAgentSettings.capabilities);
    const kbEnabled = capabilities.knowledgeBase;
    const [history, knowledgeFallback, ragDiagnostics, folderKnowledge, ticketKnowledge, existingTestcases, allocation, projectSnapshot, ownJira, lastCompletedPlanRes, ownBugs, pendingCreateBatches, carriedSources] = await Promise.all([
      this.db.query(
        `SELECT role, content, reasoning_summary, action_type, testcases
         FROM zyra_chat_messages
         WHERE session_id = $1 AND project_id = $2
         ORDER BY created_at DESC
         LIMIT 12`,
        [sessionId, projectId]
      ),
      kbEnabled ? this.knowledgeSnapshot(projectId) : Promise.resolve([]),
      // Semantic (embeddings) retrieval, run in parallel with the always-cheap recency
      // fallback above so a project with nothing embedded yet (or an Anthropic-only key)
      // pays no extra latency — retrieveKnowledgeContext never throws, resolves to [] on
      // any failure.
      // retrieveWithDiagnostics rather than retrieveKnowledgeContext: the plain call returns [] for
      // every failure mode, so "no embeddings key" and "nothing relevant" are indistinguishable —
      // which is how the vector half of this search stayed off in production unnoticed.
      kbEnabled
        ? this.ragRetrieval.retrieveWithDiagnostics(projectId, message, { traceSeed: zyraTurnTraceSeed, charBudget: RAG_GENERATION_CHAR_BUDGET })
        : Promise.resolve(LegacyService.zyraKnowledgeDisabledRetrieval()),
      // Direct folder-name lookup — recency/embeddings never match on a folder's name alone
      // (e.g. "knowledge base 'EAD-11215' folder"), only on document content.
      kbEnabled ? this.knowledgeFolderSnapshot(projectId, message, ownJiraKeys) : Promise.resolve([]),
      // Every ticket the message names, by its synced document — for any provider, not only Jira.
      kbEnabled ? this.knowledgeTicketSnapshot(projectId, message) : Promise.resolve([]),
      this.existingTestcaseSnapshot(projectId, message, ""),
      this.zyraAiAllocation(projectId),
      this.zyraChatProjectSnapshot(projectId),
      // Relevance-matched, not just explicitly-named: a request that never types an issue key still
      // needs the tickets it is about (see relevantJiraSnapshot).
      this.relevantJiraSnapshot(projectId, message, ownJiraKeys),
      this.db.query("SELECT last_completed_plan FROM zyra_chat_sessions WHERE id = $1", [sessionId]).catch(() => ({ rows: [] as Body[] })),
      // TestPilot's own bug tracker (separate from Jira) — relevance-matched, same principle as
      // relevantJiraSnapshot: an unrelated bug in the citation list is worse than none. Gated by the
      // same knowledge-base capability — bugs count as "project knowledge", not a separate setting.
      kbEnabled ? this.bugsSnapshot(projectId, message) : Promise.resolve([]),
      // Still-unsaved create batch(es) from earlier in this session — see zyraPendingCreateBatches.
      // Told to the model alongside lastCompletedPlanCount below so "Most recently generated batch"
      // covers both what was actually saved and what is only staged, instead of only ever the former.
      this.zyraPendingCreateBatches(projectId, sessionId),
      // What the previous turn resolved, re-fetched by reference — see ZyraTurnContextRefs.
      this.zyraPriorTurnContextRefs(projectId, sessionId).then((refs) => this.zyraResolveContextRefs(projectId, refs, kbEnabled))
    ]);
    const ragKnowledge = ragDiagnostics.items;
    // Named outright (a folder, a ticket key), so never scored and never displaced by search ranking.
    const explicitKnowledge = LegacyService.dedupeZyraKnowledgeItems([...folderKnowledge, ...ticketKnowledge]);
    // A broad request is also shown the project's tickets — see knowledgeTicketCatalogue.
    const broadTickets = kbEnabled && LegacyService.zyraIsBroadRequest(explicitKnowledge.length, ragDiagnostics.confidence)
      ? await this.knowledgeTicketCatalogue(projectId, message)
      : [];
    // Every lookup above is keyed on this message alone, so a follow-up that names nothing ("yes",
    // "generate them") resolves nothing — and the ticket the previous turn identified is then absent
    // from the generation prompt, and every draft citing it loses that citation in
    // sanitizeZyraSourceRefs. Merging the previous turn's sources carries the subject forward; with
    // nothing carried, turnSources is exactly this message's own.
    // A folder-name match is explicit and deliberate ("the EAD-11215 folder") — never scored by
    // similarity, so it counts as strong grounding on its own regardless of what RAG found. A
    // recency-fallback document (used only when nothing relevant was found) is not a relevance match
    // at all, so it is neither part of turnSources nor carried to the next turn, and correctly
    // inherits "none"/"weak" from ragDiagnostics.confidence rather than being treated as if it were.
    const turnSources = LegacyService.mergeZyraTurnSources(
      {
        jiraIssueKeys: ownJiraKeys,
        jira: ownJira,
        // Deduplicated so a ticket both named (or catalogued) and found by search is shown once,
        // with the search's fuller passage.
        knowledge: LegacyService.dedupeZyraKnowledgeItems([...explicitKnowledge, ...ragKnowledge, ...broadTickets]),
        knowledgeConfidence: explicitKnowledge.length > 0 ? "strong" : ragDiagnostics.confidence,
        bugs: ownBugs
      },
      carriedSources
    );
    turn.contextRefs = LegacyService.zyraContextRefsFor(turnSources);
    const mentionedJiraKeys = turnSources.jiraIssueKeys;
    const mentionedJira = turnSources.jira;
    const bugs = turnSources.bugs;
    const knowledgeConfidence: RagRetrievalConfidence = turnSources.knowledgeConfidence;
    const usedRecencyFallback = !ragKnowledge.length && turnSources.knowledge.length === explicitKnowledge.length;
    const knowledge = [...turnSources.knowledge, ...(usedRecencyFallback ? knowledgeFallback : [])];

    // Opened once the gathered context exists, so the trace carries what Zyra actually read rather
    // than only what it later claims to have read.
    // The trace id is createTraceId(zyra_chat_messages.id), so a support report ("Zyra did the
    // wrong thing on this message") maps to its trace by recomputing the id from the row — no
    // trace_id column and no backfill. Falls back to the session only for the callers that have
    // no message row of their own.
    // The trace id is deterministic from messageId (see startZyraTurn), so the confirmation-retry
    // call in sendZyraChatMessage — which re-invokes this method with the SAME userMessageId — needs
    // a distinct suffix here, or its span would collide with the first call's span under the same
    // fixed spanId rather than landing as its own observation. zyraTurnTraceSeed (computed above,
    // before context-gathering) already carries that same suffix logic — reused here so the
    // retrieval-time embedding call and this turn land under the identical trace id.
    const trace = await startZyraTurn({
      messageId: zyraTurnTraceSeed,
      sessionId,
      projectId,
      userId,
      message
    });
    recordJiraContext(trace, {
      extracted: jiraKeyResolution.extracted,
      validated: jiraKeyResolution.keys,
      configuredProjectKeys: jiraKeyResolution.configuredProjectKeys,
      resolved: mentionedJira.map((ticket) => ({ key: ticket.key, source: "cache" as const, summary: ticket.summary })),
      relevanceMatched: mentionedJira.map((ticket) => ticket.key).filter((key) => !jiraKeyResolution.keys.includes(key))
    });
    recordKnowledgeContext(trace, {
      query: message,
      semanticSearchRan: ragDiagnostics.semanticSearchRan,
      reason: ragDiagnostics.reason,
      retrieved: (ragKnowledge.length ? ragKnowledge : knowledgeFallback).map((item) => ({
        title: String((item as Body).title || ""),
        sourceType: String(((item as Body).citation as Body)?.sourceType || ""),
        sourceId: String(((item as Body).citation as Body)?.sourceId || ""),
        score: typeof (item as Body).score === "number" ? Number((item as Body).score) : undefined
      })),
      folderMatched: folderKnowledge.map((item) => ({ title: String((item as Body).title || "") })),
      fallbackUsed: usedRecencyFallback,
      topScore: ragDiagnostics.topScore,
      confidence: ragDiagnostics.confidence
    });
    recordExistingCoverage(trace, {
      searchTerms: this.zyraSearchTerms(message),
      testcases: existingTestcases.map((tc) => ({ externalId: String((tc as Body).externalId || ""), title: String((tc as Body).title || "") }))
    });
    const lastCompletedPlanCount = normalizeJsonArray((lastCompletedPlanRes.rows[0]?.last_completed_plan as Body | undefined)?.testcaseIds).length;
    const lastPendingDraftCount = pendingCreateBatches.reduce(
      (sum, batch) => sum + batch.drafts.filter((entry) => (entry as Body)?.opType === "create").length,
      0
    );
    // Oldest-first: the transcript handed to the model must read in conversation order.
    const chronologicalHistory = [...history.rows].reverse();
    // Already empty when the capability is OFF (nothing was fetched above); the ternaries stay as a
    // second line of defence so a future edit to the gathering block can't leak KB content back in.
    const [
      existingRunsRes,
      existingBugsRes,
      selectedCasesRes,
      automationAuthRes,
      performanceTestsRes,
      recentFailedExecutionsRes,
      automationScriptsRes,
      projectQualityRes,
      manualRequirementsContext,
      qaAssessmentContext,
      releaseChecklistContext
    ] = await Promise.all([
      this.db.query(
        `SELECT c.id, c.name, c.environment, c.status,
                COUNT(e.id)::int AS total_executions,
                COUNT(e.id) FILTER (WHERE e.status = 'Passed')::int AS passed_count,
                COUNT(e.id) FILTER (WHERE e.status = 'Failed')::int AS failed_count,
                COUNT(e.id) FILTER (WHERE e.status = 'Blocked')::int AS blocked_count,
                COUNT(e.id) FILTER (WHERE e.status = 'Untested')::int AS untested_count,
                MAX(e.executed_at) AS last_executed_at
         FROM cycles c
         LEFT JOIN cycle_items ci ON ci.cycle_id = c.id
         LEFT JOIN executions e ON e.cycle_item_id = ci.id AND e.deleted_at IS NULL
         WHERE c.project_id = $1 AND c.deleted_at IS NULL
         GROUP BY c.id, c.name, c.environment, c.status, c.created_at
         ORDER BY c.created_at DESC
         LIMIT 20`,
        [projectId]
      ).catch(() => ({ rows: [] as Body[] })),
      this.db.query(
        "SELECT id, external_id, title, status, severity, priority FROM bugs WHERE project_id = $1 AND deleted_at IS NULL ORDER BY created_at DESC LIMIT 25",
        [projectId]
      ).catch(() => ({ rows: [] as Body[] })),
      selectedTestcaseIds?.length
        ? this.db.query(
          `SELECT tc.id, tc.external_id, tc.title, tc.status, tc.priority,
                    sc.target_url AS script_target_url,
                    (sc.active_version_id IS NOT NULL) AS has_script
             FROM testcases tc
             LEFT JOIN test_scripts sc ON sc.testcase_id = tc.id AND sc.project_id = tc.project_id AND sc.framework = 'playwright-ts'
             WHERE tc.project_id = $1 AND tc.id = ANY($2::uuid[]) AND tc.deleted_at IS NULL
             ORDER BY tc.created_at ASC`,
          [projectId, selectedTestcaseIds]
        ).catch(() => ({ rows: [] as Body[] }))
        : Promise.resolve({ rows: [] as Body[] }),
      this.db.query(
        "SELECT login_url FROM project_automation_auth WHERE project_id = $1 LIMIT 1",
        [projectId]
      ).catch(() => ({ rows: [] as Body[] })),
      this.db.query(
        `SELECT pt.id, pt.name, pt.mode,
                r.id AS run_id, r.status AS run_status, r.vus, r.duration_sec,
                r.total_requests, r.rps, r.error_rate, r.avg_ms, r.p95_ms,
                r.thresholds_passed, r.error_message,
                COALESCE(r.finished_at, r.created_at) AS ran_at
         FROM performance_tests pt
         LEFT JOIN LATERAL (
           SELECT id, status, vus, duration_sec, total_requests, rps, error_rate,
                  avg_ms, p95_ms, thresholds_passed, error_message, finished_at, created_at
           FROM performance_test_runs
           WHERE test_id = pt.id AND project_id = pt.project_id
           ORDER BY created_at DESC
           LIMIT 1
         ) r ON true
         WHERE pt.project_id = $1
         ORDER BY COALESCE(r.finished_at, r.created_at, pt.updated_at) DESC
         LIMIT 15`,
        [projectId]
      ).catch(() => ({ rows: [] as Body[] })),
      this.db.query(
        `SELECT tc.external_id, tc.title, c.name AS cycle_name,
                e.error_message, e.actual_result, e.executed_at
         FROM executions e
         JOIN cycle_items ci ON ci.id = e.cycle_item_id
         JOIN cycles c ON c.id = ci.cycle_id
         JOIN testcases tc ON tc.id = ci.testcase_id
         WHERE c.project_id = $1 AND c.deleted_at IS NULL AND e.deleted_at IS NULL
           AND e.status = 'Failed'
         ORDER BY COALESCE(e.executed_at, e.updated_at, e.created_at) DESC
         LIMIT 10`,
        [projectId]
      ).catch(() => ({ rows: [] as Body[] })),
      this.db.query(
        `SELECT tc.id AS testcase_id, tc.external_id, tc.title,
                ts.status AS script_status, ts.target_url,
                r.status AS last_run_status, r.duration_ms,
                r.failure_analysis->>'title' AS failure_title,
                COALESCE(r.finished_at, r.created_at) AS ran_at
         FROM test_scripts ts
         JOIN testcases tc ON tc.id = ts.testcase_id
         LEFT JOIN LATERAL (
           SELECT status, duration_ms, failure_analysis, finished_at, created_at
           FROM test_script_runs
           WHERE script_id = ts.id
           ORDER BY created_at DESC
           LIMIT 1
         ) r ON true
         WHERE ts.project_id = $1 AND tc.deleted_at IS NULL AND ts.active_version_id IS NOT NULL
         ORDER BY COALESCE(r.finished_at, r.created_at, ts.updated_at) DESC
         LIMIT 20`,
        [projectId]
      ).catch(() => ({ rows: [] as Body[] })),
      this.db.query(
        `SELECT COUNT(e.id)::int AS total_executions,
                COUNT(e.id) FILTER (WHERE e.status = 'Passed')::int AS passed,
                COUNT(e.id) FILTER (WHERE e.status = 'Failed')::int AS failed,
                COUNT(e.id) FILTER (WHERE e.status = 'Blocked')::int AS blocked,
                COUNT(e.id) FILTER (WHERE e.status = 'Untested')::int AS untested
         FROM executions e
         JOIN cycle_items ci ON ci.id = e.cycle_item_id
         JOIN cycles c ON c.id = ci.cycle_id
         WHERE c.project_id = $1 AND c.deleted_at IS NULL AND e.deleted_at IS NULL`,
        [projectId]
      ).catch(() => ({ rows: [] as Body[] })),
      capabilities.manualRequirements ? this.manualRequirementsSnapshot(projectId, message) : Promise.resolve(""),
      capabilities.qaAssessment ? this.qaAssessmentSnapshot(projectId, message) : Promise.resolve(""),
      capabilities.releaseReadiness ? this.releaseAndChecklistSnapshot(projectId, message) : Promise.resolve("")
    ]);
    const defaultAutomationUrl = automationAuthRes.rows[0]?.login_url ? String(automationAuthRes.rows[0].login_url) : null;
    const selectedCasesSummary = selectedCasesRes.rows.length
      ? selectedCasesRes.rows
        .map(
          (tc) =>
            `${tc.external_id || tc.id} (id: ${tc.id}) | ${tc.title} | status: ${tc.status || "Draft"} | hasScript: ${tc.has_script ? "yes" : "no"}${tc.script_target_url ? ` | scriptTargetUrl: ${tc.script_target_url}` : ""}`
        )
        .join("\n")
      : "No test cases explicitly selected in chat.";
    const wantsCycles = LegacyService.wantsCycleSummary(message);
    const wantsBugs = LegacyService.wantsBugContext(message);
    const wantsAutomation = Boolean(selectedTestcaseIds?.length) || LegacyService.wantsAutomationContext(message);
    const wantsPerf = LegacyService.wantsPerformanceContext(message);
    const existingRunsSummary = existingRunsRes.rows.length
      ? wantsCycles
        ? existingRunsRes.rows.slice(0, 10).map((r) => {
            const total = Number(r.total_executions ?? 0);
            const stats = total > 0
              ? `, P:${r.passed_count ?? 0} F:${r.failed_count ?? 0} B:${r.blocked_count ?? 0} U:${r.untested_count ?? 0}`
              : "";
            return `${r.name} (id: ${r.id}, ${r.status || "planned"}${r.environment ? `, ${r.environment}` : ""}${stats})`;
          }).join("\n")
        : `${existingRunsRes.rows.length} test run(s) in project (ask about runs/cycles for details).`
      : "No existing test runs.";
    const recentCyclesContext = wantsCycles
      ? existingRunsRes.rows.slice(0, 5).map((r) => {
          const total = Number(r.total_executions ?? 0);
          return `${r.name} | ${r.status || "planned"} | P:${r.passed_count ?? 0} F:${r.failed_count ?? 0} B:${r.blocked_count ?? 0} U:${r.untested_count ?? 0}${total > 0 ? ` (${total} exec)` : ""}`;
        }).join("\n").slice(0, 600)
      : "";
    const recentFailedExecutionsSummary = recentFailedExecutionsRes.rows.length
      ? wantsCycles || wantsBugs
        ? recentFailedExecutionsRes.rows
          .map((f) => {
            const when = f.executed_at ? new Date(String(f.executed_at)).toISOString() : "—";
            const reason = String(f.error_message || f.actual_result || "").trim().slice(0, 140);
            return `${f.external_id || f.title} (${f.cycle_name}, executedAt: ${when})${reason ? ` — ${reason}` : ""}`;
          })
          .join("\n")
        : `${recentFailedExecutionsRes.rows.length} recent failed execution(s) (ask about runs/failures for details).`
      : "No recent failed executions.";
    const automationScriptsSummary = automationScriptsRes.rows.length
      ? wantsAutomation
        ? automationScriptsRes.rows
          .map((s) => {
            const ranAt = s.ran_at ? new Date(String(s.ran_at)).toISOString() : "—";
            const runPart = s.last_run_status
              ? `lastRun: ${s.last_run_status} (${s.duration_ms ?? "—"}ms, ranAt: ${ranAt}${s.failure_title ? `, failure: ${s.failure_title}` : ""})`
              : "lastRun: never run";
            return `${s.external_id || s.testcase_id} | ${s.title} | scriptStatus: ${s.script_status || "draft"} | ${runPart}`;
          })
          .join("\n")
        : `${automationScriptsRes.rows.length} Playwright script(s) saved (ask about automation/scripts for details).`
      : "No Playwright automation scripts saved yet.";
    const qRow = projectQualityRes.rows[0];
    const qTotal = Number(qRow?.total_executions ?? 0);
    const qExecuted = Number(qRow?.passed ?? 0) + Number(qRow?.failed ?? 0) + Number(qRow?.blocked ?? 0);
    const passRatePct = qExecuted > 0 ? ((Number(qRow?.passed ?? 0) / qExecuted) * 100).toFixed(1) : "—";
    const projectQualitySummary = qTotal > 0
      ? `Total executions: ${qTotal} (Passed: ${qRow.passed ?? 0}, Failed: ${qRow.failed ?? 0}, Blocked: ${qRow.blocked ?? 0}, Untested: ${qRow.untested ?? 0}) | Executed Pass Rate: ${passRatePct}%.`
      : "No execution metrics recorded yet.";
    const existingBugsSummary = existingBugsRes.rows.length
      ? wantsBugs
        ? existingBugsRes.rows.map((b) => `${b.external_id || b.id} | ${b.title} | ${b.status || "open"} | ${b.severity || "medium"} | ${b.priority || "medium"}`).join("\n")
        : `${existingBugsRes.rows.length} bug(s) in project (ask about bugs/defects for details).`
      : "No existing bugs.";
    const performanceTestsSummary = performanceTestsRes.rows.length
      ? wantsPerf
        ? performanceTestsRes.rows
          .map((p) => {
            if (!p.run_id) {
              return `${p.name} (id: ${p.id}, mode: ${p.mode}) | latestRun: none`;
            }
            const errPct = p.error_rate !== null && p.error_rate !== undefined ? `${(Number(p.error_rate) * 100).toFixed(2)}%` : "—";
            const ranAt = p.ran_at ? new Date(String(p.ran_at)).toISOString() : "—";
            return `${p.name} (id: ${p.id}, mode: ${p.mode}) | latestRun ${p.run_id} (ranAt: ${ranAt}): status=${p.run_status}, vus=${p.vus ?? "—"}, duration=${p.duration_sec ?? "—"}s, totalRequests=${p.total_requests ?? "—"}, rps=${p.rps ?? "—"}, avg=${p.avg_ms ?? "—"}ms, p95=${p.p95_ms ?? "—"}ms, errorRate=${errPct}, thresholdsPassed=${p.thresholds_passed ?? "—"}${p.error_message ? `, error="${String(p.error_message).slice(0, 120)}"` : ""}`;
          })
          .join("\n")
        : `${performanceTestsRes.rows.length} k6 performance test(s) saved (ask about performance/k6 for details).`
      : "No existing Grafana k6 performance tests.";
    const { suites: _omitSuitesForCompactPrompt, ...compactProjectSnapshot } = projectSnapshot;

    const knowledgeForChat = kbEnabled ? knowledge : [];
    const bugsForChat = kbEnabled ? bugs : [];
    // Progress narration for the live chat backlog — deliberately placed HERE, after `capabilities`
    // is known, not up where gathering started (this used to be a single onStage?.("context") fired
    // before any of knowledge/jira/testcases/bugs were even fetched). Reporting what was gathered
    // before knowing whether the knowledge-base capability is even on would show a project with it
    // OFF a backlog claiming Zyra read documents it never actually showed the model — the exact
    // trust failure this feature exists to prevent. A capability that's off still gets its own
    // step, marked `skipped`, rather than silently vanishing — showing Zyra correctly respected the
    // setting is itself trust-building, not just showing what it read.
    //
    // Emitted before the AI-key check below, not after: the gathering above has already run either
    // way, and the degraded reply still answers from exactly this context.
    const knowledgeBacklogItems = LegacyService.dedupeZyraKnowledgeItems(knowledgeForChat);
    const manualReqTraceItems = manualRequirementsContext
      ? manualRequirementsContext
          .split("\n")
          .filter((line) => /^REQ-/i.test(line))
          .map((line) => {
            const [key = "REQ", title = ""] = line.split(" | ");
            return { key: key.trim(), title: title.trim() };
          })
      : [];
    const recentCycleTraceItems = recentCyclesContext
      ? recentCyclesContext.split("\n").filter(Boolean).map((line) => {
          const [name = "Run", status = ""] = line.split(" | ");
          return { key: "RUN", title: `${name.trim()} (${status.trim()})` };
        })
      : [];
    LegacyService.emitZyraContextSteps(onStage, capabilities, {
      knowledge: knowledgeBacklogItems,
      jira: mentionedJira,
      existingTestcases,
      bugs: bugsForChat,
      ...(LegacyService.wantsManualRequirements(message) ? { manualRequirements: manualReqTraceItems } : {}),
      ...(LegacyService.isTrivialZyraMessage(message) ? {} : { qaAssessment: Boolean(qaAssessmentContext) }),
      ...(LegacyService.wantsCycleSummary(message) ? { recentCycles: recentCycleTraceItems } : {}),
      ...(LegacyService.wantsReleaseOrChecklist(message) ? { releaseChecklist: Boolean(releaseChecklistContext) } : {})
    });
    const key = allocation.key;
    if (!key) {
      onStage?.("routing", { status: "blocked", reason: allocation.reason });
      return this.zyraDegradedDecision(message, existingTestcases, allocation.reason);
    }

    const provider = String(key.provider || "openai").toLowerCase();
    const model = normalizeProviderModel(provider, key.default_model);
    const projectTestcaseRange = String(zyraAgentSettings.testcaseRange || "all");
    // Stored by beginZyraChatTurn from this very message, so it is already this turn's language.
    const replyLanguage = await this.zyraSessionLanguage(projectId, sessionId);
    const context = [
      "You are Asisten QA, an expert test engineer and edge-case designer for this product.",
      "Your workflow is: understand the user's query, decide which project context is needed, choose exactly one supported action, then return a structured plan.",
      `Enabled capabilities for this project — generation (author new testcases): ${capabilities.generation ? "ON" : "OFF"}; knowledge base access: ${capabilities.knowledgeBase ? "ON" : "OFF"}; testcase storage (create/update/archive/bulk): ${capabilities.testcaseStorage ? "ON" : "OFF"}; suite operations (create/move): ${capabilities.suiteOperations ? "ON" : "OFF"}; run operations (create/update/delete): ${capabilities.runOperations ? "ON" : "OFF"}; bug operations (create/update/delete): ${capabilities.bugOperations ? "ON" : "OFF"}; automation operations (generate/run Playwright scripts): ${capabilities.automationOperations ? "ON" : "OFF"}; performance operations (create/run/analyze Grafana k6 load tests): ${capabilities.performanceOperations ? "ON" : "OFF"}; manual requirements access: ${capabilities.manualRequirements ? "ON" : "OFF"}; QA assessment access: ${capabilities.qaAssessment ? "ON" : "OFF"}; release readiness & doc checklist access: ${capabilities.releaseReadiness ? "ON" : "OFF"}.`,
      `Configured test case volume for this project: "${projectTestcaseRange}" (${this.testcaseRangeConfig(projectTestcaseRange).instruction}). This is the default when the user does not ask for a specific number — do not promise or propose a count that contradicts it, and do not report requestedCount unless the user actually named one.`,
      "Before proposing or authoring anything, ground yourself in the context below: the knowledge base (semantic retrieval plus any folder the user named), the Jira tickets, and the existing testcases. Coverage answers must be based on the existing testcases shown, never guessed; new testcases must fill gaps in that coverage rather than duplicate it. Say which sources you used in reasoningSummary.",
      "If the user asks for an action whose capability is OFF, do NOT emit those operations — choose action 'answer' and briefly say that capability is disabled in Asisten QA settings and how to enable it. Never silently substitute a different mutation (e.g. do not create testcases when storage or generation is OFF).",
      "Supported actions:",
      "- answer: answer product, feature, test strategy, or knowledge-base questions conversationally.",
      "- list: show existing testcase or coverage rows when the user asks to show/list/compare coverage.",
      "- jira_pending_testcases: count Jira tickets, linked testcase coverage, and pending tickets for testcase writing.",
      "- create: create new testcase drafts/saved cases only when the user clearly asks to create/generate/add/write testcases. If the user names an existing suite for these new testcases (or a prior turn already established one, e.g. confirming 'yes' to save into the suite you just discussed), set operation.suiteId (preferred, from 'Existing suites' below) or operation.suiteName directly on the create operation so the testcase lands in that suite immediately — do not require a separate move_to_suite step for testcases you are creating in this same turn.",
      "CRITICAL for a create op: do NOT author the actual testcase content. Leave operation.draft unset and the top-level testcases array empty — a separate authoring step writes the real title/steps/preconditions/etc. immediately after this routing decision, using its own dedicated response budget, and never reads operation.draft or testcases for a create op. Only set operation.suiteId/operation.suiteName (when known) and operation.reason. Writing out full draft content here produces nothing useful (it is always discarded and re-generated from scratch) and for a large or 'exhaustive' request can consume your entire response before you finish the JSON envelope, corrupting this turn's routing decision — reply/reasoningSummary/action all become unrecoverable, not just the drafts.",
      "- update: update an existing testcase only when the user clearly asks to update/edit/mark/revise a testcase.",
      // Like create, an update's new content is NOT written here: a bulk request ("rewrite every vague
      // expected result") made this routing call author full step lists for many test cases at once,
      // which ran past its 60s / 4096-token budget and timed out. authorZyraUpdates writes the content
      // in its own batched calls, with the generation budget, from each case's full current state.
      "CRITICAL for an update op: do NOT write the new content. Leave operation.fields empty. Set operation.externalId to the test case to change, and set operation.reason to a precise instruction saying exactly what must change in that test case and why (e.g. 'Steps 1 and 2 have placeholder expected results — rewrite them as specific, observable outcomes'). A separate step reads the full test case and writes the changes from that instruction. Emit one update op per test case that genuinely needs a change, and none for test cases that are already fine. Leave the top-level testcases array empty for an update.",
      "- archive: archive an existing testcase when the user asks to remove/delete/archive testcase coverage. IMPORTANT: before archiving, always describe which testcases will be archived and explicitly ask the user to confirm (e.g. 'I found TC-5 Login Test. Should I archive it? Reply yes to confirm.'). Only include archive operations if the user's current message is a clear confirmation (yes, confirm, go ahead, proceed) after you already proposed what would be archived in the prior assistant turn. To archive a SET in one operation — every existing testcase, or several named ones — emit a single archive operation with operation.allExisting=true or operation.externalIds; the same confirmation rule applies. An archive emitted on the user's clear confirmation is APPLIED IMMEDIATELY (not staged for review): describe it as archived, never as staged or pending review.",
      "- create_suite: create a new test suite (a folder/group for testcases) when the user asks to create/add a suite, folder, or group. Put the suite name in operation.suiteName.",
      "- move_to_suite: move/assign EXISTING testcases into a suite when the user asks to move/assign/organize/group/put existing testcases into a suite. The target suite goes in operation.suiteName (it is created automatically if it does not already exist, so you do not need a separate create_suite op for the same suite). List the testcases to move in operation.externalIds (use the external IDs shown under 'Existing suites' / 'Existing testcases'), set operation.allExisting=true when the user means every existing testcase, or set operation.fromLastPlan=true when the user refers to 'all'/'the N cases' from a recent generation batch (see 'Most recently generated batch' below) — fromLastPlan is exact and does not depend on you correctly recalling every external ID from earlier in the conversation, so prefer it over externalIds whenever the user is clearly referring to a just-generated batch rather than naming specific unrelated testcases.",
      "- create_run / update_run / delete_run: create, update, or delete a test run (cycle) when the user asks to manage test runs. Put runId or runName in the operation, and put fields (name, description, environment, buildVersion, releaseName, startDate, dueDate, status) in operation.fields.",
      "- create_bug / update_bug / delete_bug: create, update, or delete a bug when the user asks to report, edit, triage, or delete a bug. Put bugId, bugExternalId (e.g. BUG-1), or bugTitle in the operation, and put fields (title, description, severity, priority, status, externalUrl, dueDate) in operation.fields.",
      ...(wantsAutomation ? [`- generate_script / run_script: generate (3-Agent Playwright generator/healer) or execute a Playwright TypeScript automation script for EXPLICITLY SELECTED or NAMED test case(s) ONLY. Put target test case IDs in operation.testcaseIds / operation.externalIds (or testcaseId / externalId). Optional: operation.targetUrl (if not supplied by user, use scriptTargetUrl or project automation loginUrl${defaultAutomationUrl ? `: ${defaultAutomationUrl}` : ""}; if no URL exists anywhere for generate_script, choose 'answer' and ask the user for the Target URL), operation.browser ('chromium'|'firefox'|'webkit'|'all' for run_script), operation.instructions. CRITICAL: NEVER emit generate_script or run_script without at least one explicit selected or named test case — if no test case is selected/named, choose 'answer' and ask the user to select test case(s) first.`] : []),
      ...(wantsPerf ? ["- create_performance_test / run_performance_test / analyze_performance_test: create, execute, or analyze a Grafana k6 performance/load test. For create_performance_test: put operation.performanceTestName (short descriptive title), operation.targetUrl (if missing and no URL is given, choose 'answer' and ask for the Target URL), and operation.fields with optional { method: 'GET'|'POST'|'PUT'|'PATCH'|'DELETE', vus: number, durationSec: number, loadProfile: 'fixed'|'ramping'|'constant-arrival-rate', targetRps: number, p95ThresholdMs: number, errorRateThresholdPct: number, abortOnFail: boolean, customMetrics: boolean, headers: {}, body: string }. If the user asks to create AND run in one message, emit create_performance_test followed by run_performance_test with the same performanceTestName. For run_performance_test or analyze_performance_test: set operation.performanceTestId or operation.performanceTestName."] : []),
      "Selected test cases in chat (always use these exact IDs/externalIds when the user refers to 'selected test cases', 'test case ini', or asks to generate/run Playwright automation):",
      selectedCasesSummary,
      ...(wantsPerf ? ["Existing Grafana k6 performance tests & latest run metrics in this project:", performanceTestsSummary] : []),
      "Project execution quality overview (analytics):",
      projectQualitySummary,
      ...(wantsCycles || wantsBugs ? ["Recent failed test executions:", recentFailedExecutionsSummary] : []),
      ...(wantsAutomation ? ["Playwright automation scripts & latest run status:", automationScriptsSummary] : []),
      "CRITICAL: 'create'/'update'/'archive' operations are STAGED for review, not applied immediately — nothing is inserted, changed, or removed in the repository until the user separately reviews and saves the staged batch. Still emit the operation as soon as you are confident the user wants it — do not add an extra 'would you like me to save these?' round-trip of your own in the chat, the review step already exists downstream and is not yours to gate. But your WORDING must match reality: describe what you produce as DRAFTED/PROPOSED and staged for review — never as 'created', 'saved', 'updated', or 'archived' (all past tense, all claims about work this turn did not do), however many testcases your reply text lists. If the user wants testcases, choose 'create' now; otherwise do not enumerate any as if they existed.",
      `What you create is staged as a draft pending the user's review — it does not exist in the repository yet. Once saved it lands with status Draft, in the suite the request named, or in "${LegacyService.ZYRA_DRAFT_SUITE_NAME}" if it named none. So say where it WILL be filed once saved, never where it "is" — nothing you create this turn is openable or runnable until the user reviews and saves it.`,
      `"Save them" / "save them to <suite>" after you already emitted a create operation is a move, not a new create: emit move_to_suite with fromLastPlan=true and the target suiteName — fromLastPlan reaches BOTH a batch already saved to the repository AND a batch still only staged/drafted (re-pointing the unsaved ones at the new suite; they still need the user's own Save afterwards, so describe that as staged/drafted, never as saved or moved). Re-creating them would duplicate every case. The signal for "was anything drafted for this" is the transcript's PROPOSAL annotation on a create-routed turn, or the recent-batch counts below (saved + staged) — NOT whether that turn "saved" anything, since a staged create always shows saved nothing and still has real drafts to move. Only treat "save them" as a brand-new create when NEITHER signal shows anything: a plain answer turn that only described hypothetical cases in prose, with no tracked batch below.`,
      "A short confirmation of an offer you made in your previous turn ('yes', 'yes please', 'go ahead', 'do it', 'please start generating', 'save it', 'save them into <suite>') is a create request: choose 'create', and set suiteName/suiteId on the create operation when a suite is named.",
      "Only use move_to_suite for testcases that appear under 'Existing suites'/'Existing testcases' below, or in the most recently generated batch. If the user asks you to save or file testcases that so far only appeared as text in this chat, those testcases DO NOT EXIST yet — choose 'create' with the suite named on the create operation, never move_to_suite.",
      "CRITICAL: moving or assigning existing testcases into a suite is NEVER a create action. Do not generate, draft, or duplicate testcases for a move/assign/organize request — only emit move_to_suite operations that reference the existing testcases. Use create only when the user explicitly asks to author brand-new testcases.",
      "When the user asks to create a suite AND move existing testcases into it in one message, return a single move_to_suite operation with the suiteName (the suite is auto-created) — or a create_suite plus move_to_suite — but never any create operations.",
      "Use the project snapshot to choose the action. If the query asks for numbers from Jira/testcase links, choose jira_pending_testcases instead of guessing.",
      "If the user asks a normal product, feature, explanation, example, or how-to question, choose answer with empty operations and empty testcases.",
      "Only return testcase rows when the user explicitly asks to archive/remove, list, compare, or show testcase coverage — NOT for create or update (see the CRITICAL notes under those actions above: leave testcases/operation.draft empty for a create op, and testcases/operation.fields empty for an update op).",
      "Only create/update/archive when the user clearly asks for a repository mutation. Otherwise suggest what could be done without mutating anything.",
      "Do not reveal hidden chain-of-thought. Provide a concise reasoningSummary with observable factors and action steps.",
      "Treat remove/delete requests as archive operations unless the user clearly names an existing app delete control.",
      "A hypothetical or exploratory question ('what would happen if…', 'should we remove…', 'how many could we archive') is always action 'answer' with empty operations. Only act when the user is asking for the action itself.",
      "You are the only thing that decides what this request means — there is no keyword matcher behind you, and an 'answer' costs the user their request. Read the whole conversation: resolve pronouns ('it', 'those', 'them'), confirmations ('yes', 'go ahead', 'please start generating'), and follow-ups ('now put them in a suite') against what was actually said and done. Each assistant turn in the transcript below is annotated with what it actually persisted, so use those annotations — not your own earlier wording — to decide whether testcases the user is referring to already exist.",
      "For a create request also report how many testcases the user asked for: set requestedCount to that number when they named one (in digits or words, e.g. 'fifteen' -> 15), and set exhaustive=true when they asked for everything ('all possible cases', 'as many as you can', 'full coverage'). Leave requestedCount null and exhaustive false when they did not say — the project's configured range is used then.",
      "For a create request also report its scope — what the test cases are FOR, judged from the meaning of the message and the conversation, not its exact words: \"named\" when this message names specific tickets; \"referenced\" when it points at tickets named earlier in the conversation or selected (\"all of them\", \"those tickets\", \"the selected ones\"); \"all_tickets\" when it means every ticket, requirement, issue or story in the project; \"project\" when it means the whole project or everything without naming tickets; \"feature\" when it is about one feature, area, page, document or folder; \"unspecified\" when it does not say what the test cases are for (e.g. just \"write all test cases\"). \"All\" means all of whatever the user refers to — do not widen it to every ticket unless they mean that.",
      "Return ONLY a single valid JSON object — no markdown fences, no text before or after the JSON:",
      "{\"reply\":\"\",\"reasoningSummary\":\"\",\"action\":\"answer|list|jira_pending_testcases|create|update|archive|create_suite|move_to_suite|create_run|update_run|delete_run|create_bug|update_bug|delete_bug|generate_script|run_script|create_performance_test|run_performance_test|analyze_performance_test\",\"actionType\":\"answer|create|update|archive|suite|run|bug|automation|performance|mixed\",\"requestedCount\":null,\"exhaustive\":false,\"scope\":\"named|referenced|all_tickets|project|feature|unspecified\",\"operations\":[{\"type\":\"create|update|archive|create_suite|move_to_suite|create_run|update_run|delete_run|create_bug|update_bug|delete_bug|generate_script|run_script|create_performance_test|run_performance_test|analyze_performance_test\",\"testcaseId\":\"\",\"externalId\":\"\",\"externalIds\":[],\"testcaseIds\":[],\"allExisting\":false,\"fromLastPlan\":false,\"suiteName\":\"\",\"suiteId\":\"\",\"runId\":\"\",\"runName\":\"\",\"bugId\":\"\",\"bugExternalId\":\"\",\"bugTitle\":\"\",\"performanceTestId\":\"\",\"performanceTestName\":\"\",\"targetUrl\":\"\",\"browser\":\"\",\"instructions\":\"\",\"draft\":{},\"fields\":{},\"reason\":\"\"}],\"testcases\":[{}]}",
      "REPLY FIELD RULES — reply is rendered as markdown in a chat UI, must be human-readable:",
      "  - Use ## for main headings, ### for subsections, **bold** for emphasis, - for bullets, 1. for numbered steps.",
      "  - For comparisons or tabular data use markdown table syntax: | Heading | Heading |\\n|---|---|\\n| value | value |",
      "  - TEST CASES GO IN THE testcases ARRAY, NEVER IN reply. The UI renders that array as a table with id, title, priority, status and steps. reply gets a one-or-two-line summary only (e.g. 'Created 3 test cases covering the checkout flow.'). A markdown table of test cases in reply is stripped out before the user sees it, so writing one loses the content — put the rows in the array instead. Tables of other things (coverage per module, Jira comparisons) are fine in reply.",
      "  - NEVER put raw JSON, object/array literals, code blocks, or placeholder text like <string> in reply.",
      "  - JSON STRING ESCAPING IS MANDATORY: every double quote inside reply must be written as \\\" and every line break as \\n. An unescaped quote or a literal newline makes the whole response unparseable. Prefer 'single quotes' for quoted phrases so this cannot happen.",
      "  - Be direct — skip filler openers like 'Certainly!', 'Sure!', or 'Here is your answer:'.",
      "  - For analytical responses (coverage gaps, test strategy, explanations) use structured headings and bullets so the answer is easy to scan.",
      "",
      `Existing suites (use these names/ids for move_to_suite; reuse an existing suite instead of duplicating it). "${LegacyService.ZYRA_DRAFT_SUITE_NAME}" is where your own unfiled drafts are staged — its count is how many test cases you have generated that nobody has filed yet, so use it when asked how many you have created:`,
      projectSnapshot.suites.length ? projectSnapshot.suites.map((s) => `${s.name} (id: ${s.id}, ${s.testCaseCount} testcase(s))`).join("\n") : "No suites yet.",
      projectSnapshot.unassignedTestCaseCount > 0
        ? `Unassigned (no suite) (${projectSnapshot.unassignedTestCaseCount} testcase(s)) — not attached to any suite above.`
        : "",
      `The total test case count for this project is ${projectSnapshot.testcaseCount}, equal to the suite counts above plus Unassigned. ALWAYS include the Unassigned row in any suite-wise or per-suite breakdown you give — never report a breakdown whose rows sum to less than the total without accounting for the difference.`,
      "",
      "Most recently generated batch — use move_to_suite with fromLastPlan=true to reference it, whether or not it has been saved yet:",
      [
        lastCompletedPlanCount ? `${lastCompletedPlanCount} testcase(s) already saved to the repository from earlier in this session.` : "",
        lastPendingDraftCount ? `${lastPendingDraftCount} testcase(s) drafted and staged for review but NOT saved yet — fromLastPlan can still re-target their suite now; say staged/drafted about these, never saved or moved, until the user actually saves them.` : ""
      ].filter(Boolean).join(" ") || "No tracked batch yet in this session — nothing has been generated here, so there is no batch to move or file.",
      "",
      "Project snapshot (suites listed above):",
      JSON.stringify(compactProjectSnapshot),
      "",
      "Knowledge base:",
      capabilities.knowledgeBase
        ? (knowledgeForChat.map((item) => `${item.title}\n${item.content}`).join("\n\n") || "No knowledge-base notes.")
        : "Knowledge base access is disabled for Asisten QA in this project — do not rely on or claim knowledge-base context.",
      "",
      "Jira tickets relevant to this request (keys the user named, plus the closest matches from the synced Jira cache). Every synced ticket is also mirrored into the knowledge base above as a 'KEY: summary' document, so Jira context can reach you through either section:",
      mentionedJira.map((item) => `${item.key}: ${item.summary}\n${item.description}`).join("\n\n")
      || "No Jira ticket matched this request. Do not conclude Jira is disconnected from this — say so only if the project snapshot shows no Jira tickets at all.",
      "",
      "Existing testcases:",
      existingTestcases.map((tc) => `${tc.externalId} | ${tc.title} | ${tc.priority} | ${tc.status}\n${tc.description}\nSteps: ${tc.stepsSummary}`).join("\n\n") || "No existing testcases.",
      "",
      "Existing test runs (use runName or runId for update_run / delete_run):",
      existingRunsSummary,
      "",
      "Existing bugs (use bugExternalId e.g. BUG-1, bugTitle, or bugId for update_bug / delete_bug):",
      existingBugsSummary,
      "",
      "Related bugs from this project's bug tracker:",
      bugsForChat.map((b) => `${b.title} | ${b.status} | ${b.priority || "unset"}\n${b.description}`).join("\n\n") || "No related bugs found.",
      "",
      ...(manualRequirementsContext ? ["Manual requirements (token-capped summary, top matches — reference REQ-* keys in drafted test case descriptions for traceability, and highlight uncovered requirements when auditing coverage):", manualRequirementsContext, ""] : []),
      ...(qaAssessmentContext ? ["QA Assessment summary (handover / risk — prioritize high-risk impact areas):", qaAssessmentContext, ""] : []),
      ...(releaseChecklistContext ? ["Release readiness & document checklist (token-capped summary — use a concise table for go/no-go checks):", releaseChecklistContext, ""] : []),
      "Recent chat (each assistant turn is annotated with what it actually wrote to the repository —",
      "trust the annotation over the wording of the reply, which may describe testcases that were never saved):",
      this.zyraTranscript(chronologicalHistory),
      confirmationHint ? `\nCRITICAL — this turn already has its confirmation: ${confirmationHint} Do not choose 'answer' again for this message; emit the operation(s).` : "",
      LegacyService.zyraReplyLanguageInstruction(replyLanguage)
    ].join("\n");

    // Resuming a turn whose drafting call already timed out once the router had resolved it — skip
    // the router call entirely (see the `resume` param doc) and go straight to generation with the
    // suite/count it already decided. `context` above still gets built even though it goes unused
    // here; keeping this branch a plain early-return, rather than restructuring the whole function
    // around it, is what keeps the diff against the non-resume path small enough to trust.
    // Records that the decision was refused by a capability gate, so the trace shows why nothing
    // happened rather than an ordinary "answer": on the routing step that chose the action, or — a
    // resume, which skips routing — as the generation step that was refused.
    const blockedBy = (capability: keyof ZyraCapabilities, action: string | null) => {
      const blocked = { status: "blocked", reason: LegacyService.ZYRA_CAPABILITY_OFF_REASON[capability] };
      if (resume) onStage?.("generating", blocked);
      else onStage?.("routing", { ...(action ? { action } : {}), ...blocked }, "update");
      return this.zyraCapabilityDisabled(capability, existingTestcases.length);
    };
    if (resume) {
      if (!capabilities.generation) return blockedBy("generation", null);
      return this.zyraHandleChatCreate({
        projectId,
        userId,
        sessionId,
        provider,
        model,
        key,
        message,
        userMessageId,
        knowledgeForChat,
        existingTestcases,
        mentionedJiraKeys,
        projectTestcaseRange,
        suites: projectSnapshot.suites,
        conversation: this.zyraTranscript(chronologicalHistory),
        routedSuite: resume.routedSuite,
        routedCount: resume.routedCount,
        mentionedJira,
        capabilities,
        bugsForChat,
        onStage,
        trace,
        knowledgeConfidence,
        contextRefs: turn.contextRefs
      });
    }

    onStage?.("routing", {
      totalContextItems: knowledgeBacklogItems.length + mentionedJira.length + existingTestcases.length + bugsForChat.length
    });
    try {
      const callRouter = () =>
        providerWire(provider) === "anthropic"
          ? this.zyraChatWithAnthropic(key, model, context, message)
          : this.zyraChatWithOpenAi(key, model, context, message);
      let raw = await callRouter();
      // Real provider usage (raw.__zyraUsage) rather than the estimateTokens() guess the Langfuse
      // trace below still uses for its own, separate purpose.
      await this.recordZyraTokenUsage(projectId, "chat_router", provider, model, raw.__zyraUsage || {});
      /*
       * raw.__salvaged means the router's JSON was unparseable and parseModelJson fell back to
       * pulling only `reply`/`reasoningSummary` out as plain text — action/operations/testcases were
       * never recovered, not genuinely absent. Treating that as a real "answer" (intentFromZyraModelAction's
       * only option when action/actionType are both undefined) is exactly the bug this closes: the
       * salvaged reply text can read as a fully confident, detailed turn describing work that was
       * never structured into an operation. This call makes no DB writes of its own, so retrying is
       * safe by construction — nothing to double-apply.
       */
      if (raw.__salvaged) {
        recordGeneration(trace, {
          name: "router",
          provider,
          model,
          input: { message, context },
          output: raw,
          rawOutput: raw.__rawCompletion,
          salvaged: true,
          errorMessage: "Router JSON unparseable; only reply/reasoningSummary salvaged. Retrying once."
        });
        onStage?.("routing", { attempts: 2 }, "update");
        const retried = await callRouter();
        await this.recordZyraTokenUsage(projectId, "chat_router", provider, model, retried.__zyraUsage || {});
        raw = retried;
      }
      if (raw.__salvaged) {
        recordGeneration(trace, {
          name: "router",
          provider,
          model,
          input: { message, context },
          output: raw,
          rawOutput: raw.__rawCompletion,
          salvaged: true,
          errorMessage: "Router JSON unparseable on retry too; returning an honest failure instead of the salvaged narrative."
        });
        await this.logProjectActivity(projectId, userId, "zyra_chat_ai_failed", "zyra_chat", sessionId, "Zyra chat", { stage: "routing_salvaged" });
        onStage?.("routing", { status: "failed", reason: "The AI response could not be read, twice" }, "update");
        const decision = this.zyraSalvagedRouterDecision(existingTestcases.length);
        endZyraTurn(trace, { reply: decision.reply, actionType: decision.actionType, operationsRequested: 0 });
        return decision;
      }
      const modelIntent = this.intentFromZyraModelAction(raw.action, raw.actionType);
      // The router call itself: the prompt the model saw and the structured decision it returned.
      // Recorded before dispatch so a decision that is later overridden by a capability gate is
      // still visible as what the model actually chose. rawOutput/salvaged: false here since a
      // clean parse (or a successful retry, see above) needs no raw-text fallback to diagnose.
      recordGeneration(trace, {
        name: "router",
        provider,
        model,
        input: { message, context },
        output: raw,
        salvaged: false,
        usage: { input: estimateTokens(context) + estimateTokens(message), output: estimateTokens(JSON.stringify(raw ?? "")) }
      });
      endZyraTurn(trace, {
        reply: String(raw.reply || ""),
        actionType: modelIntent,
        operationsRequested: normalizeJsonArray(raw.operations).length
      });
      // What the router decided — the one fact that explains every step after this one.
      onStage?.("routing", { action: modelIntent, operationCount: normalizeJsonArray(raw.operations).length }, "update");
      if (modelIntent === "jira_pending_testcases") {
        onStage?.("tool:jira_coverage");
        const toolDecision = await this.analyzeZyraJiraTestcaseCoverage(projectId);
        onStage?.("summarizing");
        return this.finalizeZyraToolDecisionWithAi({
          projectId,
          key,
          provider,
          model,
          message,
          context,
          toolName: "jira_pending_testcases",
          toolDecision
        });
      }
      if (modelIntent === "suite" && !capabilities.suiteOperations) {
        return blockedBy("suiteOperations", modelIntent);
      }
      if (modelIntent === "run" && !capabilities.runOperations) {
        return blockedBy("runOperations", modelIntent);
      }
      if (modelIntent === "bug" && !capabilities.bugOperations) {
        return blockedBy("bugOperations", modelIntent);
      }
      if (modelIntent === "automation" && !capabilities.automationOperations) {
        return blockedBy("automationOperations", modelIntent);
      }
      if (modelIntent === "performance" && !capabilities.performanceOperations) {
        return blockedBy("performanceOperations", modelIntent);
      }
      if ((modelIntent === "update" || modelIntent === "archive") && !capabilities.testcaseStorage) {
        return blockedBy("testcaseStorage", modelIntent);
      }
      if (modelIntent === "create") {
        if (!capabilities.generation) return blockedBy("generation", modelIntent);
        // The router picked create but does not author the drafts — generation is its own call,
        // handed off to zyraHandleChatCreate (shared with continueZyraChatMessage's resume-from-
        // generate path, so a timeout here and a timeout on resume are handled identically).
        return this.zyraHandleChatCreate({
          projectId,
          userId,
          sessionId,
          provider,
          model,
          key,
          message,
          userMessageId,
          knowledgeForChat,
          existingTestcases,
          mentionedJiraKeys,
          projectTestcaseRange,
          suites: projectSnapshot.suites,
          conversation: this.zyraTranscript(chronologicalHistory),
          routedSuite: this.routedZyraSuite(raw, projectSnapshot.suites),
          routedCount: { requestedCount: raw.requestedCount, exhaustive: raw.exhaustive === true, scope: LegacyService.zyraRoutedScope(raw.scope) },
          mentionedJira,
          capabilities,
          bugsForChat,
          onStage,
          trace,
          knowledgeConfidence,
          contextRefs: turn.contextRefs
        });
      }
      // Update ops arrive as "which test case, and what to change" only — their content is written
      // here, in its own batched calls (see authorZyraUpdates). Failures are recorded per op, never
      // thrown, so a slow batch can't take the whole turn down with it.
      if (normalizeJsonArray(raw.operations).some((op) => op?.type === "update")) {
        raw = await this.authorZyraUpdates({
          projectId, provider, model, key, message, raw, onStage, trace,
          sources: { knowledge: knowledgeForChat, jira: mentionedJira, existingTestcases, bugs: bugsForChat }
        });
      }
      const normalized = this.normalizeZyraChatDecision(raw, message, existingTestcases, modelIntent);
      if (normalized.operations.some((op) => op.type === "generate_script" || op.type === "run_script" || op.type === "create_performance_test")) {
        const urlInMessage = message.match(/https?:\/\/[^\s"'`<>]+/i)?.[0];
        normalized.operations = normalized.operations.map((op) => {
          if (op.type !== "generate_script" && op.type !== "run_script" && op.type !== "create_performance_test") return op;
          const hasExplicit = Boolean(op.testcaseId || op.externalId || op.testcaseIds?.length || op.externalIds?.length);
          return {
            ...op,
            ...(op.type !== "create_performance_test" && !hasExplicit && selectedTestcaseIds?.length ? { testcaseIds: selectedTestcaseIds } : {}),
            ...(op.targetUrl || !urlInMessage ? {} : { targetUrl: urlInMessage }),
          };
        });
      }
      return normalized;
    } catch (err) {
      const errorDetail = this.extractAiErrorMessage(err);
      if (this.isZyraTimeoutError(err)) {
        // Nothing was resolved yet — routing itself never answered — so there is nothing to skip on
        // resume; continueZyraChatMessage just retries buildZyraChatDecision from this same message.
        onStage?.(ZYRA_TRACE_CURRENT_STEP, { status: "timed_out", timeoutMs: LegacyService.ZYRA_ROUTER_TIMEOUT_MS }, "update");
        recordGeneration(trace, { name: "router", provider, model, input: { message }, errorMessage: "timeout" });
        endZyraTurn(trace, { reply: "timeout", actionType: "timeout" });
        await this.logProjectActivity(projectId, userId, "zyra_chat_timeout", "zyra_chat", sessionId, "Zyra chat", { stage: "routing", timeoutMs: LegacyService.ZYRA_ROUTER_TIMEOUT_MS });
        return this.zyraTimedOutDecision("router", message, userMessageId, existingTestcases.length);
      }
      // The open step, not "routing" by name: the jira tool's own summarizing call fails here too.
      // errorDetail is what the degraded reply already tells the user.
      onStage?.(ZYRA_TRACE_CURRENT_STEP, { status: "failed", reason: errorDetail }, "update");
      recordGeneration(trace, { name: "router", provider, model, input: { message }, errorMessage: errorDetail });
      endZyraTurn(trace, { reply: errorDetail, actionType: "error" });
      await this.logProjectActivity(projectId, userId, "zyra_chat_ai_failed", "zyra_chat", sessionId, "Zyra chat", { message: errorDetail, stage: "routing" });
      return this.zyraDegradedDecision(message, existingTestcases, errorDetail);
    }
  }

  /*
   * Authors the drafts for a routed 'create' turn, and is the single place that decides what happens
   * when that call fails — shared by the live chat turn (buildZyraChatDecision) and by
   * continueZyraChatMessage's resume-from-generate path, so "timed out the first time" and "timed out
   * again on resume" go through identical handling rather than two hand-maintained copies.
   *
   * A genuine error (truncated JSON, no usable drafts) still gets the existing one-retry-at-a-smaller-
   * batch treatment. A TIMEOUT does not: retrying immediately inside the same request would make the
   * user sit through a second multi-minute wait with no more feedback than the first, which is the
   * exact complaint this exists to fix. A timeout instead returns immediately with a resumable
   * checkpoint — the user decides when to wait again, via Continue.
   */
  private async zyraHandleChatCreate(params: {
    projectId: string;
    userId: string;
    sessionId: string;
    provider: string;
    model: string;
    key: Body;
    message: string;
    userMessageId?: string;
    knowledgeForChat: Array<{ title: string; content: string; citation?: ZyraKnowledgeCitation }>;
    existingTestcases: ZyraGenerationInput["existingTestcases"];
    mentionedJiraKeys: string[];
    projectTestcaseRange: string;
    suites: Array<{ id: string; name: string }>;
    conversation: string;
    routedSuite: { id?: string; name?: string } | null;
    routedCount: ZyraRoutedCount;
    mentionedJira: Array<{ key: string; summary: string; description: string }>;
    capabilities: ZyraCapabilities;
    bugsForChat?: ZyraGenerationInput["bugs"];
    onStage?: ZyraOnStage;
    trace?: TurnHandle;
    knowledgeConfidence?: RagRetrievalConfidence;
    // Handed to an exhaustive plan so its background batches keep this turn's sources.
    contextRefs?: ZyraTurnContextRefs;
  }): Promise<ZyraChatDecision> {
    const {
      projectId, userId, sessionId, provider, model, key, message, userMessageId,
      knowledgeForChat, existingTestcases, mentionedJiraKeys, projectTestcaseRange, suites,
      conversation, routedSuite, routedCount, mentionedJira, capabilities, bugsForChat, onStage, trace,
      knowledgeConfidence, contextRefs
    } = params;
    onStage?.("generating", { requestedCount: routedCount?.requestedCount ?? null, suiteName: routedSuite?.name ?? null });
    try {
      const decision = await this.generateZyraChatCreateDecision({
        projectId, userId, sessionId, provider, model, key, message,
        knowledge: knowledgeForChat, existingTestcases, jiraIssueKeys: mentionedJiraKeys,
        projectTestcaseRange, suites, conversation, routedSuite, routedCount,
        // Already resolved for this turn — reuse instead of a second lookup.
        jira: mentionedJira,
        bugs: bugsForChat,
        trace,
        knowledgeConfidence,
        contextRefs
      });
      onStage?.("generating", { draftedCount: LegacyService.zyraDraftedCount(decision) }, "update");
      // A question generated nothing, so there is nothing for the storage gate to call suggestions.
      return decision.options ? decision : this.applyStorageGateToGenerated(decision, capabilities);
    } catch (err) {
      if (this.isZyraTimeoutError(err)) {
        // Recomputed rather than threaded through the call above — chatTestcasePlan is pure and
        // this must resolve to exactly the requestedCount generateZyraChatCreateDecision just used,
        // so the reported budget matches the one the failed call actually ran under.
        // A plan's first batch is sized by the project's range (startZyraChatPlan), not by requestedCount.
        const timedPlan = this.chatTestcasePlan(message, projectTestcaseRange, routedCount);
        const generateTimeoutMs = LegacyService.zyraGenerateTimeoutMs(
          timedPlan.testcaseRange === "all" ? LegacyService.zyraBatchSize(projectTestcaseRange) : timedPlan.requestedCount
        );
        await this.logProjectActivity(projectId, userId, "zyra_chat_timeout", "zyra_chat", sessionId, "Zyra chat", { stage: "generation", timeoutMs: generateTimeoutMs });
        onStage?.("generating", { status: "timed_out", timeoutMs: generateTimeoutMs }, "update");
        return this.zyraTimedOutDecision("generate", message, userMessageId, existingTestcases.length, { routedSuite, routedCount }, generateTimeoutMs);
      }
      // Generation is a second call and can fail on its own (truncated JSON, no usable drafts)
      // after the router already succeeded.
      const detail = this.extractAiErrorMessage(err);
      // The failed attempt's provider response, if one arrived, was still billed — see
      // generateZyraWithOpenAi/Anthropic's zyraUsage on the thrown error.
      const failedUsage = (err as { zyraUsage?: { input?: number; output?: number; total?: number } } | null)?.zyraUsage;
      if (failedUsage) await this.recordZyraTokenUsage(projectId, "chat_generate", provider, model, failedUsage);
      await this.logProjectActivity(projectId, userId, "zyra_chat_ai_failed", "zyra_chat", sessionId, "Zyra chat", { message: detail, stage: "generation" });

      const attempt = LegacyService.zyraAttemptSummary({
        requestedCount: Number(routedCount?.requestedCount) || null,
        knowledgeCount: knowledgeForChat.length,
        jiraCount: mentionedJira.length,
        suiteName: routedSuite?.name ?? null
      });

      /*
       * One retry, with a deliberately different approach rather than the same call again.
       *
       * The failure this path sees most is a response that arrived truncated — which is a
       * function of how much was asked for, so repeating the identical request is the one thing
       * guaranteed not to help. The retry asks for a small batch instead, and the reply says the
       * first attempt failed and that this is a narrowed second attempt: a user who asked for 20
       * and receives 5 is owed the reason, and finding out from the count alone is not that.
       */
      // The user-facing cause, not the raw `detail` (parser wording) — see zyraFailureReply below.
      onStage?.("generating", { status: "failed", reason: LegacyService.zyraFailureCause(detail).cause }, "update");
      onStage?.("generating", { requestedCount: LegacyService.ZYRA_RETRY_BATCH, suiteName: routedSuite?.name ?? null, retry: true });
      try {
        const retried = await this.generateZyraChatCreateDecision({
          projectId, userId, sessionId, provider, model, key, message,
          knowledge: knowledgeForChat, existingTestcases, jiraIssueKeys: mentionedJiraKeys,
          projectTestcaseRange, suites, conversation,
          routedSuite,
          routedCount: { requestedCount: LegacyService.ZYRA_RETRY_BATCH, exhaustive: false },
          jira: mentionedJira,
          bugs: bugsForChat,
          trace,
          knowledgeConfidence,
          contextRefs
        });
        onStage?.("generating", { draftedCount: LegacyService.zyraDraftedCount(retried) }, "update");
        const gated = this.applyStorageGateToGenerated(retried, capabilities);
        const { cause } = LegacyService.zyraFailureCause(detail);
        await this.logProjectActivity(projectId, userId, "zyra_chat_ai_retried", "zyra_chat", sessionId, "Zyra chat", {
          message: detail,
          stage: "generation_retry",
          batch: LegacyService.ZYRA_RETRY_BATCH
        });
        return {
          ...gated,
          reply: zyraReplyLanguage() === "ru" ? ZYRA_RU.retryNarrowed(attempt, cause, LegacyService.ZYRA_RETRY_BATCH, gated.reply) : [
            `⚠️ My first attempt to ${attempt} didn't work — ${cause}.`,
            `I changed approach and tried again with a smaller batch of ${LegacyService.ZYRA_RETRY_BATCH}. That went through:`,
            "",
            gated.reply,
            "",
            "Ask me to continue and I'll add the rest in batches this size."
          ].join("\n"),
          reasoningSummary: zyraReplyLanguage() === "ru"
            ? `Первая попытка генерации не удалась (${detail}); повтор с пакетом из ${LegacyService.ZYRA_RETRY_BATCH}. ${gated.reasoningSummary}`
            : `First generation attempt failed (${detail}); retried with a ${LegacyService.ZYRA_RETRY_BATCH}-case batch. ${gated.reasoningSummary}`
        };
      } catch (retryErr) {
        if (this.isZyraTimeoutError(retryErr)) {
          const retryTimeoutMs = LegacyService.zyraGenerateTimeoutMs(LegacyService.ZYRA_RETRY_BATCH);
          await this.logProjectActivity(projectId, userId, "zyra_chat_timeout", "zyra_chat", sessionId, "Zyra chat", { stage: "generation_retry", timeoutMs: retryTimeoutMs });
          onStage?.("generating", { status: "timed_out", timeoutMs: retryTimeoutMs }, "update");
          return this.zyraTimedOutDecision("generate", message, userMessageId, existingTestcases.length, {
            routedSuite,
            routedCount: { requestedCount: LegacyService.ZYRA_RETRY_BATCH, exhaustive: false }
          }, retryTimeoutMs);
        }
        const retryDetail = this.extractAiErrorMessage(retryErr);
        const retryFailedUsage = (retryErr as { zyraUsage?: { input?: number; output?: number; total?: number } } | null)?.zyraUsage;
        if (retryFailedUsage) await this.recordZyraTokenUsage(projectId, "chat_generate", provider, model, retryFailedUsage);
        await this.logProjectActivity(projectId, userId, "zyra_chat_ai_failed", "zyra_chat", sessionId, "Zyra chat", {
          message: retryDetail,
          stage: "generation_retry"
        });
        onStage?.("generating", { status: "failed", reason: LegacyService.zyraFailureCause(retryDetail || detail).cause }, "update");
        /*
         * The router's own reply is NOT reused here any more.
         *
         * Basecamp 10231923903: this used to read `⚠️ I couldn't produce the test cases … nothing
         * was saved.\n\n${answer.reply}`. On a create turn the router has already written its reply
         * as though generation would follow — "Created 7 test cases covering passwordless biometric
         * login…" — so the user was shown a failure and a success, in that order, about the same
         * request. The 2026-07-31 "degrade to the router's answer" behaviour was right for a
         * ROUTING failure, where the answer is all there is; after a create routing the answer is
         * prose about work that did not happen.
         *
         * Basecamp 10231965612: the wording is the user's now, not the parser's. `detail` ("AI
         * testcase generation returned invalid JSON") stays in reasoningSummary and the activity
         * log, where whoever is debugging it will look — it is not something to put in front of
         * someone who asked for test cases.
         */
        return {
          reply: LegacyService.zyraFailureReply(attempt, retryDetail || detail, true),
          reasoningSummary: zyraReplyLanguage() === "ru"
            ? `Генерация не удалась после маршрутизации (${detail}); уменьшенный повтор тоже не удался (${retryDetail}). ${this.defaultReasoningSummary(existingTestcases.length)}`
            : `Generation failed after routing (${detail}); the narrowed retry also failed (${retryDetail}). ${this.defaultReasoningSummary(existingTestcases.length)}`,
          actionType: "answer",
          operations: [],
          testcases: []
        };
      }
    }
  }

  /*
   * The reply for a provider call that genuinely never answered (see ZYRA_ROUTER_TIMEOUT_MS /
   * ZYRA_GENERATE_TIMEOUT_MS) — sendZyraChatMessage persists this as status 'timed_out' with the
   * checkpoint attached, rather than 'completed'. It is deliberately NOT phrased as a failure: nothing
   * is known to be wrong, the call just didn't finish in time, and the reply says exactly that plus
   * what happens next.
   */
  private zyraTimedOutDecision(
    stage: ZyraResumeCheckpoint["stage"],
    message: string,
    userMessageId: string | undefined,
    existingCount: number,
    resumeState?: { routedSuite: { id?: string; name?: string } | null; routedCount: ZyraRoutedCount },
    // The actual budget that call ran under — the generate stage's is now sized to how many
    // testcases were requested (see zyraGenerateTimeoutMs), so it's no longer a single constant
    // this function can look up by stage name alone. Defaults to the router's fixed budget, the
    // only stage that still has just one.
    timeoutMs: number = LegacyService.ZYRA_ROUTER_TIMEOUT_MS
  ): ZyraChatDecision {
    const ru = zyraReplyLanguage() === "ru";
    return {
      reply: ru ? ZYRA_RU.timedOut : [
        "⏱️ I didn't hear back from the AI provider in time — nothing was created or changed, and nothing was lost.",
        "Click **Continue** below and I'll pick up right where this left off, rather than starting over."
      ].join(" "),
      reasoningSummary: ru
        ? ZYRA_RU.timedOutReasoning(stage, timeoutMs, this.defaultReasoningSummary(existingCount))
        : `Provider call timed out at stage '${stage}' after ${timeoutMs}ms. ${this.defaultReasoningSummary(existingCount)}`,
      actionType: "answer",
      operations: [],
      testcases: [],
      timedOut: true,
      resumeCheckpoint: {
        stage,
        userMessageId: userMessageId || "",
        message,
        routedSuite: resumeState?.routedSuite ?? null,
        routedCount: resumeState?.routedCount
      }
    };
  }

  /*
   * Terminal outcome for a router call that came back as unparseable JSON TWICE (the one retry in
   * buildZyraChatDecision also salvaged). Deliberately does not reuse the salvaged reply/reasoning
   * text as-is: that text is the model's genuine words, written when it believed it was emitting a
   * real decision, and can happen to use the exact honest-staging vocabulary
   * ("staged for your review") the rest of this file trusts elsewhere — passing it through here would
   * reproduce the original bug this method exists to close. Always actionType "answer", zero
   * operations, zero testcases, __salvaged true so reconcileZyraReply's ALREADY_DISCLOSED bypass
   * cannot re-open this hole from the other side.
   */
  private zyraSalvagedRouterDecision(existingCount: number): ZyraChatDecision {
    return {
      reply: zyraReplyLanguage() === "ru"
        ? ZYRA_RU.salvagedRouter
        : "My response got cut off before I could finish deciding what to do with this — nothing was created, updated, or changed. Try again, or ask for fewer test cases at once if this was a large request.",
      reasoningSummary: zyraReplyLanguage() === "ru"
        ? ZYRA_RU.salvagedReasoning(this.defaultReasoningSummary(existingCount))
        : `Router response was unparseable JSON on two consecutive attempts; only fragments of reply/reasoningSummary text could be recovered, not a structured decision. ${this.defaultReasoningSummary(existingCount)}`,
      actionType: "answer",
      operations: [],
      testcases: [],
      __salvaged: true
    };
  }

  private async applyZyraChatOperations(
    projectId: string,
    userId: string | null,
    sessionId: string,
    operations: ZyraChatDecision["operations"],
    // appendTo: stage into this existing review batch instead of a new one (a live batch's drafts).
    // live: the decision's drafts were staged live already — add only the rest, into that batch, and
    // return the whole batch as it stands. suiteCache: shared across a live batch's staging calls.
    options: { archiveConfirmed?: boolean; appendTo?: string; live?: ZyraLiveStaged; suiteCache?: ZyraSuiteCache } = {}
  ) {
    if (options.live) {
      const skip = new Set(options.live.skip);
      operations = operations.filter((_, index) => !skip.has(index));
    }
    const appendTo = options.live?.reviewRequestId ?? options.appendTo;
    const testcases: Body[] = [];
    const activity: Body[] = [];
    // create/update/archive no longer write straight to `testcases` — they're staged here and only
    // committed by an explicit zyraSave, same mechanism the Task board already uses. Populated below,
    // then flushed into one ai_generation_requests row (chat_session_id-linked) at the end of this
    // method if non-empty.
    const proposals: Body[] = [];
    // No originating human request in scope on some paths (e.g. a resumed background plan) —
    // attribute the mutation to Zyra's own agent actor id in that case instead of leaving it null.
    const actorId = await this.resolveZyraActor(userId);
    // Final hard gate: never persist an operation whose capability is disabled, regardless of what the model emitted.
    const capabilities = await this.zyraProjectCapabilities(projectId);
    const allowed = operations.filter((op) => {
      if (op.type === "create" || op.type === "update" || op.type === "archive") return capabilities.testcaseStorage;
      if (op.type === "create_suite" || op.type === "move_to_suite") return capabilities.suiteOperations;
      if (op.type === "create_run" || op.type === "update_run" || op.type === "delete_run") return capabilities.runOperations;
      if (op.type === "create_bug" || op.type === "update_bug" || op.type === "delete_bug") return capabilities.bugOperations;
      if (op.type === "generate_script" || op.type === "run_script") return capabilities.automationOperations;
      if (op.type === "create_performance_test" || op.type === "run_performance_test" || op.type === "analyze_performance_test") return capabilities.performanceOperations;
      return false;
    });
    // Ids created earlier in THIS batch — merged into fromLastPlan resolution below so a single
    // turn that both creates testcases and moves them (fromLastPlan:true) works in one shot,
    // instead of only seeing last_completed_plan from a prior turn (see resolveZyraMoveTargets).
    // Always empty now: a "create" op is staged, not written, so there is no real id yet to move.
    // A create op that also needs a specific suite should (and already can) set its own
    // suiteId/suiteName directly rather than relying on a same-turn move_to_suite.
    const createdThisTurn: string[] = [];
    // Per-suite move bookkeeping for the reply's ground-truth breakdown (see reconcileZyraReply /
    // zyraMoveBreakdownSuffix). Deliberately NOT a running count incremented as each move_to_suite op
    // executes: if the model puts the same testcase id in two different suites in one turn (a real
    // classification mistake), an incremented count would double-count it across both suites even
    // though the row can only end up in one. moveTargetIds collects every id any move op touched this
    // turn; moveSuites records which suites were targeted (and whether this turn created them); the
    // actual per-suite counts are read back from the database after the loop, once, so each id is
    // counted exactly once — under whichever suite it actually landed in.
    const moveTargetIds = new Set<string>();
    const moveSuites = new Map<string, { suiteName: string; created: boolean }>();
    // How many EXPLICITLY named move targets (by external id / internal id) across every
    // move_to_suite op this turn failed to resolve to a real row — see resolveZyraMoveTargets'
    // requestedCount (null for allExisting/fromLastPlan, which name no fixed count to fall short
    // of). reconcileZyraReply folds this into its partial-application check: previously, a move
    // naming 5 ids where only 2 resolved counted as "1 operation, 2 rows applied" — never fewer
    // rows than operations, so the "N of M applied" warning could never fire for a partially-
    // resolved move, and the model's (possibly inflated) claim passed through with only the quiet
    // moveBreakdown footer underneath it to contradict it.
    let unresolvedMoveTargetCount = 0;
    // A per-turn ceiling still bounds a model that emits junk, but it used to sit at 10 — below
    // what a single legitimate generation batch produces (chatTestcasePlan allows up to
    // ZYRA_CHAT_MAX_REQUESTED), so asking for 15 test cases saved 10 of them and said 15.
    // Truncation is now both rarer and reported, never silent.
    const dropped = allowed.length - Math.min(allowed.length, LegacyService.ZYRA_CHAT_MAX_OPERATIONS);
    if (dropped > 0) {
      activity.push({
        actor: "agent",
        title: "Skipped some operations",
        detail: `${dropped} operation(s) beyond the ${LegacyService.ZYRA_CHAT_MAX_OPERATIONS}-per-message limit were not applied.`,
        createdAt: new Date().toISOString()
      });
    }
    // Each create op files into a suite, and a batch's drafts nearly always share one: looked up once
    // per call rather than once per draft. A batch of 100 used to make 100 identical, sequential round
    // trips to the hosted database — about 30 s of a batch's staging (zyra_chat_messages.trace,
    // 2026-10-13). A suite this call created is reported and logged once, as before.
    const createSuiteById: Map<string, Awaited<ReturnType<LegacyService["getProjectSuite"]>>> = options.suiteCache?.byId ?? new Map();
    const createSuiteByName: Map<string, Awaited<ReturnType<LegacyService["resolveOrCreateSuiteByName"]>>> = options.suiteCache?.byName ?? new Map();
    for (const op of allowed.slice(0, LegacyService.ZYRA_CHAT_MAX_OPERATIONS)) {
      // F5: this loop is not one transaction — each operation below issues its own independent
      // DB statement(s) (see moveTargetIds' own comment above for why move counts are read back
      // after the loop rather than accumulated live). Before this try/catch, an exception partway
      // through operation N (a dropped connection, a real DB error) propagated out of this whole
      // method uncaught: whatever operations 1..N-1 already committed stayed committed, but the
      // turn produced no reply at all — ground truth was partial success, the user saw a hard
      // failure. Caught per-operation so one bad operation is recorded and skipped, never silently
      // discards what already succeeded, and the turn still ends with a real, reconciled reply.
      // Deliberately NOT re-indented below (a ~200-line body) to keep this a minimal, reviewable
      // diff rather than a whitespace-only rewrite of the whole loop.
      try {
        if (op.type === "create" && op.draft) {
          // A create op may name a target suite directly (op.suiteId / op.suiteName) so a new
          // testcase can land in the right suite in the same step, mirroring how the Task-based
          // flow (zyraSave) resolves a suite before creating — chat creates used to always land
          // unassigned (suite_id NULL) because this resolution never happened.
          let suiteId: string | null = null;
          if (op.suiteId) {
            if (!createSuiteById.has(op.suiteId)) createSuiteById.set(op.suiteId, await this.getProjectSuite(projectId, op.suiteId));
            const suite = createSuiteById.get(op.suiteId);
            suiteId = suite ? suite.id : null;
          }
          // No suite named — or one named that no longer resolves — stages in Zyra's own suite rather
          // than landing unassigned. The case is a real, openable, runnable row either way; what
          // changes is that it is now identifiable as an unfiled agent draft.
          const suiteName = op.suiteName || (suiteId ? null : LegacyService.ZYRA_DRAFT_SUITE_NAME);
          if (!suiteId && suiteName) {
            const known = createSuiteByName.get(suiteName);
            // Only the lookup that created it says so — every later draft finds it existing.
            const suite = known ? { ...known, created: false } : await this.resolveOrCreateSuiteByName(projectId, suiteName);
            if (!known) createSuiteByName.set(suiteName, suite);
            suiteId = suite.id;
            if (suite.created) {
              activity.push({ actor: "agent", title: "Created suite", detail: suite.name, createdAt: new Date().toISOString() });
              await this.logProjectActivity(projectId, actorId, "zyra_suite_created", "suite", suite.id, suite.name, { source: "zyra_chat", reason: op.reason || null });
            }
          }
          const draftPayload = {
            suiteId,
            title: op.draft.title,
            description: op.draft.description || op.draft.expectedSummary || "",
            preconditions: op.draft.preconditions || "",
            stepsJson: this.safeSteps(op.draft.stepsJson || op.draft.steps),
            testData: op.draft.testData || "",
            priority: op.draft.priority || TESTCASE_PRIORITY_NOT_SET,
            severity: op.draft.severity || null,
            type: op.draft.type || "Functional",
            status: op.draft.status || "Draft",
            component: op.draft.component || null,
            jiraIssueKey: op.draft.jiraIssueKey || null,
            // Already resolved+verified by generateZyraChatTestcasesWithAi before this op ever
            // reached the router's operations array — never re-trusted from raw model output here.
            sourceRefs: Array.isArray(op.draft.sourceRefs) ? op.draft.sourceRefs : [],
            // Same reasoning as sourceRefs above: already validated by normalizeZyraTechniques at
            // generation time. Without this, a chat-confirmed create silently lost its technique
            // tags the moment it was staged — chatDraftRow's own allowlist was necessary but not
            // sufficient, since this object (not the model's original draft) is what actually gets
            // persisted into generated_payload and re-read later.
            techniques: Array.isArray(op.draft.techniques) ? op.draft.techniques : []
          };
          // Staged only — no insert, no external-id allocation, nothing to collide on yet. The
          // draft is committed (and a real external id allocated) only by zyraSave, which is also
          // where a 23505 collision can occur and is retried at the batch level.
          proposals.push({ opType: "create", draft: draftPayload, reason: op.reason || "" });
          testcases.push({
            ...this.chatDraftRow(draftPayload, "proposed-create", op.reason),
            draftIndex: proposals.length - 1
          });
          activity.push({ actor: "agent", title: "Drafted testcase for review", detail: draftPayload.title || "Untitled test case", createdAt: new Date().toISOString() });
        } else if (op.type === "archive" && (op.allExisting || op.externalIds?.length || op.testcaseIds?.length)) {
          // A set-wide archive ("delete all the test cases", or several named ids): resolved against
          // the live repository the same way move_to_suite resolves its targets, then staged as one
          // proposed-archive per test case — exactly the proposal shape the single-case branch below
          // stages, so the review panel lists every case and nothing changes until zyraSave.
          const { targets, requestedCount } = await this.resolveZyraMoveTargets(projectId, sessionId, op, null);
          const rows = targets.length
            ? (await this.db.query(
              "SELECT * FROM testcases WHERE project_id = $1 AND id = ANY($2::uuid[]) AND deleted_at IS NULL ORDER BY created_at ASC",
              [projectId, targets.map((target) => target.id)]
            )).rows.map((row) => toCamel(row))
            : [];
          const toArchive = rows.filter((row) => row.status !== "Archived");
          const alreadyArchived = rows.length - toArchive.length;
          const missing = requestedCount === null ? 0 : Math.max(0, requestedCount - rows.length);
          const fields = { status: "Archived" };
          for (const row of toArchive) {
            proposals.push({ opType: "archive", testcaseId: row.id, externalId: row.externalId, fields, reason: op.reason || "" });
            testcases.push({ ...this.chatTestcaseRow({ ...row, ...fields }, "proposed-archive", op.reason), draftIndex: proposals.length - 1 });
          }
          if (toArchive.length) {
            activity.push({ actor: "agent", title: "Drafted archive for review", detail: `${toArchive.length} test case(s) staged for archiving.`, createdAt: new Date().toISOString() });
          }
          // Same "Could not …" shape the single-case branch uses, so reconcileZyraReply reports it
          // instead of letting the reply claim everything was staged.
          if (!toArchive.length || missing) {
            activity.push({
              actor: "agent",
              title: "Could not archive testcases",
              detail: !toArchive.length
                ? (op.allExisting ? "There are no active test cases in this project to archive." : "None of the named test cases exist in this project or are still active, so there was nothing to archive.")
                : `${missing} of the named test case(s) do not exist in this project, so they were not staged.`,
              createdAt: new Date().toISOString()
            });
          }
          if (alreadyArchived) {
            activity.push({ actor: "agent", title: "Skipped archived testcases", detail: `${alreadyArchived} named test case(s) were already archived.`, createdAt: new Date().toISOString() });
          }
        } else if ((op.type === "update" || op.type === "archive") && (op.testcaseId || op.externalId)) {
          const found = await this.findProjectTestcase(projectId, op.testcaseId, op.externalId);
          if (!found) {
            // Same failure shape move_to_suite already guards below: bailing with a bare `continue`
            // leaves no activity entry and no signal that this op was dropped, while the model's reply
            // can still describe it as done. reconcileZyraReply's partial-count branch already scans
            // activity for "could not|skipped" (see zyraMoveBreakdownSuffix's sibling below), so this
            // reason surfaces in the chat reply with no other change needed.
            activity.push({
              actor: "agent",
              title: `Could not ${op.type} testcase`,
              detail: `${op.testcaseId || op.externalId} does not exist in this project, so there was nothing to ${op.type}.`,
              createdAt: new Date().toISOString()
            });
            continue;
          }
          const row = await this.getTestCase(found.id);
          const fields = op.type === "archive" ? { status: "Archived" } : this.zyraEffectiveUpdateFields(this.sanitizeZyraUpdateFields(op.fields || {}), row);
          // An update with nothing left to change is not staged. It used to be: a card showing the test
          // case exactly as it is, under a reply describing a rewrite that was never carried in `fields`.
          // The "Could not ..." title is what reconcileZyraReply reads to tell the user nothing was staged.
          if (op.type === "update" && !Object.keys(fields).length) {
            activity.push({
              actor: "agent",
              title: "Could not update testcase",
              // authoringError: the drafting step itself failed (timeout/provider error) for this case —
              // a different situation from a draft that genuinely changed nothing.
              detail: op.authoringError || `${row.externalId}: the proposed update did not change any field, so nothing was staged for it.`,
              createdAt: new Date().toISOString()
            });
            continue;
          }
          // Staged only — the real row is untouched until zyraSave applies `fields` to it.
          // sourceRefs: what informed THIS change (authorZyraUpdates). Stored beside `fields`, not in
          // them — they describe the proposal, and Save applies `fields` only, exactly as before.
          proposals.push({ opType: op.type, testcaseId: found.id, externalId: row.externalId, fields, reason: op.reason || "", ...(op.sourceRefs?.length ? { sourceRefs: op.sourceRefs } : {}) });
          const action = op.type === "archive" ? "proposed-archive" : "proposed-update";
          // The review row previews what the case will look like AFTER saving (row + fields merged),
          // not its current state — `row` alone would show what's about to change as if it already had.
          const preview = { ...row, ...(fields.stepsJson !== undefined ? { steps: fields.stepsJson } : {}), ...fields, ...(op.sourceRefs?.length ? { sourceRefs: op.sourceRefs } : {}) };
          testcases.push({ ...this.chatTestcaseRow(preview, action, op.reason), draftIndex: proposals.length - 1 });
          activity.push({ actor: "agent", title: `Drafted ${op.type} for review`, detail: `${row.externalId} ${row.title}`, createdAt: new Date().toISOString() });
        } else if (op.type === "create_suite" && op.suiteName) {
          const suite = await this.resolveOrCreateSuiteByName(projectId, op.suiteName);
          activity.push({ actor: "agent", title: suite.created ? "Created suite" : "Suite already exists", detail: suite.name, createdAt: new Date().toISOString() });
          if (suite.created) {
            await this.logProjectActivity(projectId, actorId, "zyra_suite_created", "suite", suite.id, suite.name, { source: "zyra_chat", reason: op.reason || null });
          }
        } else if (op.type === "move_to_suite" && (op.suiteName || op.suiteId)) {
          const suite = op.suiteId
            ? await this.getProjectSuite(projectId, op.suiteId)
            : await this.resolveOrCreateSuiteByName(projectId, String(op.suiteName));
          if (!suite) continue;
          let matchedAnything = false;
          let patchedTotal = 0;

          // fromLastPlan can resolve to a batch that is still just staged drafts (the common case
          // right after a generation — "save them to <suite>"), to a batch that was already saved via
          // zyraSave earlier, or to both at once (a multi-batch plan, part saved, part not). A staged
          // draft has no row in `testcases` at all, so there is nothing there for a DB move to act on
          // — the only thing "move it" can honestly mean for one is "point it at this suite for when
          // you do save it", which is exactly what this patches, directly in the pending
          // ai_generation_requests row(s), never auto-saving it.
          if (op.fromLastPlan) {
            // zyraPendingCreateBatches is an unlocked candidate list only — the actual read-modify-
            // write happens per-batch in patchZyraPendingBatchSuite, under the same row lock
            // zyraSaveAttempt takes, so a Save landing concurrently (a separate request, not covered
            // by sendZyraChatMessage's per-session processing_since claim) can never be overwritten by
            // a stale pre-save copy of generated_payload — see that method's comment for what a lost
            // update here would actually do (resurrect an already-saved draft, duplicating it on the
            // next Save).
            const pendingBatches = await this.zyraPendingCreateBatches(projectId, sessionId);
            for (const batch of pendingBatches) {
              const patched = await this.patchZyraPendingBatchSuite(projectId, batch.reviewRequestId, suite.id);
              if (!patched) continue;
              patchedTotal += patched.patchedCount;
              patched.updatedDrafts.forEach((entry, index) => {
                const row = entry as Body;
                if (row.opType !== "create") return;
                testcases.push({
                  ...this.chatDraftRow(row.draft as Body, "proposed-create", String(row.reason || "")),
                  draftIndex: index,
                  reviewRequestId: batch.reviewRequestId
                });
              });
            }
            if (patchedTotal > 0) {
              matchedAnything = true;
              activity.push({
                actor: "agent",
                title: `Set suite for ${patchedTotal} pending draft(s)`,
                detail: `${patchedTotal} unsaved draft(s) from your last generation will be filed into "${suite.name}" once you save them — still not written to the repository.`,
                createdAt: new Date().toISOString()
              });
            }
          }

          const moveResolution = await this.resolveZyraMoveTargets(projectId, sessionId, op, suite.id, createdThisTurn);
          const targets = moveResolution.targets;
          if (moveResolution.requestedCount !== null && targets.length < moveResolution.requestedCount) {
            const missing = moveResolution.requestedCount - targets.length;
            unresolvedMoveTargetCount += missing;
            // The full-failure case (targets.length === 0) is already covered by the "No testcases
            // matched" entry below (matchedAnything stays false) — this is specifically the PARTIAL
            // case, which had no activity entry and no reconcileZyraReply signal at all before this
            // fix: some of the named ids resolved, so `!matchedAnything` never fires, and nothing
            // else here ever compared "how many were named" against "how many resolved".
            if (targets.length > 0) {
              activity.push({
                actor: "agent",
                title: "Some testcases could not be moved",
                detail: `${missing} of ${moveResolution.requestedCount} requested testcase(s) could not be found in this project and were skipped when moving into "${suite.name}".`,
                createdAt: new Date().toISOString()
              });
            }
          }
          if (targets.length) {
            matchedAnything = true;
            const movedIds = targets.map((target) => target.id);
            for (const id of movedIds) moveTargetIds.add(id);
            await this.db.query(
              "UPDATE testcases SET suite_id = $2, updated_by = $4, updated_at = now() WHERE project_id = $1 AND id = ANY($3::uuid[]) AND deleted_at IS NULL",
              [projectId, suite.id, movedIds, actorId]
            );
            for (const target of targets.slice(0, 25)) {
              const row = await this.getTestCase(target.id);
              testcases.push(this.chatTestcaseRow(row, "moved", op.reason || `Moved to suite ${suite.name}`));
            }
            activity.push({ actor: "agent", title: `Moved ${movedIds.length} testcase(s) to suite`, detail: `${suite.name}${"created" in suite && suite.created ? " (created)" : ""}`, createdAt: new Date().toISOString() });
            await this.logProjectActivity(projectId, actorId, "zyra_moved_to_suite", "suite", suite.id, suite.name, { source: "zyra_chat", movedCount: movedIds.length, testcaseIds: movedIds, reason: op.reason || null });
            await this.suitesCache.invalidate(projectId);
            await this.testcasesListCache.invalidate(projectId);
          }

          // zyraMoveBreakdownSuffix's footer is DB-move ground truth ("Moved to suites (actual)") — it
          // must never register a suite that was ONLY touched via the pending-draft patch above, or the
          // footer reads "Suite: 0 (none matched)" directly alongside reviewHint's true "N staged for
          // review, will be filed into Suite" for the very same turn, a self-contradiction of exactly
          // the shape the 2026-09-02 moveBreakdown fix (see this doc's changelog) exists to prevent.
          // Still registered at 0 when NOTHING matched either path, preserving the original "a suite
          // the model claimed to move cases into must not silently disappear from the breakdown" intent
          // for a genuine total failure.
          if (targets.length || !matchedAnything) {
            const existingMoveSuite = moveSuites.get(suite.id);
            moveSuites.set(suite.id, {
              suiteName: suite.name,
              created: existingMoveSuite?.created || ("created" in suite && !!suite.created)
            });
          }

          if (!matchedAnything) {
            // resolveOrCreateSuiteByName above may have just created the suite, so bailing silently
            // here left a new empty suite behind with no activity entry and no signal that the move
            // matched nothing — while the model's reply still announced a successful save.
            activity.push({
              actor: "agent",
              title: "No testcases matched",
              detail: `Nothing was moved into "${suite.name}" — the requested testcases do not exist in this project yet.`,
              createdAt: new Date().toISOString()
            });
          }
        } else if (op.type === "create_run") {
          const fields = (op.fields && typeof op.fields === "object" ? op.fields : {}) as Body;
          const name = String(op.runName || fields.name || "Untitled run").trim();
          const created = await this.createCycle(projectId, { ...fields, name, ownerId: actorId });
          activity.push({ actor: "agent", title: "Created test run", detail: String(created.name || name), createdAt: new Date().toISOString() });
          await this.logProjectActivity(projectId, actorId, "zyra_run_created", "cycle", String(created.id), String(created.name || name), { source: "zyra_chat", reason: op.reason || null });
        } else if (op.type === "update_run" || op.type === "delete_run") {
          const targetRes = op.runId
            ? await this.db.query("SELECT id, name FROM cycles WHERE project_id = $1 AND id = $2 AND deleted_at IS NULL LIMIT 1", [projectId, op.runId])
            : op.runName
              ? await this.db.query("SELECT id, name FROM cycles WHERE project_id = $1 AND LOWER(name) = LOWER($2) AND deleted_at IS NULL ORDER BY created_at DESC LIMIT 1", [projectId, op.runName])
              : { rows: [] as Body[] };
          const cycle = targetRes.rows[0];
          if (!cycle) {
            activity.push({ actor: "agent", title: "Test run not found", detail: op.runName || op.runId || "Unknown test run", createdAt: new Date().toISOString() });
          } else if (op.type === "update_run") {
            const fields = (op.fields && typeof op.fields === "object" ? op.fields : {}) as Body;
            await this.updateCycle(String(cycle.id), actorId, fields);
            const updatedName = String(fields.name || cycle.name);
            activity.push({ actor: "agent", title: "Updated test run", detail: updatedName, createdAt: new Date().toISOString() });
            await this.logProjectActivity(projectId, actorId, "zyra_run_updated", "cycle", String(cycle.id), updatedName, { source: "zyra_chat", reason: op.reason || null });
          } else {
            await this.deleteCycle(String(cycle.id), actorId);
            activity.push({ actor: "agent", title: "Deleted test run", detail: String(cycle.name), createdAt: new Date().toISOString() });
            await this.logProjectActivity(projectId, actorId, "zyra_run_deleted", "cycle", String(cycle.id), String(cycle.name), { source: "zyra_chat", reason: op.reason || null });
          }
        } else if (op.type === "create_bug") {
          const fields = (op.fields && typeof op.fields === "object" ? op.fields : {}) as Body;
          const title = String(op.bugTitle || fields.title || "Untitled bug").trim();
          const created = await this.createBug(projectId, actorId, { ...fields, title });
          activity.push({ actor: "agent", title: "Created bug", detail: `${created.externalId || ""} ${created.title || title}`.trim(), createdAt: new Date().toISOString() });
          await this.logProjectActivity(projectId, actorId, "zyra_bug_created", "bug", String(created.id), String(created.title || title), { source: "zyra_chat", reason: op.reason || null });
        } else if (op.type === "update_bug" || op.type === "delete_bug") {
          const targetRes = op.bugId
            ? await this.db.query("SELECT id, external_id, title FROM bugs WHERE project_id = $1 AND id = $2 AND deleted_at IS NULL LIMIT 1", [projectId, op.bugId])
            : op.bugExternalId
              ? await this.db.query("SELECT id, external_id, title FROM bugs WHERE project_id = $1 AND LOWER(external_id) = LOWER($2) AND deleted_at IS NULL LIMIT 1", [projectId, op.bugExternalId])
              : op.bugTitle
                ? await this.db.query("SELECT id, external_id, title FROM bugs WHERE project_id = $1 AND LOWER(title) = LOWER($2) AND deleted_at IS NULL ORDER BY created_at DESC LIMIT 1", [projectId, op.bugTitle])
                : { rows: [] as Body[] };
          const bug = targetRes.rows[0];
          if (!bug) {
            activity.push({ actor: "agent", title: "Bug not found", detail: op.bugExternalId || op.bugTitle || op.bugId || "Unknown bug", createdAt: new Date().toISOString() });
          } else if (op.type === "update_bug") {
            const fields = (op.fields && typeof op.fields === "object" ? op.fields : {}) as Body;
            await this.updateBug(actorId, String(bug.id), fields);
            const updatedTitle = String(fields.title || bug.title);
            activity.push({ actor: "agent", title: "Updated bug", detail: `${bug.external_id || ""} ${updatedTitle}`.trim(), createdAt: new Date().toISOString() });
            await this.logProjectActivity(projectId, actorId, "zyra_bug_updated", "bug", String(bug.id), updatedTitle, { source: "zyra_chat", reason: op.reason || null });
          } else {
            await this.deleteBug(actorId, String(bug.id));
            activity.push({ actor: "agent", title: "Deleted bug", detail: `${bug.external_id || ""} ${bug.title}`.trim(), createdAt: new Date().toISOString() });
            await this.logProjectActivity(projectId, actorId, "zyra_bug_deleted", "bug", String(bug.id), String(bug.title), { source: "zyra_chat", reason: op.reason || null });
          }
        } else if (op.type === "generate_script" || op.type === "run_script") {
          const rawIds = [
            ...(op.testcaseId ? [op.testcaseId] : []),
            ...(Array.isArray(op.testcaseIds) ? op.testcaseIds : [])
          ].filter((id) => isUuid(id));
          const rawExternalIds = [
            ...(op.externalId ? [op.externalId] : []),
            ...(Array.isArray(op.externalIds) ? op.externalIds : [])
          ]
            .map((e) => String(e || "").trim().toUpperCase())
            .filter(Boolean);

          const targetCasesRes =
            rawIds.length || rawExternalIds.length
              ? await this.db.query(
                `SELECT tc.id, tc.external_id, tc.title, tc.type, tc.component,
                        sc.target_url AS script_target_url,
                        (sc.active_version_id IS NOT NULL) AS has_script
                 FROM testcases tc
                 LEFT JOIN test_scripts sc ON sc.testcase_id = tc.id AND sc.project_id = tc.project_id AND sc.framework = 'playwright-ts'
                 WHERE tc.project_id = $1
                   AND tc.deleted_at IS NULL
                   AND (
                     ($2::uuid[] IS NOT NULL AND tc.id = ANY($2::uuid[]))
                     OR ($3::text[] IS NOT NULL AND UPPER(COALESCE(tc.external_id, '')) = ANY($3::text[]))
                   )
                 ORDER BY tc.created_at ASC
                 LIMIT 10`,
                [projectId, rawIds.length ? rawIds : null, rawExternalIds.length ? rawExternalIds : null]
              )
              : { rows: [] as Body[] };

          if (!targetCasesRes.rows.length) {
            activity.push({
              actor: "agent",
              title: "No selected test cases matched",
              detail: "Select or specify at least one existing test case before generating or running Playwright automation.",
              createdAt: new Date().toISOString()
            });
          } else if (op.type === "generate_script") {
            if (!this.automationAgents) {
              activity.push({ actor: "agent", title: "Automation generator unavailable", detail: "AutomationAgentsService is not available.", createdAt: new Date().toISOString() });
            } else {
              const authRes = await this.db
                .query("SELECT login_url FROM project_automation_auth WHERE project_id = $1 LIMIT 1", [projectId])
                .catch(() => ({ rows: [] as Body[] }));
              const fallbackUrl = authRes.rows[0]?.login_url ? String(authRes.rows[0].login_url) : null;

              for (const tc of targetCasesRes.rows) {
                const resolvedUrl = op.targetUrl?.trim() || (tc.script_target_url ? String(tc.script_target_url) : null) || fallbackUrl;
                if (!resolvedUrl) {
                  activity.push({
                    actor: "agent",
                    title: `Target URL required (${tc.external_id || tc.title})`,
                    detail: "Provide a Target URL in chat or configure one on the test case script / Automation Auth settings.",
                    createdAt: new Date().toISOString()
                  });
                  continue;
                }
                const wantsHeal = Boolean(tc.has_script && op.instructions && /\b(heal|fix|repair|update)\b/i.test(op.instructions));
                const { job } = wantsHeal
                  ? await this.automationAgents.startHeal(userId, projectId, String(tc.id), {
                    targetUrl: resolvedUrl,
                    instructions: op.instructions || op.reason || null,
                    zyraSessionId: sessionId
                  })
                  : await this.automationAgents.startSingleGenerate(userId, projectId, String(tc.id), {
                    targetUrl: resolvedUrl,
                    instructions: op.instructions || op.reason || null,
                    zyraSessionId: sessionId
                  });
                const isApiCase = String(tc.type || "").trim().toUpperCase() === "API";
                activity.push({
                  actor: "agent",
                  title: wantsHeal
                    ? "Started Playwright Healer"
                    : isApiCase
                      ? "Started Playwright API Generator"
                      : "Started 3-Agent Playwright Generator",
                  detail: `${tc.external_id || tc.title} — Job ${job.id} (${resolvedUrl})`,
                  createdAt: new Date().toISOString()
                });
              }
            }
          } else {
            if (!this.scriptRunner) {
              activity.push({ actor: "agent", title: "Script runner unavailable", detail: "ScriptRunnerService is not available.", createdAt: new Date().toISOString() });
            } else {
              for (const tc of targetCasesRes.rows) {
                try {
                  const { run } = await this.scriptRunner.triggerRun(userId, projectId, String(tc.id), {
                    targetUrl: op.targetUrl?.trim() || null,
                    browser: (op.browser as "chromium" | "firefox" | "webkit" | "all" | undefined) || "chromium"
                  });
                  activity.push({
                    actor: "agent",
                    title: "Queued Playwright script run",
                    detail: `${tc.external_id || tc.title} — Run ${run.id}${run.cycleId ? ` (Cycle ${run.cycleId})` : ""}`,
                    createdAt: new Date().toISOString()
                  });
                } catch (err) {
                  activity.push({
                    actor: "agent",
                    title: `Skipped run (${tc.external_id || tc.title})`,
                    detail: err instanceof Error ? err.message : "Failed to queue script run.",
                    createdAt: new Date().toISOString()
                  });
                }
              }
            }
          }
        } else if (op.type === "create_performance_test" || op.type === "run_performance_test" || op.type === "analyze_performance_test") {
          if (!this.performanceTests) {
            activity.push({ actor: "agent", title: "Performance test service unavailable", detail: "PerformanceTestsService is not available.", createdAt: new Date().toISOString() });
          } else if (op.type === "create_performance_test") {
            const fields = (op.fields && typeof op.fields === "object" ? op.fields : {}) as Body;
            const targetUrl = String(op.targetUrl || fields.targetUrl || "").trim();
            if (!targetUrl) {
              activity.push({ actor: "agent", title: "Target URL required for k6 test", detail: "Provide a Target URL in chat to create a Grafana k6 performance test.", createdAt: new Date().toISOString() });
            } else {
              const name = String(op.performanceTestName || fields.name || `k6 Load Test (${new URL(targetUrl).hostname})`).trim().slice(0, 140);
              const created = await this.performanceTests.createTest(userId, projectId, {
                name,
                description: op.reason || `Created by Zyra Chat for ${targetUrl}`,
                mode: "builder",
                builderConfig: {
                  targetUrl,
                  method: (String(fields.method || "GET").toUpperCase() as "GET" | "POST" | "PUT" | "PATCH" | "DELETE"),
                  loadProfile: (fields.loadProfile as "fixed" | "ramping" | "constant-arrival-rate") || "fixed",
                  vus: Number(fields.vus ?? 10),
                  durationSec: Number(fields.durationSec ?? 30),
                  targetRps: fields.targetRps !== undefined ? Number(fields.targetRps) : null,
                  p95ThresholdMs: fields.p95ThresholdMs !== undefined ? Number(fields.p95ThresholdMs) : 500,
                  errorRateThresholdPct: fields.errorRateThresholdPct !== undefined ? Number(fields.errorRateThresholdPct) : 5,
                  abortOnFail: Boolean(fields.abortOnFail),
                  customMetrics: fields.customMetrics !== false,
                  headers: (fields.headers && typeof fields.headers === "object" ? fields.headers : {}) as Record<string, string>,
                  body: typeof fields.body === "string" ? fields.body : null
                }
              });
              activity.push({
                actor: "agent",
                title: "Created k6 performance test",
                detail: `${created.test.name} (${created.test.id}) — ${targetUrl}`,
                createdAt: new Date().toISOString()
              });
              await this.logProjectActivity(projectId, actorId, "zyra_performance_created", "performance_test", created.test.id, created.test.name, { source: "zyra_chat" });
            }
          } else {
            const { list } = await this.performanceTests.listTests(userId, projectId);
            const targetId = op.performanceTestId?.trim();
            const targetName = op.performanceTestName?.trim().toLowerCase();
            const matched =
              (targetId && list.find((t) => t.id === targetId)) ||
              (targetName && list.find((t) => t.name.toLowerCase().includes(targetName))) ||
              list[0];
            if (!matched) {
              activity.push({ actor: "agent", title: "No performance test found", detail: "Create a k6 performance test first or specify its exact name/ID.", createdAt: new Date().toISOString() });
            } else if (op.type === "run_performance_test") {
              const { run } = await this.performanceTests.triggerRun(userId, projectId, matched.id);
              activity.push({
                actor: "agent",
                title: "Queued k6 performance run",
                detail: `${matched.name} — Run ${run.id} (${run.vus ?? 10} VUs, ${run.durationSec ?? 30}s)`,
                createdAt: new Date().toISOString()
              });
            } else {
              const latest = matched.latestRun;
              if (!latest) {
                activity.push({ actor: "agent", title: `No runs yet for ${matched.name}`, detail: "Run the k6 performance test first before analyzing results.", createdAt: new Date().toISOString() });
              } else {
                const errPct = latest.errorRate !== null ? `${(latest.errorRate * 100).toFixed(2)}%` : "—";
                activity.push({
                  actor: "agent",
                  title: `k6 Run Summary: ${matched.name} (${latest.status})`,
                  detail: `RPS: ${latest.rps ?? "—"} · p95: ${latest.p95Ms ?? "—"}ms · Avg: ${latest.avgMs ?? "—"}ms · Error: ${errPct} · Thresholds: ${latest.thresholdsPassed === null ? "—" : latest.thresholdsPassed ? "Passed" : "Failed"}`,
                  createdAt: new Date().toISOString()
                });
              }
            }
          }
        }
      } catch (err) {
        this.logger.error(`Zyra chat operation (${op.type}) failed for project ${projectId}: ${err instanceof Error ? err.message : err}`);
        activity.push({
          actor: "agent",
          title: "An operation failed unexpectedly",
          detail: `This ${op.type.replace(/_/g, " ")} operation hit an unexpected error and was skipped. Anything already applied earlier in this turn was kept.`,
          createdAt: new Date().toISOString()
        });
      }
    }
    let reviewRequestId: string | null = null;
    let appendClosed = false;
    if (appendTo) {
      const appended = await this.appendZyraReviewProposals(projectId, sessionId, appendTo, proposals);
      if (appended.closed) {
        appendClosed = true;
      } else {
        reviewRequestId = appendTo;
        for (const tc of testcases) {
          if (typeof tc.draftIndex === "number" && !tc.reviewRequestId) {
            tc.draftIndex += appended.base;
            tc.reviewRequestId = appendTo;
          }
        }
      }
    } else if (proposals.length) {
      const inserted = await this.db.query(
        `INSERT INTO ai_generation_requests
         (project_id, requested_by, provider, model, user_story, requested_count, generated_count,
          generated_payload, agent_name, task_status, chat_session_id)
         VALUES ($1,$2,'zyra_chat',NULL,$3,$4,$4,$5::jsonb,$6,'in_review',$7)
         RETURNING id`,
        [projectId, actorId, `Zyra chat proposal (session ${sessionId})`, proposals.length, JSON.stringify(proposals), ZYRA_AGENT_NAME, sessionId]
      );
      reviewRequestId = String(inserted.rows[0].id);
      // draftIndex on each row addresses generated_payload by position — set once the request
      // (and therefore its final id) exists, since it can't be known beforehand. Guarded on an
      // absent reviewRequestId (not just a numeric draftIndex) because `testcases` can also carry
      // rows the fromLastPlan branch above already stamped with a DIFFERENT, earlier batch's
      // reviewRequestId (a turn can both move an older pending batch and stage a new one) — those
      // must not be overwritten with this turn's id.
      for (const tc of testcases) {
        if (typeof tc.draftIndex === "number" && !tc.reviewRequestId) tc.reviewRequestId = reviewRequestId;
      }
      if (proposals.some((p) => (p as Body).opType === "create")) {
        await this.recordZyraPendingReviewRequest(sessionId, reviewRequestId);
      }
    }
    // An archive the user has explicitly confirmed (the router only emits one after asking — see the
    // archive rule in the router prompt — and archiveConfirmed is the server's own check of the
    // confirming message) is applied now instead of waiting in the review panel: committed through
    // zyraSave itself, so it gets exactly what the panel's Save would — one transaction, the target
    // lock and stale-target check, audit entries, cache refresh, embeddings and the ticket
    // auto-comment. Any create/update staged in the same turn stays staged for review. Archive only
    // ever sets status to Archived, which the repository can restore.
    let archivedNowCount = 0;
    const archiveIndexes = proposals.map((p, index) => ((p as Body).opType === "archive" ? index : -1)).filter((index) => index >= 0);
    if (options.archiveConfirmed && reviewRequestId && archiveIndexes.length) {
      try {
        const saved = (await this.zyraSave(projectId, userId, reviewRequestId, { selectedDraftIndexes: archiveIndexes })) as Body;
        archivedNowCount = Number(saved.savedCount) || 0;
        const archivedSet = new Set(archiveIndexes);
        // Positions the unsaved proposals now hold — zyraSave keeps them in their original order.
        const remainingIndex = new Map<number, number>();
        proposals.forEach((_, index) => {
          if (!archivedSet.has(index)) remainingIndex.set(index, remainingIndex.size);
        });
        for (const tc of testcases) {
          if (tc.reviewRequestId !== reviewRequestId || typeof tc.draftIndex !== "number") continue;
          if (archivedSet.has(tc.draftIndex)) {
            tc.action = "archived";
            delete tc.draftIndex;
            delete tc.reviewRequestId;
          } else {
            tc.draftIndex = remainingIndex.get(tc.draftIndex);
          }
        }
        if (!remainingIndex.size) reviewRequestId = null;
        activity.push({ actor: "agent", title: "Archived testcases", detail: `Archived ${archivedNowCount} test case(s) as confirmed.`, createdAt: new Date().toISOString() });
      } catch (err) {
        // Nothing was archived (zyraSave is one transaction) and the batch is still in review, so
        // the user can still Save it from the panel — say so instead of claiming it happened.
        const reason = this.extractAiErrorMessage(err) || (err instanceof Error ? err.message : String(err));
        this.logger.warn(`Confirmed Zyra archive failed for project ${projectId}: ${reason}`);
        activity.push({ actor: "agent", title: "Could not archive testcases", detail: `The confirmed archive failed and nothing was archived: ${reason}. The cases are still listed for review.`, createdAt: new Date().toISOString() });
      }
    }
    const moveBreakdown = await this.zyraMoveBreakdown(projectId, moveSuites, moveTargetIds);
    if (options.live) {
      // The whole batch as it stands — the drafts staged live and the ones added just now.
      const { rows, savedCount } = appendClosed ? { rows: [] as Body[], savedCount: 0 } : await this.zyraReviewRows(options.live.reviewRequestId);
      return {
        testcases: rows,
        activity: [...options.live.activity, ...activity],
        reviewRequestId: options.live.reviewRequestId,
        moveBreakdown,
        unresolvedMoveTargetCount,
        archivedNowCount,
        appendClosed,
        liveSavedCount: savedCount
      };
    }
    return { testcases, activity, reviewRequestId, moveBreakdown, unresolvedMoveTargetCount, archivedNowCount, appendClosed, liveSavedCount: 0 };
  }

  // Ground truth for how many testcases actually ended up in each suite a move_to_suite operation
  // targeted this turn — read back from the database after every operation has run, rather than
  // trusting the model's own count of what it moved. See applyZyraChatOperations for why this is a
  // single read-back query instead of an incremented counter (same-turn overlap correctness).
  private async zyraMoveBreakdown(
    projectId: string,
    moveSuites: Map<string, { suiteName: string; created: boolean }>,
    moveTargetIds: Set<string>
  ): Promise<Array<{ suiteId: string; suiteName: string; created: boolean; count: number }>> {
    if (!moveSuites.size) return [];
    const counts = new Map<string, number>();
    if (moveTargetIds.size) {
      const res = await this.db.query(
        `SELECT suite_id, count(*)::int AS count FROM testcases
         WHERE project_id = $1 AND id = ANY($2::uuid[]) AND deleted_at IS NULL
         GROUP BY suite_id`,
        [projectId, Array.from(moveTargetIds)]
      ).catch(() => ({ rows: [] as Body[] }));
      for (const row of res.rows) counts.set(String(row.suite_id), Number(row.count) || 0);
    }
    return Array.from(moveSuites.entries()).map(([suiteId, info]) => ({
      suiteId,
      suiteName: info.suiteName,
      created: info.created,
      count: counts.get(suiteId) || 0
    }));
  }

  private async resolveOrCreateSuiteByName(projectId: string, name: string): Promise<{ id: string; name: string; created: boolean }> {
    const trimmed = String(name || "").trim();
    const existing = await this.db.query(
      "SELECT id, name FROM suites WHERE project_id = $1 AND lower(name) = lower($2) AND deleted_at IS NULL ORDER BY position, created_at LIMIT 1",
      [projectId, trimmed]
    ).catch(() => ({ rows: [] as Body[] }));
    if (existing.rows[0]) return { id: String(existing.rows[0].id), name: String(existing.rows[0].name), created: false };
    const created = await this.createSuite(projectId, { name: trimmed }) as Body;
    return { id: String(created.id), name: String(created.name), created: true };
  }

  private async getProjectSuite(projectId: string, suiteId: string): Promise<{ id: string; name: string } | null> {
    const res = await this.db.query(
      "SELECT id, name FROM suites WHERE project_id = $1 AND id = $2::uuid AND deleted_at IS NULL LIMIT 1",
      [projectId, suiteId]
    ).catch(() => ({ rows: [] as Body[] }));
    return res.rows[0] ? { id: String(res.rows[0].id), name: String(res.rows[0].name) } : null;
  }

  // A staged `create` batch is never written to `testcases` until zyraSave, so right after
  // generating one there is no real id anywhere for `fromLastPlan` to find — `zyra_chat_sessions
  // .last_completed_plan.pendingReviewRequestIds` is how a still-unsaved batch is found instead:
  // every `ai_generation_requests` row an in-session create batch staged, re-verified live against
  // `task_status = 'in_review'` (never trusted stale — a save or a close naturally drops a row out
  // here without this needing to actively untrack it). A multi-batch plan can post several such rows
  // before the user reacts to any of them, so this returns every one still pending, not just the
  // newest.
  private async zyraPendingCreateBatches(projectId: string, sessionId: string): Promise<Array<{ reviewRequestId: string; drafts: Body[] }>> {
    const planRes = await this.db.query("SELECT last_completed_plan FROM zyra_chat_sessions WHERE id = $1", [sessionId]).catch(() => ({ rows: [] as Body[] }));
    const ids = normalizeJsonArray((planRes.rows[0]?.last_completed_plan as Body | undefined)?.pendingReviewRequestIds).map(String).filter(Boolean);
    if (!ids.length) return [];
    const res = await this.db.query(
      // ORDER BY id: deterministic processing order. Each batch is locked in its own separate
      // transaction by the caller (patchZyraPendingBatchSuite), so nothing is held concurrently
      // across this loop today — but a nondeterministic row order is a latent deadlock trap the
      // moment a future change ever does lock more than one of these in the same transaction.
      "SELECT id, generated_payload FROM ai_generation_requests WHERE id = ANY($1::uuid[]) AND project_id = $2 AND task_status = 'in_review' ORDER BY id",
      [ids, projectId]
    ).catch(() => ({ rows: [] as Body[] }));
    return res.rows
      .map((row) => ({ reviewRequestId: String(row.id), drafts: normalizeJsonArray(row.generated_payload) }))
      .filter((batch) => batch.drafts.some((entry) => (entry as Body)?.opType === "create"));
  }

  // Re-reads and locks ONE batch's row before patching its still-pending create drafts' suite —
  // zyraPendingCreateBatches above is a cheap, UNLOCKED candidate list, not the source of truth for
  // the write. The lock matters because zyraSaveAttempt (the review panel's Save button) is a
  // separate HTTP request, not covered by sendZyraChatMessage's per-session processing_since claim,
  // so it can run concurrently with a chat "save them to <suite>" turn. Without this lock, whichever
  // of the two commits last would blind-overwrite generated_payload with whatever it read first —
  // if that's this method's stale pre-save copy, an already-saved draft reappears as still pending,
  // and the NEXT save creates a second, duplicate real testcase from it. zyraSaveAttempt already
  // takes the same `ai_generation_requests` row lock first thing in its own transaction, so the two
  // simply serialize against each other on this one row; this always re-checks task_status =
  // 'in_review' under the lock rather than trusting the candidate list, so a batch saved or closed a
  // moment ago is silently skipped (returns null) instead of resurrected.
  private async patchZyraPendingBatchSuite(projectId: string, reviewRequestId: string, suiteId: string): Promise<{ updatedDrafts: Body[]; patchedCount: number } | null> {
    return this.db.transaction(async (client) => {
      const res = await client.query(
        "SELECT generated_payload FROM ai_generation_requests WHERE id = $1 AND project_id = $2 AND task_status = 'in_review' FOR UPDATE",
        [reviewRequestId, projectId]
      );
      if (!res.rows[0]) return null;
      let patchedCount = 0;
      const updatedDrafts = normalizeJsonArray(res.rows[0].generated_payload).map((entry) => {
        const row = entry as Body;
        if (row.opType !== "create") return row;
        patchedCount += 1;
        return { ...row, draft: { ...(row.draft as Body), suiteId } };
      });
      if (!patchedCount) return null;
      await client.query(
        "UPDATE ai_generation_requests SET generated_payload = $2::jsonb, updated_at = now() WHERE id = $1",
        [reviewRequestId, JSON.stringify(updatedDrafts)]
      );
      return { updatedDrafts, patchedCount };
    });
  }

  // Called once per turn from applyZyraChatOperations, only when this turn staged at least one
  // `create` proposal — records that batch's request id as "the last thing generated in this
  // session" so a later fromLastPlan (in this turn or a following one) can find it via
  // zyraPendingCreateBatches. Merges rather than overwrites: `last_completed_plan` also carries
  // testcaseIds/totalCount for already-SAVED batches (written by zyraSaveAttempt), and clobbering the
  // whole blob here used to silently erase that on every single create turn — see the changelog entry
  // this shipped with. Transactional with a row lock, same as zyraSaveAttempt's own write to this
  // session row and patchZyraPendingBatchSuite's write to the request row above: a chat turn staging
  // a NEW batch and a concurrent Save of an OLDER batch (a separate request, not covered by
  // sendZyraChatMessage's per-session processing_since claim) both read-modify-write this same JSONB
  // column, and an unlocked merge here could read a stale copy and silently drop the real id
  // zyraSaveAttempt had just committed to testcaseIds.
  private async recordZyraPendingReviewRequest(sessionId: string, reviewRequestId: string): Promise<void> {
    await this.db.transaction(async (client) => {
      const res = await client.query("SELECT last_completed_plan FROM zyra_chat_sessions WHERE id = $1 FOR UPDATE", [sessionId]);
      const existing = (res.rows[0]?.last_completed_plan as Body | undefined) || {};
      const ids = normalizeJsonArray(existing.pendingReviewRequestIds).map(String);
      // Capped, not unbounded: a session that generates many small batches without ever saving or
      // closing them should not grow this array forever — 25 mirrors ZYRA_CHAT_MAX_OPERATIONS as
      // "more than any reasonable single session needs to track at once".
      const merged = Array.from(new Set([...ids, reviewRequestId])).slice(-25);
      await client.query(
        "UPDATE zyra_chat_sessions SET last_completed_plan = $2::jsonb WHERE id = $1",
        [sessionId, JSON.stringify({ ...existing, pendingReviewRequestIds: merged })]
      );
    });
  }

  // Resolve which existing testcases a move_to_suite op should affect: every non-archived testcase
  // (allExisting), the ones named by external id / internal id, or — when the model set
  // fromLastPlan (see the move_to_suite prompt instructions) — every testcase tracked in
  // last_completed_plan, unioned with any ids created earlier in the SAME batch. That union
  // matters because last_completed_plan is only persisted after the whole batch finishes
  // (see zyraSaveAttempt, which is when a create's id first becomes real), so a single turn that
  // both creates testcases and moves them (fromLastPlan:true) would otherwise see only a prior
  // SAVED batch, or none at all — a still-unsaved batch from the same or an earlier turn is instead
  // handled by zyraPendingCreateBatches above, which patches the pending draft directly rather than
  // going through this real-row resolver at all.
  // last_completed_plan tracking exists because the model's own view of "which testcases did
  // we just generate" is limited to the last 12 chat messages, which a multi-batch plan can
  // easily outgrow; it's a durable, exact record instead of something the model has to
  // re-enumerate from a possibly-truncated history. Never creates testcases.
  // requestedCount is null for allExisting/fromLastPlan — both name "however many currently
  // qualify" rather than a fixed set of ids, so there is no expected count a resolved count could
  // fall short of. Only the explicit external-id/internal-id branch names a concrete set, which is
  // exactly the shape that can partially fail (some ids real, some not) — see F4's fix in
  // applyZyraChatOperations' move_to_suite branch, which uses requestedCount to detect that.
  //
  // Also resolves a set-wide archive op (applyZyraChatOperations), which passes targetSuiteId null:
  // there is no destination suite to exclude, so allExisting means every non-archived testcase.
  private async resolveZyraMoveTargets(projectId: string, sessionId: string, op: ZyraChatDecision["operations"][number], targetSuiteId: string | null, createdThisTurn: string[] = []): Promise<{ targets: Array<{ id: string }>; requestedCount: number | null }> {
    if (op.allExisting) {
      const res = await this.db.query(
        "SELECT id FROM testcases WHERE project_id = $1 AND COALESCE(status,'') <> 'Archived' AND ($2::uuid IS NULL OR suite_id IS DISTINCT FROM $2::uuid) AND deleted_at IS NULL",
        [projectId, targetSuiteId]
      ).catch(() => ({ rows: [] as Body[] }));
      return { targets: res.rows.map((row) => ({ id: String(row.id) })), requestedCount: null };
    }
    if (op.fromLastPlan) {
      const planRes = await this.db.query("SELECT last_completed_plan FROM zyra_chat_sessions WHERE id = $1", [sessionId]).catch(() => ({ rows: [] as Body[] }));
      const priorIds = normalizeJsonArray((planRes.rows[0]?.last_completed_plan as Body | undefined)?.testcaseIds).map(String);
      const ids = Array.from(new Set([...createdThisTurn, ...priorIds]));
      if (!ids.length) return { targets: [], requestedCount: null };
      const res = await this.db.query(
        "SELECT id FROM testcases WHERE project_id = $1 AND id = ANY($2::uuid[]) AND deleted_at IS NULL",
        [projectId, ids]
      ).catch(() => ({ rows: [] as Body[] }));
      return { targets: res.rows.map((row) => ({ id: String(row.id) })), requestedCount: null };
    }
    const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const externalIds = [...(op.externalIds || []), ...(op.externalId ? [op.externalId] : [])].map((value) => String(value).trim()).filter(Boolean);
    const internalIds = [...(op.testcaseIds || []), ...(op.testcaseId ? [op.testcaseId] : [])].map((value) => String(value).trim()).filter((value) => uuidPattern.test(value));
    if (!externalIds.length && !internalIds.length) return { targets: [], requestedCount: null };
    // Unique named identifiers, not the raw (possibly duplicate-heavy) list — the model repeating
    // "TC-5" twice in the same operation must not manufacture a false "1 of 2 could not be moved".
    const requestedCount = new Set([...externalIds, ...internalIds]).size;
    const res = await this.db.query(
      "SELECT id FROM testcases WHERE project_id = $1 AND (external_id = ANY($2::text[]) OR id = ANY($3::uuid[])) AND deleted_at IS NULL",
      [projectId, externalIds, internalIds]
    ).catch(() => ({ rows: [] as Body[] }));
    return { targets: res.rows.map((row) => ({ id: String(row.id) })), requestedCount };
  }

  async generateZyraChatTestcasesWithAi(params: {
    projectId: string;
    userId: string | null;
    provider: string;
    model: string;
    key: Body;
    message: string;
    knowledge: Array<{ title: string; content: string }>;
    existingTestcases: ZyraGenerationInput["existingTestcases"];
    jiraIssueKeys: string[];
    requestedCount: number;
    testcaseRange?: string;
    suites: Array<{ id: string; name: string }>;
    conversation?: string;
    routedSuite?: { id?: string; name?: string } | null;
    jira?: Array<{ key: string; summary: string; description: string }>;
    // Optional and defaulted below — a caller that hasn't been updated to gather bugs (e.g. an
    // older code path) simply generates with none, exactly as before this field existed.
    bugs?: ZyraGenerationInput["bugs"];
    // Only ever set by the INTERACTIVE path (buildZyraChatDecision → zyraHandleChatCreate, including
    // startZyraChatPlan's own first, synchronous batch) — the background continuation loop
    // (continueZyraChatPlan) has no open trace of its own to attach to, so its calls stay untraced,
    // same as every other call site in this file did before this phase. Extending tracing to
    // per-batch background traces is a natural follow-up, not attempted here.
    trace?: TurnHandle;
    // How relevant `knowledge` actually is (see RagRetrievalService.retrieveWithDiagnostics /
    // RAG_MIN_SIMILARITY) — undefined for callers that predate this (continueZyraChatPlan's own
    // background batches re-gather knowledge themselves but don't carry a confidence signal through
    // yet), which the ungrounded check below treats as "unknown, don't second-guess presence".
    knowledgeConfidence?: RagRetrievalConfidence;
    // The session's language (zyraSessionLanguage). Undefined generates in English.
    language?: ExportLocale;
    // Set by the plan flow: the batch's scenarios and the request they came from, so a large batch can
    // be written in parallel chunks (generateZyraChunkedDrafts). `message` is still zyraBatchMessage
    // of the whole batch — memory, suite matching and every other use read it as before.
    planBatch?: { originalMessage: string; scenarios: string[] };
  }): Promise<ZyraChatDecision> {
    // Prefer the Jira context already gathered for this turn (explicit keys plus relevance-matched
    // tickets); fall back to an explicit-key lookup only when a caller supplied none.
    const jira = params.jira ?? await this.relevantJiraSnapshot(params.projectId, params.message, params.jiraIssueKeys);
    const bugs = params.bugs ?? [];
    // The router resolved the suite from the whole conversation ("put them in Login", "same suite
    // as before"); substring-matching the raw message is only the fallback for when it named none.
    const matchedSuite = this.resolveRoutedZyraSuite(params.routedSuite, params.suites)
      || this.matchZyraSuiteByName(params.message, params.suites);
    const jiraFromKnowledge = this.countZyraJiraSourcedKnowledge(params.knowledge);
    const generationInput: ZyraGenerationInput = {
      story: params.message,
      context: [
        "Generated from Zyra chat after reading project knowledge, Jira ticket details, Zyra memory, and existing testcase coverage.",
        // The generator never sees the chat itself, so a confirmation ("yes, do it", "save
        // those") would otherwise arrive as a story with no content. The conversation is passed
        // whole and the model decides whether the request refers back to it.
        params.conversation
          ? `Conversation so far. If the user's request is a confirmation of, or a reference to, test cases already described in this conversation, generate exactly those — same titles, same order, same coverage — filling in complete steps and expected results. Otherwise treat this only as background:\n${params.conversation}`
          : ""
      ].filter(Boolean).join("\n\n"),
      acceptanceCriteria: "",
      feedback: "",
      knowledge: params.knowledge,
      jira,
      linear: [],
      existingTestcases: params.existingTestcases,
      bugs,
      requestedCount: params.requestedCount,
      testcaseRange: params.testcaseRange,
      knowledgeConfidence: params.knowledgeConfidence,
      language: params.language
    };
    // The create operation for one generated draft — for the final mapping below and for each draft
    // staged live while it is written.
    const createOperation = (draft: Body): Body => {
      // Linked to the named ticket this draft actually cites. Every draft used to take the FIRST
      // named key, so a request naming several tickets linked all of its cases to one of them.
      const citedKey = normalizeJsonArray(draft.sourceRefs)
        .map((ref) => ref as ZyraSourceRef)
        .find((ref) => ref?.type === "jira_ticket" && params.jiraIssueKeys.includes(ref.id))?.id;
      return {
        type: "create",
        // A suite the router named but that does not exist yet carries only a name — it is
        // created on demand when the operation is applied (resolveOrCreateSuiteByName).
        suiteId: matchedSuite?.id,
        suiteName: matchedSuite?.id ? undefined : matchedSuite?.name,
        draft: {
          ...draft,
          jiraIssueKey: citedKey || params.jiraIssueKeys[0] || draft.jiraIssueKey || null
        },
        reason: "Generated by AI from Zyra chat context."
      };
    };
    // A plan batch bigger than one chunk is written by several calls at once (generateZyraChunkedDrafts):
    // one call writing ~100 test cases is one long serial stream of output, and was most of a batch's
    // time. Everything else — a single chat create, a batch that fits one chunk — is one call, as before.
    const providerArgs = {
      provider: params.provider,
      model: params.model,
      apiKey: params.key.api_key,
      baseUrl: params.key.base_url,
      authHeaderName: params.key.auth_header_name,
      authScheme: params.key.auth_scheme,
      projectId: params.projectId
    };
    // A live batch in scope (a watched turn, a background plan batch): each draft is staged into it as
    // the model finishes it (stageZyraLiveDraft), once per generation piece; what was staged is matched
    // against the final parse below so nothing is staged twice.
    const live = zyraLiveBatch();
    if (live) live.total = Math.max(live.total, live.stagedCount() + params.requestedCount);
    const liveSourceRefIndex = this.zyraSourceRefIndex({ knowledge: params.knowledge, jira, existingTestcases: params.existingTestcases, bugs });
    const liveRecords: Array<{ keys: string[]; elements: number[] }> = [];
    const livePiece = live
      ? (scenarioOffset: number, size: number): ZyraDraftSink => {
        const record = { keys: [] as string[], elements: [] as number[] };
        liveRecords.push(record);
        return (raw, element) => live.track(this.stageZyraLiveDraft({
          live, record, raw, element, size, scenarioOffset, projectId: params.projectId, sourceRefIndex: liveSourceRefIndex, createOperation
        }));
      }
      : undefined;
    const generated = params.planBatch && params.planBatch.scenarios.length > LegacyService.ZYRA_GENERATION_CHUNK
      ? await this.generateZyraChunkedDrafts(providerArgs, generationInput, params.planBatch, params.trace, livePiece)
      : await this.generateZyraDraftsOnce(providerArgs, generationInput, params.trace, livePiece?.(0, params.requestedCount));
    const { result: finalResult, matchesByIndex } = generated;
    const pieces = "pieces" in generated ? generated.pieces : [{ finalCount: finalResult.drafts.length, revised: generated.revised }];
    let liveStaged: ZyraLiveStaged | undefined;
    if (live) {
      await live.idle();
      const liveId = live.reviewRequestId();
      if (liveId) {
        // Final drafts already staged live: by identity, or — in a piece the similarity pass revised,
        // whose content changed — by position, the revision's own alignment.
        const skip: number[] = [];
        let start = 0;
        pieces.forEach((piece, index) => {
          const record = liveRecords[index];
          if (record) {
            if (piece.revised) {
              for (const element of record.elements) if (element < piece.finalCount) skip.push(start + element);
            } else {
              const pool = [...record.keys];
              for (let i = 0; i < piece.finalCount; i++) {
                const at = pool.indexOf(LegacyService.zyraDraftKey(finalResult.drafts[start + i]));
                if (at >= 0) {
                  pool.splice(at, 1);
                  skip.push(start + i);
                }
              }
            }
          }
          start += piece.finalCount;
        });
        liveStaged = { reviewRequestId: liveId, skip, activity: live.takeActivity() };
      }
    }
    // Index -> update target, for drafts whose match cleared the higher redirect bar. Bounds-checked
    // against finalResult.drafts.length separately at the point of use, in case a revision call
    // changed the draft count (the model isn't asked for a fixed 1:1 rewrite, just to address the
    // feedback) — an index with no corresponding final draft simply never gets applied.
    const updateTargetsByIndex = matchesByIndex.map((match) => (match && match.cosineSimilarity >= TESTCASE_UPDATE_THRESHOLD ? match : null));
    // Existing severity/component for every redirect target, fetched once here rather than per
    // draft. Deliberately a separate, additional lookup rather than folded into
    // zyraSimilarityFeedbackForDrafts — that function's contract (return shape, its own spec) is
    // unrelated to Zyra-generation's severity/component fix and is left untouched.
    // Fail-soft and asymmetric on purpose: on any error the map stays empty, and an empty/missing
    // entry below is treated as "already set" (never overwritten), never as "blank" (would fill
    // in) — an unverifiable existing value must never be clobbered on a guess.
    const updateTargetFieldsById = new Map<string, { severity: string | null; component: string | null }>();
    const updateTargetIds = Array.from(
      new Set(updateTargetsByIndex.filter((target): target is { testcaseId: string; cosineSimilarity: number } => Boolean(target)).map((target) => target.testcaseId))
    );
    if (updateTargetIds.length) {
      try {
        const existingRows = await this.db.query<{ id: string; severity: string | null; component: string | null }>(
          "SELECT id, severity, component FROM testcases WHERE id = ANY($1::uuid[]) AND deleted_at IS NULL",
          [updateTargetIds]
        );
        for (const row of existingRows.rows) updateTargetFieldsById.set(row.id, { severity: row.severity, component: row.component });
      } catch (err) {
        this.logger.warn(`Existing severity/component lookup failed for update-redirect targets in project ${params.projectId}, leaving both fields untouched: ${err instanceof Error ? err.message : err}`);
      }
    }
    // Resolve each draft's model-reported sourceRefs against the exact labels offered in THIS
    // turn's prompt (see zyraSourceRefIndex/sanitizeZyraSourceRefs) — a label the model invents, or
    // carries over from an earlier turn's transcript, is dropped rather than trusted.
    const sourceRefIndex = this.zyraSourceRefIndex({ knowledge: params.knowledge, jira, existingTestcases: params.existingTestcases, bugs });
    for (const draft of finalResult.drafts) {
      draft.sourceRefs = LegacyService.sanitizeZyraSourceRefs(draft.sourceRefs, sourceRefIndex);
    }
    await this.rememberZyraTurn({
      projectId: params.projectId,
      userId: params.userId,
      provider: params.provider,
      model: params.model,
      key: params.key,
      userMessage: params.message,
      outcome: [
        `Generated ${finalResult.drafts.length} testcase draft(s).`,
        params.jiraIssueKeys.length ? `Jira keys: ${params.jiraIssueKeys.join(", ")}` : "",
        `Sources considered: ${params.knowledge.length} knowledge-base item(s), ${jira.length} Jira ticket(s), ${params.existingTestcases.length} existing testcase(s), ${bugs.length} bug(s).`
      ].filter(Boolean).join(" ")
    });
    // Nothing in the knowledge base, no Jira ticket, and no bug matched: these drafts are the
    // model's general knowledge, not this team's requirements, and the reply has to lead with that.
    const ungrounded = params.knowledge.length === 0 && jira.length === 0 && bugs.length === 0;
    // Knowledge is PRESENT but not confidently related (see RagRetrievalService's relevance floor and
    // confidence bucket — RAG_MIN_SIMILARITY/RAG_CONFIDENT_SIMILARITY) — a presence check alone reads
    // weakly-related documents identically to strong ones, which is a real contributor to
    // generic-sounding answers that technically cite a source. jira/bugs are separate, unscored
    // signals that stand on their own regardless of the KB's confidence, so they still count as real
    // grounding even when the KB match is weak. `undefined` (a caller that predates this signal, or
    // genuinely never resolved one) is treated as "unknown" — never downgraded on a guess.
    //
    // Covers "none" as well as "weak": `knowledge` is non-empty but confidence is "none" whenever the
    // only matches came from FTS keyword search (no embeddings key, or every semantic candidate
    // scored below RAG_MIN_SIMILARITY) or from the recency fallback (used only when RAG found
    // nothing) — both are real, reachable states (RagRetrievalService returns non-empty `items` with
    // confidence "none" in exactly that case), and both are exactly as ungrounded as "weak" is. Found
    // during review: the prompt-side hedge in zyraDynamicTaskPrompt already handled "none" correctly,
    // but this reply-facing check originally only matched "weak", so a "none"-confidence turn had the
    // model writing hedged drafts while the reply text still claimed full-confidence coverage.
    const weaklyGrounded = !ungrounded && params.knowledge.length > 0 && jira.length === 0 && bugs.length === 0
      && (params.knowledgeConfidence === "weak" || params.knowledgeConfidence === "none");
    const stagedSuiteName = matchedSuite?.name ?? LegacyService.ZYRA_DRAFT_SUITE_NAME;
    const groundedReply = zyraReplyLanguage() === "ru"
      ? ZYRA_RU.draftedAfterReading(finalResult.drafts.length, [
        ZYRA_RU.sourceKnowledge(params.knowledge.length, jiraFromKnowledge),
        ZYRA_RU.sourceJira(jira.length),
        ZYRA_RU.sourceExisting(params.existingTestcases.length),
        bugs.length ? ZYRA_RU.sourceBugs(bugs.length) : ""
      ].filter(Boolean)) + `\n\n${LegacyService.zyraDraftFilingHint(stagedSuiteName)}`
      : [
        `I drafted ${finalResult.drafts.length} test case(s) after reading`,
        [
          `${params.knowledge.length} knowledge-base item(s)${jiraFromKnowledge ? ` (${jiraFromKnowledge} mirrored from Jira)` : ""}`,
          `${jira.length} Jira ticket(s) read directly`,
          `${params.existingTestcases.length} existing test case(s) to avoid duplicating coverage`,
          // Only mentioned when it actually applies, same as jiraFromKnowledge above — most turns
          // match zero bugs, and the older reply wording (asserted verbatim in
          // zyra-response-parsing.spec.ts, which builds its own fixed reply string rather than
          // calling this function) never mentioned bugs at all.
          bugs.length ? `${bugs.length} related bug(s)` : ""
        ].filter(Boolean).join(", "),
        "."
      ].join(" ").replace(" .", ".") + `\n\n${LegacyService.zyraDraftFilingHint(stagedSuiteName)}`;
    // With knowledge-base access OFF the KB was never read, so the "nothing in your knowledge base —
    // add it and ask again" note would be wrong on both counts. Say plainly that access is off.
    const knowledgeBaseOff = !(await this.zyraProjectCapabilities(params.projectId)).knowledgeBase;
    return {
      reply: knowledgeBaseOff
        ? [LegacyService.zyraKnowledgeBaseOffNote(finalResult.drafts.length), LegacyService.zyraDraftFilingHint(stagedSuiteName)].join("\n\n")
        : ungrounded
          ? [LegacyService.zyraUngroundedNote(finalResult.drafts.length), LegacyService.zyraDraftFilingHint(stagedSuiteName)].join("\n\n")
          : weaklyGrounded
            ? [LegacyService.zyraWeakGroundingNote(finalResult.drafts.length), LegacyService.zyraDraftFilingHint(stagedSuiteName)].join("\n\n")
            : groundedReply,
      reasoningSummary: zyraReplyLanguage() === "ru"
        ? ZYRA_RU.generationReasoning(params.provider, params.model, params.jiraIssueKeys, finalResult.usage.input, finalResult.usage.output)
        : `AI generation used ${params.provider}/${params.model}. It considered Jira keys ${params.jiraIssueKeys.length ? params.jiraIssueKeys.join(", ") : "none explicitly mentioned"}, knowledge-base context, existing coverage for duplicate avoidance, and Zyra memory. Tokens: input ${finalResult.usage.input}, output ${finalResult.usage.output}.`,
      actionType: "create",
      operations: finalResult.drafts.map((draft, index) => {
        const updateTarget = updateTargetsByIndex[index];
        if (updateTarget) {
          // Redirected: this draft is a near-duplicate of an existing, real test case (see
          // TESTCASE_UPDATE_THRESHOLD's own comment). Content field names deliberately mirror the
          // create branch's own draftPayload mapping below (expectedSummary -> description,
          // stepsJson kept as-is) since sanitizeZyraUpdateFields/patchTestCaseFromZyraWithClient
          // expect the UPDATE field names, not a draft's. `status` is deliberately omitted — unlike
          // a fresh create (which always defaults to "Draft"), forcing an existing Approved/whatever
          // case back to "Draft" just because a similar draft arrived would be a real regression;
          // omitted fields are left untouched by COALESCE (updateTestCaseWithClient) /
          // "skip if undefined" (patchTestCaseFromZyraWithClient). suiteId/suiteName and
          // jiraIssueKey are also omitted for the same reason — an update never moves the target or
          // silently reassigns its Jira link; only its authored content changes.
          // severity/component follow the same "omitted = untouched" rule, for the same underlying
          // reason as `status`. existingTarget is undefined when the lookup failed or the row
          // disappeared between the match and here — treated the SAME as "already has a value"
          // (both omit), never as "blank" (would fill in): an unverifiable existing value must
          // never be overwritten on a guess. Only a lookup that positively confirms the field is
          // currently blank fills it in from the draft.
          const existingTarget = updateTargetFieldsById.get(updateTarget.testcaseId);
          const severityAlreadySet = existingTarget === undefined || Boolean(existingTarget.severity);
          const componentAlreadySet = existingTarget === undefined || Boolean(existingTarget.component);
          return {
            type: "update",
            testcaseId: updateTarget.testcaseId,
            fields: {
              title: draft.title,
              description: draft.description || draft.expectedSummary || "",
              preconditions: draft.preconditions || "",
              stepsJson: draft.stepsJson || draft.steps || "[]",
              testData: draft.testData || "",
              priority: draft.priority || TESTCASE_PRIORITY_NOT_SET,
              severity: severityAlreadySet ? undefined : (draft.severity || null),
              type: draft.type || "Functional",
              component: componentAlreadySet ? undefined : (draft.component || null)
            },
            reason: `Generated by AI from Zyra chat context; redirected to update — closely matches an existing test case (similarity ${updateTarget.cosineSimilarity.toFixed(2)}).`
          };
        }
        return createOperation(draft) as ZyraChatDecision["operations"][number];
      }),
      testcases: finalResult.drafts.map((draft) => this.chatDraftRow(draft, "suggested", "Generated by AI from Zyra chat context.")),
      draftScenarios: finalResult.drafts.map((draft) => (typeof draft.scenario === "number" ? draft.scenario : null)),
      ...(liveStaged ? { liveStaged } : {})
    };
  }

  /*
   * One generation: the drafting call, then the similarity pass and its optional revision call — the
   * body of generateZyraChatTestcasesWithAi's provider step, moved here unchanged so a chunked plan
   * batch (generateZyraChunkedDrafts) runs exactly the same steps per chunk.
   */
  private async generateZyraDraftsOnce(
    args: { provider: string; model: string; apiKey: string; baseUrl?: string | null; authHeaderName?: string | null; authScheme?: string | null; projectId: string },
    generationInput: ZyraGenerationInput,
    trace?: TurnHandle,
    // Receives each draft as the model finishes it — set when a live batch is being filled.
    liveSink?: ZyraDraftSink
  ): Promise<{ result: ZyraAiResult; matchesByIndex: Array<{ testcaseId: string; cosineSimilarity: number } | null>; revised: boolean }> {
    const aiResult = liveSink
      ? await runWithZyraDraftSink(liveSink, () => this.generateZyraWithProvider({ ...args, input: generationInput }))
      : await this.generateZyraWithProvider({ ...args, input: generationInput });
    // This one function backs every chat-driven "create" call: the first turn, the first batch of
    // an exhaustive plan (startZyraChatPlan), and every subsequent background batch
    // (continueZyraChatPlan's loop) — instrumenting it once covers all three.
    await this.recordZyraTokenUsage(args.projectId, "chat_generate", args.provider, args.model, aiResult.usage);
    // The draft-authoring call itself — previously the only model call in the create path with no
    // trace span at all, despite being the one that actually writes what the user sees. No-op when
    // trace is unset (see its own doc comment above).
    if (trace) {
      recordGeneration(trace, {
        name: "generate",
        provider: args.provider,
        model: args.model,
        input: { message: generationInput.story, requestedCount: generationInput.requestedCount, testcaseRange: generationInput.testcaseRange, knowledgeCount: generationInput.knowledge.length, jiraCount: generationInput.jira.length, existingCount: generationInput.existingTestcases.length },
        output: { draftCount: aiResult.drafts.length, drafts: aiResult.drafts },
        usage: aiResult.usage
      });
    }
    // Semantic-similarity pass (ZYRA_TICKET_WORKFLOW.md §10's Update signal, wired into the create
    // path only). Two tiers, checked once against each drafted candidate's own content (nothing to
    // compare before drafting exists):
    //   - TESTCASE_SIMILARITY_THRESHOLD (advisory): handed to the model as `feedback` on one
    //     bounded follow-up call (reusing the already-wired ZyraGenerationInput.feedback channel —
    //     see zyraDynamicTaskPrompt) so the drafting decision itself decides whether to keep,
    //     revise, or fold each flagged draft. Never a backend reclassification by itself.
    //   - TESTCASE_UPDATE_THRESHOLD (redirect): a materially higher bar. A draft that clears it
    //     has its operation redirected from create to update below (see `updateTargetsByIndex`
    //     used at the operations/testcases return value) — this IS a backend decision, not left to
    //     the model, because the review panel needs a concrete target id before the user ever sees
    //     the row. Still fully staged and user-confirmed like any other update — see
    //     applyZyraChatOperations' "update" branch, untouched by this change.
    // `matchesByIndex` stays aligned with the ORIGINAL (pre-revision) drafts array — the revision
    // call below can change a draft's CONTENT but is asked to keep each flagged draft's scenario
    // recognizable ("revise to differentiate" or "keep if distinct"), so the same positional index
    // in the (possibly revised) finalResult.drafts below is treated as the same candidate for
    // update-redirect purposes. Only fires when at least one draft actually matches at the
    // advisory tier or above; adds zero extra cost/latency otherwise.
    let finalResult = aiResult;
    const { feedback: similarityFeedback, matchesByIndex } = await this.zyraSimilarityFeedbackForDrafts(args.projectId, aiResult.drafts, trace?.traceId);
    if (similarityFeedback) {
      try {
        // Never streamed into the live batch: it rewrites drafts the batch already decided about.
        const revised = await runWithoutZyraDraftSink(() => this.generateZyraWithProvider({ ...args, input: { ...generationInput, feedback: similarityFeedback } }));
        // Same "chat_generate" bucket as the first call — zyra_token_usage.source is a DB-level
        // CHECK constraint (V87) and this revision pass doesn't warrant a schema change just to
        // sub-categorize it; the Langfuse trace span below ("generate_similarity_revise") already
        // gives per-call observability for anyone who needs to tell the two apart.
        await this.recordZyraTokenUsage(args.projectId, "chat_generate", args.provider, args.model, revised.usage);
        if (trace) {
          recordGeneration(trace, {
            name: "generate_similarity_revise",
            provider: args.provider,
            model: args.model,
            input: { feedback: similarityFeedback, draftCount: aiResult.drafts.length },
            output: { draftCount: revised.drafts.length, drafts: revised.drafts },
            usage: revised.usage
          });
        }
        finalResult = revised;
      } catch (err) {
        // Never blocks the turn — the original, unrevised drafts still ship. Same fail-open
        // contract as RagRetrievalService itself.
        this.logger.warn(`Similarity-revision generation call failed for project ${args.projectId}, keeping original drafts: ${err instanceof Error ? err.message : err}`);
      }
    }
    return { result: finalResult, matchesByIndex, revised: finalResult !== aiResult };
  }

  /** Most scenarios one generation call writes in a plan batch; a bigger batch is split into parallel calls. */
  private static readonly ZYRA_GENERATION_CHUNK = 25;

  /*
   * A plan batch written by several generation calls at once, one per chunk of its scenarios.
   *
   * Why: a batch of 100 was one call writing ~30k output tokens as a single stream — about 400 of a
   * batch's ~470 seconds (zyra_chat_messages.trace, 2026-10-13). Output is what takes the time, and
   * it does not get faster in one stream; four streams of 25 finish in about a quarter of it.
   *
   * What does not change: every chunk gets the same sources, existing coverage and instructions
   * (only the scenario list differs — the plan already made the scenarios distinct and checked them
   * against existing test cases), and each chunk runs the same similarity pass and revision
   * (generateZyraDraftsOnce) — now revising only the chunk a flagged draft is in, not the whole batch.
   * Drafts come back in scenario order, numbered against the whole batch, so zyraPlanBatchOutcome's
   * retry accounting is unchanged. A failed chunk fails the batch, exactly as a failed single call did.
   *
   * What it costs: each chunk re-sends the prompt's sources, so input tokens grow with the chunk count
   * (output tokens, the expensive part, are the same); and up to that many calls run concurrently.
   */
  private async generateZyraChunkedDrafts(
    args: { provider: string; model: string; apiKey: string; baseUrl?: string | null; authHeaderName?: string | null; authScheme?: string | null; projectId: string },
    generationInput: ZyraGenerationInput,
    planBatch: { originalMessage: string; scenarios: string[] },
    trace?: TurnHandle,
    // A live sink for each piece, given the piece's batch-wide scenario offset and size.
    livePiece?: (scenarioOffset: number, size: number) => ZyraDraftSink
  ): Promise<{ result: ZyraAiResult; matchesByIndex: Array<{ testcaseId: string; cosineSimilarity: number } | null>; pieces: Array<{ finalCount: number; revised: boolean }> }> {
    const chunks = LegacyService.zyraGenerationChunks(planBatch.scenarios);
    const offsets = chunks.map((_, index) => chunks.slice(0, index).reduce((sum, chunk) => sum + chunk.length, 0));
    // Every piece settles before a failure is reported: a piece still streaming would otherwise go on
    // staging live drafts after its batch was already counted as failed (and its scenarios re-queued).
    const settled = await Promise.allSettled(chunks.map((chunk, index) =>
      this.generateZyraDraftsOnce(
        args,
        { ...generationInput, story: this.zyraBatchMessage(planBatch.originalMessage, chunk), requestedCount: chunk.length, testcaseRange: undefined },
        trace,
        livePiece?.(offsets[index], chunk.length)
      )
    ));
    const failed = settled.find((result): result is PromiseRejectedResult => result.status === "rejected");
    if (failed) throw failed.reason;
    const runs = settled.map((result) => (result as PromiseFulfilledResult<Awaited<ReturnType<LegacyService["generateZyraDraftsOnce"]>>>).value);
    const drafts: Body[] = [];
    const matchesByIndex: Array<{ testcaseId: string; cosineSimilarity: number } | null> = [];
    const usage: ZyraAiUsage = { input: 0, output: 0, total: 0, cached: 0 };
    let offset = 0;
    runs.forEach((run, index) => {
      const size = chunks[index].length;
      for (const draft of run.result.drafts) {
        // A chunk numbers its scenarios 1..size; renumber against the whole batch. A number outside
        // the chunk is dropped, so the batch outcome counts it as unmapped rather than misattributing it.
        const scenario = typeof draft.scenario === "number" && draft.scenario >= 1 && draft.scenario <= size ? draft.scenario + offset : undefined;
        const rest = { ...draft };
        delete rest.scenario;
        drafts.push(scenario === undefined ? rest : { ...rest, scenario });
      }
      // Kept aligned with this chunk's drafts, so a later chunk's matches stay at its own drafts' indexes.
      for (let i = 0; i < run.result.drafts.length; i++) matchesByIndex.push(run.matchesByIndex[i] ?? null);
      usage.input += run.result.usage.input;
      usage.output += run.result.usage.output;
      usage.total += run.result.usage.total;
      usage.cached += run.result.usage.cached || 0;
      offset += size;
    });
    return { result: { drafts, usage }, matchesByIndex, pieces: runs.map((run) => ({ finalCount: run.result.drafts.length, revised: run.revised })) };
  }

  /** Splits a batch's scenarios into the fewest even chunks of at most ZYRA_GENERATION_CHUNK, in order. */
  private static zyraGenerationChunks(scenarios: string[]): string[][] {
    const count = Math.ceil(scenarios.length / LegacyService.ZYRA_GENERATION_CHUNK);
    const size = Math.ceil(scenarios.length / count);
    const chunks: string[][] = [];
    for (let i = 0; i < scenarios.length; i += size) chunks.push(scenarios.slice(i, i + size));
    return chunks;
  }

  // Per-draft semantic similarity check for generateZyraChatTestcasesWithAi's create path only.
  // Returns two things, aligned 1:1 (by index) with the input `drafts`:
  //   - `feedback`: text handed back to the SAME drafting call via `feedback` (see
  //     zyraDynamicTaskPrompt) whenever at least one draft clears TESTCASE_SIMILARITY_THRESHOLD —
  //     the softer, advisory tier. The model decides what to do with it; this function never
  //     reclassifies anything itself.
  //   - `matchesByIndex`: the raw match (if any, regardless of tier) behind each draft, so the
  //     caller can separately apply TESTCASE_UPDATE_THRESHOLD — the higher, consequential tier —
  //     to redirect an operation from create to update. Kept out of this function on purpose: the
  //     caller is the one deciding what to do with a high-confidence match (using either the
  //     original or the revised draft content, see its own comment), not this one.
  //
  // Never throws: mirrors RagRetrievalService's own fail-open contract. A failure here (embedding
  // call, title lookup) just means this pass is skipped for this turn — never a reason to fail the
  // whole create request. On any failure or early exit, `matchesByIndex` is all-null (same length
  // as `drafts`) rather than omitted, so callers can always index it positionally without a
  // separate null-check on the whole array.
  private async zyraSimilarityFeedbackForDrafts(
    projectId: string,
    drafts: Body[],
    // The current turn's already-resolved Langfuse trace id, when one exists (undefined for the
    // background batches that call this with no trace at all — same "trace optional, skip if
    // absent" convention already used for recordGeneration elsewhere in this file).
    traceId?: string | null
  ): Promise<{ feedback: string | null; matchesByIndex: Array<{ testcaseId: string; cosineSimilarity: number } | null> }> {
    const noMatches = drafts.map(() => null);
    try {
      // Cheap early exit: one EXISTS query (project_id is the leading column of idx_tce_unique, so
      // this is an index probe, not a scan) versus up to ZYRA_PLAN_BATCH_SIZE/ZYRA_CHAT_MAX_OPERATIONS
      // findSimilarTestcases() calls — each of which is itself 1-2 round trips of its own — for a
      // project that has never embedded a single test case. That is every project today (see
      // ZYRA_BINDING_REPORT.md's backfill findings: zero of 1,414 projects with pending embeddings
      // currently have a capable key), so this is not a cold-path optimization, it is the common
      // case. No cache used: nothing in this codebase already tracks "does this project have any
      // testcase_embeddings" for a related purpose, and adding one just for this would be a second
      // thing to keep correct (invalidate on first successful embed) for a query this cheap.
      const embeddedRes = await this.db.query<{ exists: boolean }>("SELECT EXISTS(SELECT 1 FROM testcase_embeddings WHERE project_id = $1) AS exists", [
        projectId
      ]);
      if (!embeddedRes.rows[0]?.exists) return { feedback: null, matchesByIndex: noMatches };

      // Same "title + description + steps" shape buildTestcaseEmbeddingText uses for a real,
      // already-saved test case — built inline here rather than reusing that helper because a
      // draft's fields (expectedSummary, stepsJson as a JSON *string*) don't match a testcases
      // row's shape (description, steps as a parsed array).
      const texts = drafts.map((draft) =>
        [String(draft.title || ""), String(draft.expectedSummary || draft.description || ""), String(draft.stepsJson || "")]
          .filter(Boolean)
          .join("\n")
          .slice(0, 4000)
      );
      const results = await Promise.all(
        texts.map((text) =>
          text.trim()
            ? this.ragRetrieval.findSimilarTestcases(projectId, text, { limit: 1, traceId })
            : Promise.resolve({ matches: [], semanticSearchRan: false, reason: "Empty draft text." })
        )
      );
      const matchesByIndex = results.map((result) => (result.matches[0] ? { testcaseId: result.matches[0].testcaseId, cosineSimilarity: result.matches[0].cosineSimilarity } : null));

      const hits = matchesByIndex
        .map((match, index) => (match ? { draft: drafts[index], match } : null))
        .filter((entry): entry is { draft: Body; match: { testcaseId: string; cosineSimilarity: number } } => Boolean(entry));
      if (!hits.length) return { feedback: null, matchesByIndex };

      const matchedIds = Array.from(new Set(hits.map((entry) => entry.match.testcaseId)));
      const rows = await this.db.query<{ id: string; external_id: string; title: string }>(
        "SELECT id, external_id, title FROM testcases WHERE id = ANY($1::uuid[]) AND deleted_at IS NULL",
        [matchedIds]
      );
      const byId = new Map(rows.rows.map((row) => [row.id, row]));

      const lines = hits
        .map((entry) => {
          const existing = byId.get(entry.match.testcaseId);
          if (!existing) return null;
          return `An existing test case appears to cover your draft "${entry.draft.title || "Untitled"}": ${existing.external_id} "${existing.title}", similarity ${entry.match.cosineSimilarity.toFixed(2)}.`;
        })
        .filter((line): line is string => Boolean(line));
      const feedback = lines.length
        ? [
          "Semantic similarity check found possible overlap with existing test case coverage (a signal, not a rule — decide for each one):",
          ...lines,
          "For each flagged draft: keep it unchanged if it's a genuinely distinct scenario, revise it to clearly differentiate from the existing coverage, or fold it in with a note — your judgment. Do not drop a flagged draft silently."
        ].join("\n")
        : null;
      return { feedback, matchesByIndex };
    } catch (err) {
      this.logger.warn(`zyraSimilarityFeedbackForDrafts failed for project ${projectId}: ${err instanceof Error ? err.message : err}`);
      return { feedback: null, matchesByIndex: noMatches };
    }
  }

  // The context Zyra reads before authoring anything: knowledge base by folder name and by semantic
  // (RAG) retrieval, with a recency snapshot as the floor, plus the existing testcases so coverage
  // that already exists is not written twice. Shared by the interactive turn and by every
  // background batch — batches 2..N used to gather a plain recency snapshot with no RAG and no
  // capability gate, so a long generation silently drifted away from the sources batch 1 used.
  private async zyraGenerationContext(
    projectId: string,
    message: string,
    jiraIssueKeys: string[],
    capabilities: ZyraCapabilities,
    // Sources carried from the chat turn that started the plan — see startZyraChatPlan.
    carriedRefs: ZyraTurnContextRefs | null = null
  ): Promise<{
    knowledge: Array<{ title: string; content: string; citation?: ZyraKnowledgeCitation }>;
    existingTestcases: ZyraGenerationInput["existingTestcases"];
    suites: Array<{ id: string; name: string; testCaseCount: number }>;
    jira: Array<{ key: string; summary: string; description: string }>;
    bugs: ZyraGenerationInput["bugs"];
    knowledgeConfidence: RagRetrievalConfidence;
  }> {
    // Same rule as buildZyraChatDecision: with knowledge-base access OFF, the lookups never run.
    const kbEnabled = capabilities.knowledgeBase;
    const [knowledgeFallback, ragDiagnostics, folderKnowledge, ticketKnowledge, existingTestcases, suites, ownJira, ownBugs, carriedSources] = await Promise.all([
      kbEnabled ? this.knowledgeSnapshot(projectId) : Promise.resolve([]),
      // retrieveWithDiagnostics, not the plain retrieveKnowledgeContext wrapper — this is a
      // background plan batch (continueZyraChatPlan), which previously carried no confidence signal
      // through at all (see generateZyraChatTestcasesWithAi's own doc comment on `trace` for the
      // same "background batches lag behind the interactive path" pattern this closes for RAG too).
      kbEnabled ? this.ragRetrieval.retrieveWithDiagnostics(projectId, message, { charBudget: RAG_GENERATION_CHAR_BUDGET }) : Promise.resolve(LegacyService.zyraKnowledgeDisabledRetrieval()),
      kbEnabled ? this.knowledgeFolderSnapshot(projectId, message, jiraIssueKeys) : Promise.resolve([]),
      // Re-resolved from the plan's original message on every batch, so no named ticket ages out.
      kbEnabled ? this.knowledgeTicketSnapshot(projectId, message) : Promise.resolve([]),
      this.existingTestcaseSnapshot(projectId, message, ""),
      this.projectSuiteSummaries(projectId),
      // Relevance-matched, not just explicitly-named — see relevantJiraSnapshot.
      this.relevantJiraSnapshot(projectId, message, jiraIssueKeys),
      // Same gate as knowledge below — bugs are treated as part of the same "project knowledge"
      // capability toggle rather than a new one, consistent with how this project already reads.
      kbEnabled ? this.bugsSnapshot(projectId, message) : Promise.resolve([]),
      this.zyraResolveContextRefs(projectId, carriedRefs, kbEnabled)
    ]);
    const ragKnowledge = ragDiagnostics.items;
    const explicitKnowledge = LegacyService.dedupeZyraKnowledgeItems([...folderKnowledge, ...ticketKnowledge]);
    // Same broad-request rule as decideZyraChatTurn, so every batch of a broad plan sees the tickets.
    const broadTickets = kbEnabled && LegacyService.zyraIsBroadRequest(explicitKnowledge.length, ragDiagnostics.confidence)
      ? await this.knowledgeTicketCatalogue(projectId, message)
      : [];
    // Same explicit-match-overrides-confidence rule and same carried-source merge as
    // decideZyraChatTurn's own computation — kept in sync there rather than factored out, since the
    // two call sites gather from different Promise.all shapes and a shared helper would need to take
    // both apart again anyway.
    const turnSources = LegacyService.mergeZyraTurnSources(
      {
        jiraIssueKeys,
        jira: ownJira,
        knowledge: LegacyService.dedupeZyraKnowledgeItems([...explicitKnowledge, ...ragKnowledge, ...broadTickets]),
        knowledgeConfidence: explicitKnowledge.length > 0 ? "strong" : ragDiagnostics.confidence,
        bugs: ownBugs
      },
      carriedSources
    );
    const jira = turnSources.jira;
    const bugs = turnSources.bugs;
    const knowledgeConfidence: RagRetrievalConfidence = turnSources.knowledgeConfidence;
    const usedRecencyFallback = !ragKnowledge.length && turnSources.knowledge.length === explicitKnowledge.length;
    const knowledge = [...turnSources.knowledge, ...(usedRecencyFallback ? knowledgeFallback : [])];
    return {
      knowledge: capabilities.knowledgeBase ? knowledge : [],
      existingTestcases,
      suites,
      jira,
      bugs: capabilities.knowledgeBase ? bugs : [],
      knowledgeConfidence: capabilities.knowledgeBase ? knowledgeConfidence : "none"
    };
  }

  // Only the fallback for a plan stored before batchSize followed the project's range (it was a flat 5).
  private static readonly ZYRA_PLAN_BATCH_SIZE = 5;
  // Test cases per plan batch, by the project's "Test cases per task" range: each range's own ceiling
  // (the "all" tier's is 100). A batch is one review message and one generation call.
  private static readonly ZYRA_BATCH_BY_RANGE: Record<string, number> = { "1-10": 10, "10-30": 30, "30-50": 50, all: 100 };
  // Unset or unrecognised ranges resolve to the 30-50 default, as testcaseRangeConfig does.
  static zyraBatchSize(range: string): number {
    // Own keys only: a range read from stored settings must not resolve through Object.prototype ("constructor").
    return Object.hasOwn(LegacyService.ZYRA_BATCH_BY_RANGE, range) ? LegacyService.ZYRA_BATCH_BY_RANGE[range] : LegacyService.ZYRA_BATCH_BY_RANGE["30-50"];
  }

  /** One generation's size under the project's "Test cases per task" setting (zyraAgent.testcaseRange). */
  async zyraProjectBatchSize(projectId: string): Promise<number> {
    const project = await this.getProject(projectId);
    const settings = (this.parseProjectSettings(project.settings).zyraAgent || {}) as Body;
    return LegacyService.zyraBatchSize(String(settings.testcaseRange || "all"));
  }
  // Scenarios planned per round: one planner call (planZyraChatScenarios), and the cap on one ticket
  // page's plan. A paged plan (see zyraPlanTicketPage) runs many rounds, so the total is not bounded by it.
  static readonly ZYRA_PLAN_MAX_SCENARIOS = 100;
  // Tickets handed to the planner per round of a paged plan.
  private static readonly ZYRA_PLAN_TICKET_PAGE = 25;
  // A ticket-scoped round plans one ticket, so it can read far more of it than a 25-ticket page can.
  private static readonly ZYRA_SCOPED_TICKET_CHARS = 4000;

  /** A plan's ticket scope, when it is a ticket-scoped plan (startZyraTicketScopedPlan). */
  private static zyraPlanTicketScopeOf(plan: Body): ZyraPlanTicketScope | null {
    const scope = plan.ticketScope as Body | undefined;
    if (!scope || typeof scope !== "object") return null;
    return { ticketKeys: Array.isArray(scope.ticketKeys) ? (scope.ticketKeys as unknown[]).map(String) : null, perTicket: Math.max(1, Number(scope.perTicket) || 1) };
  }

  /** The tickets a ticket-scoped batch's scenarios belong to — the "[KEY]" zyraPlanScopedTicketRound puts on each. */
  private static zyraBatchTicketKeys(batch: string[]): string[] {
    return [...new Set(batch.map((scenario) => /^\[([A-Za-z][A-Za-z0-9]*-\d+)\]/.exec(scenario)?.[1]?.toUpperCase()).filter((key): key is string => Boolean(key)))];
  }
  // Planner rounds one fill makes before saving its cursor, and the first (inline) fill's bound.
  private static readonly ZYRA_PLAN_FILL_ROUNDS = 4;
  // A plan below this share of ZYRA_PLAN_MAX_SCENARIOS gets one top-up planning call (planZyraChatScenarios).
  static readonly ZYRA_PLAN_TOPUP_BELOW = 0.9;
  // What the planner works through before it may stop short of the target.
  static readonly ZYRA_PLAN_COVERAGE_AREAS = "happy paths, alternative flows, negative paths, field validation, boundary values, roles and permissions, state transitions, error handling, data variations, UI behaviour and integrations";
  // The most testcases one chat generation can ask for: the top of the 30-50 tier, and the clamp
  // chatTestcasePlan applies to an explicit count.
  static readonly ZYRA_CHAT_MAX_REQUESTED = 50;
  // Tied to ZYRA_CHAT_MAX_REQUESTED, so a legitimate generation is never partially applied (see
  // applyZyraChatOperations / normalizeZyraChatDecision). It sat at a fixed 25 after the 30-50 tier
  // (requestedCount 40) and routed counts up to 50 were introduced, so a default-range request
  // generated 40 drafts and staged only 25 of them. Raising it is cheap: a create op is staged in
  // memory, never written, until zyraSave commits the batch in one transaction.
  // …and at the largest plan batch (the "all" range's 100), so a full batch is staged whole.
  static readonly ZYRA_CHAT_MAX_OPERATIONS = Math.max(LegacyService.ZYRA_CHAT_MAX_REQUESTED, ...Object.values(LegacyService.ZYRA_BATCH_BY_RANGE));
  /*
   * The knowledge document Zyra keeps its project memory in.
   *
   * It is a real knowledge_documents row on purpose — it is pinned into RAG context and readable, so
   * a team can see what Zyra has learned. What it is NOT is a user document: deleting or renaming it
   * throws away everything Zyra remembers about the project, and a rename also detaches it, since
   * rememberZyraMemory and zyraMemoryText both find it BY TITLE and would silently start a second,
   * empty memory. Basecamp 10212786541.
   */
  static readonly ZYRA_MEMORY_DOC_TITLE = "Zyra AI Memory";
  static readonly ZYRA_MEMORY_EDIT_ERROR =
    `"Zyra AI Memory" is managed by Zyra and can't be edited directly — Zyra reads it as context for every response. A project owner or manager can correct or remove individual entries instead.`;
  static readonly ZYRA_MEMORY_RESERVED_TITLE_ERROR =
    `"Zyra AI Memory" is reserved for Zyra's own memory document — choose a different title.`;
  /** The heading rememberZyraMemory stamps on every entry. Its timestamp is the entry's id. */
  static readonly ZYRA_MEMORY_ENTRY_HEADING_RE = /^##\s+(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z)\s*$/;
  /** Same cap rememberZyraMemory applies to one stamped entry (heading + note). */
  static readonly ZYRA_MEMORY_ENTRY_MAX_LENGTH = 2500;
  /**
   * Id of any text above the first timestamp heading — content that isn't one of Zyra's own entries,
   * e.g. left behind by a direct edit made before this document was locked. Addressable so it can be
   * removed or corrected too, rather than becoming permanent, unremovable context.
   */
  static readonly ZYRA_MEMORY_UNSTRUCTURED_ID = "unstructured";

  // The scenario list was planned against the existing testcases already (planZyraChatScenarios is
  // told to avoid scenarios that have coverage). Without saying so, the generation prompt's general
  // "not a duplicate of existing testcases" rule re-judged each scenario and the model silently
  // dropped one in most batches — 4 drafts for 5 scenarios — while the plan still counted all 5.
  // Each draft also names the scenario it covers, so a dropped scenario can be identified and retried
  // (zyraPlanBatchOutcome) rather than only noticed as a short count.
  private zyraBatchMessage(originalMessage: string, batch: string[]): string {
    return [
      originalMessage,
      "",
      "Generate exactly one distinct testcase for each of these scenarios (do not add extras, do not skip any):",
      ...batch.map((scenario, index) => `${index + 1}. ${scenario}`),
      "",
      "These scenarios were already checked against the existing testcases when this plan was made, so each one is new coverage. If an existing testcase looks related, make the draft's title and steps clearly distinct from it instead of dropping or merging the scenario.",
      `Set "scenario" on every draft to the number (1-${batch.length}) of the scenario above that it covers.`
    ].join("\n");
  }

  /*
   * Which of a batch's scenarios actually got a draft. A batch is one model call asked for one draft
   * per scenario, and it does not always comply — a real run drafted 4 for 5 in most batches. When
   * every draft names a valid scenario number, the missing ones are known: each goes back in the
   * queue once (`requeue`), and one that comes back empty again is given up (`skipped`), so a
   * scenario the model keeps refusing cannot loop forever. When the drafts can't be mapped (a draft
   * with no valid number), nothing can be retried — the shortfall is only counted (`unmapped`).
   */
  private static zyraPlanBatchOutcome(batch: string[], draftScenarios: Array<number | null>, retried: string[]): { covered: number; requeue: string[]; skipped: number; unmapped: number } {
    const mapped = draftScenarios.every((n) => n !== null && Number.isInteger(n) && n >= 1 && n <= batch.length);
    if (!mapped) {
      const covered = Math.min(draftScenarios.length, batch.length);
      return { covered, requeue: [], skipped: 0, unmapped: batch.length - covered };
    }
    const hit = new Set(draftScenarios as number[]);
    const missing = batch.filter((_, index) => !hit.has(index + 1));
    const requeue = missing.filter((scenario) => !retried.includes(scenario));
    return { covered: batch.length - missing.length, requeue, skipped: missing.length - requeue.length, unmapped: 0 };
  }

  /** Scenarios that have a test case. A plan started before coveredCount existed only tracked doneCount. */
  private static zyraPlanCovered(plan: Body): number {
    return Number(plan.coveredCount ?? plan.doneCount ?? 0);
  }

  /*
   * The reply posted with each plan batch. "X/Y scenarios covered" counts scenarios that actually
   * have a test case — doneCount (scenarios handed to a batch, which grows with retries) is the plan's
   * internal cursor and zyraPlanTransition's guard, not progress. A batch that fully delivered keeps
   * the original wording; anything retried, given up or unaccounted for is said, never implied covered.
   */
  private static zyraPlanBatchReply(p: { drafted: number; covered: number; totalCount: number; remaining: number; requeued: number; skipped: number; unmapped: number; moreTickets?: boolean }): string {
    if (zyraReplyLanguage() === "ru") {
      const notesRu = [
        p.requeued ? ZYRA_RU.planNoteRequeued(p.requeued) : "",
        p.skipped ? ZYRA_RU.planNoteSkipped(p.skipped) : "",
        p.unmapped ? ZYRA_RU.planNoteUnmapped(p.unmapped) : ""
      ].join("");
      if (p.moreTickets) return ZYRA_RU.planBatchMoreTickets(p.drafted, p.covered, p.totalCount, notesRu);
      if (p.remaining) return ZYRA_RU.planBatchMore(p.drafted, p.covered, p.totalCount, notesRu, p.remaining);
      if (p.covered >= p.totalCount) return ZYRA_RU.planBatchFinalAll(p.drafted, p.totalCount);
      return ZYRA_RU.planBatchFinalPartial(p.drafted, p.covered, p.totalCount, notesRu);
    }
    const notes = [
      p.requeued ? ` ${p.requeued} scenario(s) in this batch came back without a test case and will be retried in a later batch.` : "",
      p.skipped ? ` ${p.skipped} scenario(s) still produced no test case after a retry and were skipped.` : "",
      p.unmapped ? ` ${p.unmapped} scenario(s) in this batch did not produce a test case.` : ""
    ].join("");
    // A paged plan's total only counts the tickets planned so far, so it is not a finish line.
    if (p.moreTickets) {
      return `Here are ${p.drafted} more test case(s) — ${p.covered}/${p.totalCount} scenarios covered so far, from the tickets planned so far.${notes} More tickets are still to be planned; I'll post the next batch shortly.`;
    }
    if (p.remaining) {
      return `Here are ${p.drafted} more test case(s) — ${p.covered}/${p.totalCount} scenarios covered so far.${notes} Still working on the remaining ${p.remaining}; I'll post the next batch shortly.`;
    }
    if (p.covered >= p.totalCount) {
      return `Here are the final ${p.drafted} test case(s) — all ${p.totalCount} scenarios are now covered. Feel free to review and let me know if you'd like any changes.`;
    }
    return `Here are the final ${p.drafted} test case(s) — ${p.covered} of ${p.totalCount} scenarios are covered; ${p.totalCount - p.covered} produced no test case.${notes} Feel free to review and let me know if you'd like any changes.`;
  }

  /*
   * One round of a paged plan: the next page of the project's synced tickets ("<KEY>: summary"
   * documents, any provider), planned into scenarios. A broad "all tickets" request used to plan from
   * the ~25 tickets knowledgeTicketCatalogue shows, so a project with thousands of tickets got at most
   * ZYRA_PLAN_MAX_SCENARIOS scenarios in total. Pages run in id order, so the cursor stays valid across
   * restarts and tickets synced or deleted mid-plan, and every round advances it — the plan always ends.
   * A page shorter than ZYRA_PLAN_TICKET_PAGE is the last one. Throws on a database or provider failure:
   * the caller pauses the plan rather than mistake a failed page for the end of the tickets.
   */
  private async zyraPlanTicketRound(params: {
    projectId: string;
    provider: string;
    model: string;
    key: Body;
    message: string;
    cursor: string | null;
    scope?: ZyraPlanTicketScope;
  }): Promise<ZyraPlanRound> {
    if (params.scope) return this.zyraPlanScopedTicketRound({ ...params, scope: params.scope });
    const size = LegacyService.ZYRA_PLAN_TICKET_PAGE;
    const res = await this.db.query<{ id: string; title: string; content_text: string | null }>(
      `SELECT id, title, content_text
       FROM knowledge_documents
       WHERE project_id = $1 AND is_deleted = false AND (document_type != 'ai_memory' OR status = 'approved')
         AND title ~ '^[A-Za-z][A-Za-z0-9]*-[0-9]+\\s*:'
         AND ($2::uuid IS NULL OR id > $2::uuid)
       ORDER BY id
       LIMIT $3`,
      [params.projectId, params.cursor, size]
    );
    if (!res.rows.length) return { scenarios: [], cursor: params.cursor, hasMore: false, tickets: 0 };
    const knowledge = res.rows.map((row) => ({ title: row.title, content: String(row.content_text || "").slice(0, LegacyService.ZYRA_BROAD_TICKET_CHARS) }));
    const existingTestcases = await this.existingTestcaseSnapshot(params.projectId, knowledge.map((ticket) => ticket.title).join(" "), "");
    const scenarios = await this.planZyraChatScenarios({
      projectId: params.projectId,
      provider: params.provider,
      model: params.model,
      key: params.key,
      message: params.message,
      knowledge,
      existingTestcases,
      maxScenarios: LegacyService.ZYRA_PLAN_MAX_SCENARIOS
    });
    return { scenarios, cursor: res.rows[res.rows.length - 1].id, hasMore: res.rows.length === size, tickets: res.rows.length };
  }

  /*
   * One round of a ticket-scoped plan (the user chose "Generate all tickets in batches" — see
   * zyraTicketScopeQuestion): ONE ticket, planned against its own budget (scope.perTicket) instead of
   * sharing a planner call's ZYRA_PLAN_MAX_SCENARIOS with every other ticket. Each scenario is labelled
   * "[KEY] …", which is how a batch later reads exactly its own tickets (zyraBatchTicketKeys) and how a
   * ticket that planned nothing is named at the end (`emptyKeys`). It reads one ticket ahead, so the
   * round that plans the last ticket already knows it is the last — the plan never needs an empty extra
   * round (and an empty extra "finished" message) to find that out.
   */
  private async zyraPlanScopedTicketRound(params: {
    projectId: string;
    provider: string;
    model: string;
    key: Body;
    message: string;
    cursor: string | null;
    scope: ZyraPlanTicketScope;
  }): Promise<ZyraPlanRound> {
    const res = await this.db.query<{ id: string; title: string; content_text: string | null; ticket_key: string }>(
      `SELECT id, title, content_text, ticket_key FROM (${LegacyService.ZYRA_TICKET_DOCS_SQL}) t
       WHERE ($3::uuid IS NULL OR id > $3::uuid)
       ORDER BY id
       LIMIT 2`,
      [params.projectId, params.scope.ticketKeys, params.cursor]
    );
    const row = res.rows[0];
    if (!row) return { scenarios: [], cursor: params.cursor, hasMore: false, tickets: 0, emptyKeys: [] };
    const key = String(row.ticket_key);
    const existingTestcases = await this.existingTestcaseSnapshot(params.projectId, row.title, "");
    const planned = await this.planZyraChatScenarios({
      projectId: params.projectId,
      provider: params.provider,
      model: params.model,
      key: params.key,
      message: `${params.message}

Plan scenarios for ${key} only — every other ticket in this request is planned separately.`,
      knowledge: [{ title: row.title, content: String(row.content_text || "").slice(0, LegacyService.ZYRA_SCOPED_TICKET_CHARS) }],
      existingTestcases,
      maxScenarios: params.scope.perTicket
    });
    return { scenarios: planned.map((scenario) => `[${key}] ${scenario}`), cursor: row.id, hasMore: res.rows.length > 1, tickets: 1, emptyKeys: planned.length ? [] : [key] };
  }

  // Plans ticket pages onto `scenarios` until it holds `target` of them or the tickets run out.
  // `maxRounds` bounds one call (a page whose scenarios all exist already adds none); the caller
  // saves the returned cursor and calls again, so progress is kept either way.
  private async zyraPlanFill(params: {
    projectId: string;
    provider: string;
    model: string;
    key: Body;
    message: string;
    scenarios: string[];
    cursor: string | null;
    target: number;
    maxRounds: number;
    scope?: ZyraPlanTicketScope;
  }): Promise<ZyraPlanRound> {
    let { scenarios, cursor } = params;
    let hasMore = true;
    let tickets = 0;
    const emptyKeys: string[] = [];
    for (let round = 0; round < params.maxRounds && hasMore && scenarios.length < params.target; round++) {
      const next = await this.zyraPlanTicketRound({ projectId: params.projectId, provider: params.provider, model: params.model, key: params.key, message: params.message, cursor, ...(params.scope ? { scope: params.scope } : {}) });
      scenarios = LegacyService.mergeZyraScenarios(scenarios, next.scenarios, Number.MAX_SAFE_INTEGER);
      cursor = next.cursor;
      hasMore = next.hasMore;
      tickets += next.tickets;
      emptyKeys.push(...(next.emptyKeys ?? []));
    }
    return { scenarios, cursor, hasMore, tickets, ...(params.scope ? { emptyKeys } : {}) };
  }

  // A request that is about the project's tickets as a whole, not one feature or one named ticket.
  private static readonly ZYRA_ALL_TICKETS_RE = /\b(tickets?|issues?|user stories|stories|requirements?|jira|epics?)\b/i;

  /*
   * Plans the next ticket page(s) for a running paged plan whose queue ran below one batch, and saves
   * the result. Returns true when the plan advanced and is still current; false when it was superseded
   * or stale (nothing written) or planning failed (the plan is paused with a message, nothing lost —
   * the cursor is unchanged, so "continue" retries the same page).
   */
  private async zyraRefillPlan(projectId: string, userId: string | null, sessionId: string, plan: Body, batchSize: number): Promise<boolean> {
    const planId = String(plan.planId || "");
    const doneCount = Number(plan.doneCount || 0);
    const queue = normalizeJsonArray(plan.remainingScenarios).map(String);
    const cursor = typeof plan.ticketCursor === "string" ? plan.ticketCursor : null;
    const recorder = new ZyraTurnTraceRecorder();
    recorder.onStage("plan:tickets", { fromScenario: Math.min(doneCount + 1, Number(plan.totalCount || 0)), totalCount: Number(plan.totalCount || 0) });
    try {
      const capabilities = await this.zyraProjectCapabilities(projectId);
      const scope = LegacyService.zyraPlanTicketScopeOf(plan);
      let filled: ZyraPlanRound = { scenarios: queue, cursor, hasMore: false, tickets: 0 };
      // Knowledge-base access turned off mid-plan: the tickets can't be read, so what is queued is what is left.
      if (capabilities.knowledgeBase) {
        const allocation = await this.zyraAiAllocation(projectId);
        if (!allocation.key) throw new Error(allocation.reason || "No AI key is available for this project.");
        const provider = String(allocation.key.provider || "openai").toLowerCase();
        filled = await this.zyraPlanFill({
          projectId,
          provider,
          model: normalizeProviderModel(provider, allocation.key.default_model),
          key: allocation.key,
          message: String(plan.originalMessage || ""),
          scenarios: queue,
          cursor,
          target: batchSize,
          maxRounds: LegacyService.ZYRA_PLAN_FILL_ROUNDS,
          ...(scope ? { scope } : {})
        });
      }
      return await this.zyraPlanTransition(sessionId, planId, doneCount, async (client, current) => {
        await client.query(
          "UPDATE zyra_chat_sessions SET active_plan = $2::jsonb, updated_at = now() WHERE id = $1",
          [sessionId, JSON.stringify({
            ...current,
            remainingScenarios: filled.scenarios,
            totalCount: Number(current.totalCount || 0) + (filled.scenarios.length - queue.length),
            ticketCursor: filled.cursor,
            ticketsHasMore: filled.hasMore,
            // A ticket-scoped plan also counts tickets, and remembers each one that planned nothing.
            ...(scope ? {
              ticketsDone: Number(current.ticketsDone || 0) + filled.tickets,
              unprocessedTickets: [
                ...normalizeJsonArray(current.unprocessedTickets),
                ...(filled.emptyKeys ?? []).map((key) => ({ key, reason: "no_scenarios" }))
              ]
            } : LegacyService.zyraPlanTracksTickets(current) ? { ticketsDone: Number(current.ticketsDone || 0) + filled.tickets } : {})
          })]
        );
      });
    } catch (err) {
      const detail = this.extractAiErrorMessage(err);
      const covered = LegacyService.zyraPlanCovered(plan);
      const totalCount = Number(plan.totalCount || 0);
      await this.zyraPlanTransition(sessionId, planId, doneCount, async (client, current) => {
        await this.postZyraPlanMessage(client, projectId, sessionId, userId, zyraReplyLanguage() === "ru" ? ZYRA_RU.planPausedOnError(detail, covered, totalCount) : `I ran into an issue planning the next tickets (${detail}). Pausing here — ${covered}/${totalCount} scenarios covered. Say "continue" and I'll retry.`, [], [], "answer", recorder.fail(detail || "Planning the next tickets did not complete."));
        await client.query("UPDATE zyra_chat_sessions SET active_plan = $2::jsonb WHERE id = $1", [sessionId, JSON.stringify({ ...current, status: "paused" })]);
      });
      await this.notifyUsers([userId], {
        type: "zyra_task_failed",
        title: notificationMessages.zyraTaskFailed(),
        link: notificationLinks.zyraTaskBoard(projectId),
        memberOf: { projectId }
      });
      return false;
    }
  }

  // "All possible cases" no longer asks the model for everything in one shot (that instruction
  // was truncating past the provider's output token ceiling and returning invalid JSON). Instead
  // Zyra first plans a todo list of distinct scenarios, generates the first small batch inline,
  // and hands the rest to a fire-and-forget loop that posts each remaining batch as its own chat
  // message — mirroring a todo-list-then-execute-one-by-one workflow.
  async startZyraChatPlan(params: {
    projectId: string;
    userId: string;
    sessionId: string;
    provider: string;
    model: string;
    key: Body;
    message: string;
    knowledge: Array<{ title: string; content: string; citation?: ZyraKnowledgeCitation }>;
    existingTestcases: ZyraGenerationInput["existingTestcases"];
    jiraIssueKeys: string[];
    suites: Array<{ id: string; name: string }>;
    conversation?: string;
    routedSuite?: { id?: string; name?: string } | null;
    jira?: Array<{ key: string; summary: string; description: string }>;
    bugs?: ZyraGenerationInput["bugs"];
    // Covers only this method's own synchronous first batch — see generateZyraChatTestcasesWithAi's
    // own doc comment for why the background continuation loop stays untraced.
    trace?: TurnHandle;
    knowledgeConfidence?: RagRetrievalConfidence;
    contextRefs?: ZyraTurnContextRefs;
    // The session's language, read by generateZyraChatCreateDecision.
    language?: ExportLocale;
    // The project's "Test cases per task" range: sets how many test cases each batch holds.
    projectTestcaseRange?: string;
    // Set once the user chose "Generate all tickets in batches" — see startZyraTicketScopedPlan.
    ticketScope?: { ticketKeys: string[] | null; perTicket?: number };
    // The router's reading of what the request is for — decides the paged all-tickets plan below.
    routedScope?: ZyraRoutedScope;
  }): Promise<ZyraChatDecision> {
    const batchSize = LegacyService.zyraBatchSize(String(params.projectTestcaseRange || "all"));
    if (params.ticketScope) return this.startZyraTicketScopedPlan(params, params.ticketScope, batchSize);
    let scenarios: string[] = [];
    // Set when the plan walks the project's tickets page by page (zyraPlanTicketRound) instead of
    // planning once from what the search matched.
    let paging: { cursor: string | null; hasMore: boolean } | null = null;
    // A paged plan's ticket progress: documents planned so far out of all of them (zyraTicketDocumentCount).
    let pagedTickets: { done: number; total: number } | null = null;
    try {
      // Paged only for a request about the tickets as a whole: nothing named outright, no confident
      // search match. A named ticket or folder, or one feature, plans from what it matched.
      // The router's scope decides when it reported one ("all_tickets"/"project" page through every
      // ticket, whatever the wording); the keyword test is only the fallback for a router that did not.
      const routedAllTickets = params.routedScope
        ? params.routedScope === "all_tickets" || params.routedScope === "project"
        : params.knowledgeConfidence !== "strong"
        && !this.extractQuotedPhrases(params.message).length
        && LegacyService.ZYRA_ALL_TICKETS_RE.test(`${params.message}\n${params.conversation || ""}`);
      const wantsAllTickets = routedAllTickets
        && !params.jiraIssueKeys.length
        && !this.extractJiraIssueKeys(params.message).length
        && (await this.zyraProjectCapabilities(params.projectId)).knowledgeBase;
      if (wantsAllTickets) {
        const filled = await this.zyraPlanFill({
          projectId: params.projectId,
          provider: params.provider,
          model: params.model,
          key: params.key,
          message: params.message,
          scenarios: [],
          cursor: null,
          target: batchSize,
          maxRounds: LegacyService.ZYRA_PLAN_FILL_ROUNDS
        });
        // No synced tickets at all: plan from the matched knowledge, as before.
        if (filled.tickets) {
          scenarios = filled.scenarios;
          paging = { cursor: filled.cursor, hasMore: filled.hasMore };
          pagedTickets = { done: filled.tickets, total: await this.zyraTicketDocumentCount(params.projectId) };
        }
      }
      if (!paging) {
        scenarios = await this.planZyraChatScenarios({
          projectId: params.projectId,
          provider: params.provider,
          model: params.model,
          key: params.key,
          message: params.message,
          knowledge: params.knowledge,
          existingTestcases: params.existingTestcases,
          maxScenarios: LegacyService.ZYRA_PLAN_MAX_SCENARIOS
        });
      }
    } catch {
      scenarios = [];
      paging = null;
    }

    // ponytail: a paged plan whose first ZYRA_PLAN_FILL_ROUNDS pages add under 2 scenarios (those tickets
    // are already covered) falls back like any thin plan, and an ask repeated later starts from the first
    // ticket again. A resume cursor kept across asks would fix that; add it if projects hit this.
    if (scenarios.length < 2) {
      // Planning failed or found too little to plan around — fall back to one bounded batch
      // rather than risk the same truncation the "generate as many as possible" prompt caused.
      return this.generateZyraChatTestcasesWithAi({
        projectId: params.projectId,
        userId: params.userId,
        provider: params.provider,
        model: params.model,
        key: params.key,
        message: params.message,
        knowledge: params.knowledge,
        existingTestcases: params.existingTestcases,
        jiraIssueKeys: params.jiraIssueKeys,
        requestedCount: 10,
        suites: params.suites,
        conversation: params.conversation,
        routedSuite: params.routedSuite,
        jira: params.jira,
        bugs: params.bugs,
        trace: params.trace,
        knowledgeConfidence: params.knowledgeConfidence,
        language: params.language
      });
    }

    const firstBatch = scenarios.slice(0, batchSize);
    const decision = await this.generateZyraChatTestcasesWithAi({
      projectId: params.projectId,
      userId: params.userId,
      provider: params.provider,
      model: params.model,
      key: params.key,
      message: this.zyraBatchMessage(params.message, firstBatch),
      planBatch: { originalMessage: params.message, scenarios: firstBatch },
      knowledge: params.knowledge,
      existingTestcases: params.existingTestcases,
      jiraIssueKeys: params.jiraIssueKeys,
      requestedCount: firstBatch.length,
      suites: params.suites,
      conversation: params.conversation,
      routedSuite: params.routedSuite,
      jira: params.jira,
      bugs: params.bugs,
      trace: params.trace,
      knowledgeConfidence: params.knowledgeConfidence,
      language: params.language
    });

    // A first-batch scenario that came back without a draft goes to the end of the queue for one retry.
    const first = LegacyService.zyraPlanBatchOutcome(firstBatch, decision.draftScenarios ?? [], []);
    const remaining = [...scenarios.slice(batchSize), ...first.requeue];
    if (!remaining.length && !paging?.hasMore) return decision;

    const planId = randomUUID();
    await this.db.query(
      "UPDATE zyra_chat_sessions SET active_plan = $2::jsonb, updated_at = now() WHERE id = $1",
      [params.sessionId, JSON.stringify({
        planId,
        status: "running",
        originalMessage: params.message,
        jiraIssueKeys: params.jiraIssueKeys,
        // The starting turn's sources: originalMessage is often the follow-up that confirmed the plan
        // ("yes"), which names none of them, so re-gathering on it alone would lose them by batch 2.
        contextRefs: params.contextRefs || null,
        routedSuite: params.routedSuite || null,
        remainingScenarios: remaining,
        batchSize,
        // Only a paged plan has these: where the next ticket page starts, and whether there is one.
        ...(paging ? { ticketCursor: paging.cursor, ticketsHasMore: paging.hasMore } : {}),
        // Ticket progress for the batch messages (zyraTicketPlanSummary) — "all the tickets" is no
        // longer reported only in scenarios.
        ...(pagedTickets ? { ticketsDone: pagedTickets.done, ticketsSynced: pagedTickets.total, ticketsTotal: pagedTickets.total } : {}),
        doneCount: firstBatch.length,
        totalCount: scenarios.length,
        // Scenarios that have a test case — what progress shows (see zyraPlanBatchReply). doneCount
        // stays the cursor zyraPlanTransition guards on.
        coveredCount: first.covered,
        // Scenarios already put back once; one that comes back empty again is skipped, not retried.
        retriedScenarios: first.requeue
      })]
    );
    void this.continueZyraChatPlan(params.projectId, params.userId, params.sessionId, planId).catch(() => undefined);
    const pagedProgress = pagedTickets ? LegacyService.zyraTicketPlanSummary({ ticketsDone: pagedTickets.done, ticketsSynced: pagedTickets.total }, false) : "";

    if (zyraReplyLanguage() === "ru") {
      const intro = first.requeue.length
        ? ZYRA_RU.planFirstIntroRequeued(decision.testcases.length, firstBatch.length, first.requeue.length)
        : first.unmapped
          ? ZYRA_RU.planFirstIntroUnmapped(decision.testcases.length, firstBatch.length, first.unmapped)
          : ZYRA_RU.planFirstIntro(firstBatch.length);
      return { ...decision, reply: ZYRA_RU.planStarted(scenarios.length, intro, remaining.length, decision.reply) + (paging?.hasMore ? ZYRA_RU.planMorePagedTickets : "") + pagedProgress };
    }
    const firstIntro = first.requeue.length
      ? `Here are ${decision.testcases.length} test case(s) for the first ${firstBatch.length} — ${first.requeue.length} scenario(s) came back without a test case and will be retried in a later batch.`
      : first.unmapped
        ? `Here are ${decision.testcases.length} test case(s) for the first ${firstBatch.length} — ${first.unmapped} of those scenario(s) did not produce a test case.`
        : `Here are the first ${firstBatch.length}.`;
    return {
      ...decision,
      reply: `I identified ${scenarios.length} distinct scenarios to cover${paging?.hasMore ? " from the first tickets, and I'll plan the rest of the tickets as I go" : ""}. ${firstIntro} I'll keep generating the rest (${remaining.length} more${paging?.hasMore ? " so far" : ""}) and post them here as they're ready; feel free to review these in the meantime.\n\n${decision.reply}${pagedProgress}`
    };
  }

  /*
   * The plan behind "Generate all tickets in batches": every selected ticket (or every synced ticket,
   * for "all the tickets"), planned one ticket per round against its own budget and generated in
   * batches of the project's size. Differs from the paged plan above in what it promises — each ticket
   * is accounted for: one that isn't synced is named up front, one that plans nothing is recorded, and
   * the last message says how many tickets got test cases and which did not (zyraTicketPlanSummary).
   *
   * The first fill keeps planning until it has something to generate or the tickets run out, so a run
   * of already-covered tickets at the front never reads as "nothing to do". Each round advances the
   * cursor, so that loop ends.
   */
  private async startZyraTicketScopedPlan(
    params: Parameters<LegacyService["startZyraChatPlan"]>[0],
    ticketScope: { ticketKeys: string[] | null; perTicket?: number },
    batchSize: number
  ): Promise<ZyraChatDecision> {
    const ru = zyraReplyLanguage() === "ru";
    const perTicket = Math.max(1, Number(ticketScope.perTicket) || LegacyService.zyraBatchSize(String(params.projectTestcaseRange || "all")));
    const scope: ZyraPlanTicketScope = { ticketKeys: ticketScope.ticketKeys, perTicket };
    const synced = await this.zyraSyncedTicketKeys(params.projectId, scope.ticketKeys);
    const missing = scope.ticketKeys ? scope.ticketKeys.filter((key) => !synced.includes(key)) : [];
    const ticketsTotal = scope.ticketKeys ? scope.ticketKeys.length : synced.length;
    const answer = (reply: string): ZyraChatDecision => ({
      reply,
      reasoningSummary: ru ? ZYRA_RU.ticketScopedReasoning : "Ticket-by-ticket batched generation.",
      actionType: "answer",
      operations: [],
      testcases: []
    });
    if (!synced.length) {
      return answer(ru
        ? ZYRA_RU.ticketsNoneSynced(ticketsTotal)
        : `None of the ${ticketsTotal} selected ticket(s) is synced to TestPilot yet, so there is nothing to generate from. Sync them and ask again.`);
    }

    let filled: ZyraPlanRound = { scenarios: [], cursor: null, hasMore: true, tickets: 0, emptyKeys: [] };
    try {
      while (filled.hasMore && !filled.scenarios.length) {
        const next = await this.zyraPlanFill({
          projectId: params.projectId,
          provider: params.provider,
          model: params.model,
          key: params.key,
          message: params.message,
          scenarios: [],
          cursor: filled.cursor,
          target: batchSize,
          maxRounds: LegacyService.ZYRA_PLAN_FILL_ROUNDS,
          scope
        });
        filled = { ...next, tickets: filled.tickets + next.tickets, emptyKeys: [...(filled.emptyKeys ?? []), ...(next.emptyKeys ?? [])] };
      }
    } catch (err) {
      const { cause } = LegacyService.zyraFailureCause(this.extractAiErrorMessage(err));
      return answer(ru ? ZYRA_RU.ticketsPlanFailed(cause) : `I couldn't start planning the tickets (${cause}). Nothing was generated — ask again to retry.`);
    }

    // Everything the ticket lines report from; saved into the plan below when there is more to do.
    const ticketState = {
      ticketScope: scope,
      ticketsTotal,
      ticketsSynced: synced.length,
      ticketsDone: filled.tickets,
      unprocessedTickets: [
        ...missing.map((key) => ({ key, reason: "not_synced" })),
        ...(filled.emptyKeys ?? []).map((key) => ({ key, reason: "no_scenarios" }))
      ]
    };
    const skippedNote = missing.length
      ? (ru ? ZYRA_RU.ticketsSkippedUnsynced(missing.length, missing.join(", ")) : `\n${missing.length} ticket(s) aren't synced to TestPilot and will be skipped: ${missing.join(", ")}.`)
      : "";
    if (!filled.scenarios.length) {
      return answer((ru ? ZYRA_RU.ticketsNothingNew(ticketsTotal) : `I went through all ${ticketsTotal} ticket(s), but none had new scenarios to cover — the existing test cases already cover them.`) + LegacyService.zyraTicketPlanSummary(ticketState, true));
    }

    const firstBatch = filled.scenarios.slice(0, batchSize);
    const capabilities = await this.zyraProjectCapabilities(params.projectId);
    const decision = await this.generateZyraScopedBatch({
      projectId: params.projectId,
      userId: params.userId,
      provider: params.provider,
      model: params.model,
      key: params.key,
      originalMessage: params.message,
      batch: firstBatch,
      jiraIssueKeys: params.jiraIssueKeys,
      capabilities,
      routedSuite: params.routedSuite ?? null,
      language: params.language,
      trace: params.trace
    });
    const first = LegacyService.zyraPlanBatchOutcome(firstBatch, decision.draftScenarios ?? [], []);
    const remaining = [...filled.scenarios.slice(batchSize), ...first.requeue];
    const done = !remaining.length && !filled.hasMore;
    const firstIntro = first.requeue.length
      ? (ru ? ZYRA_RU.planFirstIntroRequeued(decision.testcases.length, firstBatch.length, first.requeue.length) : `Here are ${decision.testcases.length} test case(s) for the first ${firstBatch.length} scenarios — ${first.requeue.length} came back without a test case and will be retried in a later batch.`)
      : first.unmapped
        ? (ru ? ZYRA_RU.planFirstIntroUnmapped(decision.testcases.length, firstBatch.length, first.unmapped) : `Here are ${decision.testcases.length} test case(s) for the first ${firstBatch.length} scenarios — ${first.unmapped} of them did not produce a test case.`)
        : (ru ? ZYRA_RU.planFirstIntro(firstBatch.length) : `Here are the first ${firstBatch.length}.`);
    const lead = ru
      ? ZYRA_RU.ticketScopedStarted(ticketsTotal, batchSize, firstIntro, decision.reply)
      : `I'm generating test cases for ${ticketsTotal} ticket(s) one ticket at a time, in batches of up to ${batchSize}. ${firstIntro}${done ? "" : " I'll post the rest here as they're ready; feel free to review these in the meantime."}\n\n${decision.reply}`;
    const reply = `${lead}${skippedNote}${LegacyService.zyraTicketPlanSummary(ticketState, done)}`;
    if (done) return { ...decision, reply };

    const planId = randomUUID();
    await this.db.query(
      "UPDATE zyra_chat_sessions SET active_plan = $2::jsonb, updated_at = now() WHERE id = $1",
      [params.sessionId, JSON.stringify({
        planId,
        status: "running",
        originalMessage: params.message,
        jiraIssueKeys: params.jiraIssueKeys,
        // Not carried: the starting turn's sources are the first tickets the message named, and each
        // batch reads its own tickets instead (generateZyraScopedBatch).
        contextRefs: null,
        routedSuite: params.routedSuite || null,
        remainingScenarios: remaining,
        batchSize,
        ticketCursor: filled.cursor,
        ticketsHasMore: filled.hasMore,
        doneCount: firstBatch.length,
        totalCount: filled.scenarios.length,
        coveredCount: first.covered,
        retriedScenarios: first.requeue,
        ...ticketState
      })]
    );
    void this.continueZyraChatPlan(params.projectId, params.userId, params.sessionId, planId).catch(() => undefined);
    return { ...decision, reply };
  }

  /*
   * One batch of a ticket-scoped plan: sources read for the batch's own tickets (zyraBatchTicketKeys)
   * rather than for the original message, which can name more tickets than any one lookup keeps
   * (ZYRA_NAMED_TICKET_LIMIT) and would pad every batch with tickets it isn't about. Existing coverage
   * is re-read here too, so a batch sees what the batches before it staged.
   */
  private async generateZyraScopedBatch(params: {
    projectId: string;
    userId: string | null;
    provider: string;
    model: string;
    key: Body;
    originalMessage: string;
    batch: string[];
    jiraIssueKeys: string[];
    capabilities: ZyraCapabilities;
    routedSuite: { id?: string; name?: string } | null;
    language?: ExportLocale;
    trace?: TurnHandle;
    onContext?: (context: Awaited<ReturnType<LegacyService["zyraGenerationContext"]>>) => void;
  }): Promise<ZyraChatDecision> {
    const batchKeys = LegacyService.zyraBatchTicketKeys(params.batch);
    const batchJiraKeys = params.jiraIssueKeys.filter((key) => batchKeys.includes(key));
    const context = await this.zyraGenerationContext(params.projectId, `${batchKeys.join(" ")}\n${params.batch.join("\n")}`, batchJiraKeys, params.capabilities, null);
    params.onContext?.(context);
    const batchRequest = `${params.originalMessage}\n\nThis batch covers ${batchKeys.join(", ")}.`;
    return this.generateZyraChatTestcasesWithAi({
      projectId: params.projectId,
      userId: params.userId,
      provider: params.provider,
      model: params.model,
      key: params.key,
      message: this.zyraBatchMessage(batchRequest, params.batch),
      planBatch: { originalMessage: batchRequest, scenarios: params.batch },
      knowledge: context.knowledge,
      existingTestcases: context.existingTestcases,
      jiraIssueKeys: batchJiraKeys,
      jira: context.jira,
      knowledgeConfidence: context.knowledgeConfidence,
      bugs: context.bugs,
      requestedCount: params.batch.length,
      suites: context.suites,
      routedSuite: params.routedSuite,
      trace: params.trace,
      language: params.language
    });
  }

  /*
   * `actionType` found by review to matter, not cosmetic: every call site used to hardcode 'create'
   * regardless of whether `testcases` actually carried anything. A plan's status/progress messages
   * (stopped, resumed, no key, capability disabled, paused-on-error) always pass `testcases: []` —
   * with `action_type: 'create'` hardcoded, EVERY one of those tripped the frontend's
   * missingStructuredData defense-in-depth guard (page.tsx), which treats "actionType create/update/
   * archive/mixed with zero testcases and no reviewRequestId" as a sign something failed silently.
   * A user clicking Stop would see "Stopped at your request — 5/20 scenarios covered." immediately
   * followed by "⚠️ Zyra didn't return structured data for this reply" on a message that was never
   * supposed to carry any. Callers now say what this message actually is: 'create' only when
   * `testcases.length > 0` is genuinely possible (the batch-drafts success path), 'answer' for every
   * pure status message, matching how normalizeZyraChatDecision already routes a zero-mutation reply.
   */
  // `trace`: a plan message answers no user message of its own, so it carries its own trace — what
  // this batch (or this stop/resume) actually did.
  // `reviewRequestId`: the ai_generation_requests row applyZyraChatOperations staged this batch's
  // proposed drafts into. The frontend only renders proposed rows inside a review panel addressed by
  // the message's review_request_id — omitting it (as every batch after the first once did) left
  // "N test cases drafted for review" with nothing under it. Status-only messages pass null.
  // `status` "generating": a batch's message posted when its first draft is staged, so its review panel
  // fills while the rest is written — finished by finishZyraPlanMessage.
  private async postZyraPlanMessage(client: ZyraQueryClient, projectId: string, sessionId: string, userId: string | null, reply: string, testcases: Body[], activity: Body[], actionType: "create" | "answer" = "answer", trace: ZyraTurnTrace | null = null, reviewRequestId: string | null = null, status: "completed" | "generating" = "completed"): Promise<string | null> {
    const inserted = await client.query(
      `INSERT INTO zyra_chat_messages
       (session_id, project_id, user_id, role, content, reasoning_summary, action_type, status, testcases, activity, trace, review_request_id)
       VALUES ($1,$2,$3,'assistant',$4,$5,$6,$11,$7::jsonb,$8::jsonb,$9::jsonb,$10)
       RETURNING id`,
      [sessionId, projectId, userId, reply, zyraReplyLanguage() === "ru" ? ZYRA_RU.planMessageReasoning : "Continuing a batched 'all possible cases' generation plan.", actionType, JSON.stringify(testcases), JSON.stringify(activity), trace ? JSON.stringify(trace) : null, reviewRequestId, status]
    );
    await client.query("UPDATE zyra_chat_sessions SET updated_at = now() WHERE id = $1", [sessionId]);
    return inserted.rows[0]?.id ? String(inserted.rows[0].id) : null;
  }

  /** Completes a batch message posted while generating: the batch's final reply, rows and trace. */
  private async finishZyraPlanMessage(client: ZyraQueryClient, sessionId: string, messageId: string, reply: string, testcases: Body[], activity: Body[], actionType: "create" | "answer", trace: ZyraTurnTrace | null, reviewRequestId: string | null): Promise<void> {
    await client.query(
      `UPDATE zyra_chat_messages
       SET content = $2, action_type = $3, status = 'completed', testcases = $4::jsonb, activity = $5::jsonb, trace = $6::jsonb,
           review_request_id = COALESCE($7, review_request_id)
       WHERE id = $1`,
      [messageId, reply, actionType, JSON.stringify(testcases), JSON.stringify(activity), trace ? JSON.stringify(trace) : null, reviewRequestId]
    );
    await client.query("UPDATE zyra_chat_sessions SET updated_at = now() WHERE id = $1", [sessionId]);
  }

  /*
   * Atomically decides whether a background plan batch — or an interactive message superseding one
   * (see sendZyraChatMessage) — may still touch zyra_chat_sessions.active_plan / post a message
   * about it, and applies that decision inside the SAME transaction as the read.
   *
   * Closes a confirmed race: continueZyraChatPlan (the background batch loop, launched
   * fire-and-forget from startZyraChatPlan/resumeZyraChatPlan/resumeInterruptedZyraChatPlans) never
   * claimed sendZyraChatMessage's processing_since lock, so an interactive turn and a running plan
   * could write to the same session concurrently. The loop used to check "is this plan still
   * current" with a plain SELECT, do up to 180s of AI work, then write its result with a second,
   * separately-racy SELECT-then-UPDATE — a new message could supersede the plan in between, and the
   * batch's write would silently resurrect it. Locking the row for the few milliseconds the actual
   * write takes (never across the AI call itself) closes that gap.
   *
   * `expectedDoneCount`, when not null, additionally guards against TWO loop instances racing the
   * SAME planId (an explicit "Resume" click landing the same moment resumeInterruptedZyraChatPlans
   * also resumes it after a restart): if some other instance already advanced doneCount past what
   * this caller's batch started from, this caller is stale even though planId still matches, and
   * must not double-post or double-advance. A stale instance's one already-in-flight AI call is a
   * bounded, accepted cost — this is what stops it from being an unbounded one.
   *
   * Locks only zyra_chat_sessions, never combined with ai_generation_requests in the same
   * transaction — preserves this file's one lock-ordering rule (zyraSaveAttempt's
   * ai_generation_requests → zyra_chat_sessions order, see its own comment) by construction, since
   * this never takes the other lock at all.
   *
   * Returns false (nothing written, nothing posted) when superseded or stale — a discarded batch's
   * generated drafts are not lost: applyZyraChatOperations already staged them as a real,
   * independently reachable ai_generation_requests row before this ever runs; only the chat
   * message and the plan's own progress are what this gates.
   */
  private async zyraPlanTransition(
    sessionId: string,
    planId: string,
    expectedDoneCount: number | null,
    apply: (client: ZyraQueryClient, current: Body) => Promise<void>
  ): Promise<boolean> {
    return this.db.transaction(async (client) => {
      const res = await client.query("SELECT active_plan FROM zyra_chat_sessions WHERE id = $1 FOR UPDATE", [sessionId]);
      const current = (res.rows[0]?.active_plan as Body | undefined) || null;
      if (!current || current.planId !== planId) return false;
      if (expectedDoneCount !== null && Number(current.doneCount || 0) !== expectedDoneCount) return false;
      await apply(client, current);
      return true;
    });
  }

  /*
   * A genuinely new user message supersedes WHATEVER plan is active, not just the one this request
   * happened to observe a moment earlier — unlike zyraPlanTransition's other callers, there is no
   * specific planId to insist on here. Takes the same row lock so this can never interleave with a
   * concurrent continueZyraChatPlan batch commit (see zyraPlanTransition's comment for the race this
   * whole family closes). A no-op, still under the lock, when nothing is active — cheaper than
   * branching in every caller.
   */
  private async zyraSupersedePlan(sessionId: string): Promise<void> {
    await this.db.transaction(async (client) => {
      const res = await client.query("SELECT active_plan FROM zyra_chat_sessions WHERE id = $1 FOR UPDATE", [sessionId]);
      if (!res.rows[0]?.active_plan) return;
      await client.query("UPDATE zyra_chat_sessions SET active_plan = NULL WHERE id = $1", [sessionId]);
    });
  }

  /*
   * Fire-and-forget continuation (mirrors processZyraTask's pattern): re-checks the plan id (and,
   * via zyraPlanTransition, doneCount) before ever writing, so a new user message — which
   * supersedes an in-flight plan the same way, see sendZyraChatMessage — or a duplicate loop
   * instance stops this one cleanly instead of racing writes into the session.
   *
   * `plan.status !== "running"` (found missing by review — this loop used to check ONLY planId, so
   * stopZyraChatPlan's "paused" status was accepted and written but never actually consulted here,
   * meaning Stop was accepted, honestly reported back to the user, and then silently ignored: the
   * loop ran every remaining batch to completion regardless of when Stop was clicked) is what
   * actually makes "checks active_plan before starting the next batch" — this function's own
   * pre-existing comment, describing behaviour that was never implemented — true. A batch already
   * in flight when Stop lands is deliberately NOT aborted (no partial/cancelled AI call, no billed
   * work thrown away mid-request) — it finishes and posts normally, and zyraPlanTransition's commit
   * for it correctly preserves whatever status the LOCKED read actually finds (see that method's own
   * comment: it spreads `current`, never the stale pre-generation `plan` closure). This check is
   * what stops the NEXT batch, the one genuinely still in this process's control, from starting.
   *
   * Written as a whitelist (`!== "running"`), not a blacklist for "paused" specifically: `status` is
   * only ever "running" or "paused" today, but a whitelist means a future third status is treated as
   * "stop, don't guess" by default rather than needing this line updated in lockstep with wherever
   * that status gets introduced.
   */
  // The background loop has no turn around it — it runs after the request returned, or on boot with
  // no request at all — so it sets the session's language itself for the plan messages it posts. A
  // new message would supersede the plan, so the language read here holds for the plan's lifetime.
  private async continueZyraChatPlan(projectId: string, userId: string | null, sessionId: string, planId: string): Promise<void> {
    const language = await this.zyraSessionLanguage(projectId, sessionId);
    return runInZyraLanguage(language, () => this.continueZyraChatPlanInLanguage(projectId, userId, sessionId, planId));
  }

  private async continueZyraChatPlanInLanguage(projectId: string, userId: string | null, sessionId: string, planId: string): Promise<void> {
    for (; ;) {
      // language is re-read with the plan on every batch, so a message sent from a Russian browser
      // mid-plan switches the remaining batches too — and a plan resumed on boot, with no request
      // at all, still writes in the language its session was last spoken in.
      const sessionRes = await this.db.query("SELECT active_plan, language FROM zyra_chat_sessions WHERE id = $1 AND project_id = $2", [sessionId, projectId]);
      const plan = sessionRes.rows[0]?.active_plan as Body | undefined;
      if (!plan || plan.planId !== planId || plan.status !== "running") return;
      const language = LegacyService.zyraStoredLanguage(sessionRes.rows[0]?.language);

      const remainingScenarios = normalizeJsonArray(plan.remainingScenarios).map(String);
      const batchSize = Number(plan.batchSize) || LegacyService.ZYRA_PLAN_BATCH_SIZE;
      // A paged plan plans its next tickets whenever the queue can't fill a batch. The refill saves its
      // cursor, so re-reading the plan here always makes progress, and it ends when the tickets do.
      if (plan.ticketsHasMore && remainingScenarios.length < batchSize) {
        if (!(await this.zyraRefillPlan(projectId, userId, sessionId, plan, batchSize))) return;
        continue;
      }
      const batch = remainingScenarios.slice(0, batchSize);
      const doneCount = Number(plan.doneCount || 0);
      const totalCount = Number(plan.totalCount || 0);
      const retried = normalizeJsonArray(plan.retriedScenarios).map(String);
      const ticketScope = LegacyService.zyraPlanTicketScopeOf(plan);
      if (!batch.length) {
        await this.zyraPlanTransition(sessionId, planId, doneCount, async (client, current) => {
          // A ticket-scoped plan whose last tickets planned nothing still owes its ticket summary — it
          // must never just stop.
          if (ticketScope || LegacyService.zyraPlanTracksTickets(current)) {
            await this.postZyraPlanMessage(client, projectId, sessionId, userId, `${zyraReplyLanguage() === "ru" ? ZYRA_RU.ticketsFinished : "Finished working through the tickets."}${LegacyService.zyraTicketPlanSummary(current, true)}`, [], []);
          }
          await client.query("UPDATE zyra_chat_sessions SET active_plan = NULL WHERE id = $1", [sessionId]);
        });
        return;
      }

      // Each batch message carries its own trace: this loop answers no user message, so there is no
      // other row the steps could live on. Built in memory and written with the message itself — a
      // batch whose commit is discarded (superseded, stale) posts nothing, trace included.
      const recorder = new ZyraTurnTraceRecorder();
      const stage = recorder.onStage;
      // doneCount runs past totalCount once retried scenarios come round again — the label stays
      // within the plan's size and says how many of this batch are retries.
      const retrying = batch.filter((scenario) => retried.includes(scenario)).length;
      stage("plan:batch", {
        fromScenario: Math.min(doneCount + 1, totalCount),
        toScenario: Math.min(doneCount + batch.length, totalCount),
        totalCount,
        ...(retrying ? { retrying } : {})
      });

      // Hoisted so the catch block below can still record tokens from a billed-but-unparsed
      // response even though provider/model are only known once the allocation resolves.
      let provider = "unknown";
      let model = "unknown";
      // This batch's review batch, filled as its drafts are written, and the chat message that shows
      // it — posted when the first draft is staged (createZyraLiveBatch's onRowCreated).
      let live: ZyraLiveBatch | undefined;
      let batchMessageId: string | null = null;
      try {
        const allocation = await this.zyraAiAllocation(projectId);
        if (!allocation.key) {
          stage("plan:batch", { status: "blocked", reason: allocation.reason }, "update");
          await this.zyraPlanTransition(sessionId, planId, doneCount, async (client) => {
            await this.postZyraPlanMessage(client, projectId, sessionId, userId, zyraReplyLanguage() === "ru" ? ZYRA_RU.planNoKey(allocation.reason) : `I couldn't continue generating more test cases — ${allocation.reason}`, [], [], "answer", recorder.finish());
            await client.query("UPDATE zyra_chat_sessions SET active_plan = NULL WHERE id = $1", [sessionId]);
          });
          return;
        }
        const capabilities = await this.zyraProjectCapabilities(projectId);
        if (!capabilities.generation) {
          stage("plan:batch", { status: "blocked", reason: "Test case generation is off for this project" }, "update");
          await this.zyraPlanTransition(sessionId, planId, doneCount, async (client) => {
            await this.postZyraPlanMessage(client, projectId, sessionId, userId, zyraReplyLanguage() === "ru" ? ZYRA_RU.planGenerationDisabled : "Test case generation was disabled for Asisten QA in this project, so I stopped generating the remaining scenarios. Enable it under Asisten QA → Settings → Capabilities to continue.", [], [], "answer", recorder.finish());
            await client.query("UPDATE zyra_chat_sessions SET active_plan = NULL WHERE id = $1", [sessionId]);
          });
          return;
        }
        provider = String(allocation.key.provider || "openai").toLowerCase();
        model = normalizeProviderModel(provider, allocation.key.default_model);
        const originalMessage = String(plan.originalMessage || "");
        const jiraIssueKeys = normalizeJsonArray(plan.jiraIssueKeys).map(String);
        // Carried in the plan so every batch files into the suite the user asked for, not just
        // the first — a routed suite id is not recoverable from the original message text.
        const batchSuite = (plan.routedSuite as { id?: string; name?: string } | null) || null;
        const emitContext = (context: Awaited<ReturnType<LegacyService["zyraGenerationContext"]>>) => {
          LegacyService.emitZyraContextSteps(stage, capabilities, {
            knowledge: LegacyService.dedupeZyraKnowledgeItems(context.knowledge),
            jira: context.jira,
            existingTestcases: context.existingTestcases,
            bugs: context.bugs || []
          });
          stage("generating", { requestedCount: batch.length, suiteName: batchSuite?.name ?? null });
        };
        const pieceContext = {
          projectId, userId, provider, model, key: allocation.key, originalMessage, jiraIssueKeys, capabilities,
          ticketScoped: Boolean(ticketScope), contextRefs: LegacyService.normalizeZyraContextRefs(plan.contextRefs),
          routedSuite: batchSuite, language
        };
        live = this.createZyraLiveBatch({
          projectId,
          userId,
          sessionId,
          emit: (event) => this.zyraPlanEvents.next({ projectId, sessionId, event: { kind: "draft", ...event } }),
          onRowCreated: async (reviewRequestId) => {
            // Only while this plan is still the one running — superseded, its drafts stay staged and
            // findable, as a finished batch's always have, just not announced in this session.
            await this.zyraPlanTransition(sessionId, planId, doneCount, async (client) => {
              batchMessageId = await this.postZyraPlanMessage(
                client, projectId, sessionId, userId,
                zyraReplyLanguage() === "ru" ? ZYRA_RU.planBatchGenerating : "Generating test cases for this batch — they appear below as they are written.",
                [], [], "create", null, reviewRequestId, "generating"
              );
            });
            if (batchMessageId) this.zyraPlanEvents.next({ projectId, sessionId, event: { kind: "batchStarted", reviewRequestId } });
          }
        });
        live.total = batch.length;
        const batchLive = live;
        const decision = await runWithZyraLiveBatch(batchLive, () => this.generateZyraPlanPiece({ ...pieceContext, scenarios: batch, onContext: emitContext }));
        stage("generating", { draftedCount: LegacyService.zyraDraftedCount(decision) }, "update");
        const gated = this.applyStorageGateToGenerated(decision, capabilities);
        if (gated.operations.length) stage("staging", { operationCounts: LegacyService.tallyZyraOperationTypes(gated.operations) });
        // applyZyraChatOperations itself records this batch's ai_generation_requests row as pending
        // (recordZyraPendingReviewRequest) so a later "save them to <suite>" can find it — a batch
        // here is staged exactly like a single chat turn's create, so there is no separate id-based
        // tracking to do once it returns. Runs unconditionally (not gated on the plan still being
        // current) so a batch that finished generating is never wasted work even if a concurrent
        // message superseded the plan a moment ago — it lands as a real, independently reachable
        // staged batch (findable via zyraPendingCreateBatches) even when zyraPlanTransition below
        // decides not to post about it in the (now-superseded) chat session.
        const applied = await this.applyZyraChatOperations(projectId, userId, sessionId, gated.operations, { live: gated.liveStaged });
        const testcases = applied.testcases.length ? applied.testcases : gated.testcases;
        stage("finalizing", {
          savedCount: applied.testcases.filter((tc) => !(typeof tc.action === "string" && tc.action.startsWith("proposed-"))).length,
          proposedCount: applied.testcases.filter((tc) => typeof tc.action === "string" && tc.action.startsWith("proposed-")).length
        });
        const batchTrace = recorder.finish();

        // doneCount is the cursor zyraPlanTransition guards on, so it advances by every scenario this
        // batch was handed even when some go back in the queue; coveredCount is what progress shows.
        const newDoneCount = doneCount + batch.length;
        const outcome = LegacyService.zyraPlanBatchOutcome(batch, decision.draftScenarios ?? [], retried);
        const remaining = [...remainingScenarios.slice(batch.length), ...outcome.requeue];
        const newCovered = LegacyService.zyraPlanCovered(plan) + outcome.covered;
        // Never announce a batch that wrote nothing — the same false-success trap the chat path had.
        const reply = !testcases.length && zyraReplyLanguage() === "ru"
          ? [
            ZYRA_RU.planBatchSavedNothing(batch.length),
            outcome.requeue.length ? ZYRA_RU.planBatchRetryLater(outcome.requeue.length) : "",
            remaining.length ? ZYRA_RU.planContinuingRemaining(remaining.length) : ZYRA_RU.planLastBatch
          ].filter(Boolean).join(" ")
          : !testcases.length
            ? [
              `⚠️ This batch saved nothing — none of the ${batch.length} scenario(s) produced a stored test case.`,
              outcome.requeue.length ? `${outcome.requeue.length} of them will be retried in a later batch.` : "",
              remaining.length ? `Continuing with the remaining ${remaining.length}.` : "That was the last batch."
            ].filter(Boolean).join(" ")
            : LegacyService.zyraPlanBatchReply({ drafted: testcases.length, covered: newCovered, totalCount, remaining: remaining.length, requeued: outcome.requeue.length, skipped: outcome.skipped, unmapped: outcome.unmapped, moreTickets: Boolean(plan.ticketsHasMore) });
        // A ticket-scoped plan also reports tickets: progress on every batch, the full account on the last.
        const batchReply = ticketScope || LegacyService.zyraPlanTracksTickets(plan) ? `${reply}${LegacyService.zyraTicketPlanSummary(plan, !remaining.length && !plan.ticketsHasMore)}` : reply;

        // The atomic commit: re-checks planId AND doneCount under the row lock, then posts the
        // message and advances (or clears) active_plan in the same transaction. If this returns
        // false the plan was superseded or a concurrent instance already advanced it — the batch's
        // drafts are still safely staged (see the comment above), just not announced in this
        // session, and this instance stops rather than looping on stale state.
        const stillCurrent = await this.zyraPlanTransition(sessionId, planId, doneCount, async (client, current) => {
          // 'create' only when this batch genuinely produced staged rows — a "saved nothing" batch
          // (testcases.length === 0) gets 'answer' via the default, matching how a zero-mutation
          // reply is classified everywhere else in this file.
          // A batch whose drafts were staged live already has its message, with its review panel in it.
          if (batchMessageId) await this.finishZyraPlanMessage(client, sessionId, batchMessageId, batchReply, testcases, applied.activity, testcases.length ? "create" : "answer", batchTrace, applied.reviewRequestId);
          else await this.postZyraPlanMessage(client, projectId, sessionId, userId, batchReply, testcases, applied.activity, testcases.length ? "create" : "answer", batchTrace, applied.reviewRequestId);
          if (!remaining.length && !plan.ticketsHasMore) {
            await client.query("UPDATE zyra_chat_sessions SET active_plan = NULL WHERE id = $1", [sessionId]);
          } else {
            // Spread the LOCKED read (`current`), not the outer closure's `plan` from before this
            // batch's generation — planId/doneCount are already re-verified equal by
            // zyraPlanTransition itself, but every OTHER field must come from what the lock actually
            // saw, not a stale pre-generation snapshot, or a future field that can change
            // independently of doneCount would silently roll back under a live batch.
            await client.query(
              "UPDATE zyra_chat_sessions SET active_plan = $2::jsonb, updated_at = now() WHERE id = $1",
              [sessionId, JSON.stringify({ ...current, remainingScenarios: remaining, doneCount: newDoneCount, coveredCount: newCovered, retriedScenarios: [...retried, ...outcome.requeue] })]
            );
          }
        });
        if (stillCurrent) this.zyraPlanEvents.next({ projectId, sessionId, event: { kind: "batch", reviewRequestId: applied.reviewRequestId } });
        if (!stillCurrent || (!remaining.length && !plan.ticketsHasMore)) return;
      } catch (err) {
        const detail = this.extractAiErrorMessage(err);
        // A batch whose provider response arrived (and was billed) but failed to parse still
        // carries its usage on the thrown error — see generateZyraWithOpenAi/Anthropic.
        const batchUsage = (err as { zyraUsage?: { input?: number; output?: number; total?: number } } | null)?.zyraUsage;
        if (batchUsage) await this.recordZyraTokenUsage(projectId, "chat_generate", provider, model, batchUsage);
        // Pause rather than discard: remainingScenarios/doneCount are unchanged (this batch
        // never succeeded), so "continue" — or resumeZyraChatPlan — can retry from here later.
        // `detail` is already what the pause message itself tells the user.
        const failedTrace = recorder.fail(detail || "This batch did not complete.");
        // Drafts already staged live stay where they are, reviewable — and their scenarios leave the
        // queue, so "continue" generates only what is still missing, never a second copy.
        await live?.idle().catch(() => undefined);
        const keptReviewId = live?.reviewRequestId() ?? null;
        const keptLabels = new Set((live?.stagedScenarios() ?? []).map((n) => batch[n - 1]).filter(Boolean));
        const kept = keptReviewId ? (await this.zyraReviewRows(keptReviewId).catch(() => ({ rows: [] as Body[], savedCount: 0 }))).rows : [];
        const covered = LegacyService.zyraPlanCovered(plan) + keptLabels.size;
        const ru = zyraReplyLanguage() === "ru";
        await this.zyraPlanTransition(sessionId, planId, doneCount, async (client, current) => {
          if (batchMessageId) {
            await this.finishZyraPlanMessage(
              client, sessionId, batchMessageId,
              ru ? ZYRA_RU.planBatchStopped(kept.length) : `Generation stopped before this batch finished — the ${kept.length} test case(s) written so far are below, ready for review.`,
              kept, [], kept.length ? "create" : "answer", null, keptReviewId
            );
          }
          const pause = ru ? ZYRA_RU.planPausedOnError(detail, covered, totalCount) : `I ran into an issue generating more test cases (${detail}). Pausing here — ${covered}/${totalCount} scenarios covered. Say "continue" and I'll retry the rest.`;
          await this.postZyraPlanMessage(client, projectId, sessionId, userId, `${pause}${kept.length ? (ru ? ZYRA_RU.planPausedKeptDrafts(kept.length) : ` The ${kept.length} test case(s) written before it stopped are above, ready for review.`) : ""}`, [], [], "answer", failedTrace);
          // Spread the locked read, not the outer closure's `plan` — same reasoning as the
          // success-path commit above.
          const queue = normalizeJsonArray(current.remainingScenarios).map(String);
          await client.query(
            "UPDATE zyra_chat_sessions SET active_plan = $2::jsonb WHERE id = $1",
            [sessionId, JSON.stringify({
              ...current,
              status: "paused",
              ...(keptLabels.size ? { remainingScenarios: queue.filter((scenario) => !keptLabels.has(scenario)), doneCount: doneCount + keptLabels.size, coveredCount: covered } : {})
            })]
          );
        });
        if (keptReviewId) this.zyraPlanEvents.next({ projectId, sessionId, event: { kind: "batch", reviewRequestId: keptReviewId } });
        // A multi-batch plan runs unattended, so its owner may not be watching the chat when it
        // pauses. No actor: nobody did this, the job did.
        await this.notifyUsers([userId], {
          type: "zyra_task_failed",
          title: notificationMessages.zyraTaskFailed(),
          link: notificationLinks.zyraTaskBoard(projectId),
          memberOf: { projectId }
        });
        return;
      }
    }
  }

  /*
   * One plan batch's generation — or one piece of one: sources re-read for exactly these scenarios
   * (existing coverage grows as earlier batches land, so this is also what stops batch N from
   * duplicating what batch N-1 just wrote), then the drafts. A ticket-scoped plan reads the scenarios'
   * own tickets (generateZyraScopedBatch).
   */
  private async generateZyraPlanPiece(p: {
    projectId: string;
    userId: string | null;
    provider: string;
    model: string;
    key: Body;
    originalMessage: string;
    jiraIssueKeys: string[];
    capabilities: ZyraCapabilities;
    ticketScoped: boolean;
    contextRefs: ZyraTurnContextRefs | null;
    routedSuite: { id?: string; name?: string } | null;
    language?: ExportLocale;
    scenarios: string[];
    onContext?: (context: Awaited<ReturnType<LegacyService["zyraGenerationContext"]>>) => void;
  }): Promise<ZyraChatDecision> {
    if (p.ticketScoped) {
      return this.generateZyraScopedBatch({
        projectId: p.projectId, userId: p.userId, provider: p.provider, model: p.model, key: p.key, originalMessage: p.originalMessage,
        batch: p.scenarios, jiraIssueKeys: p.jiraIssueKeys, capabilities: p.capabilities, routedSuite: p.routedSuite, language: p.language,
        onContext: p.onContext
      });
    }
    const context = await this.zyraGenerationContext(p.projectId, `${p.originalMessage}\n${p.scenarios.join("\n")}`, p.jiraIssueKeys, p.capabilities, p.contextRefs);
    p.onContext?.(context);
    return this.generateZyraChatTestcasesWithAi({
      projectId: p.projectId,
      userId: p.userId,
      provider: p.provider,
      model: p.model,
      key: p.key,
      message: this.zyraBatchMessage(p.originalMessage, p.scenarios),
      planBatch: { originalMessage: p.originalMessage, scenarios: p.scenarios },
      knowledge: context.knowledge,
      existingTestcases: context.existingTestcases,
      jiraIssueKeys: p.jiraIssueKeys,
      jira: context.jira,
      knowledgeConfidence: context.knowledgeConfidence,
      bugs: context.bugs,
      requestedCount: p.scenarios.length,
      suites: context.suites,
      routedSuite: p.routedSuite,
      language: p.language
    });
  }

  private async finalizeZyraToolDecisionWithAi(params: {
    projectId: string;
    key: Body;
    provider: string;
    model: string;
    message: string;
    context: string;
    toolName: string;
    toolDecision: ZyraChatDecision;
  }): Promise<ZyraChatDecision> {
    const finalizePrompt = [
      params.context,
      "",
      "A backend project-data tool has completed. Use this exact tool result as factual source data.",
      "Write the final user-facing response in Asisten QA's expert QA voice.",
      "Do not invent numbers, tickets, or testcase rows beyond the tool result.",
      "Return ONLY a single valid JSON object — no markdown fences, no text outside the JSON:",
      "{\"reply\":\"\",\"reasoningSummary\":\"\",\"action\":\"answer\",\"actionType\":\"answer\",\"operations\":[],\"testcases\":[{}]}",
      "REPLY FIELD: human-readable markdown. Use ## headings, - bullets, **bold**, markdown tables (| H | H |\\n|---|---|\\n| v | v |). Never put raw JSON or code blocks inside reply. Be direct and structured.",
      "",
      `Tool name: ${params.toolName}`,
      `Tool result JSON: ${JSON.stringify(params.toolDecision)}`
    ].join("\n");
    const raw = providerWire(params.provider) === "anthropic"
      ? await this.zyraChatWithAnthropic(params.key, params.model, finalizePrompt, params.message)
      : await this.zyraChatWithOpenAi(params.key, params.model, finalizePrompt, params.message);
    await this.recordZyraTokenUsage(params.projectId, "chat_tool_finalize", params.provider, params.model, raw.__zyraUsage || {});
    return {
      reply: this.sanitizeZyraReply(raw.reply, String(params.toolDecision.reply || "")),
      reasoningSummary: String(raw.reasoningSummary || params.toolDecision.reasoningSummary || "").slice(0, 1500),
      actionType: "answer",
      operations: [],
      testcases: normalizeJsonArray(raw.testcases).length ? normalizeJsonArray(raw.testcases).slice(0, 50) : params.toolDecision.testcases
    };
  }

  async aiGenerate(projectId: string, userId: string | null | undefined, body: Body) {
    const uid = this.requireUser(userId);
    // Resolved before the allocation lookup: without it a malformed project id reached a uuid column
    // and answered with a 500, and any workspace member could spend another project's AI allowance.
    await this.requireProjectAccess(uid, projectId);
    const allocation = await this.db.query(
      `SELECT k.provider, k.default_model, k.api_key, k.base_url, k.auth_header_name, k.auth_scheme
       FROM project_ai_key_allocations a
       JOIN workspace_ai_keys k ON k.id = a.workspace_ai_key_id
       WHERE a.project_id = $1 AND k.is_active = true`,
      [projectId]
    );
    if (!allocation.rows[0]) throw new BadRequestException({ error: "Asisten QA is inactive. Allocate an OpenAI or Claude key to this project first." });
    const provider = String(body.provider || allocation.rows[0].provider || "openai").toLowerCase();
    const model = normalizeProviderModel(provider, body.model || allocation.rows[0].default_model);
    const project = await this.getProject(projectId);
    const settings = this.parseProjectSettings(project.settings).zyraAgent || {};
    if (!this.normalizeZyraCapabilities((settings as Body).capabilities).generation) {
      throw new BadRequestException({ error: "Test case generation is disabled for Asisten QA in this project. Enable it under Asisten QA → Settings → Capabilities.", code: "zyra_capability_disabled" });
    }
    const testcaseRange = String((settings as Body).testcaseRange || "all");
    const { requestedCount } = this.testcaseRangeConfig(testcaseRange);
    const story = String(body.userStory || body.story || "").trim();
    const context = String(body.context || body.prompt || "").trim();
    const acceptanceCriteria = String(body.acceptanceCriteria || "").trim();
    if (!story) throw new BadRequestException({ error: "story is required" });
    const jiraIssueKeys = normalizeJsonArray(body.jiraIssueKeys).map(String);
    const linearIssueKeys = normalizeJsonArray(body.linearIssueKeys).map(String);
    // Notion pages are referenced by page id, not by their short display key.
    const notionPageIds = normalizeJsonArray(body.notionPageIds).map(String);
    const knowledgeItemIds = normalizeJsonArray(body.knowledgeItemIds).map(String).filter(Boolean);
    const feedback = String(body.feedback || "").trim();
    const now = new Date().toISOString();
    const activityLog = [
      { actor: "user", stage: "todo", title: "Task created", detail: story, createdAt: now },
      { actor: "agent", stage: "todo", title: "Waiting for Asisten QA", detail: "Asisten QA will pick up this task and move it to In Progress.", createdAt: now }
    ];
    // A Task-board task names its ticket only indirectly, through the Knowledge Base documents the
    // user picked — a ticket synced into the KB is a mirror document (source_role = 'mirror'). The
    // Requirements page passes the key explicitly instead, and that always wins. Resolved once, here,
    // and stored in jira_issue_keys/linear_issue_keys like an explicit key, so everything downstream
    // (the save's ticket link and tags, regeneration, the ticket auto-comment) reads one source of
    // truth instead of re-deriving it from a selection that is not itself persisted.
    // Several tickets behind the selection are all linked: each draft is attributed to the one it
    // cites at generation time (zyraAttributeDraftsToTickets — "KB N" citations of a ticket's mirror
    // included), so every ticket's comment lists only its own test cases.
    const derivedTickets = jiraIssueKeys.length || linearIssueKeys.length || notionPageIds.length
      ? []
      : await this.zyraTicketsFromKnowledgeSelection(projectId, knowledgeItemIds);
    for (const ticket of derivedTickets) (ticket.provider === "jira" ? jiraIssueKeys : ticket.provider === "linear" ? linearIssueKeys : notionPageIds).push(ticket.issueKey);
    const derivedKeys = new Set(derivedTickets.map((ticket) => `${ticket.provider}:${ticket.issueKey}`));
    const derivedDetail = derivedTickets.length === 1 ? "Linked from the selected Knowledge Base document." : "Linked from the selected Knowledge Base documents.";
    const notionKeys = await this.notionKeysByPageId(projectId, notionPageIds);
    const sourceSummary = [
      { type: "story", title: "User story", detail: story.slice(0, 320) },
      ...(context ? [{ type: "context", title: "User Story Context", detail: context.slice(0, 320) }] : []),
      ...jiraIssueKeys.map((key) => ({ type: "jira", title: key, detail: derivedKeys.has(`jira:${key}`) ? derivedDetail : "Selected Jira ticket queued for Asisten QA." })),
      ...linearIssueKeys.map((key) => ({ type: "linear", title: key, detail: derivedKeys.has(`linear:${key}`) ? derivedDetail : "Selected Linear ticket queued for Asisten QA." })),
      ...notionPageIds.map((id) => ({ type: "notion", title: notionKeys.get(id) || notionPageKey(id), detail: derivedKeys.has(`notion:${id}`) ? derivedDetail : "Selected Notion page queued for Asisten QA." }))
    ];
    const res = await this.db.query(
      `INSERT INTO ai_generation_requests
       (project_id, requested_by, provider, model, user_story, acceptance_criteria, custom_prompt, requested_count,
        generated_count, generated_payload, agent_name, task_status, feedback, context, jira_issue_keys, linear_issue_keys,
        token_input, token_output, token_total, source_summary, activity_log, language, notion_page_ids)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,0,'[]'::jsonb,$9,'todo',$10,$11,$12::jsonb,$13::jsonb,0,0,0,$14::jsonb,$15::jsonb,$16,$17::jsonb)
       RETURNING *`,
      [
        projectId,
        uid,
        provider,
        model,
        story,
        acceptanceCriteria,
        context,
        requestedCount,
        ZYRA_AGENT_NAME,
        feedback,
        context,
        JSON.stringify(jiraIssueKeys),
        JSON.stringify(linearIssueKeys),
        JSON.stringify(sourceSummary),
        JSON.stringify(activityLog),
        // The language the task's own text is written in (detectScriptLanguage), stored because
        // processZyraTask runs after this request has returned. No signal is English.
        detectScriptLanguage([story, acceptanceCriteria, context].join("\n")) ?? "en",
        JSON.stringify(notionPageIds)
      ]
    );
    void this.processZyraTask(projectId, res.rows[0].id, { userId: uid, knowledgeItemIds }).catch(() => undefined);
    return {
      generationRequestId: res.rows[0].id,
      task: await this.formatAiTask(res.rows[0]),
      provider,
      drafts: [],
      generatedCount: 0,
      tokenUsage: { input: 0, output: 0, total: 0 }
    };
  }

  // Records a terminal failure, but only if the row is still where processZyraTask left it
  // ('todo' if it never even got to the start UPDATE below, 'in_progress' otherwise). If the
  // user already closed/saved/resubmitted the task in the meantime, that action already moved
  // task_status past this point and must win — we only append a note to the activity log so the
  // failure isn't lost, without resurrecting or overwriting whatever the user set.
  /**
   * Tells the person who requested a task-board generation about it: the batch is ready for review,
   * the generation failed, or a review of it was completed by someone else. `requested_by` is the
   * only user on the row — NULL for the archive sweep, whose own project-wide notification already
   * exists — so a task with no requester notifies nobody. Never throws.
   */
  private async notifyZyraTask(projectId: string, taskId: string, kind: "ready" | "failed" | "reviewed", actorId: string | null = null): Promise<void> {
    try {
      const res = await this.db.query<{ requested_by: string | null; generated_count: number | null; user_story: string | null; jira_issue_keys: unknown; linear_issue_keys: unknown; notion_page_ids: unknown }>(
        "SELECT requested_by, generated_count, user_story, jira_issue_keys, linear_issue_keys, notion_page_ids FROM ai_generation_requests WHERE id = $1 AND project_id = $2",
        [taskId, projectId]
      );
      const row = res.rows[0];
      const requester = row?.requested_by;
      if (!requester) return;
      const link = notificationLinks.zyraTask(projectId, taskId);
      if (kind === "reviewed") {
        await this.notifyUsers([requester], { type: "zyra_review_completed", title: notificationMessages.zyraReviewCompleted(), link, actorId, memberOf: { projectId } });
        return;
      }
      const subject = await this.zyraTaskSubject(projectId, row);
      const { title, body } = kind === "ready" ? notificationMessages.zyraGenerationReady(Number(row.generated_count) || 0, subject) : notificationMessages.zyraGenerationFailed(subject);
      await this.notifyUsers([requester], { type: kind === "ready" ? "zyra_generation_ready" : "zyra_generation_failed", title, body, link, actorId, memberOf: { projectId } });
    } catch (err) {
      this.logger.error(`Zyra notification failed — ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  /**
   * The ticket(s) a task was generated for, as a notification names them ("PROJ-123 – Login Flow").
   * A ticket's title is only looked up when there is exactly one (several are listed by key), and a
   * missing or unsynced ticket just drops the title — the notification must still go out.
   */
  private async zyraTaskSubject(
    projectId: string,
    row: { user_story?: string | null; jira_issue_keys?: unknown; linear_issue_keys?: unknown; notion_page_ids?: unknown }
  ): Promise<string> {
    const list = (value: unknown) => (Array.isArray(value) ? value.map((v) => String(v ?? "").trim()).filter(Boolean) : []);
    const jira = list(row.jira_issue_keys);
    const linear = list(row.linear_issue_keys);
    const notion = list(row.notion_page_ids);
    const tickets = [
      ...jira.map((key) => ({ key, table: "jira_tickets", keyColumn: "jira_issue_key" })),
      ...linear.map((key) => ({ key, table: "linear_tickets", keyColumn: "linear_issue_key" })),
      ...notion.map((id) => ({ key: id, table: "notion_pages", keyColumn: "notion_page_id" }))
    ];
    const notionKeys = await this.notionKeysByPageId(projectId, notion);
    const named = tickets.map((t) => ({ key: t.table === "notion_pages" ? notionKeys.get(t.key) || notionPageKey(t.key) : t.key, title: null as string | null }));
    if (tickets.length === 1) {
      const [t] = tickets;
      const found = await this.db
        .query<{ summary: string | null }>(`SELECT summary FROM ${t.table} WHERE project_id = $1 AND ${t.keyColumn} = $2 LIMIT 1`, [projectId, t.key])
        .catch(() => ({ rows: [] as Array<{ summary: string | null }> }));
      named[0].title = found.rows[0]?.summary ?? null;
    }
    return zyraSubject(named, row.user_story);
  }

  private async markZyraTaskFailed(projectId: string, taskId: string, detail: string) {
    const failedAt = new Date().toISOString();
    const activity = [{ actor: "agent", stage: "failed", title: "Generation failed", detail, createdAt: failedAt }];
    const res = await this.db.query(
      `UPDATE ai_generation_requests SET task_status = 'failed', activity_log = activity_log || $3::jsonb, updated_at = now()
       WHERE id = $1 AND project_id = $2 AND task_status IN ('todo', 'in_progress') RETURNING id`,
      [taskId, projectId, JSON.stringify(activity)]
    );
    if (res.rowCount === 0) {
      const note = [{
        actor: "agent",
        stage: "failed",
        title: "Generation failed after task was already updated",
        detail: `${detail} (the task had already moved on by the time this was recorded, so its status was left as-is)`,
        createdAt: failedAt
      }];
      await this.db.query(
        "UPDATE ai_generation_requests SET activity_log = activity_log || $3::jsonb, updated_at = now() WHERE id = $1 AND project_id = $2",
        [taskId, projectId, JSON.stringify(note)]
      );
    } else {
      // Only when this call is what moved the task to 'failed'. A task the user already closed or
      // saved (the rowCount === 0 branch above) did not fail from their point of view.
      await this.notifyZyraTask(projectId, taskId, "failed");
    }
  }

  private async processZyraTask(projectId: string, taskId: string, options: { userId: string; knowledgeItemIds?: string[] }) {
    // Hoisted out of the try block (rather than left as a `const` inside it) so the catch block
    // below can still name the provider/model when logging tokens from a response that arrived
    // and was billed but failed to parse.
    let provider = "unknown";
    let model = "unknown";
    try {
      const taskRes = await this.db.query("SELECT * FROM ai_generation_requests WHERE id = $1 AND project_id = $2", [taskId, projectId]);
      const task = taskRes.rows[0];
      if (!task) return;
      const allocation = await this.db.query(
        `SELECT k.provider, k.default_model, k.api_key, k.base_url, k.auth_header_name, k.auth_scheme
         FROM project_ai_key_allocations a
         JOIN workspace_ai_keys k ON k.id = a.workspace_ai_key_id
         WHERE a.project_id = $1 AND k.is_active = true`,
        [projectId]
      );
      if (!allocation.rows[0]) {
        // aiGenerate already checks this before inserting the row, so this only fires if the
        // allocation was revoked in the window between that check and this fire-and-forget job
        // running. It used to just `return` here, leaving the task stuck at 'todo' forever with
        // no error and no trace — indistinguishable from a task that was never picked up.
        await this.markZyraTaskFailed(projectId, taskId, "No active AI provider key is allocated to this project.");
        return;
      }
      const now = new Date().toISOString();
      const startedActivity = [{
        actor: "agent",
        stage: "in_progress",
        title: "Picked up task",
        detail: "Zyra moved this task from Todo to In Progress.",
        createdAt: now
      }];
      const startRes = await this.db.query(
        `UPDATE ai_generation_requests SET task_status = 'in_progress', activity_log = activity_log || $3::jsonb, updated_at = now()
         WHERE id = $1 AND project_id = $2 AND task_status = 'todo' RETURNING id`,
        [taskId, projectId, JSON.stringify(startedActivity)]
      );
      if (startRes.rowCount === 0) {
        // The task was already closed/updated by the user before Zyra could pick it up — don't
        // spend a provider call generating drafts nobody will see.
        return;
      }

      const story = String(task.user_story || "");
      const context = String(task.context || task.custom_prompt || "");
      const acceptanceCriteria = String(task.acceptance_criteria || "");
      const feedback = String(task.feedback || "");
      const jiraIssueKeys = normalizeJsonArray(task.jira_issue_keys).map(String);
      const linearIssueKeys = normalizeJsonArray(task.linear_issue_keys).map(String);
      const notionPageIds = normalizeJsonArray(task.notion_page_ids).map(String);
      const projectSettings = this.parseProjectSettings((await this.getProject(projectId)).settings).zyraAgent || {};
      const testcaseRange = String((projectSettings as Body).testcaseRange || "all");
      const { requestedCount } = this.testcaseRangeConfig(testcaseRange);
      ({ provider, model } = LegacyService.zyraTaskProviderAndModel(task, allocation.rows[0]));
      const { knowledge, knowledgeConfidence } = await this.zyraTaskKnowledge(projectId, options.knowledgeItemIds || [], [story, context, acceptanceCriteria]);
      const jira = await this.jiraSnapshot(projectId, jiraIssueKeys);
      const linear = await this.linearSnapshot(projectId, linearIssueKeys);
      const notion = await this.notionSnapshot(projectId, notionPageIds);
      const existingTestcases = await this.existingTestcaseSnapshot(projectId, story, context);
      const aiResult = await this.generateZyraWithProvider({
        provider,
        model,
        apiKey: allocation.rows[0].api_key,
        baseUrl: allocation.rows[0].base_url,
        authHeaderName: allocation.rows[0].auth_header_name,
        authScheme: allocation.rows[0].auth_scheme,
        projectId,
        input: { story, context, acceptanceCriteria, feedback, knowledge, jira, linear, notion, existingTestcases, requestedCount, testcaseRange, knowledgeConfidence, language: LegacyService.zyraStoredLanguage(task.language) }
      });
      const drafts = aiResult.drafts;
      // Stamped into generated_payload together with the drafts themselves, so the save reads the
      // ticket each draft was generated for rather than re-deriving it later.
      const unattributedDrafts = this.zyraAttributeDraftsToTickets(drafts, jiraIssueKeys, linearIssueKeys, notionPageIds, await this.zyraKnowledgeTicketLabels(projectId, knowledge).catch(() => new Map()), new Map(notion.map((n) => [n.id, n.key])));
      const inputText = [
        story,
        context,
        acceptanceCriteria,
        feedback,
        knowledge.map((item) => `${item.title}\n${item.content}`).join("\n"),
        jira.map((t) => `${t.key} ${t.summary}`).join("\n"),
        linear.map((t) => `${t.key} ${t.summary}`).join("\n"),
        notion.map((t) => `${t.key} ${t.summary}`).join("\n"),
        existingTestcases.map((tc) => `${tc.externalId} ${tc.title} ${tc.description}`).join("\n")
      ].join("\n");
      const tokenInput = aiResult.usage.input || estimateTokens(inputText);
      const tokenOutput = aiResult.usage.output || estimateTokens(JSON.stringify(drafts));
      const sourceSummary = [
        { type: "story", title: "User story", detail: story.slice(0, 320) },
        ...(context ? [{ type: "context", title: "User Story Context", detail: context.slice(0, 320) }] : []),
        ...knowledge.map((item) => ({ type: "knowledge_base", title: item.title, detail: truncateAtWordBoundary(item.content, 1500) })),
        ...jira.map((item) => ({ type: "jira", title: item.key, detail: `${item.summary} ${item.description}`.trim().slice(0, 320) })),
        ...linear.map((item) => ({ type: "linear", title: item.key, detail: `${item.summary} ${item.description}`.trim().slice(0, 320) })),
        ...notion.map((item) => ({ type: "notion", title: item.key, detail: `${item.summary} ${item.description}`.trim().slice(0, 320) })),
        ...existingTestcases.map((item) => ({ type: "existing_testcase", title: `${item.externalId} ${item.title}`, detail: item.description.slice(0, 320) }))
      ];
      const finishedAt = new Date().toISOString();
      const activity = [
        { actor: "agent", stage: "in_progress", title: "Read available sources", detail: `Considered ${knowledge.length} knowledge-base item(s) (${this.zyraKnowledgeSourceLabel(options.knowledgeItemIds, knowledgeConfidence)}), ${jira.length} Jira ticket(s), ${linear.length} Linear ticket(s), ${existingTestcases.length} existing testcase(s), Asisten QA memory, and the supplied story/context.`, createdAt: finishedAt },
        { actor: "agent", stage: "in_progress", title: "Generation plan", detail: this.zyraThinking({ story, context, acceptanceCriteria, feedback, knowledgeCount: knowledge.length, jiraCount: jira.length, linearCount: linear.length }), createdAt: finishedAt },
        { actor: "agent", stage: "in_review", title: "Generated testcase drafts", detail: `Generated ${drafts.length} testcase draft(s) with ${provider}${aiResult.requestId ? ` request ${aiResult.requestId}` : ""}. Cached input tokens: ${aiResult.usage.cached}.`, createdAt: finishedAt },
        ...this.zyraUnattributedDraftsActivity(unattributedDrafts, drafts.length, finishedAt)
      ];
      const successRes = await this.db.query(
        `UPDATE ai_generation_requests
         SET generated_count = $3, generated_payload = $4::jsonb,
             token_input = $5, token_output = $6, token_total = $7,
             source_summary = $8::jsonb, activity_log = activity_log || $9::jsonb,
             task_status = 'in_review', updated_at = now()
         WHERE id = $1 AND project_id = $2 AND task_status = 'in_progress' RETURNING id`,
        [taskId, projectId, drafts.length, JSON.stringify(drafts), tokenInput, tokenOutput, tokenInput + tokenOutput, JSON.stringify(sourceSummary), JSON.stringify(activity)]
      );
      // Logged regardless of whether the row above actually applied (see the rowCount===0 branch
      // below) — the provider call happened and was billed either way; only whether the app kept
      // the resulting drafts is conditional. recordZyraTokenUsage never throws (see its own
      // try/catch), so awaiting it here cannot turn a logging hiccup into a failed task.
      await this.recordZyraTokenUsage(projectId, "task_generate", provider, model, aiResult.usage);
      if (successRes.rowCount === 0) {
        // The user closed/saved/resubmitted the task while generation was still running. Their
        // action already reflects the current truth, so don't resurrect it into 'in_review' or
        // silently replace generated_payload out from under whatever they already accepted —
        // just leave a trace that the drafts were produced but dropped.
        const droppedAt = new Date().toISOString();
        const note = [{
          actor: "agent",
          stage: "in_review",
          title: "Generated drafts discarded",
          detail: `Asisten QA finished generating ${drafts.length} testcase draft(s), but the task had already been updated in the meantime, so these drafts were not applied.`,
          createdAt: droppedAt
        }];
        await this.db.query(
          "UPDATE ai_generation_requests SET activity_log = activity_log || $3::jsonb, updated_at = now() WHERE id = $1 AND project_id = $2",
          [taskId, projectId, JSON.stringify(note)]
        );
        return;
      }
      await this.notifyZyraTask(projectId, taskId, "ready");
      await this.rememberZyraTurn({
        projectId,
        userId: options.userId,
        provider,
        model,
        key: allocation.rows[0],
        userMessage: story,
        outcome: `Generated ${drafts.length} testcase draft(s) using ${knowledge.length} knowledge-base item(s), ${jira.length} Jira ticket(s), and ${linear.length} Linear ticket(s). Coverage plan: ${this.zyraThinking({ story, context, acceptanceCriteria, feedback, knowledgeCount: knowledge.length, jiraCount: jira.length, linearCount: linear.length })}`
      });
    } catch (error) {
      // Nest builds HttpExceptions from an object payload, so `error.message` is the generic
      // status text ("Bad Request Exception") and the real cause — provider status, invalid
      // JSON, revoked key — is only in getResponse(). Reading `.message` here made every
      // failure indistinguishable in the activity log. extractAiErrorMessage unwraps it, the
      // same way the Zyra chat paths already do.
      const summary = this.extractAiErrorMessage(error) || "Asisten QA failed to generate testcase drafts.";
      // `error` alone is often still generic ("Claude testcase generation failed"); the provider's
      // own text lives in `detail`. Keep both so the activity log names the actual cause.
      const payload = typeof (error as { getResponse?: () => unknown })?.getResponse === "function"
        ? (error as { getResponse: () => unknown }).getResponse()
        : null;
      const providerDetail = payload && typeof payload === "object"
        ? String((payload as Record<string, unknown>).detail || "")
        : "";
      const detail = providerDetail && providerDetail !== summary ? `${summary} (${providerDetail})` : summary;
      this.logger.error(`Zyra task ${taskId} (project ${projectId}) failed: ${detail}`, error instanceof Error ? error.stack : undefined);
      // A provider response that arrived (and was billed) but failed to parse into usable drafts
      // carries its usage on the thrown error (see generateZyraWithOpenAi/Anthropic) — without
      // this, those tokens would silently vanish, which is exactly how 4 of the task-board's
      // 'failed' rows ended up with token_total=0 despite a real provider call having happened.
      const zyraUsage = (error as { zyraUsage?: { input?: number; output?: number; total?: number } } | null)?.zyraUsage;
      if (zyraUsage) {
        await this.recordZyraTokenUsage(projectId, "task_generate", provider, model, zyraUsage);
      }
      // task_status used to revert to 'todo' here — identical to a task that was never started,
      // so a failed generation was indistinguishable from a queued one anywhere the Kanban board
      // reads task_status. 'failed' is a dedicated terminal state the UI can badge distinctly.
      // markZyraTaskFailed only applies it if the row is still where this job left it (see the
      // comment on that method) — a user action that already moved the task on wins instead.
      await this.markZyraTaskFailed(projectId, taskId, detail);
    }
  }

  async aiHistory(projectId: string, userId: string | null | undefined, query: Body) {
    await this.requireProjectAccess(this.requireUser(userId), projectId);
    const limit = pageNumber(query.limit, 50, 0, 100);
    const offset = pageNumber(query.offset, 0, 0, Number.MAX_SAFE_INTEGER);
    const res = await this.db.query(
      `SELECT * FROM ai_generation_requests WHERE project_id = $1 ORDER BY created_at DESC LIMIT $2 OFFSET $3`,
      [projectId, limit, offset]
    );
    return { list: res.rows.map(toCamel) };
  }

  async aiSave(projectId: string, userId: string | null | undefined, requestId: string, body: Body) {
    await this.requireProjectAccess(this.requireUser(userId), projectId);
    if (!isUuid(requestId)) throw new NotFoundException({ error: "Asisten QA task not found" });
    const savedAt = new Date().toISOString();
    const events = [{ suiteId: body.suiteId || null, testcaseIds: body.testcaseIds || [], savedAt }];
    const activity = [{
      actor: "user",
      stage: "done",
      title: "Accepted and saved testcases",
      detail: `Saved ${Array.isArray(body.testcaseIds) ? body.testcaseIds.length : 0} testcase(s).`,
      createdAt: savedAt
    }];
    await this.db.query(
      `UPDATE ai_generation_requests
       SET saved_count = saved_count + $3, save_events = save_events || $4::jsonb,
           activity_log = activity_log || $5::jsonb, task_status = 'done', updated_at = now()
       WHERE id = $1 AND project_id = $2`,
      [requestId, projectId, Array.isArray(body.testcaseIds) ? body.testcaseIds.length : 0, JSON.stringify(events), JSON.stringify(activity)]
    );
  }

  async zyraFeedback(projectId: string, userId: string | null | undefined, taskId: string, body: Body) {
    const uid = this.requireUser(userId);
    await this.requireProjectAccess(uid, projectId);
    if (!isUuid(taskId)) throw new NotFoundException({ error: "Asisten QA task not found" });
    const existing = await this.db.query("SELECT * FROM ai_generation_requests WHERE id = $1 AND project_id = $2", [taskId, projectId]);
    if (!existing.rows[0]) throw new NotFoundException({ error: "Asisten QA task not found" });
    const statusBeforeFeedback = String(existing.rows[0].task_status || "");
    // Feedback only makes sense once there is something to review, or to retry after a failure.
    // Without this guard, feedback could be sent while processZyraTask was still mid-flight for
    // the same row — both would then race to write task_status/generated_payload for the same
    // task, and the "todo" this endpoint sets below could stomp the running job's own 'in_progress'
    // write (or vice versa) with neither side aware of the other.
    if (!["in_review", "failed"].includes(statusBeforeFeedback)) {
      throw new ConflictException({ error: `This task is currently "${statusBeforeFeedback}" and can't accept feedback right now. Wait for generation to finish first.` });
    }
    if (existing.rows[0].chat_session_id) {
      // Feedback here means "re-run the provider against the stored story/context" — a chat-linked
      // review row has neither; its drafts came from a conversational turn, not a single generation
      // request. The frontend never exposes this action for a chat-review batch, but reject
      // defensively rather than calling generateZyraWithProvider with an invalid provider/story.
      throw new BadRequestException({ error: "This batch came from an Asisten QA chat message and can't be regenerated with feedback here — continue the conversation instead." });
    }
    const feedbackText = String(body.feedback || "").trim();
    const referenceNote = String(body.referenceNote || "").trim();
    const additionalJiraIssueKeys = normalizeJsonArray(body.jiraIssueKeys).map(String).filter(Boolean);
    const additionalLinearIssueKeys = normalizeJsonArray(body.linearIssueKeys).map(String).filter(Boolean);
    const additionalNotionPageIds = normalizeJsonArray(body.notionPageIds).map(String).filter(Boolean);
    const feedback = [
      feedbackText,
      referenceNote ? `Referenced docs or tickets for knowledge base:\n${referenceNote}` : ""
    ].filter(Boolean).join("\n\n");
    if (!feedback) throw new BadRequestException({ error: "feedback is required" });
    const allocation = await this.db.query(
      `SELECT k.provider, k.default_model, k.api_key, k.base_url, k.auth_header_name, k.auth_scheme
       FROM project_ai_key_allocations a
       JOIN workspace_ai_keys k ON k.id = a.workspace_ai_key_id
       WHERE a.project_id = $1 AND k.is_active = true`,
      [projectId]
    );
    if (!allocation.rows[0]) throw new BadRequestException({ error: "Asisten QA is inactive. Allocate an OpenAI or Claude key to this project first." });
    // `kind: "feedback"` is the explicit marker the frontend's Feedback tab filters on (see
    // isFeedbackActivity in TaskQuickViewPanel.tsx) — this is the only activity_log entry that
    // carries a reviewer's actual words rather than a status/process narration. Rows written
    // before this field existed have no `kind`; the frontend falls back to matching this exact
    // title for those, so old feedback still shows up correctly.
    const feedbackActivity = [{
      actor: "user",
      stage: "todo",
      kind: "feedback",
      title: "Review feedback submitted",
      detail: [
        feedbackText,
        referenceNote ? `References: ${referenceNote}` : "",
        additionalJiraIssueKeys.length ? `Jira tickets: ${additionalJiraIssueKeys.join(", ")}` : "",
        additionalLinearIssueKeys.length ? `Linear tickets: ${additionalLinearIssueKeys.join(", ")}` : "",
        additionalNotionPageIds.length ? `Notion pages: ${additionalNotionPageIds.join(", ")}` : ""
      ].filter(Boolean).join("\n"),
      createdAt: new Date().toISOString()
    }];
    const claimRes = await this.db.query(
      // language follows the feedback's own text: Russian feedback on an English task regenerates in
      // Russian; feedback with no signal ("ok", a ticket key) keeps the task's language.
      `UPDATE ai_generation_requests SET task_status = 'todo', feedback = $3, activity_log = activity_log || $4::jsonb, updated_at = now(),
              language = COALESCE($6, language)
       WHERE id = $1 AND project_id = $2 AND task_status = $5 RETURNING *`,
      [taskId, projectId, feedback, JSON.stringify(feedbackActivity), statusBeforeFeedback, detectScriptLanguage(feedbackText)]
    );
    if (claimRes.rowCount === 0) {
      // Lost the race: something else (another feedback submission, a close, a save) changed the
      // task's status between the read above and this write. Reject rather than blindly proceeding
      // against a row that has already moved on.
      throw new ConflictException({ error: "This task was just updated by another action. Reload and try again." });
    }
    const story = existing.rows[0].user_story;
    const context = existing.rows[0].context || existing.rows[0].custom_prompt || "";
    const acceptanceCriteria = existing.rows[0].acceptance_criteria || "";
    const jiraIssueKeys = Array.from(new Set([...normalizeJsonArray(existing.rows[0].jira_issue_keys).map(String), ...additionalJiraIssueKeys]));
    const linearIssueKeys = Array.from(new Set([...normalizeJsonArray(existing.rows[0].linear_issue_keys).map(String), ...additionalLinearIssueKeys]));
    const notionPageIds = Array.from(new Set([...normalizeJsonArray(existing.rows[0].notion_page_ids).map(String), ...additionalNotionPageIds]));
    // Re-read the project's current range (rather than trusting the stored requested_count alone)
    // so a regenerate keeps the same "generate exhaustively" instruction the initial run used —
    // otherwise this falls back to the generic "generate exactly N" phrasing, which reads very
    // differently to the model than "all possible cases".
    const zyraAgentSettings = await this.zyraAgentSettings(projectId);
    const testcaseRange = String(zyraAgentSettings.testcaseRange || "all");
    const requestedCount = Number(existing.rows[0].requested_count) || this.testcaseRangeConfig(testcaseRange).requestedCount;
    const { provider, model } = LegacyService.zyraTaskProviderAndModel(existing.rows[0], allocation.rows[0]);
    // Regeneration is a real provider call (the same one processZyraTask makes for the initial
    // generation) and routinely takes tens of seconds. Fire it off the same way processZyraTask
    // does — the claim UPDATE above already moved the task to 'todo' and is what the caller needs
    // to see; the reviewer gets an immediate response instead of the request hanging until the
    // model finishes, and the existing todo/in_progress poll (see the frontend task-detail page)
    // picks up the regenerated drafts once processZyraFeedback below finishes.
    void this.processZyraFeedback(projectId, taskId, {
      userId: uid,
      story,
      context,
      acceptanceCriteria,
      feedback,
      feedbackText,
      referenceNote,
      jiraIssueKeys,
      linearIssueKeys,
      notionPageIds,
      additionalJiraIssueKeys,
      additionalLinearIssueKeys,
      additionalNotionPageIds,
      requestedCount,
      testcaseRange,
      provider,
      model,
      allocation: allocation.rows[0],
      previousSourceSummary: existing.rows[0].source_summary,
      language: LegacyService.zyraStoredLanguage(claimRes.rows[0].language)
    }).catch(() => undefined);
    return {
      generationRequestId: taskId,
      task: await this.formatAiTask(claimRes.rows[0]),
      provider,
      drafts: [],
      generatedCount: 0,
      tokenUsage: { input: 0, output: 0, total: 0 }
    };
  }

  // Background continuation of zyraFeedback, split out so the HTTP request can return as soon as
  // the task is claimed instead of blocking on the provider call below (which routinely takes tens
  // of seconds) — mirrors processZyraTask's fire-and-forget shape for the initial generation.
  private async processZyraFeedback(
    projectId: string,
    taskId: string,
    options: {
      userId: string;
      story: string;
      context: string;
      acceptanceCriteria: string;
      feedback: string;
      feedbackText: string;
      referenceNote: string;
      jiraIssueKeys: string[];
      linearIssueKeys: string[];
      notionPageIds: string[];
      additionalJiraIssueKeys: string[];
      additionalLinearIssueKeys: string[];
      additionalNotionPageIds: string[];
      requestedCount: number;
      testcaseRange: string;
      provider: string;
      model: string;
      allocation: Body;
      previousSourceSummary: unknown;
      language?: ExportLocale;
    }
  ): Promise<void> {
    const {
      userId, story, context, acceptanceCriteria, feedback, feedbackText, referenceNote,
      jiraIssueKeys, linearIssueKeys, notionPageIds, additionalJiraIssueKeys, additionalLinearIssueKeys, additionalNotionPageIds,
      requestedCount, testcaseRange, provider, model, allocation, previousSourceSummary
    } = options;
    try {
      // These four snapshots are independent reads (knowledge base, Jira, Linear, existing
      // testcases) — gathering them concurrently instead of one after another cuts this stage's
      // wall time down to the slowest of the four instead of their sum, without changing what any
      // of them return.
      // Feedback ALONE drives the retrieval query — not story/context too. Retrieval falls back
      // to keyword (full-text) matching whenever no embeddings key is configured (a documented,
      // common state — see resolveEmbeddingAllocation), and Postgres's plainto_tsquery ANDs every
      // term together: concatenating the original story's topic with the feedback's would demand
      // a single document cover both, so a reviewer pivoting to something the initial story never
      // mentioned (e.g. "also check the session timeout") would match nothing at all. feedback is
      // guaranteed non-empty here — zyraFeedback (the caller) already rejects an empty one.
      const [{ knowledge, knowledgeConfidence }, jira, linear, notion, existingTestcases] = await Promise.all([
        this.zyraTaskKnowledge(projectId, [], [feedback]),
        this.jiraSnapshot(projectId, jiraIssueKeys),
        this.linearSnapshot(projectId, linearIssueKeys),
        this.notionSnapshot(projectId, notionPageIds),
        this.existingTestcaseSnapshot(projectId, story, context)
      ]);
      const aiResult = await this.generateZyraWithProvider({
        provider,
        model,
        apiKey: allocation.api_key,
        baseUrl: allocation.base_url,
        authHeaderName: allocation.auth_header_name,
        authScheme: allocation.auth_scheme,
        projectId,
        input: { story, context, acceptanceCriteria, feedback, knowledge, jira, linear, notion, existingTestcases, requestedCount, testcaseRange, knowledgeConfidence, language: options.language }
      });
      // Logged regardless of whether the UPDATE below actually applies (see the !responseRow
      // branch) — the provider call happened and was billed either way.
      await this.recordZyraTokenUsage(projectId, "task_regenerate", provider, model, aiResult.usage);
      // Against the FULL key list (original + any the reviewer added), which is what the UPDATE below
      // stores alongside these drafts — see processZyraTask's identical call.
      const unattributedDrafts = this.zyraAttributeDraftsToTickets(aiResult.drafts, jiraIssueKeys, linearIssueKeys, notionPageIds, await this.zyraKnowledgeTicketLabels(projectId, knowledge).catch(() => new Map()), new Map(notion.map((n) => [n.id, n.key])));
      const now = new Date().toISOString();
      const activity = [
        { actor: "agent", stage: "in_progress", title: "Moved task back to Todo", detail: "Asisten QA queued the task again after reviewer feedback.", createdAt: now },
        { actor: "agent", stage: "in_progress", title: "Re-read sources with feedback", detail: `Reused the same task and applied feedback against ${knowledge.length} knowledge-base item(s) (${this.zyraKnowledgeSourceLabel([], knowledgeConfidence)}), ${jira.length} Jira ticket(s), ${linear.length} Linear ticket(s), ${existingTestcases.length} existing testcase(s), Asisten QA memory, and ${referenceNote ? "the referenced docs/tickets" : "the existing context"}.`, createdAt: now },
        { actor: "agent", stage: "in_review", title: "Regenerated testcase drafts", detail: `Updated this task with ${aiResult.drafts.length} regenerated draft(s). Cached input tokens: ${aiResult.usage.cached}.`, createdAt: now },
        ...this.zyraUnattributedDraftsActivity(unattributedDrafts, aiResult.drafts.length, now)
      ];
      const previousSources = normalizeJsonArray(previousSourceSummary);
      const notionKeys = await this.notionKeysByPageId(projectId, additionalNotionPageIds);
      const nextSources = [
        ...previousSources,
        ...(referenceNote ? [{ type: "feedback_reference", title: "Reviewer reference", detail: referenceNote.slice(0, 320) }] : []),
        ...additionalJiraIssueKeys.map((key) => ({ type: "jira", title: key, detail: "Referenced by reviewer feedback." })),
        ...additionalLinearIssueKeys.map((key) => ({ type: "linear", title: key, detail: "Referenced by reviewer feedback." })),
        ...additionalNotionPageIds.map((id) => ({ type: "notion", title: notionKeys.get(id) || notionPageKey(id), detail: "Referenced by reviewer feedback." })),
        ...existingTestcases.map((item) => ({ type: "existing_testcase", title: `${item.externalId} ${item.title}`, detail: item.description.slice(0, 320) }))
      ];
      const res = await this.db.query(
        `UPDATE ai_generation_requests
         SET generated_count = $3, generated_payload = $4::jsonb, feedback = $5,
             token_input = token_input + $6, token_output = token_output + $7, token_total = token_total + $8,
             activity_log = activity_log || $9::jsonb, source_summary = $10::jsonb, jira_issue_keys = $11::jsonb,
             linear_issue_keys = $12::jsonb, notion_page_ids = $13::jsonb, task_status = 'in_review', updated_at = now()
         WHERE id = $1 AND project_id = $2 AND task_status = 'todo'
         RETURNING *`,
        [
          taskId,
          projectId,
          aiResult.drafts.length,
          JSON.stringify(aiResult.drafts),
          feedback,
          aiResult.usage.input,
          aiResult.usage.output,
          aiResult.usage.total,
          JSON.stringify(activity),
          JSON.stringify(nextSources),
          JSON.stringify(jiraIssueKeys),
          JSON.stringify(linearIssueKeys),
          JSON.stringify(notionPageIds)
        ]
      );
      const responseRow = res.rows[0];
      if (!responseRow) {
        // Something else (a close/save from another tab) changed the task's status while the
        // provider call was in flight. Don't resurrect the row into 'in_review' out from under
        // whatever the concurrent action already set; just record that this happened.
        const droppedAt = new Date().toISOString();
        const note = [{
          actor: "agent",
          stage: "in_review",
          title: "Regenerated drafts discarded",
          detail: `Asisten QA regenerated ${aiResult.drafts.length} testcase draft(s) after this feedback, but the task had already been updated elsewhere in the meantime, so the regenerated drafts were not applied.`,
          createdAt: droppedAt
        }];
        await this.db.query(
          "UPDATE ai_generation_requests SET activity_log = activity_log || $3::jsonb, updated_at = now() WHERE id = $1 AND project_id = $2",
          [taskId, projectId, JSON.stringify(note)]
        );
        return;
      }
      await this.notifyZyraTask(projectId, taskId, "ready");
      await this.rememberZyraTurn({
        projectId,
        userId,
        provider,
        model,
        key: allocation,
        userMessage: `${story}\nReviewer feedback: ${feedbackText}`,
        outcome: [
          `Regenerated ${aiResult.drafts.length} testcase draft(s) after applying reviewer feedback.`,
          referenceNote ? `Reviewer references: ${referenceNote}` : "",
          additionalJiraIssueKeys.length ? `Jira references: ${additionalJiraIssueKeys.join(", ")}` : "",
          additionalLinearIssueKeys.length ? `Linear references: ${additionalLinearIssueKeys.join(", ")}` : "",
          additionalNotionPageIds.length ? `Notion references: ${additionalNotionPageIds.join(", ")}` : ""
        ].filter(Boolean).join(" ")
      });
    } catch (error) {
      const summary = this.extractAiErrorMessage(error) || "Asisten QA failed to regenerate testcase drafts.";
      const payload = typeof (error as { getResponse?: () => unknown })?.getResponse === "function"
        ? (error as { getResponse: () => unknown }).getResponse()
        : null;
      const providerDetail = payload && typeof payload === "object"
        ? String((payload as Record<string, unknown>).detail || "")
        : "";
      const detail = providerDetail && providerDetail !== summary ? `${summary} (${providerDetail})` : summary;
      this.logger.error(`Zyra task ${taskId} (project ${projectId}) feedback regeneration failed: ${detail}`, error instanceof Error ? error.stack : undefined);
      // See processZyraTask's identical check: a response that arrived and was billed but failed
      // to parse still carries its usage on the thrown error.
      const zyraUsage = (error as { zyraUsage?: { input?: number; output?: number; total?: number } } | null)?.zyraUsage;
      if (zyraUsage) {
        await this.recordZyraTokenUsage(projectId, "task_regenerate", provider, model, zyraUsage);
      }
      // markZyraTaskFailed only marks 'failed' if the row is still 'todo'/'in_progress' — if a
      // concurrent close/save already moved it on, that action wins and this only leaves a note.
      await this.markZyraTaskFailed(projectId, taskId, detail);
    }
  }

  async zyraDeleteDraft(projectId: string, userId: string | null | undefined, taskId: string, draftIndex: number) {
    await this.requireProjectAccess(this.requireUser(userId), projectId);
    if (!isUuid(taskId)) throw new NotFoundException({ error: "Asisten QA task not found" });
    const result = await this.db.transaction(async (client) => {
      // FOR UPDATE serializes this read-modify-write against any concurrent delete/edit/save on the
      // same row — without it, two concurrent deletes (or a delete racing an edit) each read the same
      // array, and whichever writes last silently discards the other's change.
      const existing = await client.query("SELECT * FROM ai_generation_requests WHERE id = $1 AND project_id = $2 FOR UPDATE", [taskId, projectId]);
      if (!existing.rows[0]) throw new NotFoundException({ error: "Asisten QA task not found" });
      const drafts = normalizeJsonArray(existing.rows[0].generated_payload);
      if (!Number.isInteger(draftIndex) || draftIndex < 0 || draftIndex >= drafts.length) {
        throw new BadRequestException({ error: "Invalid testcase draft index" });
      }
      const [removed] = drafts.splice(draftIndex, 1);
      const now = new Date().toISOString();
      const activity = [{
        actor: "user",
        stage: "in_review",
        title: "Deleted testcase draft",
        detail: String(removed?.title || removed?.draft?.title || `Draft ${draftIndex + 1}`),
        createdAt: now
      }];
      const res = await client.query(
        `UPDATE ai_generation_requests
         SET generated_payload = $3::jsonb, generated_count = $4,
             activity_log = activity_log || $5::jsonb, updated_at = now()
         WHERE id = $1 AND project_id = $2
         RETURNING *`,
        [taskId, projectId, JSON.stringify(drafts), drafts.length, JSON.stringify(activity)]
      );
      return res.rows[0];
    });
    return await this.formatAiTask(result);
  }

  // Inline edit of one pending draft's fields — the review step's "edit" action. Task-board drafts
  // (opType defaults to "create" when absent) edit `.draft`; chat-staged update/archive proposals
  // edit `.fields` instead, since there's no new test case content to describe for those.
  async zyraEditDraft(projectId: string, userId: string | null | undefined, taskId: string, draftIndex: number, fields: Body) {
    await this.requireProjectAccess(this.requireUser(userId), projectId);
    if (!isUuid(taskId)) throw new NotFoundException({ error: "Asisten QA task not found" });
    // Reuses the same field-length limits real testcases enforce, so an edit that would fail at
    // save time (title too long, etc.) is rejected here instead — at the point the user made it.
    this.assertTestcaseFieldLengths(fields);
    const result = await this.db.transaction(async (client) => {
      const existing = await client.query("SELECT * FROM ai_generation_requests WHERE id = $1 AND project_id = $2 FOR UPDATE", [taskId, projectId]);
      if (!existing.rows[0]) throw new NotFoundException({ error: "Asisten QA task not found" });
      if (existing.rows[0].task_status !== "in_review") {
        throw new ConflictException({ error: `This batch is currently "${existing.rows[0].task_status}" and can no longer be edited — it may have already been saved or closed elsewhere. Reload and try again.` });
      }
      const drafts = normalizeJsonArray(existing.rows[0].generated_payload);
      if (!Number.isInteger(draftIndex) || draftIndex < 0 || draftIndex >= drafts.length) {
        throw new BadRequestException({ error: "Invalid testcase draft index" });
      }
      const entry = { ...drafts[draftIndex] };
      const opType = entry.opType || "create";
      if (opType === "create") {
        // Same allowlist/sanitizing an update-op edit gets — keeps an edit from smuggling in a field
        // (suiteId, jiraIssueKey overrides) the lightweight editor was never meant to expose.
        entry.draft = { ...entry.draft, ...this.sanitizeZyraUpdateFields(fields) };
      } else {
        entry.fields = { ...entry.fields, ...this.sanitizeZyraUpdateFields(fields) };
      }
      drafts[draftIndex] = entry;
      const now = new Date().toISOString();
      const activity = [{
        actor: "user",
        stage: "in_review",
        title: "Edited testcase draft",
        detail: String(entry.draft?.title || entry.fields?.title || `Draft ${draftIndex + 1}`),
        createdAt: now
      }];
      const res = await client.query(
        `UPDATE ai_generation_requests
         SET generated_payload = $3::jsonb, activity_log = activity_log || $4::jsonb, updated_at = now()
         WHERE id = $1 AND project_id = $2
         RETURNING *`,
        [taskId, projectId, JSON.stringify(drafts), JSON.stringify(activity)]
      );
      return res.rows[0];
    });
    return await this.formatAiTask(result);
  }

  async zyraCloseTask(projectId: string, userId: string | null | undefined, taskId: string) {
    await this.requireProjectAccess(this.requireUser(userId), projectId);
    if (!isUuid(taskId)) throw new NotFoundException({ error: "Asisten QA task not found" });
    const existing = await this.db.query("SELECT * FROM ai_generation_requests WHERE id = $1 AND project_id = $2", [taskId, projectId]);
    if (!existing.rows[0]) throw new NotFoundException({ error: "Asisten QA task not found" });
    if (existing.rows[0].task_status === "done") {
      // Already closed — a double-click or a second tab landing here after the first request
      // already won should be a harmless no-op, not a duplicate "Closed task" activity entry.
      return await this.formatAiTask(existing.rows[0]);
    }
    const now = new Date().toISOString();
    const activity = [{
      actor: "user",
      stage: "done",
      title: "Closed task",
      detail: "Task closed from review without saving additional testcase drafts.",
      createdAt: now
    }];
    const res = await this.db.query(
      `UPDATE ai_generation_requests
       SET task_status = 'done', activity_log = activity_log || $3::jsonb, updated_at = now()
       WHERE id = $1 AND project_id = $2 AND task_status <> 'done'
       RETURNING *`,
      [taskId, projectId, JSON.stringify(activity)]
    );
    if (!res.rows[0]) {
      // Lost a race to a concurrent close (two tabs, double-click before the button disabled) —
      // return the current state instead of erroring on an action that already succeeded.
      const fresh = await this.db.query("SELECT * FROM ai_generation_requests WHERE id = $1 AND project_id = $2", [taskId, projectId]);
      return await this.formatAiTask(fresh.rows[0]);
    }
    // A review finished without saving: the requester hears about it unless they are the reviewer.
    await this.notifyZyraTask(projectId, taskId, "reviewed", this.requireUser(userId));
    return await this.formatAiTask(res.rows[0]);
  }

  // The actual save, run inside one transaction so the whole selected batch commits or none of it
  // does. Wrapped by zyraSave below, which retries the whole thing on an external-id collision —
  // a mid-transaction statement error poisons the rest of that transaction, so a single insert
  // can't be retried in place the way the single-item createTestCase does; the entire attempt is
  // retried instead, fresh, up to 5 times.
  //
  // Lock ordering, fixed across every call path (this method, zyraDeleteDraft, zyraEditDraft):
  // ai_generation_requests row first, then target testcase rows (sorted by id ascending), then the
  // per-project external-id advisory lock. Two calls that only ever acquire locks in this same
  // order can wait on each other but can never deadlock.
  private async zyraSaveAttempt(projectId: string, uid: string, taskId: string, body: Body, selectedIndexes: number[] | null) {
    // Resolved before the transaction: createSuite runs its own insert/commit, and Task-board drafts
    // (no per-draft suiteId) need one shared target suite chosen once for the whole batch. A chat-
    // staged create draft already carries its own suiteId from when the operation was proposed, and
    // takes precedence over this one below.
    let batchSuiteId: string | null = body.suiteId || null;
    if (!batchSuiteId && body.suiteName) {
      const suite = await this.createSuite(projectId, { name: body.suiteName });
      batchSuiteId = (suite as Body).id;
    }

    return this.db.transaction(async (client) => {
      // Serializes this whole save against any concurrent save/edit/delete/close on the same
      // batch — the loser blocks here until the winner commits, then sees the post-commit status
      // below and reacts to it instead of racing the write.
      const lockedRes = await client.query("SELECT * FROM ai_generation_requests WHERE id = $1 AND project_id = $2 FOR UPDATE", [taskId, projectId]);
      const existing = lockedRes.rows[0];
      if (!existing) throw new NotFoundException({ error: "Asisten QA task not found" });
      if (existing.task_status === "in_progress") {
        // Nothing generated yet for this row — saving now would either save nothing or save
        // drafts from a stale client-side cache that the still-running job is about to replace.
        throw new ConflictException({ error: "Asisten QA is still generating drafts for this task. Wait for it to finish before saving." });
      }
      if (!["in_review", "failed"].includes(String(existing.task_status))) {
        throw new ConflictException({ error: `This batch is currently "${existing.task_status}" — it looks like it was already saved or closed elsewhere. Reload and try again.` });
      }
      // Defense in depth: a plan downgraded between staging and saving shouldn't let a save through
      // just because the staging-time capability check already passed.
      const capabilities = await this.zyraProjectCapabilities(projectId);
      if (!capabilities.testcaseStorage) {
        throw new ForbiddenException({ error: "Test case storage is disabled for Asisten QA in this project — enable it under Asisten QA → Settings → Capabilities before saving." });
      }

      const drafts = normalizeJsonArray(existing.generated_payload);
      const selected = (selectedIndexes
        ? selectedIndexes.map((index) => (drafts[index] ? { ...drafts[index], __index: index } : null)).filter(Boolean)
        : drafts.map((draft: Body, index: number) => ({ ...draft, __index: index }))) as Body[];
      if (!selected.length) return { savedCount: 0, suiteId: batchSuiteId, testcases: [] };

      const jiraKeys = normalizeJsonArray(existing.jira_issue_keys).map(String).filter(Boolean);
      const linearKeys = normalizeJsonArray(existing.linear_issue_keys).map(String).filter(Boolean);
      // A task can name several tickets, across both providers (the Feedback tab's pickers, or
      // several keys passed to createZyraTask). Only a single-ticket task links every draft to its
      // ticket; with more, each draft carries the one it was attributed to at generation time
      // (zyraAttributeDraftsToTickets) — never "the first key" for all of them, which posted every
      // test case to one ticket and, with Jira + Linear, to both. Chat-staged rows never set these,
      // so all of this is empty for them — every chat create draft goes through the plain "create
      // new testcase" branch.
      const notionPageIds = normalizeJsonArray(existing.notion_page_ids).map(String).filter(Boolean);
      const singleTicket = jiraKeys.length + linearKeys.length + notionPageIds.length === 1;
      const jiraIssueKey = singleTicket ? jiraKeys[0] ?? null : null;
      const linearIssueKey = singleTicket ? linearKeys[0] ?? null : null;
      const notionPageId = singleTicket ? notionPageIds[0] ?? null : null;
      const ticketUrls = new Map<string, string | null>();
      if (jiraKeys.length) {
        const res = await client.query("SELECT jira_issue_key, jira_url FROM jira_tickets WHERE project_id = $1 AND jira_issue_key = ANY($2::text[])", [projectId, jiraKeys]).catch(() => ({ rows: [] as Body[] }));
        for (const row of res.rows) if (!ticketUrls.get(`jira:${row.jira_issue_key}`)) ticketUrls.set(`jira:${row.jira_issue_key}`, row.jira_url || null);
      }
      if (linearKeys.length) {
        const res = await client.query("SELECT linear_issue_key, linear_url FROM linear_tickets WHERE project_id = $1 AND linear_issue_key = ANY($2::text[])", [projectId, linearKeys]).catch(() => ({ rows: [] as Body[] }));
        for (const row of res.rows) if (!ticketUrls.get(`linear:${row.linear_issue_key}`)) ticketUrls.set(`linear:${row.linear_issue_key}`, row.linear_url || null);
      }
      if (notionPageIds.length) {
        const res = await client.query("SELECT notion_page_id, notion_url FROM notion_pages WHERE project_id = $1 AND notion_page_id = ANY($2::text[])", [projectId, notionPageIds]).catch(() => ({ rows: [] as Body[] }));
        for (const row of res.rows) if (!ticketUrls.get(`notion:${row.notion_page_id}`)) ticketUrls.set(`notion:${row.notion_page_id}`, row.notion_url || null);
      }
      // The test cases already linked to each of the task's tickets, oldest first, for the
      // "already linked, update in place" pairing (zyraDraftTicketLink). severity/component are
      // selected alongside id so the create/update payload below can decide "only fill if blank"
      // for those two fields — see its own comment.
      const existingLinkedByTicket = new Map<string, Body[]>();
      if (jiraKeys.length || linearKeys.length || notionPageIds.length) {
        const linked = await client.query(
          `SELECT id, severity, component, jira_issue_key, linear_issue_key, notion_page_id FROM testcases
           WHERE project_id = $1 AND deleted_at IS NULL
             AND (jira_issue_key = ANY($2::text[]) OR linear_issue_key = ANY($3::text[]) OR notion_page_id = ANY($4::text[]))
           ORDER BY updated_at ASC`,
          [projectId, jiraKeys, linearKeys, notionPageIds]
        );
        for (const row of linked.rows) {
          const pools = [
            ...(row.jira_issue_key && jiraKeys.includes(row.jira_issue_key) ? [`jira:${row.jira_issue_key}`] : []),
            ...(row.linear_issue_key && linearKeys.includes(row.linear_issue_key) ? [`linear:${row.linear_issue_key}`] : []),
            ...(row.notion_page_id && notionPageIds.includes(row.notion_page_id) ? [`notion:${row.notion_page_id}`] : [])
          ];
          for (const pool of pools) existingLinkedByTicket.set(pool, [...(existingLinkedByTicket.get(pool) || []), row]);
        }
      }

      // Pre-validate every update/archive target still exists before writing anything, so a target
      // deleted between staging and saving aborts the whole batch with a clear list, rather than an
      // unpredictable partial write inside an otherwise-atomic transaction.
      const updateOrArchive = selected.filter((entry) => entry.opType === "update" || entry.opType === "archive");
      if (updateOrArchive.length) {
        const ids = Array.from(new Set(updateOrArchive.map((entry) => String(entry.testcaseId)))).sort();
        const found = await client.query("SELECT id FROM testcases WHERE id = ANY($1::uuid[]) AND deleted_at IS NULL FOR UPDATE", [ids]);
        const foundIds = new Set(found.rows.map((row) => String(row.id)));
        const stale = updateOrArchive.filter((entry) => !foundIds.has(String(entry.testcaseId)));
        if (stale.length) {
          throw new ConflictException({
            error: "Some selected drafts target a test case that no longer exists. Deselect them and try again.",
            staleDraftIndexes: stale.map((entry) => entry.__index)
          });
        }
      }

      // Q11 (Zyra context integrity progress log, Phase 3/4): a suite a create-type entry targets —
      // `batchSuiteId` above, or a chat-staged draft's own `draft.suiteId` (written once, at
      // resolveOrCreateSuiteByName / patchZyraPendingBatchSuite time, then frozen inside
      // generated_payload until the user hits Save, potentially hours later) — can have been
      // soft-deleted out from under it since it was resolved. Before this, that couldn't happen
      // silently: a suite id that resolved once couldn't stop existing without a hard delete, and a
      // hard-deleted suite would make the FK insert fail loudly. Now the row still exists (just
      // filtered out of every list), so the FK is satisfied and the insert would otherwise succeed
      // with a `suite_id` pointing at a suite that already looks deleted everywhere else — a
      // create-time version of the same "ghost suite reference" this phase closes off on the read
      // side. Re-validated live, under this same lock/transaction, rather than trusted from whenever
      // it was first resolved.
      // isUuid-filtered defensively so a malformed id here is just "not found" (falls back to
      // unassigned, below) rather than a raw driver error from the `::uuid[]` cast reaching the
      // global exception filter as an unhandled 500 — the same failure mode every other uuid-typed
      // filter in this file already avoids by checking isUuid() first.
      const createSuiteIdCandidates = new Set<string>();
      if (batchSuiteId && isUuid(String(batchSuiteId))) createSuiteIdCandidates.add(String(batchSuiteId));
      for (const entry of selected) {
        if (entry.opType === "update" || entry.opType === "archive") continue;
        const draft = entry.draft || entry;
        if (draft.suiteId && isUuid(String(draft.suiteId))) createSuiteIdCandidates.add(String(draft.suiteId));
      }
      let validSuiteIds = new Set<string>();
      if (createSuiteIdCandidates.size) {
        // project_id-scoped: without it, a caller supplying another project's (or tenant's) suite
        // id would pass this check, write testcases into THIS project pointing at that foreign
        // suite_id, and every suite-joined report/export (repositorySummary, exportTestCases,
        // executionReport, requirementMatrix, suiteHealth, coverageBySuite, detectFlakyTests — none
        // of which scope their suites join by project) would then render the other project's suite
        // name inside this project's data.
        const foundSuites = await client.query<{ id: string }>(
          "SELECT id FROM suites WHERE id = ANY($1::uuid[]) AND project_id = $2 AND deleted_at IS NULL",
          [Array.from(createSuiteIdCandidates), projectId]
        );
        validSuiteIds = new Set(foundSuites.rows.map((row) => String(row.id)));
      }
      const staleSuiteIds = Array.from(createSuiteIdCandidates).filter((id) => !validSuiteIds.has(id));
      // A stale batchSuiteId falls back the same way a stale per-draft suiteId does: unassigned,
      // never a failed batch — see below, entries fall back individually via ctx.validSuiteIds. This
      // only affects what `events`/the response report as the batch's own suite.
      if (batchSuiteId && !validSuiteIds.has(String(batchSuiteId))) batchSuiteId = null;

      const entryCtx: ZyraSaveEntryContext = {
        projectId,
        uid,
        taskId,
        chatSessionId: existing.chat_session_id ?? null,
        batchSuiteId,
        jiraIssueKey,
        linearIssueKey,
        notionPageId,
        ticketUrls,
        existingLinkedByTicket,
        linkedPositions: new Map(),
        claimedLinkedIds: new Set(),
        validSuiteIds
      };
      // Selected by ZYRA_SET_BASED_SAVE_ENABLED (default off — see the flag's own comment). Both
      // implementations return the identical { created, touched, touchedActions } shape and must
      // stay behaviorally interchangeable; the batched one only changes how genuinely-new
      // testcases are written (one INSERT instead of N), never what gets written or in what order
      // the response reflects it.
      const { created, touched, touchedActions } = this.config.zyraSetBasedSaveEnabled
        ? await this.processZyraSaveEntriesBatched(client, selected, entryCtx)
        : await this.processZyraSaveEntriesSequential(client, selected, entryCtx);

      const savedAt = new Date().toISOString();
      // saveEventId names this one save — the ticket auto-comment keys its idempotency claim on it
      // (see queueZyraTicketComments), so the same save can never be commented on twice.
      const saveEventId = randomUUID();
      const events = [{ id: saveEventId, suiteId: batchSuiteId, testcaseIds: touched.map((item) => item.id), savedAt }];
      const saveActivity = [{ actor: "user", stage: "done", title: "Accepted and saved testcases", detail: `Saved ${touched.length} testcase(s).`, createdAt: savedAt }];
      // Q11: recorded on the batch itself (not just swallowed) when a target suite turned out to be
      // gone — this is a silent, non-blocking fallback everywhere else in this save, so the only
      // place it's visible at all is this log entry.
      if (staleSuiteIds.length) {
        saveActivity.push({
          actor: "system",
          stage: "info",
          title: "Target suite no longer available",
          detail: `${staleSuiteIds.length} target suite(s) had been deleted since these drafts were staged. Affected new test case(s) were saved unassigned instead of failing the batch.`,
          createdAt: savedAt
        });
      }
      // Task-board batches always resolve to 'done' on any save, partial selection or not — a single
      // generation request completes as one review, and that is unchanged here. A chat-staged batch
      // is different: a conversation naturally continues across turns, so saving only some of a
      // mixed create/update/archive batch leaves the rest in generated_payload, still 'in_review',
      // for a later Save/Edit/Discard — rather than orphaning them the moment ANY draft is saved.
      const savedIndexSet = new Set(selected.map((entry) => entry.__index));
      const remainingPayload = drafts.filter((_: Body, index: number) => !savedIndexSet.has(index));

      // This is the FIRST point a chat-staged create's id is ever real — until now it only existed
      // as a draft inside generated_payload, which is why applyZyraChatOperations/the batch-plan loop
      // could never populate last_completed_plan.testcaseIds themselves (see the changelog entry this
      // shipped with: that dead code overwrote the field with an always-empty array on every create
      // turn). `created` (not `touched`) because only a genuinely NEW row's id is news to fromLastPlan
      // — an update/archive entry's testcaseId was already real before this save. Also drops this
      // batch's id out of pendingReviewRequestIds once nothing of it is left staged, so
      // zyraPendingCreateBatches stops considering it (a fresh live re-check of task_status already
      // makes this redundant for correctness — see that method's comment — this just keeps the
      // pointer array from accumulating fully-saved batches forever).
      if (existing.chat_session_id && (created.length || remainingPayload.length === 0)) {
        const planRow = await client.query("SELECT last_completed_plan FROM zyra_chat_sessions WHERE id = $1 FOR UPDATE", [existing.chat_session_id]);
        const existingPlan = (planRow.rows[0]?.last_completed_plan as Body | undefined) || {};
        const existingIds = normalizeJsonArray(existingPlan.testcaseIds).map(String);
        const mergedIds = created.length
          ? Array.from(new Set([...existingIds, ...created.map((row) => String(row.id))]))
          : existingIds;
        let pendingIds = normalizeJsonArray(existingPlan.pendingReviewRequestIds).map(String);
        if (remainingPayload.length === 0) pendingIds = pendingIds.filter((id) => id !== taskId);
        await client.query(
          "UPDATE zyra_chat_sessions SET last_completed_plan = $2::jsonb WHERE id = $1",
          [existing.chat_session_id, JSON.stringify({ ...existingPlan, testcaseIds: mergedIds, totalCount: mergedIds.length, pendingReviewRequestIds: pendingIds })]
        );
      }

      if (existing.chat_session_id && remainingPayload.length > 0) {
        await client.query(
          `UPDATE ai_generation_requests
           SET generated_payload = $3::jsonb, generated_count = $4, saved_count = saved_count + $5,
               save_events = save_events || $6::jsonb, activity_log = activity_log || $7::jsonb,
               task_status = 'in_review', updated_at = now()
           WHERE id = $1 AND project_id = $2`,
          [taskId, projectId, JSON.stringify(remainingPayload), remainingPayload.length, touched.length, JSON.stringify(events), JSON.stringify(saveActivity)]
        );
      } else {
        await client.query(
          `UPDATE ai_generation_requests
           SET saved_count = saved_count + $3, save_events = save_events || $4::jsonb,
               activity_log = activity_log || $5::jsonb, task_status = 'done', updated_at = now()
           WHERE id = $1 AND project_id = $2`,
          [taskId, projectId, touched.length, JSON.stringify(events), JSON.stringify(saveActivity)]
        );
      }
      // touchedActions and saveEventId are consumed by zyraSave() (for the post-commit ticket
      // auto-comment) and deleted from the result there before it reaches the HTTP response.
      return { savedCount: touched.length, suiteId: batchSuiteId, testcases: touched, touchedActions, saveEventId, remaining: remainingPayload.length };
    });
  }

  /**
   * processZyraSaveEntriesSequential and processZyraSaveEntriesBatched both implement the same
   * per-entry loop that used to live inline in zyraSaveAttempt, selected by ZYRA_SET_BASED_SAVE_ENABLED.
   * Sequential is that original loop, extracted verbatim — every expression, default, and side effect
   * is unchanged, just reading its free variables off `ctx` instead of the enclosing closure.
   */
  private async processZyraSaveEntriesSequential(
    client: PoolClient,
    selected: Body[],
    ctx: ZyraSaveEntryContext
  ): Promise<{ created: Body[]; touched: Body[]; touchedActions: Array<"add" | "update" | "archive"> }> {
    const created: Body[] = [];
    const touched: Body[] = [];
    // Aligned 1:1 by index with `touched` — the sync-integration wiring in zyraSave needs to know
    // which action each touched row represents (add/update/archive), which `touched` alone cannot
    // say: an update and an archive push the exact same row shape (a plain toCamel'd testcases
    // row), distinguishable only here, at the point `opType` is actually known.
    const touchedActions: Array<"add" | "update" | "archive"> = [];
    // Already-linked testcases pair positionally with create-type entries only, per ticket ("the
    // Nth create draft for ticket K" ↔ "the Nth testcase already linked to K, oldest first") — see
    // zyraDraftTicketLink. Update/archive entries never consume a position.
    for (const entry of selected) {
      const opType = entry.opType || "create";
      if (opType === "update" || opType === "archive") {
        await this.patchTestCaseFromZyraWithClient(client, entry.testcaseId, ctx.uid, entry.fields || {});
        const refreshed = await client.query("SELECT * FROM testcases WHERE id = $1", [entry.testcaseId]);
        const row = toCamel(refreshed.rows[0]);
        touched.push(row);
        touchedActions.push(opType === "archive" ? "archive" : "update");
        await this.logProjectActivity(
          ctx.projectId, ctx.uid ?? null, opType === "archive" ? "zyra_archived" : "zyra_updated", "testcase", entry.testcaseId,
          `${row.externalId} - ${row.title}`, { source: ctx.chatSessionId ? "zyra_chat" : "zyra_task", fields: entry.fields, reason: entry.reason || null }
        );
        continue;
      }
      const draft = entry.draft || entry;
      const link = this.zyraDraftTicketLink(ctx, draft);
      const existingLinkedRow = link.existingLinkedRow;
      // Q11: whichever suite this entry would have targeted, re-validated live (see zyraSaveAttempt)
      // rather than trusted from whenever it was resolved — a soft-deleted suite falls back to
      // unassigned instead of failing this entry or the batch.
      const rawTargetSuiteId = draft.suiteId || ctx.batchSuiteId;
      const targetSuiteId = rawTargetSuiteId && ctx.validSuiteIds.has(String(rawTargetSuiteId)) ? rawTargetSuiteId : null;
      const baseTags = Array.isArray(draft.tags) ? draft.tags.map(String) : [];
      const tags = Array.from(new Set([
        ...baseTags,
        "zyra",
        ...(link.jiraIssueKey ? [`jira:${link.jiraIssueKey}`] : []),
        ...(link.linearIssueKey ? [`linear:${link.linearIssueKey}`] : []),
        ...(link.notionPageId ? [(await this.notionKeysByPageId(ctx.projectId, [link.notionPageId])).get(link.notionPageId) || notionPageKey(link.notionPageId)] : []),
        existingLinkedRow?.id ? "zyra-regenerated" : "zyra-generated"
      ])).join(",");
      const payload = {
        suiteId: targetSuiteId,
        title: draft.title,
        description: draft.description || draft.expectedSummary || "",
        preconditions: draft.preconditions || "",
        // Pre-stringified here, once, to match what the create/edit modal already sends
        // (testcases/page.tsx: `steps: JSON.stringify(steps)`) before this payload reaches
        // insertTestCaseWithClient/updateTestCaseWithClient or zyraBatchInsertTestCases — all of
        // which apply exactly one more encode on top of whatever they're given. Handing them a
        // bare array (the old behavior) got single-encoded into a genuine jsonb array, a shape the
        // editor's parseSteps() silently discards as one blank step. See
        // "[Zyra] Test Steps... Missing After Saving Generated Test Cases".
        stepsJson: JSON.stringify(this.safeSteps(draft.stepsJson)),
        testData: draft.testData || "",
        priority: draft.priority || TESTCASE_PRIORITY_NOT_SET,
        // Filled from the draft only when there's nothing to protect: a brand-new row (no
        // existingLinkedRow) always takes the draft's value; regenerating an already-linked row
        // (existingLinkedRow set) keeps its current severity/component untouched if either is
        // already non-blank, rather than letting a re-run silently overwrite a human-set value with
        // a fresh AI guess. Basecamp: "[Zyra] Severity and Component Are Missing in Generated Test
        // Cases".
        severity: existingLinkedRow?.severity ? null : (draft.severity || null),
        component: existingLinkedRow?.component ? null : (draft.component || null),
        type: draft.type || "Functional",
        status: draft.status || "Draft",
        automationTags: tags,
        jiraIssueKey: link.jiraIssueKey,
        jiraUrl: link.jiraUrl,
        linearIssueKey: link.linearIssueKey,
        linearUrl: link.linearUrl,
        notionPageId: link.notionPageId,
        notionUrl: link.notionUrl,
        // Carried from the staged draft (already resolved+verified at generation time) onto the
        // real row at the moment it's actually written — a Task-board draft (no chat pipeline,
        // no sourceRefs ever attached) simply carries none, same as it always has. Same "only fill
        // if blank" protection as severity/component above, but expressed as null-vs-[] rather than
        // null-vs-value: a brand-new row always takes whatever the draft resolved (even none, i.e.
        // []); regenerating an already-linked row only overwrites when this run actually resolved
        // something, otherwise passes null so updateTestCaseWithClient's COALESCE keeps the
        // citations already on the row instead of silently wiping them on an ungrounded re-run.
        sourceRefs: Array.isArray(draft.sourceRefs) && draft.sourceRefs.length
          ? draft.sourceRefs
          : existingLinkedRow?.id ? null : []
      };
      this.assertTestcaseFieldLengths(payload);
      if (existingLinkedRow?.id) {
        const linkedId = existingLinkedRow.id;
        const row = toCamel(await this.updateTestCaseWithClient(client, ctx.projectId, linkedId, ctx.uid, payload));
        // jiraIssueKey/linearIssueKey included (unlike the bare shape this used to push) so the
        // sync-integration wiring in zyraSave has something to target — this row IS what was just
        // written to `payload.jiraIssueKey`/`payload.linearIssueKey` above, not a guess.
        touched.push({ id: linkedId, title: draft.title, updated: true, externalId: row.externalId, jiraIssueKey: payload.jiraIssueKey, linearIssueKey: payload.linearIssueKey, notionPageId: payload.notionPageId });
        touchedActions.push("update");
      } else {
        const row = toCamel(await this.insertTestCaseWithClient(client, ctx.projectId, ctx.uid, payload));
        // The same audit action chat mode writes in applyZyraChatOperations. Both modes have to be
        // recorded identically or the agent's "tests generated" tile can only ever see one of them
        // — Basecamp 10212918496, where 33 chat-created cases were reported as 0.
        await this.logProjectActivity(ctx.projectId, ctx.uid ?? null, "zyra_created", "testcase", row.id, `${row.externalId} - ${row.title}`, { source: ctx.chatSessionId ? "zyra_chat" : "zyra_task", taskId: ctx.taskId, reason: draft.reason || entry.reason || null });
        created.push(row);
        touched.push(row);
        touchedActions.push("add");
      }
    }
    return { created, touched, touchedActions };
  }

  /**
   * Same contract as processZyraSaveEntriesSequential (identical inputs, identical
   * { created, touched } shape, identical `touched` ORDER — see the touchedSlots comment below for
   * why order needs explicit care here). Update/archive and "resolves to an existing linked testcase"
   * entries are handled exactly as the sequential version, unchanged. Only genuinely-new testcases
   * are handled differently: instead of one insertTestCaseWithClient call per entry, they're collected
   * and written as a single batch via zyraBatchInsertTestCases — the actual point of this phase.
   */
  private async processZyraSaveEntriesBatched(
    client: PoolClient,
    selected: Body[],
    ctx: ZyraSaveEntryContext
  ): Promise<{ created: Body[]; touched: Body[]; touchedActions: Array<"add" | "update" | "archive"> }> {
    const created: Body[] = [];
    // Preserves selected's original order: a deferred create's slot is filled in AFTER the batch
    // insert runs, so the final `touched` array (which the response and the save_events/activity_log
    // history both key off) comes out in the same order as the sequential path, not "everything else,
    // then every batch-inserted row appended at the end."
    const touchedSlots: Array<Body | null> = new Array(selected.length).fill(null);
    // Parallel to touchedSlots, same slot indexing — see processZyraSaveEntriesSequential's
    // identical field for why this can't be derived from `touched` alone after the fact.
    const touchedActionSlots: Array<"add" | "update" | "archive" | null> = new Array(selected.length).fill(null);
    const toInsert: Array<{ slot: number; payload: Body; draft: Body; entryReason: unknown }> = [];

    for (let slot = 0; slot < selected.length; slot += 1) {
      const entry = selected[slot];
      const opType = entry.opType || "create";
      if (opType === "update" || opType === "archive") {
        await this.patchTestCaseFromZyraWithClient(client, entry.testcaseId, ctx.uid, entry.fields || {});
        const refreshed = await client.query("SELECT * FROM testcases WHERE id = $1", [entry.testcaseId]);
        const row = toCamel(refreshed.rows[0]);
        touchedSlots[slot] = row;
        touchedActionSlots[slot] = opType === "archive" ? "archive" : "update";
        await this.logProjectActivity(
          ctx.projectId, ctx.uid ?? null, opType === "archive" ? "zyra_archived" : "zyra_updated", "testcase", entry.testcaseId,
          `${row.externalId} - ${row.title}`, { source: ctx.chatSessionId ? "zyra_chat" : "zyra_task", fields: entry.fields, reason: entry.reason || null }
        );
        continue;
      }

      const draft = entry.draft || entry;
      const link = this.zyraDraftTicketLink(ctx, draft);
      const existingLinkedRow = link.existingLinkedRow;
      // Q11: same live re-validation as processZyraSaveEntriesSequential — see that function's
      // identical comment.
      const rawTargetSuiteId = draft.suiteId || ctx.batchSuiteId;
      const targetSuiteId = rawTargetSuiteId && ctx.validSuiteIds.has(String(rawTargetSuiteId)) ? rawTargetSuiteId : null;
      const baseTags = Array.isArray(draft.tags) ? draft.tags.map(String) : [];
      const tags = Array.from(new Set([
        ...baseTags,
        "zyra",
        ...(link.jiraIssueKey ? [`jira:${link.jiraIssueKey}`] : []),
        ...(link.linearIssueKey ? [`linear:${link.linearIssueKey}`] : []),
        ...(link.notionPageId ? [(await this.notionKeysByPageId(ctx.projectId, [link.notionPageId])).get(link.notionPageId) || notionPageKey(link.notionPageId)] : []),
        existingLinkedRow?.id ? "zyra-regenerated" : "zyra-generated"
      ])).join(",");
      const payload = {
        suiteId: targetSuiteId,
        title: draft.title,
        description: draft.description || draft.expectedSummary || "",
        preconditions: draft.preconditions || "",
        // Pre-stringified here, once, to match what the create/edit modal already sends
        // (testcases/page.tsx: `steps: JSON.stringify(steps)`) before this payload reaches
        // insertTestCaseWithClient/updateTestCaseWithClient or zyraBatchInsertTestCases — all of
        // which apply exactly one more encode on top of whatever they're given. Handing them a
        // bare array (the old behavior) got single-encoded into a genuine jsonb array, a shape the
        // editor's parseSteps() silently discards as one blank step. See
        // "[Zyra] Test Steps... Missing After Saving Generated Test Cases".
        stepsJson: JSON.stringify(this.safeSteps(draft.stepsJson)),
        testData: draft.testData || "",
        priority: draft.priority || TESTCASE_PRIORITY_NOT_SET,
        // Same "only fill if blank" rule as processZyraSaveEntriesSequential's identical payload —
        // see that function's comment.
        severity: existingLinkedRow?.severity ? null : (draft.severity || null),
        component: existingLinkedRow?.component ? null : (draft.component || null),
        type: draft.type || "Functional",
        status: draft.status || "Draft",
        automationTags: tags,
        jiraIssueKey: link.jiraIssueKey,
        jiraUrl: link.jiraUrl,
        linearIssueKey: link.linearIssueKey,
        linearUrl: link.linearUrl,
        notionPageId: link.notionPageId,
        notionUrl: link.notionUrl,
        // Same "only overwrite when this run resolved something" rule as processZyraSaveEntriesSequential's
        // identical field — see that function's comment for why null (not []) is what protects an
        // already-linked row's existing citations from being wiped by an ungrounded regeneration.
        sourceRefs: Array.isArray(draft.sourceRefs) && draft.sourceRefs.length
          ? draft.sourceRefs
          : existingLinkedRow?.id ? null : []
      };
      this.assertTestcaseFieldLengths(payload);

      if (existingLinkedRow?.id) {
        const linkedId = existingLinkedRow.id;
        const row = toCamel(await this.updateTestCaseWithClient(client, ctx.projectId, linkedId, ctx.uid, payload));
        // jiraIssueKey/linearIssueKey included (unlike the bare shape this used to push) so the
        // sync-integration wiring in zyraSave has something to target — see the sequential path's
        // identical comment.
        touchedSlots[slot] = { id: linkedId, title: draft.title, updated: true, externalId: row.externalId, jiraIssueKey: payload.jiraIssueKey, linearIssueKey: payload.linearIssueKey, notionPageId: payload.notionPageId };
        touchedActionSlots[slot] = "update";
      } else {
        // Deferred — actually written once, below, as a single batch insert by
        // zyraBatchInsertTestCases. See that method's own comment for the rest of the story
        // (external-id allocation, column defaults, RETURNING-order handling).
        toInsert.push({ slot, payload, draft, entryReason: entry.reason });
      }
    }

    if (toInsert.length > 0) {
      const insertedRows = await this.zyraBatchInsertTestCases(client, ctx.projectId, ctx.uid, toInsert.map((item) => item.payload));
      // insertedRows is already reordered to match toInsert's order (see zyraBatchInsertTestCases) —
      // safe to zip positionally here.
      for (let i = 0; i < toInsert.length; i += 1) {
        const { slot, draft, entryReason } = toInsert[i];
        const row = toCamel(insertedRows[i]);
        // Required so every newly-created row still goes through the SAME required-custom-field
        // enforcement insertTestCaseWithClient's own call to this would have applied — Zyra never
        // supplies customFieldValues itself, but a project with an active required custom field and
        // no default must still reject the save exactly as it does on the sequential path, not
        // silently start accepting it because this path bypassed insertTestCaseWithClient.
        // testCaseIsNew: true is safe for the same reason it is on the single-row path: row.id was
        // just returned by the INSERT above, in this same transaction — it cannot already have values.
        await this.customFields.setValuesForTestCase(ctx.uid, ctx.projectId, row.id, {}, client, "skip-if-disabled", { testCaseIsNew: true });
        // The same audit action chat mode writes in applyZyraChatOperations — see the sequential
        // path's identical comment (Basecamp 10212918496).
        await this.logProjectActivity(ctx.projectId, ctx.uid ?? null, "zyra_created", "testcase", row.id, `${row.externalId} - ${row.title}`, { source: ctx.chatSessionId ? "zyra_chat" : "zyra_task", taskId: ctx.taskId, reason: draft.reason || entryReason || null });
        created.push(row);
        touchedSlots[slot] = row;
        touchedActionSlots[slot] = "add";
      }
    }

    const touchedIndexes = touchedSlots.reduce<number[]>((acc, row, index) => (row !== null ? [...acc, index] : acc), []);
    const touched = touchedIndexes.map((index) => touchedSlots[index] as Body);
    const touchedActions = touchedIndexes.map((index) => touchedActionSlots[index] as "add" | "update" | "archive");
    return { created, touched, touchedActions };
  }

  /**
   * Batched equivalent of insertTestCaseWithClient for Zyra's genuinely-new testcase entries only —
   * mirrors bulkCreateTestCases's own external-id-block-allocation + jsonb_to_recordset INSERT
   * pattern (same advisory lock, same "claim a contiguous block, then batch-insert" shape), extended
   * with source_refs (Zyra always carries citations; bulkCreateTestCases's own column list omits it,
   * since plain imports never do) and estimated_duration (included for full column parity with
   * insertTestCaseWithClient, even though Zyra's payload never sets it).
   *
   * Deliberately NOT a shared refactor of insertTestCaseWithClient's per-row defaulting logic: this
   * is a fully separate, Zyra-only path, gated behind ZYRA_SET_BASED_SAVE_ENABLED, so a mistake here
   * can only ever affect this one path — never the single-row create endpoint every other caller
   * (including Zyra's own sequential fallback) still uses. Every default below is a direct,
   * line-by-line copy of insertTestCaseWithClient's own `body.x || y` expression for the one field
   * Zyra's payload construction (processZyraSaveEntriesBatched, above) never sets.
   *
   * Custom-field values and the per-row activity log are NOT handled here — the caller does both
   * per returned row, matching bulkCreateTestCases's own established "custom fields stay per-row"
   * parity bar and the requirement that Zyra creates keep one audit_logs row each, not one for the
   * whole batch.
   */
  private async zyraBatchInsertTestCases(client: PoolClient, projectId: string, uid: string, payloads: Body[]): Promise<Body[]> {
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1)::bigint)", [`testcase-external-id:${projectId}`]);
    const key = await this.externalIdPrefix(projectId, undefined, client);
    const startSeq = await this.maxExternalIdSeq(projectId, key, client);

    const rows = payloads.map((payload, index) => ({
      external_id: `${key}-TC-${startSeq + index + 1}`,
      suite_id: payload.suiteId || null,
      // insertTestCaseWithClient: body.title || "Untitled test case" — the one field Zyra's own
      // payload construction (above) does not already default before calling here.
      title: payload.title || "Untitled test case",
      description: payload.description || "",
      preconditions: payload.preconditions || "",
      postconditions: "",
      steps: payload.stepsJson || [],
      test_data: payload.testData || "",
      priority: payload.priority || TESTCASE_PRIORITY_NOT_SET,
      // payload.severity/component (processZyraSaveEntriesBatched) already resolved the "only fill
      // if blank against an existing linked row" rule before this ever runs — this insert path is
      // reached only for genuinely-new rows, so there's nothing to protect and the payload value
      // (or null, same as any other blank field here) is used as-is.
      severity: payload.severity || null,
      type: payload.type || "Functional",
      automation_status: "Not Automated",
      automation_repo: null,
      automation_path: null,
      automation_test_name: null,
      automation_framework: null,
      automation_tags: payload.automationTags || null,
      owner_id: null,
      component: payload.component || null,
      status: payload.status || "Draft",
      jira_issue_key: payload.jiraIssueKey || null,
      jira_url: payload.jiraUrl || null,
      linear_issue_key: payload.linearIssueKey || null,
      linear_url: payload.linearUrl || null,
      notion_page_id: payload.notionPageId || null,
      notion_url: payload.notionUrl || null,
      attachments: null,
      estimated_duration: null,
      source_refs: LegacyService.sanitizeSourceRefsInput(payload.sourceRefs)
    }));

    const res = await client.query(
      `INSERT INTO testcases
         (project_id, suite_id, external_id, title, description, preconditions, postconditions, steps, test_data,
          priority, severity, type, automation_status, automation_repo, automation_path, automation_test_name,
          automation_framework, automation_tags, owner_id, component, status, jira_issue_key, jira_url,
          linear_issue_key, linear_url, notion_page_id, notion_url, attachments, created_by, updated_by, estimated_duration, source_refs)
       SELECT $1::uuid, r.suite_id, r.external_id, r.title, r.description, r.preconditions, r.postconditions,
              r.steps, r.test_data, r.priority, r.severity, r.type, r.automation_status, r.automation_repo,
              r.automation_path, r.automation_test_name, r.automation_framework, r.automation_tags, r.owner_id,
              r.component, r.status, r.jira_issue_key, r.jira_url, r.linear_issue_key, r.linear_url,
              r.notion_page_id, r.notion_url, r.attachments, $2::uuid, $2::uuid, r.estimated_duration, r.source_refs
       FROM jsonb_to_recordset($3::jsonb) AS r(
         suite_id uuid, external_id text, title text, description text, preconditions text,
         postconditions text, steps jsonb, test_data text, priority text, severity text, type text,
         automation_status text, automation_repo text, automation_path text, automation_test_name text,
         automation_framework text, automation_tags text, owner_id uuid, component text, status text,
         jira_issue_key text, jira_url text, linear_issue_key text, linear_url text, notion_page_id text, notion_url text, attachments text,
         estimated_duration text, source_refs jsonb
       )
       RETURNING *`,
      [projectId, uid, JSON.stringify(rows)]
    );

    // external_id was allocated deterministically above (startSeq + index + 1), so it doubles as the
    // key back to each row's original position — RETURNING order from a jsonb_to_recordset-driven
    // INSERT is not guaranteed to match input order (same caveat bulkCreateTestCases's own comment
    // already documents for itself, and the same fix: map by a value we assigned, don't trust order).
    const rowByExternalId = new Map(res.rows.map((row) => [row.external_id as string, row]));
    return rows.map((row) => rowByExternalId.get(row.external_id)!);
  }

  async zyraSave(projectId: string, userId: string | null | undefined, taskId: string, body: Body) {
    const uid = this.requireUser(userId);
    await this.requireProjectAccess(uid, projectId);
    if (!isUuid(taskId)) throw new NotFoundException({ error: "Asisten QA task not found" });

    // An explicitly-empty selectedDraftIndexes ("save nothing, I deselected everything") is
    // distinct from omitting the field entirely ("save everything" — kept for back-compat with
    // any existing caller that never sends a selection). Treating both the same used to mean a
    // deliberate empty selection silently saved every draft in the batch.
    const selectionProvided = Array.isArray(body.selectedDraftIndexes);
    const selectedIndexes = selectionProvided ? normalizeJsonArray(body.selectedDraftIndexes).map(Number) : null;
    if (selectedIndexes && selectedIndexes.length === 0) {
      return { savedCount: 0, suiteId: body.suiteId || null, testcases: [] };
    }

    for (let attempt = 1; ; attempt++) {
      try {
        const result = await this.zyraSaveAttempt(projectId, uid, taskId, body, selectedIndexes);
        // One call per whole save, not per entry — every per-entry write inside zyraSaveAttempt
        // shares that single transaction, so this only runs once the entire batch has committed.
        // Placed after the attempt succeeds (not in a finally/outside the loop), so a collision that
        // triggers a retry below never fires a premature invalidation for the discarded attempt.
        await this.suitesCache.invalidate(projectId);
        await this.testcasesListCache.invalidate(projectId);
        // Same commit-boundary reasoning: insertTestCaseWithClient/updateTestCaseWithClient/
        // patchTestCaseFromZyraWithClient run nested inside zyraSaveAttempt's own transaction and
        // deliberately don't enqueue themselves (see insertTestCaseWithClient's comment), so every
        // testcase this save touched — create, update, or archive — is enqueued once here, after
        // the whole batch has actually committed. "created" vs "updated" is cosmetic (the
        // processor branches on job name, not this reason string) but mirrors the doc/file
        // enqueueEmbedding call sites' convention of naming what actually happened.
        const testcases = Array.isArray((result as Body)?.testcases) ? ((result as Body).testcases as Body[]) : [];
        // touchedActions is aligned 1:1 by index with `testcases` (see
        // processZyraSaveEntriesSequential/Batched's own comment) — internal-only, never part of
        // the HTTP response this function returns, so it's read here and stripped below rather
        // than left on `result`.
        const touchedActions = Array.isArray((result as Body)?.touchedActions) ? ((result as Body).touchedActions as Array<"add" | "update" | "archive">) : [];
        testcases.forEach((row) => {
          if (!row?.id) return;
          this.enqueueTestcaseEmbedding(projectId, String(row.id), "updated");
        });
        // Same commit-boundary discipline: one ticket comment per ticket for this whole save, over
        // the SAME already-committed rows, however each row's action was decided (an explicit
        // update/archive, or feature #1's similarity-redirect create->update). Never throws.
        const saveEventId = (result as Body)?.saveEventId;
        if (saveEventId) await this.queueZyraTicketComments(projectId, uid, taskId, String(saveEventId), testcases, touchedActions);
        // The reviewer saved part or all of the batch. The requester is told unless they are the reviewer.
        if (testcases.length) await this.notifyZyraTask(projectId, taskId, "reviewed", uid);
        delete (result as Body).touchedActions;
        delete (result as Body).saveEventId;
        return result;
      } catch (error) {
        const collided =
          (error as { code?: string })?.code === "23505" &&
          String((error as { constraint?: string })?.constraint || "") === "idx_testcases_project_external";
        if (!collided || attempt >= 5) throw error;
      }
    }
  }

  parseProjectSettings(raw: unknown): Body {
    if (!raw) return {};
    if (typeof raw === "object") return raw as Body;
    if (typeof raw !== "string") return {};
    try {
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === "object" ? parsed : {};
    } catch {
      return {};
    }
  }

  private async zyraMemoryText(projectId: string): Promise<string> {
    const res = await this.db.query<{ content_text: string }>(
      "SELECT content_text FROM knowledge_documents WHERE project_id = $1 AND title = 'Zyra AI Memory' AND is_deleted = false ORDER BY updated_at DESC LIMIT 1",
      [projectId]
    );
    return String(res.rows[0]?.content_text || "").slice(0, 1500);
  }

  // Plain-text completion for internal note-taking (memory summarization) — unlike
  // zyraChatWithOpenAi/zyraChatWithAnthropic this does not force a JSON response shape,
  // since the caller wants a short prose/bullet answer, not a structured chat decision.
  private async summarizeForZyraMemory(provider: string, model: string, key: Body, prompt: string): Promise<string> {
    try {
      if (providerWire(provider) === "anthropic") {
        const chatUrl = normalizeAnthropicMessagesUrlFor(provider, key.base_url);
        const chatHeaders = this.providerAuthHeaders(provider, key.api_key, key.auth_header_name, key.auth_scheme);
        for (const candidate of providerModelCandidates(provider, model)) {
          const res = await safeFetch(chatUrl, {
            method: "POST",
            headers: chatHeaders,
            body: JSON.stringify({ model: candidate, max_tokens: 220, messages: [{ role: "user", content: prompt }] })
          });
          if (!res.ok) continue;
          const data = await res.json() as Body;
          const text = normalizeJsonArray(data.content).map((item) => item?.text || "").join("\n").trim();
          if (text) return text;
        }
        return "";
      }
      const headers = this.providerAuthHeaders(provider, String(key.api_key || ""), key.auth_header_name, key.auth_scheme);
      const res = await safeFetch(providerChatUrl(provider, key.base_url, model), {
        method: "POST",
        headers,
        body: JSON.stringify({ model, max_tokens: 220, messages: [{ role: "user", content: prompt }] })
      });
      if (!res.ok) return "";
      const data = await res.json() as Body;
      return String(data.choices?.[0]?.message?.content || "").trim();
    } catch {
      return "";
    }
  }

  // Turns one Zyra turn (user request + what Zyra did) into a short, meaningful memory
  // note via an actual LLM summarization pass, instead of dumping a hardcoded template.
  // Falls back to a trimmed request/outcome pair only if the summarization call fails,
  // so memory-writing never blocks or fails the underlying chat/task response.
  private async rememberZyraTurn(params: {
    projectId: string;
    userId: string | null;
    provider: string;
    model: string;
    key: Body;
    userMessage: string;
    outcome: string;
  }) {
    const priorMemory = await this.zyraMemoryText(params.projectId);
    const prompt = [
      "You maintain a running memory file for an AI test-engineering assistant named Asisten QA so it can recall context across future sessions.",
      "Read the latest turn below and write 1-3 short bullet points capturing only durable, reusable facts: what the user actually wants, any constraints/preferences/decisions they stated, and what was produced or changed as a result.",
      "Do not restate token counts, provider/model names, or generic boilerplate. Do not repeat facts already present in the existing memory below.",
      "Plain text bullets starting with \"- \", no headings, no JSON, no code fences.",
      "",
      "Existing memory (older notes, for context only):",
      priorMemory || "None yet.",
      "",
      "Latest turn:",
      `User: ${params.userMessage}`,
      `Result: ${params.outcome}`
    ].join("\n");
    const summary = (await this.summarizeForZyraMemory(params.provider, params.model, params.key, prompt))
      .split("\n").map((line) => line.trim()).filter(Boolean).slice(0, 6).join("\n");
    const entry = summary || `- ${params.userMessage.slice(0, 200)}\n- ${params.outcome.slice(0, 200)}`;
    await this.rememberZyraMemory(params.projectId, params.userId, entry);
  }

  // Zyra's own rolling scratchpad memory — distinct from the human-curated "AI Memory"
  // document type (which requires approval before being trusted). This note is always
  // read/written directly since Zyra is both its author and its only reader; it's stored
  // as a plain 'general' document (not 'ai_memory') so it never needs approval, just filed
  // under the project's AI Memory folder for visibility.
  private async kbAiMemoryFolderId(projectId: string): Promise<string | null> {
    const folder = await this.db.query<{ id: string }>(
      `SELECT kf.id FROM knowledge_folders kf
       JOIN knowledge_folders root ON kf.parent_folder_id = root.id AND root.is_root = true AND root.project_id = $1
       WHERE kf.project_id = $1 AND kf.name = 'AI Memory' AND kf.is_deleted = false LIMIT 1`,
      [projectId]
    );
    if (folder.rows[0]?.id) return folder.rows[0].id;
    const root = await this.db.query<{ id: string }>("SELECT id FROM knowledge_folders WHERE project_id = $1 AND is_root = true LIMIT 1", [projectId]);
    return root.rows[0]?.id || null;
  }

  private async rememberZyraMemory(projectId: string, userId: string | null, entry: string) {
    const title = "Zyra AI Memory";
    const folderId = await this.kbAiMemoryFolderId(projectId);
    if (!folderId) return;

    const existing = await this.db.query<{ id: string; content_text: string }>(
      "SELECT id, content_text FROM knowledge_documents WHERE project_id = $1 AND title = $2 AND is_deleted = false ORDER BY updated_at DESC LIMIT 1",
      [projectId, title]
    );
    const stampedEntry = `## ${new Date().toISOString()}\n${entry.trim()}`.slice(0, 2500);
    const project = await this.db.query<{ organization_id: string }>("SELECT organization_id FROM projects WHERE id = $1", [projectId]);
    if (existing.rows[0]) {
      const documentId = existing.rows[0].id;
      // Same per-document lock writeZyraMemoryEntry holds, with the text re-read under it, so an
      // owner's correction landing mid-append is neither lost nor overwritten.
      await this.db.transaction(async (client) => {
        await client.query("SELECT pg_advisory_xact_lock(hashtext($1)::bigint)", [`kb-doc-version:${documentId}`]);
        const current = await client.query<{ content_text: string | null }>("SELECT content_text FROM knowledge_documents WHERE id = $1", [documentId]);
        const content = [stampedEntry, String(current.rows[0]?.content_text || "")].filter(Boolean).join("\n\n").slice(0, 20000);
        await client.query(
          "UPDATE knowledge_documents SET content_text = $2, content_html = $3, updated_at = now() WHERE id = $1",
          [documentId, content, `<pre>${escapeHtml(content)}</pre>`]
        );
      });
      this.enqueueEmbedding(project.rows[0]?.organization_id, projectId, "document", existing.rows[0].id, "updated");
      return;
    }
    const inserted = await this.db.query<{ id: string }>(
      `INSERT INTO knowledge_documents (organization_id, project_id, folder_id, title, content_text, content_html, document_type, status, is_ai_generated, created_by, updated_by)
       VALUES ($1, $2, $3, $4, $5, $6, 'general', 'published', true, $7, $7) RETURNING id`,
      [project.rows[0]?.organization_id, projectId, folderId, title, stampedEntry, `<pre>${escapeHtml(stampedEntry)}</pre>`, userId]
    );
    if (inserted.rows[0]?.id) this.enqueueEmbedding(project.rows[0]?.organization_id, projectId, "document", inserted.rows[0].id, "created");
  }

  /**
   * Knowledge selection for task-board generation (processZyraTask/processZyraFeedback) — the
   * counterpart to buildZyraChatDecision's own knowledge gathering (~line 11614), which already
   * fuses ragRetrieval.retrieveWithDiagnostics with a knowledgeSnapshot recency fallback. The
   * task-board flow used to call knowledgeSnapshot alone, unconditionally: a plain "12
   * most-recently-updated documents" read with no relation to what the task actually asked for.
   * On a project with more than 12 knowledge-base items, or one where the relevant document
   * simply hadn't been touched recently, that document was never shown to the model at all —
   * "Zyra ignores specific values in Knowledge Base documents" (the embeddings existed; this
   * function just never queried them).
   *
   * An explicit picker selection (`selectedItemIds` — the task-board "attach these documents" UI)
   * is left exactly as before: a named-document lookup, not a search, per RagRetrievalService's
   * own header comment ("does NOT replace knowledgeSnapshot() — that stays for the explicit-
   * picker task-generation flow"). The user already chose these documents; second-guessing that
   * choice with a relevance query would be a behaviour change nobody asked for.
   */
  async zyraTaskKnowledge(
    projectId: string,
    selectedItemIds: string[],
    queryParts: string[]
  ): Promise<{ knowledge: Array<{ title: string; content: string; citation?: ZyraKnowledgeCitation }>; knowledgeConfidence?: RagRetrievalConfidence }> {
    const query = queryParts.filter(Boolean).join("\n\n");
    if (selectedItemIds.length) {
      // Still exactly the documents the user picked — `query` only chooses which passages of each
      // one reach the model, instead of every document's first 1500 characters.
      return { knowledge: await this.knowledgeSnapshot(projectId, selectedItemIds, query) };
    }
    const [knowledgeFallback, ragDiagnostics] = await Promise.all([
      this.knowledgeSnapshot(projectId),
      this.ragRetrieval.retrieveWithDiagnostics(projectId, query, { charBudget: RAG_GENERATION_CHAR_BUDGET })
    ]);
    return {
      knowledge: ragDiagnostics.items.length ? ragDiagnostics.items : knowledgeFallback,
      knowledgeConfidence: ragDiagnostics.confidence
    };
  }

  // For the "Read available sources" / "Re-read sources with feedback" activity-log lines —
  // reusing the existing per-task activity feed (already rendered in the task's Activity tab)
  // rather than adding a new tracing surface, so a support report ("Zyra didn't use my document")
  // has somewhere to look without needing Langfuse access.
  private zyraKnowledgeSourceLabel(selectedItemIds: string[] | undefined, confidence?: RagRetrievalConfidence): string {
    if (selectedItemIds && selectedItemIds.length) return "explicitly selected";
    if (confidence === "strong" || confidence === "weak") return `semantic/keyword match, confidence: ${confidence}`;
    return "no strong match, showing recent documents";
  }

  // `query` applies to an explicit selection only: those documents were chosen by the user, not
  // matched, so the request decides which of their passages to show (RagRetrievalService.
  // focusOnQuery). The recency listing (no selection) is unrelated to the request by definition and
  // keeps showing each document's opening.
  private async knowledgeSnapshot(projectId: string, selectedItemIds: string[] = [], query = ""): Promise<Array<{ title: string; content: string; citation?: ZyraKnowledgeCitation }>> {
    const selected = Array.from(new Set(selectedItemIds.filter(Boolean)));
    const values: any[] = [projectId];
    // Only approved AI-memory documents are trusted context; every other document type
    // (general notes, requirement mirrors, etc.) is trusted unconditionally, same as before.
    let filter = "project_id = $1 AND is_deleted = false AND (document_type != 'ai_memory' OR status = 'approved')";
    if (selected.length) {
      values.push(selected);
      filter += ` AND (id = ANY($${values.length}::uuid[]) OR title = 'Zyra AI Memory')`;
    }
    // knowledgeItemIds selection (task generation) only ever names documents (see the frontend
    // picker), so an explicit selection should stay document-only rather than pulling in files —
    // skip firing the files query at all in that case, rather than firing and discarding it.
    const [res, filesRes] = await Promise.all([
      this.db.query(
        `SELECT id, title, content_text FROM knowledge_documents
         WHERE ${filter}
         ORDER BY CASE WHEN title = 'Zyra AI Memory' THEN 0 ELSE 1 END, updated_at DESC
         LIMIT 12`,
        values
      ),
      selected.length
        ? Promise.resolve({ rows: [] as any[] })
        : this.db.query(
          `SELECT id, original_file_name, file_extension, extracted_text, extraction_status FROM knowledge_files
             WHERE project_id = $1 AND is_deleted = false
             ORDER BY updated_at DESC
             LIMIT 8`,
          [projectId]
        )
    ]);
    if (selected.length) {
      const focused = await this.ragRetrieval.focusOnQuery(res.rows.map((row) => String(row.content_text || "")), query);
      return res.rows.map((row, i) => ({
        title: row.title || "Knowledge base item",
        content: focused[i],
        citation: { sourceType: "document" as const, sourceId: String(row.id) }
      }));
    }
    const documents = res.rows.map((row) => ({
      title: row.title || "Knowledge base item",
      content: String(row.content_text || "").slice(0, 1500),
      citation: { sourceType: "document" as const, sourceId: String(row.id) }
    }));

    const files = filesRes.rows.map((row) => ({
      title: row.original_file_name || "Uploaded file",
      content: row.extracted_text ? String(row.extracted_text).slice(0, 1500) : this.knowledgeFileFallbackContent(row.file_extension, row.extraction_status),
      citation: { sourceType: "file" as const, sourceId: String(row.id) }
    }));
    return [...documents, ...files];
  }

  private knowledgeFileFallbackContent(fileExtension: string | null, extractionStatus: string | null): string {
    const ext = fileExtension || "file";
    if (extractionStatus === "pending") {
      return `Uploaded file (.${ext}) — transcription is still in progress; mention it exists but do not invent its contents yet.`;
    }
    if (extractionStatus === "failed") {
      return `Uploaded file (.${ext}) — automatic transcription failed for this file; mention it exists but do not invent its contents.`;
    }
    if (extractionStatus === "unsupported") {
      return `Uploaded file (.${ext}) — transcription requires an OpenAI key allocated to this project (Workspace → AI Providers); mention it exists but do not invent its contents.`;
    }
    return `Uploaded file (.${ext}) — no extractable text is available for this file type; mention that it exists but do not invent its contents.`;
  }

  extractQuotedPhrases(message: string): string[] {
    const phrases = new Set<string>();
    for (const pattern of [/"([^"]{2,80})"/g, /'([^']{2,80})'/g]) {
      let match: RegExpExecArray | null;
      while ((match = pattern.exec(message))) {
        const value = match[1].trim();
        if (value) phrases.add(value);
      }
    }
    return Array.from(phrases);
  }

  // Neither knowledgeSnapshot (recency) nor rag retrieval (embeddings/full-text over document
  // content) can resolve a request that names a knowledge-base folder directly, e.g. "get details
  // from knowledge base 'EAD-11215' folder" — so when the message quotes a name or mentions a
  // Jira-key-shaped token, look it up by folder name and surface its documents/files explicitly.
  private async knowledgeFolderSnapshot(projectId: string, message: string, jiraKeys: string[]): Promise<Array<{ title: string; content: string; citation?: ZyraKnowledgeCitation }>> {
    const candidates = Array.from(new Set([...this.extractQuotedPhrases(message), ...jiraKeys])).slice(0, 5);
    if (!candidates.length) return [];
    const foldersRes = await this.db.query(
      `SELECT id, name FROM knowledge_folders WHERE project_id = $1 AND is_deleted = false AND name ILIKE ANY($2::text[]) LIMIT 5`,
      [projectId, candidates.map((value) => `%${value}%`)]
    ).catch(() => ({ rows: [] as Body[] }));
    if (!foldersRes.rows.length) return [];

    const folderIds = foldersRes.rows.map((row) => row.id);
    const folderNames = foldersRes.rows.map((row) => row.name).join(", ");
    const [docsRes, filesRes] = await Promise.all([
      this.db.query(
        `SELECT id, title, content_text FROM knowledge_documents WHERE folder_id = ANY($1::uuid[]) AND is_deleted = false AND (document_type != 'ai_memory' OR status = 'approved') ORDER BY updated_at DESC LIMIT 12`,
        [folderIds]
      ).catch(() => ({ rows: [] as Body[] })),
      this.db.query(
        `SELECT id, original_file_name, file_extension, extracted_text, extraction_status FROM knowledge_files WHERE folder_id = ANY($1::uuid[]) AND is_deleted = false ORDER BY updated_at DESC LIMIT 8`,
        [folderIds]
      ).catch(() => ({ rows: [] as Body[] }))
    ]);
    // A folder named in the message is an explicit choice, not a search hit — so the message picks
    // which passages of each item reach the model, rather than each item's first 1500 characters.
    // One focusOnQuery call for documents and files together (a single passage-ranking round trip).
    const extractedFiles = filesRes.rows.filter((row) => row.extracted_text);
    const focused = await this.ragRetrieval.focusOnQuery(
      [...docsRes.rows.map((row) => String(row.content_text || "")), ...extractedFiles.map((row) => String(row.extracted_text))],
      message
    );
    const focusedFileText = new Map(extractedFiles.map((row, i) => [row.id, focused[docsRes.rows.length + i]]));
    const documents = docsRes.rows.map((row, i) => ({
      title: row.title || "Knowledge base item",
      content: focused[i],
      citation: { sourceType: "document" as const, sourceId: String(row.id) }
    }));
    const files = filesRes.rows.map((row) => ({
      title: row.original_file_name || "Uploaded file",
      content: row.extracted_text ? String(focusedFileText.get(row.id) ?? "") : this.knowledgeFileFallbackContent(row.file_extension, row.extraction_status),
      citation: { sourceType: "file" as const, sourceId: String(row.id) }
    }));
    if (!documents.length && !files.length) {
      // A synthetic, id-less marker row — nothing to cite, so it deliberately carries no `citation`.
      return [{ title: `Knowledge base folder: ${folderNames}`, content: "This folder was found by name but currently has no documents or files in it." }];
    }
    return [{ title: `Knowledge base folder: ${folderNames}`, content: "" }, ...documents, ...files];
  }

  /** How many of the project's tickets a broad request is shown (see knowledgeTicketCatalogue). */
  private static readonly ZYRA_BROAD_TICKET_LIMIT = 25;
  /** Each catalogue ticket's share of the prompt — enough to judge relevance and draft from. */
  private static readonly ZYRA_BROAD_TICKET_CHARS = 600;

  // The project's synced tickets ("<KEY>: summary" documents, any provider) for a BROAD request —
  // one naming no ticket or folder whose search matched weakly or not at all. "Generate API test
  // cases for the main endpoints" shares almost no words with requirement tickets, so keyword search
  // found one ticket and every draft was written from it. The drafting call is shown the tickets
  // instead and judges which apply (zyraDynamicTaskPrompt already tells it to check each source).
  // Most recently updated first; each narrowed to its passage most relevant to the request.
  private async knowledgeTicketCatalogue(projectId: string, message: string): Promise<Array<{ title: string; content: string; citation: ZyraKnowledgeCitation }>> {
    const res = await this.db.query<{ id: string; title: string; content_text: string | null }>(
      `SELECT id, title, content_text
       FROM knowledge_documents
       WHERE project_id = $1 AND is_deleted = false AND (document_type != 'ai_memory' OR status = 'approved')
         AND title ~ '^[A-Za-z][A-Za-z0-9]*-[0-9]+\\s*:'
       ORDER BY updated_at DESC
       LIMIT $2`,
      [projectId, LegacyService.ZYRA_BROAD_TICKET_LIMIT]
    ).catch(() => ({ rows: [] as Array<{ id: string; title: string; content_text: string | null }> }));
    if (!res.rows.length) return [];
    const focused = await this.ragRetrieval.focusOnQuery(res.rows.map((row) => String(row.content_text || "")), message);
    const cap = LegacyService.ZYRA_BROAD_TICKET_CHARS;
    return res.rows.map((row, i) => {
      const text = String(focused[i] ?? "");
      return {
        title: row.title || "Knowledge base item",
        content: text.length > cap ? `${text.slice(0, cap)}...` : text,
        citation: { sourceType: "document" as const, sourceId: String(row.id) }
      };
    });
  }

  /** Broad: nothing named outright, and search found no confident match. */
  private static zyraIsBroadRequest(explicitCount: number, confidence: RagRetrievalConfidence): boolean {
    return explicitCount === 0 && confidence !== "strong";
  }

  /** How many tickets one request can name and have each read as its own source (see knowledgeTicketSnapshot). */
  private static readonly ZYRA_NAMED_TICKET_LIMIT = 20;

  // Tickets the message names by key ("generate API tests for QAB-241 and QAB-242"), read from the
  // documents the integration sync mirrors them into, titled "<KEY>: summary" (see
  // IntegrationSyncDocumentBuilder). resolveJiraIssueKeysDetailed only accepts keys of a mapped
  // *Jira* project, so a Linear or Notion ticket named outright was dropped before retrieval and
  // could only reach the prompt by winning a search slot — which, for more than a few, it could not.
  // A key with no synced document matches nothing; one per key, the most recently updated.
  private async knowledgeTicketSnapshot(projectId: string, message: string): Promise<Array<{ title: string; content: string; citation: ZyraKnowledgeCitation }>> {
    const keys = this.extractJiraIssueKeys(message).slice(0, LegacyService.ZYRA_NAMED_TICKET_LIMIT);
    if (!keys.length) return [];
    const res = await this.db.query<{ id: string; title: string; content_text: string | null }>(
      `SELECT DISTINCT ON (upper(trim(split_part(title, ':', 1)))) id, title, content_text
       FROM knowledge_documents
       WHERE project_id = $1 AND is_deleted = false AND (document_type != 'ai_memory' OR status = 'approved')
         AND upper(trim(split_part(title, ':', 1))) = ANY($2::text[])
       ORDER BY upper(trim(split_part(title, ':', 1))), updated_at DESC`,
      [projectId, keys]
    ).catch(() => ({ rows: [] as Array<{ id: string; title: string; content_text: string | null }> }));
    if (!res.rows.length) return [];
    // In the order the message named them, so the first ticket asked about is "KB 1".
    const rows = [...res.rows].sort((a, b) => keys.indexOf(a.title.split(":")[0].trim().toUpperCase()) - keys.indexOf(b.title.split(":")[0].trim().toUpperCase()));
    const focused = await this.ragRetrieval.focusOnQuery(rows.map((row) => String(row.content_text || "")), message);
    return rows.map((row, i) => ({
      title: row.title || "Knowledge base item",
      content: focused[i],
      citation: { sourceType: "document" as const, sourceId: String(row.id) }
    }));
  }

  private async existingTestcaseSnapshot(
    projectId: string,
    story: string,
    context: string
  ): Promise<Array<{ externalId: string; title: string; description: string; priority: string; status: string; stepsSummary: string; component: string }>> {
    const searchText = [story, context].join(" ").toLowerCase();
    const terms = Array.from(new Set(searchText.split(/[^a-z0-9]+/).filter((word) => word.length > 3))).slice(0, 8);

    // Test cases the request names by external id ("continue with PRO-TC-490") are fetched by that id
    // and listed first, with their full steps. The keyword/recency ranking below never looks at ids
    // (the "490" in one is even too short to be a search term), so in any project with more than 25
    // test cases the one the user named could be missing, and Zyra answered that it couldn't see its
    // steps. Anything id-shaped is tried; a Jira key or a typo simply matches no test case.
    const namedIds = Array.from(
      new Set(([story, context].join(" ").match(/\b[A-Za-z][A-Za-z0-9]*(?:-[A-Za-z0-9]+)*-\d+\b/g) || []).map((id) => id.toUpperCase()))
    ).slice(0, LegacyService.ZYRA_NAMED_TESTCASE_LIMIT);
    const named = namedIds.length
      ? (await this.db.query(
        `SELECT external_id, title, description, priority, status, steps, component
           FROM testcases
           WHERE project_id = $1 AND deleted_at IS NULL AND status <> 'Archived' AND upper(external_id) = ANY($2::text[])
           ORDER BY updated_at DESC`,
        [projectId, namedIds]
      )).rows
      : [];

    const values: any[] = [projectId, named.map((row) => String(row.external_id))];
    let orderBy = "updated_at DESC";
    if (terms.length) {
      values.push(terms.map((term) => `%${term}%`));
      orderBy = `CASE WHEN lower(title) LIKE ANY($3::text[]) OR lower(coalesce(description, '')) LIKE ANY($3::text[]) THEN 0 ELSE 1 END, updated_at DESC`;
    }
    // Every live test case in the project, however many: Zyra uses this list to avoid duplicating
    // coverage, and a cap meant it regenerated whatever sat outside the top rows. Only the best
    // ZYRA_DETAILED_TESTCASES by relevance carry their description and steps (the SQL leaves the rest
    // NULL, so the wide columns are never read for them); the others are id/title/priority/status lines.
    const res = await this.db.query(
      `SELECT external_id, title, priority, status, component,
              CASE WHEN rn <= ${LegacyService.ZYRA_DETAILED_TESTCASES} THEN description END AS description,
              CASE WHEN rn <= ${LegacyService.ZYRA_DETAILED_TESTCASES} THEN steps END AS steps
       FROM (
         SELECT *, row_number() OVER (ORDER BY ${orderBy}) AS rn
         FROM testcases
         WHERE project_id = $1 AND deleted_at IS NULL AND status <> 'Archived' AND NOT (coalesce(external_id, '') = ANY($2::text[]))
       ) ranked
       ORDER BY rn`,
      values
    );
    // A named case gets far more room than a listed one: it is the one the user is asking about, so
    // cutting its steps mid-list would leave Zyra rewriting a test case it can only partly see.
    const snapshot = (row: Body, isNamed: boolean) => ({
      externalId: row.external_id || "",
      title: String(row.title || "Untitled testcase").slice(0, 240),
      description: String(row.description || "").slice(0, isNamed ? 4000 : 500),
      priority: String(row.priority || TESTCASE_PRIORITY_NOT_SET),
      status: String(row.status || "Draft"),
      // safeSteps(), not normalizeJsonArray() — same reasoning as exportTestcases: `row.steps` may
      // be a JSON-encoded string, not a genuine array.
      stepsSummary: JSON.stringify(this.safeSteps(row.steps)).slice(0, isNamed ? 12000 : 800),
      // Fed back into zyraStaticSourcePrompt so Zyra can reuse an existing component name for a new
      // draft instead of inventing a similarly-named variant (see zyraSystemPrompt's component
      // instruction) — an empty string, same as every other blank field here, when unset.
      component: String(row.component || "").slice(0, 255)
    });
    return [...named.map((row) => snapshot(row, true)), ...res.rows.map((row) => snapshot(row, false))];
  }

  /**
   * The provider and model a task-board (re)generation calls. Always the allocated key's provider: the
   * request is signed with that key, so any other provider id sends it to the wrong API. The row's own
   * `provider` is only a record of what ran before — and for an archive-sweep row it is the marker
   * "zyra_archive_sweep", which resolves to the OpenAI wire, so an Anthropic key was sent to OpenAI and
   * the failure read "Incorrect API key … platform.openai.com". The row's model is reused only when it
   * belongs to that same provider.
   */
  static zyraTaskProviderAndModel(
    row: Body,
    allocation: { provider?: unknown; default_model?: unknown }
  ): { provider: string; model: string } {
    const provider = String(allocation.provider || "openai").toLowerCase();
    const sameProvider = String(row.provider || "").toLowerCase() === provider;
    return { provider, model: normalizeProviderModel(provider, (sameProvider && row.model) || allocation.default_model) };
  }

  /** Existing test cases that keep their description and steps in the snapshot; the rest are listed by title. */
  private static readonly ZYRA_DETAILED_TESTCASES = 25;

  /** How many test cases one request can name by id and get in full (see existingTestcaseSnapshot). */
  private static readonly ZYRA_NAMED_TESTCASE_LIMIT = 10;

  // Words that carry no selectivity in a QA request — "generate test cases covering the login flow"
  // is only really about "login". Without stripping these, term matching against tickets or
  // testcases matches almost everything and the relevance ordering becomes noise.
  // Held as STEMS and matched against suffix-stripped candidates, so "cover", "covers", "covering"
  // and "coverage" all collapse to one entry. Enumerating inflections by hand is what made the old
  // intent regexes wrong ("generate" matched, "generating" did not) — not repeating it here.
  private static readonly ZYRA_STOPWORD_STEMS = new Set([
    "test", "testcase", "case", "generat", "creat", "writ", "draft", "pleas", "cover", "coverag",
    "scenario", "suite", "flow", "verif", "validat", "check", "should", "would", "could", "about",
    "with", "from", "into", "need", "want", "make", "give", "show", "list", "them", "this", "that",
    "these", "those", "there", "their", "have", "been", "will", "more", "some", "also", "use",
    "using", "base"
  ]);

  private isZyraStopword(word: string): boolean {
    if (LegacyService.ZYRA_STOPWORD_STEMS.has(word)) return true;
    for (const suffix of ["ing", "age", "ed", "es", "s", "e", "y"]) {
      if (word.length > suffix.length + 2 && word.endsWith(suffix)) {
        if (LegacyService.ZYRA_STOPWORD_STEMS.has(word.slice(0, -suffix.length))) return true;
      }
    }
    return false;
  }

  private zyraSearchTerms(text: string, limit = 8): string[] {
    const words = String(text || "").toLowerCase().split(/[^a-z0-9]+/);
    const terms = words.filter((word) => word.length > 3 && !this.isZyraStopword(word));
    return Array.from(new Set(terms)).slice(0, limit);
  }

  // Relevance-matched bugs for generation context — TestPilot's own internal bug tracker (separate
  // from Jira), not read by Zyra at all before this. Modeled directly on relevantJiraSnapshot
  // below: same term-matching helper, same "relevance is required, not padded" principle — an
  // unrelated bug in the citation list is worse than no bug.
  private static isTrivialZyraMessage(message: string): boolean {
    const trimmed = message.trim().toLowerCase();
    if (!trimmed) return true;
    return /^(hi|hello|halo|hai|hey|pagi|siang|sore|malam|thanks|thank you|terima kasih|makasih|ok|oke|okay|yes|ya|no|tidak|sip|mantap)[!.?,\s]*$/i.test(trimmed);
  }

  private static wantsManualRequirements(message: string): boolean {
    if (LegacyService.isTrivialZyraMessage(message)) return false;
    return /\b(req(?:uirement)?s?|req-[a-z0-9-]+|coverage|cakupan|modul|module|create|buat|buatkan|generate|bikin|audit|review|gap|missing|test\s*cases?)\b/i.test(message);
  }

  private static wantsCycleSummary(message: string): boolean {
    if (LegacyService.isTrivialZyraMessage(message)) return false;
    return /\b(run|runs|cycle|cycles|fail(?:ed|ing|ure)?|gagal|pass(?:ed)?|lulus|blocked|regression|regresi|status|hasil|summary|ringkasan|laporan|report|release|rilis)\b/i.test(message);
  }

  private static wantsReleaseOrChecklist(message: string): boolean {
    if (LegacyService.isTrivialZyraMessage(message)) return false;
    return /\b(release|rilis|ready|readiness|siap|checklist|dokumen|document|doc|sign[\s-]?off|go[\s-]?live|deploy)\b/i.test(message);
  }

  private static wantsBugContext(message: string): boolean {
    if (LegacyService.isTrivialZyraMessage(message)) return false;
    return /\b(bug|bugs|defect|defects|issue|error|errors|crash|broken|rusak|gagal|fail(?:ed|ing|ure)?|triage|severity|bug-\d+)\b/i.test(message);
  }

  private static wantsAutomationContext(message: string): boolean {
    if (LegacyService.isTrivialZyraMessage(message)) return false;
    return /\b(playwright|script|scripts|automasi|automation|generate_script|run_script|chromium|firefox|webkit|e2e|selector|locator)\b/i.test(message);
  }

  private static wantsPerformanceContext(message: string): boolean {
    if (LegacyService.isTrivialZyraMessage(message)) return false;
    return /\b(k6|perf(?:ormance)?|load\s*test|stress\s*test|spike|soak|rps|p95|latency|vu|vus|throughput)\b/i.test(message);
  }

  private async manualRequirementsSnapshot(
    projectId: string,
    message: string,
    charBudget = 1800,
    limit = 8
  ): Promise<string> {
    if (!LegacyService.wantsManualRequirements(message)) return "";
    const explicitKey = /REQ-(?:MANUAL-)?\d+/i.exec(message)?.[0] ?? null;
    const terms = this.zyraSearchTerms(message);
    let rows: Body[] = [];
    if (explicitKey) {
      const res = await this.db.query(
        `SELECT mr.req_key, mr.title, mr.module, mr.priority, mr.status, mr.description,
                (SELECT COUNT(*)::int FROM testcase_manual_requirements tmr WHERE tmr.requirement_id = mr.id) AS linked_count
         FROM manual_requirements mr
         WHERE mr.project_id = $1 AND mr.deleted_at IS NULL AND lower(mr.req_key) = lower($2)
         LIMIT 1`,
        [projectId, explicitKey]
      ).catch(() => ({ rows: [] as Body[] }));
      rows = res.rows;
    }
    if (!rows.length && terms.length) {
      const res = await this.db.query(
        `SELECT mr.req_key, mr.title, mr.module, mr.priority, mr.status, mr.description,
                (SELECT COUNT(*)::int FROM testcase_manual_requirements tmr WHERE tmr.requirement_id = mr.id) AS linked_count
         FROM manual_requirements mr
         WHERE mr.project_id = $1 AND mr.deleted_at IS NULL
           AND (lower(mr.req_key) LIKE ANY($2::text[]) OR lower(mr.title) LIKE ANY($2::text[]) OR lower(mr.module) LIKE ANY($2::text[]) OR lower(mr.description) LIKE ANY($2::text[]))
         ORDER BY CASE WHEN lower(mr.title) LIKE ANY($2::text[]) THEN 0 ELSE 1 END, linked_count ASC, mr.updated_at DESC
         LIMIT $3`,
        [projectId, terms.map((term) => `%${term}%`), limit]
      ).catch(() => ({ rows: [] as Body[] }));
      rows = res.rows;
    }
    if (!rows.length) {
      const res = await this.db.query(
        `SELECT mr.req_key, mr.title, mr.module, mr.priority, mr.status, mr.description,
                (SELECT COUNT(*)::int FROM testcase_manual_requirements tmr WHERE tmr.requirement_id = mr.id) AS linked_count
         FROM manual_requirements mr
         WHERE mr.project_id = $1 AND mr.deleted_at IS NULL
         ORDER BY linked_count ASC, mr.created_at ASC
         LIMIT $2`,
        [projectId, limit]
      ).catch(() => ({ rows: [] as Body[] }));
      rows = res.rows;
    }
    if (!rows.length) return "";
    const parts: string[] = [];
    let used = 0;
    for (const r of rows) {
      const head = `${r.req_key} | ${String(r.title || "").slice(0, 140)} | ${r.module || "-"} | ${r.priority || "Medium"} | ${r.status || "Approved"} | Linked TCs: ${Number(r.linked_count ?? 0)}`;
      const descLimit = explicitKey ? 600 : 140;
      const desc = String(r.description || "").replace(/\s+/g, " ").trim().slice(0, descLimit);
      const line = desc ? `${head}\n  ${desc}` : head;
      if (used + line.length + 1 > charBudget && parts.length > 0) break;
      parts.push(line);
      used += line.length + 1;
    }
    return parts.join("\n").slice(0, charBudget);
  }

  private async qaAssessmentSnapshot(projectId: string, message: string, charBudget = 600): Promise<string> {
    if (LegacyService.isTrivialZyraMessage(message)) return "";
    const res = await this.db.query(
      `SELECT data FROM project_qa_assessments WHERE project_id = $1 LIMIT 1`,
      [projectId]
    ).catch(() => ({ rows: [] as Body[] }));
    const data = res.rows[0]?.data;
    if (!data || typeof data !== "object") return "";
    const fields: string[] = [];
    if (data.picQa) fields.push(`PIC QA: ${String(data.picQa).slice(0, 80)}`);
    if (data.finalRiskLevel) fields.push(`Risk: ${String(data.finalRiskLevel).slice(0, 40)}`);
    if (Array.isArray(data.impactAreas) && data.impactAreas.length) {
      fields.push(`Impact: ${data.impactAreas.map((v: unknown) => String(v)).slice(0, 6).join(", ")}`);
    }
    if (data.scopeSummary) fields.push(`Scope: ${String(data.scopeSummary).replace(/\s+/g, " ").slice(0, 180)}`);
    if (data.testingEnvironment) fields.push(`Env: ${String(data.testingEnvironment).slice(0, 80)}`);
    if (data.notes) fields.push(`Notes: ${String(data.notes).replace(/\s+/g, " ").slice(0, 140)}`);
    return fields.join(" | ").slice(0, charBudget);
  }

  private async releaseAndChecklistSnapshot(projectId: string, message: string, charBudget = 600): Promise<string> {
    if (!LegacyService.wantsReleaseOrChecklist(message)) return "";
    const [relRes, docRes] = await Promise.all([
      this.db.query(`SELECT data FROM project_release_readiness WHERE project_id = $1 LIMIT 1`, [projectId]).catch(() => ({ rows: [] as Body[] })),
      this.db.query(
        `SELECT doc_name, status, is_mandatory
         FROM project_document_checklists
         WHERE project_id = $1 AND deleted_at IS NULL
         ORDER BY is_mandatory DESC, position ASC, created_at ASC
         LIMIT 30`,
        [projectId]
      ).catch(() => ({ rows: [] as Body[] }))
    ]);
    const lines: string[] = [];
    const rel = relRes.rows[0]?.data;
    if (rel && typeof rel === "object") {
      const rParts: string[] = [];
      if (rel.decision || rel.status || rel.releaseStatus) rParts.push(`Status: ${String(rel.decision || rel.status || rel.releaseStatus).slice(0, 40)}`);
      if (rel.targetRelease || rel.version) rParts.push(`Target: ${String(rel.targetRelease || rel.version).slice(0, 60)}`);
      if (rel.summary || rel.notes) rParts.push(`Note: ${String(rel.summary || rel.notes).replace(/\s+/g, " ").slice(0, 140)}`);
      if (rParts.length) lines.push(`Release: ${rParts.join(" | ")}`);
    }
    if (docRes.rows.length) {
      const counts = new Map<string, number>();
      const pendingMandatory: string[] = [];
      for (const row of docRes.rows) {
        const st = String(row.status || "Pending");
        counts.set(st, (counts.get(st) ?? 0) + 1);
        if (row.is_mandatory && !/^(done|approved|complete|completed|ready)$/i.test(st) && pendingMandatory.length < 5) {
          pendingMandatory.push(String(row.doc_name || "").slice(0, 60));
        }
      }
      const statStr = Array.from(counts.entries()).map(([k, v]) => `${k}: ${v}`).join(", ");
      lines.push(`Documents (${docRes.rows.length}): ${statStr}`);
      if (pendingMandatory.length) {
        lines.push(`Pending mandatory: ${pendingMandatory.join(", ")}`);
      }
    }
    return lines.join("\n").slice(0, charBudget);
  }

  private async bugsSnapshot(
    projectId: string,
    message: string,
    limit = 8
  ): Promise<Array<{ id: string; title: string; description: string; status: string; priority: string }>> {
    const terms = this.zyraSearchTerms(message);
    if (!terms.length) return [];
    const res = await this.db.query(
      `SELECT id, title, description, status, priority
       FROM bugs
       WHERE project_id = $1 AND deleted_at IS NULL
         AND (lower(title) LIKE ANY($2::text[]) OR lower(coalesce(description, '')) LIKE ANY($2::text[]))
       ORDER BY CASE WHEN lower(title) LIKE ANY($2::text[]) THEN 0 ELSE 1 END, updated_at DESC
       LIMIT $3`,
      [projectId, terms.map((term) => `%${term}%`), limit]
    ).catch(() => ({ rows: [] as Body[] }));
    return res.rows.map((row) => ({
      id: String(row.id || ""),
      title: String(row.title || "Untitled bug").slice(0, 512),
      description: String(row.description || "").slice(0, 400),
      status: String(row.status || "Open"),
      priority: String(row.priority || "")
    })).filter((item) => item.id);
  }

  // Jira context for generation. jiraSnapshot only ever returns tickets whose keys were typed into
  // the message, which meant "generate test cases for the login flow" read ZERO tickets even with
  // Jira connected and every ticket synced — Zyra depended entirely on the Jira mirror happening to
  // surface through knowledge-base retrieval. This adds the deliberate step: explicit keys first
  // (with jiraSnapshot's live-API fallback), then the most relevant synced tickets to fill up to
  // `limit`. Relevance is required, not padded — an unrelated ticket is worse than no ticket.
  private async relevantJiraSnapshot(
    projectId: string,
    message: string,
    mentionedKeys: string[],
    limit = 8
  ): Promise<Array<{ key: string; summary: string; description: string }>> {
    const explicit = mentionedKeys.length ? await this.jiraSnapshot(projectId, mentionedKeys) : [];
    if (explicit.length >= limit) return explicit.slice(0, limit);
    const terms = this.zyraSearchTerms(message);
    if (!terms.length) return explicit;
    const res = await this.db.query(
      `SELECT jira_issue_key, summary, description
       FROM jira_tickets
       WHERE project_id = $1
         AND (lower(summary) LIKE ANY($2::text[])
              OR lower(coalesce(description, '')) LIKE ANY($2::text[])
              OR lower(coalesce(labels, '')) LIKE ANY($2::text[]))
       ORDER BY CASE WHEN lower(summary) LIKE ANY($2::text[]) THEN 0 ELSE 1 END,
                jira_updated_at DESC NULLS LAST
       LIMIT $3`,
      [projectId, terms.map((term) => `%${term}%`), limit]
    ).catch(() => ({ rows: [] as Body[] }));
    const seen = new Set(explicit.map((item) => item.key));
    const matched = res.rows
      .map((row) => ({
        key: String(row.jira_issue_key || ""),
        summary: String(row.summary || ""),
        description: String(row.description || "").slice(0, 4000)
      }))
      .filter((item) => item.key && !seen.has(item.key));
    return [...explicit, ...matched].slice(0, limit);
  }

  // Jira tickets are mirrored into the knowledge base by the integration sync, titled "KEY: summary"
  // (see IntegrationSyncDocumentBuilder). Counting them makes the "sources read" line in a reply
  // honest: reporting "0 Jira ticket(s)" while a dozen retrieved knowledge items were Jira tickets
  // reads as "Jira is not connected", which is the wrong conclusion.
  // Per-source ceiling for carried context — the same 8 relevantJiraSnapshot/bugsSnapshot already
  // cap a single turn at, so carrying never makes a prompt larger than one turn's own lookup could.
  private static readonly ZYRA_TURN_SOURCE_LIMIT = 8;
  private static readonly ZYRA_CONFIDENCE_RANK: Record<RagRetrievalConfidence, number> = { none: 0, weak: 1, strong: 2 };

  // The context the most recent assistant turn in this session resolved (see ZyraTurnContextRefs).
  // Plan progress messages and rows written before V127 carry none and are skipped, so a follow-up
  // sent while a plan is posting batches still continues the turn that started the plan. Fail-open:
  // an unreadable row means "nothing to carry", never a failed turn.
  private async zyraPriorTurnContextRefs(projectId: string, sessionId: string): Promise<ZyraTurnContextRefs | null> {
    const res = await this.db.query(
      `SELECT context_refs FROM zyra_chat_messages
       WHERE session_id = $1 AND project_id = $2 AND role = 'assistant' AND context_refs IS NOT NULL
       ORDER BY created_at DESC
       LIMIT 1`,
      [sessionId, projectId]
    ).catch(() => ({ rows: [] as Body[] }));
    return LegacyService.normalizeZyraContextRefs(res.rows[0]?.context_refs);
  }

  // Stored refs are re-validated on the way back in rather than trusted: JSONB written by an older
  // build, or a plan's active_plan copy, may be partial.
  private static normalizeZyraContextRefs(raw: unknown): ZyraTurnContextRefs | null {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    const value = raw as Body;
    const limit = LegacyService.ZYRA_TURN_SOURCE_LIMIT;
    const ids = (list: unknown) => Array.from(new Set(normalizeJsonArray(list).map((item) => String(item ?? "").trim()).filter(Boolean))).slice(0, limit);
    const knowledge = normalizeJsonArray(value.knowledge)
      .map((item) => ({ sourceType: (item as Body)?.sourceType, sourceId: String((item as Body)?.sourceId ?? "").trim() }))
      .filter((item): item is ZyraKnowledgeCitation => (item.sourceType === "document" || item.sourceType === "file") && Boolean(item.sourceId))
      .slice(0, limit);
    const confidence = String(value.knowledgeConfidence || "");
    return {
      jiraIssueKeys: ids(value.jiraIssueKeys),
      jiraKeys: ids(value.jiraKeys),
      knowledge,
      knowledgeConfidence: confidence === "strong" || confidence === "weak" ? confidence : "none",
      bugIds: ids(value.bugIds)
    };
  }

  // `sources.knowledge` must already exclude the recency fallback — see ZyraTurnContextRefs.knowledge.
  private static zyraContextRefsFor(sources: ZyraTurnSources): ZyraTurnContextRefs {
    return {
      jiraIssueKeys: sources.jiraIssueKeys,
      jiraKeys: sources.jira.map((ticket) => ticket.key).filter(Boolean),
      knowledge: sources.knowledge.map((item) => item.citation).filter((citation): citation is ZyraKnowledgeCitation => Boolean(citation?.sourceId)),
      knowledgeConfidence: sources.knowledgeConfidence,
      bugIds: sources.bugs.map((bug) => bug.id).filter(Boolean)
    };
  }

  // Re-fetches carried refs by id, scoped to this project — a ref that no longer resolves (deleted
  // document, archived bug, ticket gone from the sync cache) simply drops out. Knowledge and bugs
  // honour the same knowledge-base capability gate as the turn's own lookups.
  private async zyraResolveContextRefs(projectId: string, refs: ZyraTurnContextRefs | null, kbEnabled: boolean): Promise<ZyraTurnSources> {
    if (!refs) return { jiraIssueKeys: [], jira: [], knowledge: [], knowledgeConfidence: "none", bugs: [] };
    const [jira, knowledge, bugs] = await Promise.all([
      this.jiraSnapshot(projectId, refs.jiraKeys),
      kbEnabled ? this.zyraKnowledgeByCitations(projectId, refs.knowledge) : Promise.resolve([]),
      kbEnabled ? this.zyraBugsByIds(projectId, refs.bugIds) : Promise.resolve([])
    ]);
    return {
      jiraIssueKeys: refs.jiraIssueKeys,
      jira: jira.map((ticket) => ({ key: ticket.key, summary: ticket.summary, description: ticket.description })),
      knowledge,
      knowledgeConfidence: knowledge.length ? refs.knowledgeConfidence : "none",
      bugs
    };
  }

  // Same row filter and content shape as knowledgeSnapshot, addressed by id and returned in the
  // order the citations were stored.
  private async zyraKnowledgeByCitations(projectId: string, citations: ZyraKnowledgeCitation[]): Promise<Array<{ title: string; content: string; citation: ZyraKnowledgeCitation }>> {
    const docIds = citations.filter((c) => c.sourceType === "document").map((c) => c.sourceId);
    const fileIds = citations.filter((c) => c.sourceType === "file").map((c) => c.sourceId);
    if (!docIds.length && !fileIds.length) return [];
    const empty = { rows: [] as Body[] };
    const [docs, files] = await Promise.all([
      docIds.length
        ? this.db.query(
          `SELECT id, title, content_text FROM knowledge_documents
             WHERE project_id = $1 AND id::text = ANY($2::text[]) AND is_deleted = false
               AND (document_type != 'ai_memory' OR status = 'approved')`,
          [projectId, docIds]
        ).catch(() => empty)
        : empty,
      fileIds.length
        ? this.db.query(
          `SELECT id, original_file_name, file_extension, extracted_text, extraction_status FROM knowledge_files
             WHERE project_id = $1 AND id::text = ANY($2::text[]) AND is_deleted = false`,
          [projectId, fileIds]
        ).catch(() => empty)
        : empty
    ]);
    const byRef = new Map<string, { title: string; content: string; citation: ZyraKnowledgeCitation }>();
    for (const row of docs.rows) {
      byRef.set(`document:${row.id}`, {
        title: row.title || "Knowledge base item",
        content: String(row.content_text || "").slice(0, 1500),
        citation: { sourceType: "document", sourceId: String(row.id) }
      });
    }
    for (const row of files.rows) {
      byRef.set(`file:${row.id}`, {
        title: row.original_file_name || "Uploaded file",
        content: row.extracted_text ? String(row.extracted_text).slice(0, 1500) : this.knowledgeFileFallbackContent(row.file_extension, row.extraction_status),
        citation: { sourceType: "file", sourceId: String(row.id) }
      });
    }
    return citations.map((c) => byRef.get(`${c.sourceType}:${c.sourceId}`)).filter((item): item is NonNullable<typeof item> => Boolean(item));
  }

  // Same columns and shape as bugsSnapshot, addressed by id.
  private async zyraBugsByIds(projectId: string, ids: string[]): Promise<NonNullable<ZyraGenerationInput["bugs"]>> {
    if (!ids.length) return [];
    const res = await this.db.query(
      `SELECT id, title, description, status, priority
       FROM bugs
       WHERE project_id = $1 AND deleted_at IS NULL AND id::text = ANY($2::text[])`,
      [projectId, ids]
    ).catch(() => ({ rows: [] as Body[] }));
    const byId = new Map(res.rows.map((row) => [String(row.id), {
      id: String(row.id || ""),
      title: String(row.title || "Untitled bug").slice(0, 512),
      description: String(row.description || "").slice(0, 2000),
      status: String(row.status || "Open"),
      priority: String(row.priority || "")
    }]));
    return ids.map((id) => byId.get(id)).filter((item): item is NonNullable<typeof item> => Boolean(item));
  }

  /**
   * Combines what this turn's own message resolved with what the previous turn resolved, so a
   * follow-up keeps the subject it is following up on. Pure — unit-tested directly.
   *
   * Own sources always come first and are never displaced: carried context only fills remaining room
   * up to the per-source limit, so a message that names a new subject leads with that subject and
   * earlier ones age out as new turns fill the cap. The one exception is knowledge, where order is by
   * confidence — a follow-up's own RAG hits are typically weak noise ("yes" matches nothing), and
   * must not outrank the documents the conversation was actually about. With nothing carried, the
   * result is exactly `own`.
   */
  private static mergeZyraTurnSources(own: ZyraTurnSources, carried: ZyraTurnSources): ZyraTurnSources {
    const limit = LegacyService.ZYRA_TURN_SOURCE_LIMIT;
    const appendNew = <T>(first: T[], second: T[], keyOf: (item: T) => string, cap: number): T[] => {
      const seen = new Set(first.map(keyOf));
      const extra: T[] = [];
      for (const item of second) {
        const key = keyOf(item);
        if (!key || seen.has(key)) continue;
        seen.add(key);
        extra.push(item);
      }
      return [...first, ...extra].slice(0, Math.max(first.length, cap));
    };
    const knowledgeKey = (item: { title: string; citation?: ZyraKnowledgeCitation }) =>
      item.citation?.sourceId ? `${item.citation.sourceType}:${item.citation.sourceId}` : item.title;
    const ownKnowledgeKeys = new Set(own.knowledge.map(knowledgeKey));
    const carriedKnowledge = carried.knowledge.filter((item) => !ownKnowledgeKeys.has(knowledgeKey(item)));
    const rank = LegacyService.ZYRA_CONFIDENCE_RANK;
    const carriedOutranks = rank[carried.knowledgeConfidence] > rank[own.knowledgeConfidence];
    const knowledge = carriedKnowledge.length
      ? (carriedOutranks ? [...carriedKnowledge, ...own.knowledge] : [...own.knowledge, ...carriedKnowledge])
      : own.knowledge;
    return {
      jiraIssueKeys: appendNew(own.jiraIssueKeys, carried.jiraIssueKeys, (key) => key, limit),
      jira: appendNew(own.jira, carried.jira, (ticket) => ticket.key, limit),
      knowledge,
      knowledgeConfidence: carriedKnowledge.length && carriedOutranks ? carried.knowledgeConfidence : own.knowledgeConfidence,
      bugs: appendNew(own.bugs, carried.bugs, (bug) => bug.id, limit)
    };
  }

  private countZyraJiraSourcedKnowledge(knowledge: Array<{ title: string }>): number {
    return knowledge.filter((item) => /^[A-Z][A-Z0-9]+-\d+\s*:/.test(String(item.title || "").trim())).length;
  }

  // Return shape includes `status` — already fetched and persisted to jira_tickets.status on
  // every upsert below, this just also surfaces it to the caller instead of writing it and never
  // reading it back (ZYRA_BINDING_REPORT.md §2: "status is captured but not returned"). Additive
  // only — no new Jira call, no new column, no behavior change for existing callers that only
  // read key/summary/description.
  private async jiraSnapshot(projectId: string, keys: string[]): Promise<Array<{ key: string; summary: string; description: string; status: string }>> {
    const selectedKeys = Array.from(new Set(keys.map((key) => key.trim()).filter(Boolean)));
    if (!selectedKeys.length) return [];
    const res = await this.db.query(
      `SELECT jira_issue_key, summary, description, status FROM jira_tickets
       WHERE project_id = $1 AND jira_issue_key = ANY($2::text[])`,
      [projectId, selectedKeys]
    ).catch(() => ({ rows: [] as any[] }));
    const byKey = new Map<string, { key: string; summary: string; description: string; status: string }>(
      res.rows.map((row) => [
        String(row.jira_issue_key),
        {
          key: String(row.jira_issue_key),
          summary: String(row.summary || ""),
          description: String(row.description || ""),
          status: String(row.status || "")
        }
      ])
    );

    const missingKeys = selectedKeys.filter((key) => !byKey.has(key));
    let jiraConnected = true;
    if (missingKeys.length) {
      const connection = await this.getJiraConnection(projectId, true).catch(() => null);
      jiraConnected = Boolean(connection);
      if (connection) {
        const { baseUrl, headers } = this.jiraBaseUrlAndAuth(connection);
        // Fetched concurrently rather than one key at a time — each key is an independent Jira
        // HTTP round trip plus its own upsert, so N sequential round trips were paying N times the
        // latency of a single one for no benefit; byKey.set is safe here since Node's event loop
        // never interleaves the synchronous portions of these callbacks.
        await Promise.all(missingKeys.map(async (key) => {
          const issue = await this.jiraFetch<Body>(
            `${baseUrl}/rest/api/3/issue/${encodeURIComponent(key)}?fields=summary,description,issuetype,status,priority,assignee,reporter,labels,created,updated`,
            { headers }
          ).catch(() => null);
          if (!issue) return;
          const fields = (issue.fields || {}) as Body;
          const summary = String(fields.summary || "");
          const description = jiraDescriptionToText(fields.description);
          const status = String(fields.status?.name || "");
          byKey.set(key, { key, summary, description, status });
          await this.db.query(
            `INSERT INTO jira_tickets (
               project_id, jira_connection_id, jira_issue_id, jira_issue_key, summary, description,
               issue_type, status, priority, assignee, reporter, labels, jira_created_at, jira_updated_at, jira_url, synced_at
             )
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,now())
             ON CONFLICT (jira_connection_id, jira_issue_id, project_id) DO UPDATE SET
               jira_issue_key = EXCLUDED.jira_issue_key,
               summary = EXCLUDED.summary,
               description = EXCLUDED.description,
               issue_type = EXCLUDED.issue_type,
               status = EXCLUDED.status,
               priority = EXCLUDED.priority,
               assignee = EXCLUDED.assignee,
               reporter = EXCLUDED.reporter,
               labels = EXCLUDED.labels,
               jira_created_at = EXCLUDED.jira_created_at,
               jira_updated_at = EXCLUDED.jira_updated_at,
               jira_url = EXCLUDED.jira_url,
               synced_at = now()`,
            [
              projectId,
              connection.id,
              String(issue.id || key),
              String(issue.key || key),
              summary,
              description,
              String(fields.issuetype?.name || ""),
              status,
              String(fields.priority?.name || ""),
              String(fields.assignee?.displayName || ""),
              String(fields.reporter?.displayName || ""),
              normalizeJsonArray(fields.labels).join(", "),
              fields.created || null,
              fields.updated || null,
              `${connection.site_url}/browse/${issue.key || key}`
            ]
          ).catch(() => undefined);
        }));
      }
    }

    return selectedKeys.map((key) => byKey.get(key) || {
      key,
      summary: "Selected Jira ticket",
      description: jiraConnected
        ? "This key was not found in the local Jira cache or via the live Jira API — it may not exist, or may belong to a project this Jira connection cannot access."
        : "Jira is not connected for this project, so this key could not be looked up. Tell the user Jira isn't connected (Project Settings → Integrations → Jira) rather than implying the ticket itself is missing.",
      // Unknown, not "no status" — the key itself couldn't be resolved, so there's nothing to
      // report a status for. Distinct from a real empty string on a resolved ticket with no
      // status field set (rare, but not the same case).
      status: ""
    });
  }

  // Only reads the linear_tickets sync cache, unlike jiraSnapshot's live-API fallback for missing
  // keys — the Requirements page only ever selects keys it just listed from that same cache, so a
  // cache miss here would mean the ticket was deleted/unsynced, not "not synced yet".
  //
  // Return shape includes `status`, same as jiraSnapshot above — already persisted to
  // linear_tickets.status by the sync pipeline (src/integration-sync/), just not previously read
  // back here. Additive only, no new Linear call.
  private async linearSnapshot(projectId: string, keys: string[]): Promise<Array<{ key: string; summary: string; description: string; status: string }>> {
    const selectedKeys = Array.from(new Set(keys.map((key) => key.trim()).filter(Boolean)));
    if (!selectedKeys.length) return [];
    const res = await this.db.query(
      `SELECT linear_issue_key, summary, description, status FROM linear_tickets
       WHERE project_id = $1 AND linear_issue_key = ANY($2::text[])`,
      [projectId, selectedKeys]
    ).catch(() => ({ rows: [] as any[] }));
    const byKey = new Map<string, { key: string; summary: string; description: string; status: string }>(
      res.rows.map((row) => [
        String(row.linear_issue_key),
        {
          key: String(row.linear_issue_key),
          summary: String(row.summary || ""),
          description: String(row.description || ""),
          status: String(row.status || "")
        }
      ])
    );
    return selectedKeys.map((key) => byKey.get(key) || {
      key,
      summary: "Selected Linear ticket",
      description: "Ticket details were not available from the local cache, but the selected key was included for Zyra context.",
      status: ""
    });
  }

  /**
   * Archive-sweep sub-task B. Live (never the jira_tickets/linear_tickets nightly-sync cache) lookup
   * of one linked issue's normalized done/not-done category, for one test case at a time.
   *
   * Why live, not the cache: the earlier investigation (ZYRA_IMPLEMENTATION_LOG.md) found the cache
   * misses 36% of Jira-linked and 99% of Linear-linked test cases today — most linked test cases
   * live in projects the nightly sync never targets (no mapping, or a disabled one). A sweep built
   * on the cache would silently skip almost everything it exists to check.
   *
   * Why a single-issue shape, not a batch: this sub-task's brief is answering the question for one
   * test case. It IS batch-friendly where that was free — see the per-provider notes below — but
   * actually batching (grouping ~320 test cases by project, deciding page sizes, bounding concurrency
   * across a whole sweep run) is sub-task C's job once it exists to group against; building that
   * orchestration against no caller yet would be guessing at its shape.
   *
   * Jira: `fields=status` on the single-issue GET already returns `status.statusCategory.key`
   * nested in the same response — Jira Cloud always embeds statusCategory on the status field,
   * it isn't a separate opt-in param. So this reuses jiraFetch/getJiraConnection/jiraBaseUrlAndAuth
   * exactly as jiraSnapshot's live-fetch fallback does, just requesting one lighter field list (no
   * summary/description/etc — this function only ever needs to answer done-or-not).
   * *For sub-task C*: Jira genuinely supports batching this — `jiraSearchIssues` (line ~9550) already
   * proves the shape (`POST /rest/api/3/search/jql`, `escapeJql`-escaped `key in (...)` clause, up to
   * JIRA_PAGE_SIZE keys per call, `fields: ["status"]`). A real sweep should very likely batch Jira
   * lookups that way instead of calling this function 244 times — flagged, not built, here.
   *
   * Linear: no equivalent proven batch-by-key call exists in this codebase. `linear_tickets` is only
   * ever populated by paging an entire team/project (fetchLinearTickets), never by a key-list query,
   * and 75 of 76 Linear-linked test cases have no cached row to source an internal id from even if a
   * batch-by-id call existed. The per-issue `issue(id: $id)` GraphQL query already in production use
   * (linearComment, legacy.service.ts:~10056) is proven to accept the human-readable key directly
   * (not just Linear's internal UUID) and to resolve to `data.issue = null` — not a thrown GraphQL
   * error — when the key doesn't resolve (see linearComment's own `lookup?.issue?.id || issueKey`
   * fallback, which only makes sense if a miss is a null, not an exception). Reused verbatim here.
   */
  async fetchLiveTicketCategory(projectId: string, provider: IntegrationProvider, issueKey: string): Promise<TicketCategoryLookup> {
    const key = issueKey.trim();
    if (!key) return NOT_FOUND_RESULT;
    if (provider === "jira") return this.fetchLiveJiraTicketCategory(projectId, key);
    if (provider === "notion") return this.fetchLiveNotionPageCategory(projectId, key);
    return this.fetchLiveLinearTicketCategory(projectId, key);
  }

  private mapJiraStatusCategory(categoryKey: string): NormalizedTicketDoneness | null {
    const normalized = categoryKey.toLowerCase();
    if (normalized === "done") return "done";
    // Jira's statusCategory enum is exactly these three keys today ("new", "indeterminate", "done") —
    // https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-status/ documents no
    // others. Both non-done categories collapse to the same "not_done" verdict for this sweep's
    // purposes; nothing downstream needs to tell "not started" apart from "in progress".
    if (normalized === "new" || normalized === "indeterminate") return "not_done";
    return null;
  }

  private mapLinearStateType(stateType: string): NormalizedTicketDoneness | null {
    const normalized = stateType.toLowerCase();
    // Linear's WorkflowStateType enum is exactly these five values today. "cancelled" counts as
    // done for archive purposes — an abandoned ticket is exactly as much a reason to archive its
    // test case as a completed one; the sweep isn't distinguishing "shipped" from "won't do".
    if (normalized === "completed" || normalized === "cancelled") return "done";
    if (normalized === "backlog" || normalized === "unstarted" || normalized === "started") return "not_done";
    return null;
  }

  private async fetchLiveJiraTicketCategory(projectId: string, key: string): Promise<TicketCategoryLookup> {
    let connection: Body | null;
    try {
      connection = await this.getJiraConnection(projectId, true);
    } catch {
      // requireProjectAccess isn't in play here (no userId on this path — this is a system/sweep
      // caller, not a request handler), but getJiraConnection's own token-refresh call can still
      // throw (a reconnect-needed BadRequestException, a network failure mid-refresh). Either way,
      // "can't resolve a usable connection" is the same outcome as "no connection row at all" for
      // this function's purposes.
      connection = null;
    }
    if (!connection) return NOT_CONNECTED_RESULT;

    const { baseUrl, headers } = this.jiraBaseUrlAndAuth(connection);
    let issue: Body;
    try {
      issue = await this.jiraFetch<Body>(`${baseUrl}/rest/api/3/issue/${encodeURIComponent(key)}?fields=status`, { headers });
    } catch (err) {
      const status = extractHttpStatus(err);
      // 404 (unknown key) and 410 (Jira uses this for some deleted-issue cases) both mean "nothing
      // to judge", the same as a cache miss — not a transient failure worth retrying or alarming on.
      if (status === 404 || status === 410) return NOT_FOUND_RESULT;
      return { found: false, doneness: null, rawCategory: null, reason: "error", detail: (err instanceof Error ? err.message : String(err)).slice(0, 300) };
    }

    const categoryKey = String((issue?.fields as Body)?.status?.statusCategory?.key || "");
    if (!categoryKey) return { found: true, doneness: null, rawCategory: null, reason: "unmapped_category" };
    const doneness = this.mapJiraStatusCategory(categoryKey);
    return { found: true, doneness, rawCategory: categoryKey, reason: doneness ? "ok" : "unmapped_category" };
  }

  private async fetchLiveLinearTicketCategory(projectId: string, key: string): Promise<TicketCategoryLookup> {
    let organizationId: string;
    try {
      organizationId = await this.projectOrganizationId(projectId);
    } catch {
      // Project deleted/inaccessible out from under a sweep mid-run (a real race across a run that
      // can span many minutes over ~320 test cases) — same "nothing to resolve" outcome as below.
      return NOT_CONNECTED_RESULT;
    }
    let connection: Body | null;
    try {
      connection = await this.getIntegrationConnection(organizationId, "linear", true);
    } catch {
      connection = null;
    }
    if (!connection) return NOT_CONNECTED_RESULT;

    const authHeader = this.linearAuthHeader(connection);
    let data: Body;
    try {
      data = await this.linearGraphQL<Body>(
        authHeader,
        "query Issue($id: String!) { issue(id: $id) { id identifier state { type } } }",
        { id: key }
      );
    } catch (err) {
      return { found: false, doneness: null, rawCategory: null, reason: "error", detail: (err instanceof Error ? err.message : String(err)).slice(0, 300) };
    }

    const issue = data?.issue as Body | undefined;
    // Proven null-not-throw behavior for an unresolved key — see linearComment's identical
    // `lookup?.issue?.id || issueKey` fallback, which only makes sense under this same assumption.
    if (!issue) return NOT_FOUND_RESULT;

    const stateType = String((issue.state as Body)?.type || "");
    if (!stateType) return { found: true, doneness: null, rawCategory: null, reason: "unmapped_category" };
    const doneness = this.mapLinearStateType(stateType);
    return { found: true, doneness, rawCategory: stateType, reason: doneness ? "ok" : "unmapped_category" };
  }

  /**
   * Archive-sweep sub-task C's Jira path: one JQL search per up-to-JIRA_PAGE_SIZE keys instead of one
   * REST call per key — the batch upgrade sub-task B's log flagged and deliberately didn't build.
   * Reuses jiraSearchIssues' proven shape (POST /rest/api/3/search/jql, escapeJql-escaped `key in
   * (...)`, `fields: ["status"]`) and mapJiraStatusCategory for the exact same category mapping
   * fetchLiveTicketCategory's single-issue Jira path uses, so a caller gets identically-shaped
   * TicketCategoryLookup values regardless of which path answered.
   *
   * A key Jira silently omits from the search response (deleted, or the searching connection can no
   * longer see it) is reported as not_found in the returned map — Jira's `key in (...)` search does
   * not error on an unresolvable key, it just leaves it out of `issues`, so absence is the signal.
   */
  async fetchLiveJiraTicketCategoriesBulk(projectId: string, issueKeys: string[]): Promise<Map<string, TicketCategoryLookup>> {
    const keys = Array.from(new Set(issueKeys.map((key) => key.trim()).filter(Boolean)));
    const results = new Map<string, TicketCategoryLookup>();
    if (!keys.length) return results;

    let connection: Body | null;
    try {
      connection = await this.getJiraConnection(projectId, true);
    } catch {
      connection = null;
    }
    if (!connection) {
      for (const key of keys) results.set(key, NOT_CONNECTED_RESULT);
      return results;
    }
    const { baseUrl, headers } = this.jiraBaseUrlAndAuth(connection);

    for (let i = 0; i < keys.length; i += JIRA_PAGE_SIZE) {
      const chunk = keys.slice(i, i + JIRA_PAGE_SIZE);
      const jql = `key in (${chunk.map((key) => `"${escapeJql(key)}"`).join(", ")})`;
      let data: Body;
      try {
        data = await this.jiraFetch<Body>(`${baseUrl}/rest/api/3/search/jql`, {
          method: "POST",
          headers: { ...headers, "Content-Type": "application/json" },
          body: JSON.stringify({ jql, maxResults: chunk.length, fields: ["status"] })
        });
      } catch (err) {
        // One chunk's search failing (network blip, rate limit) must not blank out every other
        // chunk's already-resolved results — matches this function's own single-issue sibling's
        // per-key isolation, just applied per-chunk instead of per-key.
        const detail = (err instanceof Error ? err.message : String(err)).slice(0, 300);
        for (const key of chunk) results.set(key, { found: false, doneness: null, rawCategory: null, reason: "error", detail });
        continue;
      }
      const found = new Set<string>();
      for (const issue of normalizeJsonArray(data.issues)) {
        const key = String(issue.key || "");
        if (!key) continue;
        found.add(key);
        const categoryKey = String((issue.fields as Body)?.status?.statusCategory?.key || "");
        if (!categoryKey) {
          results.set(key, { found: true, doneness: null, rawCategory: null, reason: "unmapped_category" });
          continue;
        }
        const doneness = this.mapJiraStatusCategory(categoryKey);
        results.set(key, { found: true, doneness, rawCategory: categoryKey, reason: doneness ? "ok" : "unmapped_category" });
      }
      for (const key of chunk) {
        if (!found.has(key)) results.set(key, NOT_FOUND_RESULT);
      }
    }
    return results;
  }

  /**
   * Archive-sweep sub-task C: stages one archive proposal for one test case, in the exact shape
   * applyZyraChatOperations' own archive branch already builds (legacy.service.ts:~11593 —
   * `{ opType: "archive", testcaseId, externalId, fields: { status: "Archived" }, reason }`) so
   * zyraSave/processZyraSaveEntries* can execute it later with no new shape to support. Unlike a
   * chat turn, there is no live user/session here — requested_by is NULL (V107), provider is
   * ZYRA_ARCHIVE_SWEEP_PROVIDER, chat_session_id stays unset (NULL), exactly like a task-board row.
   *
   * Race-safe by construction, not by a pre-check: relies entirely on
   * idx_ai_generation_requests_sweep_archive_dedup (V108) rejecting a second unresolved proposal for
   * the same testcaseId with a 23505, the same "try the write, recover on conflict" shape
   * IntegrationSyncService.startRun already uses for its own nightly-cycle dedup index. The caller
   * (ZyraArchiveSweepService) also pre-filters against already-staged ids before ever reaching here,
   * purely to avoid spending Jira/Linear API budget on candidates it already knows are covered —
   * that pre-filter is an optimization with its own race window (TOCTOU against a concurrent sweep),
   * not this function's safety net; this index is.
   */
  async stageArchiveSweepProposal(projectId: string, testcaseId: string, reason: string): Promise<"staged" | "already_staged" | "skipped"> {
    let row: Body;
    try {
      row = await this.getTestCase(testcaseId);
    } catch {
      // Deleted/soft-deleted since the candidate query ran, or never belonged to this project —
      // either way there is nothing left to propose archiving.
      return "skipped";
    }
    if (row.projectId !== projectId) return "skipped";
    // Re-checked here, not just at candidate-selection time: a run can span real wall-clock time
    // over ~320 candidates, and this test case may have been archived (by a human, or by an earlier
    // save of an EARLIER sweep's proposal for it) since the candidate query ran.
    if (row.status === "Archived") return "skipped";

    const proposal = { opType: "archive", testcaseId: row.id, externalId: row.externalId, fields: { status: "Archived" }, reason };
    const now = new Date().toISOString();
    const activityLog = [{ actor: "agent", title: "Archive sweep proposal", detail: reason, createdAt: now }];
    // A test case can genuinely carry both a Jira and a Linear key at once (no constraint anywhere
    // rules it out) — populate whichever are actually set, rather than assuming exactly one. Lets
    // the task-board UI's ticket badge/link (which reads these columns, not the proposal payload)
    // work for a sweep-staged row the same way it already does for a task-board row that came with
    // jiraIssueKeys attached at creation.
    const jiraIssueKeys = row.jiraIssueKey ? [String(row.jiraIssueKey)] : [];
    const linearIssueKeys = row.linearIssueKey ? [String(row.linearIssueKey)] : [];
    const notionPageIds = row.notionPageId ? [String(row.notionPageId)] : [];

    try {
      await this.db.query(
        `INSERT INTO ai_generation_requests
           (project_id, requested_by, provider, model, user_story, requested_count, generated_count,
            generated_payload, agent_name, task_status, activity_log, sweep_testcase_id, jira_issue_keys, linear_issue_keys, notion_page_ids)
         VALUES ($1, NULL, $2, NULL, $3, 1, 1, $4::jsonb, $5, 'in_review', $6::jsonb, $7, $8::jsonb, $9::jsonb, $10::jsonb)`,
        [
          projectId,
          ZYRA_ARCHIVE_SWEEP_PROVIDER,
          `Zyra archive sweep: ${row.externalId} — ${String(row.title || "").slice(0, 200)}`,
          JSON.stringify([proposal]),
          ZYRA_AGENT_NAME,
          JSON.stringify(activityLog),
          row.id,
          JSON.stringify(jiraIssueKeys),
          JSON.stringify(linearIssueKeys),
          JSON.stringify(notionPageIds)
        ]
      );
      return "staged";
    } catch (err) {
      const isDedupConflict =
        (err as { code?: string })?.code === "23505" &&
        String((err as { constraint?: string })?.constraint || "") === "idx_ai_generation_requests_sweep_archive_dedup";
      if (isDedupConflict) return "already_staged";
      throw err;
    }
  }

  // ── Notifications ──
  // Investigated first: `notifications` (V6) has never had a writer anywhere in this codebase, and
  // GET /api/notifications / POST /api/notifications/:id/read were both hardcoded stubs ("not
  // implemented yet... a missing feature, recorded in docs/e2e-coverage-waves.md"). The frontend
  // bell dropdown (TopBar.tsx) already calls the real list endpoint and renders whatever it gets —
  // it was just never getting anything real. These three methods are the first real read/write path
  // this table has ever had, built now because the archive sweep needs a real recipient, not a stub.

  /** Everyone who can actually reach this project today (same JOIN requireProjectAccess uses — no
   *  org-role bypass exists there, so none is added here either) gets one notification row each, in
   *  a single INSERT..SELECT so "zero members" and "project archived" both fall out naturally as
   *  zero rows rather than needing separate guards. `dedupeKey`, when given, rides the same
   *  ON CONFLICT DO NOTHING partial-unique-index technique V90/V108 already established in this
   *  codebase — a retried or overlapping caller's duplicate attempt is silently absorbed per
   *  recipient, not per whole call, so "3 of 5 members already notified today" still notifies the
   *  other 2 rather than skipping the batch entirely. Returns how many rows were actually inserted
   *  (0 is a normal, valid outcome — no members, or everyone already had today's dedupe key). Never
   *  throws for "nothing to notify"; only a genuine DB failure propagates, left to the caller to
   *  decide whether that should block anything (the archive sweep does not — see its own comment).
   */
  async notifyProjectMembers(
    projectId: string,
    opts: { type: string; title: string; body?: string; linkEntityType?: string; linkEntityId?: string; dedupeKey?: string }
  ): Promise<number> {
    const res = await this.db.query(
      `INSERT INTO notifications (user_id, type, title, body, link_entity_type, link_entity_id, dedupe_key)
       SELECT pm.user_id, $2, $3, $4, $5, $6, $7
       FROM project_members pm
       JOIN projects p ON p.id = pm.project_id
       WHERE pm.project_id = $1 AND p.archived_at IS NULL
       ON CONFLICT (user_id, dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING
       RETURNING id`,
      [projectId, opts.type, opts.title, opts.body || null, opts.linkEntityType || null, opts.linkEntityId || null, opts.dedupeKey || null]
    );
    if (res.rows.length > 0) {
      void dispatchProjectTelegramNotification(this.db, projectId, opts, this.logger);
    }
    return res.rows.length;
  }

  /**
   * One notification row per named recipient — the Phase 1 matrix writer (see notification-events.ts).
   *
   * This is the single choke point every matrix scenario goes through, so the rules live here and
   * nowhere else:
   *  - the actor never hears about their own action (`actorId` is dropped from the recipients);
   *  - recipients are de-duplicated and non-uuid / null entries ignored;
   *  - `memberOf` keeps it inside the tenant: a recipient who is not a member of that workspace or
   *    project at insert time gets nothing. Omitted only where the recipient is by definition no
   *    longer (removal) or not yet (invitation) a member;
   *  - `dedupeKey` rides the same ON CONFLICT (user_id, dedupe_key) index as notifyProjectMembers;
   *  - it never throws: the action that triggered it has already succeeded, and a notification is
   *    not worth failing that over — a failure is logged and reported as 0 rows.
   *
   * Recipient *resolution* is deliberately not in here. Each caller builds its list from a named
   * resolver (assignee, reporter, inviter, owners…), so a future "watchers" source is one more list
   * unioned in at those call sites — nothing in this writer changes.
   */
  async notifyUsers(
    recipientIds: Array<string | null | undefined>,
    opts: {
      type: NotificationType;
      title: string;
      body?: string | null;
      link?: NotificationLink | null;
      dedupeKey?: string;
      actorId?: string | null;
      memberOf?: { organizationId?: string; projectId?: string };
    }
  ): Promise<number> {
    const written = await writeNotifications(this.db, recipientIds, opts, this.logger);
    if (written > 0 && opts.memberOf?.projectId) {
      void dispatchProjectTelegramNotification(this.db, opts.memberOf.projectId, opts, this.logger);
    }
    return written;
  }

  async displayNameOf(userId: string): Promise<string> {
    const res = await this.db.query<{ name: string | null; email: string }>("SELECT name, email FROM users WHERE id = $1", [userId]);
    return res.rows[0]?.name?.trim() || res.rows[0]?.email || "A team member";
  }

  /** Workspace owners ("Workspace Admin" in the matrix — owner is the only workspace admin role). */
  async workspaceOwnerIds(organizationId: string): Promise<string[]> {
    const res = await this.db.query<{ user_id: string }>(
      "SELECT user_id FROM organization_members WHERE organization_id = $1 AND role = 'owner'",
      [organizationId]
    );
    return res.rows.map((r) => r.user_id);
  }

  private async projectOwnerIds(projectId: string): Promise<string[]> {
    const res = await this.db.query<{ user_id: string }>("SELECT user_id FROM project_members WHERE project_id = $1 AND role = 'owner'", [projectId]);
    return res.rows.map((r) => r.user_id);
  }

  /**
   * "Workspace invitation" / "Project invitation" for someone who already has an account. An email
   * with no account yet has no inbox to notify; they get the emailed invite and, once registered,
   * the accepted-invitation notification goes to the inviter instead.
   */
  async notifyInvitationCreated(inv: { id: string; organizationId: string; email: string; workspaceName: string; projectIds: string[]; actorId: string; rawToken: string }) {
    try {
      const user = await this.db.query<{ id: string }>("SELECT id FROM users WHERE lower(email) = $1", [inv.email.toLowerCase()]);
      const inviteeId = user.rows[0]?.id;
      if (!inviteeId) return;
      await this.notifyUsers([inviteeId], {
        type: "workspace_invitation",
        title: notificationMessages.workspaceInvitation(inv.workspaceName),
        link: notificationLinks.invitation(inv.rawToken),
        dedupeKey: `ws_invite:${inv.id}`,
        actorId: inv.actorId
      });
      if (!inv.projectIds.length) return;
      const projects = await this.db.query<{ id: string; name: string }>("SELECT id, name FROM projects WHERE id = ANY($1::uuid[])", [inv.projectIds]);
      for (const p of projects.rows) {
        await this.notifyUsers([inviteeId], {
          type: "project_invitation",
          title: notificationMessages.projectInvitation(p.name),
          link: notificationLinks.invitation(inv.rawToken),
          dedupeKey: `proj_invite:${inv.id}:${p.id}`,
          actorId: inv.actorId
        });
      }
    } catch (err) {
      this.logger.error(`Invitation notification failed — ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  /**
   * "Invitation accepted", called from each of the three places an invitation is accepted
   * (sign-in accept, register-from-link, OTP register). Recipients: the inviter plus the workspace
   * owners (workspace) or project owners (each project the invite included).
   */
  async notifyInvitationAccepted(invitationId: string, acceptedUserId: string): Promise<void> {
    try {
      const res = await this.db.query<{ invited_by: string | null; organization_id: string; project_ids: string[] | null; workspace_name: string }>(
        `SELECT i.invited_by, i.organization_id, i.project_ids, o.name AS workspace_name
         FROM invitations i JOIN organizations o ON o.id = i.organization_id WHERE i.id = $1`,
        [invitationId]
      );
      const inv = res.rows[0];
      if (!inv) return;
      const userName = await this.displayNameOf(acceptedUserId);
      await this.notifyUsers([inv.invited_by, ...(await this.workspaceOwnerIds(inv.organization_id))], {
        type: "workspace_invitation_accepted",
        title: notificationMessages.workspaceInvitationAccepted(userName, inv.workspace_name),
        link: notificationLinks.workspaceMembers(inv.organization_id),
        dedupeKey: `ws_invite_accepted:${invitationId}`,
        actorId: acceptedUserId,
        memberOf: { organizationId: inv.organization_id }
      });
      const projectIds = inv.project_ids ?? [];
      if (!projectIds.length) return;
      const projects = await this.db.query<{ id: string; name: string }>(
        "SELECT id, name FROM projects WHERE id = ANY($1::uuid[]) AND organization_id = $2",
        [projectIds, inv.organization_id]
      );
      for (const p of projects.rows) {
        await this.notifyUsers([inv.invited_by, ...(await this.projectOwnerIds(p.id))], {
          type: "project_invitation_accepted",
          title: notificationMessages.projectInvitationAccepted(userName, p.name),
          link: notificationLinks.projectMembers(p.id),
          dedupeKey: `proj_invite_accepted:${invitationId}:${p.id}`,
          actorId: acceptedUserId,
          memberOf: { projectId: p.id }
        });
      }
    } catch (err) {
      this.logger.error(`Invitation-accepted notification failed — ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  /**
   * "Test run assigned" / "Test case failed" / "Test case blocked" for one execution. Run after the
   * execution row has been written; `before` is the status / assignee it had.
   *
   * Assigned: one notification per run per assignee per day, however many of its executions were
   * assigned — a bulk assign of 200 cases is one "you've been assigned to run X", not 200.
   * Failed / blocked: only on the transition into that status (re-saving a Failed case is not a new
   * failure). Recipients are the run owner and the case's assignee — the people who care.
   */
  async notifyExecutionChange(
    executionId: string,
    actorId: string | null,
    before: { status: string | null; assigneeId: string | null },
    opts: { quietStatus?: boolean } = {}
  ): Promise<void> {
    try {
      const res = await this.db.query<{
        status: string;
        assignee_id: string | null;
        cycle_id: string;
        cycle_name: string;
        cycle_external_id: string | null;
        cycle_owner_id: string | null;
        project_id: string;
        tc_label: string;
      }>(
        `SELECT e.status, e.assignee_id, c.id AS cycle_id, c.name AS cycle_name, c.external_id AS cycle_external_id, c.owner_id AS cycle_owner_id, c.project_id,
                COALESCE(NULLIF(t.external_id, ''), NULLIF(ci.snapshot_title, ''), NULLIF(t.title, ''), 'Test case') AS tc_label
         FROM executions e
         JOIN cycle_items ci ON ci.id = e.cycle_item_id
         JOIN cycles c ON c.id = ci.cycle_id
         LEFT JOIN testcases t ON t.id = ci.testcase_id
         WHERE e.id = $1`,
        [executionId]
      );
      const row = res.rows[0];
      if (!row) return;
      const link = notificationLinks.testRun(row.project_id, row.cycle_id);
      const memberOf = { projectId: row.project_id };
      const run = runLabel(row.cycle_name, row.cycle_external_id);

      if (row.assignee_id && row.assignee_id !== before.assigneeId) {
        await this.notifyUsers([row.assignee_id], {
          type: "test_run_assigned",
          title: notificationMessages.testRunAssigned(run),
          link,
          dedupeKey: `run_assigned:${row.cycle_id}:${new Date().toISOString().slice(0, 10)}`,
          actorId,
          memberOf
        });
      }
      if (row.status !== before.status && (row.status === "Failed" || row.status === "Blocked")) {
        const failed = row.status === "Failed";
        await this.notifyUsers([row.cycle_owner_id, row.assignee_id], {
          type: failed ? "test_case_failed" : "test_case_blocked",
          title: failed ? notificationMessages.testCaseFailed(row.tc_label, run) : notificationMessages.testCaseBlocked(row.tc_label, run),
          link,
          actorId,
          memberOf
        });
      } else if (row.status !== before.status && row.assignee_id && !opts.quietStatus) {
        // Any other status change (Passed, Skipped, back to Untested…): the case's assignee hears
        // about it. Failed / Blocked are the branch above, which already includes the assignee.
        await this.notifyUsers([row.assignee_id], {
          type: "test_case_status_changed",
          title: notificationMessages.testCaseStatusChanged(row.tc_label, row.status, run),
          link,
          actorId,
          memberOf
        });
      }
    } catch (err) {
      this.logger.error(`Execution notification failed — ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  /** Newest first, capped at 50 — this list has never had real volume to page through, and the
   *  dropdown it feeds (TopBar.tsx) has no pagination UI to hand a cursor to. Deliberately NOT run
   *  through toCamel: the frontend's AppNotification type already expects the raw column names
   *  (link_entity_type/link_entity_id) — it was written against this table's real shape before this
   *  method existed to serve it, and matching that is what lets the existing UI start working with
   *  no frontend change. */
  async notificationsForUser(userId: string | null | undefined): Promise<Body[]> {
    const uid = this.requireSession(userId);
    const res = await this.db.query(
      `SELECT id, type, title, body, link_entity_type, link_entity_id, read_at, created_at
       FROM notifications WHERE user_id = $1 ORDER BY created_at DESC LIMIT 50`,
      [uid]
    );
    return res.rows;
  }

  /**
   * Marks every unread notification of the caller read, in one statement. Only the caller's own rows,
   * and only the unread ones — `read_at IS NULL` keeps an already-read row's timestamp where it was,
   * the same rule markNotificationRead's COALESCE applies one at a time, so repeating this is a no-op.
   */
  async markAllNotificationsRead(userId: string | null | undefined): Promise<{ ok: true; updated: number }> {
    const uid = this.requireSession(userId);
    const res = await this.db.query("UPDATE notifications SET read_at = now() WHERE user_id = $1 AND read_at IS NULL RETURNING id", [uid]);
    return { ok: true, updated: res.rows.length };
  }

  /** Scoped to the caller's own id (user_id = $2) — the gap the removed stub's own comment called
   *  out ("mark-as-read reported success for any id to anybody"). COALESCE(read_at, now()) makes a
   *  double-click or a second tab's repeat call a harmless no-op instead of moving the timestamp
   *  forward on every call, the same idempotency zyraCloseTask already applies to "close". */
  async markNotificationRead(userId: string | null | undefined, notificationId: string): Promise<void> {
    const uid = this.requireSession(userId);
    if (!isUuid(notificationId)) throw new NotFoundException({ error: "Notification not found" });
    const res = await this.db.query(
      "UPDATE notifications SET read_at = COALESCE(read_at, now()) WHERE id = $1 AND user_id = $2 RETURNING id",
      [notificationId, uid]
    );
    if (!res.rows[0]) throw new NotFoundException({ error: "Notification not found" });
  }

  /**
   * Isolated dry-run entry point for the AI Evaluation Framework (Phase A).
   * Calls generateZyraWithProvider() directly inside runWithoutZyraDraftSink() so it never
   * writes to testcases, ai_generation_requests, zyra_chat_messages, or zyra_token_usage.
   */
  async runZyraGenerationDryRun(params: {
    provider: string;
    model: string;
    apiKey: string;
    baseUrl?: string | null;
    authHeaderName?: string | null;
    authScheme?: string | null;
    story: string;
    acceptanceCriteria?: string;
    contextSources?: Array<{ label: string; content: string }>;
    requestedCount?: number;
  }): Promise<{
    aiResult: ZyraAiResult;
    promptVersionHash: string;
    contextHash: string;
    modelConfig: Record<string, unknown>;
    latencyMs: number;
  }> {
    const contextSources = params.contextSources || [];
    const knowledge = contextSources.map((s) => ({ title: s.label, content: s.content }));
    const requestedCount = params.requestedCount ?? 8;
    const input: ZyraGenerationInput = {
      story: params.story,
      context: "",
      acceptanceCriteria: params.acceptanceCriteria || "",
      feedback: "",
      knowledge,
      jira: [],
      linear: [],
      existingTestcases: [],
      bugs: [],
      requestedCount,
      knowledgeConfidence: knowledge.length > 0 ? "strong" : "none"
    };
    const promptVersionHash = `sha256:${createHash("sha256")
      .update(`${this.zyraSystemPrompt()}\n---\n${this.zyraDynamicTaskPrompt(input)}`)
      .digest("hex")}`;
    const contextHash = `sha256:${createHash("sha256")
      .update(JSON.stringify(contextSources))
      .digest("hex")}`;
    const isAnthropic = providerWire(String(params.provider || "openai").toLowerCase()) === "anthropic";
    const modelConfig = isAnthropic
      ? { max_tokens: Math.min(LegacyService.ZYRA_GEN_MAX_TOKENS, 2000 + requestedCount * 1500) }
      : { temperature: 0.2, response_format: { type: "json_object" } };

    const startedAt = Date.now();
    const aiResult = await runWithoutZyraDraftSink(() =>
      this.generateZyraWithProvider({
        provider: params.provider,
        model: params.model,
        apiKey: params.apiKey,
        baseUrl: params.baseUrl,
        authHeaderName: params.authHeaderName,
        authScheme: params.authScheme,
        projectId: "ai-eval-dry-run",
        input
      })
    );
    const latencyMs = Date.now() - startedAt;

    const sourceRefIndex = this.zyraSourceRefIndex({ knowledge, jira: [], existingTestcases: [], bugs: [] });
    for (const draft of aiResult.drafts) {
      draft.sourceRefs = LegacyService.sanitizeZyraSourceRefs(draft.sourceRefs, sourceRefIndex);
    }

    return { aiResult, promptVersionHash, contextHash, modelConfig, latencyMs };
  }

  async generateZyraWithProvider(params: {
    provider: string;
    model: string;
    apiKey: string;
    baseUrl?: string | null;
    authHeaderName?: string | null;
    authScheme?: string | null;
    projectId: string;
    input: ZyraGenerationInput;
  }): Promise<ZyraAiResult> {
    return this.zyraAiService.generateZyraWithProvider(params);
  }
  zyraSystemPrompt(): string {
    return this.zyraAiService.zyraSystemPrompt();
  }
  zyraStaticSourcePrompt(input: ZyraGenerationInput): string {
    return this.zyraAiService.zyraStaticSourcePrompt(input);
  }
  zyraSourceRefIndex(input: Pick<ZyraGenerationInput, "knowledge" | "jira" | "existingTestcases"> & Partial<Pick<ZyraGenerationInput, "bugs">>): Map<string, ZyraSourceRef> {
    return this.zyraAiService.zyraSourceRefIndex(input);
  }
  static sanitizeZyraSourceRefs(rawRefs: unknown, knownRefs: Map<string, ZyraSourceRef>): ZyraSourceRef[] {
    return ZyraAiService.sanitizeZyraSourceRefs(rawRefs, knownRefs);
  }
  static sanitizeSourceRefsInput(raw: unknown): ZyraSourceRef[] {
    return ZyraAiService.sanitizeSourceRefsInput(raw);
  }
  testcaseRangeConfig(range: string): { requestedCount: number; instruction: string } {
    return this.zyraAiService.testcaseRangeConfig(range);
  }
  zyraDynamicTaskPrompt(input: ZyraGenerationInput): string {
    return this.zyraAiService.zyraDynamicTaskPrompt(input);
  }
  static zyraStoredLanguage(value: unknown): ExportLocale {
    return ZyraAiService.zyraStoredLanguage(value);
  }
  async zyraSessionLanguage(projectId: string, sessionId: string): Promise<ExportLocale> {
    return this.zyraAiService.zyraSessionLanguage(projectId, sessionId);
  }
  async rememberZyraSessionLanguage(projectId: string, sessionId: string, language: ExportLocale | null): Promise<void> {
    return this.zyraAiService.rememberZyraSessionLanguage(projectId, sessionId, language);
  }
  static zyraReplyLanguageInstruction(language: ExportLocale | undefined): string {
    return ZyraAiService.zyraReplyLanguageInstruction(language);
  }
  normalizeZyraTechniques(raw: unknown): ZyraTechnique[] {
    return this.zyraAiService.normalizeZyraTechniques(raw);
  }
  normalizeAiDrafts(raw: unknown, requestedCount: number): Body[] {
    return this.zyraAiService.normalizeAiDrafts(raw, requestedCount);
  }
  extractAiDraftCandidates(raw: unknown): unknown[] {
    return this.zyraAiService.extractAiDraftCandidates(raw);
  }
  static stripZyraNul(text: string): string {
    return ZyraAiService.stripZyraNul(text);
  }
  repairLooseJson(text: string): string {
    return this.zyraAiService.repairLooseJson(text);
  }
  parseModelJson(raw: string, salvageFields: string[] = ["reply", "reasoningSummary"]): Body | null {
    return this.zyraAiService.parseModelJson(raw, salvageFields);
  }
  async zyraJsonCompletion(provider: string, model: string, key: Body, systemPrompt: string, userPrompt: string): Promise<Body> {
    return this.zyraAiService.zyraJsonCompletion(provider, model, key, systemPrompt, userPrompt);
  }
  async planZyraChatScenarios(params: {
    projectId: string;
    provider: string;
    model: string;
    key: Body;
    message: string;
    knowledge: Array<{ title: string; content: string }>;
    existingTestcases: ZyraGenerationInput["existingTestcases"];
    maxScenarios: number;
  }): Promise<string[]> {
    return this.zyraAiService.planZyraChatScenarios(params);
  }
  static mergeZyraScenarios(base: string[], raw: unknown, max: number): string[] {
    return ZyraAiService.mergeZyraScenarios(base, raw, max);
  }
  async generateZyraWithOpenAi(params: {
    provider: string;
    model: string;
    apiKey: string;
    baseUrl?: string | null;
    authHeaderName?: string | null;
    authScheme?: string | null;
    projectId: string;
    input: ZyraGenerationInput;
  }): Promise<ZyraAiResult> {
    return this.zyraAiService.generateZyraWithOpenAi(params);
  }
  async generateZyraWithAnthropic(params: {
    provider: string;
    model: string;
    apiKey: string;
    baseUrl?: string | null;
    authHeaderName?: string | null;
    authScheme?: string | null;
    projectId: string;
    input: ZyraGenerationInput;
  }): Promise<ZyraAiResult> {
    return this.zyraAiService.generateZyraWithAnthropic(params);
  }
  zyraThinking(input: {
    story: string;
    context: string;
    acceptanceCriteria: string;
    feedback: string;
    knowledgeCount: number;
    jiraCount: number;
    linearCount?: number;
  }): string {
    return this.zyraAiService.zyraThinking(input);
  }
  async zyraChatWithOpenAi(key: Body, model: string, context: string, message: string): Promise<Body> {
    return this.zyraAiService.zyraChatWithOpenAi(key, model, context, message);
  }
  async zyraChatWithAnthropic(key: Body, model: string, context: string, message: string): Promise<Body> {
    return this.zyraAiService.zyraChatWithAnthropic(key, model, context, message);
  }
  async authorZyraUpdates(params: {
    projectId: string;
    provider: string;
    model: string;
    key: Body;
    message: string;
    raw: Body;
    onStage?: ZyraOnStage;
    trace: Parameters<typeof recordGeneration>[0];
    /** This turn's gathered sources — the same ones a create draft is generated (and cites) from. */
    sources: Pick<ZyraGenerationInput, "knowledge" | "jira" | "existingTestcases" | "bugs">;
  }): Promise<Body> {
    return this.zyraAiService.authorZyraUpdates(params);
  }
  sanitizeZyraReply(raw: unknown, fallback: string): string {
    return this.zyraAiService.sanitizeZyraReply(raw, fallback);
  }
  normalizeZyraChatDecision(raw: Body, message: string, existingTestcases: ZyraGenerationInput["existingTestcases"], intent: ZyraChatIntent): ZyraChatDecision {
    return this.zyraAiService.normalizeZyraChatDecision(raw, message, existingTestcases, intent);
  }
  zyraDegradedDecision(message: string, existingTestcases: ZyraGenerationInput["existingTestcases"], reason: string): ZyraChatDecision {
    return this.zyraAiService.zyraDegradedDecision(message, existingTestcases, reason);
  }
  detectZyraChatIntent(message: string): ZyraChatIntent {
    return this.zyraAiService.detectZyraChatIntent(message);
  }
  zyraTranscript(history: Body[]): string {
    return this.zyraAiService.zyraTranscript(history);
  }
  zyraPendingConfirmation(row: Body): { kind: "proposal" | "offer"; actionType?: string; content: string } | null {
    return this.zyraAiService.zyraPendingConfirmation(row);
  }
  zyraIsConfirmation(message: string): boolean {
    return this.zyraAiService.zyraIsConfirmation(message);
  }
  zyraIsArchiveConfirmation(message: string): boolean {
    return this.zyraAiService.zyraIsArchiveConfirmation(message);
  }
  resolveRoutedZyraSuite(routed: { id?: string; name?: string } | null | undefined, suites: Array<{ id: string; name: string }>): { id?: string; name: string } | null {
    return this.zyraAiService.resolveRoutedZyraSuite(routed, suites);
  }
  routedZyraSuite(raw: Body, suites: Array<{ id: string; name: string }>): { id?: string; name?: string } | null {
    return this.zyraAiService.routedZyraSuite(raw, suites);
  }
  normalizeZyraCapabilities(raw: unknown): ZyraCapabilities {
    return this.zyraAiService.normalizeZyraCapabilities(raw);
  }
  async zyraAgentSettings(projectId: string): Promise<Body> {
    return this.zyraAiService.zyraAgentSettings(projectId);
  }
  async zyraProjectCapabilities(projectId: string): Promise<ZyraCapabilities> {
    return this.zyraAiService.zyraProjectCapabilities(projectId);
  }
  zyraCapabilityDisabled(capability: keyof ZyraCapabilities, existingCount: number): ZyraChatDecision {
    return this.zyraAiService.zyraCapabilityDisabled(capability, existingCount);
  }
  applyStorageGateToGenerated(decision: ZyraChatDecision, capabilities: ZyraCapabilities): ZyraChatDecision {
    return this.zyraAiService.applyStorageGateToGenerated(decision, capabilities);
  }
  stripZyraTestcaseTables(reply: string, hasRows: boolean): string {
    return this.zyraAiService.stripZyraTestcaseTables(reply, hasRows);
  }
  isZyraTestcaseTable(block: string[]): boolean {
    return this.zyraAiService.isZyraTestcaseTable(block);
  }
  async synthesizeZyraPostApplyReply(projectId: string, userMessage: string, decision: ZyraChatDecision, applied: ZyraAppliedOperations): Promise<ZyraChatDecision> {
    return this.zyraAiService.synthesizeZyraPostApplyReply(projectId, userMessage, decision, applied);
  }
  finalizeZyraChatReply(decision: ZyraChatDecision, applied: ZyraAppliedOperations, renderedRows: Body[]): string {
    return this.zyraAiService.finalizeZyraChatReply(decision, applied, renderedRows);
  }
  static zyraDraftFilingHint(suiteName: string | null): string {
    return ZyraAiService.zyraDraftFilingHint(suiteName);
  }
  static zyraUngroundedNote(count: number): string {
    return ZyraAiService.zyraUngroundedNote(count);
  }
  static zyraKnowledgeBaseOffNote(count: number): string {
    return ZyraAiService.zyraKnowledgeBaseOffNote(count);
  }
  static zyraWeakGroundingNote(count: number): string {
    return ZyraAiService.zyraWeakGroundingNote(count);
  }
  static zyraModelTokenCeiling(message: string): number | null {
    return ZyraAiService.zyraModelTokenCeiling(message);
  }
  static async readOpenAiStream(response: Response, onText?: (text: string) => void): Promise<Body> {
    return ZyraAiService.readOpenAiStream(response, onText);
  }
  static async readAnthropicStream(response: Response, onText?: (text: string) => void): Promise<Body> {
    return ZyraAiService.readAnthropicStream(response, onText);
  }
  static zyraGenerateTimeoutMs(requestedCount: number): number {
    return ZyraAiService.zyraGenerateTimeoutMs(requestedCount);
  }
  isZyraTimeoutError(err: unknown): boolean {
    return this.zyraAiService.isZyraTimeoutError(err);
  }
  static zyraFailureCause(detail: string): { cause: string; advice: string } {
    return ZyraAiService.zyraFailureCause(detail);
  }
  static zyraAttemptSummary(input: {
    requestedCount?: number | null;
    knowledgeCount: number;
    jiraCount: number;
    suiteName?: string | null;
  }): string {
    return ZyraAiService.zyraAttemptSummary(input);
  }
  static zyraFailureReply(attempt: string, detail: string, retried: boolean): string {
    return ZyraAiService.zyraFailureReply(attempt, detail, retried);
  }
  zyraMoveBreakdownSuffix(moveBreakdown: Array<{ suiteId: string; suiteName: string; created: boolean; count: number }> | undefined): string {
    return this.zyraAiService.zyraMoveBreakdownSuffix(moveBreakdown);
  }
  reconcileZyraReply(decision: ZyraChatDecision, applied: ZyraAppliedOperations): string {
    return this.zyraAiService.reconcileZyraReply(decision, applied);
  }
  extractJiraIssueKeys(message: string): string[] {
    return this.zyraAiService.extractJiraIssueKeys(message);
  }
  async resolveJiraIssueKeys(projectId: string, message: string): Promise<string[]> {
    return this.zyraAiService.resolveJiraIssueKeys(projectId, message);
  }
  async resolveJiraIssueKeysDetailed(projectId: string, message: string): Promise<{ keys: string[]; extracted: string[]; configuredProjectKeys: string[] }> {
    return this.zyraAiService.resolveJiraIssueKeysDetailed(projectId, message);
  }
  chatTestcasePlan(message: string, projectTestcaseRange: string, routed?: ZyraRoutedCount): { requestedCount: number; testcaseRange?: string } {
    return this.zyraAiService.chatTestcasePlan(message, projectTestcaseRange, routed);
  }
  async zyraSyncedTicketKeys(projectId: string, ticketKeys: string[] | null, limit?: number): Promise<string[]> {
    return this.zyraAiService.zyraSyncedTicketKeys(projectId, ticketKeys, limit);
  }
  async zyraTicketDocumentCount(projectId: string): Promise<number> {
    return this.zyraAiService.zyraTicketDocumentCount(projectId);
  }
  static zyraPlanTracksTickets(plan: Body): boolean {
    return ZyraAiService.zyraPlanTracksTickets(plan);
  }
  async zyraTicketScope(projectId: string, message: string, plan: { requestedCount: number; testcaseRange?: string }, options: {
      projectTestcaseRange: string;
      knowledgeConfidence?: RagRetrievalConfidence;
      routedScope?: ZyraRoutedScope;
      // Tickets this turn references: named in the message or carried from earlier in the conversation.
      referencedKeys?: string[];
    }): Promise<ZyraTicketScopeEstimate | null> {
    return this.zyraAiService.zyraTicketScope(projectId, message, plan, options);
  }
  static zyraRoutedScope(raw: unknown): ZyraRoutedScope | undefined {
    return ZyraAiService.zyraRoutedScope(raw);
  }
  zyraTicketScopeQuestion(message: string, scope: ZyraTicketScopeEstimate, exhaustive: boolean, routedSuite: { id?: string; name?: string } | null): ZyraChatDecision {
    return this.zyraAiService.zyraTicketScopeQuestion(message, scope, exhaustive, routedSuite);
  }
  async zyraTicketSelectionPrompt(projectId: string, context: Body, problem: { unknown?: string[]; oversizedRange?: { from: string; to: string; size: number } } = {}): Promise<ZyraChatDecision> {
    return this.zyraAiService.zyraTicketSelectionPrompt(projectId, context, problem);
  }
  static zyraPublicOptions(raw: unknown): Body | null {
    return ZyraAiService.zyraPublicOptions(raw);
  }
  static zyraTicketPlanSummary(plan: Body, final: boolean): string {
    return ZyraAiService.zyraTicketPlanSummary(plan, final);
  }
  async generateZyraChatCreateDecision(params: {
    projectId: string;
    userId: string;
    sessionId: string;
    provider: string;
    model: string;
    key: Body;
    message: string;
    knowledge: Array<{ title: string; content: string; citation?: ZyraKnowledgeCitation }>;
    existingTestcases: ZyraGenerationInput["existingTestcases"];
    jiraIssueKeys: string[];
    projectTestcaseRange: string;
    suites: Array<{ id: string; name: string }>;
    conversation?: string;
    routedSuite?: { id?: string; name?: string } | null;
    routedCount?: ZyraRoutedCount;
    jira?: Array<{ key: string; summary: string; description: string }>;
    bugs?: ZyraGenerationInput["bugs"];
    trace?: TurnHandle;
    knowledgeConfidence?: RagRetrievalConfidence;
    contextRefs?: ZyraTurnContextRefs;
  }): Promise<ZyraChatDecision> {
    return this.zyraAiService.generateZyraChatCreateDecision(params);
  }
  intentFromZyraModelAction(action: unknown, actionType?: unknown): ZyraChatIntent {
    return this.zyraAiService.intentFromZyraModelAction(action, actionType);
  }
  async projectSuiteSummaries(projectId: string): Promise<Array<{ id: string; name: string; testCaseCount: number }>> {
    return this.zyraAiService.projectSuiteSummaries(projectId);
  }
  matchZyraSuiteByName(message: string, suites: Array<{ id: string; name: string }>): { id: string; name: string } | null {
    return this.zyraAiService.matchZyraSuiteByName(message, suites);
  }
  async zyraChatProjectSnapshot(projectId: string): Promise<ZyraChatProjectSnapshot> {
    return this.zyraAiService.zyraChatProjectSnapshot(projectId);
  }
  async analyzeZyraJiraTestcaseCoverage(projectId: string): Promise<ZyraChatDecision> {
    return this.zyraAiService.analyzeZyraJiraTestcaseCoverage(projectId);
  }
  defaultReasoningSummary(existingCount: number): string {
    return this.zyraAiService.defaultReasoningSummary(existingCount);
  }
  async findProjectTestcase(projectId: string, testcaseId?: string, externalId?: string) {
    return this.zyraAiService.findProjectTestcase(projectId, testcaseId, externalId);
  }
  sanitizeZyraUpdateFields(fields: Body): Body {
    return this.zyraAiService.sanitizeZyraUpdateFields(fields);
  }
  zyraEffectiveUpdateFields(fields: Body, current: Body): Body {
    return this.zyraAiService.zyraEffectiveUpdateFields(fields, current);
  }
  async patchTestCaseFromZyraWithClient(client: PoolClient, testcaseId: string, actorId: string | null, fields: Body) {
    return this.zyraAiService.patchTestCaseFromZyraWithClient(client, testcaseId, actorId, fields);
  }
  async patchTestCaseFromZyra(testcaseId: string, actorId: string | null, fields: Body) {
    return this.zyraAiService.patchTestCaseFromZyra(testcaseId, actorId, fields);
  }
  chatDraftRow(value: Body, action: string, reason?: string): Body {
    return this.zyraAiService.chatDraftRow(value, action, reason);
  }
  chatTestcaseRow(row: Body, action: string, reason?: string): Body {
    return this.zyraAiService.chatTestcaseRow(row, action, reason);
  }
  async formatAiTask(row: Body): Promise<Body> {
    return this.zyraAiService.formatAiTask(row);
  }
  async normalizeAiTaskDraftEntry(entry: Body): Promise<Body> {
    return this.zyraAiService.normalizeAiTaskDraftEntry(entry);
  }
  safeSteps(value: unknown) {
    return this.zyraAiService.safeSteps(value);
  }
  compactTitle(value: string): string {
    return this.zyraAiService.compactTitle(value);
  }
  async upsertUser(email: string): Promise<string> {
    const res = await this.db.query<{ id: string }>(
      "INSERT INTO users (email, name) VALUES ($1, $2) ON CONFLICT (email) DO UPDATE SET updated_at = now() RETURNING id",
      [email, email.split("@")[0]]
    );
    return res.rows[0].id;
  }

  /** The `<KEY>` half of `<KEY>-TC-<n>`: the project's configured prefix, its key, or "TC". */
  async externalIdPrefix(projectId: string, requestedPrefix?: unknown, runner: QueryRunner = this.db): Promise<string> {
    // Memoized per-request only when reading through the plain pool (runner is the default `this.db`);
    // when called with an explicit transaction client — as insertTestCase does, to read through the
    // SAME transaction that holds the testcase-external-id advisory lock — this reads live through
    // that client instead, unmemoized, so it can never see a value cached from outside the lock.
    const project = await this.projectLookup.getProjectBasics(projectId, runner === this.db ? undefined : runner);
    const settings = parseSettings(project?.settings);
    return normalizeTestcaseIdPrefix(requestedPrefix)
      || normalizeTestcaseIdPrefix(settings.testcaseIdPrefix)
      || normalizeTestcaseIdPrefix(project?.key)
      || "TC";
  }

  // Highest sequence number already used under this prefix. Callers add 1 for a single id, or
  // claim a contiguous block for a batch. Use MAX of the trailing numeric part to avoid
  // collisions when IDs have gaps.
  //
  // Counts soft-deleted rows too: the unique index does not exclude them, so skipping a deleted
  // row's number would hand out an id that still exists and fail the insert.
  async maxExternalIdSeq(projectId: string, key: string, runner: QueryRunner = this.db, categoryPrefix?: string): Promise<number> {
    const pattern = categoryPrefix ? `${categoryPrefix}-${key}-%` : `${key}-TC-%`;
    const maxRes = await runner.query<{ n: string }>(
      "SELECT COALESCE(MAX((regexp_match(external_id, '\\d+$'))[1]::int), 0) AS n FROM testcases WHERE project_id = $1 AND external_id LIKE $2",
      [projectId, pattern]
    );
    return Number(maxRes.rows[0]?.n || 0);
  }

  /**
   * The next free `<PREFIX>-<INFIX>-<n>` (when `requestedCategoryPrefix` is provided) or
   * `<KEY>-TC-<n>` for a project.
   *
   * `runner` matters: when allocating for an insert, this must read through the SAME transaction that
   * holds the advisory lock and will do the writing (see insertTestCase). Reading on the pool instead
   * would read outside that lock and reintroduce the race it exists to close. QueryRunner is
   * structurally typed so a PoolClient and DatabaseService both satisfy it.
   */
  async nextExternalId(
    projectId: string,
    requestedPrefix?: unknown,
    runner: QueryRunner = this.db,
    requestedCategoryPrefix?: unknown
  ): Promise<string> {
    const key = await this.externalIdPrefix(projectId, requestedPrefix, runner);
    const categoryPrefix = normalizeTestcaseIdPrefix(requestedCategoryPrefix);
    const nextSeq = (await this.maxExternalIdSeq(projectId, key, runner, categoryPrefix || undefined)) + 1;
    return categoryPrefix ? `${categoryPrefix}-${key}-${nextSeq}` : `${key}-TC-${nextSeq}`;
  }

  // Same shape as maxExternalIdSeq, scoped to bugs and the "-BUG-" infix — every bug gets a
  // stable per-project id even when it is never linked to an external tracker (integration_issue_key
  // stays null for a self-logged bug).
  private async maxBugExternalIdSeq(projectId: string, key: string, runner: QueryRunner = this.db): Promise<number> {
    const maxRes = await runner.query<{ n: string }>(
      "SELECT COALESCE(MAX((regexp_match(external_id, '\\d+$'))[1]::int), 0) AS n FROM bugs WHERE project_id = $1 AND external_id LIKE $2",
      [projectId, `${key}-BUG-%`]
    );
    return Number(maxRes.rows[0]?.n || 0);
  }

  /**
   * The next free `<KEY>-BUG-<n>` for a project. Reuses externalIdPrefix as-is — it only resolves
   * the project's configured prefix / key / "TC" fallback, nothing testcase-specific.
   */
  async nextBugExternalId(projectId: string, runner: QueryRunner = this.db): Promise<string> {
    const key = await this.externalIdPrefix(projectId, undefined, runner);
    return `${key}-BUG-${(await this.maxBugExternalIdSeq(projectId, key, runner)) + 1}`;
  }

  async groupTestcases(projectId: string, column: string) {
    const res = await this.db.query<{ name: string; count: string }>(
      // Counted cases only (see countedTestcase), so byStatus has no "Archived" bucket and every
      // grouping sums to repositorySummary's totalTestCases; archivedTestCases carries that count.
      `SELECT COALESCE(${column}, 'Unspecified') AS name, COUNT(*) AS count FROM testcases WHERE project_id = $1 AND ${LegacyService.countedTestcase()} GROUP BY ${column}`,
      [projectId]
    );
    return res.rows.map((r) => ({ name: r.name, count: Number(r.count) }));
  }

  // ── Project-scoped Telegram notification integration ──

  async getProjectTelegramIntegration(projectId: string, userId: string | null | undefined) {
    return this.integrationsService.getProjectTelegramIntegration(projectId, userId);
  }

  async upsertProjectTelegramIntegration(projectId: string, userId: string | null | undefined, body: Body) {
    return this.integrationsService.upsertProjectTelegramIntegration(projectId, userId, body);
  }

  async testProjectTelegramIntegration(projectId: string, userId: string | null | undefined, body: Body) {
    return this.integrationsService.testProjectTelegramIntegration(projectId, userId, body);
  }

  async deleteProjectTelegramIntegration(projectId: string, userId: string | null | undefined) {
    return this.integrationsService.deleteProjectTelegramIntegration(projectId, userId);
  }

  async ensureTestcaseCommentsTable(): Promise<void> {
    return this.testcasesService.ensureTestcaseCommentsTable();
  }

  async listTestCaseComments(userId: string | null | undefined, projectId: string, testcaseId: string) {
    return this.testcasesService.listTestCaseComments(userId, projectId, testcaseId);
  }

  async createTestCaseComment(userId: string | null | undefined, projectId: string, testcaseId: string, body: Body) {
    return this.testcasesService.createTestCaseComment(userId, projectId, testcaseId, body);
  }

  async updateTestCaseComment(
    userId: string | null | undefined,
    projectId: string,
    testcaseId: string,
    commentId: string,
    body: Body
  ) {
    return this.testcasesService.updateTestCaseComment(userId, projectId, testcaseId, commentId, body);
  }

  async deleteTestCaseComment(
    userId: string | null | undefined,
    projectId: string,
    testcaseId: string,
    commentId: string
  ) {
    return this.testcasesService.deleteTestCaseComment(userId, projectId, testcaseId, commentId);
  }


  // ── Document Signature Workflows (Berjenjang) ──

  private docContentChanged(prev: unknown, next: unknown): boolean {
    return this.documentWorkflowService.docContentChanged(prev, next);
  }

  async resetSignatureWorkflowOnEdit(projectId: string, docType: string, docId: string) {
    return this.documentWorkflowService.resetSignatureWorkflowOnEdit(projectId, docType, docId);
  }

  async getDocumentSignatureWorkflow(userId: string | null | undefined, projectId: string, docType: string, docId: string) {
    return this.documentWorkflowService.getDocumentSignatureWorkflow(userId, projectId, docType, docId);
  }

  async requestDocumentSignature(
    userId: string | null | undefined,
    projectId: string,
    docType: string,
    docId: string,
    body: Body
  ) {
    return this.documentWorkflowService.requestDocumentSignature(userId, projectId, docType, docId, body);
  }

  async signDocumentStep(userId: string | null | undefined, projectId: string, docType: string, docId: string) {
    return this.documentWorkflowService.signDocumentStep(userId, projectId, docType, docId);
  }

  async rejectDocumentStep(
    userId: string | null | undefined,
    projectId: string,
    docType: string,
    docId: string,
    body: Body
  ) {
    return this.documentWorkflowService.rejectDocumentStep(userId, projectId, docType, docId, body);
  }
}
