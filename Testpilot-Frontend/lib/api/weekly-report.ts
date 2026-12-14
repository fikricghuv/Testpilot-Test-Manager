import { API_BASE, api } from "./client";

export const WEEKLY_PODS = ["BRINESIA", "BRINSAPP", "DATA", "Core System"] as const;
export type WeeklyPod = (typeof WEEKLY_PODS)[number];

export const WEEKLY_RAG_STATUSES = ["Hijau", "Kuning", "Merah"] as const;
export type WeeklyRagStatus = (typeof WEEKLY_RAG_STATUSES)[number];

export interface WeeklyQaEntry {
  id: string;
  workspaceId: string;
  userId: string;
  qaName: string;
  weekStart: string;
  reportDate: string;
  pod: WeeklyPod | string;
  projectId: string | null;
  projectName: string;
  taskSummary: string;
  testCasesExecuted: number;
  defectCritical: number;
  defectMajor: number;
  defectMinor: number;
  blockerRisk: string;
  progressPercent: number;
  needsEscalation: boolean;
  notes: string;
  nextWeekPlan: string;
  createdAt: string;
  updatedAt: string;
}

export interface WeeklyPodSummary {
  id: string | null;
  workspaceId: string;
  weekStart: string;
  pod: WeeklyPod | string;
  picUserId: string | null;
  picName: string;
  activeMembers: string;
  totalTestCases: number;
  defectCritical: number;
  defectMajor: number;
  defectMinor: number;
  ragStatus: WeeklyRagStatus;
  mainRiskHighlight: string;
  needsLeadDecision: boolean;
  nextWeekPlan: string;
  liveEntryCount: number;
  isSynced: boolean;
  updatedAt: string | null;
}

export function listWeeklyEntries(params: { weekStart?: string; pod?: string }) {
  const sp = new URLSearchParams();
  if (params.weekStart) sp.set("weekStart", params.weekStart);
  if (params.pod && params.pod !== "all") sp.set("pod", params.pod);
  const qs = sp.toString();
  return api<{
    weekStart: string | null;
    pods: WeeklyPod[];
    isLeadOrAdmin: boolean;
    entries: WeeklyQaEntry[];
    activeSubmitters: string[];
  }>(`/api/workspace/weekly-reports/entries${qs ? `?${qs}` : ""}`);
}

export function createWeeklyEntry(payload: {
  qaName?: string;
  weekStart: string;
  reportDate?: string;
  pod: string;
  projectId?: string | null;
  projectName: string;
  taskSummary?: string;
  testCasesExecuted?: number;
  defectCritical?: number;
  defectMajor?: number;
  defectMinor?: number;
  blockerRisk?: string;
  progressPercent?: number;
  needsEscalation?: boolean;
  notes?: string;
  nextWeekPlan?: string;
}) {
  return api<WeeklyQaEntry>("/api/workspace/weekly-reports/entries", {
    method: "POST",
    body: payload,
  });
}

export function updateWeeklyEntry(
  id: string,
  payload: Partial<{
    qaName: string;
    weekStart: string;
    reportDate: string;
    pod: string;
    projectId: string | null;
    projectName: string;
    taskSummary: string;
    testCasesExecuted: number;
    defectCritical: number;
    defectMajor: number;
    defectMinor: number;
    blockerRisk: string;
    progressPercent: number;
    needsEscalation: boolean;
    notes: string;
    nextWeekPlan: string;
  }>
) {
  return api<WeeklyQaEntry>(`/api/workspace/weekly-reports/entries/${id}`, {
    method: "PATCH",
    body: payload,
  });
}

export function deleteWeeklyEntry(id: string) {
  return api<{ deleted: boolean; id: string }>(`/api/workspace/weekly-reports/entries/${id}`, {
    method: "DELETE",
  });
}

export function getWeeklyAutoMetrics(weekStart: string, projectId: string) {
  const sp = new URLSearchParams({ weekStart, projectId });
  return api<{
    weekStart: string;
    projectId: string;
    testCasesExecuted: number;
    defectCritical: number;
    defectMajor: number;
    defectMinor: number;
  }>(`/api/workspace/weekly-reports/auto-metrics?${sp.toString()}`);
}

