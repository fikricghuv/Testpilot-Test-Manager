import { API_BASE, api } from "./client";
import { readStoredValue } from "../storage";

export interface AutomationSession {
  id: string;
  projectId: string;
  testcaseId: string;
  userId: string;
  status: string;
  startedAt: string;
  endedAt: string | null;
  currentUrl: string | null;
  browserContextMeta: string | null;
  lastScreenshotPath: string | null;
  updatedAt: string;
  runtime?: {
    activeCommandId: string | null;
    queuedCount: number;
    isRunning: boolean;
  };
  events: Array<{
    id: string;
    commandId: string | null;
    eventType: string;
    rawCommand: string | null;
    parsedAction?: Record<string, unknown> | null;
    executionResult?: Record<string, unknown> | null;
    screenshotPath: string | null;
    createdAt: string;
  }>;
}

export async function startAutomationSession(
  projectId: string,
  testcaseId: string,
  data?: { startUrl?: string }
): Promise<{ id: string; startedAt: string }> {
  return api(`/api/projects/${projectId}/testcases/${testcaseId}/automation/sessions`, {
    method: "POST",
    body: data ?? {},
  });
}

export async function sendAutomationCommand(
  projectId: string,
  sessionId: string,
  command: string
): Promise<{
  commandId: string;
  requiresClarification: boolean;
  clarificationQuestion?: string;
  queued?: boolean;
  queueDepth?: number;
  result?: Record<string, unknown>;
}> {
  return api(`/api/projects/${projectId}/automation/sessions/${sessionId}/commands`, {
    method: "POST",
    body: { command },
  });
}

export async function stopAutomationCommand(
  projectId: string,
  sessionId: string
): Promise<{
  stopRequested: boolean;
  activeCommandId: string | null;
  queuedCount: number;
}> {
  return api(`/api/projects/${projectId}/automation/sessions/${sessionId}/commands/stop`, {
    method: "POST",
  });
}

export async function getAutomationSession(projectId: string, sessionId: string): Promise<AutomationSession> {
  return api(`/api/projects/${projectId}/automation/sessions/${sessionId}`);
}

export async function getAutomationStreamState(projectId: string, sessionId: string): Promise<Record<string, unknown>> {
  return api(`/api/projects/${projectId}/automation/sessions/${sessionId}/stream`);
}

export interface RecordingAction {
  type: string;
  action: string;
  playwright: string;
  targetDescription?: string;
  value?: string;
  url?: string;
}

/** Unified timeline entry — every recording interaction in chronological order. */
export interface TimelineEntry {
  seq: number;
  kind: "action" | "reasoning" | "result";
  ts: string;
  stepId?: string | null;
  url?: string | null;
  tool?: string | null;
  action?: string | null;
  playwright?: string | null;
  target?: string | null;
  value?: string | null;
  description?: string | null;
  text?: string | null;
  toolName?: string | null;
  data?: Record<string, unknown> | null;
  message?: string | null;
  assertions?: string[];
}

/** Summary stats computed from the unified timeline. */
export interface RecordingStats {
  totalEntries: number;
  actionCount: number;
  reasoningCount: number;
  resultCount: number;
  clickCount: number;
  typeCount: number;
  navigateCount: number;
  waitCount: number;
  pressCount: number;
  scrollCount: number;
  assertCount: number;
  playwrightLineCount: number;
}

export interface RecordingSummary {
  runId: string;
  state: string;
  startedAt: string | null;
  stoppedAt: string | null;
  totalEvents: number;
  observeCount: number;
  actCount: number;
  successfulActCount: number;
  extractCount: number;
  navigateCount: number;
  compiledActionCount: number;
}

export interface ReasoningEntry {
  text: string;
  timestamp: string;
  stepId: string | null;
  url: string | null;
  toolName: string | null;
  _seq: number;
}

export interface RecordingState {
  sessionId: string;
  hasRecording: boolean;
  message?: string;
  summary?: RecordingSummary;
  actions?: RecordingAction[];
  reasoningLog?: ReasoningEntry[];
  partialScript?: string;
}

export async function getAutomationRecording(projectId: string, sessionId: string): Promise<RecordingState> {
  return api(`/api/projects/${projectId}/automation/sessions/${sessionId}/recording`);
}

