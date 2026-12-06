import { API_BASE, api } from "./client";

export interface TestRunListItem {
  id: string;
  externalId: string;
  planId: string | null;
  name: string;
  description: string;
  status: string;
  environment: string;
  buildVersion: string;
  releaseName: string;
  startedAt: string | null;
  endedAt: string | null;
  ownerId: string | null;
  createdAt: string;
  /** Planned start / due calendar days ("YYYY-MM-DD"). Null on items created before dates existed; dueDate null = no due date. */
  startDate?: string | null;
  dueDate?: string | null;
  /** Where the due date stands in the workspace's timezone; null when there is none or the item is finished. */
  dueState?: "due_soon" | "due_today" | "overdue" | null;
  isOverdue?: boolean;
  totalCases: number;
  passed: number;
  failed: number;
  blocked: number;
  skipped: number;
  untested: number;
  /**
   * Automation provenance (Basecamp 10189985971). `source` is 'manual' for every run a person
   * creates; the rest are only ever set by the automation ingest and are null on a manual run.
   */
  source?: "manual" | "automation";
  triggeredBy?: string | null;
  commitSha?: string | null;
  branchName?: string | null;
  buildUrl?: string | null;
  closedAt?: string | null;
  closeStatus?: "completed" | "incomplete" | null;
  lastResultAt?: string | null;
  /** Carried over from another test tool: work time (not wall clock), wall-clock length, and free labels. */
  timeSpentMs?: number | null;
  elapsedMs?: number | null;
  tags?: string[];
}

export interface TestRunDetail {
  id: string;
  externalId: string;
  projectId: string;
  planId: string | null;
  name: string;
  description: string;
  status: string;
  environment: string;
  buildVersion: string;
  releaseName: string;
  startedAt: string | null;
  endedAt: string | null;
  ownerId: string | null;
  shareToken: string | null;
  shareEnabled: boolean;
  /** Planned start / due calendar days ("YYYY-MM-DD"). Null on items created before dates existed; dueDate null = no due date. */
  startDate?: string | null;
  dueDate?: string | null;
  /** Where the due date stands in the workspace's timezone; null when there is none or the item is finished. */
  dueState?: "due_soon" | "due_today" | "overdue" | null;
  isOverdue?: boolean;
  createdAt: string;
  updatedAt: string;
  /**
   * Automation provenance (Basecamp 10189985971). `source` is 'manual' for every run a person
   * creates; the rest are only ever set by the automation ingest and are null on a manual run.
   */
  source?: "manual" | "automation";
  triggeredBy?: string | null;
  commitSha?: string | null;
  branchName?: string | null;
  buildUrl?: string | null;
  closedAt?: string | null;
  closeStatus?: "completed" | "incomplete" | null;
  lastResultAt?: string | null;
  /** Carried over from another test tool: work time (not wall clock), wall-clock length, and free labels. */
  timeSpentMs?: number | null;
  elapsedMs?: number | null;
  tags?: string[];
}

export interface ExecutionItem {
  id: string;
  cycleItemId: string;
  testcaseId: string;
  snapshotTitle?: string;
  title: string;
  externalId: string;
  priority: string;
  type: string;
  suiteId?: string | null;
  description?: string;
  preconditions?: string;
  postconditions?: string;
  steps?: unknown;
  testData?: string;
  expectedResult?: string;
  automationStatus?: string;
  automationTags?: string;
  status: string;
  assigneeId: string | null;
  actualResult: string;
  executedAt: string | null;
  defectKey: string;
  defectUrl: string;
  /**
   * Set by the automation ingest only. `reportedBy` is 'human' for every result a person records,
   * so a row can be labelled as automated without joining back through the run -- and a tester's
   * later correction of an automated result flips it back, which is the point.
   *
   * `errorMessage` is deliberately separate from `actualResult`: that column is the tester's own
   * prose and an SDK never writes it.
   */
  durationMs?: number | null;
  retryCount?: number;
  errorMessage?: string | null;
  errorStack?: string | null;
  reportedBy?: "human" | "automation";
  /** Carried over from another test tool: each step's outcome, and the earlier results of this case in this run (oldest first). */
  stepResults?: Array<{ position: number; status: string; comment?: string }> | null;
  history?: Array<{ status: string; executedAt?: string | null; durationMs?: number | null; comment?: string | null; errorStack?: string | null; reportedBy?: "human" | "automation" }> | null;
  /** Count only -- the file list is fetched per execution via listExecutionEvidence. */
  evidenceCount?: number;
}

