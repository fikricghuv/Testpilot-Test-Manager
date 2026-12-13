import { BadRequestException, ConflictException, HttpException, NotFoundException } from "@nestjs/common";
import { createHash, createHmac, randomBytes, timingSafeEqual } from "crypto";
import type { PoolClient, QueryResultRow } from "pg";
import { ExportLocale } from "../common/export-i18n";
import type { RagRetrievalConfidence } from "../rag/rag.types";
import { CustomFieldWriteContext } from "../custom-fields/custom-fields.service";
import { CustomFieldDefinitionDto } from "../custom-fields/custom-fields.types";

export type Body = Record<string, any>;

/** Everything processZyraSaveEntriesSequential/Batched need that isn't `selected` or `client` itself. */
export type TicketProvider = "jira" | "linear" | "notion";

export const TICKET_PROVIDER_LABELS: Record<TicketProvider, string> = { jira: "Jira", linear: "Linear", notion: "Notion" };

// See getIntegrationConnection: the access token the caller just had refused (401), to force one renewal.
export interface IntegrationConnectionLoadOptions {
  rejectedAccessToken?: string;
}

// Most test cases one ticket auto-comment lists by name (see zyraTicketCommentContent); the rest are
// counted. Keeps a very large save well under Jira's comment size limit.
export const ZYRA_TICKET_COMMENT_MAX_ITEMS = 100;

export interface ZyraSaveEntryContext {
  projectId: string;
  uid: string;
  taskId: string;
  chatSessionId: string | null;
  batchSuiteId: string | null;
  // The task's ticket when it has exactly one (every draft falls back to it); null for a task with
  // several, whose drafts each carry their own key. See zyraDraftTicketLink.
  jiraIssueKey: string | null;
  linearIssueKey: string | null;
  // The task's Notion page (testcases.notion_page_id) when it has exactly one ticket and that ticket
  // is a Notion page, else null: same rule as jiraIssueKey/linearIssueKey.
  notionPageId: string | null;
  // Keyed `jira:<key>` / `linear:<key>` / `notion:<pageId>`, for every ticket the task names.
  ticketUrls: Map<string, string | null>;
  existingLinkedByTicket: Map<string, Body[]>;
  // Mutable per-save state for zyraDraftTicketLink's per-ticket positional pairing.
  linkedPositions: Map<string, number>;
  claimedLinkedIds: Set<string>;
  // Every suite id a create-type entry in this save could target (batchSuiteId, and each draft's
  // own per-entry suiteId), re-validated live under this same transaction — see zyraSaveAttempt's
  // Q11 handling. A suite resolved once, at generation/staging time, can sit unsaved for hours (a
  // chat-staged create batch, or a Task-board batch) and be soft-deleted out from under it before
  // Save; an id absent from this set is treated as gone and the entry falls back to unassigned
  // rather than failing the batch.
  validSuiteIds: Set<string>;
}

/** The four buckets V67's bugs_severity_check allows, and the four the dashboard reports. */
export const BUG_SEVERITIES = ["Critical", "High", "Medium", "Low"] as const;
/*
 * Bug priority — Basecamp 10226247009. Severity is how bad it is, priority is how soon it gets
 * worked on; a cosmetic defect on the signup page is Low severity and P0 priority. P0..P3 is the
 * scale `testcases.priority` already uses, and keeping it distinct from severity's words is what
 * stops rows reading "Critical / Critical" where nobody can tell the two fields apart.
 *
 * Nullable end to end: no priority means nobody has triaged it yet, which is a different fact from
 * "someone decided it is P2".
 */
export const BUG_PRIORITIES = ["P0", "P1", "P2", "P3"] as const;
// A test case whose priority nobody has chosen. A stored value like P0–P3 (VARCHAR(8), so "Not set" fits),
// the default for new cases, and what a tool that has no priority (Qase "Not set") migrates to.
// Deliberately NOT a bug priority: BUG_PRIORITIES stays P0–P3.
export const TESTCASE_PRIORITY_NOT_SET = "Not set";

/** Sentinel `suiteId` query value meaning "test cases with no suite assigned" (suite_id IS NULL). */
export const UNASSIGNED_SUITE_ID = "none";

export interface InvitationRow {
  id: string;
  organization_id: string;
  email: string;
  role: string;
  status: string;
  expires_at: string;
  project_ids: string[];
}

export function normalizeTestcaseIdPrefix(value: unknown): string {
  return String(value || "")
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, "");
}

/**
 * Collapses a title or suite name to the form the import compares on: trimmed, inner runs of
 * whitespace squeezed to one space, lowercased.
 *
 * Deliberately mirrors normalizeTitle/normalizeSuiteName in
 * Testpilot-Frontend/components/ImportTestCasesModal.tsx character for character. The browser used to
 * own both comparisons; it still shows the preview, so if the two ever drift a row would look like
 * a duplicate on one side and a fresh title on the other.
 */
export function normalizeImportName(value: unknown): string {
  return String(value ?? "")
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase();
}

/** Cache key for a suite, which an import identifies by name within its parent rather than by id. */
export function importSuiteKey(name: string, parentId: string | null): string {
  return `${parentId ?? "root"}::${normalizeImportName(name)}`;
}

/** One spreadsheet row that passed validation, with its column values settled and its suite resolved. */
export interface PreparedImportRow {
  rowNumber: number;
  title: string;
  description: string;
  preconditions: string;
  postconditions: string;
  steps: unknown[];
  testData: string;
  priority: string;
  severity: string | null;
  type: string;
  status: string;
  automationStatus: string;
  attachments: string;
  /** Stored on the test case itself, and also the name of the subfolder it goes in. */
  component: string | null;
  estimatedDuration: string | null;
  suiteName: string;
  componentName: string;
  customFieldValues: Body;
  /** The suite the component nests under: the row's own suite, or the folder the user had open. */
  parentSuiteId: string | null;
  /** Where the test case actually lands — the component's suite when it names one, else the parent. */
  suiteId: string | null;
}

/** The parts of an import that are fixed for the whole request, threaded through its helpers. */
export interface ImportContext {
  projectId: string;
  uid: string;
  organizationId: string;
  idPrefix: string;
  defaultSuiteId: string | null;
  suiteIdByKey: Map<string, string>;
  expandSuiteIds: Set<string>;
  customFieldContext: CustomFieldWriteContext | null;
}

/**
 * The per-project aggregate half of projectsOverview's response — everything except the raw project
 * row (name/key/role/...) itself, which always comes fresh from listProjects and is never cached.
 * Identical for every member of a project (see ProjectOverviewCacheService's own doc comment), which
 * is what makes a plain per-project Redis cache of exactly this shape sound.
 */
export interface ProjectOverviewFields {
  testCaseCount: number;
  suiteCount: number;
  teamMembers: { userId: string; name: string }[];
  lastActivityAt: string | null;
  status: "setup_required" | "active" | "configured";
  runCounts: { passed: number; failed: number; blocked: number; skipped: number; total: number } | null;
  currentPassRate: number | null;
  inProgressCyclesCount?: number;
  hasReleaseReadiness?: boolean;
  releaseReadinessDecision?: string | null;
  releaseReadinessSigned?: boolean;
}

export function parseSettings(raw: unknown): Body {
  if (!raw) return {};
  if (typeof raw === "string") {
    try {
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
    } catch {
      return {};
    }
  }
  return typeof raw === "object" && !Array.isArray(raw) ? raw as Body : {};
}

export const ZYRA_AGENT_NAME = "Asisten QA";
export const LEGACY_ZYRA_AGENT_NAME = "Zyra the Edge Hunter";
export const ZYRA_AGENT_NAMES = [ZYRA_AGENT_NAME, "Zyra the Test Generator", LEGACY_ZYRA_AGENT_NAME];

// ai_generation_requests.provider value for a row staged by the archive sweep (sub-task C) rather
// than an LLM call or the chat-staging path — same overload 'zyra_chat' already uses (see
// V107_ai_generation_requests_system_actor.sql's own reasoning for why `provider`, not a new
// column, is the right place for this).
export const ZYRA_ARCHIVE_SWEEP_PROVIDER = "zyra_archive_sweep";

// The fixed technique vocabulary zyraSystemPrompt() instructs the model to tag every draft with
// (ZYRA_TICKET_WORKFLOW.md §6/§8's eight named techniques, plus a fallback). Single source of
// truth for both the prompt text (so the model is told exactly this set, not a paraphrase of it)
// and normalizeZyraTechniques' validation — the two can never drift apart silently since both
// read the same array.
export const ZYRA_TECHNIQUES = [
  "equivalence_partitioning",
  "boundary_value_analysis",
  "decision_table",
  "state_testing",
  "use_case_testing",
  "pairwise_testing",
  "error_guessing",
  "security_perspective",
  "general"
] as const;
export type ZyraTechnique = typeof ZYRA_TECHNIQUES[number];

