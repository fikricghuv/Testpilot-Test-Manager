import { API_BASE, api } from "./client";

export type ProjectType = "testpilot";
export type ProjectWorkflowStage =
  | "requirements"
  | "test_design"
  | "testing"
  | "waiting_uat"
  | "uat"
  | "tabletop"
  | "komite_deployment"
  | "release_readiness"
  | "released"
  | "on_hold";
export type ProjectWorkflowStageMode = "auto" | "manual";

/** `color`/`glyph` null means "not overridden" — the card falls back to the generated placeholder. */
export interface ProjectIcon {
  color: string | null;
  glyph: string | null;
}

export interface ProjectSummary {
  id: string;
  key: string;
  name: string;
  description: string;
  projectType: ProjectType;
  role: string;
  createdAt: string;
  icon: ProjectIcon | null;
  enableRequirements?: boolean;
  enableTestCases?: boolean;
  enableTestPlans?: boolean;
  enableTestRuns?: boolean;
  enableReports?: boolean;
  enableKnowledgeBase?: boolean;
  enableAgents?: boolean;
  enablePerformance?: boolean;
  enableAiEval?: boolean;
  enableDataValidation?: boolean;
  workflowStage?: ProjectWorkflowStage;
  workflowStageMode?: ProjectWorkflowStageMode;
  workflowStageNote?: string;
  workflowStageUpdatedAt?: string | null;
}

export async function listProjects(): Promise<ProjectSummary[]> {
  return api<ProjectSummary[]>("/api/projects");
}

// Raw columns from the `notifications` table (see migrations/V6_notifications.sql) — the backend
// route returns rows as-is, unlike the camelCase DTOs above.
export interface AppNotification {
  id: string;
  type: string;
  title: string;
  body: string | null;
  link_entity_type: string | null;
  link_entity_id: string | null;
  read_at: string | null;
  created_at: string;
}

export async function listNotifications(): Promise<AppNotification[]> {
  return api<AppNotification[]>("/api/notifications");
}

export async function markAllNotificationsRead(): Promise<void> {
  await api<unknown>("/api/notifications/read-all", { method: "POST" });
}

export async function markNotificationRead(id: string): Promise<void> {
  return api<void>(`/api/notifications/${id}/read`, { method: "POST" });
}

/**
 * Every projects-list card's stats in one response, replacing the five per-project calls the
 * screen used to fan out (test cases, suites, activity, members, runs). See
 * LegacyService.projectsOverview for why the fan-out had to go.
 */
export interface ProjectOverview extends ProjectSummary {
  testCaseCount: number;
  suiteCount: number;
  teamMembers: { userId: string; name: string }[];
  lastActivityAt: string | null;
  status: "setup_required" | "configured" | "active";
  runCounts: { passed: number; failed: number; blocked: number; skipped: number; total: number } | null;
  /** Passed / (Passed + Failed + Blocked); null when nothing has a settled verdict yet. */
  currentPassRate: number | null;
}

export async function listProjectsOverview(): Promise<ProjectOverview[]> {
  return api<ProjectOverview[]>("/api/projects/overview");
}

export interface CreateProjectResponse {
  id: string;
  key: string;
  name: string;
  projectType: ProjectType;
  createdAt: string;
}

export async function createProject(data: {
  key?: string;
  name: string;
  description?: string;
  projectType?: ProjectType;
  icon?: { color?: string | null; glyph?: string | null } | null;
  enableRequirements?: boolean;
  enableTestCases?: boolean;
  enableTestPlans?: boolean;
  enableTestRuns?: boolean;
  enableReports?: boolean;
  enableKnowledgeBase?: boolean;
  enableAgents?: boolean;
  enablePerformance?: boolean;
  enableAiEval?: boolean;
  enableDataValidation?: boolean;
  workflowStage?: ProjectWorkflowStage;
  workflowStageMode?: ProjectWorkflowStageMode;
  workflowStageNote?: string;
  workflowStageUpdatedAt?: string | null;
}): Promise<CreateProjectResponse> {
  return api<CreateProjectResponse>("/api/projects", { method: "POST", body: data });
}

