import { api } from "./api";

export interface EvalRunSummary {
  runId: string;
  status: "running" | "completed" | "failed";
  provider: string;
  model: string;
  promptVersionHashes: string[];
  datasetVersion: string;
  baselineReadinessStatus: "FINALIZED_BASELINE" | "INCOMPLETE";
  overallScorePercent: number | null;
  effectiveWeightSum: number;
  criticalHighDefectCount: number;
  startedAt: string;
  completedAt: string | null;
}

export interface EvalDimensionBreakdown {
  averageScore: number | null;
  applicableReviewCount: number;
  naStatus: boolean;
}

export interface EvalBehaviorRow {
  datasetId: string;
  behaviorId: string;
  epistemicStatus: string;
  severity: string;
  required: boolean;
  coverageStatus: string;
  linkedDraftIds: number[];
  sourceRefs: Array<{ ruleId?: string; sourceLabel: string; quote: string }>;
}

export interface EvalDefectRow {
  defectId: string;
  datasetId: string;
  requirementCategory: string;
  evaluationRunId: string;
  promptVersionHash: string;
  providerModel: string;
  category: string;
  severity: "CRITICAL" | "HIGH" | "MEDIUM" | "LOW";
  description: string;
  affectedBehaviorIds: string[];
  affectedDraftIds: number[];
  rootCauseLayer: string;
  rootCauseStatus: "CONFIRMED" | "SUSPECTED" | "UNKNOWN";
  evidenceReference: string;
}

export interface EvalRootCauseRevision {
  revisionNumber: number;
  previousLayer: string;
  previousStatus: string;
  previousEvidenceSummary: string;
  previousRationale: string;
  editedBy: string;
  editedAt: string;
}

export interface EvalRootCauseRecord {
  rootCauseId: string;
  evaluationRunId: string;
  datasetItemId: string;
  defectId: string;
  layer: string;
  status: "CONFIRMED" | "SUSPECTED" | "UNKNOWN";
  evidenceSummary: string;
  rationale: string;
  classifiedBy: string;
  classifiedAt: string;
  revisions: EvalRootCauseRevision[];
}

export interface EvalBaselineReport {
  reportGeneratedAt: string;
  evaluationRunId: string;
  datasetVersion: string;
  provider: string;
  model: string;
  promptVersionHashes: string[];
  evaluationConfig: {
    requestedCount: number;
    outputSchemaVersion: string;
    evaluatorVersion: string;
    contextMode: string;
    appVersion: string;
    gitCommitSha: string;
  };
  reviewCompleteness: {
    status: "complete" | "incomplete";
    baselineReadinessStatus: "FINALIZED_BASELINE" | "INCOMPLETE";
    totalDatasetItems: number;
    successfullyExecutedItems: number;
    itemsWithCompletedReviews: number;
    itemsAwaitingReview: number;
    itemsRequiringAdjudication: number;
    itemsWithCompletedAdjudication: number;
    reviewCompletenessPercent: number;
    missingReviewItemIds: string[];
    incompleteRunWarning: string | null;
  };
  overallQuality: {
    overallScorePercent: number | null;
    effectiveWeightSum: number;
    dimensionsIncluded: string[];
    excludedDimensions: string[];
    dimensionPercentages: Record<string, number | null>;
    nonEquivalenceDisclosure: string;
  };
  dimensionBreakdown: Record<string, EvalDimensionBreakdown>;
  requiredBehaviorCoverage: {
    totalRequiredBehaviors: number;
    covered: number;
    partiallyCovered: number;
    notCovered: number;
    uncertain: number;
    excludedAssumptionOrUnknown: number;
    coveragePercent: number | null;
    rows: EvalBehaviorRow[];
  };
  defectAnalysis: {
    countingIntegrity: {
      defectRecordCount: number;
      uniqueAffectedDraftCount: number;
      uniqueAffectedBehaviorCount: number;
      uniqueAffectedAttemptCount: number;
      uniqueAffectedDatasetItemCount: number;
      evaluationAttemptCount: number;
    };
    byCategory: Record<string, number>;
    bySeverity: Record<string, number>;
    byDatasetItem: Record<string, number>;
    byAffectedBehavior: Record<string, number>;
    byRequirementType: Record<string, number>;
    byPromptVersion: Record<string, number>;
    byProviderModel: Record<string, number>;
    records: EvalDefectRow[];
  };
  rootCauseAnalysis: {
    byLayer: Record<string, number>;
    byStatus: Record<string, number>;
    records: EvalRootCauseRecord[];
  };
  limitations: string[];
}