/** Frontend treats this path as "no custom logo" and renders the theme-aware lockup. */
export const DEFAULT_BRAND_LOGO_URL = "/brand/testpilot-logo-light.svg";

// Optional, best-effort narration for one chat turn — the ZyraOnStage type and the recorder that
// turns these calls into the persisted trace live in zyra-turn-trace.ts. Every function below that
// accepts one defaults it to undefined and calls it with `?.()`. Never awaited, never allowed to
// change control flow: it only ever describes what the turn is already doing.

// A resolved citation attached to a generated test case — which knowledge-base doc/file, Jira
// ticket, existing test case, or bug actually informed it. Resolved once from the exact in-memory
// context objects gathered for the turn (see generateZyraChatTestcasesWithAi), never re-queried
// later, so a citation is a historical record of what informed generation even if the source is
// later edited or deleted.
export type ZyraSourceRef = { type: "knowledge_document" | "knowledge_file" | "jira_ticket" | "testcase" | "bug"; id: string; title: string };

// Optional per-item citation identity, carried alongside the plain {title, content} shape the
// prompt already flattens knowledge into. RAG retrieval already populates this (see
// RetrievedKnowledgeItem in rag.types.ts); the recency/folder-name fallback paths populate it too
// (knowledgeSnapshot/knowledgeFolderSnapshot) so every knowledge item Zyra can read carries an
// identity a generated testcase can cite back to.
export type ZyraKnowledgeCitation = { sourceType: "document" | "file"; sourceId: string };

export type ZyraGenerationInput = {
  story: string;
  context: string;
  acceptanceCriteria: string;
  feedback: string;
  knowledge: Array<{ title: string; content: string; citation?: ZyraKnowledgeCitation }>;
  jira: Array<{ key: string; summary: string; description: string }>;
  linear: Array<{ key: string; summary: string; description: string }>;
  // Optional like `bugs`: every caller that predates Notion keeps compiling and behaving unchanged.
  notion?: Array<{ key: string; summary: string; description: string }>;
  existingTestcases: Array<{ externalId: string; title: string; description: string; priority: string; status: string; stepsSummary: string; component: string }>;
  // Optional and defaulted to [] wherever built, so every existing caller of the functions this
  // type feeds (zyraGenerationContext, generateZyraChatTestcasesWithAi, ...) keeps compiling and
  // behaving unchanged if it never learns about bugs.
  bugs?: Array<{ id: string; title: string; description: string; status: string; priority: string }>;
  requestedCount: number;
  testcaseRange?: string; // "1-10" | "10-30" | "30-50" | "all"
  // How relevant `knowledge` actually is (see RagRetrievalService / RAG_MIN_SIMILARITY /
  // RAG_CONFIDENT_SIMILARITY) — undefined for a caller that never resolved one. Told to the model
  // explicitly in zyraDynamicTaskPrompt so a weak match is written up hedged rather than confidently,
  // the same distinction the reply-shaping in generateZyraChatTestcasesWithAi already makes for what
  // the user sees after the fact.
  knowledgeConfidence?: RagRetrievalConfidence;
  // The language the drafts' prose is written in (zyraLanguageInstruction). Undefined is English,
  // which is what every caller produced before this field existed.
  language?: ExportLocale;
};

export type ZyraAiUsage = {
  input: number;
  output: number;
  total: number;
  cached: number;
};

export type ZyraEvalParseMeta = {
  rawContent: string | null;
  parseMode: "strict" | "repaired" | "salvaged" | "failed";
  parsedCandidates: unknown[];
  salvagedCount: number;
  fallbackFieldsByIndex: string[][];
  finishReason?: string | null;
  providerRequestId?: string | null;
};

export type ZyraAiResult = {
  drafts: Body[];
  usage: ZyraAiUsage;
  requestId?: string;
  evalMeta?: ZyraEvalParseMeta;
};

export type ZyraChatDecision = {
  reply: string;
  reasoningSummary: string;
  actionType: "answer" | "create" | "update" | "archive" | "suite" | "run" | "bug" | "automation" | "performance" | "data_validation" | "ai_eval" | "requirement" | "plan" | "doc_checklist" | "qa_assessment" | "reports" | "knowledge" | "workspace" | "mixed";
  operations: Array<{
    type:
    | "create"
    | "update"
    | "archive"
    | "create_suite"
    | "update_suite"
    | "delete_suite"
    | "move_to_suite"
    | "duplicate_testcase"
    | "restore_testcase"
    | "bulk_update_testcases"
    | "add_testcase_comment"
    | "create_run"
    | "update_run"
    | "delete_run"
    | "remove_run_testcases"
    | "update_execution_status"
    | "assign_run_executions"
    | "share_run"
    | "create_bug"
    | "update_bug"
    | "delete_bug"
    | "link_bug_items"
    | "unlink_bug_item"
    | "add_bug_comment"
    | "bulk_update_bugs"
    | "generate_script"
    | "run_script"
    | "create_performance_test"
    | "update_performance_test"
    | "delete_performance_test"
    | "run_performance_test"
    | "cancel_performance_run"
    | "analyze_performance_test"
    | "set_performance_baseline"
    | "compare_performance_runs"
    | "get_performance_report"
    | "create_data_validation_suite"
    | "update_data_validation_suite"
    | "delete_data_validation_suite"
    | "get_data_validation_report"
    | "triage_data_validation_item"
    | "create_bug_from_validation_diff"
    | "create_ai_eval_target"
    | "update_ai_eval_target"
    | "delete_ai_eval_target"
    | "create_ai_eval_dataset"
    | "update_ai_eval_dataset"
    | "delete_ai_eval_dataset"
    | "trigger_ai_eval_run"
    | "get_ai_eval_report"
    | "submit_ai_eval_review"
    | "create_requirement"
    | "update_requirement"
    | "delete_requirement"
    | "link_requirement_testcases"
    | "unlink_requirement_testcase"
    | "create_plan"
    | "update_plan"
    | "delete_plan"
    | "add_plan_items"
    | "remove_plan_item"
    | "update_qa_plan"
    | "unlink_plan_run"
    | "create_doc_checklist"
    | "update_doc_checklist"
    | "delete_doc_checklist"
    | "seed_doc_checklist"
    | "bulk_update_doc_checklist"
    | "update_release_readiness"
    | "sync_release_defects"
    | "update_qa_assessment"
    | "get_report_summary"
    | "export_report"
    | "get_knowledge_summary"
    | "search_knowledge_base"
    | "create_knowledge_document"
    | "update_knowledge_document"
    | "duplicate_knowledge_document"
    | "move_knowledge_document"
    | "delete_knowledge_document"
    | "create_knowledge_folder"
    | "update_knowledge_folder"
    | "move_knowledge_folder"
    | "delete_knowledge_folder"
    | "approve_ai_memory"
    | "reject_ai_memory"
    | "update_ai_memory_entry"
    | "delete_ai_memory_entry"
    | "add_knowledge_comment"
    | "restore_knowledge_item"
    | "get_workspace_overview"
    | "create_custom_tag"
    | "delete_custom_tag"
    | "send_telegram_summary";
    testcaseId?: string;
    externalId?: string;
    // move_to_suite: testcases to move (by external id and/or internal id), or every existing testcase
    externalIds?: string[];
    testcaseIds?: string[];
    allExisting?: boolean;
    // move_to_suite: every testcase from the most recently generated batch (see
    // "Most recently generated batch" in the prompt) — use instead of externalIds when the
    // user refers to "all"/"the N cases" from a recent generation rather than naming specific ones.
    fromLastPlan?: boolean;
    // create_suite / move_to_suite target (suite is created by name when it does not exist yet)
    suiteName?: string;
    suiteId?: string;
    // create_run / update_run / delete_run target
    runId?: string;
    runName?: string;
    // create_bug / update_bug / delete_bug target
    bugId?: string;
    bugExternalId?: string;
    bugTitle?: string;
    // generate_script / run_script / performance target options
    targetUrl?: string;
    browser?: string;
    instructions?: string;
    performanceTestId?: string;
    performanceTestName?: string;
    draft?: Body;
    fields?: Body;
    reason?: string;
    // update only: why authorZyraUpdates could not write this op's content (timeout/provider error),
    // so the turn says that instead of "the update changed nothing".
    authoringError?: string;
    // update only: the sources authorZyraUpdates' drafting call cited for this change (already
    // resolved against this turn's prompt by sanitizeZyraSourceRefs) — the card's "Context used".
    sourceRefs?: ZyraSourceRef[];
  }>;
  testcases: Body[];
  // Set only when a provider call genuinely never answered within its budget (see
  // ZYRA_ROUTER_TIMEOUT_MS/ZYRA_GENERATE_TIMEOUT_MS) — never for a call that answered with an error.
  // sendZyraChatMessage persists this turn as status 'timed_out' instead of 'completed', and stores
  // resumeCheckpoint so a later POST .../messages/:messageId/continue can pick the SAME turn back up
  // — skipping whatever already succeeded — rather than asking the user to repeat themselves or
  // silently re-running the whole thing (which would double the wait with no more feedback than the
  // first attempt gave). See continueZyraChatMessage.
  timedOut?: boolean;
  resumeCheckpoint?: ZyraResumeCheckpoint;
  // True only when this decision's reply/reasoningSummary were recovered from otherwise-unparseable
  // router JSON via salvageJsonStringFields (see __salvaged on the raw provider response) — even
  // after the one-retry-then-give-up handling in buildZyraChatDecision. Gates
  // zyraFalseCompletionBanner's ALREADY_DISCLOSED bypass: a salvaged reply's own honest-sounding
  // "staged for review" phrasing must never excuse a turn that produced zero real operations.
  __salvaged?: boolean;
  // The sources this turn resolved (its own message's, plus what it carried from the turn before —
  // see ZyraTurnContextRefs). Set by buildZyraChatDecision on every decision it returns, persisted to
  // zyra_chat_messages.context_refs by insertZyraAssistantMessage.
  contextRefs?: ZyraTurnContextRefs;
  // Set by generateZyraChatTestcasesWithAi: per draft (same order as its operations/testcases), the
  // plan-batch scenario number the model said it covers, or null. Read only by the plan flow
  // (zyraPlanBatchOutcome) to tell which scenarios of a batch came back without a draft.
  draftScenarios?: Array<number | null>;
  // A question with clickable answers (see ZyraChatOptions) — persisted by insertZyraAssistantMessage.
  options?: ZyraChatOptions;
  // Set by generateZyraChatTestcasesWithAi when its drafts were staged live, as they were written
  // (createZyraLiveBatch): which review batch holds them, and which of `operations` are already in it.
  liveStaged?: ZyraLiveStaged;
};

