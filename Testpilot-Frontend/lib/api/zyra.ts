import { API_BASE, api } from "./client";
import type { TestAgentJobRecord } from "./automation";

export interface AiGeneratedDraft {
  title: string;
  preconditions: string;
  stepsJson: string;
  expectedSummary: string;
  priority: string;
  tags: string[];
  /**
   * Basecamp: "[Zyra] Severity and Component Are Missing in Generated Test Cases" — generated and
   * persisted (normalizeAiDrafts/zyraBatchInsertTestCases) since before this field existed on this
   * type; a draft from an older task can still lack it entirely, so treat absent the same as null.
   */
  severity?: string | null;
  component?: string | null;
  // The following are only ever present on a normalized update/archive entry (formatAiTask's
  // server-side normalization of a non-create ai_generation_requests.generated_payload item — see
  // ZYRA_IMPLEMENTATION_LOG.md). A plain task-board create draft never carries them.
  action?: "proposed-create" | "proposed-update" | "proposed-archive" | string;
  reason?: string;
  externalId?: string;
  /**
   * The test-design technique(s) (ZYRA_TICKET_WORKFLOW.md §6/§8) that produced this case, already
   * validated server-side against a fixed set (normalizeZyraTechniques) — never raw model output.
   * Only ever present on a create-shaped draft (never update/archive, which don't go through
   * generation). `["general"]` means no specific technique applied, not "uncategorized" — render
   * accordingly (omit rather than show a meaningless badge). Absent entirely on an older draft
   * from before this field existed.
   */
  techniques?: string[];
}

export interface GenerateAiTestCasesBody {
  userStory: string;
  acceptanceCriteria?: string;
  prompt?: string;
  style?: string;
  count?: number;
  provider?: "openai" | "anthropic";
  model?: string;
  includeHappyFlow?: boolean;
  includeNegativeFlow?: boolean;
  includeMultiTab?: boolean;
  includeCrossBrowser?: boolean;
  includeBoundary?: boolean;
}

export interface GenerateAiTestCasesResponse {
  generationRequestId: string;
  provider: "openai" | "anthropic";
  drafts: AiGeneratedDraft[];
  generatedCount: number;
}

export async function generateAiTestCases(
  projectId: string,
  data: GenerateAiTestCasesBody
): Promise<GenerateAiTestCasesResponse> {
  return api<GenerateAiTestCasesResponse>(`/api/projects/${projectId}/ai/generate-testcases`, {
    method: "POST",
    body: data,
  });
}

export interface AiGenerationHistoryItem {
  id: string;
  // null for a system-initiated row (e.g. a scheduled sweep) — see
  // V107_ai_generation_requests_system_actor.sql. Not rendered anywhere today; kept honest for
  // whatever eventually reads it.
  requestedBy: string | null;
  provider: string;
  model: string | null;
  userStory: string;
  acceptanceCriteria: string;
  customPrompt: string;
  style: string;
  requestedCount: number;
  includeHappyFlow: boolean;
  includeNegativeFlow: boolean;
  includeMultiTab: boolean;
  includeCrossBrowser: boolean;
  includeBoundary: boolean;
  generatedCount: number;
  generatedPayload: string;
  savedCount: number;
  saveEvents: string;
  createdAt: string;
  updatedAt: string;
}

export async function listAiGenerationHistory(
  projectId: string,
  params?: { limit?: number; offset?: number }
): Promise<{ list: AiGenerationHistoryItem[] }> {
  const sp = new URLSearchParams();
  if (params?.limit != null) sp.set("limit", String(params.limit));
  if (params?.offset != null) sp.set("offset", String(params.offset));
  const query = sp.toString();
  return api<{ list: AiGenerationHistoryItem[] }>(
    `/api/projects/${projectId}/ai/generation-history${query ? `?${query}` : ""}`
  );
}

export async function trackAiGenerationSaved(
  projectId: string,
  requestId: string,
  data: { suiteId?: string; testcaseIds: string[] }
): Promise<void> {
  await api(`/api/projects/${projectId}/ai/generation-history/${requestId}/save`, {
    method: "POST",
    body: data,
  });
}