export async function compileAutomationRecording(
  projectId: string,
  sessionId: string,
  options?: { scenario?: string; addHeader?: boolean }
): Promise<{ sessionId: string; runId: string; script: string; summary: RecordingSummary; recording: Record<string, unknown> }> {
  return api(`/api/projects/${projectId}/automation/sessions/${sessionId}/recording/compile`, {
    method: "POST",
    body: options ?? {},
  });
}

export interface PersistedRecording {
  id: string;
  projectId: string;
  testcaseId: string | null;
  sessionId: string | null;
  commandId: string | null;
  runId: string;
  scenarioName: string | null;
  state: string;
  startedAt: string | null;
  stoppedAt: string | null;
  timeline?: TimelineEntry[];
  stats: RecordingStats;
  playwrightScript: string | null;
  startUrl: string | null;
  finalUrl: string | null;
  durationMs: number;
  success: boolean;
  createdAt: string;
  updatedAt: string;
}

export async function listRecordingsByTestcase(
  projectId: string,
  testcaseId: string,
  limit?: number
): Promise<PersistedRecording[]> {
  const params = limit ? `?limit=${limit}` : "";
  return api(`/api/projects/${projectId}/testcases/${testcaseId}/automation/recordings${params}`);
}

export async function listRecordingsByProject(
  projectId: string,
  limit?: number
): Promise<PersistedRecording[]> {
  const params = limit ? `?limit=${limit}` : "";
  return api(`/api/projects/${projectId}/automation/recordings${params}`);
}

export async function getPersistedRecording(
  projectId: string,
  recordingId: string
): Promise<PersistedRecording> {
  return api(`/api/projects/${projectId}/automation/recordings/${recordingId}`);
}

export async function resetAutomationSession(
  projectId: string,
  sessionId: string,
  data?: { startUrl?: string }
): Promise<{ sessionId: string; currentUrl?: string }> {
  return api(`/api/projects/${projectId}/automation/sessions/${sessionId}/reset`, {
    method: "POST",
    body: data ?? {},
  });
}

export async function finalizeAutomationSession(
  projectId: string,
  sessionId: string,
  data?: {
    testName?: string;
    framework?: string;
    repo?: string;
    path?: string;
    script?: string;
    steps?: Array<{ stepNumber?: number; action?: string; expectedResult?: string }>;
  }
): Promise<{ status: string; script: string }> {
  return api(`/api/projects/${projectId}/automation/sessions/${sessionId}/finalize`, {
    method: "POST",
    body: data ?? {},
  });
}

export async function cancelAutomationSession(projectId: string, sessionId: string): Promise<void> {
  await api(`/api/projects/${projectId}/automation/sessions/${sessionId}/cancel`, { method: "POST" });
}

export async function sendAutomationManualAction(
  projectId: string,
  sessionId: string,
  data: {
    actionType: "click" | "type" | "press" | "drag" | "scroll";
    xRatio?: number;
    yRatio?: number;
    toXRatio?: number;
    toYRatio?: number;
    deltaX?: number;
    deltaY?: number;
    text?: string;
    key?: string;
    targetHint?: string;
  }
): Promise<Record<string, unknown>> {
  return api(`/api/projects/${projectId}/automation/sessions/${sessionId}/manual-actions`, {
    method: "POST",
    body: data,
  });
}

export async function runAutomationPlaywrightScript(
  projectId: string,
  sessionId: string,
  data: {
    script: string;
    scriptVersion?: number | null;
    startUrl?: string;
    actionDelayMs?: number;
  }
): Promise<{
  status: "passed" | "failed" | string;
  currentUrl?: string;
  errorMessage?: string | null;
  screenshotPath?: string | null;
  tracePath?: string | null;
  videoPath?: string | null;
  durationMs?: number;
  logs?: Array<Record<string, unknown>>;
}> {
  return api(`/api/projects/${projectId}/automation/sessions/${sessionId}/run-script`, {
    method: "POST",
    body: data,
  });
}

export function getAutomationSessionTraceUrl(projectId: string, sessionId: string): string {
  return `${API_BASE}/api/projects/${projectId}/automation/sessions/${sessionId}/trace`;
}

// Plans

export type EvidenceKind = "screenshot" | "video" | "trace" | "log" | "api";

export interface ExecutionEvidence {
  id: string;
  kind: EvidenceKind | null;
  fileName: string;
  fileSize: number | null;
  contentType: string | null;
  createdAt?: string;
}