// Drafts already staged into a review batch while they were being written — applyZyraChatOperations
// adds only the rest (`skip` = indexes into the decision's operations), into the same batch.
export type ZyraLiveStaged = { reviewRequestId: string; skip: number[]; activity: Body[] };

// Suite lookups shared across one batch's many staging calls (applyZyraChatOperations).
export type ZyraSuiteCache = { byId: Map<string, any>; byName: Map<string, any> };

// Which sources a chat turn resolved, by reference only — re-fetched (project-scoped) by the next
// turn rather than trusted as stored content. Every lookup a turn makes is keyed on its own message
// text, so a follow-up that names nothing ("yes", "generate them", "add negative cases too") would
// otherwise resolve no ticket at all, and every draft citing the ticket the previous turn identified
// was dropped by sanitizeZyraSourceRefs as a label this turn was never shown.
export type ZyraTurnContextRefs = {
  // Explicitly referenced Jira keys (typed into a message, or carried from one that was) — these,
  // unlike relevance matches, also link the drafted testcase (jiraIssueKey) and seed folder lookups.
  jiraIssueKeys: string[];
  // Every Jira ticket the turn read, explicit and relevance-matched.
  jiraKeys: string[];
  // Relevance-matched knowledge (folder + RAG) only — never the recency fallback, which is not a
  // match for anything and would otherwise be carried forward as if it were.
  knowledge: ZyraKnowledgeCitation[];
  knowledgeConfidence: RagRetrievalConfidence;
  bugIds: string[];
};

// The resolved content behind ZyraTurnContextRefs, in the shape the gathering step already uses.
export type ZyraTurnSources = {
  jiraIssueKeys: string[];
  jira: Array<{ key: string; summary: string; description: string }>;
  knowledge: Array<{ title: string; content: string; citation?: ZyraKnowledgeCitation }>;
  knowledgeConfidence: RagRetrievalConfidence;
  bugs: NonNullable<ZyraGenerationInput["bugs"]>;
};

// The router's reading of how many test cases a create asked for. The last two are set only once the
// user has answered the ticket-scope question (zyraTicketScopeQuestion), and either one stops it being
// asked again: `ticketScope` turns the create into a plan over exactly those named tickets
// (startZyraTicketScopedPlan); `scopeDecided` alone is "all the tickets", which the existing paged
// plan already walks page by page.
/*
 * What a create request is FOR, as the router read it — the scope half of "how much work is this",
 * read semantically like requestedCount/exhaustive rather than from keywords:
 *   named        tickets the message itself names
 *   referenced   tickets earlier in the conversation or selected ("all of them", "the selected ones")
 *   all_tickets  every synced ticket / requirement / story in the project
 *   project      the whole project or "everything" without naming tickets (treated like all_tickets)
 *   feature      one feature, area, page, document or folder
 *   unspecified  the user did not say what it is for ("write all test cases")
 */
export const ZYRA_ROUTED_SCOPES = ["named", "referenced", "all_tickets", "project", "feature", "unspecified"] as const;
export type ZyraRoutedScope = (typeof ZYRA_ROUTED_SCOPES)[number];

export type ZyraRoutedCount = {
  requestedCount?: unknown;
  exhaustive?: boolean;
  scope?: ZyraRoutedScope;
  ticketScope?: { ticketKeys: string[] | null; perTicket?: number };
  scopeDecided?: boolean;
};

// zyraTicketScope's answer when a create is worth asking about: the tickets (null: every synced
// one), the estimate's two factors, the per-generation limit it was held to (the project's setting),
// and whether the user left the scope unstated (the clarifying variant of the question).
export type ZyraTicketScopeEstimate = { ticketKeys: string[] | null; ticketCount: number; perTicket: number; limit: number; unspecified: boolean };

// What a ticket-scoped plan pages through (zyraPlanScopedTicketRound): those tickets (null: every
// synced ticket), each planned against `perTicket` scenarios of its own.
export type ZyraPlanTicketScope = { ticketKeys: string[] | null; perTicket: number };

// One planning round, or several merged (zyraPlanFill). `emptyKeys` — tickets that planned nothing —
// only a ticket-scoped plan reports.
export type ZyraPlanRound = { scenarios: string[]; cursor: string | null; hasMore: boolean; tickets: number; emptyKeys?: string[] };

// A question Zyra asks with clickable answers, stored on its message (zyra_chat_messages.options).
// `context` is what acting on an answer needs and stays server-side — zyraPublicOptions strips it.
export type ZyraChatOptions = {
  // "ticket_group" is no longer written (see zyraTicketSelectionPrompt) but older messages still carry it.
  kind: "ticket_scope" | "ticket_selection" | "ticket_group";
  choices: Array<{ id: string; label: string; description?: string; message?: string }>;
  answeredId?: string | null;
  context?: Body;
};

// An answer to a ZyraChatOptions question — the stored question (with its context) and the option picked.
export type ZyraResolvedChoice = { options: ZyraChatOptions; choice: ZyraChatOptions["choices"][number] };

// What continueZyraChatMessage needs to pick a timed-out turn back up without repeating the work
// that already finished. "router" means the routing call itself never answered — there is nothing
// yet to skip, so resuming just retries buildZyraChatDecision from the same user message. "generate"
// means the router DID resolve an intent/suite/count before the drafting call timed out, so resuming
// skips the router entirely and calls generateZyraChatCreateDecision directly with the already-routed
// suite/count — the part of "starting from scratch" this exists to avoid.
export type ZyraResumeCheckpoint = {
  stage: "router" | "generate";
  userMessageId: string;
  message: string;
  routedSuite?: { id?: string; name?: string } | null;
  routedCount?: ZyraRoutedCount;
};

// Shape of applyZyraChatOperations' result that the reply-reconciliation path (finalizeZyraChatReply,
// reconcileZyraReply) reads from. moveBreakdown is the ground-truth per-suite count for whatever
// move_to_suite operations ran this turn — see zyraMoveBreakdown for how it's computed.
export type ZyraAppliedOperations = {
  testcases: Body[];
  activity: Body[];
  moveBreakdown?: Array<{ suiteId: string; suiteName: string; created: boolean; count: number }>;
  reviewRequestId: string | null;
  // Named move_to_suite targets (external id / internal id) that never resolved to a real row —
  // see applyZyraChatOperations' own comment. 0 when every move fully resolved, or when the turn
  // had no move_to_suite operations naming explicit ids at all.
  unresolvedMoveTargetCount?: number;
  // Archives a confirming message applied immediately (see applyZyraChatOperations' archiveConfirmed),
  // so reconcileZyraReply can state what actually happened instead of the model's "staged" wording.
  archivedNowCount?: number;
  // Drafts of a live-staged batch the user saved while it was still being generated: they are no
  // longer in the batch, but they were drafted this turn — counted so the reply doesn't call it partial.
  liveSavedCount?: number;
};