export interface AsistenQaTask {
  id: string;
  // "zyra_chat" for a chat-staged batch, "zyra_archive_sweep" for a sweep-staged one — not just
  // "openai" | "anthropic" (real task-board generation calls), matching what the backend actually
  // stores in ai_generation_requests.provider.
  provider: "openai" | "anthropic" | "zyra_chat" | "zyra_archive_sweep" | string;
  model: string | null;
  userStory: string;
  acceptanceCriteria: string;
  customPrompt: string;
  requestedCount: number;
  taskType?: "test_cases" | "requirements" | string;
  artifactPayload?: Array<{
    reqKey?: string;
    title: string;
    module?: string;
    priority?: string;
    status?: string;
    description?: string;
  }>;
  generatedCount: number;
  savedCount: number;
  taskStatus: "todo" | "in_progress" | "in_review" | "failed" | "done" | string;
  feedback: string;
  context: string;
  jiraIssueKeys: string[];
  linearIssueKeys: string[];
  /** Full Notion page ids (not the short display keys) queued as Zyra context. */
  notionPageIds?: string[];
  /** Display keys ("Notes 1") aligned with notionPageIds. */
  notionPageKeys?: string[];
  drafts: AiGeneratedDraft[];
  sources: Array<{ type: string; title: string; detail: string }>;
  activities: Array<{ actor: "user" | "agent" | string; stage: string; title: string; detail: string; createdAt: string; kind?: string }>;
  tokenUsage: { input: number; output: number; total: number };
  createdAt: string;
  updatedAt: string;
  /** "en" | "ru", set server-side from the script of what the user typed; drives the task view's UI language (lib/zyra-i18n.ts). Missing/unknown renders as English. */
  language?: string;
}

export interface ZyraCapabilities {
  generation: boolean;
  knowledgeBase: boolean;
  testcaseStorage: boolean;
  suiteOperations: boolean;
  runOperations: boolean;
  bugOperations: boolean;
  automationOperations: boolean;
  performanceOperations: boolean;
  dataValidationOperations: boolean;
  aiEvalOperations: boolean;
  manualRequirements: boolean;
  qaAssessment: boolean;
  releaseReadiness: boolean;
}

export interface ZyraAgentState {
  agent: {
    name: string;
    role: string;
    active: boolean;
    activationReason: string;
    lastUsedAt: string | null;
  };
  settings: { testcaseCount: number; testcaseRange: string; capabilities: ZyraCapabilities };
  aiKey: {
    id: string;
    name: string;
    provider: string;
    defaultModel?: string | null;
    baseUrl?: string | null;
    authHeaderName?: string | null;
    authScheme?: string | null;
    maskedKey: string;
  } | null;
  tokenUsage: { total: number };
  /**
   * Test cases Zyra has created in this project, counted across chat mode AND task mode.
   *
   * Authoritative, and not derivable from `tasks`: a chat-staged batch that's still pending review
   * (or was discarded without saving) has no rows in the live testcases table yet, so summing
   * task.generatedCount over-counts drafts that were never actually saved.
   */
  testcasesCreated: number;
  /**
   * All-time SUM(saved_count)/SUM(generated_count) across every task-board run for this project
   * (chat-created testcases and failed runs excluded — see zyraAgent() on the backend), not
   * derived from `tasks` below, which is capped to the 50 most recently updated rows.
   */
  approvalRate: number | null;
  tasks: AsistenQaTask[];
}

export interface ZyraChatTestcaseRow {
  id?: string | null;
  externalId?: string;
  title: string;
  priority?: string;
  status?: string;
  type?: string;
  preconditions?: string;
  expectedSummary?: string;
  stepsJson?: unknown;
  /**
   * Absent (not "") on a row snapshotted onto a chat message before chatDraftRow carried it — the
   * editor uses that difference to avoid overwriting a draft's real test data with a blank.
   */
  testData?: string;
  /** See AiGeneratedDraft.severity/component — same fields, same server-side chatDraftRow/chatTestcaseRow normalization. */
  severity?: string | null;
  component?: string | null;
  /**
   * "proposed-create" | "proposed-update" | "proposed-archive" mark a row staged for review, not
   * yet saved — see `draftIndex`/`reviewRequestId` below. Anything else (created/updated/archived/
   * moved/suggested) is a row already reflected in the repository.
   */
  action?: string;
  reason?: string;
  /** Position of this row within its review request's drafts — only set on a "proposed-*" row. */
  draftIndex?: number;
  /** The ai_generation_requests id this proposal is staged under — only set on a "proposed-*" row. */
  reviewRequestId?: string;
  /**
   * Which knowledge-base doc/file, Jira ticket, existing test case, or bug actually informed this
   * generated case — resolved and verified server-side (see sanitizeZyraSourceRefs in
   * legacy.service.ts), never a raw, unverified model claim. Always present, [] when the case was
   * not grounded in any specific source.
   */
  sourceRefs?: ZyraSourceRef[];
  /** See AiGeneratedDraft.techniques — same field, same server-side validation, same rendering rule. */
  techniques?: string[];
}

