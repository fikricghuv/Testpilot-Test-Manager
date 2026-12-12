import { api } from "./client";
import type { AsistenQaTask } from "./zyra";

export type IntegrationProvider = "jira" | "linear" | "notion";

export const INTEGRATION_PROVIDER_LABELS: Record<IntegrationProvider, string> = { jira: "Jira", linear: "Linear", notion: "Notion" };

/** Label for a stored `sourceProvider` string; anything unrecognised (legacy rows) was always Jira. */
export function integrationProviderLabel(provider: string | null | undefined): string {
  return INTEGRATION_PROVIDER_LABELS[provider as IntegrationProvider] ?? "Jira";
}

/** Short display label for a Notion page id, matching the backend's `notion:xxxxxxxx` key. */
export function notionPageKey(pageId: string): string {
  return `notion:${pageId.replace(/-/g, "").slice(0, 8)}`;
}

/** Every ticket a Zyra task was built from, as display keys (Notion page ids shown by their short key). */
export function asistenQaTaskTicketKeys(task: Pick<AsistenQaTask, "jiraIssueKeys" | "linearIssueKeys" | "notionPageIds" | "notionPageKeys">): string[] {
  return [...task.jiraIssueKeys, ...(task.linearIssueKeys ?? []), ...(task.notionPageIds ?? []).map((id, i) => task.notionPageKeys?.[i] || notionPageKey(id))];
}

/**
 * Read-only view of how the deployment is configured for this provider. Credentials come from the
 * backend environment (`<PROVIDER>_CLIENT_ID` / `_CLIENT_SECRET`) and cannot be set from the UI, so
 * `configured` is simply whether connecting is possible at all. `redirectUri` is exposed so a
 * self-hosted operator can see which callback URL to register in the provider console.
 */
export interface IntegrationOAuthConfig {
  configured: boolean;
  clientId: string;
  redirectUri: string;
}

// Timed so the Connect button can never stay stuck mid-click waiting on a hung backend — the
// popup is already open by the time this is called, so a hang here would otherwise leave the
// button disabled with no way out short of a page reload.
const INTEGRATION_CALL_TIMEOUT_MS = 20_000;

export async function getIntegrationAuthUrl(provider: IntegrationProvider): Promise<{ url: string }> {
  return api<{ url: string }>(`/api/workspace/integrations/${provider}/auth-url`, {
    signal: AbortSignal.timeout(INTEGRATION_CALL_TIMEOUT_MS)
  });
}

export async function getIntegrationConfig(provider: IntegrationProvider): Promise<IntegrationOAuthConfig> {
  return api<IntegrationOAuthConfig>(`/api/workspace/integrations/${provider}/config`);
}

// `state` is the signed value the backend put on the authorize URL; it must be handed back
// verbatim so the backend can confirm this callback belongs to the workspace that started it.
export async function integrationCallback(
  provider: IntegrationProvider,
  code: string,
  state: string
): Promise<{ connectionId: string; siteUrl: string }> {
  return api(`/api/workspace/integrations/${provider}/callback`, {
    method: "POST",
    body: { code, state },
    signal: AbortSignal.timeout(INTEGRATION_CALL_TIMEOUT_MS)
  });
}

export async function disconnectIntegration(provider: IntegrationProvider): Promise<void> {
  await api(`/api/workspace/integrations/${provider}/disconnect`, {
    method: "DELETE",
    signal: AbortSignal.timeout(INTEGRATION_CALL_TIMEOUT_MS)
  });
}

export interface IntegrationConnectionStatus {
  connected: boolean;
  /** Set when the connection exists but this deployment can no longer renew it — reconnect to fix. */
  needsReconnect?: boolean;
  authError?: string | null;
  id?: string;
  siteUrl?: string;
  tokenExpiresAt?: string | null;
  connectedBy?: string;
  createdAt?: string;
  connectedProjects?: { projectId: string; projectName: string; projectKey: string }[];
}

