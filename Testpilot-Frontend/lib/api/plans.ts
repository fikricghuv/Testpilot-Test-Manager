import { api } from "./client";

export async function listPlans(projectId: string): Promise<PlanListItem[]> {
  return api(`/api/projects/${projectId}/plans`);
}

export async function getPlan(planId: string): Promise<Record<string, unknown>> {
  return api(`/api/plans/${planId}`);
}

export async function createPlan(projectId: string, data: { name: string; description?: string; targetRelease?: string; startDate?: string; dueDate?: string | null; qaPlan?: Record<string, unknown> | null }): Promise<{ id: string }> {
  return api(`/api/projects/${projectId}/plans`, { method: "POST", body: data });
}

// dueDate: a day sets it, null clears it, omitted leaves it. startDate cannot be cleared.
export async function updatePlan(planId: string, data: { name?: string; description?: string; targetRelease?: string; startDate?: string; dueDate?: string | null; qaPlan?: Record<string, unknown> | null }): Promise<void> {
  await api(`/api/plans/${planId}`, { method: "PATCH", body: data });
}

export async function deletePlan(planId: string): Promise<void> {
  await api(`/api/plans/${planId}`, { method: "DELETE" });
}

export interface PlanItem {
  id: string;
  suiteId: string | null;
  testcaseId: string | null;
  position: number;
  tcExternalId: string | null;
  tcTitle: string | null;
  tcPriority: string | null;
  suiteName: string | null;
  lastStatus: string | null;
}

export async function listPlanItems(planId: string): Promise<PlanItem[]> {
  return api(`/api/plans/${planId}/items`);
}

export async function addPlanItem(planId: string, data: { suiteId?: string; testcaseId?: string; position?: number }): Promise<void> {
  await api(`/api/plans/${planId}/items`, { method: "POST", body: data });
}

export async function removePlanItem(planId: string, itemId: string): Promise<void> {
  await api(`/api/plans/${planId}/items/${itemId}`, { method: "DELETE" });
}

// Plan Runs & Progress
export interface PlanRunItem {
  id: string;
  externalId: string;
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
}

export interface PlanProgress {
  runCount: number;
  totalCases: number;
  passed: number;
  failed: number;
  blocked: number;
  skipped: number;
  untested: number;
  executed: number;
  /** Passed / (Passed + Failed + Blocked); null when nothing has a settled verdict yet. */
  passRate: number | null;
  /** (Passed + Failed + Blocked + Skipped) / totalCases. */
  completionPercent: number;
}

export interface PlanListItem {
  id: string;
  externalId: string;
  name: string;
  description: string;
  targetRelease: string;
  ownerId: string | null;
  createdAt: string;
  caseCount: number;
  runCount: number;
  passed: number;
  failed: number;
  blocked: number;
  skipped: number;
  lastRunAt: string | null;
  /** Planned start / due calendar days ("YYYY-MM-DD"). Null on items created before dates existed; dueDate null = no due date. */
  startDate?: string | null;
  dueDate?: string | null;
  /** Where the due date stands in the workspace's timezone; null when there is none or the item is finished. */
  dueState?: "due_soon" | "due_today" | "overdue" | null;
  isOverdue?: boolean;
}

export async function listPlanRuns(planId: string): Promise<PlanRunItem[]> {
  return api(`/api/plans/${planId}/runs`);
}

export async function getPlanProgress(planId: string): Promise<PlanProgress> {
  return api(`/api/plans/${planId}/progress`);
}

export async function associateRunWithPlan(cycleId: string, planId: string): Promise<void> {
  await api(`/api/cycles/${cycleId}`, { method: "PATCH", body: { planId } });
}

export async function dissociateRunFromPlan(cycleId: string): Promise<void> {
  await api(`/api/cycles/${cycleId}`, { method: "PATCH", body: { clearPlan: true } });
}

// Test Runs (Cycles)
