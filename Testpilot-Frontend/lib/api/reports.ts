import { API_BASE, api } from "./client";

export interface WorkspaceAnalytics {
  projectCount: number;
  testCaseCount: number;
  suiteCount: number;
  planCount: number;
  cycleCount: number;
  /** Every execution status, in the backend's canonical order, including those at 0. */
  executionStatus: Record<string, number>;
  /** Whole-number share of executionTotal per status; sums to exactly 100 (all 0 when there are none). */
  executionStatusPercent: Record<string, number>;
  executionTotal: number;
}

export async function getWorkspaceAnalytics(): Promise<WorkspaceAnalytics> {
  return api<WorkspaceAnalytics>("/api/workspace/analytics");
}

// Project analytics (optional project-level view)
export interface ProjectAnalytics {
  testCaseCount: number;
  suiteCount: number;
  planCount: number;
  cycleCount: number;
  executionStatus: Record<string, number>;
  executionTotal: number;
}

export async function getProjectAnalytics(projectId: string): Promise<ProjectAnalytics> {
  return api<ProjectAnalytics>(`/api/projects/${projectId}/analytics`);
}

// ── Report: Execution Report ──
export interface ExecutionReportRow {
  groupId: string;
  groupName: string;
  Passed: number;
  Failed: number;
  Blocked: number;
  Skipped: number;
  Untested: number;
  Retest: number;
  total: number;
}

export interface ExecutionReportResponse {
  filterBy: string;
  filterValue: string | null;
  rows: ExecutionReportRow[];
}

export async function getExecutionReport(
  projectId: string,
  params?: { filterBy?: string; filterValue?: string }
): Promise<ExecutionReportResponse> {
  const sp = new URLSearchParams();
  if (params?.filterBy) sp.set("filterBy", params.filterBy);
  if (params?.filterValue) sp.set("filterValue", params.filterValue);
  const query = sp.toString();
  return api<ExecutionReportResponse>(
    `/api/projects/${projectId}/reports/execution${query ? `?${query}` : ""}`
  );
}

// ── Report: Requirement Traceability Matrix ──
export interface RequirementMatrixRow {
  testcaseId: string;
  externalId: string;
  testcaseTitle: string;
  priority: string;
  testcaseStatus: string;
  suiteName: string | null;
  runId: string | null;
  runName: string | null;
  runStatus: string | null;
  executionId: string | null;
  executionStatus: string | null;
  executedAt: string | null;
  bugId: string | null;
  bugTitle: string | null;
  bugStatus: string | null;
  bugUrl: string | null;
}

// Paged by test case: `total` is the number of matching test cases, not rows.
export async function getRequirementMatrix(
  projectId: string,
  opts: { limit: number; offset: number; search?: string },
): Promise<{ rows: RequirementMatrixRow[]; total: number }> {
  const qs = new URLSearchParams({ limit: String(opts.limit), offset: String(opts.offset) });
  if (opts.search) qs.set("search", opts.search);
  return api<{ rows: RequirementMatrixRow[]; total: number }>(
    `/api/projects/${projectId}/reports/requirement-matrix?${qs}`,
  );
}

// ── Report: Repository Summary ──
export interface RepositorySummary {
  /** Live, non-Archived cases — the same set the repository list shows. byStatus/bySuite sum to it. */
  totalTestCases: number;
  /** Live Archived cases, counted separately from totalTestCases (the "N archived" chip). */
  archivedTestCases: number;
  bySuite: { name: string; count: number }[];
  byStatus: { name: string; count: number }[];
  addedByDate: { date: string; count: number }[];
  updatedToday: number;
  updatedThisWeek: number;
  updatedThisMonth: number;
  byPriority: { name: string; count: number }[];
}

export async function getRepositorySummary(projectId: string): Promise<RepositorySummary> {
  return api<RepositorySummary>(`/api/projects/${projectId}/reports/repository-summary`);
}

// ── Report: shared cycle pass-rate series ──
export interface CyclePassRatePoint {
  id: string;
  name: string;
  createdAt: string;
  total: number;
  passed: number;
  failed: number;
  blocked: number;
  skipped: number;
  /** Passed + Failed + Blocked + Skipped (Untested/Retest excluded). */
  executed: number;
  /** (executed / total) * 100. */
  executionProgress: number;
  /** Passed / (Passed + Failed + Blocked); null when nothing has settled. */
  passRate: number | null;
}

