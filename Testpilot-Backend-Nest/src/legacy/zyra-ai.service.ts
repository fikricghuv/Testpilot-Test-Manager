import { BadRequestException, forwardRef, Inject, Injectable, Logger } from "@nestjs/common";
import type { PoolClient, QueryResultRow } from "pg";
import { DatabaseService } from "../database/database.service";
import { RagRetrievalService } from "../rag/rag-retrieval.service";
import { ProjectLookupService } from "../request-cache/project-lookup.service";
import { safeFetch } from "../common/safe-fetch";
import type { RagRetrievalConfidence } from "../rag/rag.types";
import { recordGeneration, type TurnHandle } from "../observability/ai-trace";
import { EXPORT_LOCALES, ExportLocale } from "../common/export-i18n";
import { notionPageKey } from "../integration-sync/notion-api";
import { zyraPublicOptions as zyraPublicOptionsHelper } from "./zyra-chat-session.service";
import { localizeZyraTaskEntry } from "./zyra-task-activity-ru";
import { zyraDraftSink, zyraLiveDraftFeed } from "./zyra-draft-stream";
import { type ZyraOnStage } from "./zyra-turn-trace";
import { zyraReplyLanguage } from "./zyra-language-context";
import {
  buildZyraPostApplyFacts,
  finalizeZyraChatReply as finalizeZyraChatReplyGuard,
  isZyraTestcaseTable as isZyraTestcaseTableGuard,
  reconcileZyraReply as reconcileZyraReplyGuard,
  stripZyraTestcaseTables as stripZyraTestcaseTablesGuard,
  zyraMoveBreakdownSuffix as zyraMoveBreakdownSuffixGuard,
} from "./zyra-reply-guards";
import { foldRu, ZYRA_RU, ZYRA_RU_AFFIRMATIVE, ZYRA_RU_OFFER, ZYRA_RU_STAGED_AWAITING } from "./zyra-replies-ru";
import { IntegrationsLegacyService } from "./integrations-legacy.service";
import { BUG_SEVERITIES, normalizeAnthropicMessagesUrl, normalizeAnthropicMessagesUrlFor, normalizeJsonArray, providerChatUrl, providerDefinition, providerModelCandidates, providerWire, toCamel, TESTCASE_PRIORITY_NOT_SET, ZYRA_ROUTED_SCOPES, ZYRA_TECHNIQUES, type Body, type ZyraAiResult, type ZyraAppliedOperations, type ZyraCapabilities, type ZyraChatDecision, type ZyraChatIntent, type ZyraChatProjectSnapshot, type ZyraEvalParseMeta, type ZyraGenerationInput, type ZyraKnowledgeCitation, type ZyraSourceRef, type ZyraRoutedCount, type ZyraRoutedScope, type ZyraTechnique, type ZyraTicketScopeEstimate, type ZyraTurnContextRefs } from "./legacy.helpers";
import { LegacyService } from "./legacy.service";

@Injectable()
export class ZyraAiService {
  private readonly logger = new Logger(ZyraAiService.name);