export interface AutomationRunResult {
  caseId: string | null;
  title: string;
  executionId: string;
  status: string;
  durationMs: number | null;
  retryCount: number;
  errorMessage: string | null;
  executedAt: string | null;
  reportedBy: "human" | "automation";
  evidence: ExecutionEvidence[];
}

export interface AutomationRunSummary {
  runId: string;
  name: string;
  status: string;
  source: "manual" | "automation";
  triggeredBy: string | null;
  commitSha: string | null;
  branch: string | null;
  buildUrl: string | null;
  externalId: string | null;
  environment: string | null;
  buildVersion: string | null;
  releaseName: string | null;
  startedAt: string | null;
  endedAt: string | null;
  closedAt: string | null;
  closeStatus: "completed" | "incomplete" | null;
  lastResultAt: string | null;
  createdAt: string;
  summary: {
    total: number;
    passed: number;
    failed: number;
    skipped: number;
    blocked: number;
    untested: number;
  };
}

export interface AutomationRunDetail extends AutomationRunSummary {
  results: AutomationRunResult[];
}

export async function getAutomationRun(projectId: string, runId: string): Promise<AutomationRunDetail> {
  return api<AutomationRunDetail>(`/api/projects/${projectId}/automation/runs/${runId}`);
}

// ── Execution evidence ────────────────────────────────────────────────────────
//
// The backend has served POST/GET /api/cycles/:cycleId/executions/:executionId/attachments since
// the bug-evidence work, and nothing in the frontend has ever called either — so evidence has been
// storable, billable against the plan's storage allowance, and unviewable. These two are what the
// run screens use to show it.

export async function listExecutionEvidence(
  cycleId: string,
  executionId: string
): Promise<{ list: ExecutionEvidence[]; total: number }> {
  return api<{ list: ExecutionEvidence[]; total: number }>(
    `/api/cycles/${cycleId}/executions/${executionId}/attachments`
  );
}

/*
 * Playwright trace viewing.
 *
 * A trace .zip is not something a browser can open; the thing that renders it is Playwright's own
 * web app at trace.playwright.dev, which runs wholly in the visitor's browser and fetches the
 * archive itself — cross-origin, with no cookies. So the ordinary evidence download URL is no use
 * to it (session-authorized, and it redirects to a private presigned URL). These mint a short-lived
 * signed link instead and turn it into the viewer URL.
 *
 * The trace bytes go from our API to the person's own browser. trace.playwright.dev uploads
 * nothing and stores nothing — it is a static page — but the link it is handed does grant access to
 * that one archive until it expires, which is why the token is scoped to a single attachment and
 * lives for an hour rather than indefinitely.
 */
export async function createExecutionTraceLink(
  cycleId: string,
  executionId: string,
  attachmentId: string
): Promise<{ token: string; expiresAt: string }> {
  return api<{ token: string; expiresAt: string }>(
    `/api/cycles/${cycleId}/executions/${executionId}/attachments/${attachmentId}/trace-link`
  );
}

/** The parsed JSON of one `api` evidence file (an envelope or a HAR), for the request/response viewer. */
export async function getExecutionApiEvidence(
  cycleId: string,
  executionId: string,
  attachmentId: string
): Promise<{ fileName: string; data: unknown }> {
  return api<{ fileName: string; data: unknown }>(
    `/api/cycles/${cycleId}/executions/${executionId}/attachments/${attachmentId}/api-content`
  );
}

export interface TraceStepSummary {
  callId: string;
  apiName: string;
  selector: string | null;
  line: number | null;
  startTime: number;
  endTime: number | null;
  durationMs: number | null;
  status: "passed" | "failed";
  error: string | null;
  point: { x: number; y: number } | null;
  params: Record<string, unknown> | null;
  beforeFrameDataUrl: string | null;
  frameDataUrl: string | null;
  beforeSnapshotHtml?: string | null;
  afterSnapshotHtml?: string | null;
}

export interface TraceFilmstripFrame {
  timestamp: number;
  offsetMs: number;
  frameDataUrl: string;
}

export interface ExecutionTraceSummary {
  fileName: string;
  metadata: {
    browserName: string | null;
    baseUrl: string | null;
    viewport: { width: number; height: number } | null;
    totalDurationMs: number | null;
  };
  filmstrip: TraceFilmstripFrame[];
  steps: TraceStepSummary[];
  console: Array<{ level: string; text: string; time: number | null }>;
  network: Array<{ method: string; url: string; status: number | null; statusText: string | null; durationMs: number | null }>;
  errors: Array<{ message: string; stack: string | null }>;
}