export async function getIntegrationStatus(provider: IntegrationProvider): Promise<IntegrationConnectionStatus> {
  return api<IntegrationConnectionStatus>(`/api/workspace/integrations/${provider}/status`);
}

// ── Jira (project-scoped mapping/sync/tickets) ──

export interface JiraConnection {
  connected: boolean;
  /** Set when the connection exists but this deployment can no longer renew it — reconnect to fix. */
  needsReconnect?: boolean;
  authError?: string | null;
  id?: string;
  cloudId?: string;
  siteUrl?: string;
  tokenExpiresAt?: string;
  connectedBy?: string;
  createdAt?: string;
  connectedProjects?: JiraConnectedProject[];
  // Every Jira project this TestPilot project has ever been linked to (disabled, never deleted) — lets
  // the Requirements page offer a "previously linked" source alongside the current one.
  history?: JiraConnectedProject[];
}

export interface JiraConnectedProject {
  id: string;
  jiraProjectId: string;
  jiraProjectKey: string;
  jiraProjectName: string;
  createdAt: string;
}

export interface JiraProject {
  id: string;
  key: string;
  name: string;
  style: string;
  connected: boolean;
}

export interface JiraTicket {
  id: string;
  jiraIssueId: string;
  jiraIssueKey: string;
  summary: string;
  description: string;
  issueType: string;
  status: string;
  priority: string;
  assignee: string;
  reporter: string;
  labels: string;
  jiraUrl: string;
  jiraCreatedAt: string | null;
  jiraUpdatedAt: string | null;
  syncedAt: string | null;
}

export async function getJiraStatus(projectId: string): Promise<JiraConnection> {
  return api<JiraConnection>(`/api/projects/${projectId}/jira/status`);
}

export async function listJiraProjects(projectId: string): Promise<JiraProject[]> {
  return api<JiraProject[]>(`/api/projects/${projectId}/jira/projects`);
}

export async function connectJiraProjects(
  projectId: string,
  projects: { id: string; key: string; name: string }[]
): Promise<void> {
  await api(`/api/projects/${projectId}/jira/projects`, { method: "POST", body: { projects } });
}

// ── Integration sync runs ──
// Sync is queued, not synchronous: POST returns a run to poll rather than a finished count.

export type SyncRunStatus = "queued" | "running" | "succeeded" | "partial" | "failed";
export type SyncRunStage = "queued" | "connecting" | "fetching_tickets" | "building_documents" | "done" | "failed";

export interface SyncRun {
  id: string;
  provider: string;
  status: SyncRunStatus;
  stage: SyncRunStage;
  remoteProjectKey: string | null;
  /** The mapped Jira project / Linear Team or Project name. Null for runs recorded before it was stored. */
  remoteProjectName: string | null;
  totalTickets: number;
  processedTickets: number;
  failedTickets: number;
  documentsCreated: number;
  documentsUpdated: number;
  commentsSynced: number;
  decisionSummaries: number;
  error: string | null;
  triggeredByName: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  createdAt: string;
}

export interface StartSyncResult {
  run: SyncRun;
  /** True when a run was already in flight and this request joined it instead of starting another. */
  alreadyRunning: boolean;
}

export function isSyncRunActive(run: SyncRun | null | undefined): boolean {
  return !!run && (run.status === "queued" || run.status === "running");
}

export async function syncJiraTickets(projectId: string): Promise<StartSyncResult> {
  return api<StartSyncResult>(`/api/projects/${projectId}/jira/sync`, {
    method: "POST",
    signal: AbortSignal.timeout(INTEGRATION_CALL_TIMEOUT_MS)
  });
}

export async function getIntegrationSyncStatus(projectId: string, provider: IntegrationProvider): Promise<{ run: SyncRun | null }> {
  return api<{ run: SyncRun | null }>(`/api/projects/${projectId}/integrations/${provider}/sync-status`);
}

export async function getIntegrationSyncHistory(projectId: string): Promise<{ runs: SyncRun[] }> {
  return api<{ runs: SyncRun[] }>(`/api/projects/${projectId}/integrations/sync-history`);
}

