import { api } from "./client";

export interface TeamTimelineItem {
  id: string;
  requestNumber: string | null;
  title: string;
  requestType: string;
  picQa: string;
  projectId: string | null;
  projectName: string | null;
  workflowStage: string | null;
  status: string;
  startDate: string;
  endDate: string;
  endDateLabel: string;
  isOngoing: boolean;
  executedTotal: number;
  executedDone: number;
  progressPct: number;
}

export interface ProjectReleaseStatusItem {
  projectId: string;
  projectKey: string;
  projectName: string;
  requestNumber: string | null;
  requestType: string | null;
  picQa: string | null;
  workflowStage: string;
  workflowStageMode: "auto" | "manual";
  isReleased: boolean;
  executedTotal: number;
  executedDone: number;
  progressPct: number;
  updatedAt: string | null;
}

export interface TeamMemberWorkload {
  key: string;
  userId: string | null;
  name: string;
  email: string | null;
  workloadLevel: "ringan" | "normal" | "padat";
  activeCount: number;
  releasedCount: number;
  executedCount: number;
  bugsReportedCount: number;
  lastActivity: {
    action: string;
    entityType: string;
    entityName: string;
    projectName: string | null;
    at: string;
  } | null;
  activeItems: TeamTimelineItem[];
}

export interface TeamTimelineResponse {
  rangeDays: number;
  since: string;
  summary: {
    activeMembers: number;
    activeItems: number;
    releasedProjects: number;
    unreleasedProjects: number;
    totalProjects: number;
    totalExecuted: number;
    totalBugsReported: number;
  };
  members: TeamMemberWorkload[];
  timelineItems: TeamTimelineItem[];
  projectReleaseStatuses: ProjectReleaseStatusItem[];
}

export async function getTeamTimeline(params?: {
  days?: number;
  period?: string;
}): Promise<TeamTimelineResponse> {
  const qs = new URLSearchParams();
  if (params?.days) qs.set("days", String(params.days));
  if (params?.period) qs.set("period", params.period);
  const query = qs.toString();
  return api(`/api/team-timeline${query ? `?${query}` : ""}`);
}