export interface AutomatedRunResult {
  runId: string;
  cycleId: string;
  status: "running" | "completed" | "failed";
  totalCases: number;
  executionProvider?: string;
  maxParallel?: number;
}

export interface AutomatedRunLiveStatusItem {
  executionId: string;
  title: string;
  externalId: string;
  status: "queued" | "running" | "passed" | "failed" | "manual" | "cancelled";
  index: number;
  message?: string;
}

export interface AutomatedRunLiveStatus {
  runId: string;
  cycleId: string;
  status: "running" | "completed" | "failed";
  startedAt: string;
  endedAt?: string;
  currentExecutionId?: string;
  totalCases: number;
  completed: number;
  passed: number;
  failed: number;
  executionProvider?: string;
  maxParallel?: number;
  error?: string;
  items: AutomatedRunLiveStatusItem[];
}

export interface ExecutionAutomationLogItem {
  kind?: string;
  stepId?: string;
  action?: string;
  status?: string;
  message?: string;
  selectorUsed?: string;
  currentUrl?: string;
  durationMs?: number;
  screenshotPath?: string;
  screenshotUrl?: string;
  detail?: Record<string, unknown>;
  ts?: string;
}

export interface ExecutionAutomationReport {
  id?: string;
  cycleId?: string;
  executionId: string;
  status: string;
  startedAt?: string;
  endedAt?: string;
  logs: ExecutionAutomationLogItem[];
  videoAvailable: boolean;
  videoUrl?: string | null;
  traceAvailable?: boolean;
  traceUrl?: string | null;
  tracePath?: string | null;
  screenshotPath?: string | null;
  screenshotUrl?: string | null;
  errorMessage?: string | null;
  createdAt?: string;
  updatedAt?: string;
}

export interface TestRunSchedule {
  id: string;
  projectId: string;
  cycleId: string;
  name: string;
  enabled: boolean;
  scheduleType: "one_time" | "recurring";
  runAt: string | null;
  intervalMinutes: number | null;
  timezone: string;
  nextRunAt: string | null;
  lastRunAt: string | null;
  lastStatus: string | null;
  lastError: string | null;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
}

// `limit` returns only the newest N runs, counted without reading the older ones' executions.
export async function listTestRuns(projectId: string, opts: { limit?: number } = {}): Promise<TestRunListItem[]> {
  return api(`/api/projects/${projectId}/cycles${opts.limit ? `?limit=${opts.limit}` : ""}`);
}

export async function getTestRun(cycleId: string): Promise<TestRunDetail> {
  return api(`/api/cycles/${cycleId}`);
}

export async function createTestRun(projectId: string, data: { name: string; description?: string; environment: string; buildVersion?: string; startDate?: string; dueDate?: string | null }): Promise<{ id: string; name: string; status: string; createdAt: string }> {
  return api(`/api/projects/${projectId}/cycles`, { method: "POST", body: data });
}

// dueDate: a day sets it, null clears it, omitted leaves it. startDate cannot be cleared.
export async function updateTestRun(cycleId: string, data: { name?: string; description?: string; environment?: string; buildVersion?: string; status?: string; startDate?: string; dueDate?: string | null }): Promise<void> {
  await api(`/api/cycles/${cycleId}`, { method: "PATCH", body: data });
}

export async function deleteTestRun(cycleId: string): Promise<void> {
  await api(`/api/cycles/${cycleId}`, { method: "DELETE" });
}

const ADD_CASES_CHUNK_SIZE = 500;
const EXECUTIONS_PAGE_SIZE = 500;

export interface ExecutionPage {
  list: ExecutionItem[];
  total?: number;
  page?: number;
  limit: number;
  totalPages?: number;
  hasMore?: boolean;
  nextCursor?: string | null;
}