export async function addJiraComment(
  projectId: string,
  issueKey: string,
  comment: string,
  testCases?: { id: string; title: string }[]
): Promise<void> {
  await api(`/api/projects/${projectId}/jira/comment`, {
    method: "POST",
    body: { issueKey, comment, testCases },
  });
}

export interface TicketListParams {
  limit?: number;
  offset?: number;
  search?: string;
  issueType?: string;
  status?: string;
  coverage?: "covered" | "uncovered";
  // Omitted: tickets from whatever's currently mapped. Set to one of JiraConnection.history's /
  // LinearConnection.history's remote ids to browse a specific past (no-longer-mapped) source
  // instead — nothing here is ever deleted, so old sources stay reachable this way.
  remoteId?: string;
}

function ticketListParamsToSearch(params?: TicketListParams): URLSearchParams {
  const sp = new URLSearchParams();
  if (params?.limit != null) sp.set("limit", String(params.limit));
  if (params?.offset != null) sp.set("offset", String(params.offset));
  if (params?.search) sp.set("search", params.search);
  if (params?.issueType) sp.set("issueType", params.issueType);
  if (params?.status) sp.set("status", params.status);
  if (params?.coverage) sp.set("coverage", params.coverage);
  if (params?.remoteId) sp.set("remoteId", params.remoteId);
  return sp;
}

export async function listJiraTickets(
  projectId: string,
  params?: TicketListParams
): Promise<{ list: JiraTicket[]; total: number }> {
  const query = ticketListParamsToSearch(params).toString();
  return api<{ list: JiraTicket[]; total: number }>(
    `/api/projects/${projectId}/jira/tickets${query ? `?${query}` : ""}`
  );
}

// One synced ticket by exact key, scoped to the project rather than to its currently enabled Jira
// mapping (unlike listJiraTickets) — the scope Zyra reads tickets in, so a cited ticket always opens.
export async function getJiraTicket(projectId: string, issueKey: string): Promise<JiraTicket> {
  return api<JiraTicket>(`/api/projects/${projectId}/jira/tickets/${encodeURIComponent(issueKey)}`);
}

export interface IssueSearchResult {
  provider: "JIRA" | "LINEAR";
  key: string;
  summary: string;
  status: string;
  url: string;
}

export async function searchJiraIssuesLive(projectId: string, search: string): Promise<{ list: IssueSearchResult[] }> {
  const sp = new URLSearchParams();
  if (search) sp.set("search", search);
  return api(`/api/projects/${projectId}/jira/search-issues?${sp.toString()}`);
}

// ── Linear (project-scoped mapping/sync/tickets) ──
// Linear's unit of work is a "team" rather than a "project" — the shape below mirrors Jira's
// so the two providers can share UI, but the field names stay Linear-accurate.

export interface LinearConnection {
  connected: boolean;
  /** Set when the connection exists but this deployment can no longer renew it — reconnect to fix. */
  needsReconnect?: boolean;
  authError?: string | null;
  id?: string;
  siteUrl?: string;
  tokenExpiresAt?: string;
  connectedBy?: string;
  createdAt?: string;
  connectedProjects?: LinearConnectedTeam[];
  // Every Linear team/project this TestPilot project has ever been linked to (disabled, never deleted)
  // — lets the Requirements page offer a "previously linked" source alongside the current one.
  history?: LinearConnectedTeam[];
}

export interface LinearConnectedTeam {
  id: string;
  linearTeamId: string;
  linearTeamKey: string;
  linearTeamName: string;
  entityType?: "team" | "project";
  createdAt: string;
}

export interface LinearTeam {
  id: string;
  key: string;
  name: string;
  style: string;
  connected: boolean;
  // Present on every row now that the picker lists Linear Teams and Projects together (Teams are
  // Linear's mandatory, every-issue-belongs-to-one container; Projects are an optional, often
  // cross-team grouping) — optional only so this type stays a strict superset of the pre-feature
  // shape.
  entityType?: "team" | "project";
}