// Structurally satisfied by both DatabaseService and a transaction's PoolClient (both expose this
// query shape) — lets postZyraPlanMessage run either as a plain, unlocked write or as part of the
// locked zyraPlanTransition commit, without two near-duplicate functions.
export type ZyraQueryClient = { query: (text: string, values?: unknown[]) => Promise<{ rows: Body[] }> };

// What the AI router decided this request is (intentFromZyraModelAction). There is no keyword
// classifier producing these — the model reads the request in the context of the conversation and
// the project, and the system dispatches on its answer.
export type ZyraChatIntent = "answer" | "example" | "list" | "create" | "update" | "archive" | "suite" | "run" | "bug" | "automation" | "performance" | "data_validation" | "ai_eval" | "requirement" | "plan" | "doc_checklist" | "qa_assessment" | "reports" | "knowledge" | "workspace" | "jira_pending_testcases";

// Configurable Zyra capabilities (per project, stored under project.settings.zyraAgent.capabilities).
// All default to enabled so existing projects behave unchanged until a user turns one off.
export type ZyraCapabilities = {
  generation: boolean;          // author/generate new testcases (chat "create" + task-board generation)
  knowledgeBase: boolean;       // read the project Knowledge Base into Zyra's context
  testcaseStorage: boolean;     // write to the testcase repository: create / update / archive / bulk
  suiteOperations: boolean;     // create suites and move/assign testcases into suites
  runOperations: boolean;       // create, update, and delete test runs (cycles)
  bugOperations: boolean;       // create, update, and delete bugs
  automationOperations: boolean; // generate/heal and run Playwright scripts for selected test cases
  performanceOperations: boolean; // create, run, and analyze Grafana k6 performance tests
  dataValidationOperations: boolean; // manage Data Validation suites, inspect diffs, triage, and create bugs
  aiEvalOperations: boolean;    // manage AI Feature Evaluation targets, datasets, runs, and human reviews
  manualRequirements: boolean;  // read manual requirements (REQ-MANUAL-*) and coverage counts
  qaAssessment: boolean;        // read QA Assessment risk/handover summary
  releaseReadiness: boolean;    // read release readiness & document checklist
};

export type ZyraChatProjectSnapshot = {
  knowledgeCount: number;
  knowledgeTitles: string[];
  suites: Array<{ id: string; name: string; testCaseCount: number }>;
  testcaseCount: number;
  unassignedTestCaseCount: number;
  linkedJiraTestcaseCount: number;
  jiraConnected: boolean;
  jiraProjectCount: number;
  jiraTicketCount: number;
  pendingJiraTicketCount: number;
  lastJiraSyncAt: string | null;
};

export function camel(key: string): string {
  return key.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());
}

export function toCamel<T extends QueryResultRow>(row: T): Body {
  return Object.fromEntries(Object.entries(row).map(([key, value]) => [camel(key), value]));
}

export function slugify(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(?:^-)|(?:-$)/g, "")
    .slice(0, 64) || "workspace";
}

/** Slug candidates tried per workspace: the bare slug first, then suffixed retries. */
export const ORG_SLUG_ATTEMPTS = 5;

/**
 * Inserts a workspace, giving it a globally-unique slug even when the *name* is already taken.
 *
 * `organizations.slug` is UNIQUE across the whole install, but workspace names are not — and never
 * should be. "QA", "Platform" and "Acme" get picked independently by unrelated signups all over the
 * world. Inserting a bare slugify(name) meant the second such signup died on the unique constraint
 * and surfaced to the user as a server error on an otherwise-valid workspace name.
 *
 * A workspace's identity is its UUID `id` plus its owner row in organization_members — never its
 * name — so the slug is free to carry a random disambiguator. The bare slug is tried first so the
 * first claimant keeps a readable handle; collisions fall back to `<name>-<6 hex>`. Nothing routes
 * or looks up by slug (renaming a workspace already leaves the slug behind), so the suffix is
 * invisible to the product.
 *
 * Each attempt runs inside a SAVEPOINT because both callers insert within a transaction, where a
 * failed statement would otherwise poison every statement after it.
 */
export async function insertOrganization(client: PoolClient, name: string, country: string | null): Promise<string> {
  const base = slugify(name);
  for (let attempt = 0; attempt < ORG_SLUG_ATTEMPTS; attempt++) {
    // 57 chars + "-" + 6 hex keeps every candidate inside slug's VARCHAR(64).
    const slug = attempt === 0 ? base : `${base.slice(0, 57).replace(/-$/, "")}-${randomBytes(3).toString("hex")}`;
    await client.query("SAVEPOINT org_slug");
    try {
      const org = await client.query<{ id: string }>(
        "INSERT INTO organizations (name, slug, country) VALUES ($1, $2, $3) RETURNING id",
        [name, slug, country]
      );
      await client.query("RELEASE SAVEPOINT org_slug");
      return org.rows[0].id;
    } catch (error) {
      await client.query("ROLLBACK TO SAVEPOINT org_slug");
      if ((error as { code?: string })?.code !== "23505") throw error;
    }
  }
  throw new ConflictException({ error: "Could not create the workspace right now. Please try again." });
}

/**
 * Normalizes a self-reported country to an ISO 3166-1 alpha-2 code, or null.
 *
 * Returns null rather than throwing for anything unrecognized: this is a soft signal used only as a
 * pricing-detection fallback, so a junk value should degrade to "not provided" instead of failing an
 * otherwise-valid signup or rename.
 */
export function normalizeCountryCode(value: unknown): string | null {
  const code = String(value ?? "").trim().toUpperCase();
  return /^[A-Z]{2}$/.test(code) ? code : null;
}

/**
 * Every id in this schema is a uuid column, so a malformed id reaches Postgres as a cast error
 * (22P02) and surfaces to the caller as a 500. Ids that arrive from a URL or a request body are
 * checked with this first, so "not-a-uuid" is answered the same way a well-formed id that doesn't
 * exist is — a clean 404/400, not an internal error.
 */
export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * A pagination parameter as a whole number inside its bounds, falling back when it isn't one.
 *
 * `Number("abc")` is NaN, and NaN survives Math.min/Math.max unchanged — so the previous
 * `Math.max(1, Math.min(100, Number(query.limit || 25)))` passed NaN straight into a LIMIT clause and
 * Postgres answered the request with an error. Every paginated endpoint could therefore be turned
 * into a 500 by typing a word into a query string. Non-finite input now reads as "not supplied",
 * which is the same thing a caller who omitted it gets.
 *
 * A limit of 0 is left alone rather than raised to 1: asking for the total without any rows is a
 * legitimate request, and api/testcases.spec.ts pins it as the contract. Only a negative value and a
 * non-number are corrected.
 */
export function pageNumber(value: unknown, fallback: number, min: number, max: number): number {
  const parsed = Number(value);
  const base = Number.isFinite(parsed) ? Math.trunc(parsed) : fallback;
  return Math.min(Math.max(base, min), max);
}

export function isUuid(value: unknown): boolean {
  return UUID_RE.test(String(value ?? ""));
}

// Product-chosen cap (matches PROJECT_NAME_MAX_LENGTH), well under the projects.key VARCHAR(32)
// column. Derived keys use a shorter 16 and leave the rest of that budget for a uniqueness suffix.
export const PROJECT_KEY_MAX_LENGTH = 30;

export function sanitizeKey(value: string): string {
  return value.trim().toUpperCase().replace(/[^A-Z0-9]+/g, "");
}

// Only for a key derived from the project name (body.key omitted) — auto-derived keys are kept
// short for readability, unlike a key the user typed on purpose (see validateProjectKey).
export function projectKey(value: string): string {
  return sanitizeKey(value).slice(0, 16) || "TESTPILOT";
}

/**
 * An explicitly supplied key used to be silently uppercased, stripped of non-alphanumerics, and
 * cut to 16 characters via projectKey() — so typing a 40-character key succeeded but stored only
 * the first 16 sanitized characters with no indication anything was dropped. A key the caller
 * chose on purpose is validated against the real column width instead of silently truncated;
 * only the name-derived fallback keeps the shorter 16-character UX budget.
 */
export function validateProjectKey(rawKey: string | undefined): void {
  if (rawKey === undefined || rawKey === null) return;
  const trimmed = String(rawKey).trim();
  if (!trimmed) return; // blank/omitted key falls back to deriving one from the name
  const sanitized = sanitizeKey(trimmed);
  if (!sanitized) throw new BadRequestException({ error: "Project key must contain at least one letter or number" });
  if (sanitized.length > PROJECT_KEY_MAX_LENGTH) {
    throw new BadRequestException({ error: `Project key must be at most ${PROJECT_KEY_MAX_LENGTH} characters` });
  }
}