export async function getExecutionTraceSummary(
  cycleId: string,
  executionId: string,
  attachmentId: string
): Promise<ExecutionTraceSummary> {
  return api<ExecutionTraceSummary>(
    `/api/cycles/${cycleId}/executions/${executionId}/attachments/${attachmentId}/trace-summary`
  );
}

/** The URL the viewer fetches: our API, redeeming the signed token, with CORS for that one origin. */
export function publicTraceUrl(token: string): string {
  return `${API_BASE}/api/public/trace/${token}`;
}

/** Playwright's hosted viewer, pointed at a trace of ours. Used for both the iframe and the tab. */
export function playwrightTraceViewerUrl(traceUrl: string): string {
  return `https://trace.playwright.dev/?trace=${encodeURIComponent(traceUrl)}`;
}

export async function uploadExecutionEvidence(
  cycleId: string,
  executionId: string,
  files: File[]
): Promise<{ list: ExecutionEvidence[]; total: number }> {
  const form = new FormData();
  for (const file of files) form.append("files", file);
  const token = typeof window !== "undefined" ? readStoredValue("token") : null;
  const res = await fetch(`${API_BASE}/api/cycles/${cycleId}/executions/${executionId}/attachments`, {
    method: "POST",
    credentials: "include",
    headers: token ? { Authorization: `Bearer ${token}` } : undefined,
    body: form,
  });
  if (!res.ok) {
    // The backend answers a rejected upload with { error } naming the file and the limit; surface
    // that rather than a generic message, since "which file and why" is the whole point of it.
    const text = await res.text();
    let message = "Failed to upload evidence";
    try {
      const parsed = JSON.parse(text) as { error?: string };
      if (parsed?.error) message = parsed.error;
    } catch {
      if (text) message = text;
    }
    throw new Error(message);
  }
  return res.json() as Promise<{ list: ExecutionEvidence[]; total: number }>;
}

// ── Telegram (project-scoped notification integration) ──


export type TestScriptFramework = "playwright-ts";
export type TestScriptStatus = "draft" | "requires_review" | "verified" | "archived";
export type TestScriptSource = "manual" | "zyra" | "healer" | "recorder";
export type TestScriptBrowser = "chromium" | "firefox" | "webkit" | "all";
export type TestScriptRunStatus = "queued" | "running" | "passed" | "failed" | "error" | "cancelled";

export interface TestScriptRecord {
  id: string;
  projectId: string;
  testcaseId: string;
  framework: TestScriptFramework;
  targetUrl: string | null;
  status: TestScriptStatus;
  activeVersionId: string | null;
  activeVersion: number | null;
  scriptContent: string | null;
  source: TestScriptSource | null;
  createdAt: string;
  updatedAt: string;
}

export interface AssertionIntegrityReport {
  classification?: "SAFE" | "REVIEW_REQUIRED" | "BLOCKED";
  reasons?: string[];
  status: "preserved" | "modified" | "uncertain";
  assertionsModified: boolean;
  summary: string;
  originalCount: number;
  healedCount: number;
  removedAssertions: string[];
  modifiedAssertions: string[];
  addedConditionalAssertions: string[];
  affectedAssertions?: string[];
}

export interface HealingPatchMetadata {
  baselineHash: string;
  proposedHash: string | null;
  unifiedDiff: string;
  diagnosis: string;
  rationale: string;
  evidence: string[];
  affectedAssertions: string[];
  classification: "SAFE" | "REVIEW_REQUIRED" | "BLOCKED";
  integrityReasons: string[];
  patchStatus: "applied" | "blocked" | "rejected";
  createdAt: string;
}

export interface DifferentialVerificationRunEvidence {
  phase: "BASELINE" | "HEALED_CANDIDATE" | "REPEAT_VERIFICATION";
  runId: string;
  testcaseId: string | null;
  scriptVersionId: string | null;
  scriptHash: string;
  timestamp: string;
  targetUrl: string;
  browser: string;
  passed: boolean;
  durationMs: number;
  discoveredTests: number;
  executedTests: number;
  passedTests: number;
  failedTests: number;
  skippedTests: number;
  testTitles: string[];
  failureCategory: string | null;
  reporterComplete: boolean;
  errorMessage: string | null;
}