export async function getProject(id: string): Promise<Record<string, unknown>> {
  return api<Record<string, unknown>>(`/api/projects/${id}`);
}

export async function updateProject(
  id: string,
  data: {
    name?: string;
    description?: string;
    settings?: string;
    icon?: { color?: string | null; glyph?: string | null } | null;
    workflowStage?: ProjectWorkflowStage | "auto" | null;
    workflowStageNote?: string;
  }
): Promise<void> {
  await api(`/api/projects/${id}`, { method: "PATCH", body: data });
}


export async function deleteProject(id: string): Promise<void> {
  await api(`/api/projects/${id}`, { method: "DELETE" });
}

export interface TestEnvironmentSetting {
  name: string;
  url: string;
}

/**
 * The environments configured under project settings -> Test Environments, ready for a dropdown.
 *
 * `project.settings` arrives as a parsed object (jsonb column) from GET /api/projects/:id, but a
 * JSON string is still tolerated. A parser that accepted only strings left the runs and test-plan
 * dropdowns permanently empty. Entries missing a name or URL, and repeated names, are dropped.
 */
export function getTestRunEnvironments(settings: unknown): TestEnvironmentSetting[] {
  let parsed: unknown = settings;
  if (typeof settings === "string") {
    try {
      parsed = JSON.parse(settings);
    } catch {
      return [];
    }
  }
  const raw = (parsed as { testRunEnvironments?: unknown } | null)?.testRunEnvironments;
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: TestEnvironmentSetting[] = [];
  for (const item of raw) {
    const candidate = (item ?? {}) as { name?: unknown; url?: unknown };
    const name = typeof candidate.name === "string" ? candidate.name.trim() : "";
    const url = typeof candidate.url === "string" ? candidate.url.trim() : "";
    if (!name || !url || seen.has(name)) continue;
    seen.add(name);
    out.push({ name, url });
  }
  return out;
}


export async function listProjectMembers(projectId: string): Promise<{ userId: string; email: string; name: string; role: string; joinedAt: string }[]> {
  return api(`/api/projects/${projectId}/members`);
}

export async function addProjectMember(projectId: string, data: { userId: string; role: string }): Promise<void> {
  await api(`/api/projects/${projectId}/members`, { method: "POST", body: data });
}

export async function removeProjectMember(projectId: string, userId: string): Promise<void> {
  await api(`/api/projects/${projectId}/members/${userId}`, { method: "DELETE" });
}

export interface ApiToken {
  id: string;
  name: string;
  scopes: string[];
  tokenPrefix: string;
  lastUsedAt: string | null;
  createdAt: string;
  /** Null only for a token that predates expiry; new tokens always carry one. */
  expiresAt: string | null;
}
export interface ApiTokenWithSecret extends ApiToken {
  token: string;
}

export async function listApiKeys(projectId: string): Promise<ApiToken[]> {
  return api<ApiToken[]>(`/api/projects/${projectId}/apikeys`);
}

export async function createApiKey(
  projectId: string,
  data: { name: string; scopes?: string[]; expiresInDays?: number }
): Promise<ApiTokenWithSecret> {
  return api<ApiTokenWithSecret>(`/api/projects/${projectId}/apikeys`, { method: "POST", body: data });
}

export async function revokeApiKey(projectId: string, keyId: string): Promise<void> {
  await api(`/api/projects/${projectId}/apikeys/${keyId}`, { method: "DELETE" });
}

export function getMcpUrl(projectId: string): string {
  return `${API_BASE}/api/projects/${projectId}/mcp`;
}

// Suites

/** Sentinel `suiteId` filter value meaning "test cases with no suite assigned". Matches the backend's UNASSIGNED_SUITE_ID. */