export async function addTestCasesToRun(
  cycleId: string,
  testcaseIds: string[]
): Promise<{ requested: number; added: number; skipped: number }> {
  if (testcaseIds.length <= ADD_CASES_CHUNK_SIZE) {
    return api(`/api/cycles/${cycleId}/testcases`, { method: "POST", body: { testcaseIds } });
  }
  let requested = 0;
  let added = 0;
  let skipped = 0;
  for (let i = 0; i < testcaseIds.length; i += ADD_CASES_CHUNK_SIZE) {
    const chunk = testcaseIds.slice(i, i + ADD_CASES_CHUNK_SIZE);
    const res = await api<{ requested: number; added: number; skipped: number }>(
      `/api/cycles/${cycleId}/testcases`,
      { method: "POST", body: { testcaseIds: chunk } }
    );
    requested += res.requested;
    added += res.added;
    skipped += res.skipped;
  }
  return { requested, added, skipped };
}

export async function addMatchingTestCasesToRun(
  cycleId: string,
  filters: { suiteId?: string; status?: string; priority?: string; type?: string; search?: string } = {}
): Promise<{ requested: number; added: number; skipped: number }> {
  return api(`/api/cycles/${cycleId}/testcases`, {
    method: "POST",
    body: { addAllMatching: true, filters },
  });
}

export async function removeTestCaseFromRun(cycleId: string, testcaseId: string): Promise<void> {
  await api(`/api/cycles/${cycleId}/testcases/${testcaseId}`, { method: "DELETE" });
}

export async function removeTestCasesFromRun(
  cycleId: string,
  testcaseIds: string[]
): Promise<{ requested: number; removed: number }> {
  return api(`/api/cycles/${cycleId}/testcases/bulk-delete`, { method: "POST", body: { testcaseIds } });
}

export async function createCycleFromPlan(projectId: string, data: { planId: string; name?: string; environment: string; buildVersion?: string }): Promise<{ id: string }> {
  return api(`/api/projects/${projectId}/cycles/from-plan`, { method: "POST", body: data });
}

export async function listCycleExecutionsPage(
  cycleId: string,
  params: { page?: number; limit?: number; cursor?: string; status?: string; search?: string } = {}
): Promise<ExecutionPage> {
  const sp = new URLSearchParams();
  if (params.cursor) sp.set("cursor", params.cursor);
  else if (params.page !== undefined) sp.set("page", String(params.page));
  sp.set("limit", String(params.limit ?? EXECUTIONS_PAGE_SIZE));
  if (params.status) sp.set("status", params.status);
  if (params.search) sp.set("search", params.search);
  return api<ExecutionPage>(`/api/cycles/${cycleId}/executions?${sp.toString()}`);
}

export async function listCycleExecutions(
  cycleId: string,
  options?: {
    onPage?: (accumulated: ExecutionItem[], hasMore: boolean) => void;
    signal?: AbortSignal;
  }
): Promise<ExecutionItem[]> {
  const all: ExecutionItem[] = [];
  let cursor: string | undefined;
  for (let i = 0; i < 200; i++) {
    if (options?.signal?.aborted) break;
    const page = await listCycleExecutionsPage(
      cycleId,
      cursor ? { cursor, limit: EXECUTIONS_PAGE_SIZE } : { page: 1, limit: EXECUTIONS_PAGE_SIZE }
    );
    if (options?.signal?.aborted) break;
    all.push(...page.list);
    const more = Boolean(page.hasMore && page.nextCursor);
    options?.onPage?.([...all], more);
    if (more && page.nextCursor) {
      cursor = page.nextCursor;
      continue;
    }
    break;
  }
  return all;
}

export async function findCycleExecution(
  cycleId: string,
  executionId: string
): Promise<ExecutionItem | undefined> {
  let cursor: string | undefined;
  for (let i = 0; i < 200; i++) {
    const page = await listCycleExecutionsPage(
      cycleId,
      cursor ? { cursor, limit: EXECUTIONS_PAGE_SIZE } : { page: 1, limit: EXECUTIONS_PAGE_SIZE }
    );
    const match = page.list.find((item) => item.id === executionId);
    if (match) return match;
    if (page.hasMore && page.nextCursor) {
      cursor = page.nextCursor;
      continue;
    }
    break;
  }
  return undefined;
}

