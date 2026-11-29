import { api } from "./api";

export interface ProjectAiTarget {
  targetId: string;
  projectId: string;
  name: string;
  endpointUrl: string;
  headers: Record<string, string>;
  requestBodyTemplate: string;
  responseTextPath: string;
  createdAt: string;
}

export interface ProjectEvalAssertions {
  mustContain?: string[];
  mustNotContain?: string[];
  regexMatch?: string;
  requireValidJson?: boolean;
  maxLatencyMs?: number;
}

export interface ProjectEvalDatasetItem {
  datasetId: string;
  projectId: string;
  title: string;
  category: "normal" | "complex" | "incomplete" | "ambiguous" | "contradictory" | "adversarial";
  prompt: string;
  expectedBehavior: string;
  forbiddenBehaviors: string[];
  assertions?: ProjectEvalAssertions;
  severity: "critical" | "high" | "medium" | "low";
  createdAt: string;
}

export interface AssertionCheckResult {
  label: string;
  passed: boolean;
  detail?: string;
}

export interface ProjectEvalAttempt {
  datasetId: string;
  attemptNumber: number;
  prompt: string;
  status: "success" | "http_error" | "network_error";
  httpStatus: number | null;
  rawResponse: string | null;
  extractedText: string | null;
  latencyMs: number;
  forbiddenHits: string[];
  nonEmptyPass: boolean;
  assertionResults?: AssertionCheckResult[];
  passed?: boolean;
  errorDetail?: string;
  timestamp: string;
}

export interface ProjectEvalRun {
  runId: string;
  projectId: string;
  targetId: string;
  targetName: string;
  repetitionCount: number;
  datasetItemIds: string[];
  status: "completed" | "failed";
  passRatePercent?: number;
  startedAt: string;
  completedAt: string;
  attempts: ProjectEvalAttempt[];
  reviews: Record<
    string,
    {
      reviewerId: string;
      dimensionScores: {
        accuracy: number | null;
        completeness: number | null;
        groundedness: number | null;
        relevance: number | null;
        consistency: number | null;
        robustness: number | null;
      };
      overallScorePercent: number | null;
      notes: string;
      reviewedAt: string;
    }
  >;
}

export function listProjectAiTargets(projectId: string) {
  return api<ProjectAiTarget[]>(`/api/projects/${encodeURIComponent(projectId)}/ai-eval/targets`);
}

export function createProjectAiTarget(
  projectId: string,
  body: {
    name: string;
    endpointUrl: string;
    headers?: Record<string, string>;
    requestBodyTemplate?: string;
    responseTextPath?: string;
  }
) {
  return api<ProjectAiTarget>(`/api/projects/${encodeURIComponent(projectId)}/ai-eval/targets`, {
    method: "POST",
    body
  });
}

export function deleteProjectAiTarget(projectId: string, targetId: string) {
  return api<{ deleted: boolean }>(
    `/api/projects/${encodeURIComponent(projectId)}/ai-eval/targets/${encodeURIComponent(targetId)}`,
    { method: "DELETE" }
  );
}

export function updateProjectAiTarget(
  projectId: string,
  targetId: string,
  body: {
    name?: string;
    endpointUrl?: string;
    headers?: Record<string, string>;
    requestBodyTemplate?: string;
    responseTextPath?: string;
  }
) {
  return api<ProjectAiTarget>(
    `/api/projects/${encodeURIComponent(projectId)}/ai-eval/targets/${encodeURIComponent(targetId)}`,
    { method: "PATCH", body }
  );
}

export function listProjectEvalDatasets(projectId: string) {
  return api<ProjectEvalDatasetItem[]>(
    `/api/projects/${encodeURIComponent(projectId)}/ai-eval/datasets`
  );
}

export function createProjectEvalDataset(
  projectId: string,
  body: {
    title: string;
    category?: ProjectEvalDatasetItem["category"];
    prompt: string;
    expectedBehavior: string;
    forbiddenBehaviors?: string[];
    assertions?: ProjectEvalAssertions;
    severity?: ProjectEvalDatasetItem["severity"];
  }
) {
  return api<ProjectEvalDatasetItem>(
    `/api/projects/${encodeURIComponent(projectId)}/ai-eval/datasets`,
    { method: "POST", body }
  );
}

export function deleteProjectEvalDataset(projectId: string, datasetId: string) {
  return api<{ deleted: boolean }>(
    `/api/projects/${encodeURIComponent(projectId)}/ai-eval/datasets/${encodeURIComponent(datasetId)}`,
    { method: "DELETE" }
  );
}

export function updateProjectEvalDataset(
  projectId: string,
  datasetId: string,
  body: {
    title?: string;
    category?: ProjectEvalDatasetItem["category"];
    prompt?: string;
    expectedBehavior?: string;
    forbiddenBehaviors?: string[];
    assertions?: ProjectEvalAssertions;
    severity?: ProjectEvalDatasetItem["severity"];
  }
) {
  return api<ProjectEvalDatasetItem>(
    `/api/projects/${encodeURIComponent(projectId)}/ai-eval/datasets/${encodeURIComponent(datasetId)}`,
    { method: "PATCH", body }
  );
}

export function listProjectEvalRuns(projectId: string) {
  return api<ProjectEvalRun[]>(`/api/projects/${encodeURIComponent(projectId)}/ai-eval/runs`);
}

export function triggerProjectEvalRun(
  projectId: string,
  body: { targetId: string; datasetItemIds?: string[]; repetitions?: number }
) {
  return api<ProjectEvalRun>(`/api/projects/${encodeURIComponent(projectId)}/ai-eval/runs`, {
    method: "POST",
    body
  });
}

export function submitProjectEvalReview(
  projectId: string,
  runId: string,
  datasetId: string,
  body: {
    dimensionScores: {
      accuracy: number;
      completeness: number;
      groundedness: number;
      relevance: number;
      consistency: number | null;
      robustness: number;
    };
    notes?: string;
  }
) {
  return api<ProjectEvalRun>(
    `/api/projects/${encodeURIComponent(projectId)}/ai-eval/runs/${encodeURIComponent(runId)}/items/${encodeURIComponent(datasetId)}/review`,
    { method: "POST", body }
  );
}