export const PROJECT_NAME_MIN_LENGTH = 3;
// Product-chosen cap, well under the projects.name VARCHAR(255) column — this is a UX/display
// limit, not the column limit.
export const PROJECT_NAME_MAX_LENGTH = 100;
export const PROJECT_DESCRIPTION_MAX_LENGTH = 500;

// Mirrors AVATAR_COLORS in Testpilot-Frontend/lib/avatarColors.ts. Every swatch there is chosen to clear
// WCAG AA (4.5:1) under white text, so the project icon picker is restricted to this exact palette
// rather than accepting arbitrary hex — the same reasoning that keeps user/team avatars off free-form
// colors. Two copies (frontend picker, backend guard) rather than a shared package, same as
// PROJECT_NAME_MAX_LENGTH above; keep them in sync if the palette ever changes.
export const PROJECT_ICON_COLORS = ["#7C5FCC", "#4C5FD5", "#1F7A3D", "#1D7FA8", "#A85F06", "#D83A3A"];

// A custom glyph replaces the auto-derived initial on a project's colored badge — meant for one
// emoji or a couple of typed letters, not a label. Grapheme-counted rather than length-counted so a
// single emoji built from multiple code points (a ZWJ sequence, a skin-tone modifier) still counts
// as one character instead of being rejected as "too long".
export const PROJECT_ICON_GLYPH_MAX_GRAPHEMES = 2;
export const PROJECT_ICON_GLYPH_MAX_LENGTH = 16;

export function countGraphemes(value: string): number {
  const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });
  let count = 0;
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  for (const _ of segmenter.segment(value)) count++;
  return count;
}

export type ProjectIcon = { color: string | null; glyph: string | null };

/**
 * Validates the optional `icon` override on create/update. `undefined` means the field was not
 * sent at all — leave whatever is stored alone. `null`, or `{ color: null, glyph: null }`, is how a
 * caller explicitly clears back to the generated placeholder (deterministic color + first initial).
 */
export function validateProjectIcon(raw: unknown): ProjectIcon | undefined {
  if (raw === undefined) return undefined;
  if (raw === null) return { color: null, glyph: null };
  if (typeof raw !== "object" || Array.isArray(raw)) {
    throw new BadRequestException({ error: "icon must be an object with color and/or glyph" });
  }
  const body = raw as Body;
  let color: string | null = null;
  if (body.color !== undefined && body.color !== null && String(body.color).trim() !== "") {
    const candidate = String(body.color).trim();
    const match = PROJECT_ICON_COLORS.find((c) => c.toLowerCase() === candidate.toLowerCase());
    if (!match) throw new BadRequestException({ error: "Icon color must be one of the supported palette colors" });
    color = match;
  }
  let glyph: string | null = null;
  if (body.glyph !== undefined && body.glyph !== null) {
    const trimmed = String(body.glyph).trim();
    if (trimmed) {
      if (/[\u0000-\u001F\u007F]/.test(trimmed)) {
        throw new BadRequestException({ error: "Icon glyph contains unsupported characters" });
      }
      if (trimmed.length > PROJECT_ICON_GLYPH_MAX_LENGTH || countGraphemes(trimmed) > PROJECT_ICON_GLYPH_MAX_GRAPHEMES) {
        throw new BadRequestException({ error: `Icon glyph must be at most ${PROJECT_ICON_GLYPH_MAX_GRAPHEMES} characters` });
      }
      // Uppercased the same way a project key is: toUpperCase() is a no-op on an emoji or digit, so
      // this only ever changes letters. Normalized server-side too, not just in the picker, so a
      // caller posting directly to the API gets the same badge convention as the UI.
      glyph = trimmed.toUpperCase();
    }
  }
  return { color, glyph };
}

export const ENVIRONMENT_NAME_MAX_LENGTH = 50;
export const ENVIRONMENT_URL_MAX_LENGTH = 500;

/**
 * `settings` arrives either as an object (API callers) or a pre-stringified object (the settings
 * screen). Both are stored as a jsonb object; anything else is a 400 rather than a value that
 * silently wipes the blob or lands as a scalar. Also mirrors the UI's testRunEnvironments rules.
 */
export function parseProjectSettingsInput(raw: unknown): Body | undefined {
  if (raw === undefined || raw === null || raw === "") return undefined;
  let value: unknown = raw;
  if (typeof raw === "string") {
    try {
      value = JSON.parse(raw);
    } catch {
      throw new BadRequestException({ error: "settings must be a JSON object" });
    }
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new BadRequestException({ error: "settings must be a JSON object" });
  }
  const settings = value as Body;
  const envs = settings.testRunEnvironments;
  if (envs !== undefined) {
    if (!Array.isArray(envs)) throw new BadRequestException({ error: "testRunEnvironments must be an array" });
    const names = new Set<string>();
    const urls = new Set<string>();
    for (const item of envs) {
      const name = typeof item?.name === "string" ? item.name.trim() : "";
      const url = typeof item?.url === "string" ? item.url.trim() : "";
      if (!name) throw new BadRequestException({ error: "Environment name is required" });
      if (name.length > ENVIRONMENT_NAME_MAX_LENGTH)
        throw new BadRequestException({ error: `Environment name must be at most ${ENVIRONMENT_NAME_MAX_LENGTH} characters` });
      if (!url) throw new BadRequestException({ error: "Environment URL is required" });
      if (url.length > ENVIRONMENT_URL_MAX_LENGTH)
        throw new BadRequestException({ error: `Environment URL must be at most ${ENVIRONMENT_URL_MAX_LENGTH} characters` });
      let protocol = "";
      try {
        protocol = new URL(url).protocol;
      } catch {
        throw new BadRequestException({ error: "Enter a valid URL, e.g. https://staging.example.com" });
      }
      if (protocol !== "http:" && protocol !== "https:")
        throw new BadRequestException({ error: "Environment URL must start with http:// or https://" });
      if (names.has(name.toLowerCase())) throw new BadRequestException({ error: "An environment with this name already exists" });
      if (urls.has(url.toLowerCase())) throw new BadRequestException({ error: "This URL is already added to another environment" });
      names.add(name.toLowerCase());
      urls.add(url.toLowerCase());
    }
  }
  return settings;
}

/** Shared by createProject/updateProject. `name`/`description` undefined means "not being changed". */
export function validateProjectFields(name: string | undefined, description: string | undefined): void {
  if (name !== undefined) {
    const trimmed = name.trim();
    if (!trimmed) throw new BadRequestException({ error: "Project name is required" });
    if (trimmed.length < PROJECT_NAME_MIN_LENGTH) {
      throw new BadRequestException({ error: `Project name must be at least ${PROJECT_NAME_MIN_LENGTH} characters` });
    }
    if (trimmed.length > PROJECT_NAME_MAX_LENGTH) {
      throw new BadRequestException({ error: `Project name must be at most ${PROJECT_NAME_MAX_LENGTH} characters` });
    }
  }
  if (description !== undefined && description.trim().length > PROJECT_DESCRIPTION_MAX_LENGTH) {
    throw new BadRequestException({ error: `Description must be at most ${PROJECT_DESCRIPTION_MAX_LENGTH} characters` });
  }
}

// Matches the organizations.name VARCHAR(255) column. Same reasoning as PROJECT_NAME_MAX_LENGTH:
// past this the INSERT fails with 22001 `value too long for type character varying(255)`, which
// surfaces to the caller as a 500 on what is really a bad request.
export const WORKSPACE_NAME_MAX_LENGTH = 255;

/**
 * Shared by createWorkspace, createOrgAndProject and updateWorkspace, so every path that writes
 * organizations.name is bounded by the column it writes to rather than only the rename path.
 */
export function validateWorkspaceName(name: string, field: "orgName" | "name"): string {
  const trimmed = name.trim();
  if (!trimmed) throw new BadRequestException({ error: `${field} is required` });
  if (trimmed.length > WORKSPACE_NAME_MAX_LENGTH) {
    throw new BadRequestException({ error: `Workspace name must be at most ${WORKSPACE_NAME_MAX_LENGTH} characters` });
  }
  return trimmed;
}

/*
 * The bounded VARCHAR columns behind suites, runs, plans and bugs.
 *
 * Nothing validated these, and the consequence was not a policy gap but a 500: Postgres raises
 * 22001 `value too long for type character varying(N)`, nothing here catches it, and the caller gets
 * an unhandled server error on what is plainly a bad request. That is what Basecamp 10217475765
 * ("Geeting error page while creating test suit") actually was — the card carried no repro, and a
 * 900-character suite name reproduces it every time. The same hole was open on runs, plans and bugs,
 * which is the shape docs/basecamp-bugfix-flow.md warns about: one reported column, several
 * unreported ones beside it.
 *
 * Each limit is the column's own width, so these refuse exactly what the INSERT would refuse.
 * Bounds live next to PROJECT_NAME_MAX_LENGTH and WORKSPACE_NAME_MAX_LENGTH, which solved this for
 * projects and workspaces first; this is that pattern finished off.
 */