export interface ZyraSourceRef {
  type: "knowledge_document" | "knowledge_file" | "jira_ticket" | "testcase" | "bug";
  id: string;
  title: string;
}

/**
 * Known `ZyraChatMessage.status` values relevant to the Continue affordance. The backend can still
 * send other values (e.g. "sent", "completed") — `status` stays `string` below so an unrecognized one
 * degrades to "no Continue button" rather than a type error.
 */
export const ZYRA_MESSAGE_TIMED_OUT = "timed_out";
/** Set while a Continue resume is running in the background — see continueZyraChatMessage. */
export const ZYRA_MESSAGE_RESUMING = "resuming";
/** How many consecutive timeouts a resume chain tolerates before Continue requires `narrow: true`. */
export const ZYRA_RESUME_ATTEMPT_CAP = 2;

export interface ZyraActivityMeta {
  entityType?: "plan" | "requirement" | "bug" | "run" | "doc_checklist" | "release_readiness" | "qa_assessment" | "report" | "knowledge" | "suite" | "automation" | "performance" | "data_validation" | "ai_eval" | string;
  entityId?: string;
  key?: string;
  name?: string;
  module?: string;
  category?: string;
  environment?: string;
  targetRelease?: string;
  picName?: string;
  priority?: string;
  status?: string;
  action?: "created" | "updated" | "deleted" | string;
}

export interface ZyraChatMessage {
  id: string;
  sessionId: string;
  projectId: string;
  userId: string | null;
  role: "user" | "assistant" | string;
  content: string;
  reasoningSummary: string | null;
  actionType: string | null;
  status: string;
  testcases: ZyraChatTestcaseRow[];
  activity: Array<{ actor?: string; title?: string; detail?: string; createdAt?: string; meta?: ZyraActivityMeta }>;
  createdAt: string;
  /** Set when this message proposed create/update/archive operations awaiting review/Save. */
  reviewRequestId?: string | null;
  /** How many consecutive resume attempts this message's chain has already burned through. */
  resumeAttempt: number;
  /**
   * What Zyra actually did for this request — see zyra-turn-trace.ts on the backend. On a user
   * message it is that request's trace (written step by step while it runs); on an assistant
   * message only when the reply answers no user message of its own (a plan batch, a resumed turn).
   */
  trace?: ZyraTurnTrace | null;
  /** A question Zyra asked with clickable answers — answered by sending `choice` with the next message. */
  options?: ZyraChatOptions | null;
}

/**
 * Clickable answers to a question on an assistant message. `ticket_scope` asks how to handle a
 * request spanning many tickets; `ticket_group` offers tickets a group at a time, each choice carrying
 * the request it sends (`message`). `answeredId` is the choice already acted on.
 */
export interface ZyraChatOptions {
  kind: "ticket_scope" | "ticket_group" | string;
  choices: Array<{ id: string; label: string; description?: string; message?: string }>;
  answeredId: string | null;
}

export type ZyraTraceStepStatus = "active" | "ok" | "empty" | "skipped" | "blocked" | "failed" | "timed_out";
export type ZyraTraceOutcome = "running" | "completed" | "completed_with_errors" | "timed_out" | "failed";

export interface ZyraTraceStep {
  stage: string;
  attempt: number;
  status: ZyraTraceStepStatus;
  meta?: Record<string, unknown>;
  startedAt: string;
  endedAt: string | null;
}

export interface ZyraTurnTrace {
  version: 1;
  outcome: ZyraTraceOutcome;
  startedAt: string;
  endedAt: string | null;
  steps: ZyraTraceStep[];
}