// ── Report: Overview ──
export interface SuiteHealthRow {
  suiteName: string;
  executed: number;
  skipped: number;
  executionProgress: number;
  passedPct: number;
  failedPct: number;
  blockedPct: number;
}

export interface ReportsOverview {
  passRateTrend: CyclePassRatePoint[];
  trendDelta: number;
  suiteHealth: SuiteHealthRow[];
  latestSuiteHealth?: SuiteHealthRow[];
  latestPassRate?: number | null;
  aiSummary: string;
  flakyCount: number;
  coverageGapCount: number;
  untestedP1Count: number;
}

export async function getReportsOverview(projectId: string): Promise<ReportsOverview> {
  return api<ReportsOverview>(`/api/projects/${projectId}/reports/overview`);
}

export interface ProjectGovernanceReport {
  qaAssessment: { exists: boolean; signatureStatus: string };
  qaTestPlans: { total: number; approved: number; pending: number };
  testSuites: { total: number; approved: number; pending: number };
  documentChecklist: { total: number; mandatoryTotal: number; mandatoryReady: number };
  releaseReadiness: { exists: boolean; decision: string | null; signatureStatus: string };
  releaseBlockers: { openCriticalBugs: number; openHighBugs: number; uncoveredRequirements: number };
}

export async function getProjectGovernanceReport(projectId: string): Promise<ProjectGovernanceReport> {
  return api<ProjectGovernanceReport>(`/api/projects/${projectId}/reports/governance`);
}

// ── Report: AI Insights ──
export interface FlakyTestRow {
  testcaseId: string;
  externalId: string;
  title: string;
  suiteName: string;
  runs: { runName: string; status: string }[];
  flipCount: number;
  flakinessLabel: "High" | "Medium" | "Low";
}

export interface CoverageRow {
  suiteName: string;
  total: number;
  covered: number;
  pct: number;
}

export interface ReportsInsights {
  healthScore: number;
  healthLabel: string;
  flakyTests: FlakyTestRow[];
  coverageGaps: CoverageRow[];
  coverageBySuite: CoverageRow[];
  untestedP1Count: number;
}

export async function getReportsInsights(projectId: string): Promise<ReportsInsights> {
  return api<ReportsInsights>(`/api/projects/${projectId}/reports/insights`);
}

// ── Report: Trends ──
export interface ReportsTrends {
  passRateTrend: CyclePassRatePoint[];
  trendDelta: number;
  executionVelocity: { name: string; count: number }[];
  bugDiscoveryRate: { week: string; count: number }[];
}

export async function getReportsTrends(projectId: string): Promise<ReportsTrends> {
  return api<ReportsTrends>(`/api/projects/${projectId}/reports/trends`);
}

// ── Report: export ──
// One file per report view, mirroring what the screen is showing — including the Execution Report
// tab's active filter, so exporting while looking at one plan doesn't hand back every plan.
// Downloaded through a plain <a href> like the test case export, which keeps the session cookie on
// the request and lets the browser name the file from Content-Disposition.
export type ReportExportView = "overview" | "execution" | "matrix" | "repository" | "insights" | "trends";

export function getReportsExportUrl(
  projectId: string,
  view: ReportExportView,
  format: "csv" | "xlsx",
  params?: { filterBy?: string; filterValue?: string }
): string {
  const sp = new URLSearchParams({ view });
  if (params?.filterBy) sp.set("filterBy", params.filterBy);
  if (params?.filterValue) sp.set("filterValue", params.filterValue);
  return `${API_BASE}/api/projects/${projectId}/reports/export/${format}?${sp.toString()}`;
}

// ── Project Home dashboard summary ──
export interface ProjectDashboardSummary {
  testCases: { total: number; addedThisWeek: number };
  passRate: { value: number | null; deltaThisWeek: number | null };
  executionProgress: { value: number };
  // total counts every open bug; noSeverity is the part of it with no severity selected, which
  // bySeverity's four buckets don't include.
  openBugs: { total: number; bySeverity: { Critical: number; High: number; Medium: number; Low: number }; noSeverity?: number };
  coverage: { pct: number | null; totalRequirements: number };
  plans: number;
  suites: number;
  activeRuns: number;
}

export async function getProjectDashboardSummary(projectId: string): Promise<ProjectDashboardSummary> {
  return api<ProjectDashboardSummary>(`/api/projects/${projectId}/dashboard`);
}