export interface DifferentialVerificationSummary {
  baselineOutcome: "REPRODUCIBLE_FAILURE" | "FLAKY_BASELINE" | "ENVIRONMENT_FAILURE" | "INCONCLUSIVE";
  finalOutcome:
    | "VERIFIED_PASS"
    | "VERIFIED_FAILURE"
    | "FLAKY"
    | "ENVIRONMENT_FAILURE"
    | "INCONCLUSIVE"
    | "INTEGRITY_BLOCKED";
  outcomeLabel: string;
  eligibleForApproval: boolean;
  ineligibleReasons: string[];
  baseline: DifferentialVerificationRunEvidence;
  candidate: DifferentialVerificationRunEvidence | null;
  completeness: {
    passed: boolean;
    reasons: string[];
    unexpectedSkips: boolean;
    missingTests: boolean;
    reporterIncomplete: boolean;
    environmentMismatch: boolean;
    assertionIntegrityBlocked: boolean;
  } | null;
  repeat: {
    required: boolean;
    reason: string | null;
    runsExecuted: number;
    passedRuns: number;
    failedRuns: number;
    flakyDetected: boolean;
  };
  oracleCompleteness: "complete" | "partial" | "missing";
  integrityClassification: "SAFE" | "REVIEW_REQUIRED" | "BLOCKED" | null;
  createdAt: string;
}

export interface TestScriptVersionRecord {
  id: string;
  scriptId: string;
  version: number;
  scriptContent: string;
  source: TestScriptSource;
  notes: string | null;
  verifiedLocators: Record<string, string>;
  assertionAnalysis?: AssertionIntegrityReport | null;
  healingPatch?: HealingPatchMetadata | null;
  verificationSummary?: DifferentialVerificationSummary | null;
  reviewedBy?: string | null;
  reviewedAt?: string | null;
  reviewDecision?: "approved" | "rejected" | null;
  reviewNotes?: string | null;
  createdBy: string | null;
  createdAt: string;
}

export interface ScriptFailureAnalysis {
  category: "selector_not_found" | "assertion_failed" | "timeout" | "network_error" | "script_error" | "unknown";
  title: string;
  summary: string;
  failedLine: string | null;
  selector: string | null;
  expected: string | null;
  received: string | null;
  suggestion: string;
}

export interface TestScriptRunRecord {
  id: string;
  projectId: string;
  testcaseId: string;
  scriptId: string;
  versionId: string | null;
  cycleId: string | null;
  executionId: string | null;
  status: TestScriptRunStatus;
  targetUrl: string | null;
  durationMs: number | null;
  stdout: string | null;
  stderr: string | null;
  errorMessage: string | null;
  failureAnalysis?: ScriptFailureAnalysis | null;
  triggeredBy: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  createdAt: string;
}

export interface TestScriptStateResponse {
  script: TestScriptRecord | null;
  versions: TestScriptVersionRecord[];
  recentRuns: TestScriptRunRecord[];
}

export async function getTestCaseScript(projectId: string, testcaseId: string): Promise<TestScriptStateResponse> {
  return api<TestScriptStateResponse>(`/api/projects/${projectId}/testcases/${testcaseId}/script`);
}

export async function saveTestCaseScript(
  projectId: string,
  testcaseId: string,
  data: {
    scriptContent: string;
    framework?: TestScriptFramework;
    targetUrl?: string | null;
    status?: TestScriptStatus;
    notes?: string | null;
  }
): Promise<TestScriptStateResponse> {
  return api<TestScriptStateResponse>(`/api/projects/${projectId}/testcases/${testcaseId}/script`, {
    method: "PUT",
    body: data,
  });
}

export async function reviewTestCaseScript(
  projectId: string,
  testcaseId: string,
  data: { decision: "approve" | "reject"; versionId?: string; notes?: string }
): Promise<TestScriptStateResponse> {
  return api<TestScriptStateResponse>(
    `/api/projects/${projectId}/testcases/${testcaseId}/script/review`,
    { method: "POST", body: data }
  );
}

export async function activateTestCaseScriptVersion(
  projectId: string,
  testcaseId: string,
  versionId: string
): Promise<TestScriptStateResponse> {
  return api<TestScriptStateResponse>(
    `/api/projects/${projectId}/testcases/${testcaseId}/script/versions/${versionId}/activate`,
    { method: "POST", body: {} }
  );
}