export interface ZyraChatActivePlan {
  planId: string;
  status: "running" | "paused";
  remainingScenarios: string[];
  batchSize: number;
  doneCount: number;
  totalCount: number;
  /** Scenarios that have a test case — what progress shows. doneCount is the batch cursor, which grows with retries. Absent on plans started before it existed. */
  coveredCount?: number;
  /** Tickets planned so far, of the synced tickets in scope — only on plans that walk tickets. */
  ticketsDone?: number;
  ticketsSynced?: number;
}

export interface ZyraChatSession {
  id: string;
  projectId: string;
  userId: string | null;
  title: string;
  createdAt: string;
  updatedAt: string;
  messages?: ZyraChatMessage[];
  activePlan?: ZyraChatActivePlan | null;
  /** Only present on list responses; absent (falsy) on a session just returned from create/get. */
  hasMessages?: boolean;
  /** Set server-side from the script of what the user typed; drives the chat UI language (lib/zyra-i18n.ts). Missing/unknown renders as English. */
  language?: "en" | "ru" | string;
}

export async function getZyraAgent(projectId: string): Promise<ZyraAgentState> {
  return api<ZyraAgentState>(`/api/projects/${projectId}/agents/asistenqa`);
}

export async function testZyraAiConnection(projectId: string): Promise<{ ok: boolean; provider: string; model: string; error?: string; latencyMs: number }> {
  return api(`/api/projects/${projectId}/agents/asistenqa/test`);
}

export async function updateZyraSettings(
  projectId: string,
  data: { testcaseRange?: string; capabilities?: Partial<ZyraCapabilities> }
): Promise<{ testcaseCount: number; testcaseRange: string; capabilities: ZyraCapabilities }> {
  return api<{ testcaseCount: number; testcaseRange: string; capabilities: ZyraCapabilities }>(`/api/projects/${projectId}/agents/asistenqa/settings`, {
    method: "PATCH",
    body: data,
  });
}

export async function listZyraChatSessions(projectId: string): Promise<{ list: ZyraChatSession[] }> {
  return api<{ list: ZyraChatSession[] }>(`/api/projects/${projectId}/agents/asistenqa/chat/sessions`);
}

export async function createZyraChatSession(projectId: string, data: { title?: string } = {}): Promise<ZyraChatSession> {
  return api<ZyraChatSession>(`/api/projects/${projectId}/agents/asistenqa/chat/sessions`, {
    method: "POST",
    body: data,
  });
}

export async function getZyraChatSession(projectId: string, sessionId: string): Promise<ZyraChatSession> {
  return api<ZyraChatSession>(`/api/projects/${projectId}/agents/asistenqa/chat/sessions/${sessionId}`);
}

export async function renameZyraChatSession(projectId: string, sessionId: string, title: string): Promise<ZyraChatSession> {
  return api<ZyraChatSession>(`/api/projects/${projectId}/agents/asistenqa/chat/sessions/${sessionId}`, {
    method: "PATCH",
    body: { title },
  });
}

export async function deleteZyraChatSession(projectId: string, sessionId: string): Promise<{ success: boolean }> {
  return api(`/api/projects/${projectId}/agents/asistenqa/chat/sessions/${sessionId}`, { method: "DELETE" });
}

/**
 * `opts.turnId`, if supplied, lets an already-open (or about-to-open) `GET .../turns/:turnId/events`
 * SSE stream narrate this same request while it runs — see openZyraTurnProgress. Purely additive:
 * the backend route has accepted this since the SSE service was built, this is just the first
 * caller to actually send one. Omitting it reproduces today's behavior exactly.
 */
export async function sendZyraChatMessage(
  projectId: string,
  sessionId: string,
  message: string,
  opts: { turnId?: string; selectedTestcaseIds?: string[] } = {}
): Promise<{ message: ZyraChatMessage; session: ZyraChatSession }> {
  return api(`/api/projects/${projectId}/agents/asistenqa/chat/sessions/${sessionId}/messages`, {
    method: "POST",
    body: {
      message,
      turnId: opts.turnId,
      ...(opts.selectedTestcaseIds?.length ? { selectedTestcaseIds: opts.selectedTestcaseIds } : {}),
    },
  });
}