  constructor(
    private readonly db: DatabaseService,
    private readonly ragRetrieval: RagRetrievalService,
    private readonly projectLookup: ProjectLookupService,
    @Inject(forwardRef(() => IntegrationsLegacyService)) private readonly integrations: IntegrationsLegacyService,
    @Inject(forwardRef(() => LegacyService)) private readonly legacy: LegacyService
  ) {}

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
    const provider = String(params.provider || "openai").toLowerCase();
    if (providerWire(provider) === "anthropic") return this.generateZyraWithAnthropic(params);
    return this.generateZyraWithOpenAi(params);
  }

  zyraSystemPrompt(): string {
    return [
      "You are Asisten QA, an AI testcase generation agent.",
      "Generate practical, detailed QA testcases from the supplied product story, user context, Jira/Linear tickets, knowledge-base sources, Asisten QA memory, and existing testcase repository context.",
      "When a knowledge-base or ticket source states a specific value — a timeout, limit, threshold, format, count, or other concrete number or rule — use that exact value in the relevant testcase's steps, test data, or expected result. Never substitute a generic or invented placeholder value when the sources already gave you the real one.",
      "Review existing testcases before generating. Do not duplicate existing coverage; instead fill gaps, deepen weak coverage, or create clearly distinct edge cases.",
      "Apply these test design techniques wherever they genuinely fit the ticket's actual fields and flows — skip only the ones that truly don't apply, not by default:",
      "- Equivalence Partitioning: for each meaningful input, split it into valid and invalid classes and draft one representative case per class.",
      "- Boundary Value Analysis: for each bounded, numeric, or length-limited field, test exactly at and immediately beside each boundary (min-1, min, min+1, max-1, max, max+1).",
      "- Decision Table Testing: when multiple conditions or business rules interact, enumerate the meaningfully distinct combinations as rows and draft one case per row.",
      "- State Testing: for any status or lifecycle field, cover every valid transition plus at least one invalid or blocked transition attempt.",
      "- Use Case Testing: cover the primary end-to-end flow plus at least one alternate or exception flow.",
      "- Pairwise Testing: when several independent input dimensions exist and full combinatorial coverage is impractical, choose a representative combination set that covers every pair of dimension values at least once.",
      "- Error Guessing: add cases for likely failure modes a formal technique above wouldn't surface — double-submit, empty/null state, malformed input, a network failure mid-action, concurrent edits.",
      "- Security Perspective: check auth/authorization boundaries, input sanitization, and data exposure for anything OWASP-relevant the ticket's surface touches.",
      `Return only valid JSON matching this shape: {"drafts":[{"title":"","preconditions":"","stepsJson":"[]","testData":"","expectedSummary":"","priority":"P1|P2|P3","severity":"Critical|High|Medium|Low","component":"","tags":[""],"sourceRefs":[""],"techniques":[""]}]}`,
      `For every draft, set techniques to the technique(s) from this exact set that produced it: ${ZYRA_TECHNIQUES.join(", ")}. Use "general" only when a draft genuinely doesn't map to any technique above; list more than one when several genuinely apply.`,
      `severity is blast radius if this scenario fails in production — Critical/High/Medium/Low — and must be judged independently of priority (priority is scheduling urgency; a P3 case can still be Critical severity, e.g. a rarely-hit but catastrophic data-loss path). Choose exactly one of the four values; never invent a fifth.`,
      "component is the feature area or module this testcase exercises (e.g. \"Auth\", \"Billing\", \"Checkout\"). Existing testcases below list their own component — reuse one of those exact names whenever this draft genuinely belongs to that same area, instead of inventing a new, similarly-named one. Only introduce a new component name when none of the existing ones actually fit.",
      "Each source below (knowledge base, Jira/Linear tickets, existing testcases, related bugs) is given a label, e.g. 'KB 2', 'HBP-14', 'AIP-TC-73', 'BUG 3'. For every draft, set sourceRefs to the exact labels of the sources that draft actually draws on — copy the label text exactly as given, do not invent or paraphrase one. Leave sourceRefs an empty array when a draft is not grounded in any specific source (general QA practice only).",
      "Do not include markdown fences, explanations, comments, or text before or after the JSON object.",
      "stepsJson must be a JSON string containing an array of step objects with stepNumber, action, and expectedResult fields.",
      "testData is the concrete input values, sample records, or setup-specific data the test needs (e.g. specific usernames, amounts, file formats) — leave it an empty string only when the case genuinely needs no specific data beyond what the steps already state."
    ].join("\n");
  }

  zyraStaticSourcePrompt(input: ZyraGenerationInput): string {
    const knowledge = input.knowledge.length
      ? input.knowledge.map((item, index) => `KB ${index + 1}: ${item.title}\n${item.content}`).join("\n\n")
      : "No knowledge-base notes were available.";
    const jira = input.jira.length
      ? input.jira.map((item) => `${item.key}: ${item.summary}\n${item.description}`).join("\n\n")
      : "No Jira tickets were selected.";
    const linear = input.linear.length
      ? input.linear.map((item) => `${item.key}: ${item.summary}\n${item.description}`).join("\n\n")
      : "No Linear tickets were selected.";
    // Only present when a Notion page was selected, so a prompt without one is byte-identical to before.
    const notion = input.notion?.length ? input.notion.map((item) => `${item.key}: ${item.summary}\n${item.description}`).join("\n\n") : "";
    const existingTestcases = input.existingTestcases.length
      ? input.existingTestcases.map((item) => `${item.externalId}: ${item.title}\nPriority: ${item.priority}; Status: ${item.status}; Component: ${item.component || "unset"}\n${item.description}\nSteps: ${item.stepsSummary}`).join("\n\n")
      : "No existing testcases were available.";
    const bugs = input.bugs?.length
      ? input.bugs.map((item, index) => `BUG ${index + 1}: ${item.title}\nStatus: ${item.status}; Priority: ${item.priority || "unset"}\n${item.description}`).join("\n\n")
      : "No related bugs were found.";
    return [
      "Static project sources for prompt caching:",
      "Knowledge base (cite by its 'KB N' label):",
      knowledge,
      "Jira tickets (cite by its ticket key):",
      jira,
      "Linear tickets (cite by its ticket key):",
      linear,
      ...(notion ? ["Notion pages (cite by its page key):", notion] : []),
      "Existing testcases to review for context and duplicate avoidance (cite by its external id):",
      existingTestcases,
      "Related bugs from this project's bug tracker (cite by its 'BUG N' label):",
      bugs
    ].join("\n\n");
  }

  // The exact set of labels a draft's sourceRefs may legally cite for one generation call — built
  // from the same arrays zyraStaticSourcePrompt renders into the prompt, in the same order, so "KB
  // 2" always means the same item the model was actually shown. Never trust the model's own claim
  // beyond this set (see sanitizeZyraSourceRefs) — the same principle reconcileZyraReply already
  // applies to completion claims, extended to citations: an unverifiable claim is worse than none.
  zyraSourceRefIndex(input: Pick<ZyraGenerationInput, "knowledge" | "jira" | "existingTestcases"> & Partial<Pick<ZyraGenerationInput, "bugs">>): Map<string, ZyraSourceRef> {
    const index = new Map<string, ZyraSourceRef>();
    input.knowledge.forEach((item, i) => {
      if (!item.citation) return; // synthetic/marker rows (e.g. an empty folder banner) have nothing to cite
      const label = `KB ${i + 1}`;
      index.set(label, {
        type: item.citation.sourceType === "file" ? "knowledge_file" : "knowledge_document",
        id: item.citation.sourceId,
        title: item.title
      });
    });
    input.jira.forEach((item) => {
      if (!item.key) return;
      index.set(item.key, { type: "jira_ticket", id: item.key, title: item.summary });
    });
    input.existingTestcases.forEach((item) => {
      if (!item.externalId) return;
      index.set(item.externalId, { type: "testcase", id: item.externalId, title: item.title });
    });
    (input.bugs || []).forEach((item, i) => {
      if (!item.id) return;
      index.set(`BUG ${i + 1}`, { type: "bug", id: item.id, title: item.title });
    });
    // Aliases for a KB item: its own title, and the ticket-style key its title starts with. Synced
    // Jira/Linear documents are titled like "QAB-242: LIN-02: Add a New Employee", and the test cases
    // they produced say "[QAB-242] …", so a model citing that document writes "QAB-242" or the title
    // as often as "KB 2" — every one of those was dropped, and the card read "No specific source
    // cited". An alias only ever points at an item that was shown, and never displaces a real label
    // (a Jira key, a test case id, "KB N", "BUG N"), which are all set above first.
    input.knowledge.forEach((item, i) => {
      if (!item.citation) return;
      const ref = index.get(`KB ${i + 1}`);
      if (!ref) return;
      const title = String(item.title || "").trim();
      const leadingKey = /^([A-Za-z][A-Za-z0-9]*-\d+)\b/.exec(title)?.[1];
      for (const alias of [title, leadingKey]) {
        if (alias && !index.has(alias)) index.set(alias, ref);
      }
    });
    return index;
  }

  // Filters a draft's model-reported sourceRefs down to labels that were genuinely offered in this
  // turn's prompt, and resolves the survivors to their full {type, id, title}. A label the model
  // invents (or copies from a different turn's transcript) is dropped silently — never surfaced —
  // exactly like reconcileZyraReply drops an unverifiable completion claim rather than passing it
  // through. Pure function: no I/O, no DB, safe to unit test directly against a fixed index.
  //
  // Matching tolerates how a model actually writes a label it was given, not only the exact text:
  // case and spacing ("KB1", "kb 1"), a hyphen in a KB/BUG label ("KB-1"), a title trailing the
  // label ("KB 1: Refund policy", "AIP-TC-73 — Successful login"), or an object ({label|id|key|ref}).
  // Exact-only matching dropped such citations silently, and the draft showed "No specific source
  // cited" though it was grounded. The resolved source is still always one from `knownRefs`, so
  // nothing outside this turn's prompt can be cited.
  static sanitizeZyraSourceRefs(rawRefs: unknown, knownRefs: Map<string, ZyraSourceRef>): ZyraSourceRef[] {
    if (!Array.isArray(rawRefs)) return [];
    const canonical = (label: string) => label.toUpperCase().replace(/\s+/g, "").replace(/^(KB|BUG)-(?=\d+$)/, "$1");
    const byCanonical = new Map<string, string>();
    for (const label of knownRefs.keys()) byCanonical.set(canonical(label), label);
    const resolve = (text: string): string | undefined => {
      if (knownRefs.has(text)) return text;
      // The label itself, then the label with a trailing title cut off at the first ":", dash
      // separator, "|" or "(" — external ids keep their own internal hyphens ("AIP-TC-73").
      const head = text.split(/\s*[:|(]\s*|\s+[-–—]\s+|\s*[–—]\s*/)[0];
      return byCanonical.get(canonical(text)) ?? byCanonical.get(canonical(head));
    };
    const resolved: ZyraSourceRef[] = [];
    const seen = new Set<string>();
    for (const raw of rawRefs.slice(0, 20)) {
      const value = raw && typeof raw === "object"
        ? (raw as Body).label ?? (raw as Body).id ?? (raw as Body).key ?? (raw as Body).ref
        : raw;
      if (typeof value !== "string" && typeof value !== "number") continue;
      const text = String(value).trim();
      if (!text) continue;
      const label = resolve(text);
      if (!label) continue;
      // De-duplicated by the source itself: "KB 2" and its alias "QAB-242" are one citation.
      const ref = knownRefs.get(label)!;
      const key = `${ref.type}:${ref.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      resolved.push(ref);
    }
    return resolved;
  }

  // Guards the plain create/update endpoints' sourceRefs input the same way sanitizeZyraSourceRefs
  // guards Zyra's own output. Zyra's citations are already verified against zyraSourceRefIndex before
  // they ever reach a testcases row, but a raw REST/MCP call has no such check — and this column is
  // now rendered and clickable in the repository table and detail panel, not just flashed in a
  // transient review screen, so a malformed or oversized array can no longer be silently trusted.
  // Same 20-entry cap as sanitizeZyraSourceRefs; entries missing a valid type/id are dropped rather
  // than rejecting the whole request, matching how every other optional field on this endpoint
  // already behaves (see insertTestCaseWithClient's own `body.x || y` defaulting).
  static sanitizeSourceRefsInput(raw: unknown): ZyraSourceRef[] {
    const validTypes = new Set(["knowledge_document", "knowledge_file", "jira_ticket", "testcase", "bug"]);
    if (!Array.isArray(raw)) return [];
    const resolved: ZyraSourceRef[] = [];
    for (const entry of raw.slice(0, 20)) {
      if (!entry || typeof entry !== "object") continue;
      const type = (entry as Body).type;
      const id = (entry as Body).id;
      if (typeof type !== "string" || !validTypes.has(type)) continue;
      if (typeof id !== "string" || !id.trim()) continue;
      const title = typeof (entry as Body).title === "string" ? (entry as Body).title.trim() : "";
      resolved.push({ type: type as ZyraSourceRef["type"], id: id.trim(), title: title || id.trim() });
    }
    return resolved;
  }

  // requestedCount is each tier's upper bound, not a midpoint: normalizeAiDrafts keeps at most that
  // many drafts, so anything lower silently discards cases the instruction told the model it could
  // write (10-30 used to stop at 25, 30-50 at 40).
  testcaseRangeConfig(range: string): { requestedCount: number; instruction: string } {
    switch (range) {
      case "1-10":
        return { requestedCount: 10, instruction: "Generate between 1 and 10 testcases. Prioritise quality and relevance; include edge cases only where genuinely important." };
      case "10-30":
        return { requestedCount: 30, instruction: "Generate between 10 and 30 testcases. Cover the main flows, key edge cases, negative scenarios, and important variations. Aim for at least 10 distinct testcases and do not exceed 30." };
      case "all":
        return { requestedCount: 50, instruction: "Generate as many testcases as possible — cover every applicable flow, edge case, boundary value, negative path, and variation. Be exhaustive and do not cap yourself." };
      case "30-50":
      default: // unset or unrecognized values resolve to the product default (30-50)
        return { requestedCount: 50, instruction: "Generate between 30 and 50 testcases. Cover primary flows, edge cases, negative scenarios, boundary values, and meaningful variations for thorough coverage. Aim for at least 30 distinct testcases and do not exceed 50." };
    }
  }

  zyraDynamicTaskPrompt(input: ZyraGenerationInput): string {
    const instruction = input.testcaseRange
      ? this.testcaseRangeConfig(input.testcaseRange).instruction
      : `Generate exactly ${input.requestedCount} testcase drafts.`;
    // "8 items" and "8 items, top score 0.31" used to be indistinguishable to the model — it wrote
    // with the same confidence regardless of whether the knowledge base gave it a strong match or a
    // barely-related one. Only fires when knowledge is the ONLY grounding (no Jira/bug already
    // backing this — see the identical condition in generateZyraChatTestcasesWithAi's own
    // weaklyGrounded, which shapes the reply the user sees; this shapes what the model itself does).
    //
    // Both notes hedge only what the sources DON'T state. They used to hedge everything ("prefer
    // generic-but-correct steps", "treat this as general practice"), and being the last instruction
    // in the prompt they overrode the system prompt's use-the-exact-value rule — so a keyword-matched
    // document stating "sessions expire after 20 minutes" still produced "verify the session times
    // out". A value a source actually states is not invented detail, however the source was found.
    const statedValuesRule = "Where one of these sources does apply and states an exact value or rule — a number, limit, duration, range, format, date, allowed or disallowed value, error message or code — use it exactly as stated in the relevant steps, test data and expected results.";
    const groundingNote = input.knowledgeConfidence === "weak"
      ? `The knowledge base sources above are only a loose match for this request, not a confident one — check that each one really applies before relying on it. ${statedValuesRule} For anything no source states, make the assumption explicit rather than inventing specifics.`
      : input.knowledgeConfidence === "none" && input.knowledge.length > 0
        ? `The knowledge base sources above were not matched to this request by search — they're shown in case one still applies. ${statedValuesRule} Otherwise write from general practice, and never present an invented specific as this team's requirement.`
        : "";
    return [
      instruction,
      `Story:\n${input.story}`,
      input.acceptanceCriteria ? `Acceptance criteria:\n${input.acceptanceCriteria}` : "",
      input.context ? `User context:\n${input.context}` : "",
      input.feedback ? `Reviewer feedback to apply to this same task:\n${input.feedback}` : "",
      "For every draft, use the selected knowledge, Jira context, Zyra memory, and existing testcase repository context.",
      "Make sure every draft is specific, detailed, testable, and not a duplicate of existing testcases or another generated draft.",
      groundingNote,
      ZyraAiService.zyraLanguageInstruction(input.language)
    ].filter(Boolean).join("\n\n");
  }

  /*
   * Asks for the drafts' prose in the user's language (see V132_zyra_generation_language.sql for
   * where it comes from). It goes here, in the per-request dynamic prompt, not in zyraSystemPrompt:
   * the system prompt and the static source block are prompt-cached per project, and a per-language
   * line there would split that cache by language for no gain. Placed last so it is the final word,
   * the same reason groundingNote sits where it does.
   *
   * Everything machine-read stays English: the JSON keys, priority and severity (normalizeAiDrafts /
   * normalizeZyraSeverity accept only the English values and would drop "Высокая" to null), the
   * technique names, and the source labels that sanitizeZyraSourceRefs matches verbatim.
   */
  /** A stored `language` column read back as a supported locale; anything else (NULL, a typo) is English. */
  static zyraStoredLanguage(value: unknown): ExportLocale {
    return (EXPORT_LOCALES as readonly string[]).includes(String(value)) ? (value as ExportLocale) : "en";
  }

  async zyraSessionLanguage(projectId: string, sessionId: string): Promise<ExportLocale> {
    const res = await this.db.query<{ language: string }>(
      "SELECT language FROM zyra_chat_sessions WHERE id = $1 AND project_id = $2",
      [sessionId, projectId]
    );
    return ZyraAiService.zyraStoredLanguage(res.rows[0]?.language);
  }

  /*
   * Records the language of the message that is about to start chat work on this session, before
   * that work is detached. Called only after the caller's own access check. Null — a message that
   * carries no language signal — leaves the stored language as it is.
   */
  async rememberZyraSessionLanguage(projectId: string, sessionId: string, language: ExportLocale | null): Promise<void> {
    if (!language) return;
    await this.db.query(
      "UPDATE zyra_chat_sessions SET language = $3 WHERE id = $1 AND project_id = $2 AND language IS DISTINCT FROM $3",
      [sessionId, projectId, language]
    );
  }

  /*
   * The chat router's counterpart to zyraLanguageInstruction: the `reply` (and reasoningSummary) the
   * user reads, in the session's language. The router decides actions, so every machine-read field
   * of its envelope stays as specified. Empty for English, so an English turn's prompt is unchanged.
   *
   * The wording rule matters as much as the language: the English prompt forbids past-tense
   * "created/saved" claims about staged work, and reconcileZyraReply polices it with
   * ZYRA_COMPLETION_CLAIM — which only knows English verbs. ZYRA_COMPLETION_CLAIM_RU is the Russian
   * counterpart; this instruction tells the model the same rule in Russian terms so it rarely fires.
   */
  static zyraReplyLanguageInstruction(language: ExportLocale | undefined): string {
    if (language !== "ru") return "";
    return [
      "",
      "LANGUAGE: the user is writing in Russian. Write the reply and reasoningSummary fields in Russian.",
      "Keep everything else exactly as specified above, in English: the JSON keys, action, actionType, operation types, and any suite name, external id or other value copied from the context.",
      "The staged-work rule applies in Russian too: describe drafts as 'подготовлены'/'предложены' and staged for review ('ожидают проверки'), never as 'созданы', 'сохранены', 'добавлены', 'обновлены' or 'архивированы'."
    ].join("\n");
  }

  static zyraLanguageInstruction(language: ExportLocale | undefined): string {
    if (language !== "ru") return "";
    return [
      "Write every draft in Russian: title, preconditions, each step's action and expectedResult inside stepsJson, testData, and expectedSummary.",
      "For component, reuse an existing component name exactly as written when the draft belongs to that area; only a new component name is written in Russian.",
      "Keep these exactly as specified, in English, whatever the language: the JSON keys, priority (P1/P2/P3), severity (Critical/High/Medium/Low), the technique names, and the sourceRefs labels.",
      "Values the sources state — names, error messages, codes, URLs, field labels as they appear in the product — are copied as written, not translated."
    ].join("\n");
  }

  /**
   * Validates a draft's `techniques` against ZYRA_TECHNIQUES rather than trusting the model's
   * output blindly. Tagging is an enhancement, never a blocking requirement (standing error-
   * handling bar) — every input shape degrades to `["general"]` instead of throwing: missing
   * field, non-array, empty array, every entry unrecognized. An unrecognized entry is dropped and
   * logged (visibility into model drift) rather than surfaced or failing the draft; recognized
   * entries are deduped but otherwise all kept, since a case can genuinely combine techniques
   * (e.g. a boundary case for a field only reachable via a specific status transition).
   */
  normalizeZyraTechniques(raw: unknown): ZyraTechnique[] {
    if (!Array.isArray(raw) || raw.length === 0) return ["general"];
    const known = new Set<string>(ZYRA_TECHNIQUES);
    const valid: ZyraTechnique[] = [];
    const seen = new Set<string>();
    for (const entry of raw) {
      const value = String(entry ?? "").trim().toLowerCase();
      if (!value || seen.has(value)) continue;
      if (!known.has(value)) {
        this.logger.warn(`Zyra draft used an unrecognized technique tag "${value.slice(0, 80)}" — dropped, not surfaced`);
        continue;
      }
      seen.add(value);
      valid.push(value as ZyraTechnique);
    }
    return valid.length ? valid : ["general"];
  }

  /**
   * Validates a draft's `severity` against the same fixed vocabulary the manual create/edit form
   * uses (TESTCASE_SEVERITIES in testcases/page.tsx — "Same vocabulary as bugs.severity" per that
   * file's own comment; BUG_SEVERITIES is reused here rather than duplicated, so the two can never
   * drift apart). A strict allow-list, not a synonym map: a model returning "Blocker"/"P1"/"Urgent"
   * is discarded to null rather than guessed at, matching this generation path's standing rule that
   * an unrecognized field value is dropped, never invented into something plausible-looking.
   */
  normalizeZyraSeverity(raw: unknown): string | null {
    const value = String(raw ?? "").trim();
    if (!value) return null;
    return BUG_SEVERITIES.find((severity) => severity.toLowerCase() === value.toLowerCase()) || null;
  }

  /**
   * `component` is free text (testcases.component VARCHAR(255), no CHECK constraint — see
   * TESTCASE_FIELD_LIMITS), so this only trims and bounds it to the column width rather than
   * validating against a fixed set. Truncating (not rejecting) an over-long value keeps a single
   * verbose field from discarding an otherwise-good draft.
   */
  normalizeZyraComponent(raw: unknown): string | null {
    const value = String(raw ?? "").trim();
    if (!value) return null;
    const max = LegacyService.TESTCASE_FIELD_LIMITS.find((limit) => limit.field === "component")?.max ?? 255;
    return value.slice(0, max);
  }

  normalizeAiDrafts(raw: unknown, requestedCount: number): Body[] {
    return this.parseAndNormalizeZyraDrafts(raw, requestedCount).drafts;
  }

  parseAndNormalizeZyraDrafts(
    raw: unknown,
    requestedCount: number
  ): { drafts: Body[]; evalMeta: ZyraEvalParseMeta } {
    const rawContent = typeof raw === "string" ? raw : raw === undefined || raw === null ? null : JSON.stringify(raw);
    const extracted = this.extractAiDraftCandidatesWithMeta(raw);
    const candidates = ZyraAiService.stripZyraNulDeep(extracted.candidates);
    if (!candidates.length) {
      const err = new BadRequestException({ error: "AI testcase generation returned no testcase drafts" });
      throw Object.assign(err, {
        zyraEvalMeta: {
          rawContent,
          parseMode: extracted.parseMode,
          parsedCandidates: [],
          salvagedCount: 0,
          fallbackFieldsByIndex: []
        } satisfies ZyraEvalParseMeta
      });
    }
    const fallbackFieldsByIndex: string[][] = [];
    const drafts = candidates.slice(0, requestedCount).map((item, index) => {
      const draft = item as Body;
      const fallbacks: string[] = [];
      if (!String(draft.title || "").trim()) fallbacks.push("title");
      if (!String(draft.preconditions || "").trim()) fallbacks.push("preconditions");
      if (!String(draft.expectedSummary || draft.expected || "").trim()) fallbacks.push("expectedSummary");
      fallbackFieldsByIndex.push(fallbacks);
      const tags = Array.isArray(draft.tags) ? draft.tags.map(String) : ["zyra"];
      return {
        title: String(draft.title || `Generated testcase ${index + 1}`).slice(0, 240),
        preconditions: String(draft.preconditions || "Required test data and user permissions are available."),
        stepsJson: typeof draft.stepsJson === "string" ? draft.stepsJson : JSON.stringify(draft.steps || []),
        testData: String(draft.testData || ""),
        expectedSummary: String(draft.expectedSummary || draft.expected || "The workflow behaves as expected."),
        priority: String(draft.priority || (index < 2 ? "P1" : "P2")),
        // Basecamp: "[Zyra] Severity and Component Are Missing in Generated Test Cases" — the model
        // is now asked for both (zyraSystemPrompt) and this is where the raw answer is validated
        // before it ever reaches a payload. Both default to null (same as a blank manual field),
        // never block the draft.
        severity: this.normalizeZyraSeverity(draft.severity),
        component: this.normalizeZyraComponent(draft.component),
        tags,
        techniques: this.normalizeZyraTechniques(draft.techniques),
        // Raw, unvalidated labels straight from the model — sanitizeZyraSourceRefs (called by
        // whichever generation path has the turn's known-label index in scope) is what turns this
        // into a trustworthy citation list. Never rendered or persisted as-is.
        sourceRefs: Array.isArray(draft.sourceRefs) ? draft.sourceRefs : [],
        // Only a plan batch asks for it (zyraBatchMessage): which listed scenario this draft covers.
        // Added only when present, so every other generation path's drafts are unchanged.
        ...(Number.isInteger(Number(draft.scenario)) && Number(draft.scenario) > 0 ? { scenario: Number(draft.scenario) } : {})
      };
    });
    return {
      drafts,
      evalMeta: {
        rawContent,
        parseMode: extracted.parseMode,
        parsedCandidates: candidates,
        salvagedCount: extracted.parseMode === "salvaged" ? candidates.length : 0,
        fallbackFieldsByIndex
      }
    };
  }

  extractAiDraftCandidatesWithMeta(raw: unknown): {
    candidates: unknown[];
    parseMode: "strict" | "repaired" | "salvaged" | "failed";
  } {
    if (typeof raw !== "string") {
      const list = Array.isArray(raw) ? raw : normalizeJsonArray((raw as Body)?.drafts);
      return { candidates: list, parseMode: list.length ? "strict" : "failed" };
    }
    const text = this.extractJsonPayload(raw);
    if (!text) return { candidates: [], parseMode: "failed" };
    const strategies: Array<{ candidateText: string; mode: "strict" | "repaired" }> = [
      { candidateText: text, mode: "strict" },
      { candidateText: this.repairLooseJson(text), mode: "repaired" }
    ];
    for (const { candidateText, mode } of strategies) {
      try {
        const parsed = JSON.parse(candidateText);
        const list = Array.isArray(parsed) ? parsed : normalizeJsonArray((parsed as Body)?.drafts);
        if (list.length) return { candidates: list, parseMode: mode };
      } catch { /* fall through to per-object salvage */ }
    }
    const salvaged = this.salvageDraftObjects(text);
    return { candidates: salvaged, parseMode: salvaged.length ? "salvaged" : "failed" };
  }

  // Strict parse -> repaired parse (same repair parseModelJson uses for chat replies, since
  // models produce the same "almost valid JSON" here — an unescaped quote or literal newline
  // inside a long stepsJson/expectedSummary string) -> per-object salvage. The salvage step
  // matters on its own: a response cut off mid-array by a token limit is not fixable by
  // re-escaping characters, but the complete draft objects earlier in the array still are.
  // Only when every strategy yields zero drafts does the caller see "no testcase drafts" —
  // one bad character (or a truncated final entry) no longer fails the whole batch.
  extractAiDraftCandidates(raw: unknown): unknown[] {
    return this.extractAiDraftCandidatesWithMeta(raw).candidates;
  }

  // Walks the "drafts" (or top-level) array and parses each top-level {...} entry on its own,
  // keeping whichever ones are complete/valid and dropping only the broken one — which is
  // always at most the final entry when the cause is truncation.
  salvageDraftObjects(text: string): unknown[] {
    const arrayStart = text.indexOf("[");
    if (arrayStart < 0) return [];
    const drafts: unknown[] = [];
    let index = arrayStart + 1;
    while (index < text.length) {
      while (index < text.length && /[\s,]/.test(text[index])) index += 1;
      if (text[index] !== "{") break;
      const objectText = this.extractBalancedJson(text.slice(index));
      if (!objectText) break; // truncated mid-object — nothing further is recoverable
      try {
        drafts.push(JSON.parse(objectText));
      } catch {
        try {
          drafts.push(JSON.parse(this.repairLooseJson(objectText)));
        } catch { /* drop this one malformed draft, keep the rest */ }
      }
      index += objectText.length;
    }
    return drafts;
  }

  /*
   * PostgreSQL cannot store the NUL character — not in a TEXT column, and not as `\u0000` inside
   * JSONB ("unsupported Unicode escape sequence"). A model writing a null-byte input test (the prompt
   * asks for input-sanitization cases) puts exactly that in a draft's test data or steps, and the whole
   * batch then failed at staging with nothing saved — the turn reported as failed after minutes of
   * generation (2026-10-13). Dropped here, where every model reply is parsed, so nothing downstream
   * ever sees one. Only a real `\u0000` escape goes: `\\u0000` (an escaped backslash, then literal
   * text) is left as written.
   */
  static stripZyraNul(text: string): string {
    return text.replace(/(?<!\\)((?:\\\\)*)\\u0000/gi, "$1").replace(/\u0000/g, "");
  }

  /*
   * stripZyraNul over every string of a parsed model reply, at any depth. The reply's own text is not
   * enough: a draft's steps are JSON inside a string ("stepsJson"), whose `\u0000` survives the outer
   * parse as text and turns into a real NUL only when staging parses the steps (safeSteps) — the second
   * "unsupported Unicode escape sequence" failure, the same day. Stripping each parsed string removes
   * it at every level the reply nests.
   */
  static stripZyraNulDeep<T>(value: T): T {
    if (typeof value === "string") return ZyraAiService.stripZyraNul(value) as T;
    if (Array.isArray(value)) return value.map((item) => ZyraAiService.stripZyraNulDeep(item)) as T;
    if (value && typeof value === "object") {
      return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([key, item]) => [key, ZyraAiService.stripZyraNulDeep(item)])) as T;
    }
    return value;
  }

  extractJsonPayload(raw: string): string {
    const text = ZyraAiService.stripZyraNul(raw).trim();
    if (!text) return text;
    const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
    const candidate = (fenced?.[1] || text).trim();
    if (candidate.startsWith("{") || candidate.startsWith("[")) {
      const balanced = this.extractBalancedJson(candidate);
      if (balanced) return balanced;
    }
    const firstObject = candidate.indexOf("{");
    const firstArray = candidate.indexOf("[");
    const starts = [firstObject, firstArray].filter((index) => index >= 0);
    if (!starts.length) return candidate;
    const start = Math.min(...starts);
    return this.extractBalancedJson(candidate.slice(start)) || candidate.slice(start).trim();
  }

  extractBalancedJson(text: string): string | null {
    const open = text[0];
    const close = open === "{" ? "}" : open === "[" ? "]" : "";
    if (!close) return null;
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let index = 0; index < text.length; index += 1) {
      const char = text[index];
      if (inString) {
        if (escaped) escaped = false;
        else if (char === "\\") escaped = true;
        else if (char === "\"") inString = false;
        continue;
      }
      if (char === "\"") {
        inString = true;
        continue;
      }
      if (char === open) depth += 1;
      else if (char === close) {
        depth -= 1;
        if (depth === 0) return text.slice(0, index + 1);
      }
    }
    return null;
  }

  // Models routinely emit *almost* valid JSON: an unescaped quote or a literal newline
  // inside a long markdown string value. Strict JSON.parse rejects the whole payload, and
  // without this repair the raw envelope leaks into the chat as the visible reply.
  // Walks the text and escapes control chars plus any quote that is not a real terminator
  // (a terminator is followed only by whitespace and one of , : } ] or end of input).
  repairLooseJson(text: string): string {
    const out: string[] = [];
    let inString = false;
    let escaped = false;
    for (let index = 0; index < text.length; index += 1) {
      const char = text[index];
      if (!inString) {
        out.push(char);
        if (char === "\"") inString = true;
        continue;
      }
      if (escaped) {
        out.push(char);
        escaped = false;
        continue;
      }
      if (char === "\\") {
        out.push(char);
        escaped = true;
        continue;
      }
      if (char === "\"") {
        let lookahead = index + 1;
        while (lookahead < text.length && /\s/.test(text[lookahead])) lookahead += 1;
        const next = text[lookahead];
        if (lookahead >= text.length || next === "," || next === ":" || next === "}" || next === "]") {
          out.push(char);
          inString = false;
        } else {
          out.push("\\\"");
        }
        continue;
      }
      if (char === "\n") out.push("\\n");
      else if (char === "\r") out.push("\\r");
      else if (char === "\t") out.push("\\t");
      else if (char < " ") out.push(" ");
      else out.push(char);
    }
    return out.join("");
  }

  // Last resort when even the repaired payload will not parse: pull the string fields we
  // actually render straight out of the text so the user still sees prose, never an envelope.
  salvageJsonStringFields(text: string, fields: string[]): Body | null {
    const salvaged: Body = {};
    for (const field of fields) {
      const start = text.indexOf(`"${field}"`);
      if (start < 0) continue;
      const colon = text.indexOf(":", start + field.length + 2);
      if (colon < 0) continue;
      let cursor = colon + 1;
      while (cursor < text.length && /\s/.test(text[cursor])) cursor += 1;
      if (text[cursor] !== "\"") continue;
      cursor += 1;
      const chars: string[] = [];
      let escaped = false;
      for (; cursor < text.length; cursor += 1) {
        const char = text[cursor];
        if (escaped) {
          if (char === "n") chars.push("\n");
          else if (char === "r") chars.push("\r");
          else if (char === "t") chars.push("\t");
          else chars.push(char);
          escaped = false;
          continue;
        }
        if (char === "\\") {
          escaped = true;
          continue;
        }
        if (char === "\"") {
          let lookahead = cursor + 1;
          while (lookahead < text.length && /\s/.test(text[lookahead])) lookahead += 1;
          const next = text[lookahead];
          if (lookahead >= text.length || next === "," || next === "}") break;
        }
        chars.push(char);
      }
      const value = chars.join("").trim();
      if (value) salvaged[field] = value;
    }
    if (!Object.keys(salvaged).length) return null;
    // Marks the fragment as recovered rather than a clean parse, so callers (and reconcileZyraReply)
    // can tell that action/operations/testcases were lost to truncation, not genuinely absent.
    // Double-underscore prefix (matching __zyraUsage) deliberately: a bare "salvaged" key is a name a
    // model could plausibly hallucinate into an otherwise-clean JSON response, which would falsely
    // mark a genuine answer as needing the retry/honesty handling below — see buildZyraChatDecision.
    salvaged.__salvaged = true;
    return salvaged;
  }

  // Strict parse → repaired parse → textual field salvage. Returns null only when the text
  // holds no recoverable JSON object at all, which callers surface as plain prose.
  parseModelJson(raw: string, salvageFields: string[] = ["reply", "reasoningSummary"]): Body | null {
    return ZyraAiService.stripZyraNulDeep(this.parseModelJsonRaw(raw, salvageFields));
  }

  parseModelJsonRaw(raw: string, salvageFields: string[]): Body | null {
    const payload = this.extractJsonPayload(String(raw || "").trim());
    if (!payload) return null;
    try {
      const parsed = JSON.parse(payload) as Body;
      if (parsed && typeof parsed === "object") return parsed;
    } catch { /* fall through to repair */ }
    try {
      const parsed = JSON.parse(this.repairLooseJson(payload)) as Body;
      if (parsed && typeof parsed === "object") return parsed;
    } catch { /* fall through to field salvage */ }
    return this.salvageJsonStringFields(payload, salvageFields);
  }

  // Plain JSON-mode completion for internal tool calls that need a small, arbitrary JSON
  // shape (not the fixed Zyra chat decision schema) — used to plan the scenario todo list
  // for "all possible cases" generation without pulling in the full chat-decision prompt.
  async zyraJsonCompletion(provider: string, model: string, key: Body, systemPrompt: string, userPrompt: string): Promise<Body> {
    if (providerWire(provider) === "anthropic") {
      const res = await safeFetch(normalizeAnthropicMessagesUrlFor(provider, key.base_url), {
        method: "POST",
        headers: this.legacy.providerAuthHeaders(provider, key.api_key, key.auth_header_name, key.auth_scheme),
        body: JSON.stringify({
          model: providerModelCandidates(provider, model)[0],
          // Sized for ZYRA_PLAN_MAX_SCENARIOS (100) short labels. At 2000, a full 100-label plan could
          // truncate mid-array, fail to parse, and silently fall back to a single batch of 10.
          max_tokens: 4000,
          system: [{ type: "text", text: systemPrompt }],
          messages: [{ role: "user", content: userPrompt }]
        }),
        signal: ZyraAiService.zyraProviderSignal(ZyraAiService.ZYRA_ROUTER_TIMEOUT_MS)
      });
      if (!res.ok) {
        const errBody = await res.json().catch(() => ({} as Body)) as Body;
        const rawMessage = String(errBody.error?.message || errBody.error || res.status);
        throw new Error(this.legacy.describeProviderError("anthropic", res.status, rawMessage) || `Anthropic request failed: ${rawMessage}`);
      }
      const data = await res.json() as Body;
      const text = normalizeJsonArray(data.content).map((item: Body) => item?.text || "").join("\n");
      const parsed = this.parseModelJson(text, []);
      if (!parsed) throw new Error("Anthropic returned no parseable JSON.");
      const usage = data.usage || {};
      const cached = Number(usage.cache_read_input_tokens || 0) + Number(usage.cache_creation_input_tokens || 0);
      const input = Number(usage.input_tokens || 0) + cached;
      const output = Number(usage.output_tokens || 0);
      return { ...parsed, __zyraUsage: { input, output, total: input + output } };
    }
    const headers = this.legacy.providerAuthHeaders(provider, String(key.api_key || ""), key.auth_header_name, key.auth_scheme);
    const res = await safeFetch(providerChatUrl(provider, key.base_url, model), {
      method: "POST",
      headers,
      body: JSON.stringify({
        model,
        response_format: { type: "json_object" },
        temperature: 0.2,
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: userPrompt }
        ]
      }),
      signal: ZyraAiService.zyraProviderSignal(ZyraAiService.ZYRA_ROUTER_TIMEOUT_MS)
    });
    if (!res.ok) {
      const errBody = await res.json().catch(() => ({} as Body)) as Body;
      const rawMessage = String(errBody.error?.message || errBody.error || res.status);
      throw new Error(this.legacy.describeProviderError(String(key.provider || "openai"), res.status, rawMessage) || `OpenAI request failed: ${rawMessage}`);
    }
    const data = await res.json() as Body;
    const content = String(data.choices?.[0]?.message?.content || "{}");
    const parsed = this.parseModelJson(content, []);
    if (!parsed) throw new Error("OpenAI returned no parseable JSON.");
    const usage = data.usage || {};
    return { ...parsed, __zyraUsage: { input: Number(usage.prompt_tokens || 0), output: Number(usage.completion_tokens || 0), total: Number(usage.total_tokens || 0) } };
  }

  // Plans a todo list of distinct scenarios to cover for an exhaustive ("all possible cases")
  // generation request. This call is cheap and safe from truncation — it only asks for short
  // labels, never full testcase detail — so it can never hit the same output-token ceiling
  // that a single "generate 50 full testcases" call did.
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
    const systemPrompt = "You are Zyra, an expert test engineer planning exhaustive test coverage. Break the request into a todo list of distinct, non-overlapping testable scenarios (happy paths, edge cases, negative paths, boundary values). Each scenario becomes exactly one testcase later, so keep each one narrow and specific — do not write full testcase detail here, only short labels.";
    const userPrompt = [
      `Request: ${params.message}`,
      "",
      "Knowledge base:",
      params.knowledge.map((item) => `${item.title}\n${item.content}`).join("\n\n") || "None.",
      "",
      "Existing testcases (avoid proposing scenarios that already have coverage):",
      params.existingTestcases.map((tc) => `${tc.externalId} | ${tc.title}`).join("\n") || "None.",
      "",
      // A target, not a ceiling: "List up to 100" let the model stop wherever it felt done — a real
      // "All – Exhaustive" run planned 49 — so the tier meant as "everything" fell well short of it.
      `Return ONLY JSON: {"scenarios": ["short scenario label", ...]}. List ${params.maxScenarios} scenarios, ordered from most to least important. This is exhaustive coverage: keep working through ${LegacyService.ZYRA_PLAN_COVERAGE_AREAS} until you reach ${params.maxScenarios}. Stop short only if the feature genuinely has no more distinct scenarios that the existing testcases do not already cover. No markdown, no commentary.`
    ].join("\n");
    const parsed = await this.legacy.zyraJsonCompletion(params.provider, params.model, params.key, systemPrompt, userPrompt);
    await this.legacy.recordZyraTokenUsage(params.projectId, "chat_plan", params.provider, params.model, parsed.__zyraUsage || {});
    const scenarios = ZyraAiService.mergeZyraScenarios([], parsed.scenarios, params.maxScenarios);

    // One top-up round when the first answer still stops well short of the target — models tend to
    // end a long list early. It sees the list so far and may answer [] when nothing distinct is left,
    // so a small feature is never padded with filler. Bounded to one call; a failure keeps the plan.
    if (scenarios.length >= 2 && scenarios.length < Math.ceil(params.maxScenarios * LegacyService.ZYRA_PLAN_TOPUP_BELOW)) {
      try {
        const topUpPrompt = [
          userPrompt,
          "",
          "Scenarios already planned (do not repeat or reword any of these):",
          scenarios.map((scenario, index) => `${index + 1}. ${scenario}`).join("\n"),
          "",
          `Return ONLY JSON: {"scenarios": [...]} with up to ${params.maxScenarios - scenarios.length} MORE distinct scenarios that neither the list above nor the existing testcases cover, ordered from most to least important. Return {"scenarios": []} if there are genuinely none left.`
        ].join("\n");
        const more = await this.legacy.zyraJsonCompletion(params.provider, params.model, params.key, systemPrompt, topUpPrompt);
        await this.legacy.recordZyraTokenUsage(params.projectId, "chat_plan", params.provider, params.model, more.__zyraUsage || {});
        return ZyraAiService.mergeZyraScenarios(scenarios, more.scenarios, params.maxScenarios);
      } catch (err) {
        this.logger.warn(`Scenario top-up failed for project ${params.projectId}, keeping the ${scenarios.length}-scenario plan: ${err instanceof Error ? err.message : err}`);
      }
    }
    return scenarios;
  }

  /** Appends `raw` labels to `base`, dropping blanks and case/spacing-insensitive repeats, capped at `max`. */
  static mergeZyraScenarios(base: string[], raw: unknown, max: number): string[] {
    const key = (label: string) => label.toLowerCase().replace(/\s+/g, " ");
    const seen = new Set(base.map(key));
    const merged = [...base];
    for (const item of normalizeJsonArray(raw)) {
      const label = String(item || "").trim();
      if (!label || seen.has(key(label))) continue;
      seen.add(key(label));
      merged.push(label);
    }
    return merged.slice(0, max);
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
    const openAiBody: Body = {
      model: params.model || "gpt-4o",
      messages: [
        { role: "system", content: this.zyraSystemPrompt() },
        { role: "user", content: this.zyraStaticSourcePrompt(params.input) },
        { role: "user", content: this.zyraDynamicTaskPrompt(params.input) }
      ],
      response_format: { type: "json_object" },
      temperature: 0.2
    };
    if (params.provider === "openai") {
      openAiBody.prompt_cache_key = `zyra:${params.projectId}`;
    }
    if (params.provider === "openai" && /^(gpt-5|gpt-4\.1)/.test(String(openAiBody.model))) {
      openAiBody.prompt_cache_retention = "24h";
    }
    // Streamed only for OpenAI itself, and only while a live batch is being filled: a
    // gateway's support for streaming isn't known. A response that comes back plain anyway is read plain.
    const liveFeed = params.provider === "openai" ? zyraLiveDraftFeed() : undefined;
    if (liveFeed) {
      openAiBody.stream = true;
      openAiBody.stream_options = { include_usage: true };
    }
    const headers = this.legacy.providerAuthHeaders(params.provider, params.apiKey, params.authHeaderName ?? null, params.authScheme ?? null);
    const response = await safeFetch(providerChatUrl(params.provider, params.baseUrl, String(openAiBody.model)), {
      method: "POST",
      headers,
      body: JSON.stringify(openAiBody),
      signal: ZyraAiService.zyraProviderSignal(ZyraAiService.zyraGenerateTimeoutMs(params.input.requestedCount))
    });
    const streamed = Boolean(liveFeed) && response.ok && String(response.headers.get("content-type") || "").includes("text/event-stream");
    const body = streamed
      ? await LegacyService.readOpenAiStream(response, liveFeed)
      : await response.json().catch(() => ({} as Body)) as Body;
    if (!response.ok) {
      const rawMessage = String(body.error?.message || body.error || response.statusText);
      const friendly = this.legacy.describeProviderError(params.provider, response.status, rawMessage);
      throw new BadRequestException({
        error: friendly || `${providerDefinition(params.provider)?.label || params.provider} testcase generation failed`,
        detail: rawMessage,
        ...(this.legacy.isProviderAuthError(response.status, rawMessage) ? { code: "ai_key_invalid" } : {})
      });
    }
    const content = body.choices?.[0]?.message?.content;
    const finishReason = body.choices?.[0]?.finish_reason ? String(body.choices[0].finish_reason) : null;
    const requestId = response.headers?.get?.("x-request-id") || undefined;
    const rawUsage = body.usage || {};
    const usage = {
      input: Number(rawUsage.prompt_tokens || 0),
      output: Number(rawUsage.completion_tokens || 0),
      total: Number(rawUsage.total_tokens || 0),
      cached: Number(rawUsage.prompt_tokens_details?.cached_tokens || 0)
    };
    // The provider already billed for this response by the time we're parsing it, so a parse
    // failure below must not lose that — attach the usage we already have to the thrown error
    // instead of letting normalizeAiDrafts's exception discard it (see zyraUsage callers).
    let parsedResult: { drafts: Body[]; evalMeta: ZyraEvalParseMeta };
    try {
      parsedResult = this.parseAndNormalizeZyraDrafts(content, params.input.requestedCount);
    } catch (err) {
      const e = err as Error & { zyraEvalMeta?: ZyraEvalParseMeta };
      if (e.zyraEvalMeta) {
        e.zyraEvalMeta.finishReason = finishReason;
        e.zyraEvalMeta.providerRequestId = requestId ?? null;
      }
      throw Object.assign(e instanceof Error ? e : new Error(String(e)), { zyraUsage: usage });
    }
    parsedResult.evalMeta.finishReason = finishReason;
    parsedResult.evalMeta.providerRequestId = requestId ?? null;
    return {
      drafts: parsedResult.drafts,
      usage,
      requestId,
      evalMeta: parsedResult.evalMeta
    };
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
    let lastMessage = "";
    const anthropicUrl = normalizeAnthropicMessagesUrl(params.baseUrl);
    const anthropicHeaders = this.legacy.buildAnthropicAuthHeaders(params.apiKey, params.authHeaderName ?? null, params.authScheme ?? null);
    // A batch this size is streamed: a plain request returns no headers until it is finished, and
    // Node's fetch gives up on that after 5 minutes however long the abort signal allows.
    // …and whenever a live batch is listening (zyraDraftSink), whatever the size.
    const stream = params.input.requestedCount > ZyraAiService.ZYRA_STREAM_ABOVE || Boolean(zyraDraftSink());
    let maxTokens = Math.min(ZyraAiService.ZYRA_GEN_MAX_TOKENS, 2000 + params.input.requestedCount * 1500);
    const send = (model: string) => safeFetch(anthropicUrl, {
      method: "POST",
      headers: anthropicHeaders,
      body: JSON.stringify({
        model,
        // 4000 was a fixed ceiling regardless of how many testcases were requested — a
        // batch of just 5 detailed drafts could already exceed it, truncating the JSON
        // mid-array and failing to parse. Scale with requestedCount instead; the ceiling is
        // ZYRA_GEN_MAX_TOKENS, lowered to the model's own when it names a smaller one (below).
        max_tokens: maxTokens,
        ...(stream ? { stream: true } : {}),
        // No temperature: Claude Sonnet 5 / Opus 5 / Opus 4.7+ reject a non-default
        // sampling parameter with a 400, and the model picker can now surface those.
        // It bought little anyway — temperature never guaranteed identical outputs.
        system: [
          {
            type: "text",
            text: `${this.zyraSystemPrompt()}\n\n${this.zyraStaticSourcePrompt(params.input)}`,
            cache_control: { type: "ephemeral" }
          }
        ],
        messages: [
          {
            role: "user",
            content: [{ type: "text", text: this.zyraDynamicTaskPrompt(params.input) }]
          }
        ]
      }),
      // A fresh budget per attempt (see zyraProviderSignal).
      signal: ZyraAiService.zyraProviderSignal(ZyraAiService.zyraGenerateTimeoutMs(params.input.requestedCount))
    });
    // The streamed answer comes back shaped like the plain one, so everything below reads both alike.
    // Each attempt gets its own live parser (zyraLiveDraftFeed), so a retried request starts clean.
    const readBody = async (response: Response): Promise<Body> =>
      response.ok && stream ? LegacyService.readAnthropicStream(response, zyraLiveDraftFeed()) : (await response.json().catch(() => ({} as Body))) as Body;
    for (const model of providerModelCandidates(params.provider, params.model)) {
      let response = await send(model);
      let body = await readBody(response);
      // A model whose own output ceiling is below maxTokens rejects the request and names that ceiling:
      // repeat it once at the ceiling rather than fail a generation that would have fit.
      const ceiling = response.ok ? null : ZyraAiService.zyraModelTokenCeiling(String(body.error?.message || ""));
      if (ceiling && ceiling < maxTokens) {
        maxTokens = ceiling;
        response = await send(model);
        body = await readBody(response);
      }
      if (!response.ok) {
        const rawMessage = String(body.error?.message || body.error || response.statusText);
        const friendly = this.legacy.describeProviderError("anthropic", response.status, rawMessage);
        lastMessage = friendly || rawMessage;
        // Auth/permission failures are not model-specific — stop trying candidates and surface a clear message.
        if (this.legacy.isProviderAuthError(response.status, rawMessage)) {
          throw new BadRequestException({ error: lastMessage, detail: rawMessage, code: "ai_key_invalid" });
        }
        if (!/model|not.?found|invalid/i.test(rawMessage)) break;
        continue;
      }
      const content = normalizeJsonArray(body.content).map((item) => item?.text || "").join("\n").trim();
      const finishReason = body.stop_reason ? String(body.stop_reason) : null;
      const requestId = response.headers?.get?.("request-id") || undefined;
      const rawUsage = body.usage || {};
      const cached = Number(rawUsage.cache_read_input_tokens || 0) + Number(rawUsage.cache_creation_input_tokens || 0);
      const input = Number(rawUsage.input_tokens || 0) + cached;
      const output = Number(rawUsage.output_tokens || 0);
      const usage = { input, output, total: input + output, cached };
      // See generateZyraWithOpenAi: the response is already billed, so a parse failure below must
      // still surface these tokens to the caller via zyraUsage on the thrown error.
      let parsedResult: { drafts: Body[]; evalMeta: ZyraEvalParseMeta };
      try {
        parsedResult = this.parseAndNormalizeZyraDrafts(content, params.input.requestedCount);
      } catch (err) {
        const e = err as Error & { zyraEvalMeta?: ZyraEvalParseMeta };
        if (e.zyraEvalMeta) {
          e.zyraEvalMeta.finishReason = finishReason;
          e.zyraEvalMeta.providerRequestId = requestId ?? null;
        }
        throw Object.assign(e instanceof Error ? e : new Error(String(e)), { zyraUsage: usage });
      }
      parsedResult.evalMeta.finishReason = finishReason;
      parsedResult.evalMeta.providerRequestId = requestId ?? null;
      return {
        drafts: parsedResult.drafts,
        usage,
        requestId,
        evalMeta: parsedResult.evalMeta
      };
    }
    throw new BadRequestException({ error: "Claude testcase generation failed", detail: lastMessage || "No compatible Claude model was accepted." });
  }

  generateZyraDrafts(input: {
    story: string;
    context: string;
    acceptanceCriteria: string;
    feedback: string;
    knowledge: Array<{ title: string; content: string }>;
    jira: Array<{ key: string; summary: string; description: string }>;
    requestedCount: number;
  }) {
    const focus = [
      "happy path",
      "required field boundary",
      "invalid data rejection",
      "permission edge",
      "empty state",
      "duplicate submission",
      "slow network recovery",
      "cross-browser behavior",
      "multi-tab consistency",
      "audit and traceability"
    ];
    const knowledgeHint = input.knowledge[0]?.title || "project knowledge";
    const jiraHint = input.jira[0]?.key ? `${input.jira[0].key} ${input.jira[0].summary}` : "linked requirements";
    const feedbackHint = input.feedback ? ` Incorporate feedback: ${input.feedback}` : "";
    return Array.from({ length: input.requestedCount }).map((_, index) => {
      const angle = focus[index % focus.length];
      const title = `${this.compactTitle(input.story)} - ${angle}`;
      const steps = [
        { step: 1, action: `Review the story, ${jiraHint}, and ${knowledgeHint}.`, expected: "Relevant requirement context is available." },
        { step: 2, action: `Prepare data for the ${angle} scenario.`, expected: "Test data matches the scenario intent." },
        { step: 3, action: `Execute the workflow described in the story.${feedbackHint}`, expected: `The system handles the ${angle} scenario correctly.` },
        { step: 4, action: "Verify stored state, UI messages, and any linked audit output.", expected: "The final result is traceable and consistent." }
      ];
      return {
        title,
        preconditions: input.context || input.acceptanceCriteria || "User has access to the target feature and required project data exists.",
        stepsJson: JSON.stringify(steps),
        expectedSummary: `Covers ${angle} behavior for: ${input.story}`,
        priority: index < 2 ? "P1" : "P2",
        tags: ["zyra", angle.replaceAll(" ", "-")]
      };
    });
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
    const signals = [
      input.context ? "project context" : null,
      input.acceptanceCriteria ? "acceptance criteria" : null,
      input.knowledgeCount ? `${input.knowledgeCount} knowledge-base source(s)` : null,
      input.jiraCount ? `${input.jiraCount} Jira ticket(s)` : null,
      input.linearCount ? `${input.linearCount} Linear ticket(s)` : null,
      input.feedback ? "review feedback" : null
    ].filter(Boolean).join(", ");
    return `I checked ${signals || "the submitted story"} and planned coverage across happy path, negative, boundary, permission, data-state, and traceability risks before drafting the testcases.`;
  }

  async zyraChatWithOpenAi(key: Body, model: string, context: string, message: string): Promise<Body> {
    const body = {
      model,
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: context },
        { role: "user", content: message }
      ]
    };
    const provider = String(key.provider || "openai").toLowerCase();
    const headers = this.legacy.providerAuthHeaders(provider, String(key.api_key || ""), key.auth_header_name, key.auth_scheme);
    const res = await safeFetch(providerChatUrl(provider, key.base_url, model), {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      signal: ZyraAiService.zyraProviderSignal(ZyraAiService.ZYRA_ROUTER_TIMEOUT_MS)
    });
    if (!res.ok) {
      const errBody = await res.json().catch(() => ({} as Body)) as Body;
      const rawMessage = String(errBody.error?.message || errBody.error || res.status);
      throw new Error(this.legacy.describeProviderError(String(key.provider || "openai"), res.status, rawMessage) || `OpenAI chat failed: ${rawMessage}`);
    }
    const data = await res.json() as Body;
    const content = String(data.choices?.[0]?.message?.content || "{}");
    // Real provider usage, not the estimateTokens() guess callers used to fall back to — this was
    // sitting right here in the response and being thrown away.
    const usage = data.usage || {};
    const zyraUsage = { input: Number(usage.prompt_tokens || 0), output: Number(usage.completion_tokens || 0), total: Number(usage.total_tokens || 0) };
    const parsed = this.parseModelJson(content);
    // __rawCompletion: the literal, unparsed provider text — never derived from `parsed`/`content`
    // downstream, so a trace can show exactly what the provider sent even when parsing recovered
    // (or salvaged) something usable from it. See recordGeneration's rawOutput field.
    if (parsed) return { ...parsed, __zyraUsage: zyraUsage, __rawCompletion: content };
    // AI returned prose instead of JSON — surface it as a plain answer so the
    // user sees the actual message rather than a SyntaxError string.
    return { reply: content.trim().slice(0, 5000), action: "answer", actionType: "answer", operations: [], testcases: [], __zyraUsage: zyraUsage, __rawCompletion: content };
  }

  async zyraChatWithAnthropic(key: Body, model: string, context: string, message: string): Promise<Body> {
    let lastStatus = "";
    const chatUrl = normalizeAnthropicMessagesUrl(key.base_url);
    const chatHeaders = this.legacy.buildAnthropicAuthHeaders(key.api_key, key.auth_header_name, key.auth_scheme);
    for (const candidate of providerModelCandidates(String(key.provider || "anthropic"), model)) {
      const body = {
        model: candidate,
        // Was 2200 — confirmed by a live, repeatable call against this exact endpoint/model
        // (claude-sonnet-4-6) to be the actual cause of a 100%-reproducing "response got cut
        // off" failure: the router's own prompt used to ask it to author full testcase draft
        // content on a create op (operation.draft / testcases), which routedZyraSuite/
        // zyraHandleChatCreate never read — that content is always discarded and re-authored
        // from scratch by the dedicated generation call. The model dutifully wrote it anyway,
        // and for an open-ended request ("generate test cases for X") kept writing until it
        // hit stop_reason:"max_tokens" mid-object — reproduced even at 8000 tokens (30k+ chars,
        // still truncated). The prompt fix above removes the incentive to write that content at
        // all; this bump is the remaining defense-in-depth margin for what the router legitimately
        // can run long on (a full reasoningSummary, or a `list`/update/archive response's real
        // testcase rows) — well short of the dedicated generator's own up-to-16000 budget, since
        // routing is still meant to be the cheap, fast call.
        max_tokens: 4096,
        // Claude 4.6 and later reject a trailing assistant prefill with a 400, so the
        // opening brace can't be forced any more. Ask for a bare envelope instead;
        // parseModelJson still strips a markdown fence or preamble if one slips through.
        system: `${context}\n\nRespond with the raw JSON envelope only — no markdown fence, no preamble, no trailing commentary.`,
        messages: [
          { role: "user", content: message }
        ]
      };
      const res = await safeFetch(chatUrl, {
        method: "POST",
        headers: chatHeaders,
        body: JSON.stringify(body),
        signal: ZyraAiService.zyraProviderSignal(ZyraAiService.ZYRA_ROUTER_TIMEOUT_MS)
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({} as Body)) as Body;
        const rawStatus = String(data.error?.message || data.error || res.status);
        const friendly = this.legacy.describeProviderError("anthropic", res.status, rawStatus);
        lastStatus = friendly || rawStatus;
        // Auth/permission failures won't be fixed by another model candidate — fail fast and clearly.
        if (this.legacy.isProviderAuthError(res.status, rawStatus)) {
          throw new Error(lastStatus);
        }
        if (!/model|not.?found|invalid/i.test(rawStatus)) break;
        continue;
      }
      const data = await res.json() as Body;
      const rawText = normalizeJsonArray(data.content).map((item) => item?.text || "").join("\n").trim();
      // Real provider usage, not the estimateTokens() guess callers used to fall back to — this was
      // sitting right here in the response and being thrown away.
      const usage = data.usage || {};
      const cached = Number(usage.cache_read_input_tokens || 0) + Number(usage.cache_creation_input_tokens || 0);
      const zyraUsage = { input: Number(usage.input_tokens || 0) + cached, output: Number(usage.output_tokens || 0), total: 0 };
      zyraUsage.total = zyraUsage.input + zyraUsage.output;
      const parsed = this.parseModelJson(rawText || "{}");
      // __rawCompletion — see the identical comment in zyraChatWithOpenAi above.
      if (parsed) return { ...parsed, __zyraUsage: zyraUsage, __rawCompletion: rawText };
      // AI returned prose instead of JSON — surface it as a plain answer so the
      // user sees the actual message rather than a SyntaxError string.
      return { reply: rawText.slice(0, 5000), action: "answer", actionType: "answer", operations: [], testcases: [], __zyraUsage: zyraUsage, __rawCompletion: rawText };
    }
    throw new Error(`Claude chat failed: ${lastStatus || "No compatible model was accepted."}`);
  }

  /** Test cases per update-drafting call, and how many such calls run at once. */
  static readonly ZYRA_UPDATE_AUTHOR_BATCH = 5;
  static readonly ZYRA_UPDATE_AUTHOR_CONCURRENCY = 3;

  /**
   * Writes the content of a routed turn's update ops — the update counterpart of create's dedicated
   * generation call. The router only names each test case and says what must change
   * (operation.reason); this reads every named case in full and asks for the new field values,
   * ZYRA_UPDATE_AUTHOR_BATCH cases per call, each with the generation budget rather than the
   * router's 60s/4096-token one. A bulk request ("rewrite every vague expected result") used to make
   * the router author full step lists for every case itself and time out.
   *
   * Never throws: a batch that fails or times out marks its ops with __authoringError and the turn
   * carries on with the rest, so one slow call can't lose the batches that finished. Read-only — it
   * only fills op.fields; staging (applyZyraChatOperations) and every write after it are unchanged.
   */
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
    const operations = normalizeJsonArray(params.raw.operations).map((op) => (op && typeof op === "object" ? { ...op } : op)) as Body[];
    const targets: Array<{ op: Body; row: Body }> = [];
    for (const op of operations) {
      if (String(op?.type) !== "update" || !(op.testcaseId || op.externalId)) continue;
      const found = await this.findProjectTestcase(params.projectId, op.testcaseId ? String(op.testcaseId) : undefined, op.externalId ? String(op.externalId) : undefined);
      // Not found is left to applyZyraChatOperations, which already reports it.
      if (!found) continue;
      targets.push({ op, row: await this.legacy.getTestCase(found.id) });
    }
    if (!targets.length) return params.raw;

    const batches: Array<typeof targets> = [];
    for (let i = 0; i < targets.length; i += ZyraAiService.ZYRA_UPDATE_AUTHOR_BATCH) batches.push(targets.slice(i, i + ZyraAiService.ZYRA_UPDATE_AUTHOR_BATCH));
    params.onStage?.("drafting:updates", { count: targets.length, batches: batches.length });

    const system = [
      "You revise existing test cases in a test management tool. For each test case below, apply the requested change and return the new values.",
      "Return only a JSON object: {\"updates\":[{\"externalId\":\"\",\"fields\":{},\"sourceRefs\":[\"\"]}]} with one entry per test case you were given, using its exact externalId.",
      "fields uses exactly these keys (camelCase): title, description, preconditions, postconditions, stepsJson, testData, priority, severity, type, automationStatus, automationTags, component, status. Include only fields you actually change, each with its complete new value, and only when it genuinely differs from the current value.",
      "To change any step, set fields.stepsJson to the FULL step list as an array of {\"stepNumber\":1,\"action\":\"...\",\"expectedResult\":\"...\"} — every step, including unchanged ones copied exactly. Every expected result must state the specific, observable outcome of its own step; never leave a placeholder or vague result in a step you were asked to fix.",
      "If the request asks to copy, match, or align with another existing test case (listed under 'Referenced test cases'), copy the requested fields/steps from that referenced test case into `fields` (unless the target test case already has identical values).",
      "Keep each test case's existing language and terminology. If a test case genuinely needs no change, return it with an empty fields object.",
      "A test case's `requirement` lists the source label(s) of the requirement it was written from — base its new values on that requirement first.",
      "Base the new values on the project sources in the user message wherever they apply. Each source has a label (e.g. 'KB 2', 'HBP-14', 'AIP-TC-73', 'BUG 3'). sourceRefs is REQUIRED on every update: list the labels of the sources that change draws on, written exactly as the label is shown (e.g. \"KB 2\") — not the document's title — never invented, and never the test case being revised itself. Use an empty array only when no listed source informs that change."
    ].join("\n");

    /*
     * The turn's sources were retrieved with the user's MESSAGE as the query. For a review request
     * ("rewrite any weak or vague expected results") those words match no requirement document, so
     * the drafting call saw only unrelated recent documents and could cite nothing — every update
     * card read "No specific source cited" while the document describing those very cases ("QAB-242:
     * LIN-02: Add a New Employee" for "[QAB-242] …" cases) sat unseen in the knowledge base. Each
     * batch therefore also retrieves knowledge with ITS OWN cases' titles/descriptions as the query
     * (zyraTaskKnowledge — the same retrieval task-board generation uses), merged ahead of the turn's
     * items. Retrieval failing only falls back to the turn's sources; it never fails the batch.
     */
    /*
     * Each case's OWN requirement document, found by the ticket it declares: its linear/jira issue key,
     * or the "[QAB-242]" key its title starts with. Synced tickets live in the knowledge base titled
     * "<KEY>: …" ("QAB-242: LIN-02: Add a New Employee"). Measured on a live run: with the right
     * documents in its prompt, the drafting call still returned sourceRefs: [] for every case — so
     * "Context used" can't rest on the model choosing to cite. The linked document is always put in
     * the batch's prompt, named as that case's requirement, and attributed to the update below.
     */
    const caseKeys = (row: Body): string[] =>
      Array.from(new Set(
        [row.linearIssueKey, row.jiraIssueKey, /^\s*\[([A-Za-z][A-Za-z0-9]*-\d+)\]/.exec(String(row.title || ""))?.[1]]
          .filter((key): key is string => typeof key === "string" && Boolean(key.trim()))
          .map((key) => key.trim().toUpperCase())
      ));
    const requirementDocs = async (batch: typeof targets): Promise<Map<string, typeof params.sources.knowledge[number]>> => {
      const keys = Array.from(new Set(batch.flatMap(({ row }) => caseKeys(row))));
      const byKey = new Map<string, typeof params.sources.knowledge[number]>();
      if (!keys.length) return byKey;
      try {
        const res = await this.db.query<{ id: string; title: string; content_text: string | null; key: string }>(
          `SELECT id, title, content_text, upper(trim(split_part(title, ':', 1))) AS key
           FROM knowledge_documents
           WHERE project_id = $1 AND is_deleted = false AND upper(trim(split_part(title, ':', 1))) = ANY($2::text[])
           ORDER BY updated_at DESC`,
          [params.projectId, keys]
        );
        const query = batch.map(({ row }) => [row.title, row.description].filter(Boolean).join(" ")).join("\n");
        const focused = await this.ragRetrieval.focusOnQuery(res.rows.map((row) => String(row.content_text || "")), query);
        res.rows.forEach((row, i) => {
          if (byKey.has(row.key)) return; // most recently updated wins for a duplicated key
          byKey.set(row.key, { title: row.title, content: focused[i] ?? "", citation: { sourceType: "document", sourceId: row.id } });
        });
      } catch (err) {
        this.logger.warn(`Update drafting: requirement lookup failed for project ${params.projectId}: ${err instanceof Error ? err.message : err}`);
      }
      return byKey;
    };

    const batchSources = async (batch: typeof targets): Promise<{ sources: typeof params.sources; requirements: Map<string, typeof params.sources.knowledge[number]> }> => {
      const query = batch.map(({ row }) => [row.title, row.description].filter(Boolean).join(" ")).join("\n");
      let retrieved: typeof params.sources.knowledge = [];
      try {
        retrieved = (await this.legacy.zyraTaskKnowledge(params.projectId, [], [query])).knowledge;
      } catch (err) {
        this.logger.warn(`Update drafting: knowledge retrieval failed for project ${params.projectId}, using the turn's sources only: ${err instanceof Error ? err.message : err}`);
      }
      const requirements = await requirementDocs(batch);
      const seen = new Set<string>();
      // Requirement documents first, so the cap below can never push a case's own requirement out.
      const knowledge = [...requirements.values(), ...retrieved, ...params.sources.knowledge].filter((item) => {
        const key = item.citation ? `${item.citation.sourceType}:${item.citation.sourceId}` : `title:${item.title}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      }).slice(0, 12);
      return { sources: { ...params.sources, knowledge }, requirements };
    };

    const authorBatch = async (batch: typeof targets): Promise<void> => {
      const { sources, requirements } = await batchSources(batch);
      // Labels built from exactly the list this batch's prompt shows, so "KB 2" means what it was shown as.
      const sourceRefIndex = this.zyraSourceRefIndex(sources);
      const sourcesShown = sources.knowledge.map((item) => item.title);
      // A case's requirement document(s), as the "KB N" labels this batch's prompt shows them under.
      const requirementLabels = (row: Body): string[] =>
        caseKeys(row)
          .map((key) => requirements.get(key)?.citation?.sourceId)
          .map((sourceId) => sources.knowledge.findIndex((item) => item.citation?.sourceId === sourceId))
          .filter((index) => index >= 0)
          .map((index) => `KB ${index + 1}`);
      const cases = batch.map(({ op, row }) => ({
        externalId: row.externalId,
        ...(requirementLabels(row).length ? { requirement: requirementLabels(row) } : {}),
        requestedChange: String(op.reason || params.message),
        current: {
          title: row.title,
          description: row.description || "",
          preconditions: row.preconditions || "",
          postconditions: row.postconditions || "",
          testData: row.testData || "",
          priority: row.priority,
          severity: row.severity,
          type: row.type,
          component: row.component,
          stepsJson: (this.safeSteps(row.steps) as Body[]).map((step, index) => ({ stepNumber: index + 1, action: step?.action || "", expectedResult: step?.expectedResult || "" }))
        }
      }));
      const targetIds = new Set(batch.map(({ row }) => String(row.externalId || "").toUpperCase()).filter(Boolean));
      const refIdMatches = ([params.message, ...batch.map(({ op }) => String(op.reason || ""))].join(" ")
        .match(/\b[A-Za-z][A-Za-z0-9]*(?:-[A-Za-z0-9]+)*-\d+\b/g) || [])
        .map((id) => id.toUpperCase())
        .filter((id) => !targetIds.has(id));
      const uniqueRefIds = Array.from(new Set(refIdMatches)).slice(0, 5);
      const referencedCases = uniqueRefIds.length
        ? (await Promise.all(uniqueRefIds.map(async (extId) => {
          const found = await this.findProjectTestcase(params.projectId, undefined, extId).catch(() => null);
          if (!found) return null;
          const full = await this.legacy.getTestCase(found.id).catch(() => null);
          if (!full) return null;
          return {
            externalId: full.externalId,
            title: full.title,
            description: full.description || "",
            preconditions: full.preconditions || "",
            postconditions: full.postconditions || "",
            stepsJson: (this.safeSteps(full.steps) as Body[]).map((step, index) => ({
              stepNumber: index + 1,
              action: step?.action || "",
              expectedResult: step?.expectedResult || ""
            }))
          };
        }))).filter((c): c is NonNullable<typeof c> => Boolean(c))
        : [];
      const user = [
        `The user asked: ${params.message}`,
        "",
        `Test cases to revise:\n${JSON.stringify(cases, null, 2)}`,
        ...(referencedCases.length ? ["", `Referenced test cases (read-only, use when copying/aligning):\n${JSON.stringify(referencedCases, null, 2)}`] : []),
        "",
        this.zyraStaticSourcePrompt({ ...sources, linear: [] } as unknown as ZyraGenerationInput)
      ].join("\n");
      try {
        const { parsed, usage, rawText } = await this.zyraAuthorJson(params.key, params.provider, params.model, system, user, Math.min(16000, 2000 + batch.length * 2000));
        await this.legacy.recordZyraTokenUsage(params.projectId, "chat_generate", params.provider, params.model, usage);
        recordGeneration(params.trace, { name: "update_authoring", provider: params.provider, model: params.model, input: { cases: cases.length, sourcesShown }, output: parsed, rawOutput: parsed ? undefined : rawText, usage });
        const byId = new Map<string, Body>();
        for (const entry of normalizeJsonArray(parsed?.updates)) {
          if (entry && typeof entry === "object" && entry.externalId) byId.set(String(entry.externalId).toUpperCase(), entry);
        }
        for (const { op, row } of batch) {
          const authored = byId.get(String(row.externalId).toUpperCase());
          if (!authored) {
            op.__authoringError = `${row.externalId}: the drafting step returned no changes for it.`;
            continue;
          }
          const authoredFields = authored.fields && typeof authored.fields === "object" ? authored.fields : {};
          op.fields = { ...(op.fields && typeof op.fields === "object" ? op.fields : {}), ...authoredFields };
          // The case's own requirement document — shown in this prompt as its "requirement" — first,
          // then whatever else the model cited; one entry per source. A case never cites itself.
          op.__sourceRefs = ZyraAiService.sanitizeZyraSourceRefs([...requirementLabels(row), ...normalizeJsonArray(authored.sourceRefs)], sourceRefIndex)
            .filter((ref) => !(ref.type === "testcase" && String(ref.id).toUpperCase() === String(row.externalId).toUpperCase()));
          // What the model cited vs. what resolved — the one fact a "No specific source cited" card
          // needs to be diagnosed, and otherwise lost (traces are optional). No content, labels only.
          this.logger.log(
            `Update drafting ${row.externalId}: shown ${sourcesShown.length} KB source(s); requirement ${JSON.stringify(requirementLabels(row))}; cited ${JSON.stringify(authored.sourceRefs ?? null).slice(0, 300)}; resolved ${(op.__sourceRefs as ZyraSourceRef[]).length}`
          );
        }
      } catch (err) {
        const reason = this.isZyraTimeoutError(err) ? "drafting it timed out" : `drafting it failed (${this.legacy.extractAiErrorMessage(err)})`;
        recordGeneration(params.trace, { name: "update_authoring", provider: params.provider, model: params.model, input: { cases: cases.length, sourcesShown }, errorMessage: reason });
        for (const { op, row } of batch) op.__authoringError = `${row.externalId}: ${reason}, so nothing was staged for it — ask again to retry.`;
      }
    };

    // A small fixed pool: bounded concurrency against the provider, no shared mutable state between
    // workers beyond each batch's own ops (every op belongs to exactly one batch).
    let next = 0;
    const worker = async () => {
      while (next < batches.length) {
        const batch = batches[next++];
        await authorBatch(batch);
      }
    };
    await Promise.all(Array.from({ length: Math.min(ZyraAiService.ZYRA_UPDATE_AUTHOR_CONCURRENCY, batches.length) }, worker));
    const failed = operations.filter((op) => op?.__authoringError).length;
    params.onStage?.("drafting:updates", failed ? { status: failed === targets.length ? "failed" : "ok", failed } : { status: "ok" }, "update");
    return { ...params.raw, operations };
  }

  /**
   * One JSON completion with the generation budget (ZYRA_GENERATE_TIMEOUT_MS, caller-chosen
   * max_tokens) — the router helpers above are pinned to the router's 60s/4096-token budget.
   */
  async zyraAuthorJson(key: Body, provider: string, model: string, system: string, user: string, maxTokens: number): Promise<{ parsed: Body | null; usage: { input: number; output: number; total: number }; rawText: string }> {
    const signal = () => ZyraAiService.zyraProviderSignal(ZyraAiService.ZYRA_GENERATE_TIMEOUT_MS);
    if (providerWire(provider) === "anthropic") {
      let lastStatus = "";
      for (const candidate of providerModelCandidates(String(key.provider || "anthropic"), model)) {
        const res = await safeFetch(normalizeAnthropicMessagesUrl(key.base_url), {
          method: "POST",
          headers: this.legacy.buildAnthropicAuthHeaders(key.api_key, key.auth_header_name, key.auth_scheme),
          body: JSON.stringify({
            model: candidate,
            max_tokens: maxTokens,
            system: `${system}\n\nRespond with the raw JSON object only — no markdown fence, no preamble.`,
            messages: [{ role: "user", content: user }]
          }),
          signal: signal()
        });
        if (!res.ok) {
          const data = await res.json().catch(() => ({} as Body)) as Body;
          const rawStatus = String(data.error?.message || data.error || res.status);
          lastStatus = this.legacy.describeProviderError("anthropic", res.status, rawStatus) || rawStatus;
          if (this.legacy.isProviderAuthError(res.status, rawStatus)) throw new Error(lastStatus);
          if (!/model|not.?found|invalid/i.test(rawStatus)) break;
          continue;
        }
        const data = await res.json() as Body;
        const rawText = normalizeJsonArray(data.content).map((item) => item?.text || "").join("\n").trim();
        const usage = data.usage || {};
        const input = Number(usage.input_tokens || 0) + Number(usage.cache_read_input_tokens || 0) + Number(usage.cache_creation_input_tokens || 0);
        const output = Number(usage.output_tokens || 0);
        return { parsed: this.parseModelJson(rawText || "{}"), usage: { input, output, total: input + output }, rawText };
      }
      throw new Error(`Claude update drafting failed: ${lastStatus || "No compatible model was accepted."}`);
    }
    const res = await safeFetch(providerChatUrl(provider, key.base_url, model), {
      method: "POST",
      headers: this.legacy.providerAuthHeaders(provider, String(key.api_key || ""), key.auth_header_name, key.auth_scheme),
      body: JSON.stringify({ model, response_format: { type: "json_object" }, messages: [{ role: "system", content: system }, { role: "user", content: user }] }),
      signal: signal()
    });
    if (!res.ok) {
      const errBody = await res.json().catch(() => ({} as Body)) as Body;
      const rawMessage = String(errBody.error?.message || errBody.error || res.status);
      throw new Error(this.legacy.describeProviderError(provider, res.status, rawMessage) || `Update drafting failed: ${rawMessage}`);
    }
    const data = await res.json() as Body;
    const rawText = String(data.choices?.[0]?.message?.content || "{}");
    const usage = data.usage || {};
    return {
      parsed: this.parseModelJson(rawText),
      usage: { input: Number(usage.prompt_tokens || 0), output: Number(usage.completion_tokens || 0), total: Number(usage.total_tokens || 0) },
      rawText
    };
  }

  sanitizeZyraReply(raw: unknown, fallback: string): string {
    let text = String(raw ?? "").trim();
    // AI occasionally nests a full JSON blob inside the reply field — unwrap it. The tolerant
    // parse matters here: a malformed envelope must never reach the user as visible chat text.
    if (text.startsWith("{") || text.startsWith("[")) {
      const inner = this.parseModelJson(text);
      const innerReply = typeof inner?.reply === "string" ? inner.reply.trim() : "";
      text = innerReply || "";
    }
    return (text || fallback).slice(0, 5000);
  }

  // `intent` here is the router's own decision (intentFromZyraModelAction), so this validates and
  // shapes what the model asked for rather than second-guessing it: operations must be well-formed
  // and reference something real, and rows are only returned for actions that display them.
  normalizeZyraChatDecision(raw: Body, message: string, existingTestcases: ZyraGenerationInput["existingTestcases"], intent: ZyraChatIntent): ZyraChatDecision {
    const modelActionType = ["answer", "create", "update", "archive", "suite", "run", "bug", "automation", "performance", "data_validation", "ai_eval", "requirement", "plan", "doc_checklist", "qa_assessment", "reports", "knowledge", "workspace", "mixed"].includes(String(raw.actionType))
      ? String(raw.actionType) as ZyraChatDecision["actionType"]
      : "answer";
    const mutationIntent =
      intent === "create" ||
      intent === "update" ||
      intent === "archive" ||
      intent === "suite" ||
      intent === "run" ||
      intent === "bug" ||
      intent === "automation" ||
      intent === "performance" ||
      intent === "data_validation" ||
      intent === "ai_eval" ||
      intent === "requirement" ||
      intent === "plan" ||
      intent === "doc_checklist" ||
      intent === "qa_assessment" ||
      intent === "reports" ||
      intent === "knowledge" ||
      intent === "workspace";
    const tableIntent = intent === "list" || intent === "create" || intent === "update" || intent === "archive";
    const actionType: ZyraChatDecision["actionType"] =
      intent === "suite" ? "suite"
        : intent === "run" ? "run"
        : intent === "bug" ? "bug"
        : intent === "automation" ? "automation"
        : intent === "performance" ? "performance"
        : intent === "data_validation" ? "data_validation"
        : intent === "ai_eval" ? "ai_eval"
        : intent === "requirement" ? "requirement"
        : intent === "plan" ? "plan"
        : intent === "doc_checklist" ? "doc_checklist"
        : intent === "qa_assessment" ? "qa_assessment"
        : intent === "reports" ? "reports"
        : intent === "knowledge" ? "knowledge"
        : intent === "workspace" ? "workspace"
        : (mutationIntent ? modelActionType : "answer");
    const opTypes = [
      "create",
      "update",
      "archive",
      "create_suite",
      "update_suite",
      "delete_suite",
      "move_to_suite",
      "duplicate_testcase",
      "restore_testcase",
      "bulk_update_testcases",
      "add_testcase_comment",
      "create_run",
      "update_run",
      "delete_run",
      "remove_run_testcases",
      "update_execution_status",
      "assign_run_executions",
      "share_run",
      "create_bug",
      "update_bug",
      "delete_bug",
      "link_bug_items",
      "unlink_bug_item",
      "add_bug_comment",
      "bulk_update_bugs",
      "generate_script",
      "run_script",
      "create_performance_test",
      "update_performance_test",
      "delete_performance_test",
      "run_performance_test",
      "cancel_performance_run",
      "analyze_performance_test",
      "set_performance_baseline",
      "compare_performance_runs",
      "get_performance_report",
      "create_data_validation_suite",
      "update_data_validation_suite",
      "delete_data_validation_suite",
      "get_data_validation_report",
      "triage_data_validation_item",
      "create_bug_from_validation_diff",
      "create_ai_eval_target",
      "update_ai_eval_target",
      "delete_ai_eval_target",
      "create_ai_eval_dataset",
      "update_ai_eval_dataset",
      "delete_ai_eval_dataset",
      "trigger_ai_eval_run",
      "get_ai_eval_report",
      "submit_ai_eval_review",
      "create_requirement",
      "update_requirement",
      "delete_requirement",
      "link_requirement_testcases",
      "unlink_requirement_testcase",
      "create_plan",
      "update_plan",
      "delete_plan",
      "add_plan_items",
      "remove_plan_item",
      "update_qa_plan",
      "unlink_plan_run",
      "create_doc_checklist",
      "update_doc_checklist",
      "delete_doc_checklist",
      "seed_doc_checklist",
      "bulk_update_doc_checklist",
      "update_release_readiness",
      "sync_release_defects",
      "update_qa_assessment",
      "get_report_summary",
      "export_report",
      "get_knowledge_summary",
      "search_knowledge_base",
      "create_knowledge_document",
      "update_knowledge_document",
      "duplicate_knowledge_document",
      "move_knowledge_document",
      "delete_knowledge_document",
      "create_knowledge_folder",
      "update_knowledge_folder",
      "move_knowledge_folder",
      "delete_knowledge_folder",
      "approve_ai_memory",
      "reject_ai_memory",
      "update_ai_memory_entry",
      "delete_ai_memory_entry",
      "add_knowledge_comment",
      "restore_knowledge_item",
      "get_workspace_overview",
      "create_custom_tag",
      "delete_custom_tag",
      "send_telegram_summary",
    ];
    const operations = normalizeJsonArray(raw.operations)
      .map((op) => {
        const type = opTypes.includes(String(op?.type)) ? String(op.type) : (intent === "suite" ? "move_to_suite" : "create");
        const externalIds = normalizeJsonArray(op?.externalIds).map((value) => String(value).trim()).filter(Boolean);
        const testcaseIds = normalizeJsonArray(op?.testcaseIds).map((value) => String(value).trim()).filter(Boolean);
        return {
          type: type as ZyraChatDecision["operations"][number]["type"],
          testcaseId: op?.testcaseId ? String(op.testcaseId) : undefined,
          externalId: op?.externalId ? String(op.externalId) : undefined,
          externalIds: externalIds.length ? externalIds.slice(0, 200) : undefined,
          testcaseIds: testcaseIds.length ? testcaseIds.slice(0, 200) : undefined,
          allExisting: op?.allExisting === true,
          fromLastPlan: op?.fromLastPlan === true,
          suiteName: op?.suiteName ? String(op.suiteName).trim().slice(0, 128) : undefined,
          suiteId: op?.suiteId ? String(op.suiteId).trim() : undefined,
          runId: op?.runId ? String(op.runId).trim() : undefined,
          runName: op?.runName ? String(op.runName).trim().slice(0, 200) : undefined,
          bugId: op?.bugId ? String(op.bugId).trim() : undefined,
          bugExternalId: op?.bugExternalId ? String(op.bugExternalId).trim().slice(0, 64) : undefined,
          bugTitle: op?.bugTitle ? String(op.bugTitle).trim().slice(0, 200) : undefined,
          targetUrl: op?.targetUrl ? String(op.targetUrl).trim().slice(0, 1024) : undefined,
          browser: op?.browser ? String(op.browser).trim().toLowerCase().slice(0, 32) : undefined,
          instructions: op?.instructions ? String(op.instructions).trim().slice(0, 2000) : undefined,
          performanceTestId: op?.performanceTestId ? String(op.performanceTestId).trim() : undefined,
          performanceTestName: op?.performanceTestName ? String(op.performanceTestName).trim().slice(0, 140) : undefined,
          draft: op?.draft && typeof op.draft === "object" ? op.draft : undefined,
          fields: op?.fields && typeof op.fields === "object" ? op.fields : undefined,
          reason: op?.reason ? String(op.reason).slice(0, 500) : undefined,
          authoringError: op?.__authoringError ? String(op.__authoringError) : undefined,
          sourceRefs: Array.isArray(op?.__sourceRefs) ? (op.__sourceRefs as ZyraSourceRef[]) : undefined
        };
      })
      .filter((op) => {
        if (op.type === "create") return !!op.draft;
        if (op.type === "create_suite") return !!op.suiteName;
        if (op.type === "update_suite") return !!(op.suiteId || op.suiteName || op.fields?.currentSuiteName) && !!(op.fields?.name || op.fields?.description !== undefined || op.fields?.preconditions !== undefined);
        if (op.type === "delete_suite") return !!(op.suiteId || op.suiteName || op.fields?.suiteName);
        if (op.type === "move_to_suite") return (!!op.suiteName || !!op.suiteId) && (op.allExisting || op.fromLastPlan || !!op.externalIds?.length || !!op.testcaseIds?.length);
        if (op.type === "duplicate_testcase" || op.type === "restore_testcase") return !!(op.testcaseId || op.externalId || op.testcaseIds?.length || op.externalIds?.length || op.fields?.testcaseId || op.fields?.externalId);
        if (op.type === "bulk_update_testcases") return !!(op.testcaseIds?.length || op.externalIds?.length || op.suiteId || op.suiteName || op.fields?.suiteId || op.fields?.suiteName) && !!(op.fields && Object.keys(op.fields).length > 0);
        if (op.type === "add_testcase_comment") return !!(op.testcaseId || op.externalId || op.fields?.testcaseId || op.fields?.externalId) && !!(op.fields?.body || op.fields?.comment || op.reason);
        if (op.type === "create_run") return !!(op.runName || op.fields?.name);
        if (op.type === "update_run" || op.type === "delete_run") return !!(op.runId || op.runName);
        if (op.type === "remove_run_testcases") {
          return !!(op.runId || op.runName || op.fields?.runId || op.fields?.runName) && !!(op.testcaseIds?.length || op.externalIds?.length || op.testcaseId || op.externalId || op.suiteId || op.suiteName || op.fields?.testcaseIds?.length || op.fields?.externalIds?.length || op.fields?.testcaseId || op.fields?.externalId || op.fields?.suiteId || op.fields?.suiteName);
        }
        if (op.type === "update_execution_status") {
          return !!(op.runId || op.runName || op.fields?.runId || op.fields?.runName) && !!op.fields?.status;
        }
        if (op.type === "assign_run_executions") {
          return !!(op.runId || op.runName || op.fields?.runId || op.fields?.runName) && (op.fields?.assigneeId !== undefined || op.fields?.assigneeName !== undefined || op.fields?.assigneeEmail !== undefined || op.fields?.assignee !== undefined);
        }
        if (op.type === "share_run") {
          return !!(op.runId || op.runName || op.fields?.runId || op.fields?.runName);
        }
        if (op.type === "create_bug") return !!(op.bugTitle || op.fields?.title);
        if (op.type === "update_bug" || op.type === "delete_bug") return !!(op.bugId || op.bugExternalId || op.bugTitle);
        if (op.type === "link_bug_items" || op.type === "unlink_bug_item") {
          return !!(op.bugId || op.bugExternalId || op.bugTitle || op.fields?.bugId || op.fields?.bugExternalId || op.fields?.bugTitle) &&
            !!(op.testcaseIds?.length || op.externalIds?.length || op.testcaseId || op.externalId || op.runId || op.runName || op.fields?.linkId || op.fields?.testcaseIds?.length || op.fields?.externalIds?.length || op.fields?.testcaseId || op.fields?.externalId || op.fields?.runId || op.fields?.runName);
        }
        if (op.type === "add_bug_comment") {
          return !!(op.bugId || op.bugExternalId || op.bugTitle || op.fields?.bugId || op.fields?.bugExternalId || op.fields?.bugTitle) &&
            !!(op.fields?.body || op.fields?.comment || op.reason);
        }
        if (op.type === "bulk_update_bugs") {
          return !!(op.fields && Object.keys(op.fields).length > 0) &&
            !!(op.fields?.bugIds?.length || op.fields?.bugExternalIds?.length || op.fields?.externalIds?.length || op.externalIds?.length || op.bugId || op.bugExternalId || op.fields?.fromStatus);
        }
        if (op.type === "generate_script" || op.type === "run_script") return !!(op.testcaseId || op.externalId || op.testcaseIds?.length || op.externalIds?.length);
        if (op.type === "create_performance_test") return !!(op.targetUrl || op.fields?.targetUrl);
        if (op.type === "update_performance_test" || op.type === "delete_performance_test") return !!(op.performanceTestId || op.performanceTestName || op.fields?.performanceTestId || op.fields?.testId || op.fields?.id || op.fields?.name || op.fields?.currentName);
        if (op.type === "run_performance_test" || op.type === "cancel_performance_run" || op.type === "analyze_performance_test" || op.type === "set_performance_baseline" || op.type === "compare_performance_runs" || op.type === "get_performance_report") return true;
        if (op.type === "create_data_validation_suite") return !!(op.suiteName || op.fields?.name);
        if (op.type === "update_data_validation_suite" || op.type === "delete_data_validation_suite") return !!(op.suiteId || op.suiteName || op.fields?.suiteId || op.fields?.suiteName || op.fields?.currentName || op.fields?.name);
        if (op.type === "get_data_validation_report") return true;
        if (op.type === "triage_data_validation_item") return !!(op.fields?.itemId || op.fields?.rowKey) && !!(op.fields?.triageStatus || op.fields?.status);
        if (op.type === "create_bug_from_validation_diff") return !!(op.fields?.itemId || op.fields?.rowKey);
        if (op.type === "create_ai_eval_target") return !!(op.fields?.name && op.fields?.endpointUrl);
        if (op.type === "update_ai_eval_target" || op.type === "delete_ai_eval_target") return !!(op.fields?.targetId || op.fields?.targetName || op.fields?.currentName || op.fields?.name);
        if (op.type === "create_ai_eval_dataset") return !!(op.fields?.title && op.fields?.prompt && op.fields?.expectedBehavior);
        if (op.type === "update_ai_eval_dataset" || op.type === "delete_ai_eval_dataset") return !!(op.fields?.datasetId || op.fields?.title || op.fields?.currentTitle);
        if (op.type === "trigger_ai_eval_run" || op.type === "get_ai_eval_report") return true;
        if (op.type === "submit_ai_eval_review") return !!(op.fields?.datasetId || op.fields?.title) && !!(op.fields?.dimensionScores && typeof op.fields.dimensionScores === "object");
        if (op.type === "create_requirement") return !!(op.fields?.title || op.fields?.name || op.draft?.title);
        if (op.type === "update_requirement") return !!(op.fields?.id || op.fields?.reqKey || op.fields?.currentReqKey || op.fields?.title || op.fields?.currentTitle);
        if (op.type === "delete_requirement") return !!(op.fields?.id || op.fields?.reqKey || op.fields?.title);
        if (op.type === "link_requirement_testcases" || op.type === "unlink_requirement_testcase") {
          return !!(op.fields?.id || op.fields?.reqKey || op.fields?.title) && !!(op.testcaseIds?.length || op.externalIds?.length || op.testcaseId || op.externalId || op.suiteId || op.suiteName || op.fields?.testcaseIds?.length || op.fields?.externalIds?.length || op.fields?.testcaseId || op.fields?.externalId || op.fields?.suiteId || op.fields?.suiteName);
        }
        if (op.type === "create_plan") return !!(op.fields?.name || op.fields?.title || op.draft?.name);
        if (op.type === "update_plan") return !!(op.fields?.planId || op.fields?.id || op.fields?.planName || op.fields?.currentName || op.fields?.name || op.draft?.name);
        if (op.type === "delete_plan") return !!(op.fields?.planId || op.fields?.id || op.fields?.planName || op.fields?.name || op.fields?.title);
        if (op.type === "add_plan_items") return !!(op.fields?.planId || op.fields?.id || op.fields?.planName || op.fields?.name) && !!(op.testcaseIds?.length || op.externalIds?.length || op.testcaseId || op.externalId || op.suiteId || op.suiteName || op.fields?.testcaseIds?.length || op.fields?.externalIds?.length || op.fields?.testcaseId || op.fields?.externalId || op.fields?.suiteId || op.fields?.suiteName);
        if (op.type === "remove_plan_item") return !!(op.fields?.planId || op.fields?.id || op.fields?.planName || op.fields?.name) && !!(op.fields?.itemId || op.testcaseIds?.length || op.externalIds?.length || op.testcaseId || op.externalId || op.suiteId || op.suiteName || op.fields?.testcaseIds?.length || op.fields?.externalIds?.length || op.fields?.testcaseId || op.fields?.externalId || op.fields?.suiteId || op.fields?.suiteName);
        if (op.type === "update_qa_plan") return !!(op.fields?.planId || op.fields?.id || op.fields?.planName || op.fields?.name) && !!(op.fields && Object.keys(op.fields).length > 0);
        if (op.type === "unlink_plan_run") return !!(op.runId || op.runName || op.fields?.runId || op.fields?.runName);
        if (op.type === "create_doc_checklist") return !!(op.fields?.docName || op.fields?.name || op.fields?.title);
        if (op.type === "update_doc_checklist" || op.type === "delete_doc_checklist") return !!(op.fields?.id || op.fields?.docName || op.fields?.currentDocName || op.fields?.name);
        if (op.type === "seed_doc_checklist") return true;
        if (op.type === "bulk_update_doc_checklist") {
          const hasFilter = !!(
            (Array.isArray(op.fields?.ids) && op.fields.ids.length > 0) ||
            (Array.isArray(op.fields?.docNames) && op.fields.docNames.length > 0) ||
            op.fields?.category ||
            op.fields?.fromStatus
          );
          const hasChange = !!(
            op.fields?.status !== undefined ||
            typeof op.fields?.isMandatory === "boolean" ||
            op.fields?.picName !== undefined ||
            op.fields?.category !== undefined && op.fields?.docNames?.length ||
            op.fields?.notes !== undefined
          );
          return hasFilter && hasChange;
        }
        if (op.type === "update_release_readiness") return !!(op.fields && Object.keys(op.fields).length > 0);
        if (op.type === "sync_release_defects") return true;
        if (op.type === "update_qa_assessment") return !!(op.fields && Object.keys(op.fields).length > 0);
        if (op.type === "get_report_summary" || op.type === "export_report") return true;
        if (op.type === "get_knowledge_summary") return true;
        if (op.type === "search_knowledge_base") return !!String(op.fields?.q || op.fields?.query || op.reason || "").trim();
        if (op.type === "create_knowledge_document") return !!String(op.fields?.title || "").trim();
        if (
          op.type === "update_knowledge_document" ||
          op.type === "duplicate_knowledge_document" ||
          op.type === "move_knowledge_document" ||
          op.type === "delete_knowledge_document" ||
          op.type === "approve_ai_memory" ||
          op.type === "reject_ai_memory"
        ) {
          return !!String(op.fields?.documentId || op.fields?.id || op.fields?.currentTitle || op.fields?.title || "").trim();
        }
        if (op.type === "create_knowledge_folder") return !!String(op.fields?.name || op.suiteName || "").trim();
        if (op.type === "update_knowledge_folder" || op.type === "move_knowledge_folder" || op.type === "delete_knowledge_folder") {
          return !!String(op.fields?.folderId || op.fields?.id || op.fields?.currentName || op.fields?.name || op.suiteName || "").trim();
        }
        if (op.type === "update_ai_memory_entry") {
          return !!String(op.fields?.entryId || "").trim() && typeof op.fields?.note === "string";
        }
        if (op.type === "delete_ai_memory_entry") return !!String(op.fields?.entryId || "").trim();
        if (op.type === "add_knowledge_comment") {
          return !!String(op.fields?.documentId || op.fields?.id || op.fields?.title || "").trim() && !!String(op.fields?.body || op.fields?.comment || op.fields?.text || "").trim();
        }
        if (op.type === "restore_knowledge_item") {
          return !!String(op.fields?.itemId || op.fields?.documentId || op.fields?.folderId || op.fields?.fileId || op.fields?.id || op.fields?.title || op.fields?.name || op.fields?.versionId || "").trim();
        }
        if (op.type === "get_workspace_overview") return true;
        if (op.type === "create_custom_tag") return !!String(op.fields?.name || "").trim();
        if (op.type === "delete_custom_tag") return !!String(op.fields?.tagId || op.fields?.id || op.fields?.name || "").trim();
        if (op.type === "send_telegram_summary") return !!String(op.fields?.message || op.fields?.body || op.reason || "").trim();
        // An archive may name a SET (every existing testcase, or several ids) as well as one case —
        // a confirmed "delete all the test cases" arrives as allExisting:true, and dropping it here
        // is what left the confirmation with nothing to stage. applyZyraChatOperations expands it.
        if (op.type === "archive") return op.testcaseId || op.externalId || op.allExisting || !!op.externalIds?.length || !!op.testcaseIds?.length;
        return op.testcaseId || op.externalId; // update
      })
      .slice(0, LegacyService.ZYRA_CHAT_MAX_OPERATIONS);
    const testcases = tableIntent
      ? normalizeJsonArray(raw.testcases)
          .filter((row) => row && typeof row === "object" && Boolean(row.title || row.externalId || row.id))
          .slice(0, 25)
      : [];
    return {
      reply: this.sanitizeZyraReply(raw.reply, this.defaultZyraReply(message, existingTestcases)),
      reasoningSummary: String(raw.reasoningSummary || this.defaultReasoningSummary(existingTestcases.length)).slice(0, 1500),
      actionType,
      operations: mutationIntent ? operations : [],
      testcases
    };
  }

  // ─── Degraded mode ───────────────────────────────────────────────────────────
  // Everything below runs ONLY when the AI is unreachable: no key allocated, the provider errored,
  // or the response was unusable. It is not a router and never competes with the model for a live
  // request (that ambiguity is what produced the "generated but never saved" bug — a keyword table
  // decided the request meant "answer" and the model's reply was believed). Kept deliberately so
  // an outage degrades to something useful instead of an error string.
  zyraDegradedDecision(
    message: string,
    existingTestcases: ZyraGenerationInput["existingTestcases"],
    reason: string
  ): ZyraChatDecision {
    const intent = this.detectZyraChatIntent(message);
    const ru = zyraReplyLanguage() === "ru";
    const note = ru
      ? ZYRA_RU.degradedNote(reason)
      : `⚠️ Asisten QA's AI provider is unavailable right now (${reason}), so this is a best-effort answer from the test repository only — no test cases were generated or changed.`;
    // Generation genuinely cannot happen without the provider — say so rather than pretending.
    if (intent === "create" || intent === "update" || intent === "archive" || intent === "suite") {
      return {
        reply: ru
          ? ZYRA_RU.degradedRefuse(note, intent === "create")
          : `${note}\n\nI can't ${intent === "create" ? "generate test cases" : "change the test repository"} until the provider is reachable. Check Settings → AI Providers, then ask me again.`,
        reasoningSummary: ru
          ? `Режим без ИИ (${reason}). Запрос «${intent}» отклонён, чтобы не изменять репозиторий без контекста ИИ.`
          : `Degraded mode (${reason}). Refused a ${intent} request rather than mutating the repository without AI context.`,
        actionType: "answer",
        operations: [],
        testcases: []
      };
    }
    // Read-only requests can still be served from the repository snapshot, as a table.
    if (intent === "list" && existingTestcases.length) {
      return {
        reply: ru ? ZYRA_RU.degradedList(note) : `${note}\n\nHere is the nearest existing coverage I could match.`,
        reasoningSummary: ru
          ? `Режим без ИИ (${reason}). Показаны существующие тест-кейсы из репозитория: ${existingTestcases.length}.`
          : `Degraded mode (${reason}). Listed ${existingTestcases.length} existing testcase(s) from repository context.`,
        actionType: "answer",
        operations: [],
        testcases: existingTestcases.slice(0, 25).map((tc) => this.chatDraftRow(tc, "covered", "Existing coverage matched without AI."))
      };
    }
    return {
      reply: `${note}\n\n${this.defaultZyraReply(message, existingTestcases)}`,
      reasoningSummary: ru
        ? `Режим без ИИ (${reason}). ${this.defaultReasoningSummary(existingTestcases.length)}`
        : `Degraded mode (${reason}). ${this.defaultReasoningSummary(existingTestcases.length)}`,
      actionType: "answer",
      operations: [],
      testcases: []
    };
  }

  // Keyword intent detection. NOT the router — the AI decides live requests (see
  // buildZyraChatDecision). This only shapes the degraded reply above, which is why the verb stems
  // matter less here, but they are kept correct anyway.
  detectZyraChatIntent(message: string): ZyraChatIntent {
    const lower = message.toLowerCase();
    const testcaseWords = /\b(testcase|test case|testcases|test cases|case|cases|coverage)\b/.test(lower);
    const createWords = /\b(creat|generat|draft|prepar|author)\w*\b|\b(add|adds|added|adding|write|writes|writing|wrote|make|makes|making|new)\b/.test(lower);
    const updateWords = /\b(updat|chang|revis|edit|modif|improv)\w*\b|\b(mark|marks|marked)\b/.test(lower);
    const archiveWords = /\b(remov|delet|archiv|deprecat)\w*\b|\b(drop|drops|dropped)\b/.test(lower);
    const saveWords = /\b(sav(e|es|ed|ing)|stor(e|es|ed|ing)|persist(s|ed|ing)?)\b/.test(lower);
    const listWords = /\b(show|list|which|what|find|display|compare|covered|covers|coverage|existing)\b/.test(lower);
    const exampleWords = /\b(example|sample|explain|how|why|what is|what are|walk me|describe)\b/.test(lower);
    // "folder" alone is ambiguous — a testcase suite in "create a folder" phrasing, a knowledge-base
    // folder in "knowledge base 'X' folder" phrasing.
    const knowledgeBaseWords = /\bknowledge\s*base\b/.test(lower);
    const suiteWords = /\b(suite|suites)\b/.test(lower) || (/\b(folder|folders)\b/.test(lower) && !knowledgeBaseWords);
    const moveWords = /\b(move|moved|moving|assign|assigned|organi[sz]e|organi[sz]ed|group|grouped|regroup|categori[sz]e|reorgani[sz]e)\b/.test(lower);
    const analysisWords = /\b(review|analyse|analyze|gap|gaps|let me know|tell me|identify|what to|which to|what we need|which we need|what cases|which cases)\b/.test(lower);

    if (saveWords && !updateWords && !archiveWords) return "create";
    if (suiteWords || (moveWords && testcaseWords)) return "suite";
    if (archiveWords && testcaseWords) return "archive";
    if (updateWords && testcaseWords) return "update";
    if (createWords && testcaseWords && analysisWords) return "list";
    if (createWords && testcaseWords) return "create";
    if (testcaseWords && listWords) return "list";
    if (exampleWords) return "example";
    return "answer";
  }

  // The conversation as the model should see it, with every assistant turn annotated by what it
  // ACTUALLY wrote to the repository. This is the fact that makes "save it" resolvable: a reply
  // enumerating 15 test cases and a reply that saved 15 test cases read identically as prose, and
  // the model cannot tell them apart from its own words — so it is told. Persisted rows carry an
  // id (chatTestcaseRow); rows that were only suggested do not (chatDraftRow).
  zyraTranscript(history: Body[]): string {
    if (!history.length) return "No prior chat.";
    return history.map((row) => {
      const content = this.zyraRowContent(row);
      if (String(row?.role) !== "assistant") return `user: ${content}`;
      const rows = normalizeJsonArray(row?.testcases);
      const saved = rows.filter((item) => this.zyraRowPersisted(item));
      const externalIds = saved.map((item) => String((item as Body).externalId || "")).filter(Boolean);
      /*
       * The annotation says what the turn PERSISTED. Basecamp 10231190735 and 10231274688 showed
       * what it was missing: whether the turn was still waiting on the user.
       *
       * A turn that proposed an archive ("Should I archive PRO-TC-124? Reply yes to confirm") saves
       * nothing, so it was annotated "[saved nothing — any testcases named in this reply do not
       * exist in the repository]" — and the very next instruction tells the model to trust the
       * annotations over its own earlier wording. So when the user replied "yes", the one fact
       * needed to resolve it had been described as something not to rely on, the turn routed to
       * `answer`, and nothing was archived while the reply said it had been.
       *
       * Naming the action type the turn was routed as gives the confirmation an antecedent. It is a
       * fact we already store (zyra_chat_messages.action_type) rather than another rule in the
       * prompt, and it is the model — not a keyword matcher — that decides what "yes" refers to.
       *
       * pending (below) is the same PROPOSAL/OFFER classification zyraConfirmationHint uses to decide
       * whether to retry a turn server-side — one predicate, two consumers, so the annotation shown
       * to the model and the condition that triggers a retry can never silently drift apart.
       */
      const pending = this.zyraPendingConfirmation(row);
      const proposal = pending?.kind === "proposal"
        ? ` [this turn was routed as '${pending.actionType}' but wrote nothing — treat it as a PROPOSAL still awaiting the user's go-ahead; if their next message confirms it, carry it out now]`
        : "";
      const offer = pending?.kind === "offer"
        ? " [this turn ended with an offer to act — if the user's next message confirms it (yes, go ahead, please do, do it), work out what was offered and carry it out now]"
        : "";
      const note = saved.length
        ? `[saved ${saved.length} testcase(s) to the repository${externalIds.length ? `: ${externalIds.join(", ")}` : ""}]`
        : "[saved nothing — any testcases named in this reply do not exist in the repository]";
      return `assistant ${note}${proposal}${offer}: ${content}`;
    }).join("\n");
  }

  // Shared by zyraTranscript (row content shown to the model) and zyraPendingConfirmation (row
  // content matched against ZYRA_OFFER_PATTERN) — a stored assistant row's `content` column is
  // sometimes the raw model JSON rather than the extracted reply string, so both callers need the
  // same unwrap.
  zyraRowContent(row: Body): string {
    const content = String(row?.content || "");
    const trimmed = content.trim();
    if (trimmed.startsWith("{")) {
      try {
        const parsed = JSON.parse(trimmed);
        if (typeof parsed?.reply === "string" && parsed.reply) return parsed.reply;
      } catch { /* not JSON — use as-is */ }
    }
    return content;
  }

  // One predicate, two consumers (see the comment on the `pending` const in zyraTranscript above):
  // the annotation shown to the model, and the confirmation-retry check in sendZyraChatMessage that
  // decides whether a turn that answered with zero operations had something concrete to confirm.
  // Returns null for a user row, a row that actually persisted something, or a row that neither
  // proposed nor offered anything — i.e. there is nothing for a later "yes" to resolve against.
  // Shared by zyraTranscript's "saved N testcase(s)" note and zyraPendingConfirmation below — both
  // answer the same question ("did this turn actually write to the repository, or only preview
  // something?") and must use the identical rule or the two annotations can contradict each other
  // in the very same transcript line, which is exactly what happened before this was unified: a
  // staged update turn read simultaneously as "[saved 2 testcase(s)...]" (from the old raw
  // `item.id` check) AND "[...routed as 'update' but wrote nothing... PROPOSAL...]" (from the fixed
  // check below), because the two call sites computed "persisted" two different ways.
  //
  // A staged update/archive PREVIEW carries the id of the EXISTING testcase it proposes to change
  // (applyZyraChatOperations builds it from the real row + the pending fields, see `preview` there)
  // — that id is the target's, not proof anything was written this turn. Only "moved"/"covered" rows
  // (chatTestcaseRow/chatDraftRow action strings for genuinely persisted or genuinely pre-existing
  // content) count as real; "proposed-*" and "suggested" never do, regardless of the id they carry.
  // A raw model-authored `list` row has no `action` at all — that's a citation of real repository
  // state, not a draft, so it still counts as real (`action` defaults to "" here, which is neither
  // prefix, so this correctly returns true for it).
  zyraRowPersisted(item: unknown): boolean {
    const value = (item || {}) as Body;
    if (!value.id) return false;
    const action = String(value.action || "");
    return action !== "suggested" && !action.startsWith("proposed-");
  }

  zyraPendingConfirmation(row: Body): { kind: "proposal" | "offer"; actionType?: string; content: string } | null {
    if (String(row?.role) !== "assistant") return null;
    const rows = normalizeJsonArray(row?.testcases);
    if (rows.some((item) => this.zyraRowPersisted(item))) return null;
    const content = this.zyraRowContent(row);
    const actionType = String(row?.action_type || row?.actionType || "").trim();
    if (actionType === "create" || actionType === "archive" || actionType === "update") {
      return { kind: "proposal", actionType, content };
    }
    if (
      ZyraAiService.ZYRA_OFFER_PATTERN.test(content) ||
      ZyraAiService.ZYRA_STAGED_AWAITING_PATTERN.test(content) ||
      ZYRA_RU_OFFER.test(foldRu(content)) ||
      ZYRA_RU_STAGED_AWAITING.test(foldRu(content))
    ) {
      return { kind: "offer", content };
    }
    return null;
  }

  // Deliberately narrow: an offer phrase immediately followed by an action verb and a question mark
  // within a short window, not "any sentence with a question mark" (which would flag ordinary
  // clarifying questions like "which module should this cover?" as something to auto-confirm).
  static readonly ZYRA_OFFER_PATTERN =
    /\b(would you like me to|do you want me to|want me to|should i|shall i)\b[^.!?\n]{0,120}\b(generat|creat|add|writ|draft|archiv|remov|delet|updat|chang|mov|assign|organi[sz]e)\w*\b[^.!?\n]{0,120}\?/i;

  // A turn routed `answer` (an analysis/candidate-list step, not yet confident enough to emit an
  // operation) can still leave the user with something concrete to confirm, without ever phrasing
  // it as a "would you like me to...?" question — e.g. "9 updates are staged for your review —
  // nothing is changed in the repository until you save them." ZYRA_OFFER_PATTERN never matched
  // this shape (no trailing "?"), so a plain "go ahead" after it had no antecedent: the retry in
  // sendZyraChatMessage never fired, the model repeated the same analysis, and (before the
  // ZYRA_COMPLETION_CLAIM fix nearby) the false-completion banner kept re-firing on it too —
  // together the exact "same error on the second chat" loop this pattern closes.
  static readonly ZYRA_STAGED_AWAITING_PATTERN =
    /\b(staged|drafted|proposed)\b[^.!?\n]{0,60}\bfor\s+(your\s+)?review\b|\bnothing\s+(is|has\s+been)\s+(changed|written|saved)\b[^.!?\n]{0,100}\buntil\s+you\s+save\b|\bawaiting\s+(your\s+)?(go[\s-]?ahead|confirmation|approval)\b/i;

  // Whole-message match on the TRIMMED user text (not a substring anywhere in a longer message) —
  // "yes" confirms; "yes but not the archive one" does not, because it isn't only "yes". This gates
  // the confirmation retry in sendZyraChatMessage, which re-calls the model, so it is held to the
  // same false-positive discipline as ZYRA_OFFER_PATTERN above, just anchored rather than windowed.
  static readonly ZYRA_AFFIRMATIVE_PATTERN =
    /^(yes please|yes|yeah|yep|yup|sure|ok|okay|confirmed?|correct|go ahead|do it|please do it|please do|do that|please proceed|proceed|sounds good|go for it)[\s.!]*$/i;

  // The Russian alternatives are OR-ed in for every session: a Russian word cannot occur in an
  // English message, so English confirmations behave exactly as before.
  zyraIsConfirmation(message: string): boolean {
    return ZyraAiService.ZYRA_AFFIRMATIVE_PATTERN.test(message.trim()) || ZYRA_RU_AFFIRMATIVE.test(foldRu(message.trim()));
  }

  // Whether this message may make a confirmed archive happen NOW (applyZyraChatOperations). Wider
  // than zyraIsConfirmation — "yes all", "yes, archive those three" are confirmations too — but it
  // must START affirmative and carry no hedge: "yes but keep TC-5", "no", "wait" never qualify, and
  // an archive the model emits on such a message is only staged for review, as before.
  static readonly ZYRA_ARCHIVE_CONFIRM_START =
    /^(yes|yeah|yep|yup|sure|ok|okay|confirm(ed)?|go ahead|proceed|do it|please (do|proceed|go ahead))\b/i;
  static readonly ZYRA_ARCHIVE_CONFIRM_HEDGE =
    /\b(no|not|don'?t|cancel|stop|except|but|keep|wait|unless|only if|instead)\b/i;
  zyraIsArchiveConfirmation(message: string): boolean {
    const text = message.trim();
    if (this.zyraIsConfirmation(text)) return true;
    return ZyraAiService.ZYRA_ARCHIVE_CONFIRM_START.test(text) && !ZyraAiService.ZYRA_ARCHIVE_CONFIRM_HEDGE.test(text);
  }

  // Resolve the router's suite against reality: an id only counts if the suite exists, a name is
  // matched case-insensitively to an existing suite, and a genuinely new name is passed through to
  // be created on demand.
  resolveRoutedZyraSuite(
    routed: { id?: string; name?: string } | null | undefined,
    suites: Array<{ id: string; name: string }>
  ): { id?: string; name: string } | null {
    if (!routed) return null;
    const byId = routed.id ? suites.find((suite) => suite.id === routed.id) : undefined;
    if (byId) return { id: byId.id, name: byId.name };
    const name = String(routed.name || "").trim();
    if (!name) return null;
    const byName = suites.find((suite) => suite.name.trim().toLowerCase() === name.toLowerCase());
    return byName ? { id: byName.id, name: byName.name } : { name };
  }

  // The suite the router named for a create request, read off whichever operation carries one. An
  // id it invented is dropped rather than trusted (see resolveRoutedZyraSuite); a name it invented
  // is fine, because suites are created by name on demand.
  routedZyraSuite(raw: Body, suites: Array<{ id: string; name: string }>): { id?: string; name?: string } | null {
    const op = normalizeJsonArray(raw?.operations).find((candidate) => {
      const type = String((candidate as Body)?.type || "");
      return (type === "create" || type === "move_to_suite" || type === "create_suite")
        && ((candidate as Body)?.suiteId || (candidate as Body)?.suiteName);
    }) as Body | undefined;
    if (!op) return null;
    const suiteId = op.suiteId ? String(op.suiteId).trim() : "";
    const matchedById = suiteId ? suites.find((suite) => suite.id === suiteId) : undefined;
    if (matchedById) return { id: matchedById.id, name: matchedById.name };
    const suiteName = op.suiteName ? String(op.suiteName).trim().slice(0, 128) : "";
    return suiteName ? { name: suiteName } : null;
  }

  normalizeZyraCapabilities(raw: unknown): ZyraCapabilities {
    const caps = (raw && typeof raw === "object" ? raw : {}) as Body;
    return {
      generation: caps.generation !== false,
      knowledgeBase: caps.knowledgeBase !== false,
      testcaseStorage: caps.testcaseStorage !== false,
      suiteOperations: caps.suiteOperations !== false,
      runOperations: caps.runOperations !== false,
      bugOperations: caps.bugOperations !== false,
      automationOperations: caps.automationOperations !== false,
      performanceOperations: caps.performanceOperations !== false,
      dataValidationOperations: caps.dataValidationOperations !== false,
      aiEvalOperations: caps.aiEvalOperations !== false,
      manualRequirements: caps.manualRequirements !== false,
      qaAssessment: caps.qaAssessment !== false,
      releaseReadiness: caps.releaseReadiness !== false
    };
  }

  async zyraAgentSettings(projectId: string): Promise<Body> {
    const project = await this.legacy.getProject(projectId).catch(() => ({} as Body));
    return (this.legacy.parseProjectSettings((project as Body).settings).zyraAgent || {}) as Body;
  }

  async zyraProjectCapabilities(projectId: string): Promise<ZyraCapabilities> {
    const zyraAgent = await this.zyraAgentSettings(projectId);
    return this.normalizeZyraCapabilities(zyraAgent.capabilities);
  }

  static readonly ZYRA_CAPABILITY_OFF_REASON: Record<keyof ZyraCapabilities, string> = {
    generation: "Test case generation is off for this project",
    knowledgeBase: "Knowledge base access is off for this project",
    testcaseStorage: "Test case storage is off for this project",
    suiteOperations: "Suite operations are off for this project",
    runOperations: "Test run operations are off for this project",
    bugOperations: "Bug operations are off for this project",
    automationOperations: "Playwright automation operations are off for this project",
    performanceOperations: "Grafana k6 performance operations are off for this project",
    dataValidationOperations: "Data Validation operations are off for this project",
    aiEvalOperations: "AI Feature Evaluation operations are off for this project",
    manualRequirements: "Manual requirements access is off for this project",
    qaAssessment: "QA Assessment access is off for this project",
    releaseReadiness: "Release readiness & document checklist access is off for this project"
  };

  zyraCapabilityDisabled(capability: keyof ZyraCapabilities, existingCount: number): ZyraChatDecision {
    const label: Record<keyof ZyraCapabilities, string> = {
      generation: "Test case generation",
      knowledgeBase: "Knowledge base access",
      testcaseStorage: "Test case storage operations (create, update, delete, bulk)",
      suiteOperations: "Suite operations (create, move/assign)",
      runOperations: "Test run operations (create, update, delete)",
      bugOperations: "Bug operations (create, update, delete)",
      automationOperations: "Playwright automation operations (generate, heal, run scripts)",
      performanceOperations: "Grafana k6 performance operations (create, run, analyze load tests)",
      dataValidationOperations: "Data Validation operations (manage suites, inspect diffs, triage, create bugs)",
      aiEvalOperations: "AI Feature Evaluation operations (manage targets, datasets, runs, human reviews)",
      manualRequirements: "Manual requirements access (REQ-MANUAL-*)",
      qaAssessment: "QA Assessment access (risk & handover summary)",
      releaseReadiness: "Release readiness & document checklist access"
    };
    const reason = zyraReplyLanguage() === "ru"
      ? ZYRA_RU.capabilityDisabled(ZYRA_RU.capabilityLabel[capability])
      : `${label[capability]} is currently disabled for Asisten QA in this project. Enable it under Asisten QA → Settings → Capabilities, then try again.`;
    return {
      reply: reason,
      reasoningSummary: zyraReplyLanguage() === "ru"
        ? `Запрошена отключённая возможность Asisten QA (${capability}). Ближайших тест-кейсов для контекста: ${existingCount}.`
        : `Requested a disabled Asisten QA capability (${capability}). ${existingCount} nearby testcase(s) available for context.`,
      actionType: "answer",
      operations: [],
      testcases: []
    };
  }

  // Generation is allowed but storage is OFF: keep the generated drafts as suggestions, persist nothing.
  applyStorageGateToGenerated(decision: ZyraChatDecision, capabilities: ZyraCapabilities): ZyraChatDecision {
    if (capabilities.testcaseStorage) return decision;
    return {
      ...decision,
      operations: [],
      actionType: "answer",
      reply: zyraReplyLanguage() === "ru"
        ? ZYRA_RU.storageGate(decision.reply)
        : `Test case storage is disabled for Asisten QA in this project, so these are suggestions only — I did not save them. Enable "Test case storage operations" under Asisten QA → Settings → Capabilities to let me save generated testcases.\n\n${decision.reply}`
    };
  }

  // Test cases belong in the structured rows the UI renders as a table — never in the chat bubble as
  // markdown. A model that writes the table into `reply` produces cases the user can read but cannot
  // open, run, or edit; in the reported session that markdown table WAS the entire deliverable and
  // none of it existed in the repository. Tables that are not testcase listings (coverage summaries,
  // Jira comparisons) are legitimate prose and are left untouched.
  stripZyraTestcaseTables(reply: string, hasRows: boolean): string {
    return stripZyraTestcaseTablesGuard(reply, hasRows);
  }

  isZyraTestcaseTable(block: string[]): boolean {
    return isZyraTestcaseTableGuard(block);
  }

  static readonly ZYRA_POST_APPLY_SYNTHESIS_TIMEOUT_MS = 15_000;

  /**
   * Post-apply reply synthesis for mutation turns: generates a concise, honest reply grounded in
   * the actual database/staging outcome (`applied`) rather than relying on pre-execution prose.
   * Answer-only turns skip this (staying 1-call), and any failure/timeout falls back to the
   * pre-execution reply + deterministic `finalizeZyraChatReply` guards.
   */
  async synthesizeZyraPostApplyReply(
    projectId: string,
    userMessage: string,
    decision: ZyraChatDecision,
    applied: ZyraAppliedOperations
  ): Promise<ZyraChatDecision> {
    if (decision.timedOut) return decision;
    const facts = buildZyraPostApplyFacts(decision, applied);
    if (!facts.shouldSynthesize) return decision;

    const allocation = await this.legacy.zyraAiAllocation(projectId).catch(() => ({ key: null, reason: "" }));
    if (!allocation.key) return decision;

    const lang = zyraReplyLanguage();
    const systemPrompt = [
      "You are Asisten QA, an AI QA assistant. Write a concise (1-3 sentence) summary of what actually happened after executing the user's request.",
      "Rules:",
      "- State ONLY facts present in the execution outcome JSON. Never invent counts, IDs, or suites.",
      "- If stagedCount > 0, describe those items as DRAFTED/PROPOSED and staged for review — NEVER say they were already saved or created in the repository.",
      "- If persistedCount > 0 or archivedNowCount > 0, state those actual persisted changes.",
      "- If completedActions is non-empty (e.g. manual requirements, plans, runs, bugs, doc checklist items, suites, scripts), report those completed actions clearly using their exact title/detail/IDs — do NOT say nothing was saved just because stagedCount/persistedCount (which track test cases only) are 0.",
      "- Do NOT output any markdown tables of test cases.",
      lang === "ru" ? "- Respond in Russian." : "- Respond in the same language as userRequest (e.g. Indonesian if userRequest is in Indonesian, English if English)."
    ].join("\n");

    const userPrompt = JSON.stringify({
      userRequest: userMessage.slice(0, 400),
      intentSummary: decision.reply.slice(0, 400),
      executionOutcome: facts
    });

    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const result = await Promise.race([
        this.legacy.runProjectAiPrompt(projectId, systemPrompt, userPrompt, 1200),
        new Promise<null>((resolve) => {
          timer = setTimeout(() => resolve(null), ZyraAiService.ZYRA_POST_APPLY_SYNTHESIS_TIMEOUT_MS);
        })
      ]);
      const synthesized = result && typeof result.text === "string" ? result.text.trim() : "";
      return synthesized ? { ...decision, reply: synthesized } : decision;
    } catch (err) {
      this.logger.warn(`Post-apply reply synthesis failed for project ${projectId}, falling back to deterministic reconciliation: ${err instanceof Error ? err.message : String(err)}`);
      return decision;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  // Everything a reply must satisfy before the user sees it: test cases live only in the table, and
  // no claim of a mutation survives that the system did not actually perform.
  finalizeZyraChatReply(decision: ZyraChatDecision, applied: ZyraAppliedOperations, renderedRows: Body[]): string {
    return finalizeZyraChatReplyGuard(decision, applied, renderedRows);
  }

  // The reply is written by the model (or by the generator) BEFORE the operations are applied, and
  // nothing used to compare the two — so a decision that promised a mutation and then persisted
  // nothing was still reported as a success ("All 15 test cases have been saved into the Login
  // suite" over zero written rows). Prefix an honest correction rather than let the claim stand.
  /*
   * Keeps the visible reply honest about what was actually written.
   *
   * `decision.reply` is model-authored prose. It states what the model INTENDED, and the model does
   * not write — applyZyraChatOperations does, and it drops operations for several reasons: the
   * ZYRA_CHAT_MAX_OPERATIONS per-message cap, an external-id conflict that survives one retry, a
   * referenced test case or suite that does not exist, and capability gating.
   *
   * This used to correct only the all-or-nothing case (`if (applied.testcases.length) return
   * decision.reply`), so a turn that asked for 20 and applied 7 returned "Created 20 edge case test
   * scenarios..." verbatim while 7 existed — Basecamp 10212827246 ("shows success but test cases are
   * not reflected") and the "Created 20..." / "7 test cases generated" mismatch on 10212918496.
   * A partial application is now reported as a partial application, with applied.activity carrying
   * the per-operation reason.
   */
  /*
   * Failure, in the user's terms.
   *
   * The provider detail ("AI testcase generation returned invalid JSON", "429 Too Many Requests") is
   * what a developer needs and what a person asking for test cases cannot act on. It stays in
   * reasoningSummary and the activity log; this maps it to a cause and, more usefully, to the thing
   * the user can actually do about it.
   */
  /*
   * When the knowledge base has nothing to say about what was asked for.
   *
   * Basecamp 10231923903 asked for "passwordless biometric login" in a project whose knowledge base
   * has no such feature. Refusing outright is unhelpful — generic cases for a well-understood flow
   * are a real starting point — and generating silently is worse, because the reply's "after reading
   * N knowledge-base item(s)" line then implies the cases came from the team's own requirements when
   * they came from the model's general knowledge.
   *
   * So: say it plainly, hand over the generic cases anyway, and name the one thing that would make
   * them specific. The cases are still written to the repository, as every other create is — Zyra has
   * no draft state, and a case the user can read but not open or run is its own bug (2026-07-31).
   */
  /*
   * Drafts, not "created".
   *
   * Zyra's generations are written with status Draft (they always were), but the reply called them
   * created and they landed with no suite — so "created" was doing two jobs at once: the row exists,
   * and the work is done. Only the first was true. The wording says drafted, names where they are
   * staged, and says how to file them, so the state on screen and the state in the sentence agree.
   */
  static zyraDraftFilingHint(suiteName: string | null): string {
    if (zyraReplyLanguage() === "ru") {
      return suiteName === ZyraAiService.ZYRA_DRAFT_SUITE_NAME
        ? ZYRA_RU.draftFilingHintDraftSuite(ZyraAiService.ZYRA_DRAFT_SUITE_NAME)
        : ZYRA_RU.draftFilingHintSuite(suiteName);
    }
    return suiteName === ZyraAiService.ZYRA_DRAFT_SUITE_NAME
      ? `They're staged as drafts in **${ZyraAiService.ZYRA_DRAFT_SUITE_NAME}** — say "save them to <suite>" and I'll file them where they belong.`
      : `They're drafts in **${suiteName}** — review them there, or say "save them to <suite>" to move them.`;
  }

  static zyraUngroundedNote(count: number): string {
    if (zyraReplyLanguage() === "ru") return ZYRA_RU.ungroundedNote(count);
    return [
      "ℹ️ I don't have anything about this in the project's knowledge base, and no Jira ticket matched it either.",
      "",
      `I've still written ${count} test case(s) from general practice for this kind of feature, so you have somewhere to start — treat them as a draft to review rather than as coverage of your actual behaviour.`,
      "",
      "Add the requirement, spec or acceptance criteria to the knowledge base (or link the Jira ticket) and ask me again — I'll regenerate them against how your feature really works, with your own terminology and edge cases."
    ].join("\n");
  }

  static zyraKnowledgeBaseOffNote(count: number): string {
    if (zyraReplyLanguage() === "ru") return ZYRA_RU.knowledgeBaseOffNote(count);
    return [
      "ℹ️ I don't have access to the Knowledge Base — Access to Knowledge Base is turned off for Asisten QA in this project.",
      "",
      `I've created ${count} test case(s) in general, from common practice for this kind of feature — treat them as a draft to review rather than as coverage of your actual behaviour.`,
      "",
      "To ground them in your own requirements, turn on Access to Knowledge Base in Asisten QA settings and ask me again."
    ].join("\n");
  }

  // Distinct from zyraUngroundedNote: something WAS found, it just didn't clear the confident-match
  // bar (RAG_CONFIDENT_SIMILARITY) — an honest "this is a loose match" reads very differently from
  // "I found nothing", and collapsing the two into one message would either overstate a weak match
  // as real coverage or understate a genuine (if imperfect) one as nothing at all.
  static zyraWeakGroundingNote(count: number): string {
    if (zyraReplyLanguage() === "ru") return ZYRA_RU.weakGroundingNote(count);
    return [
      "⚠️ What I found in the project's knowledge base only loosely matches this request — not a strong enough match to call this real coverage.",
      "",
      `I've still written ${count} test case(s) based on what's there plus general practice for this kind of feature — treat them as a draft to review rather than confirmed coverage of your actual behaviour.`,
      "",
      "If there's a more specific requirement, spec, or Jira ticket for this feature, add it to the knowledge base (or link the ticket) and ask me again — I'll regenerate them against your actual behaviour."
    ].join("\n");
  }

  /*
   * Where Zyra's own generations land when the request named no suite.
   *
   * Chat creates used to be written with suite_id NULL, so they fell into the repository's "No
   * suite" bucket alongside anything else that had never been filed — indistinguishable from a case
   * someone created by hand and forgot to sort. They are drafts produced by an agent, and they need
   * somewhere identifiable to sit until a person decides where they belong.
   *
   * A named suite still wins: "generate 10 for Login" puts them in Login, as it always has. This is
   * only the default for a request that named nowhere.
   */
  static readonly ZYRA_DRAFT_SUITE_NAME = "Asisten QA generated test cases";

  /** The narrowed second attempt's batch size — small enough that a truncated response is unlikely. */
  static readonly ZYRA_RETRY_BATCH = 5;

  /*
   * Every outbound fetch() to an AI provider used to carry no timeout at all — not here, not in the
   * frontend's api() helper, not at the nginx layer (24h). A provider that stalls (a half-open TCP
   * connection, a silent overload with no error) left the request open indefinitely: no reply, no
   * error banner, the chat's "thinking" spinner running forever. That is indistinguishable from
   * "Zyra doesn't respond" as reported, and it is the one failure mode nothing else in this file
   * already turns into a visible outcome — every other path (a 4xx/5xx, malformed JSON, a thrown
   * exception) is already caught somewhere and answered with a message.
   *
   * These are deliberately generous, not a snappy request timeout — cutting a call short at 5-10s
   * would abort completions that were genuinely still working and turn "slow but fine" into "failed
   * for no reason", which is worse than the silence it replaces. The router is a small JSON envelope
   * and normally answers in single-digit seconds; the generation call can legitimately run to a
   * minute or more for a large batch (max_tokens scales up to 16000 — see generateZyraWithAnthropic).
   * Both budgets sit well above realistic completion time and still bound the worst case to minutes,
   * not forever.
   *
   * A timeout is NOT treated as just another provider error. buildZyraChatDecision hands it a
   * ZyraResumeCheckpoint instead of a failure reply, so the turn can be picked back up (see
   * continueZyraChatMessage) rather than forcing the user to re-ask and pay for the whole context
   * again.
   */
  static readonly ZYRA_ROUTER_TIMEOUT_MS = 60_000;
  // Base budget for a small batch (<=10 testcases — the old, and still smallest, tier). Kept as its
  // own constant because zyraGenerateTimeoutMs(10) === this is exactly the pre-existing behaviour
  // for the "1-10" tier and the generation_retry batch, and several call sites still reason about it
  // by name.
  static readonly ZYRA_GENERATE_TIMEOUT_MS = 180_000;
  static readonly ZYRA_GENERATE_TIMEOUT_MAX_MS = 1_200_000;
  // The most output tokens one generation call may ask for. A 100-testcase batch (the "all" range) writes
  // tens of thousands of tokens; the old 16000 truncated it. A model with a lower ceiling of its own is
  // retried at that ceiling (zyraModelTokenCeiling).
  static readonly ZYRA_GEN_MAX_TOKENS = 100_000;
  // Batches above this size are streamed (see generateZyraWithAnthropic).
  static readonly ZYRA_STREAM_ABOVE = 10;

  // Anthropic's rejection of an oversized max_tokens names the model's ceiling: "max_tokens: 100000 > 64000, ...".
  static zyraModelTokenCeiling(message: string): number | null {
    const match = message.match(/max_tokens:\s*\d+\s*>\s*(\d+)/i);
    return match ? Number(match[1]) : null;
  }

  // Reads a streamed Messages response into the shape a plain one has ({ content, usage }); a stream that
  // reports an error throws it. Usage arrives in two events: input at the start, output at the end.
  /** An OpenAI chat-completions stream, read into the plain response's shape (content + usage). */
  static async readOpenAiStream(response: Response, onText?: (text: string) => void): Promise<Body> {
    const decoder = new TextDecoder();
    let buffer = "";
    let text = "";
    let usage: Body = {};
    for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
      buffer += decoder.decode(chunk, { stream: true });
      let newline: number;
      while ((newline = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, newline).trim();
        buffer = buffer.slice(newline + 1);
        if (!line.startsWith("data:") || line === "data: [DONE]") continue;
        let event: Body;
        try { event = JSON.parse(line.slice(5)) as Body; } catch { continue; }
        if (event.error) throw new Error(String(event.error?.message || "The AI provider's stream failed."));
        const delta = String(event.choices?.[0]?.delta?.content || "");
        if (delta) {
          text += delta;
          onText?.(delta);
        }
        if (event.usage) usage = event.usage as Body;
      }
    }
    return { choices: [{ message: { content: text } }], usage };
  }

  static async readAnthropicStream(response: Response, onText?: (text: string) => void): Promise<Body> {
    const decoder = new TextDecoder();
    let buffer = "";
    let text = "";
    const usage: Body = {};
    for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
      buffer += decoder.decode(chunk, { stream: true });
      let newline: number;
      while ((newline = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, newline).trim();
        buffer = buffer.slice(newline + 1);
        if (!line.startsWith("data:")) continue;
        let event: Body;
        try { event = JSON.parse(line.slice(5)) as Body; } catch { continue; }
        if (event.type === "content_block_delta" && event.delta?.type === "text_delta") {
          const delta = String(event.delta.text || "");
          text += delta;
          onText?.(delta);
        }
        else if (event.type === "message_start") Object.assign(usage, event.message?.usage || {});
        else if (event.type === "message_delta") Object.assign(usage, event.usage || {});
        else if (event.type === "error") throw new Error(String(event.error?.message || "The AI provider's stream failed."));
      }
    }
    return { content: [{ type: "text", text }], usage };
  }

  /*
   * The generate-stage budget scales with how much was actually asked for. This used to be the flat
   * ZYRA_GENERATE_TIMEOUT_MS (180s) for every tier, including "all" (up to 50 testcases, the same
   * max_tokens=16000 ceiling as everything else) — a large batch takes meaningfully longer to
   * produce because it actually fills that token budget instead of finishing well under it, so the
   * fixed 180s was already tight for "all" and became the common case once the default range moved
   * from "1-10" (this function's floor) to "30-50" (Basecamp: 30-50 default generation now times
   * out at the old 180s ceiling). Linear from the 180s floor at 10, at 9s a testcase now that max_tokens
   * is no longer held at 16000 and a batch writes as much as it needs (50 -> 540s, the "all" range's 100
   * -> 990s), up to the 20-minute ceiling.
   */
  static zyraGenerateTimeoutMs(requestedCount: number): number {
    const extra = Math.max(0, requestedCount - 10) * 9_000;
    return Math.min(ZyraAiService.ZYRA_GENERATE_TIMEOUT_MAX_MS, ZyraAiService.ZYRA_GENERATE_TIMEOUT_MS + extra);
  }

  /** A fresh per-attempt budget — a model-candidate fallback loop must not have an earlier candidate's stall eat into the next one's time. */
  static zyraProviderSignal(ms: number): AbortSignal {
    return AbortSignal.timeout(ms);
  }

  // AbortSignal.timeout() rejects fetch with a DOMException named "TimeoutError"; a caller-driven
  // AbortController (not used here today, kept for completeness) would surface "AbortError" instead.
  // Never true for a rejection that came from the provider itself (a 4xx/5xx, malformed JSON) — those
  // already carry their own message and go through the normal failure path.
  isZyraTimeoutError(err: unknown): boolean {
    return err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError");
  }

  // The English classification decides; a Russian session gets the same entry from ZYRA_RU.failure.
  static zyraFailureCause(detail: string): { cause: string; advice: string } {
    const english = ZyraAiService.zyraFailureCauseEn(detail);
    if (zyraReplyLanguage() !== "ru") return english;
    const key = (
      {
        "the AI's answer came back incomplete, so I couldn't read the test cases out of it": "truncated",
        "the AI provider is rate-limiting this workspace right now": "rateLimited",
        "the AI provider rejected the workspace's key": "badKey",
        "the AI provider didn't answer in time": "timeout",
        "no AI provider is configured for this workspace": "noProvider"
      } as Record<string, keyof typeof ZYRA_RU.failure>
    )[english.cause] ?? "generic";
    return ZYRA_RU.failure[key];
  }

  static zyraFailureCauseEn(detail: string): { cause: string; advice: string } {
    const text = String(detail || "").toLowerCase();
    if (/json|parse|truncat|unterminated|unexpected token|no testcase drafts|no drafts/.test(text)) {
      return {
        cause: "the AI's answer came back incomplete, so I couldn't read the test cases out of it",
        advice: "asking for fewer cases at a time usually fixes this — try \"generate 5\" and I'll build on it"
      };
    }
    if (/rate.?limit|429|quota|too many requests/.test(text)) {
      return {
        cause: "the AI provider is rate-limiting this workspace right now",
        advice: "wait a minute and ask again — nothing about your request was wrong"
      };
    }
    if (/api key|unauthor|401|403|invalid.*key|revoked/.test(text)) {
      return {
        cause: "the AI provider rejected the workspace's key",
        advice: "an admin can check the key in Settings → AI providers; I can't generate anything until that's sorted"
      };
    }
    if (/timeout|timed out|econnreset|network|fetch failed|socket/.test(text)) {
      return {
        cause: "the AI provider didn't answer in time",
        advice: "try again — if it keeps timing out, a smaller request gets through more reliably"
      };
    }
    if (/no provider|not configured|missing/.test(text)) {
      return {
        cause: "no AI provider is configured for this workspace",
        advice: "an admin can connect one in Settings → AI providers"
      };
    }
    return {
      cause: "the AI provider returned an error",
      advice: "try again, or narrow the request to fewer cases"
    };
  }

  /** What the turn set out to do, so a failure can say what it was attempting rather than just that it failed. */
  static zyraAttemptSummary(input: {
    requestedCount?: number | null;
    knowledgeCount: number;
    jiraCount: number;
    suiteName?: string | null;
  }): string {
    if (zyraReplyLanguage() === "ru") {
      const targetRu = input.requestedCount && input.requestedCount > 0 ? ZYRA_RU.attemptCount(input.requestedCount) : ZYRA_RU.attemptCountGeneric;
      const sourcesRu = [
        input.knowledgeCount ? ZYRA_RU.attemptKnowledge(input.knowledgeCount) : null,
        input.jiraCount ? ZYRA_RU.attemptJira(input.jiraCount) : null
      ].filter((s): s is string => Boolean(s));
      return [
        ZYRA_RU.attemptGenerate(targetRu),
        input.suiteName ? ZYRA_RU.attemptForSuite(input.suiteName) : null,
        sourcesRu.length ? ZYRA_RU.attemptFrom(sourcesRu) : ZYRA_RU.attemptFromRequestOnly
      ].filter(Boolean).join(" ");
    }
    const target = input.requestedCount && input.requestedCount > 0 ? `${input.requestedCount} test case(s)` : "test cases";
    const sources = [
      input.knowledgeCount ? `${input.knowledgeCount} knowledge-base item(s)` : null,
      input.jiraCount ? `${input.jiraCount} Jira ticket(s)` : null
    ].filter(Boolean);
    return [
      `generate ${target}`,
      input.suiteName ? `for the "${input.suiteName}" suite` : null,
      sources.length ? `from ${sources.join(" and ")}` : "from your request alone, with nothing matching in the knowledge base"
    ].filter(Boolean).join(" ");
  }

  /*
   * The graceful failure reply.
   *
   * Asked for directly: say what I tried, say what went wrong, say what you can do — instead of a
   * bare error, and instead of prose that reads as though something was produced.
   */
  static zyraFailureReply(attempt: string, detail: string, retried: boolean): string {
    const { cause, advice } = ZyraAiService.zyraFailureCause(detail);
    if (zyraReplyLanguage() === "ru") return ZYRA_RU.failureReply(attempt, retried, cause, advice);
    return [
      "⚠️ I ran into a problem and couldn't finish this — **nothing was created or saved.**",
      "",
      `**What I tried:** to ${attempt}.` + (retried ? " When that failed I retried with a smaller batch, and that didn't get through either." : ""),
      `**What went wrong:** ${cause}.`,
      `**What you can do:** ${advice}.`
    ].join("\n");
  }

  /*
   * Completion language, for the answer-turn guard below. Past tense only, and only about the
   * repository: "I'll create…" and "shall I archive…" are proposals and must survive untouched,
   * while "Created 7 test cases", "PRO-TC-124 has been archived" and "saved them to the Login suite"
   * are claims about work this turn did not do.
   *
   * This is a check on OUTPUT, not on comprehension — the router's reading of the user is the model's
   * job and stays the model's job. This only decides whether a reply that already exists is allowed
   * to say a mutation happened.
   *
   * The leading negative lookbehind is what actually makes "past tense only" true: without it the
   * verb list matches its own past-participle form regardless of what precedes it, so "Cases being
   * updated: PRO-TC-239" (present-continuous, honestly describing a staged-not-yet-saved batch) and
   * "will be archived" (future) tripped the identical match "Created 7 test cases" does. Excluding a
   * continuous/future/modal auxiliary immediately before the verb leaves genuine simple-past
   * ("Created…") and passive-perfect (the second alternation, "…have been saved…") matching exactly
   * as before.
   */
  //
  // Third alternation (added alongside the __salvaged handling in buildZyraChatDecision): the two
  // above both require the mutation verb to come BEFORE the testcase/suite noun (or the explicit
  // "have/has/were/was been VERB" construction). A reduced relative clause puts the noun first with
  // no "were"/"have been" — "the test cases created for this flow", "cases archived above" — which
  // matched neither alternation and evaded this guard on a perfectly well-formed response. Only the
  // unambiguous repository-mutation verbs go in this noun-first list (never staged/drafted/proposed,
  // which stay legitimate present-tense disclosure the model is instructed to use) — same negative
  // lookbehind so "the cases being created" / "will be archived" still don't false-positive.
  //
  // Found by review before this shipped, with concrete counter-examples: an 80-char, any-order
  // window has no requirement that the verb actually describe something done TO the noun, so an
  // ordinary answer that merely mentions "test cases" and, later in the same sentence, an unrelated
  // "updated"/"removed" (reporting history, a precondition, a UI change) tripped this exactly like a
  // genuine claim — "These test cases assume the user updated their profile before login" matched.
  // Tightened to a 10-char window (no comma/semicolon crossing) — enough for "test cases created" or
  // "test cases already updated" (a reduced relative clause's participle sits directly against the
  // noun it modifies; nothing genuine needs 80 characters of unrelated text in between).
  //
  // Second review pass caught a regression in the first fix: excluding BARE "was"/"were" from the
  // lookbehind also silenced simple-past-passive claims — "3 test cases were created", "The suite
  // was archived" — which is the single most idiomatic phrasing an LLM uses for exactly the reported
  // bug, and none of the other two alternations catch it (alternation 1 needs the noun AFTER the
  // verb; alternation 2 requires the literal word "been"). Verified directly: "3 test cases were
  // created for the checkout flow." went from HIT to silently missed. Narrowed the exclusion to only
  // the RELATIVE-CLAUSE form specifically — "that/which/who was/were VERB", optionally with one
  // adverb in between ("that was recently removed") — which is what the false positives actually
  // were ("the suite that was removed last week"), while leaving a bare "was"/"were" claim with no
  // relative pronoun in front of it fully caught, the same as before the first fix ever ran.
  zyraMoveBreakdownSuffix(moveBreakdown: Array<{ suiteId: string; suiteName: string; created: boolean; count: number }> | undefined): string {
    return zyraMoveBreakdownSuffixGuard(moveBreakdown);
  }

  reconcileZyraReply(decision: ZyraChatDecision, applied: ZyraAppliedOperations): string {
    return reconcileZyraReplyGuard(decision, applied);
  }

  aiUnavailableForZyraChat(existingCount: number, reason = "AI generation was not available for this chat request."): ZyraChatDecision {
    return {
      reply: reason,
      reasoningSummary: `Zyra could not complete an AI response. ${existingCount} nearby testcase(s) were available for context. Detail: ${reason}`,
      actionType: "answer",
      operations: [],
      testcases: []
    };
  }

  extractJiraIssueKeys(message: string): string[] {
    const keys = new Set<string>();
    // Hyphenated form stays case-insensitive: people do type "ead-11215" for EAD-11215.
    for (const match of message.match(/\b[A-Z][A-Z0-9]+-\d+\b/gi) || []) {
      keys.add(match.toUpperCase());
    }
    /*
     * Space-separated form ("EAD 11215"), for a key typed without its hyphen.
     *
     * Deliberately CASE-SENSITIVE. With the /i flag this matched any word followed by a number,
     * so ordinary English turned into Jira keys: "create 10 first" produced CREATE-10, "add 2
     * back" produced ADD-2, "give me 20 smoke tests" produced ME-20. Six of the eight real
     * production messages that hit this pattern invented a ticket that has never existed.
     *
     * The consequences were not cosmetic. Each phantom key was reported to the user as a source
     * Zyra had "read directly", and — because jiraSnapshot live-fetches any key missing from the
     * sync cache — each one also fired a real Jira API request for a nonexistent issue on every
     * message. A stopword list cannot fix this: the space-separated form is inherently ambiguous
     * with "<verb> <count>", which is how users ask for test cases. Requiring the uppercase a
     * real project key actually has is what disambiguates it, and resolveJiraIssueKeys() below
     * then checks the prefix against the project's configured Jira projects.
     */
    const loosePattern = /\b([A-Z][A-Z0-9]{1,9})\s+(\d+)\b/g;
    let loose: RegExpExecArray | null;
    while ((loose = loosePattern.exec(message))) {
      const prefix = loose[1].toUpperCase();
      if (["THE", "FOR", "AND", "WITH", "FROM", "THIS", "THAT", "CASE", "TEST"].includes(prefix)) continue;
      keys.add(`${prefix}-${loose[2]}`);
    }
    return Array.from(keys);
  }

  /**
   * Issue keys in a message that could plausibly belong to THIS project's Jira.
   *
   * Pattern-matching alone cannot tell a real key from a coincidence — "TEST-1" is a valid key
   * shape and also something a person writes by accident. The project's configured Jira projects
   * (jira_project_mappings) are the only authority on which prefixes exist, so a key whose prefix
   * is not configured is dropped before it can be looked up, live-fetched, or reported to the user
   * as a source that was read.
   *
   * A project with no Jira mapping therefore resolves nothing, which is the correct answer: it has
   * no Jira to have read from.
   */
  async resolveJiraIssueKeys(projectId: string, message: string): Promise<string[]> {
    return (await this.resolveJiraIssueKeysDetailed(projectId, message)).keys;
  }

  /**
   * Same resolution, but reports what was discarded and why — the shape the trace records.
   * `extracted` minus `keys` is exactly the phantom-key population, so a span showing
   * extracted:[CREATE-10] / validated:[] is the bug being prevented, visible without a DB audit.
   */
  async resolveJiraIssueKeysDetailed(
    projectId: string,
    message: string
  ): Promise<{ keys: string[]; extracted: string[]; configuredProjectKeys: string[] }> {
    const candidates = this.extractJiraIssueKeys(message);
    // The overwhelmingly common case is a message with no key-shaped text at all. Returning before
    // touching the database keeps this free for those, which matters on a per-message path.
    if (!candidates.length) return { keys: [], extracted: [], configuredProjectKeys: [] };

    const mappings = await this.db
      .query<{ jira_project_key: string }>(
        "SELECT jira_project_key FROM jira_project_mappings WHERE project_id = $1 AND enabled = true",
        [projectId]
      )
      .catch(() => ({ rows: [] as Array<{ jira_project_key: string }> }));
    const configuredProjectKeys = mappings.rows.map((row) => String(row.jira_project_key || "").trim().toUpperCase()).filter(Boolean);
    const configured = new Set(configuredProjectKeys);
    if (!configured.size) return { keys: [], extracted: candidates, configuredProjectKeys };

    const keys = candidates.filter((key) => configured.has(key.slice(0, key.lastIndexOf("-")).toUpperCase()));
    return { keys, extracted: candidates, configuredProjectKeys };
  }

  // Decides how many testcases Zyra chat should generate. An explicit number in the message
  // always wins; otherwise an "all possible" / "exhaustive" style ask in the message maps to
  // the "all" range; otherwise this falls back to whatever range the user configured in
  // Zyra → Settings → Test case range, instead of a fixed small default that ignores it.
  chatTestcasePlan(
    message: string,
    projectTestcaseRange: string,
    routed?: ZyraRoutedCount
  ): { requestedCount: number; testcaseRange?: string } {
    // The router read the request in context — "fifteen", "a couple more than last time", "cover
    // everything you can" — so its reading wins. The patterns below only cover the case where it
    // reported nothing.
    // "Exhaustive" wording only escalates to the unbounded plan when the project is set to "all".
    // Under 1-10 / 10-30 / 30-50 the configured range is the ceiling: only a count the user names
    // (below) may exceed it, otherwise "all possible cases" ran a 100+ case plan on a 1-10 project.
    const exhaustiveAllowed = projectTestcaseRange === "all";
    // A count the user named beats "exhaustive": "all tickets, 20 cases" is a 20-case ask, one
    // generation, and must never reach the plan flow or its "how would you like to proceed" question.
    const routedCount = Number(routed?.requestedCount);
    if (Number.isFinite(routedCount) && routedCount >= 1) return { requestedCount: Math.min(LegacyService.ZYRA_CHAT_MAX_REQUESTED, Math.floor(routedCount)) };
    const explicit = message.match(/\b(\d{1,2})\s+(?:testcases|test cases|tests|cases)\b/i);
    if (explicit) return { requestedCount: Math.max(1, Math.min(LegacyService.ZYRA_CHAT_MAX_REQUESTED, Number(explicit[1]))) };
    if (routed?.exhaustive && exhaustiveAllowed) return { testcaseRange: "all", requestedCount: this.testcaseRangeConfig("all").requestedCount };
    const lower = message.toLowerCase();
    const wantsExhaustive = /\ball( the)? possible\b|as many as possible|\bexhaustive\b|every (scenario|edge case|flow|case)|full coverage|\ball types?\b/.test(lower);
    const range = wantsExhaustive && exhaustiveAllowed ? "all" : projectTestcaseRange;
    return { testcaseRange: range, requestedCount: this.testcaseRangeConfig(range).requestedCount };
  }

  /*
   * The ticket-scope question.
   *
   * A create that names many tickets used to be planned in ONE call capped at ZYRA_PLAN_MAX_SCENARIOS
   * for all of them together (the paged path is off whenever a ticket is named — see
   * startZyraChatPlan), keys past ZYRA_NAMED_TICKET_LIMIT never reached the planner, and the final
   * "all N scenarios are now covered" read as full coverage. Thirty tickets came back as ~98 test
   * cases, about three per ticket, and nothing said so.
   *
   * So when the estimate — tickets × test cases per ticket — is above what one generation holds under
   * the project's own "Test cases per task" setting (zyraBatchSize of it, no fixed threshold), Zyra
   * asks first: narrow to a ticket or two at a time, or work through every ticket in batches (a
   * ticket-scoped plan, see startZyraChatPlan). An explicit count ("20 test cases for …") is the user's
   * own budget and is never second-guessed; one ticket is never asked about.
   *
   * Scope is the router's semantic reading (ZyraRoutedScope), not keywords: "write all test cases"
   * and "… for all tickets" used to split on whether the message happened to contain a ticket word
   * (ZYRA_EVERY_TICKET_RE) — the first skipped this question and silently planned from whatever the
   * search matched. The regex remains only as the fallback for a router that reported no scope.
   */
  /** "Generate in smaller batches" offers at most this many ticket groups to pick from. */
  static readonly ZYRA_TICKET_GROUP_OPTIONS = 10;
  /** Unprocessed tickets listed by name in a plan's final message; the rest are counted. */
  static readonly ZYRA_UNPROCESSED_TICKETS_LISTED = 50;
  // "All/every … tickets". Stricter than ZYRA_ALL_TICKETS_RE, which any mention of "requirement"
  // matches — fine for choosing how an exhaustive plan reads, too loose to interrupt a request with.
  static readonly ZYRA_EVERY_TICKET_RE = /\b(all|every|each)\b[^.?!\n]{0,40}?\b(tickets?|issues?|user stories|stories|requirements|epics?)\b/i;

  // One row per synced ticket ("<KEY>: summary" document, any provider) — the most recently updated
  // when a key has several, as knowledgeTicketSnapshot picks. $2 limits it to those keys; NULL is every ticket.
  static readonly ZYRA_TICKET_DOCS_SQL = `
    SELECT DISTINCT ON (upper(trim(split_part(title, ':', 1)))) id, title, content_text, upper(trim(split_part(title, ':', 1))) AS ticket_key
    FROM knowledge_documents
    WHERE project_id = $1 AND is_deleted = false AND (document_type != 'ai_memory' OR status = 'approved')
      AND title ~ '^[A-Za-z][A-Za-z0-9]*-[0-9]+\\s*:'
      AND ($2::text[] IS NULL OR upper(trim(split_part(title, ':', 1))) = ANY($2::text[]))
    ORDER BY upper(trim(split_part(title, ':', 1))), updated_at DESC`;

  /** The synced ticket keys among `ticketKeys` (every synced ticket when null), in key order. */
  async zyraSyncedTicketKeys(projectId: string, ticketKeys: string[] | null, limit?: number): Promise<string[]> {
    const res = await this.db.query<{ ticket_key: string }>(
      // KAN-2 before KAN-10: by prefix, then by number — the key's digits, not its text.
      `SELECT ticket_key FROM (${ZyraAiService.ZYRA_TICKET_DOCS_SQL}) t
       ORDER BY split_part(ticket_key, '-', 1), (regexp_replace(ticket_key, '^.*-', ''))::bigint ${limit ? "LIMIT $3" : ""}`,
      limit ? [projectId, ticketKeys, limit] : [projectId, ticketKeys]
    );
    return res.rows.map((row) => String(row.ticket_key));
  }

  // Every ticket-titled document, counted the way a paged plan's pages read them (zyraPlanTicketRound),
  // so "Tickets planned: X of Y" ends at Y.
  async zyraTicketDocumentCount(projectId: string): Promise<number> {
    const res = await this.db.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM knowledge_documents
       WHERE project_id = $1 AND is_deleted = false AND (document_type != 'ai_memory' OR status = 'approved')
         AND title ~ '^[A-Za-z][A-Za-z0-9]*-[0-9]+\\s*:'`,
      [projectId]
    );
    return Number(res.rows[0]?.count || 0);
  }

  /** A plan that reports ticket progress: ticket-scoped, or a paged plan started since it was added. */
  static zyraPlanTracksTickets(plan: Body): boolean {
    return plan.ticketsSynced !== undefined && plan.ticketsSynced !== null;
  }

  async zyraSyncedTicketCount(projectId: string, ticketKeys: string[] | null): Promise<number> {
    const res = await this.db.query<{ count: string }>(`SELECT count(*)::text AS count FROM (${ZyraAiService.ZYRA_TICKET_DOCS_SQL}) t`, [projectId, ticketKeys]);
    return Number(res.rows[0]?.count || 0);
  }

  /**
   * How many tickets this create spans, and whether that is enough to ask about. Null: just generate.
   *
   * One decision for every wording: scope from the router (`routedScope`, falling back to the old
   * keyword test only when the router reported none), workload = tickets × test cases per ticket,
   * limit = what one generation holds under the project's configured range. Asks when the workload is
   * over the limit, or when an "all possible" request does not say what it is for (`unspecified`)
   * and the project has tickets it could mean — a focused question instead of silently planning from
   * whatever the search matched.
   */
  async zyraTicketScope(
    projectId: string,
    message: string,
    plan: { requestedCount: number; testcaseRange?: string },
    options: {
      projectTestcaseRange: string;
      knowledgeConfidence?: RagRetrievalConfidence;
      routedScope?: ZyraRoutedScope;
      // Tickets this turn references: named in the message or carried from earlier in the conversation.
      referencedKeys?: string[];
    }
  ): Promise<ZyraTicketScopeEstimate | null> {
    if (!plan.testcaseRange) return null;
    // Only the "all" range can span more than one generation. 1-10 / 10-30 / 30-50 are the user's
    // choice of a small, bounded run (the range is the ceiling — see chatTestcasePlan), so there is
    // nothing to batch and nothing to ask.
    if (options.projectTestcaseRange !== "all") return null;
    const { routedScope, knowledgeConfidence } = options;
    // What one ticket gets: its range's batch ceiling (ZYRA_BATCH_BY_RANGE) — 100 for "all possible",
    // the project's 10/30/50 otherwise. Not requestedCount, which for "all" is the single-call cap of 50:
    // two tickets asked for in full used to share one batch of 100, about 50 each.
    const perTicket = LegacyService.zyraBatchSize(plan.testcaseRange);
    // What one generation holds under the project's own setting — the limit the workload is held to.
    const limit = LegacyService.zyraBatchSize(options.projectTestcaseRange);
    // "All of them" points at tickets named earlier: carried keys count when the router says the
    // request refers to tickets; otherwise only the ones this message names (the old behavior).
    const carried = routedScope === "named" || routedScope === "referenced" ? options.referencedKeys ?? [] : [];
    let named = [...new Set([...this.extractJiraIssueKeys(message), ...carried.map((key) => key.toUpperCase())])];
    // Key-shaped words are not all tickets ("UTF-8 and ISO-8859"): a key counts when its project prefix
    // is one this project has synced tickets under. One not synced itself still counts — it is reported.
    if (named.length >= 2) {
      const prefixes = [...new Set(named.map((key) => key.split("-")[0]))];
      const known = await this.db.query<{ prefix: string }>(
        `SELECT DISTINCT upper(split_part(trim(split_part(title, ':', 1)), '-', 1)) AS prefix
         FROM knowledge_documents
         WHERE project_id = $1 AND is_deleted = false AND title ~ '^[A-Za-z][A-Za-z0-9]*-[0-9]+\\s*:'
           AND upper(split_part(trim(split_part(title, ':', 1)), '-', 1)) = ANY($2::text[])`,
        [projectId, prefixes]
      );
      const knownPrefixes = new Set(known.rows.map((row) => String(row.prefix)));
      named = named.filter((key) => knownPrefixes.has(key.split("-")[0]));
      if (!named.length) return null;
    }
    let ticketKeys: string[] | null = named;
    let ticketCount = named.length;
    let unspecified = false;
    if (!named.length) {
      const everyTicket = routedScope
        ? // The router's reading. "all_tickets"/"project" mean every ticket; an exhaustive request with
        // no stated scope might, so it is asked about rather than assumed either way.
        routedScope === "all_tickets" || routedScope === "project" || (routedScope === "unspecified" && plan.testcaseRange === "all")
        : // Fallback, no router scope: the same preconditions as startZyraChatPlan's paged plan, plus an
        // explicit "all/every", so "tests for the login requirement" is never mistaken for every ticket.
        !this.legacy.extractQuotedPhrases(message).length && ZyraAiService.ZYRA_EVERY_TICKET_RE.test(message) && knowledgeConfidence !== "strong";
      if (!everyTicket) return null;
      if (!(await this.zyraProjectCapabilities(projectId)).knowledgeBase) return null;
      ticketKeys = null;
      ticketCount = await this.zyraSyncedTicketCount(projectId, null);
      unspecified = routedScope === "unspecified";
    }
    if (ticketCount < 2 || ticketCount * perTicket <= limit) return null;
    return { ticketKeys, ticketCount, perTicket, limit, unspecified };
  }

  /** The router's scope, if it is one this code knows; anything else is treated as not reported. */
  static zyraRoutedScope(raw: unknown): ZyraRoutedScope | undefined {
    return typeof raw === "string" && (ZYRA_ROUTED_SCOPES as readonly string[]).includes(raw) ? (raw as ZyraRoutedScope) : undefined;
  }

  zyraTicketScopeQuestion(
    message: string,
    scope: ZyraTicketScopeEstimate,
    exhaustive: boolean,
    routedSuite: { id?: string; name?: string } | null
  ): ZyraChatDecision {
    const ru = zyraReplyLanguage() === "ru";
    const keys = scope.ticketKeys || [];
    const preview = keys.length ? ` (${keys.slice(0, 5).join(", ")}${keys.length > 5 ? ", …" : ""})` : "";
    const estimate = scope.ticketCount * scope.perTicket;
    // Every number here is the project's own: per-ticket and per-generation sizes come from its
    // "Test cases per task" setting (zyraBatchSize), never a fixed 100.
    const reply = scope.unspecified
      ? ru
        ? ZYRA_RU.scopeUnspecifiedQuestion(scope.ticketCount, scope.perTicket, scope.limit)
        : `“All test cases” could mean all ${scope.ticketCount} synced tickets in this project, or just what this request matched. All tickets at about ${scope.perTicket} test cases each is roughly ${estimate} test cases — more than one generation of ${scope.limit}, so it would run in batches. Which do you mean?`
      : ru
        ? ZYRA_RU.scopeQuestion(scope.ticketCount, scope.perTicket, preview, scope.limit)
        : `This request covers ${scope.ticketCount} tickets${preview}. At about ${scope.perTicket} test cases per ticket that is roughly ${estimate} test cases, and one generation holds ${scope.limit} under this project's settings — doing them all at once would spread thin coverage across every ticket. How would you like to proceed?`;
    return {
      reply,
      reasoningSummary: scope.unspecified
        ? ru ? ZYRA_RU.scopeUnspecifiedReasoning : "The request asked for all test cases without saying what for, and every ticket would exceed one generation, so I asked which scope was meant before generating."
        : ru ? ZYRA_RU.scopeReasoning : "The request spans more tickets than one generation covers well, so I asked how to proceed before generating.",
      actionType: "answer",
      operations: [],
      testcases: [],
      options: {
        kind: "ticket_scope",
        choices: [
          // Only when the scope was not stated: the narrow reading, planned from what the search
          // matched — what this request used to do without asking.
          ...(scope.unspecified
            ? [{
              id: "matched",
              label: ru ? ZYRA_RU.scopeMatchedLabel : "Just what this request matched",
              description: ru ? ZYRA_RU.scopeMatchedDescription(scope.limit) : `Plan up to ${scope.limit} test cases from the knowledge this request matched.`
            }]
            : []),
          {
            id: "smaller",
            label: ru ? ZYRA_RU.scopeSmallerLabel : "Generate in smaller batches",
            description: ru ? ZYRA_RU.scopeSmallerDescription : "Select 1–2 tickets at a time for better coverage."
          },
          {
            id: "all",
            label: ru ? ZYRA_RU.scopeAllLabel : "Generate all tickets in batches",
            description: ru
              ? ZYRA_RU.scopeAllDescription(scope.ticketCount, scope.limit)
              : `Asisten QA works through all ${scope.ticketCount} tickets in batches of up to ${scope.limit} test cases and posts progress as it goes.`
          }
        ],
        answeredId: null,
        context: { originalMessage: message, ticketKeys: scope.ticketKeys, ticketCount: scope.ticketCount, perTicket: scope.perTicket, limit: scope.limit, exhaustive, routedSuite }
      }
    };
  }

  /*
   * "Generate in smaller batches": which tickets? Asked, not listed — a list of every ticket is
   * unusable at hundreds and impossible at thousands. The user types ids or a range (read by
   * zyraParseTicketSelection), checked against the synced tickets; how many fit one batch is the
   * guidance, not a limit, because a longer list is still generated in batches. "Generate all tickets
   * in batches" stays one click away. Re-asked, with the reason, when nothing typed is a synced
   * ticket or a range is too large.
   */
  async zyraTicketSelectionPrompt(
    projectId: string,
    context: Body,
    problem: { unknown?: string[]; oversizedRange?: { from: string; to: string; size: number } } = {}
  ): Promise<ZyraChatDecision> {
    const ru = zyraReplyLanguage() === "ru";
    const perTicket = Math.max(1, Number(context.perTicket) || 1);
    const perBatch = Math.max(1, Math.floor(LegacyService.ZYRA_PLAN_MAX_SCENARIOS / perTicket));
    const named = Array.isArray(context.ticketKeys) ? (context.ticketKeys as unknown[]).map(String) : null;
    const total = named ? named.length : await this.zyraSyncedTicketCount(projectId, null);
    // The batch size the plan will use — carried from the question; a question asked before it carried
    // one reads the project's setting now rather than assuming a number.
    const limit = Number(context.limit) || (await this.legacy.zyraProjectBatchSize(projectId));
    const base = { reasoningSummary: ru ? ZYRA_RU.selectionReasoning : "Asked which tickets to generate for.", actionType: "answer" as const, operations: [], testcases: [] };
    if (!total) {
      return { ...base, reply: ru ? ZYRA_RU.selectionNoTickets : "None of these tickets is synced to RuangQA yet, so there is nothing to choose from. Sync them and ask again." };
    }
    const sample = named ? named.slice(0, 2) : await this.zyraSyncedTicketKeys(projectId, null, 2);
    const first = sample[0];
    const number = Number(first.split("-").pop());
    const example = sample.length > 1 ? `\`${sample.join(", ")}\`` : `\`${first}\``;
    const rangeExample = `\`${first} to ${first.slice(0, first.lastIndexOf("-"))}-${number + Math.max(1, perBatch - 1)}\``;
    const problemLine = problem.oversizedRange
      ? (ru
        ? ZYRA_RU.selectionRangeTooLarge(problem.oversizedRange.from, problem.oversizedRange.to, problem.oversizedRange.size, LegacyService.ZYRA_TICKET_RANGE_MAX)
        : `${problem.oversizedRange.from} to ${problem.oversizedRange.to} covers ${problem.oversizedRange.size} tickets — name at most ${LegacyService.ZYRA_TICKET_RANGE_MAX} at a time, or generate all tickets in batches.\n\n`)
      : problem.unknown
        ? (ru
          ? ZYRA_RU.selectionNoneSynced(problem.unknown.slice(0, 10).join(", "))
          : `None of ${problem.unknown.slice(0, 10).join(", ")}${problem.unknown.length > 10 ? ", …" : ""} is a synced ticket in this project.\n\n`)
        : "";
    return {
      ...base,
      reply: problemLine + (ru
        ? ZYRA_RU.selectionPrompt(total, example, rangeExample, perBatch)
        : `Which tickets should I start with? Type the ticket IDs or a range — for example ${example} or ${rangeExample}. ${total} tickets are in scope; for the best coverage name up to ${perBatch} at a time — a longer list still works, generated in batches. Or generate all of them:`),
      options: {
        kind: "ticket_selection",
        choices: [{
          id: "all",
          label: ru ? ZYRA_RU.scopeAllLabel : "Generate all tickets in batches",
          description: ru ? ZYRA_RU.scopeAllDescription(total, limit) : `Asisten QA works through all ${total} tickets in batches of up to ${limit} test cases and posts progress as it goes.`
        }],
        answeredId: null,
        context
      }
    };
  }

  /** What the client sees of a message's options: never `context`. */
  static zyraPublicOptions(raw: unknown): Body | null {
    return zyraPublicOptionsHelper(raw);
  }

  /*
   * The ticket lines a ticket-scoped plan adds to its messages: progress while it runs, and at the end
   * how many tickets got test cases and which did not, and why — never only a scenario count.
   */
  static zyraTicketPlanSummary(plan: Body, final: boolean): string {
    const ru = zyraReplyLanguage() === "ru";
    const total = Number(plan.ticketsTotal || 0);
    const synced = Number(plan.ticketsSynced || 0);
    const planned = Number(plan.ticketsDone || 0);
    if (!final) return ru ? ZYRA_RU.ticketsProgress(planned, synced) : `\n\nTickets planned: ${planned} of ${synced}.`;
    const unprocessed = normalizeJsonArray(plan.unprocessedTickets) as Array<{ key?: string; reason?: string }>;
    if (!unprocessed.length) return ru ? ZYRA_RU.ticketsAllDone(total) : `\n\nAll ${total} ticket(s) processed.`;
    const listed = unprocessed.slice(0, ZyraAiService.ZYRA_UNPROCESSED_TICKETS_LISTED).map((ticket) => {
      const why = ticket.reason === "not_synced"
        ? (ru ? ZYRA_RU.ticketNotSynced : "not synced to RuangQA yet")
        : (ru ? ZYRA_RU.ticketNoScenarios : "no new scenarios — already covered by existing test cases");
      return `- ${ticket.key} — ${why}`;
    });
    const more = unprocessed.length - listed.length;
    return [
      ru ? ZYRA_RU.ticketsPartial(total - unprocessed.length, total) : `\n\n${total - unprocessed.length} of ${total} ticket(s) got test cases.`,
      ru ? ZYRA_RU.ticketsUnprocessedHeading(unprocessed.length) : `I couldn't generate test cases for ${unprocessed.length} ticket(s):`,
      ...listed,
      ...(more > 0 ? [ru ? ZYRA_RU.ticketsMoreUnprocessed(more) : `…and ${more} more.`] : [])
    ].join("\n");
  }

  // Routes "all possible cases" through the plan-then-batch flow (startZyraChatPlan) and
  // everything else through the normal single-shot generation — shared by both create-intent
  // branches in buildZyraChatDecision (local intent detection and model-decided intent).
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
    const plan = this.chatTestcasePlan(params.message, params.projectTestcaseRange, params.routedCount);
    const ticketScope = params.routedCount?.ticketScope;
    // Asked once: answering it (zyraDecisionForChoice) sets ticketScope or scopeDecided.
    if (!ticketScope && !params.routedCount?.scopeDecided) {
      const scope = await this.zyraTicketScope(params.projectId, params.message, plan, {
        projectTestcaseRange: params.projectTestcaseRange,
        knowledgeConfidence: params.knowledgeConfidence,
        routedScope: params.routedCount?.scope,
        referencedKeys: params.jiraIssueKeys
      });
      if (scope) return this.zyraTicketScopeQuestion(params.message, scope, plan.testcaseRange === "all", params.routedSuite ?? null);
    }
    // Read here rather than threaded down from the turn: this is the one function every interactive
    // chat create (first try and the smaller retry) goes through, and it already has the session.
    const language = await this.zyraSessionLanguage(params.projectId, params.sessionId);
    if (plan.testcaseRange === "all" || ticketScope) {
      return this.legacy.startZyraChatPlan({
        projectId: params.projectId,
        userId: params.userId,
        sessionId: params.sessionId,
        provider: params.provider,
        model: params.model,
        key: params.key,
        message: params.message,
        knowledge: params.knowledge,
        existingTestcases: params.existingTestcases,
        jiraIssueKeys: params.jiraIssueKeys,
        suites: params.suites,
        conversation: params.conversation,
        routedSuite: params.routedSuite,
        jira: params.jira,
        bugs: params.bugs,
        trace: params.trace,
        knowledgeConfidence: params.knowledgeConfidence,
        contextRefs: params.contextRefs,
        language,
        projectTestcaseRange: params.projectTestcaseRange,
        ticketScope,
        routedScope: params.routedCount?.scope
      });
    }
    return this.legacy.generateZyraChatTestcasesWithAi({
      projectId: params.projectId,
      userId: params.userId,
      provider: params.provider,
      model: params.model,
      key: params.key,
      message: params.message,
      knowledge: params.knowledge,
      existingTestcases: params.existingTestcases,
      jiraIssueKeys: params.jiraIssueKeys,
      suites: params.suites,
      conversation: params.conversation,
      routedSuite: params.routedSuite,
      jira: params.jira,
      bugs: params.bugs,
      trace: params.trace,
      knowledgeConfidence: params.knowledgeConfidence,
      language,
      ...plan
    });
  }

  // The router's action IS the routing decision. `actionType` is consulted only when `action` is
  // missing or unrecognized, and an unusable response falls back to "answer" — never to a guess
  // that mutates the repository.
  intentFromZyraModelAction(action: unknown, actionType?: unknown): ZyraChatIntent {
    for (const candidate of [action, actionType]) {
      const value = String(candidate || "").trim().toLowerCase();
      if (value === "jira_pending_testcases") return "jira_pending_testcases";
      if (value === "suite" || value === "create_suite" || value === "update_suite" || value === "delete_suite" || value === "move_to_suite" || value === "list_suites") return "suite";
      if (value === "run" || value === "create_run" || value === "update_run" || value === "delete_run" || value === "remove_run_testcases" || value === "update_execution_status" || value === "assign_run_executions" || value === "share_run") return "run";
      if (value === "bug" || value === "create_bug" || value === "update_bug" || value === "delete_bug" || value === "link_bug_items" || value === "unlink_bug_item" || value === "add_bug_comment" || value === "bulk_update_bugs") return "bug";
      if (value === "automation" || value === "generate_script" || value === "run_script") return "automation";
      if (
        value === "performance" ||
        value === "create_performance_test" ||
        value === "update_performance_test" ||
        value === "delete_performance_test" ||
        value === "run_performance_test" ||
        value === "cancel_performance_run" ||
        value === "analyze_performance_test" ||
        value === "set_performance_baseline" ||
        value === "compare_performance_runs" ||
        value === "get_performance_report"
      ) return "performance";
      if (
        value === "data_validation" ||
        value === "create_data_validation_suite" ||
        value === "update_data_validation_suite" ||
        value === "delete_data_validation_suite" ||
        value === "get_data_validation_report" ||
        value === "triage_data_validation_item" ||
        value === "create_bug_from_validation_diff"
      ) return "data_validation";
      if (
        value === "ai_eval" ||
        value === "create_ai_eval_target" ||
        value === "update_ai_eval_target" ||
        value === "delete_ai_eval_target" ||
        value === "create_ai_eval_dataset" ||
        value === "update_ai_eval_dataset" ||
        value === "delete_ai_eval_dataset" ||
        value === "trigger_ai_eval_run" ||
        value === "get_ai_eval_report" ||
        value === "submit_ai_eval_review"
      ) return "ai_eval";
      if (value === "requirement" || value === "create_requirement" || value === "update_requirement" || value === "delete_requirement" || value === "link_requirement_testcases" || value === "unlink_requirement_testcase") return "requirement";
      if (value === "plan" || value === "create_plan" || value === "update_plan" || value === "delete_plan" || value === "add_plan_items" || value === "remove_plan_item" || value === "update_qa_plan" || value === "unlink_plan_run") return "plan";
      if (value === "doc_checklist" || value === "create_doc_checklist" || value === "update_doc_checklist" || value === "delete_doc_checklist" || value === "seed_doc_checklist" || value === "bulk_update_doc_checklist" || value === "update_release_readiness" || value === "sync_release_defects") return "doc_checklist";
      if (value === "qa_assessment" || value === "update_qa_assessment") return "qa_assessment";
      if (value === "reports" || value === "get_report_summary" || value === "export_report") return "reports";
      if (
        value === "knowledge" ||
        value === "get_knowledge_summary" ||
        value === "search_knowledge_base" ||
        value === "create_knowledge_document" ||
        value === "update_knowledge_document" ||
        value === "duplicate_knowledge_document" ||
        value === "move_knowledge_document" ||
        value === "delete_knowledge_document" ||
        value === "create_knowledge_folder" ||
        value === "update_knowledge_folder" ||
        value === "move_knowledge_folder" ||
        value === "delete_knowledge_folder" ||
        value === "approve_ai_memory" ||
        value === "reject_ai_memory" ||
        value === "update_ai_memory_entry" ||
        value === "delete_ai_memory_entry" ||
        value === "add_knowledge_comment" ||
        value === "restore_knowledge_item"
      ) return "knowledge";
      if (
        value === "workspace" ||
        value === "get_workspace_overview" ||
        value === "create_custom_tag" ||
        value === "delete_custom_tag" ||
        value === "send_telegram_summary"
      ) return "workspace";
      if (value === "update" || value === "update_testcases" || value === "restore_testcase" || value === "bulk_update_testcases" || value === "add_testcase_comment") return "update";
      if (value === "create" || value === "create_testcases") return "create";
      if (value === "duplicate_testcase") return "create";
      if (value === "list" || value === "list_testcases") return "list";
      if (value === "answer") return "answer";
    }
    return "answer";
  }

  async projectSuiteSummaries(projectId: string): Promise<Array<{ id: string; name: string; testCaseCount: number }>> {
    const suites = await this.db.query(
      `SELECT s.id, s.name, COUNT(t.id)::int AS test_case_count
       FROM suites s LEFT JOIN testcases t ON t.suite_id = s.id AND t.deleted_at IS NULL AND COALESCE(t.status,'') <> 'Archived'
       WHERE s.project_id = $1 AND s.deleted_at IS NULL
       GROUP BY s.id, s.name
       ORDER BY s.position, s.name
       LIMIT 50`,
      [projectId]
    ).catch(() => ({ rows: [] as Body[] }));
    return suites.rows.map((row) => ({ id: String(row.id), name: String(row.name || ""), testCaseCount: Number(row.test_case_count || 0) }));
  }

  // Lightweight, deterministic suite-name detection for messages that name an existing suite
  // (e.g. "generate test cases for the Authentication, Signup & Onboarding suite") — used so
  // newly-created testcases can be attached to that suite in the same step, without depending
  // on the model to separately emit a move_to_suite operation. Longest name wins so a short
  // suite name doesn't shadow a longer one that also matches.
  matchZyraSuiteByName(message: string, suites: Array<{ id: string; name: string }>): { id: string; name: string } | null {
    const lower = message.toLowerCase();
    const candidates = suites.filter((suite) => suite.name.trim() && lower.includes(suite.name.trim().toLowerCase()));
    if (!candidates.length) return null;
    return candidates.reduce((longest, current) => (current.name.length > longest.name.length ? current : longest));
  }

  async zyraChatProjectSnapshot(projectId: string): Promise<ZyraChatProjectSnapshot> {
    const [knowledge, files, suites, testcases, jira, pending, status] = await Promise.all([
      this.db.query(
        `SELECT title
         FROM knowledge_documents
         WHERE project_id = $1 AND is_deleted = false AND (document_type != 'ai_memory' OR status = 'approved')
         ORDER BY updated_at DESC
         LIMIT 12`,
        [projectId]
      ).catch(() => ({ rows: [] as Body[] })),
      this.db.query(
        `SELECT original_file_name
         FROM knowledge_files
         WHERE project_id = $1 AND is_deleted = false
         ORDER BY updated_at DESC
         LIMIT 12`,
        [projectId]
      ).catch(() => ({ rows: [] as Body[] })),
      this.projectSuiteSummaries(projectId),
      this.db.query(
        `SELECT
           COUNT(*)::int AS testcase_count,
           COUNT(*) FILTER (WHERE jira_issue_key IS NOT NULL AND COALESCE(status, '') <> 'Archived')::int AS linked_jira_testcase_count
         FROM testcases
         WHERE project_id = $1 AND deleted_at IS NULL AND COALESCE(status,'') <> 'Archived'`,
        [projectId]
      ).catch(() => ({ rows: [{}] as Body[] })),
      this.db.query(
        `SELECT COUNT(*)::int AS jira_ticket_count, MAX(synced_at) AS last_jira_sync_at
         FROM jira_tickets
         WHERE project_id = $1`,
        [projectId]
      ).catch(() => ({ rows: [{}] as Body[] })),
      this.db.query(
        `WITH linked AS (
           SELECT jira_issue_key
           FROM testcases
           WHERE project_id = $1
             AND jira_issue_key IS NOT NULL
             -- Was only the Archived half: a soft-deleted case still marked its ticket covered.
             AND ${LegacyService.countedTestcase()}
           GROUP BY jira_issue_key
         )
         SELECT COUNT(j.id)::int AS pending_jira_ticket_count
         FROM jira_tickets j
         LEFT JOIN linked l ON l.jira_issue_key = j.jira_issue_key
         WHERE j.project_id = $1 AND l.jira_issue_key IS NULL`,
        [projectId]
      ).catch(() => ({ rows: [{}] as Body[] })),
      this.legacy.jiraStatusForProject(projectId).catch(() => ({ connected: false, connectedProjects: [] }))
    ]);
    return {
      knowledgeCount: knowledge.rows.length + files.rows.length,
      knowledgeTitles: [
        ...knowledge.rows.map((row) => String(row.title || "")),
        ...files.rows.map((row) => String(row.original_file_name || ""))
      ].filter(Boolean),
      suites,
      testcaseCount: Number(testcases.rows[0]?.testcase_count || 0),
      // suites only sums testcases with a suite_id (see projectSuiteSummaries' JOIN), so testcases
      // sitting outside any suite are otherwise invisible to the model — it would see a total that
      // doesn't match the sum of the per-suite breakdown, with no explanation for the gap.
      unassignedTestCaseCount: Math.max(0, Number(testcases.rows[0]?.testcase_count || 0) - suites.reduce((sum, suite) => sum + suite.testCaseCount, 0)),
      linkedJiraTestcaseCount: Number(testcases.rows[0]?.linked_jira_testcase_count || 0),
      jiraConnected: Boolean((status as Body).connected),
      jiraProjectCount: normalizeJsonArray((status as Body).connectedProjects).length,
      jiraTicketCount: Number(jira.rows[0]?.jira_ticket_count || 0),
      pendingJiraTicketCount: Number(pending.rows[0]?.pending_jira_ticket_count || 0),
      lastJiraSyncAt: jira.rows[0]?.last_jira_sync_at || null
    };
  }

  async analyzeZyraJiraTestcaseCoverage(projectId: string): Promise<ZyraChatDecision> {
    const [status, totals, pending] = await Promise.all([
      this.legacy.jiraStatusForProject(projectId).catch(() => ({ connected: false, connectedProjects: [] })),
      this.db.query(
        `WITH linked AS (
           SELECT jira_issue_key, COUNT(*)::int AS testcase_count
           FROM testcases
           WHERE project_id = $1
             AND deleted_at IS NULL
             AND jira_issue_key IS NOT NULL
             AND COALESCE(status, '') <> 'Archived'
           GROUP BY jira_issue_key
         )
         SELECT
           COUNT(j.id)::int AS total_tickets,
           COUNT(l.jira_issue_key)::int AS covered_tickets,
           (COUNT(j.id) - COUNT(l.jira_issue_key))::int AS pending_tickets,
           COALESCE(SUM(l.testcase_count), 0)::int AS linked_testcases,
           MAX(j.synced_at) AS last_synced_at
         FROM jira_tickets j
         LEFT JOIN linked l ON l.jira_issue_key = j.jira_issue_key
         WHERE j.project_id = $1`,
        [projectId]
      ),
      this.db.query(
        `WITH linked AS (
           SELECT jira_issue_key, COUNT(*)::int AS testcase_count
           FROM testcases
           WHERE project_id = $1
             AND deleted_at IS NULL
             AND jira_issue_key IS NOT NULL
             AND COALESCE(status, '') <> 'Archived'
           GROUP BY jira_issue_key
         )
         SELECT j.jira_issue_key, j.summary, j.issue_type, j.status, j.priority, j.assignee, j.jira_url, j.synced_at
         FROM jira_tickets j
         LEFT JOIN linked l ON l.jira_issue_key = j.jira_issue_key
         WHERE j.project_id = $1 AND l.jira_issue_key IS NULL
         ORDER BY j.jira_updated_at DESC NULLS LAST, j.synced_at DESC
         LIMIT 50`,
        [projectId]
      )
    ]);
    const row = totals.rows[0] || {};
    const totalTickets = Number(row.total_tickets || 0);
    const coveredTickets = Number(row.covered_tickets || 0);
    const pendingTickets = Number(row.pending_tickets || 0);
    const linkedTestcases = Number(row.linked_testcases || 0);
    const connected = Boolean((status as Body).connected);
    const projectCount = normalizeJsonArray((status as Body).connectedProjects).length;
    const pendingRows = pending.rows.map((ticket) => ({
      id: null,
      externalId: ticket.jira_issue_key,
      title: ticket.summary || "Untitled Jira ticket",
      priority: ticket.priority || "Unspecified",
      status: ticket.status || "Unspecified",
      type: ticket.issue_type || "Jira ticket",
      expectedSummary: [
        ticket.assignee ? `Assignee: ${ticket.assignee}` : "Assignee: Unassigned",
        ticket.jira_url ? `URL: ${ticket.jira_url}` : ""
      ].filter(Boolean).join(" | "),
      action: "pending testcase",
      reason: "No active testcase is linked to this Jira issue key."
    }));
    const coveragePct = totalTickets ? Math.round((coveredTickets / totalTickets) * 100) : 0;
    const reply = zyraReplyLanguage() === "ru"
      ? totalTickets
        ? ZYRA_RU.jiraCoverage(totalTickets, coveredTickets, pendingTickets, linkedTestcases, coveragePct, Boolean(pendingTickets))
        : connected
          ? ZYRA_RU.jiraNotSynced
          : ZYRA_RU.jiraNotConnected
      : totalTickets
        ? [
          `I checked the Jira ticket cache and testcase links for this project.`,
          `Total Jira tickets: ${totalTickets}.`,
          `Tickets with at least one active linked testcase: ${coveredTickets}.`,
          `Pending tickets for testcase writing: ${pendingTickets}.`,
          `Active linked testcases across covered tickets: ${linkedTestcases}.`,
          `Coverage by Jira ticket: ${coveragePct}%.`,
          pendingTickets ? "The pending tickets are listed in the table." : "No Jira tickets are currently pending testcase coverage."
        ].join("\n")
        : connected
          ? "Jira is connected, but I did not find synced Jira tickets in the local cache yet. Run Jira sync first, then ask me again and I will calculate pending testcase coverage."
          : "Jira is not connected for this project yet, so I cannot calculate pending testcase coverage. Connect Jira and sync tickets first.";
    return {
      reply,
      reasoningSummary: connected
        ? `Checked ${projectCount} connected Jira project mapping(s), ${totalTickets} cached Jira ticket(s), and active testcases linked by jira_issue_key. Pending means the Jira issue key has zero non-archived linked testcases. Last Jira sync seen: ${row.last_synced_at || "not available"}.`
        : "Checked Jira connection status first; coverage cannot be calculated until Jira is connected and tickets are synced.",
      actionType: "answer",
      operations: [],
      testcases: pendingRows
    };
  }

  defaultZyraReply(message: string, existingTestcases: ZyraGenerationInput["existingTestcases"]): string {
    if (zyraReplyLanguage() === "ru") {
      if (existingTestcases.length) return ZYRA_RU.defaultRelated(existingTestcases.length);
      if (/\b(example|sample|for example|how would|how to)\b/i.test(message) || /(пример|как бы|как сделать)/i.test(message)) return ZYRA_RU.defaultExample;
      return ZYRA_RU.defaultGeneric;
    }
    if (existingTestcases.length) {
      return `I found ${existingTestcases.length} related testcase(s) in the repository context. At a high level, I would use them as reference coverage, then look for gaps around negative flows, boundaries, permissions, data state, and audit behavior. Ask me to show the related testcases if you want the table.`;
    }
    if (/\b(example|sample|for example|how would|how to)\b/i.test(message)) {
      return "Example: for a password reset feature, I would first explain the expected user flow, then call out risk areas like expired tokens, reused links, throttling, account enumeration, and email delivery delays. I would only create testcase rows if you ask me to generate or save them.";
    }
    return `I can help with that as a QA-focused product assistant. I will answer directly first, then create, list, or update testcases only when you ask for that output.`;
  }

  defaultReasoningSummary(existingCount: number): string {
    if (zyraReplyLanguage() === "ru") return ZYRA_RU.defaultReasoning(existingCount);
    return `Reviewed available knowledge-base notes, recent chat context, and ${existingCount} nearby testcase(s). Focused on coverage gaps, duplicate avoidance, edge cases, boundary values, permissions, data integrity, state transitions, and auditability.`;
  }

  async findProjectTestcase(projectId: string, testcaseId?: string, externalId?: string) {
    const res = await this.db.query(
      `SELECT id FROM testcases
       WHERE project_id = $1 AND deleted_at IS NULL AND (($2::uuid IS NOT NULL AND id = $2::uuid) OR ($3::text IS NOT NULL AND external_id = $3::text))
       LIMIT 1`,
      [projectId, testcaseId || null, externalId || null]
    ).catch(() => ({ rows: [] as Body[] }));
    return res.rows[0] || null;
  }

  sanitizeZyraUpdateFields(fields: Body): Body {
    const allowed = ["title", "description", "preconditions", "postconditions", "stepsJson", "testData", "priority", "severity", "type", "automationStatus", "automationTags", "component", "status", "jiraIssueKey", "jiraUrl"];
    // The model sees existing steps as `[{stepNumber, action, expectedResult}]` and is given no strict
    // schema, so it often names the field `steps` (or snake_cases a key) — which this allow-list used
    // to drop silently, staging an update whose rewritten values had all been lost. Known spellings
    // are folded onto the real key first; a key already given in its canonical form wins.
    const stepAliases = new Set(["steps", "testSteps", "stepList"]);
    const normalized: Body = {};
    for (const [rawKey, value] of Object.entries(fields || {})) {
      const camel = rawKey.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());
      const key = stepAliases.has(camel) ? "stepsJson" : camel;
      if (!(key in normalized) || rawKey === key) normalized[key] = value;
    }
    const cleaned: Body = {};
    for (const key of allowed) {
      if (normalized[key] !== undefined && normalized[key] !== null) cleaned[key] = normalized[key];
    }
    if (cleaned.stepsJson) cleaned.stepsJson = this.safeSteps(cleaned.stepsJson);
    return cleaned;
  }

  /**
   * What an update would really change, measured against the test case as it is now.
   *
   * Steps: a step list that is shorter than the current one, or has steps with no action, is read as
   * a patch — each given step is merged onto the current step with the same stepNumber (or position),
   * keeping whatever it doesn't mention. Replacing the list outright would turn "fix step 2's expected
   * result" into a test case with one step left. A complete list (every step with an action, at least
   * as many as now) replaces the steps as before.
   *
   * Any field whose new value equals the current one is dropped, so the caller can tell an update
   * that changes nothing apart from one that does — and must not stage the former.
   */
  zyraEffectiveUpdateFields(fields: Body, current: Body): Body {
    const effective: Body = {};
    const text = (value: unknown) => (Array.isArray(value) ? value.join(", ") : String(value ?? "")).trim();
    const stepCore = (steps: Body[]) => steps.map((step) => ({ action: text(step?.action), expectedResult: text(step?.expectedResult) }));
    for (const [key, value] of Object.entries(fields)) {
      if (key !== "stepsJson") {
        if (text(value) !== text(current[key])) effective[key] = value;
        continue;
      }
      const currentSteps = this.safeSteps(current.steps) as Body[];
      const incoming = (this.safeSteps(value) as Body[]).filter((step) => step && typeof step === "object");
      // Only treat as a partial patch when a step omits `action` (e.g. fixing expectedResult only)
      // or explicitly starts past step 1 (`stepNumber > 1`). A full list starting at step 1 with
      // actions on every step replaces `currentSteps` even when it has fewer steps (e.g. aligning
      // a 3-step testcase with a 1-step testcase).
      const firstStepNum = Number(incoming[0]?.stepNumber);
      const startsAfterFirst = Number.isInteger(firstStepNum) && firstStepNum > 1;
      const hasBlankAction = incoming.some((step) => !text(step.action));
      const isPatch = incoming.length > 0 && (hasBlankAction || (incoming.length < currentSteps.length && startsAfterFirst));
      let next: Body[];
      if (!isPatch) {
        next = incoming;
      } else {
        next = currentSteps.map((step) => ({ ...step }));
        incoming.forEach((step, position) => {
          const numbered = Number(step.stepNumber);
          const index = Number.isInteger(numbered) && numbered >= 1 && numbered <= next.length ? numbered - 1 : position;
          if (index < next.length) {
            next[index] = {
              ...next[index],
              action: text(step.action) || next[index].action,
              expectedResult: text(step.expectedResult) || next[index].expectedResult
            };
          } else if (text(step.action)) {
            next.push(step);
          }
        });
      }
      next = next.map((step, index) => ({ ...step, stepNumber: index + 1 }));
      if (JSON.stringify(stepCore(next)) !== JSON.stringify(stepCore(currentSteps))) effective.stepsJson = next;
    }
    return effective;
  }

  static readonly ZYRA_PATCH_FIELD_COLUMNS = [
    ["title", "title"],
    ["description", "description"],
    ["preconditions", "preconditions"],
    ["postconditions", "postconditions"],
    ["stepsJson", "steps"],
    ["testData", "test_data"],
    ["priority", "priority"],
    ["severity", "severity"],
    ["type", "type"],
    ["automationStatus", "automation_status"],
    ["automationTags", "automation_tags"],
    ["component", "component"],
    ["status", "status"],
    ["jiraIssueKey", "jira_issue_key"],
    ["jiraUrl", "jira_url"]
  ] as const;

  // Extracted so the Zyra review-batch save can run several update/archive proposals atomically
  // with each other (and with any creates in the same batch) against one shared client.
  async patchTestCaseFromZyraWithClient(client: PoolClient, testcaseId: string, actorId: string | null, fields: Body) {
    const sets: string[] = [];
    const values: any[] = [testcaseId];
    for (const [key, column] of ZyraAiService.ZYRA_PATCH_FIELD_COLUMNS) {
      if (fields[key] === undefined) continue;
      // Double-encoded on purpose, matching insertTestCaseWithClient/updateTestCaseWithClient's own
      // stepsJson handling: this function doesn't funnel through either of those, so it needs its
      // own extra JSON.stringify to land in the same jsonb string-scalar shape parseSteps() expects
      // — see "[Zyra] Test Steps... Missing After Saving Generated Test Cases".
      values.push(column === "steps" ? JSON.stringify(JSON.stringify(this.safeSteps(fields[key]))) : fields[key]);
      sets.push(`${column} = $${values.length}${column === "steps" ? "::jsonb" : ""}`);
    }
    if (!sets.length) return null;
    values.push(actorId);
    // RETURNING project_id only — this method has no projectId parameter of its own (it's called
    // from inside batch loops that already have one), so this is purely for the standalone
    // patchTestCaseFromZyra wrapper below to enqueue an embedding refresh once ITS OWN transaction
    // commits. Not used, and not needed, by the batch-loop callers (see zyraSave's own enqueue
    // over its returned `testcases`, keyed off the outer transaction's commit instead).
    const res = await client.query<{ project_id: string }>(
      `UPDATE testcases SET ${sets.join(", ")}, updated_by = $${values.length}, updated_at = now() WHERE id = $1 AND deleted_at IS NULL RETURNING project_id`,
      values
    );
    return res.rows[0]?.project_id ?? null;
  }

  async patchTestCaseFromZyra(testcaseId: string, actorId: string | null, fields: Body) {
    // Currently unused in practice — every real Zyra update/archive write goes through
    // zyraSave -> zyraSaveAttempt -> processZyraSaveEntries[Sequential|Batched], which call
    // patchTestCaseFromZyraWithClient directly inside their own shared transaction. Kept correct
    // (rather than deleted) as the one standalone entry point for this operation; if a future
    // caller uses it directly, it still needs to enqueue post-commit like insertTestCase/
    // updateTestCase — same nested-transaction race reasoning as insertTestCaseWithClient's
    // comment explains.
    const projectId = await this.db.transaction((client) => this.patchTestCaseFromZyraWithClient(client, testcaseId, actorId, fields));
    if (projectId) this.legacy.enqueueTestcaseEmbedding(projectId, testcaseId, "updated");
  }

  chatDraftRow(value: Body, action: string, reason?: string): Body {
    return {
      id: value.id || null,
      externalId: value.externalId || value.external_id || "",
      title: value.title || "Untitled testcase",
      priority: value.priority || TESTCASE_PRIORITY_NOT_SET,
      status: value.status || "Draft",
      type: value.type || "Functional",
      preconditions: value.preconditions || "",
      expectedSummary: value.expectedSummary || value.description || "",
      stepsJson: value.stepsJson || value.stepsSummary || value.steps || "[]",
      // Basecamp: "[Zyra] Edit Test Case View Is Missing Fields Available After Saving" — generation,
      // staging and save all carry testData; this row (what the review editor is seeded from) was
      // the one place it was dropped, so the editor had nothing to show.
      testData: value.testData || "",
      // Basecamp: "[Zyra] Severity and Component Are Missing in Generated Test Cases" — generation
      // and save already carry both fields correctly; this row is what the chat/task-board UI
      // actually renders, and it was rebuilding every field except these two. `?? null` (not `||`)
      // so an explicit "" edit (clearing a previously-set value) isn't coerced back to null here —
      // sanitizeZyraUpdateFields/patchTestCaseFromZyraWithClient decide that, not this formatter.
      severity: value.severity ?? null,
      component: value.component ?? null,
      action,
      reason: reason || "",
      // Already-resolved {type,id,title}[] (see zyraSourceRefIndex/sanitizeZyraSourceRefs) — never
      // raw model output. Defaults to [] for every row this function did not build from a draft
      // carrying citations (e.g. a plain move/update row), never undefined.
      sourceRefs: Array.isArray(value.sourceRefs) ? value.sourceRefs : [],
      // Already validated by normalizeZyraTechniques at generation time (never raw model output
      // here either) — [] rather than ["general"] when absent, since a genuinely non-generation
      // row (an update/archive preview, a "no longer exists" stub) never had a technique to begin
      // with; ["general"] would misleadingly imply one was assigned and just didn't match.
      techniques: Array.isArray(value.techniques) ? value.techniques : []
    };
  }

  chatTestcaseRow(row: Body, action: string, reason?: string): Body {
    return this.chatDraftRow({
      id: row.id,
      externalId: row.externalId,
      title: row.title,
      priority: row.priority,
      status: row.status,
      type: row.type,
      preconditions: row.preconditions,
      description: row.description,
      stepsJson: row.steps,
      testData: row.testData,
      severity: row.severity,
      component: row.component,
      sourceRefs: row.sourceRefs
    }, action, reason);
  }

  /**
   * generated_payload holds two genuinely different shapes, and always has (see zyraEditDraft's own
   * `entry.opType || "create"` comment a few hundred lines up): task-board generation writes FLAT
   * AiGeneratedDraft objects (`{title, priority, stepsJson, tags, ...}`, no `opType` key at all —
   * task-board has never produced anything but a create); the chat flow (applyZyraChatOperations)
   * writes WRAPPED `{opType: "create"|"update"|"archive", draft|...}` objects instead. The
   * `chat_session_id IS NULL` filter every task-listing query uses was, until the archive sweep
   * existed, an accurate proxy for "this row is flat" — a chat-staged row always carries a session
   * id. A sweep-staged row (sub-task C) breaks that proxy: no chat session, but a WRAPPED
   * `{opType: "archive", ...}` payload — exactly the shape this board was never built to render
   * (see ZYRA_IMPLEMENTATION_LOG.md's investigation entry). This is the fix: detect the shape per
   * entry and normalize a wrapped one into the same flat, display-ready row shape a create draft
   * already has, reusing chatDraftRow/chatTestcaseRow (the chat surface's own normalization) rather
   * than inventing a second version of it. A flat entry (task-board's create, the case every render
   * site already gets right) is returned completely untouched — no risk of regressing it.
   */
  async formatAiTask(row: Body): Promise<Body> {
    const item = toCamel(row as QueryResultRow);
    const rawDrafts = normalizeJsonArray(row.generated_payload);
    item.drafts = await Promise.all(rawDrafts.map((entry: Body) => this.normalizeAiTaskDraftEntry(entry)));
    item.jiraIssueKeys = normalizeJsonArray(row.jira_issue_keys);
    item.linearIssueKeys = normalizeJsonArray(row.linear_issue_keys);
    item.notionPageIds = normalizeJsonArray(row.notion_page_ids);
    // Display keys aligned with notionPageIds ("Notes 1"), so the Zyra screens never show the id prefix.
    const notionKeys = await this.integrations.notionKeysByPageId(String(row.project_id || ""), item.notionPageIds);
    item.notionPageKeys = item.notionPageIds.map((id: string) => notionKeys.get(String(id)) || notionPageKey(String(id)));
    item.sources = normalizeJsonArray(row.source_summary);
    item.activities = normalizeJsonArray(row.activity_log);
    item.taskType = String(row.task_type || "test_cases");
    item.artifactPayload = normalizeJsonArray(row.artifact_payload);
    // A Russian task's timeline and sources are rendered in Russian; the stored English is untouched
    // (see zyra-task-activity-ru.ts). Every other task is returned exactly as before.
    if (row.language === "ru") {
      item.sources = item.sources.map((entry: Body) => localizeZyraTaskEntry(entry));
      item.activities = item.activities.map((entry: Body) => localizeZyraTaskEntry(entry));
    }
    item.tokenUsage = {
      input: Number(row.token_input || 0),
      output: Number(row.token_output || 0),
      total: Number(row.token_total || 0)
    };
    return item;
  }

  /**
   * One generated_payload array element -> one display-ready draft row. See formatAiTask's own
   * comment for the two shapes this discriminates between.
   *
   * update/archive entries only ever carry `{testcaseId, externalId, fields, reason}` — never
   * display fields (title/priority/...), the same way a live chat turn's staged proposal never
   * does either (see applyZyraChatOperations' archive branch, legacy.service.ts:~11593). The live
   * chat flow gets a readable card anyway because it separately snapshots a formatted preview onto
   * the chat message itself, at staging time — this board has no such snapshot to fall back on, so
   * it resolves the *current* test case and merges `fields` on top, exactly mirroring
   * applyZyraChatOperations' own preview construction (`{...row, ...(fields.stepsJson !== undefined
   * ? {steps: fields.stepsJson} : {}), ...fields}`) rather than a new formula that might drift from
   * it — deliberately faithful to that existing logic including its one known gap: an archive/update
   * proposal that doesn't touch stepsJson shows 0 steps in the preview (fields.stepsJson is never
   * set, so the real test case's own steps are never carried over) exactly like the chat surface
   * already does today. Not fixed here — reusing the existing formula, not improving on it, is what
   * was asked.
   */
  async normalizeAiTaskDraftEntry(entry: Body): Promise<Body> {
    if (!entry || typeof entry !== "object") return entry;
    const opType = entry.opType as string | undefined;
    if (!opType) return entry; // task-board's own flat shape — every existing render site already handles this correctly, untouched
    if (opType === "create") return this.chatDraftRow(entry.draft || {}, "proposed-create", entry.reason);
    if (opType !== "update" && opType !== "archive") return entry; // an opType this function doesn't recognize — don't guess, pass through as-is

    const action = opType === "archive" ? "proposed-archive" : "proposed-update";
    let current: Body | null = null;
    try {
      current = await this.legacy.getTestCase(String(entry.testcaseId || ""));
    } catch {
      // Deleted (soft-delete, getTestCase's own filter) or never a real id — either way there is no
      // current row to preview. Still return an identifiable row rather than a blank one: the
      // external id and a "no longer exists" title, not a silent drop from the drafts array (which
      // would also desync draftIndex-addressed actions like discard/edit against this entry).
      const externalId = String(entry.externalId || "");
      return this.chatDraftRow({ externalId, title: externalId ? `${externalId} (no longer exists)` : "Test case no longer exists" }, action, entry.reason);
    }
    const fields = (entry.fields || {}) as Body;
    const preview = {
      ...current,
      ...(fields.stepsJson !== undefined ? { steps: fields.stepsJson } : {}),
      ...fields,
      // The update's own citations (see applyZyraChatOperations), same as the chat turn's preview.
      ...(Array.isArray(entry.sourceRefs) && entry.sourceRefs.length ? { sourceRefs: entry.sourceRefs } : {})
    };
    return this.chatTestcaseRow(preview, action, entry.reason);
  }

  // Not private: the MCP create_testcase tool (mcp.tools.ts) normalizes its own input through
  // this same synonym-tolerant mapping before delegating to createTestCase, for the same reason
  // Zyra needs it below — an LLM caller with no strict schema drifts on step key names.
  safeSteps(value: unknown) {
    let steps: unknown[];
    if (Array.isArray(value)) {
      steps = value;
    } else if (typeof value === "string") {
      try {
        const parsed = JSON.parse(value);
        steps = Array.isArray(parsed) ? parsed : [];
      } catch {
        return [];
      }
    } else {
      return [];
    }
    // Zyra (chat create/update and task-board generation) is never given a strict schema for a
    // step object, so the per-field key it emits can drift — e.g. "expected" instead of
    // "expectedResult". The CSV export already tolerates this (see exportTestcases' `step.action
    // || step.step || step.description` / `step.expectedResult || step.expected`); the testcase
    // editor does not, so a step written under a synonym key showed up correctly in an export but
    // silently blank in the app. Normalizing here, at the one place every write path funnels
    // through, means the editor never needs its own fallback.
    // Parsing is where a `\u0000` escape inside a steps string becomes a real NUL, which PostgreSQL
    // cannot store (see stripZyraNul) — so it is dropped here too, for every caller, not only Zyra's.
    return ZyraAiService.stripZyraNulDeep(steps).map((step) => {
      if (typeof step !== "object" || step === null) return step;
      const raw = step as Record<string, unknown>;
      return {
        ...raw,
        action: raw.action || raw.step || raw.description || "",
        expectedResult: raw.expectedResult || raw.expected || ""
      };
    });
  }

  compactTitle(value: string): string {
    return value.replace(/\s+/g, " ").trim().slice(0, 72) || "Generated testcase";
  }

}