export async function updateExecution(cycleId: string, executionId: string, data: { status?: string; assigneeId?: string | null; actualResult?: string; defectKey?: string; defectUrl?: string }): Promise<void> {
  await api(`/api/cycles/${cycleId}/executions/${executionId}`, { method: "PATCH", body: data });
}

export async function bulkAssignExecutions(cycleId: string, data: { executionIds: string[]; assigneeId: string | null }): Promise<{ updated: number; assigneeId: string | null }> {
  return api(`/api/cycles/${cycleId}/executions/bulk-assign`, { method: "POST", body: data });
}

export async function reorderCycleItems(cycleId: string, cycleItemIds: string[]): Promise<{ ok: boolean; updated: number }> {
  return api(`/api/cycles/${cycleId}/executions/reorder`, { method: "POST", body: { cycleItemIds } });
}

export async function getExecutionAutomationReport(cycleId: string, executionId: string): Promise<ExecutionAutomationReport> {
  return api<ExecutionAutomationReport>(`/api/cycles/${cycleId}/executions/${executionId}/automation-report`);
}

export function getExecutionAutomationVideoUrl(cycleId: string, executionId: string): string {
  return `${API_BASE}/api/cycles/${cycleId}/executions/${executionId}/automation-video`;
}

export function getExecutionAutomationTraceUrl(cycleId: string, executionId: string): string {
  return `${API_BASE}/api/cycles/${cycleId}/executions/${executionId}/automation-trace`;
}

export async function executeAutomatedTestRun(cycleId: string): Promise<AutomatedRunResult> {
  return api<AutomatedRunResult>(`/api/cycles/${cycleId}/execute-automated`, { method: "POST" });
}

export async function getAutomatedRunStatus(cycleId: string, runId: string): Promise<AutomatedRunLiveStatus> {
  return api<AutomatedRunLiveStatus>(`/api/cycles/${cycleId}/execute-automated/${runId}/status`);
}

export async function getLatestAutomatedRunStatus(cycleId: string): Promise<AutomatedRunLiveStatus> {
  return api<AutomatedRunLiveStatus>(`/api/cycles/${cycleId}/execute-automated/latest/status`);
}

export async function listTestRunSchedules(projectId: string): Promise<TestRunSchedule[]> {
  return api<TestRunSchedule[]>(`/api/projects/${projectId}/cycles/schedules`);
}

export async function createTestRunSchedule(
  projectId: string,
  data: {
    cycleId: string;
    name: string;
    scheduleType: "one_time" | "recurring";
    runAt?: string;
    intervalMinutes?: number;
    timezone?: string;
    enabled?: boolean;
  }
): Promise<TestRunSchedule> {
  return api<TestRunSchedule>(`/api/projects/${projectId}/cycles/schedules`, {
    method: "POST",
    body: data,
  });
}

export async function updateTestRunSchedule(
  scheduleId: string,
  data: {
    cycleId?: string;
    name?: string;
    scheduleType?: "one_time" | "recurring";
    runAt?: string;
    intervalMinutes?: number;
    timezone?: string;
    enabled?: boolean;
  }
): Promise<void> {
  await api(`/api/cycles/schedules/${scheduleId}`, { method: "PATCH", body: data });
}

export async function deleteTestRunSchedule(scheduleId: string): Promise<void> {
  await api(`/api/cycles/schedules/${scheduleId}`, { method: "DELETE" });
}

// Sharing
export interface ShareState {
  shareToken: string;
  shareEnabled: boolean;
}

export async function toggleTestRunShare(cycleId: string, enabled: boolean): Promise<ShareState> {
  return api<ShareState>(`/api/cycles/${cycleId}/share`, { method: "POST", body: { enabled } });
}

export async function getPublicSharedRun(token: string): Promise<TestRunDetail & { shareEnabled: boolean }> {
  return api(`/api/public/shared-runs/${token}`);
}

export async function getPublicSharedExecutions(token: string): Promise<ExecutionItem[]> {
  return api(`/api/public/shared-runs/${token}/executions`);
}

// Keep old names as aliases for backward compat
export const listCycles = listTestRuns;
export const getCycle = getTestRun;

// Bugs