/** User-message status while its background turn (startZyraChatMessage) is still running. */
export const ZYRA_MESSAGE_PROCESSING = "processing";
/** User-message status when its background turn failed before posting a reply. */
export const ZYRA_MESSAGE_FAILED = "failed";

/**
 * Background form of sendZyraChatMessage — what the chat page uses. Resolves as soon as the server
 * has recorded the message; the turn itself keeps running server-side. A turn can take minutes, and
 * a request held open that long is cut off by Cloudflare at 100 s ("Failed to fetch") even though the
 * backend goes on to save the reply. Watch completion by polling getZyraChatSession until the user
 * message `userMessageId` leaves ZYRA_MESSAGE_PROCESSING (`opts.turnId`'s SSE stream is a bonus).
 */
export async function startZyraChatMessage(
  projectId: string,
  sessionId: string,
  message: string,
  opts: { turnId?: string; choice?: { messageId: string; optionId: string }; selectedTestcaseIds?: string[] } = {}
): Promise<{ accepted: true; userMessageId: string; session: ZyraChatSession }> {
  return api(`/api/projects/${projectId}/agents/asistenqa/chat/sessions/${sessionId}/messages`, {
    method: "POST",
    body: {
      message,
      turnId: opts.turnId,
      background: true,
      ...(opts.choice ? { choice: opts.choice } : {}),
      ...(opts.selectedTestcaseIds?.length ? { selectedTestcaseIds: opts.selectedTestcaseIds } : {}),
    },
  });
}

/**
 * Resumes a turn whose provider call timed out (message.status === ZYRA_MESSAGE_TIMED_OUT) — picks
 * the SAME turn back up server-side (skipping the routing call if it had already resolved a
 * suite/count before generation stalled) rather than re-sending the user's message from scratch.
 *
 * Fire-and-forget: this resolves quickly with `accepted` telling the caller whether ITS click is
 * the one driving the resume (`true`) or someone else already claimed it (`false`, e.g. a
 * double-click or another tab) — either way `session` already reflects current reality (the
 * target message's `status` is `resuming`/`resumed`/`expired`), so the caller should render from
 * that rather than from any local "did I click it" state. The actual resume can take minutes;
 * poll `getZyraChatSession` (or watch `opts.turnId`'s SSE progress stream, if provided) for the
 * eventual `completed`/`timed_out` outcome instead of awaiting it here.
 *
 * `opts.narrow: true` resumes at a smaller batch (`ZYRA_RETRY_BATCH`, 5) instead of the turn's
 * original size — required once `resumeAttempt >= ZYRA_RESUME_ATTEMPT_CAP`, otherwise the request
 * is rejected with `code: "zyra_resume_cap_exceeded"`.
 */
export async function continueZyraChatMessage(
  projectId: string,
  sessionId: string,
  messageId: string,
  opts: { turnId?: string; narrow?: boolean } = {}
): Promise<{ session: ZyraChatSession; accepted: boolean }> {
  return api(`/api/projects/${projectId}/agents/asistenqa/chat/sessions/${sessionId}/messages/${messageId}/continue`, {
    method: "POST",
    body: { turnId: opts.turnId, narrow: opts.narrow },
  });
}

export type ZyraTurnProgressEvent =
  | { kind: "stage"; stage: string; meta?: Record<string, unknown> }
  /** Merges `meta` into the latest step named `stage` ("*" = the open one). */
  | { kind: "update"; stage: string; meta?: Record<string, unknown> }
  /** A test case staged into the turn's review batch the moment the model finished it. */
  | { kind: "draft"; meta?: { reviewRequestId?: string; row?: ZyraChatTestcaseRow; staged?: number; total?: number } }
  | { kind: "complete"; payload: unknown }
  | { kind: "error"; message: string }
  | { kind: "unknown" };

/**
 * Live events of a session's background plan batches (openZyraPlanEvents): a batch's review panel
 * appearing (its message is posted with its first draft), each test case staged into it, the batch
 * finishing. Best-effort, like the turn stream — the session itself stays the source of truth.
 */