export async function deleteTestCaseScriptVersion(
  projectId: string,
  testcaseId: string,
  versionId: string
): Promise<TestScriptStateResponse> {
  return api<TestScriptStateResponse>(
    `/api/projects/${projectId}/testcases/${testcaseId}/script/versions/${versionId}`,
    { method: "DELETE" }
  );
}

export async function deleteTestCaseScript(projectId: string, testcaseId: string): Promise<{ deleted: boolean }> {
  return api<{ deleted: boolean }>(`/api/projects/${projectId}/testcases/${testcaseId}/script`, {
    method: "DELETE",
  });
}

export async function runTestCaseScript(
  projectId: string,
  testcaseId: string,
  data?: { targetUrl?: string | null; browser?: TestScriptBrowser }
): Promise<{ run: TestScriptRunRecord }> {
  return api<{ run: TestScriptRunRecord }>(`/api/projects/${projectId}/testcases/${testcaseId}/script/run`, {
    method: "POST",
    body: data ?? {},
  });
}

export interface SuiteScriptRunResponse {
  cycleId: string;
  suiteId: string;
  suiteName: string;
  queuedCount: number;
  runs: TestScriptRunRecord[];
}

export async function runSuiteScripts(
  projectId: string,
  suiteId: string,
  data?: { onlyVerified?: boolean; targetUrl?: string | null; browser?: TestScriptBrowser }
): Promise<SuiteScriptRunResponse> {
  return api<SuiteScriptRunResponse>(`/api/projects/${projectId}/suites/${suiteId}/script/run`, {
    method: "POST",
    body: data ?? {},
  });
}

export async function getCycleScriptRuns(
  projectId: string,
  cycleId: string
): Promise<{ runs: TestScriptRunRecord[]; runnableTestcaseIds?: string[] }> {
  return api<{ runs: TestScriptRunRecord[]; runnableTestcaseIds?: string[] }>(
    `/api/projects/${projectId}/cycles/${cycleId}/script-runs`
  );
}

export async function runCycleScripts(
  projectId: string,
  cycleId: string,
  data?: { onlyVerified?: boolean; targetUrl?: string | null; browser?: TestScriptBrowser; testcaseId?: string }
): Promise<{ cycleId: string; queuedCount: number; runs: TestScriptRunRecord[] }> {
  return api<{ cycleId: string; queuedCount: number; runs: TestScriptRunRecord[] }>(
    `/api/projects/${projectId}/cycles/${cycleId}/script/run`,
    {
      method: "POST",
      body: data ?? {},
    }
  );
}

export type CycleReportFormat = "pdf" | "html" | "json" | "junit";

export async function downloadCycleReport(
  projectId: string,
  cycleId: string,
  format: CycleReportFormat
): Promise<void> {
  const token = typeof window !== "undefined" ? readStoredValue("token") : null;
  const res = await fetch(
    `${API_BASE}/api/projects/${projectId}/cycles/${cycleId}/report?format=${encodeURIComponent(format)}`,
    {
      method: "GET",
      credentials: "include",
      headers: token ? { Authorization: `Bearer ${token}` } : undefined,
    }
  );
  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(errText || `Failed to download report (${res.status}).`);
  }
  const blob = await res.blob();
  const disposition = res.headers.get("content-disposition") || "";
  const match = disposition.match(/filename="([^"]+)"/i);
  const ext = format === "junit" ? "xml" : format;
  const fileName = match?.[1] || `testpilot-report.${ext}`;

  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export async function getTestCaseScriptRun(
  projectId: string,
  testcaseId: string,
  runId: string
): Promise<{ run: TestScriptRunRecord }> {
  return api<{ run: TestScriptRunRecord }>(`/api/projects/${projectId}/testcases/${testcaseId}/script/runs/${runId}`);
}

export interface RecorderSessionResponse {
  token: string;
  expiresAt: string | null;
  projectId: string;
  testcaseId: string;
  testcaseTitle: string;
  testcaseExternalId: string | null;
}

export async function createTestCaseRecorderSession(
  projectId: string,
  testcaseId: string
): Promise<RecorderSessionResponse> {
  return api<RecorderSessionResponse>(
    `/api/projects/${projectId}/testcases/${testcaseId}/script/recorder-session`,
    { method: "POST", body: {} }
  );
}

