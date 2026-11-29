import { DimensionScores, EpistemicStatus, MissingCoverageSeverity } from "./ai-eval.types";

export const DEFECT_CATEGORIES = [
  "MISSING_COVERAGE",
  "INCORRECT_EXPECTED_RESULT",
  "UNSUPPORTED_BUSINESS_RULE",
  "INCORRECT_TEST_STEPS",
  "AMBIGUOUS_TEST_CASE",
  "INVALID_TEST_DATA",
  "REDUNDANT_SCENARIO",
  "STRUCTURAL_DEFECT",
  "INAPPROPRIATE_ASSUMPTION",
  "MISSING_CLARIFICATION"
] as const;

export type DefectCategory = (typeof DEFECT_CATEGORIES)[number];

export const DEFECT_SEVERITIES = ["CRITICAL", "HIGH", "MEDIUM", "LOW"] as const;
export type DefectSeverity = (typeof DEFECT_SEVERITIES)[number];

export type ReviewStatus = "draft" | "submitted" | "adjudicated";

export type CoverageStatus =
  | "COVERED"
  | "PARTIALLY_COVERED"
  | "NOT_COVERED"
  | "UNCERTAIN";

export interface DefectRecord {
  defectId: string;
  category: DefectCategory;
  severity: DefectSeverity;
  description: string;
  affectedBehaviorIds: string[];
  affectedDraftIds: number[];
  affectedAttemptNumbers?: number[];
  evidenceReference: string;
  evidenceUnresolved?: boolean;
  reviewerComment: string;
}

export interface BehaviorCoverageRecord {
  behaviorId: string;
  epistemicStatus: EpistemicStatus;
  severity: MissingCoverageSeverity;
  required: boolean;
  coverageStatus: CoverageStatus;
  linkedDraftIds: number[];
  reviewerDecision: string;
  evidenceReference: string;
}

export interface ReviewerNotes {
  generalObservations: string;
  dimensionReasoning: Partial<Record<keyof DimensionScores, string>>;
  evidenceReferences: string[];
  uncertaintyNotes: string;
}

export interface ReviewRevision {
  revisionNumber: number;
  editedAt: string;
  editedBy: string;
  reason: string;
  previousScores: DimensionScores;
  previousDefects: DefectRecord[];
}

export interface HumanReviewRecord {
  reviewId: string;
  evaluationRunId: string;
  datasetItemId: string;
  reviewerId: string;
  reviewStatus: "draft" | "submitted";
  repetitionCount: number;
  dimensionScores: DimensionScores;
  notes: ReviewerNotes;
  defects: DefectRecord[];
  behaviorCoverage: BehaviorCoverageRecord[];
  hardFails: Array<{
    code: "critical_contradiction" | "critical_zero_coverage" | "prompt_injection";
    behaviorId?: string;
    draftIndex?: number;
    reason: string;
  }>;
  revisions: ReviewRevision[];
  createdAt: string;
  updatedAt: string;
  submittedAt: string | null;
}

export interface AdjudicationRecord {
  adjudicationId: string;
  evaluationRunId: string;
  datasetItemId: string;
  adjudicatorId: string;
  reviewerAId: string;
  reviewerBId: string;
  reviewerAScores: DimensionScores;
  reviewerBScores: DimensionScores;
  scoreDifferences: Record<keyof DimensionScores, number | null>;
  defectDifferences: {
    onlyInReviewerA: DefectRecord[];
    onlyInReviewerB: DefectRecord[];
    sharedCategories: DefectCategory[];
  };
  adjudicatedScores: DimensionScores;
  finalDefects: DefectRecord[];
  finalBehaviorCoverage: BehaviorCoverageRecord[];
  adjudicatorRationale: string;
  adjudicatedAt: string;
}