export type ZyraPlanEvent =
  | { kind: "batchStarted"; reviewRequestId: string }
  | { kind: "draft"; reviewRequestId: string; row: ZyraChatTestcaseRow; staged: number; total: number }
  | { kind: "batch"; reviewRequestId?: string | null }
  | { kind: "ping" }
  | { kind: "unknown" };

export function openZyraPlanEvents(projectId: string, sessionId: string): EventSource {
  return new EventSource(`${API_BASE}/api/projects/${projectId}/agents/asistenqa/chat/sessions/${sessionId}/plan/events`, { withCredentials: true });
}

/**
 * Best-effort live narration for one turn ("routing…", "generating…") — a pure enhancement over
 * an already-running request (send or continue) that supplied this same `turnId`. Never the source
 * of truth: the caller must still poll/re-fetch the session for the actual result, since this
 * stream can legitimately say nothing (feature flag off, the turn already finished, a network
 * blip) without that meaning anything went wrong. `withCredentials` is required — this is a
 * cross-origin request to API_BASE, and a plain EventSource does not send the session cookie
 * cross-origin without it.
 */
export function openZyraTurnProgress(projectId: string, sessionId: string, turnId: string): EventSource {
  return new EventSource(
    `${API_BASE}/api/projects/${projectId}/agents/asistenqa/chat/sessions/${sessionId}/turns/${turnId}/events`,
    { withCredentials: true }
  );
}

export async function stopZyraChatPlan(projectId: string, sessionId: string): Promise<ZyraChatSession> {
  return api<ZyraChatSession>(`/api/projects/${projectId}/agents/asistenqa/chat/sessions/${sessionId}/stop-plan`, {
    method: "POST",
  });
}

export async function resumeZyraChatPlan(projectId: string, sessionId: string): Promise<ZyraChatSession> {
  return api<ZyraChatSession>(`/api/projects/${projectId}/agents/asistenqa/chat/sessions/${sessionId}/resume-plan`, {
    method: "POST",
  });
}

export async function createAsistenQaTask(
  projectId: string,
  data: {
    story: string;
    context?: string;
    acceptanceCriteria?: string;
    jiraIssueKeys?: string[];
    linearIssueKeys?: string[];
    notionPageIds?: string[];
    knowledgeItemIds?: string[];
    count?: number;
    taskType?: "test_cases" | "requirements";
  }
): Promise<GenerateAiTestCasesResponse & { task: AsistenQaTask; tokenUsage: { input: number; output: number; total: number } }> {
  return api(`/api/projects/${projectId}/agents/asistenqa/tasks`, {
    method: "POST",
    body: data,
  });
}

export async function getAsistenQaTask(projectId: string, taskId: string): Promise<AsistenQaTask> {
  return api<AsistenQaTask>(`/api/projects/${projectId}/agents/asistenqa/tasks/${taskId}`);
}

export async function sendAsistenQaFeedback(
  projectId: string,
  taskId: string,
  data: string | { feedback: string; referenceNote?: string; jiraIssueKeys?: string[]; linearIssueKeys?: string[]; notionPageIds?: string[] }
): Promise<GenerateAiTestCasesResponse & { task: AsistenQaTask; tokenUsage: { input: number; output: number; total: number } }> {
  return api(`/api/projects/${projectId}/agents/asistenqa/tasks/${taskId}/feedback`, {
    method: "POST",
    body: typeof data === "string" ? { feedback: data } : data,
  });
}

export async function deleteAsistenQaTaskDraft(projectId: string, taskId: string, draftIndex: number): Promise<AsistenQaTask> {
  return api<AsistenQaTask>(`/api/projects/${projectId}/agents/asistenqa/tasks/${taskId}/drafts/${draftIndex}`, {
    method: "DELETE",
  });
}

/** Edit one pending draft's fields before Save — the review step's inline-edit action. */
export async function editZyraTaskDraft(
  projectId: string,
  taskId: string,
  draftIndex: number,
  fields: Record<string, unknown>
): Promise<AsistenQaTask> {
  return api<AsistenQaTask>(`/api/projects/${projectId}/agents/asistenqa/tasks/${taskId}/drafts/${draftIndex}`, {
    method: "PATCH",
    body: fields,
  });
}

export async function closeAsistenQaTask(projectId: string, taskId: string): Promise<AsistenQaTask> {
  return api<AsistenQaTask>(`/api/projects/${projectId}/agents/asistenqa/tasks/${taskId}/close`, {
    method: "POST",
  });
}