export interface EvalRunComparison {
  comparisonCreatedAt: string;
  comparedRunIds: [string, string];
  comparisonStatus: "COMPARABLE" | "PARTIALLY_COMPARABLE" | "NOT_COMPARABLE";
  comparabilityReasons: string[];
  baselineRunId: string;
  candidateRunId: string;
  comparability: {
    status: "COMPARABLE" | "PARTIALLY_COMPARABLE" | "NOT_COMPARABLE";
    restrictionReasons: string[];
    consistencyEquivalenceWarning: string | null;
  };
  deltas: {
    overallScoreDelta: number | null;
    dimensionScoreDeltas: Record<string, number | null>;
    requiredCoveragePercentDelta: number | null;
    defectCountDelta: number;
    uniqueAffectedItemDelta: number;
  };
  defectTrends: {
    trendEvaluationAllowed: boolean;
    trendWarning: string | null;
    newDefectCategories: string[];
    resolvedDefectCategories: string[];
    persistentDefectCategories: string[];
  };
}

export interface EvalArtifactsBundle {
  manifest: {
    evaluationRunId: string;
    datasetVersion: string;
    provider: string;
    model: string;
    repetitionCount: number;
    status: string;
    startedAt: string;
    completedAt: string | null;
    accounting: Record<string, unknown>;
  };
  attempts: Array<{
    datasetId: string;
    attemptNumber: number;
    timestamp: string;
    rawLlmOutput: string | null;
    rawLlmOutputMeta: { finishReason: string | null; providerRequestId: string | null };
    parsedOutput: { parseMode: string; salvagedCount: number; candidates: unknown[] };
    normalizedOutput: { drafts: Record<string, unknown>[]; fallbackFieldsByIndex: string[][] };
    validationResults: { structuralPassRate: number; validDraftCount: number; totalDrafts: number; draftErrors: unknown[] };
    executionMeta: { status: string; latencyMs: number; tokenUsage: { total: number } };
  }>;
}

export const ROOT_CAUSE_LAYERS = [
  "REQUIREMENT_UNDERSTANDING",
  "CONTEXT_RETRIEVAL",
  "CONTEXT_INTERPRETATION",
  "PROMPT_INSTRUCTION",
  "MODEL_REASONING",
  "OUTPUT_STRUCTURING",
  "NORMALIZATION",
  "VALIDATION",
  "UNKNOWN"
] as const;

export interface EvalDatasetSummary {
  datasetId: string;
  datasetVersion: string;
  title: string;
  category: string;
}

export function fetchEvalDatasets() {
  return api<{ datasets: EvalDatasetSummary[] }>("/api/admin/ai-eval/datasets");
}

export function triggerEvalRun(body: {
  provider: string;
  model: string;
  apiKey?: string;
  baseUrl?: string | null;
  datasetItemIds?: string[];
  repetitions?: number;
}) {
  return api<{
    runId: string;
    artifactCount: number;
    provider: string;
    model: string;
    repetitions: number;
  }>("/api/admin/ai-eval/runs", { method: "POST", body });
}

export function fetchEvalRuns() {
  return api<{ runIds: string[]; runs: EvalRunSummary[] }>("/api/admin/ai-eval/runs");
}

export function fetchEvalReport(runId: string) {
  return api<EvalBaselineReport>(`/api/admin/ai-eval/runs/${encodeURIComponent(runId)}/report`);
}

export function fetchEvalArtifacts(runId: string) {
  return api<EvalArtifactsBundle>(`/api/admin/ai-eval/runs/${encodeURIComponent(runId)}/artifacts`);
}

export function fetchEvalComparison(baselineRunId: string, candidateRunId: string) {
  return api<EvalRunComparison>(
    `/api/admin/ai-eval/compare?baseline=${encodeURIComponent(baselineRunId)}&candidate=${encodeURIComponent(candidateRunId)}`
  );
}

export function exportEvalReport(runId: string, format: "json" | "csv" | "markdown", compareTo?: string) {
  const qs = compareTo ? `?compareTo=${encodeURIComponent(compareTo)}` : "";
  return api<{ format: string; content?: string; files?: Record<string, string> }>(
    `/api/admin/ai-eval/runs/${encodeURIComponent(runId)}/export/${format}${qs}`
  );
}

export function classifyDefectRootCause(
  runId: string,
  datasetId: string,
  body: {
    defectId: string;
    layer: string;
    status: "CONFIRMED" | "SUSPECTED" | "UNKNOWN";
    evidenceSummary: string;
    rationale: string;
  }
) {
  return api<EvalRootCauseRecord>(
    `/api/admin/ai-eval/runs/${encodeURIComponent(runId)}/items/${encodeURIComponent(datasetId)}/root-causes`,
    { method: "POST", body }
  );
}