// ── App integrations (Jira, Linear, Notion) ──
// Connecting/configuring an app is workspace-scoped (one connection per organization per
// provider) — see settings/integrations. Mapping which remote project/team feeds a given TestPilot
// project, syncing, and browsing tickets stays project-scoped, mirrored per provider below.


export interface ActivityLogItem {
  id: string;
  actorId: string | null;
  actorEmail: string | null;
  actorName: string | null;
  actorKind: "user" | "agent" | null;
  action: string;
  entityType: string;
  entityId: string | null;
  entityName: string | null;
  diff: string | null;
  createdAt: string;
}

export async function listActivity(
  projectId: string,
  params?: { limit?: number; offset?: number; entityType?: string; entityId?: string; actorId?: string; search?: string; since?: string; until?: string }
): Promise<{ list: ActivityLogItem[]; total: number }> {
  const sp = new URLSearchParams();
  if (params?.limit != null) sp.set("limit", String(params.limit));
  if (params?.offset != null) sp.set("offset", String(params.offset));
  if (params?.entityType) sp.set("entityType", params.entityType);
  if (params?.entityId) sp.set("entityId", params.entityId);
  if (params?.actorId) sp.set("actorId", params.actorId);
  if (params?.search) sp.set("search", params.search);
  if (params?.since) sp.set("since", params.since);
  if (params?.until) sp.set("until", params.until);
  const query = sp.toString();
  return api<{ list: ActivityLogItem[]; total: number }>(
    `/api/projects/${projectId}/activity${query ? `?${query}` : ""}`
  );
}

export interface ActivitySummary {
  weekly: { created: number; updated: number; aiActions: number; deleted: number; total: number };
  activeMembers: {
    actorId: string;
    actorName: string | null;
    actorEmail: string | null;
    actorKind: "user" | "agent" | null;
    count: number;
  }[];
  byEntityType: { entityType: string; count: number }[];
}

export async function getActivitySummary(projectId: string): Promise<ActivitySummary> {
  return api<ActivitySummary>(`/api/projects/${projectId}/activity/summary`);
}

// ── Workspace Activity (master feed, owner-only) ──

export interface WorkspaceActivityLogItem extends ActivityLogItem {
  projectId: string | null;
  projectName: string | null;
}

export async function listWorkspaceActivity(params?: {
  limit?: number;
  offset?: number;
  entityType?: string;
  actorId?: string;
  projectId?: string;
  search?: string;
  since?: string;
}): Promise<{ list: WorkspaceActivityLogItem[]; total: number }> {
  const sp = new URLSearchParams();
  if (params?.limit != null) sp.set("limit", String(params.limit));
  if (params?.offset != null) sp.set("offset", String(params.offset));
  if (params?.entityType) sp.set("entityType", params.entityType);
  if (params?.actorId) sp.set("actorId", params.actorId);
  if (params?.projectId) sp.set("projectId", params.projectId);
  if (params?.search) sp.set("search", params.search);
  if (params?.since) sp.set("since", params.since);
  const query = sp.toString();
  return api<{ list: WorkspaceActivityLogItem[]; total: number }>(
    `/api/workspace/activity${query ? `?${query}` : ""}`
  );
}

export async function getWorkspaceActivitySummary(): Promise<ActivitySummary> {
  return api<ActivitySummary>("/api/workspace/activity/summary");
}

// ── Automation ingest (Basecamp 10189985971) ──────────────────────────────────
//
// Replaces the previous "TestPilot Test Manager reports module" block: ~30 client functions
// (listTestPilotRuns, ingestTestPilotPlaywright, the alert-rule CRUD, share links, key rotation) plus
// their types, none of which was imported anywhere, and only six of which had any backend at all
// — the rest called routes that did not exist.
//
// It was not merely dead, it encoded the opposite design: TestPilotRunCase was keyed on `specName` +
// `title` and getTestPilotTestHistory looked history up by test name, which is precisely the
// name-matching the card's §3 rules out ("breaks silently on refactors, and produces results
// attached to the wrong case with no visible error"), and its runs lived outside `cycles` so they
// could never appear in the runs list, the traceability matrix or a test case's own history.
//
// Automation results are now ordinary runs and executions, linked by the test case's external id.

/** What kind of file a piece of evidence is, which decides how the viewer renders it. */