/** One ticket comment a Zyra save produced (integration_ticket_comments). */
export interface ZyraTicketComment {
  id: string;
  provider: "jira" | "linear" | "notion";
  issueKey: string;
  status: "pending" | "posted" | "failed" | "skipped_disabled" | "skipped_not_connected";
  reason: string | null;
  testcaseCount: number;
  postedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export async function listAsistenQaTaskTicketComments(projectId: string, taskId: string): Promise<ZyraTicketComment[]> {
  const res = await api<{ list: ZyraTicketComment[] }>(`/api/projects/${projectId}/agents/asistenqa/tasks/${taskId}/ticket-comments`);
  return res.list || [];
}

/** Re-sends a failed ticket comment; resolves with its outcome (posted, or failed with the reason). */
export async function retryAsistenQaTicketComment(projectId: string, taskId: string, commentId: string): Promise<ZyraTicketComment> {
  return api<ZyraTicketComment>(`/api/projects/${projectId}/agents/asistenqa/tasks/${taskId}/ticket-comments/${commentId}/retry`, {
    method: "POST",
  });
}

export async function saveAsistenQaTask(
  projectId: string,
  taskId: string,
  data: { selectedDraftIndexes: number[]; suiteId?: string; suiteName?: string }
): Promise<{
  savedCount: number;
  suiteId: string | null;
  testcases: { id: string; externalId: string; title: string; createdAt: string }[];
  /** Chat-staged batches only: drafts left un-saved by a partial selection, still pending review. */
  remaining?: number;
}> {
  return api(`/api/projects/${projectId}/agents/asistenqa/tasks/${taskId}/save`, {
    method: "POST",
    body: data,
  });
}

export interface ZyraFailureTriageResult {
  classification: "application_bug" | "selector_drift" | "flaky_test" | "environment_issue" | "script_bug" | "needs_triage";
  confidence: "high" | "medium" | "low";
  rootCause: string;
  suggestedFix: string;
  bugDraft: {
    title: string;
    description: string;
    stepsToReproduce: string;
    expectedResult: string;
    actualResult: string;
    severity: "critical" | "high" | "medium" | "low";
    priority: "critical" | "high" | "medium" | "low";
  };
  provider: string;
  model: string;
}

export interface ZyraPerformanceInsightsResult {
  healthVerdict: "healthy" | "degraded" | "bottleneck_detected" | "threshold_failed";
  summary: string;
  bottlenecks: string[];
  recommendations: string[];
  recommendedConfig: {
    loadProfile: string;
    vus: number;
    durationSec: number;
    p95ThresholdMs: number;
    maxErrorRate: number;
  };
  provider: string;
  model: string;
}

export interface ZyraTestDataResult {
  summary: string;
  datasets: Array<{
    category: "valid" | "boundary" | "invalid" | "security_edge";
    name: string;
    input: Record<string, unknown>;
    expectedBehavior: string;
  }>;
  playwrightFixtureSnippet: string;
  provider: string;
  model: string;
}

export async function zyraTriageFailure(
  projectId: string,
  data: { runId?: string; executionId?: string; testcaseId?: string }
): Promise<ZyraFailureTriageResult> {
  return api(`/api/projects/${projectId}/agents/asistenqa/triage-failure`, { method: "POST", body: data });
}

export async function zyraAnalyzePerformance(
  projectId: string,
  data: { performanceTestId: string; runId?: string }
): Promise<ZyraPerformanceInsightsResult> {
  return api(`/api/projects/${projectId}/agents/asistenqa/analyze-performance`, { method: "POST", body: data });
}

export async function zyraGenerateTestData(
  projectId: string,
  data: { testcaseId?: string; prompt?: string }
): Promise<ZyraTestDataResult> {
  return api(`/api/projects/${projectId}/agents/asistenqa/generate-test-data`, { method: "POST", body: data });
}

export async function zyraGenerateAutomation(
  projectId: string,
  data: { testcaseId: string; targetUrl: string; instructions?: string | null }
): Promise<TestAgentJobRecord> {
  return api(`/api/projects/${projectId}/agents/asistenqa/generate-automation`, { method: "POST", body: data });
}