export const SUITE_NAME_MAX_LENGTH = 255;           // suites.name
export const SUITE_TEXT_MAX_LENGTH = 20000;         // suites.description / suites.preconditions (TEXT, capped so one request cannot store megabytes)
export const CYCLE_NAME_MAX_LENGTH = 255;           // cycles.name
export const CYCLE_LABEL_MAX_LENGTH = 128;          // cycles.environment / build_version / release_name
export const PLAN_NAME_MAX_LENGTH = 255;            // plans.name
export const PLAN_TARGET_RELEASE_MAX_LENGTH = 128;  // plans.target_release
export const BUG_TITLE_MAX_LENGTH = 512;            // bugs.title
export const BUG_EXTERNAL_URL_MAX_LENGTH = 1024;    // bugs.external_url

/**
 * Refuses a value that would not fit the column it is bound for.
 *
 * `undefined` and `null` mean "not being changed" on the update paths, and every caller here treats
 * an absent field that way (COALESCE), so both pass through untouched. Measured on the trimmed value
 * because that is what the writes store.
 *
 * Note `description` is deliberately absent from every call site below: those columns are TEXT and
 * cannot overflow. Bounding them would be inventing a product rule, and the flow doc records a card
 * that blamed a TEXT description when the real overflow was in a VARCHAR title.
 */
export function validateBoundedField(value: unknown, label: string, max: number): void {
  if (value === undefined || value === null) return;
  if (String(value).trim().length > max) {
    throw new BadRequestException({ error: `${label} must be at most ${max} characters` });
  }
}

export function maskSecret(value: string): string {
  if (!value) return "********";
  const suffix = value.slice(-4);
  return `${"*".repeat(Math.max(8, Math.min(16, value.length - 4)))}${suffix}`;
}

export function estimateTokens(value: string): number {
  return Math.max(1, Math.ceil(value.length / 4));
}

export function normalizeJsonArray(value: unknown): any[] {
  return Array.isArray(value) ? value : [];
}

// Caps text for display without cutting mid-word/mid-sentence: trims back to the last
// whitespace before maxLength and marks the cut with an ellipsis. A plain `.slice(0, n)`
// reads as a bug (e.g. "...so t") rather than an intentional preview.
export function truncateAtWordBoundary(value: string, maxLength: number): string {
  if (value.length <= maxLength) return value;
  const cut = value.slice(0, maxLength);
  const lastBoundary = cut.lastIndexOf(" ");
  const trimmed = lastBoundary > maxLength * 0.6 ? cut.slice(0, lastBoundary) : cut;
  return `${trimmed.trimEnd()}…`;
}

// Renders a stored custom field value into the human-readable form used by CSV/XLSX
// export (option ids resolved to their current labels, multi-select joined with ", ").
export function formatCustomFieldExportValue(definition: CustomFieldDefinitionDto, raw: unknown): string {
  if (raw === undefined || raw === null || raw === "") return "";
  switch (definition.fieldType) {
    case "boolean": {
      const trueFalse = definition.config.displayFormat === "true_false";
      return raw ? (trueFalse ? "True" : "Yes") : trueFalse ? "False" : "No";
    }
    case "single_select": {
      const option = (definition.config.options || []).find((o) => o.id === raw);
      return option?.label || "";
    }
    case "multi_select": {
      const options = definition.config.options || [];
      return (Array.isArray(raw) ? raw : [])
        .map((id) => options.find((o) => o.id === id)?.label || "")
        .filter(Boolean)
        .join(", ");
    }
    case "number":
      return definition.config.unit ? `${raw} ${definition.config.unit}` : String(raw);
    default:
      return String(raw);
  }
}

// Strips path separators/control characters from a folder or document/file name so it's safe
// to use as a zip entry path segment (used only by exportKnowledgeFolder).
export function sanitizeZipEntryName(value: string): string {
  const cleaned = value.replace(/[/\\]+/g, "-").replace(/[\x00-\x1f]/g, "").trim();
  return cleaned || "Untitled";
}

export function escapeJql(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

export type IntegrationProvider = "jira" | "linear" | "notion";

export function assertIntegrationProvider(provider: string): IntegrationProvider {
  if (provider !== "jira" && provider !== "linear" && provider !== "notion") {
    throw new BadRequestException({ error: "Unsupported integration provider." });
  }
  return provider;
}

// ── Archive-sweep sub-task B: normalized live ticket-category lookup ──
// Jira's own vocabulary (statusCategory.key: new/indeterminate/done) and Linear's (state.type:
// backlog/unstarted/started/completed/cancelled) collapse to this one signal — the only thing an
// archive sweep needs to decide anything. See fetchLiveTicketCategory below for the full contract.
export type NormalizedTicketDoneness = "done" | "not_done";

export interface TicketCategoryLookup {
  /** True once the issue itself was resolved (found and readable) — independent of whether its
   *  category mapped to a known bucket. False covers "no connection", "issue not found/inaccessible"
   *  and "the live call itself failed" alike; callers that only care about a done/not-done verdict
   *  should treat every `found: false` the same way: skip this one, don't archive on it. */
  found: boolean;
  /** null whenever `found` is false, OR the issue's own category/type string didn't match any of
   *  the known values this function maps (Jira and Linear each define these as closed, fixed enums
   *  today, so this branch is defensive rather than expected — but an unmapped category must never
   *  silently read as "done": that is the one wrong answer with a destructive consequence). */
  doneness: NormalizedTicketDoneness | null;
  /** The raw statusCategory.key (Jira) or state.type (Linear) string, for logging/audit — present
   *  whenever the issue was found, even if doneness above is null (unmapped). */
  rawCategory: string | null;
  reason: "ok" | "not_connected" | "not_found" | "unmapped_category" | "error";
  /** Only set for reason "error" — a short, truncated diagnostic, never shown to an end user. */
  detail?: string;
}

export const NOT_CONNECTED_RESULT: TicketCategoryLookup = { found: false, doneness: null, rawCategory: null, reason: "not_connected" };
export const NOT_FOUND_RESULT: TicketCategoryLookup = { found: false, doneness: null, rawCategory: null, reason: "not_found" };

/** Best-effort HTTP status extraction from the errors providerTokenFetch/jiraFetch already throw.
 *  Those are BadRequestException({ error: "... failed (${status}).", detail }) — a NestJS
 *  HttpException constructed with an object payload carries that object on `.getResponse()`, not on
 *  `.message` (which Nest defaults to the generic "Bad Request Exception"), so this reads the same
 *  place isReconnectError already does on these exact errors, then string-matches the status back
 *  out of the `error` text — those helpers are shared with several other callers and deliberately
 *  not touched here just to carry a typed status code for this one caller. Falls back to `.message`
 *  for anything that isn't a NestJS HttpException (a plain network-failure Error, for instance). */
export function extractHttpStatus(err: unknown): number | null {
  const response = err instanceof HttpException ? (err.getResponse() as Body) : null;
  const message = String(response?.error || (err instanceof Error ? err.message : String(err)));
  const match = /\((\d{3})\)/.exec(message);
  return match ? Number(match[1]) : null;
}

export const JIRA_OAUTH_SCOPE = "read:jira-work read:jira-user write:jira-work offline_access";
// Notion access tokens never expire; this is what token_expires_at (NOT NULL) holds for them.
export const NOTION_TOKEN_EXPIRES_AT = "2999-12-31T00:00:00.000Z";
export const INTEGRATION_MAPPING_TABLES: Record<IntegrationProvider, string> = {
  jira: "jira_project_mappings",
  linear: "linear_project_mappings",
  notion: "notion_project_mappings"
};
export const LINEAR_OAUTH_SCOPE = "read,write,issues:create,comments:create";

// ── OAuth `state` signing ──
// TestPilot ships one platform-wide OAuth app per provider, so every workspace shares a single
// client_id and redirect_uri. That makes an opaque `state` unsafe: an attacker who completes their
// own Atlassian consent could hand a workspace owner a link to /integrations/callback carrying the
// attacker's `code`, and the owner's session would happily exchange it — binding the attacker's
// Jira site to the victim's workspace. Signing the state with the workspace id pins the callback to
// the workspace that started it.
export const OAUTH_STATE_TTL_MS = 10 * 60 * 1000;

export function oauthStateKey(): Buffer {
  // Derived from the secrets key rather than reusing it directly, so a state signature can never
  // be used as an oracle against the AES key that protects stored tokens.
  return createHash("sha256").update(`testpilot:oauth-state:${process.env.SECRETS_ENCRYPTION_KEY || ""}`).digest();
}

export function signOAuthState(provider: IntegrationProvider, organizationId: string): string {
  const payload = Buffer.from(
    JSON.stringify({ p: provider, o: organizationId, t: Date.now(), n: randomBytes(8).toString("hex") })
  ).toString("base64url");
  const signature = createHmac("sha256", oauthStateKey()).update(payload).digest("base64url");
  // The provider stays in the clear as the first segment: the callback page reads it to know which
  // provider endpoint to POST back to, before anything has been verified.
  return `${provider}.${payload}.${signature}`;
}

export function verifyOAuthState(raw: string, provider: IntegrationProvider, organizationId: string): void {
  const invalid = () => new BadRequestException({ error: "Invalid authorization state. Start the connection again." });
  const parts = String(raw || "").split(".");
  if (parts.length !== 3 || parts[0] !== provider) throw invalid();

  const expected = Buffer.from(createHmac("sha256", oauthStateKey()).update(parts[1]).digest("base64url"));
  const actual = Buffer.from(parts[2]);
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) throw invalid();

  let claims: Body;
  try {
    claims = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
  } catch {
    throw invalid();
  }
  if (claims.p !== provider) throw invalid();
  if (claims.o !== organizationId) {
    throw new BadRequestException({ error: "This authorization was started for a different workspace." });
  }
  if (!Number.isFinite(Number(claims.t)) || Date.now() - Number(claims.t) > OAUTH_STATE_TTL_MS) {
    throw new BadRequestException({ error: "This authorization request expired. Start the connection again." });
  }
}