export interface LinearTicket {
  id: string;
  linearIssueId: string;
  linearIssueKey: string;
  summary: string;
  description: string;
  issueType: string;
  status: string;
  priority: string;
  assignee: string;
  reporter: string;
  labels: string;
  linearUrl: string;
  linearCreatedAt: string | null;
  linearUpdatedAt: string | null;
  syncedAt: string | null;
}

export async function getLinearStatus(projectId: string): Promise<LinearConnection> {
  return api<LinearConnection>(`/api/projects/${projectId}/linear/status`);
}

export async function listLinearTeams(projectId: string): Promise<LinearTeam[]> {
  return api<LinearTeam[]>(`/api/projects/${projectId}/linear/teams`);
}

export async function connectLinearTeams(
  projectId: string,
  projects: { id: string; key: string; name: string; entityType?: "team" | "project" }[]
): Promise<void> {
  await api(`/api/projects/${projectId}/linear/teams`, { method: "POST", body: { projects } });
}

export async function syncLinearTickets(projectId: string): Promise<StartSyncResult> {
  return api<StartSyncResult>(`/api/projects/${projectId}/linear/sync`, {
    method: "POST",
    signal: AbortSignal.timeout(INTEGRATION_CALL_TIMEOUT_MS)
  });
}

export async function addLinearComment(projectId: string, issueKey: string, comment: string): Promise<void> {
  await api(`/api/projects/${projectId}/linear/comment`, { method: "POST", body: { issueKey, comment } });
}

export async function listLinearTickets(
  projectId: string,
  params?: TicketListParams
): Promise<{ list: LinearTicket[]; total: number }> {
  const query = ticketListParamsToSearch(params).toString();
  return api<{ list: LinearTicket[]; total: number }>(
    `/api/projects/${projectId}/linear/tickets${query ? `?${query}` : ""}`
  );
}

export async function searchLinearIssuesLive(projectId: string, search: string): Promise<{ list: IssueSearchResult[] }> {
  const sp = new URLSearchParams();
  if (search) sp.set("search", search);
  return api(`/api/projects/${projectId}/linear/search-issues?${sp.toString()}`);
}

// ── Notion (project-scoped mapping/sync/pages) ──
// Notion's unit of work is a "database" (a table of pages). One database feeds a TestPilot project and
// each of its pages is mirrored as a ticket. Test cases link by the full page id; the short
// `notion:xxxxxxxx` key is a display label only.

export interface NotionConnection {
  connected: boolean;
  /** Set when the connection exists but this deployment can no longer renew it — reconnect to fix. */
  needsReconnect?: boolean;
  authError?: string | null;
  id?: string;
  siteUrl?: string;
  tokenExpiresAt?: string;
  connectedBy?: string;
  createdAt?: string;
  connectedProjects?: NotionConnectedDatabase[];
  // Every database this TestPilot project has ever been linked to (disabled, never deleted).
  history?: NotionConnectedDatabase[];
}

export interface NotionConnectedDatabase {
  id: string;
  notionDatabaseId: string;
  notionDatabaseName: string;
  createdAt: string;
}

/** A database the TestPilot integration has been shared with. */
export interface NotionDatabase {
  id: string;
  name: string;
  url: string;
  connected: boolean;
}

export interface NotionPage {
  id: string;
  notionPageId: string;
  /** Short display label, `notion:xxxxxxxx`. */
  notionPageKey: string;
  summary: string;
  /** Markdown. */
  description: string;
  issueType: string;
  status: string;
  priority: string;
  assignee: string;
  reporter: string;
  labels: string;
  notionUrl: string;
  notionCreatedAt: string | null;
  notionUpdatedAt: string | null;
  syncedAt: string | null;
}

export async function getNotionStatus(projectId: string): Promise<NotionConnection> {
  return api<NotionConnection>(`/api/projects/${projectId}/notion/status`);
}