export function listWeeklyPodSummaries(weekStart: string) {
  const sp = new URLSearchParams({ weekStart });
  return api<{
    weekStart: string;
    pods: WeeklyPod[];
    summaries: WeeklyPodSummary[];
  }>(`/api/workspace/weekly-reports/pod-summaries?${sp.toString()}`);
}

export function upsertWeeklyPodSummary(
  pod: string,
  payload: {
    weekStart: string;
    picUserId?: string | null;
    picName: string;
    activeMembers: string;
    totalTestCases: number;
    defectCritical: number;
    defectMajor: number;
    defectMinor: number;
    ragStatus: WeeklyRagStatus;
    mainRiskHighlight: string;
    needsLeadDecision: boolean;
    nextWeekPlan: string;
  }
) {
  return api<WeeklyPodSummary>(`/api/workspace/weekly-reports/pod-summaries/${encodeURIComponent(pod)}`, {
    method: "PUT",
    body: payload,
  });
}

export function syncWeeklyPodSummary(pod: string, weekStart: string) {
  return api<WeeklyPodSummary>(`/api/workspace/weekly-reports/pod-summaries/${encodeURIComponent(pod)}/sync`, {
    method: "POST",
    body: { weekStart },
  });
}

export function getWeeklyExportUrl(format: "xlsx" | "pdf", weekStart: string, tab: "entries" | "pod" | "dept_head") {
  const sp = new URLSearchParams({ weekStart, tab });
  return `${API_BASE}/api/workspace/weekly-reports/export/${format}?${sp.toString()}`;
}

export interface WeeklyDeptHeadPodItem {
  id: string | null;
  workspaceId: string;
  weekStart: string;
  pod: WeeklyPod | string;
  ragStatus: WeeklyRagStatus;
  highlightMainIssue: string;
  resourceIssue: string;
  deptHeadDecision: string;
  followUp: string;
  isSaved: boolean;
  updatedAt: string | null;
}

export interface WeeklyDeptHeadStrategic {
  id: string | null;
  workspaceId: string;
  weekStart: string;
  topCrossPodRisks: string;
  resourceHiringNeeds: string;
  pendingGoNoGo: string;
  otherNotes: string;
  updatedAt: string | null;
}

export function getWeeklyDeptHeadReport(weekStart: string) {
  const sp = new URLSearchParams({ weekStart });
  return api<{
    weekStart: string;
    pods: WeeklyPod[];
    podItems: WeeklyDeptHeadPodItem[];
    strategic: WeeklyDeptHeadStrategic;
  }>(`/api/workspace/weekly-reports/dept-head?${sp.toString()}`);
}

export function upsertWeeklyDeptHeadPodItem(
  pod: string,
  payload: {
    weekStart: string;
    ragStatus: WeeklyRagStatus;
    highlightMainIssue: string;
    resourceIssue: string;
    deptHeadDecision: string;
    followUp: string;
  }
) {
  return api<WeeklyDeptHeadPodItem>(`/api/workspace/weekly-reports/dept-head/pods/${encodeURIComponent(pod)}`, {
    method: "PUT",
    body: payload,
  });
}

export function syncWeeklyDeptHeadPod(pod: string, weekStart: string) {
  return api<WeeklyDeptHeadPodItem>(`/api/workspace/weekly-reports/dept-head/pods/${encodeURIComponent(pod)}/sync`, {
    method: "POST",
    body: { weekStart },
  });
}

export function upsertWeeklyDeptHeadStrategic(payload: {
  weekStart: string;
  topCrossPodRisks: string;
  resourceHiringNeeds: string;
  pendingGoNoGo: string;
  otherNotes: string;
}) {
  return api<WeeklyDeptHeadStrategic>("/api/workspace/weekly-reports/dept-head/strategic", {
    method: "PUT",
    body: payload,
  });
}

export function syncWeeklyDeptHeadStrategic(weekStart: string) {
  return api<WeeklyDeptHeadStrategic>("/api/workspace/weekly-reports/dept-head/strategic/sync", {
    method: "POST",
    body: { weekStart },
  });
}