/*
 * Short-lived, unauthenticated links to one Playwright trace.
 *
 * The trace viewer is Playwright's own web app (trace.playwright.dev). It runs entirely in the
 * viewer's browser and reads the .zip with a plain cross-origin `fetch` — no cookies, no custom
 * headers (verified in its bundled service worker: `new HttpReader(url, { mode: "cors",
 * preventHeadRequest: true })`, so there is no HEAD, no Range request and therefore no preflight).
 *
 * That rules out the ordinary evidence download route, which authorizes with the session cookie
 * and 302s to a private presigned S3 URL: a third-party origin fetching it sends no credentials and
 * gets a 401, and the bucket is not public. Hence this token — the caller proves project access
 * once, over the authenticated route, and receives a signed grant that stands alone for TTL.
 *
 * The grant is deliberately narrow: it names a single attachment, it expires, and the route that
 * redeems it re-checks that the file really is a zip. It is a capability URL for exactly one trace
 * archive, which is why nothing that could be rendered as markup can ever travel through it.
 */
export const TRACE_LINK_TTL_MS = 60 * 60 * 1000;

export function traceLinkKey(): Buffer {
  // Derived rather than reused, for the same reason oauthStateKey() is: a trace signature must not
  // become an oracle against the key protecting stored integration tokens.
  return createHash("sha256").update(`testpilot:trace-link:${process.env.SECRETS_ENCRYPTION_KEY || ""}`).digest();
}

export function signTraceLink(attachmentId: string, executionId: string): string {
  const payload = Buffer.from(JSON.stringify({ a: attachmentId, e: executionId, t: Date.now() })).toString("base64url");
  const signature = createHmac("sha256", traceLinkKey()).update(payload).digest("base64url");
  return `${payload}.${signature}`;
}

/** Throws NotFound — never a 400 — so a tampered token is indistinguishable from a missing file. */
export function verifyTraceLink(raw: string): { attachmentId: string; executionId: string } {
  const invalid = () => new NotFoundException({ error: "This trace link is no longer valid" });
  const parts = String(raw || "").split(".");
  if (parts.length !== 2) throw invalid();

  const expected = Buffer.from(createHmac("sha256", traceLinkKey()).update(parts[0]).digest("base64url"));
  const actual = Buffer.from(parts[1]);
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) throw invalid();

  let claims: Body;
  try {
    claims = JSON.parse(Buffer.from(parts[0], "base64url").toString("utf8"));
  } catch {
    throw invalid();
  }
  if (!Number.isFinite(Number(claims.t)) || Date.now() - Number(claims.t) > TRACE_LINK_TTL_MS) throw invalid();
  if (!isUuid(claims.a) || !isUuid(claims.e)) throw invalid();
  return { attachmentId: String(claims.a), executionId: String(claims.e) };
}

// ─── AI provider catalog ─────────────────────────────────────────────────────
// Adding a provider is a registry entry, not a new branch. Request code dispatches
// on `wire` alone, and three wires cover everything we support:
//   openai    — POST /v1/chat/completions, GET /v1/models, Authorization: Bearer.
//               Most vendors below are wire-identical to OpenAI and need no code.
//   anthropic — POST /v1/messages, x-api-key + anthropic-version, after_id paging.
//   azure     — OpenAI's body shape, but api-key auth, an api-version query param,
//               and *deployment names* in the path rather than model ids.
export type ProviderWire = "openai" | "anthropic" | "azure";

export interface ProviderDefinition {
  label: string;
  wire: ProviderWire;
  /** null = use the wire's own default host. A string prefills the settings form. */
  defaultBaseUrl: string | null;
  /** Per-deployment hosts can't be guessed, so the user must supply one. */
  requiresBaseUrl?: boolean;
  /** Local runtimes accept any key, or none at all. */
  optionalApiKey?: boolean;
  /** Seeds the settings form. Empty where only the operator knows the name. */
  defaultModel: string;
  /**
   * Only used when live discovery is unavailable. Deliberately short: a stale id
   * here recreates the retired-model 404 this whole mechanism exists to prevent,
   * and every provider below serves /v1/models, so this is a rarely-taken path.
   */
  fallbackModels: string[];
}

export const ANTHROPIC_DEFAULT_MODEL = "claude-sonnet-4-6";
export const OPENAI_DEFAULT_MODEL = "gpt-4o";
// Azure pins its data-plane contract by date. Override per key by putting
// ?api-version=... on the stored base URL.
export const AZURE_DEFAULT_API_VERSION = "2024-10-21";

export const PROVIDER_CATALOG: Record<string, ProviderDefinition> = {
  openai: {
    label: "OpenAI",
    wire: "openai",
    defaultBaseUrl: null,
    defaultModel: OPENAI_DEFAULT_MODEL,
    fallbackModels: [OPENAI_DEFAULT_MODEL, "gpt-4.1", "gpt-4.1-mini"]
  },
  anthropic: {
    label: "Anthropic (Claude)",
    wire: "anthropic",
    defaultBaseUrl: null,
    defaultModel: ANTHROPIC_DEFAULT_MODEL,
    fallbackModels: [ANTHROPIC_DEFAULT_MODEL, "claude-haiku-4-5"]
  },
  google: {
    label: "Google (Gemini)",
    wire: "openai",
    // Gemini's OpenAI-compatible surface, not the native generateContent API —
    // it keeps Gemini on the same wire as everything else.
    defaultBaseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    defaultModel: "gemini-2.0-flash",
    fallbackModels: []
  },
  groq: {
    label: "Groq",
    wire: "openai",
    defaultBaseUrl: "https://api.groq.com/openai/v1",
    defaultModel: "llama-3.3-70b-versatile",
    fallbackModels: []
  },
  mistral: {
    label: "Mistral",
    wire: "openai",
    defaultBaseUrl: "https://api.mistral.ai/v1",
    defaultModel: "mistral-large-latest",
    fallbackModels: []
  },
  deepseek: {
    label: "DeepSeek",
    wire: "openai",
    defaultBaseUrl: "https://api.deepseek.com/v1",
    defaultModel: "deepseek-chat",
    fallbackModels: []
  },
  xai: {
    label: "xAI (Grok)",
    wire: "openai",
    defaultBaseUrl: "https://api.x.ai/v1",
    defaultModel: "",
    fallbackModels: []
  },
  openrouter: {
    label: "OpenRouter",
    wire: "openai",
    defaultBaseUrl: "https://openrouter.ai/api/v1",
    // OpenRouter addresses models as vendor/model across hundreds of options,
    // so discovery matters more here than a seeded default.
    defaultModel: "",
    fallbackModels: []
  },
  together: {
    label: "Together AI",
    wire: "openai",
    defaultBaseUrl: "https://api.together.xyz/v1",
    defaultModel: "",
    fallbackModels: []
  },
  fireworks: {
    label: "Fireworks AI",
    wire: "openai",
    defaultBaseUrl: "https://api.fireworks.ai/inference/v1",
    defaultModel: "",
    fallbackModels: []
  },
  ollama: {
    label: "Ollama (self-hosted)",
    wire: "openai",
    defaultBaseUrl: "http://localhost:11434/v1",
    optionalApiKey: true,
    defaultModel: "",
    fallbackModels: []
  },
  lmstudio: {
    label: "LM Studio (self-hosted)",
    wire: "openai",
    defaultBaseUrl: "http://localhost:1234/v1",
    optionalApiKey: true,
    defaultModel: "",
    fallbackModels: []
  },
  vllm: {
    label: "vLLM (self-hosted)",
    wire: "openai",
    defaultBaseUrl: "http://localhost:8000/v1",
    optionalApiKey: true,
    defaultModel: "",
    fallbackModels: []
  },
  "azure-openai": {
    label: "Azure OpenAI",
    wire: "azure",
    // https://<resource>.openai.azure.com — per-resource, so it can't be defaulted.
    defaultBaseUrl: null,
    requiresBaseUrl: true,
    // Azure routes by deployment name, which the operator chooses; there is no
    // meaningful default and discovery returns deployments rather than model ids.
    defaultModel: "",
    fallbackModels: []
  }
};