/** Empty when nothing has been shared with the TestPilot integration in Notion yet. */
export async function listNotionDatabases(projectId: string): Promise<NotionDatabase[]> {
  return api<NotionDatabase[]>(`/api/projects/${projectId}/notion/databases`);
}

export async function connectNotionDatabase(
  projectId: string,
  database: { databaseId: string; databaseName: string }
): Promise<void> {
  await api(`/api/projects/${projectId}/notion/databases`, { method: "POST", body: database });
}

export async function syncNotionPages(projectId: string): Promise<StartSyncResult> {
  return api<StartSyncResult>(`/api/projects/${projectId}/notion/sync`, {
    method: "POST",
    signal: AbortSignal.timeout(INTEGRATION_CALL_TIMEOUT_MS)
  });
}

export async function addNotionComment(projectId: string, pageId: string, comment: string): Promise<void> {
  await api(`/api/projects/${projectId}/notion/comment`, { method: "POST", body: { pageId, comment } });
}

export async function listNotionPages(
  projectId: string,
  params?: TicketListParams
): Promise<{ list: NotionPage[]; total: number }> {
  const query = ticketListParamsToSearch(params).toString();
  return api<{ list: NotionPage[]; total: number }>(
    `/api/projects/${projectId}/notion/pages${query ? `?${query}` : ""}`
  );
}

/** A live Notion search hit. Kept apart from IssueSearchResult: Notion is not a bug tracker, so it never feeds the bug pickers. */
export interface NotionSearchResult {
  provider: "NOTION";
  /** Short display label, `notion:xxxxxxxx`. */
  key: string;
  /** The full page id a test case links by. */
  pageId: string;
  summary: string;
  status: string;
  url: string;
}

export async function searchNotionPagesLive(projectId: string, search: string): Promise<{ list: NotionSearchResult[] }> {
  const sp = new URLSearchParams();
  if (search) sp.set("search", search);
  return api(`/api/projects/${projectId}/notion/search-pages?${sp.toString()}`);
}

// ── Requirements page: cross-source (Jira + Linear + Notion) aggregates ──

export interface TicketSourceStats {
  total: number;
  covered: number;
  uncovered: number;
  types: string[];
  statuses: string[];
}

export interface RequirementsSummary {
  all: TicketSourceStats;
  jira: TicketSourceStats;
  linear: TicketSourceStats;
  notion: TicketSourceStats;
  manual?: TicketSourceStats;
}

export interface ManualRequirementLinkedTestCase {
  id: string;
  externalId: string;
  title: string;
  status: string;
  priority: string;
}

export interface ManualRequirementItem {
  id: string;
  projectId: string;
  reqKey: string;
  title: string;
  description: string;
  module: string;
  sourceDoc: string;
  priority: string;
  status: string;
  createdAt: string;
  updatedAt: string;
  linkedTestCases: ManualRequirementLinkedTestCase[];
}

export async function listManualRequirements(
  projectId: string,
  params?: { search?: string; status?: string; priority?: string }
): Promise<{ list: ManualRequirementItem[] }> {
  const sp = new URLSearchParams();
  if (params?.search) sp.set("search", params.search);
  if (params?.status) sp.set("status", params.status);
  if (params?.priority) sp.set("priority", params.priority);
  const q = sp.toString();
  return api<{ list: ManualRequirementItem[] }>(
    `/api/projects/${projectId}/manual-requirements${q ? `?${q}` : ""}`
  );
}

export async function createManualRequirement(
  projectId: string,
  data: {
    reqKey?: string;
    title: string;
    description?: string;
    module?: string;
    sourceDoc?: string;
    priority?: string;
    status?: string;
  }
): Promise<{ requirement: ManualRequirementItem }> {
  return api<{ requirement: ManualRequirementItem }>(
    `/api/projects/${projectId}/manual-requirements`,
    { method: "POST", body: data }
  );
}