// ─── Playwright 3-Agent Automation (Planner -> Generator -> Healer) ───────────
export type AgentJobMode = "single" | "heal" | "explore";
export type AgentJobStage =
  | "queued"
  | "planning"
  | "generating"
  | "running"
  | "healing"
  | "completed"
  | "failed";

export interface DiscoveredScenario {
  title: string;
  description: string;
  steps: string[];
  expectedResult: string;
  priority: "low" | "medium" | "high";
}

export interface TestAgentJobRecord {
  id: string;
  projectId: string;
  testcaseId: string | null;
  mode: AgentJobMode;
  stage: AgentJobStage;
  targetUrl: string;
  instructions: string | null;
  attempt: number;
  maxAttempts: number;
  planJson: Record<string, unknown>;
  logs: Array<{ at: string; stage: AgentJobStage; message: string }>;
  discoveredScenarios: DiscoveredScenario[];
  resultScriptId: string | null;
  resultVersionId: string | null;
  resultRunId: string | null;
  errorMessage: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AutomationAuthConfigSummary {
  loginUrl: string | null;
  username: string | null;
  hasPassword: boolean;
  hasStorageState: boolean;
  updatedAt: string | null;
}

export type AutomationScriptKind = "ui" | "api";
export type RequestedScriptKind = "auto" | AutomationScriptKind;

export async function startTestCaseAiGenerate(
  projectId: string,
  testcaseId: string,
  data: { targetUrl: string; instructions?: string | null; scriptKind?: RequestedScriptKind }
): Promise<{ job: TestAgentJobRecord }> {
  return api<{ job: TestAgentJobRecord }>(
    `/api/projects/${projectId}/testcases/${testcaseId}/script/ai-generate`,
    { method: "POST", body: data }
  );
}

export async function startTestCaseAiHeal(
  projectId: string,
  testcaseId: string,
  data?: { targetUrl?: string | null; instructions?: string | null }
): Promise<{ job: TestAgentJobRecord }> {
  return api<{ job: TestAgentJobRecord }>(
    `/api/projects/${projectId}/testcases/${testcaseId}/script/ai-heal`,
    { method: "POST", body: data ?? {} }
  );
}

export async function startAutomationExplore(
  projectId: string,
  data: { targetUrl: string; instructions?: string | null }
): Promise<{ job: TestAgentJobRecord }> {
  return api<{ job: TestAgentJobRecord }>(
    `/api/projects/${projectId}/automation-agents/explore`,
    { method: "POST", body: data }
  );
}

export async function getAutomationAgentJob(
  projectId: string,
  jobId: string
): Promise<{ job: TestAgentJobRecord }> {
  return api<{ job: TestAgentJobRecord }>(
    `/api/projects/${projectId}/automation-agents/jobs/${jobId}`
  );
}

export async function listAutomationAgentJobs(
  projectId: string,
  testcaseId?: string
): Promise<{ list: TestAgentJobRecord[] }> {
  const qs = testcaseId ? `?testcaseId=${encodeURIComponent(testcaseId)}` : "";
  return api<{ list: TestAgentJobRecord[] }>(
    `/api/projects/${projectId}/automation-agents/jobs${qs}`
  );
}

export async function createTestCasesFromExplore(
  projectId: string,
  jobId: string,
  indices: number[]
): Promise<{ created: Array<{ testcaseId: string; title: string; jobId: string }> }> {
  return api<{ created: Array<{ testcaseId: string; title: string; jobId: string }> }>(
    `/api/projects/${projectId}/automation-agents/jobs/${jobId}/create-testcases`,
    { method: "POST", body: { indices } }
  );
}

export async function getAutomationAuthConfig(
  projectId: string
): Promise<AutomationAuthConfigSummary> {
  return api<AutomationAuthConfigSummary>(
    `/api/projects/${projectId}/automation-agents/auth`
  );
}

export async function saveAutomationAuthConfig(
  projectId: string,
  data: { loginUrl?: string | null; username?: string | null; password?: string | null; storageStateJson?: string | null }
): Promise<AutomationAuthConfigSummary> {
  return api<AutomationAuthConfigSummary>(
    `/api/projects/${projectId}/automation-agents/auth`,
    { method: "PUT", body: data }
  );
}