export function providerDefinition(provider: string): ProviderDefinition | null {
  return PROVIDER_CATALOG[String(provider || "").trim().toLowerCase()] || null;
}

/** Unknown providers are user-defined gateways, which are OpenAI-wire by convention. */
export function providerWire(provider: string): ProviderWire {
  return providerDefinition(provider)?.wire || "openai";
}

export function isCatalogProvider(provider: string): boolean {
  return providerDefinition(provider) !== null;
}

/** The effective base URL: an explicit override, else the catalog default. */
export function resolveProviderBaseUrl(provider: string, storedBaseUrl?: string | null): string | null {
  const explicit = String(storedBaseUrl || "").trim();
  if (explicit) return trimTrailingSlashes(explicit);
  return providerDefinition(provider)?.defaultBaseUrl ?? null;
}

export function normalizeProviderModel(provider: string, model?: string | null): string {
  const value = String(model || "").trim();
  if (providerWire(provider) === "anthropic") {
    const aliases: Record<string, string> = {
      "": ANTHROPIC_DEFAULT_MODEL,
      "claude-sonnet": ANTHROPIC_DEFAULT_MODEL,
      "claude-sonnet-4": ANTHROPIC_DEFAULT_MODEL,
      "claude-4-sonnet": ANTHROPIC_DEFAULT_MODEL,
      "sonnet": ANTHROPIC_DEFAULT_MODEL,
      "sonnet-4": ANTHROPIC_DEFAULT_MODEL,
      "claude-sonnet-4-20250514": ANTHROPIC_DEFAULT_MODEL,
      // Retired snapshots — Anthropic 404s these ("model: <id>"), so remap rather
      // than pass them through: workspaces that saved one before it was retired
      // keep working instead of failing every AI call.
      "claude-3.5-sonnet": ANTHROPIC_DEFAULT_MODEL,
      "claude-3-5-sonnet": ANTHROPIC_DEFAULT_MODEL,
      "claude-3-5-sonnet-20241022": ANTHROPIC_DEFAULT_MODEL,
      "claude-3-7-sonnet": ANTHROPIC_DEFAULT_MODEL,
      "claude-3-7-sonnet-20250219": ANTHROPIC_DEFAULT_MODEL
    };
    return aliases[value.toLowerCase()] || value;
  }
  return value || providerDefinition(provider)?.defaultModel || OPENAI_DEFAULT_MODEL;
}

export function providerModelCandidates(provider: string, model?: string | null): string[] {
  const normalized = normalizeProviderModel(provider, model);
  // Every entry must be a currently-served model. A retired id burns a candidate
  // slot on a guaranteed 404 and, because the retry loop only reports the *last*
  // status, buries the real failure behind "model: <retired id>".
  const seed = providerDefinition(provider)?.defaultModel || "";
  return Array.from(new Set([normalized, seed].filter(Boolean)));
}

export function trimTrailingSlashes(value: string): string {
  let end = value.length;
  while (end > 0 && value[end - 1] === "/") end -= 1;
  return value.slice(0, end);
}

export function normalizeChatCompletionsUrl(baseUrl?: string | null): string {
  const value = String(baseUrl || "").trim();
  if (!value) return "https://api.openai.com/v1/chat/completions";
  const trimmed = trimTrailingSlashes(value);
  if (trimmed.endsWith("/chat/completions")) return trimmed;
  if (trimmed.endsWith("/v1")) return `${trimmed}/chat/completions`;
  return `${trimmed}/v1/chat/completions`;
}

export function normalizeAudioTranscriptionsUrl(baseUrl?: string | null): string {
  const value = String(baseUrl || "").trim();
  if (!value) return "https://api.openai.com/v1/audio/transcriptions";
  const trimmed = trimTrailingSlashes(value);
  if (trimmed.endsWith("/audio/transcriptions")) return trimmed;
  if (trimmed.endsWith("/v1")) return `${trimmed}/audio/transcriptions`;
  return `${trimmed}/v1/audio/transcriptions`;
}

export function normalizeAnthropicMessagesUrl(baseUrl?: string | null): string {
  const value = String(baseUrl || "").trim();
  if (!value) return "https://api.anthropic.com/v1/messages";
  const trimmed = trimTrailingSlashes(value);
  if (trimmed.endsWith("/messages")) return trimmed;
  if (trimmed.endsWith("/v1")) return `${trimmed}/messages`;
  return `${trimmed}/v1/messages`;
}

export function normalizeModelsListUrl(provider: string, baseUrl?: string | null): string {
  const resolved = resolveProviderBaseUrl(provider, baseUrl);
  if (providerWire(provider) === "azure") {
    // Azure serves deployments, not model ids — a deployment name is what the chat
    // path actually addresses, so that list is the one worth showing.
    return azureDataPlaneUrl(resolved || "", "deployments");
  }
  if (!resolved) {
    return providerWire(provider) === "anthropic"
      ? "https://api.anthropic.com/v1/models"
      : "https://api.openai.com/v1/models";
  }
  if (resolved.endsWith("/models")) return resolved;
  if (resolved.endsWith("/v1")) return `${resolved}/models`;
  return `${resolved}/v1/models`;
}

// Azure addresses everything under /openai on a per-resource host and requires an
// api-version on every data-plane call. Honour one already present on the stored
// base URL so a workspace can pin a contract version without a schema change.
export function azureDataPlaneUrl(baseUrl: string, suffix: string): string {
  const [rawRoot, rawQuery = ""] = String(baseUrl || "").split("?");
  const params = new URLSearchParams(rawQuery);
  if (!params.get("api-version")) params.set("api-version", AZURE_DEFAULT_API_VERSION);
  const root = trimTrailingSlashes(rawRoot).replace(/\/openai$/, "");
  return `${root}/openai/${suffix}?${params.toString()}`;
}

export function providerFallbackModels(provider: string): string[] {
  return providerDefinition(provider)?.fallbackModels || [];
}

/**
 * Chat endpoint for the OpenAI and Azure wires. `model` is only consulted for Azure,
 * which routes by deployment name in the path rather than by a body field.
 * The anthropic wire has its own endpoint — see normalizeAnthropicMessagesUrl.
 */
export function providerChatUrl(provider: string, baseUrl?: string | null, model?: string): string {
  const resolved = resolveProviderBaseUrl(provider, baseUrl);
  if (providerWire(provider) === "azure") {
    return azureDataPlaneUrl(resolved || "", `deployments/${encodeURIComponent(String(model || ""))}/chat/completions`);
  }
  return normalizeChatCompletionsUrl(resolved);
}

export function normalizeAnthropicMessagesUrlFor(provider: string, baseUrl?: string | null): string {
  return normalizeAnthropicMessagesUrl(resolveProviderBaseUrl(provider, baseUrl));
}

// /v1/models returns every served model, including embeddings, audio and image
// endpoints that can't answer a chat request. Keep only the conversational ones.
//
// The exclusion list is provider-agnostic and safe everywhere. The positive allowlist
// is NOT: it encodes OpenAI's own naming, so it may only be applied to OpenAI itself.
// Every other OpenAI-wire provider names models freely (llama-3.3-70b-versatile,
// mistral-large, deepseek-chat), and matching them against gpt/o-series prefixes
// would filter the entire catalogue away and report "no chat-capable models".
export function isChatCapableModelId(provider: string, id: string): boolean {
  const value = id.toLowerCase();
  if (providerWire(provider) === "anthropic") return value.startsWith("claude");
  if (/embedding|audio|realtime|image|tts|whisper|moderation|transcribe|rerank|dall-e|guard/.test(value)) return false;
  return provider === "openai" ? /^(gpt|o[1-4]|chatgpt)/.test(value) : true;
}