export async function updateManualRequirement(
  projectId: string,
  requirementId: string,
  data: Partial<{
    reqKey: string;
    title: string;
    description: string;
    module: string;
    sourceDoc: string;
    priority: string;
    status: string;
  }>
): Promise<{ requirement: ManualRequirementItem }> {
  return api<{ requirement: ManualRequirementItem }>(
    `/api/projects/${projectId}/manual-requirements/${requirementId}`,
    { method: "PUT", body: data }
  );
}

export async function deleteManualRequirement(projectId: string, requirementId: string): Promise<void> {
  await api(`/api/projects/${projectId}/manual-requirements/${requirementId}`, { method: "DELETE" });
}

export async function linkManualRequirementTestCases(
  projectId: string,
  requirementId: string,
  testcaseIds: string[]
): Promise<{ linked: number }> {
  return api<{ linked: number }>(
    `/api/projects/${projectId}/manual-requirements/${requirementId}/testcases`,
    { method: "POST", body: { testcaseIds } }
  );
}

export async function unlinkManualRequirementTestCase(
  projectId: string,
  requirementId: string,
  testcaseId: string
): Promise<void> {
  await api(`/api/projects/${projectId}/manual-requirements/${requirementId}/testcases/${testcaseId}`, {
    method: "DELETE",
  });
}

export async function getRequirementsSummary(projectId: string): Promise<RequirementsSummary> {
  return api<RequirementsSummary>(`/api/projects/${projectId}/tickets/summary`);
}

export interface AllSourcesTicket {
  id: string;
  source: "jira" | "linear" | "notion";
  key: string;
  /** What a test case links to: the issue key for Jira/Linear, the full page id for Notion (`key` is only its short label). */
  externalId: string;
  summary: string;
  description: string;
  issueType: string;
  status: string;
  priority: string;
  assignee: string;
  reporter: string;
  labels: string;
  url: string;
  createdAt: string | null;
  updatedAt: string | null;
  hasCoverage: boolean;
}

export async function listAllTickets(
  projectId: string,
  params?: TicketListParams
): Promise<{ list: AllSourcesTicket[]; total: number }> {
  const query = ticketListParamsToSearch(params).toString();
  return api<{ list: AllSourcesTicket[]; total: number }>(
    `/api/projects/${projectId}/tickets${query ? `?${query}` : ""}`
  );
}

// ── Knowledge Base ──


export interface TelegramEventsConfig {
  bugs: boolean;
  testRuns: boolean;
  comments: boolean;
  zyra: boolean;
  other: boolean;
}

export interface TelegramIntegrationStatus {
  connected: boolean;
  enabled: boolean;
  chatId: string | null;
  threadId: number | null;
  hasBotToken: boolean;
  maskedBotToken: string | null;
  events: TelegramEventsConfig;
  updatedAt: string | null;
}

export async function getTelegramIntegration(projectId: string): Promise<TelegramIntegrationStatus> {
  return api<TelegramIntegrationStatus>(`/api/projects/${projectId}/integrations/telegram`);
}

export async function saveTelegramIntegration(
  projectId: string,
  data: {
    botToken?: string;
    chatId: string;
    threadId?: number | null;
    enabled?: boolean;
    events?: Partial<TelegramEventsConfig>;
  }
): Promise<TelegramIntegrationStatus> {
  return api<TelegramIntegrationStatus>(`/api/projects/${projectId}/integrations/telegram`, {
    method: "PUT",
    body: data,
  });
}

export async function testTelegramIntegration(
  projectId: string,
  data?: {
    botToken?: string;
    chatId?: string;
    threadId?: number | null;
  }
): Promise<{ ok: boolean }> {
  return api<{ ok: boolean }>(`/api/projects/${projectId}/integrations/telegram/test`, {
    method: "POST",
    body: data ?? {},
  });
}

export async function disconnectTelegramIntegration(projectId: string): Promise<{ ok: boolean }> {
  return api<{ ok: boolean }>(`/api/projects/${projectId}/integrations/telegram`, {
    method: "DELETE",
  });
}

// ─── Test Case Automation Scripts (Playwright) ───────────────────────────────
