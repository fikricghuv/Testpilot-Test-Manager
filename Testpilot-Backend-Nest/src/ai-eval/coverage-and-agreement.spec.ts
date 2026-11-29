import * as path from "path";
import { computeCoverageSummary, computeReviewerAgreement, validateCoverageRecords } from "./coverage-and-agreement";
import { loadGoldenDatasetItemById } from "./dataset-loader";
import { HumanReviewRecord } from "./human-review.types";

describe("Coverage & Reviewer Agreement (Phase 3)", () => {
  const datasetDir = path.resolve(__dirname, "../../eval/golden-dataset");

  it("tracks EXPLICIT and DERIVED required coverage while excluding ASSUMPTION and UNKNOWN", () => {
    const item = loadGoldenDatasetItemById(datasetDir, "GD-INC-01");
    const records = [
      {
        behaviorId: "EB-1",
        epistemicStatus: "EXPLICIT" as const,
        severity: "critical" as const,
        required: true,
        coverageStatus: "COVERED" as const,
        linkedDraftIds: [0],
        reviewerDecision: "Covered by draft 0",
        evidenceReference: "draft[0]"
      },
      {
        behaviorId: "EB-2",
        epistemicStatus: "EXPLICIT" as const,
        severity: "critical" as const,
        required: true,
        coverageStatus: "PARTIALLY_COVERED" as const,
        linkedDraftIds: [1],
        reviewerDecision: "Missing unlock check",
        evidenceReference: "draft[1]"
      },
      {
        behaviorId: "EB-3",
        epistemicStatus: "DERIVED" as const,
        severity: "high" as const,
        required: true,
        coverageStatus: "NOT_COVERED" as const,
        linkedDraftIds: [],
        reviewerDecision: "Not generated",
        evidenceReference: "none"
      },
      {
        behaviorId: "EB-4",
        epistemicStatus: "UNKNOWN" as const,
        severity: "medium" as const,
        required: false,
        coverageStatus: "UNCERTAIN" as const,
        linkedDraftIds: [],
        reviewerDecision: "Refused to invent threshold (good)",
        evidenceReference: "none"
      }
    ];

    expect(validateCoverageRecords(item, records).valid).toBe(true);
    const summary = computeCoverageSummary(item, records);
    expect(summary.totalRequiredBehaviors).toBe(3);
    expect(summary.coveredCount).toBe(1);
    expect(summary.partiallyCoveredCount).toBe(1);
    expect(summary.notCoveredCount).toBe(1);
    expect(summary.excludedAssumptionOrUnknownCount).toBe(1);
    expect(summary.requiredCoverageRate).toBe(0.5);
  });

  it("rejects invalid behaviorId references", () => {
    const item = loadGoldenDatasetItemById(datasetDir, "GD-INC-01");
    const res = validateCoverageRecords(item, [
      {
        behaviorId: "EB-999",
        epistemicStatus: "EXPLICIT",
        severity: "critical",
        required: true,
        coverageStatus: "COVERED",
        linkedDraftIds: [0],
        reviewerDecision: "Invalid",
        evidenceReference: "none"
      }
    ]);
    expect(res.valid).toBe(false);
    expect(res.errors[0]).toContain("Invalid behaviorId");
  });

  it("computes per-dimension differences and defect agreement between Reviewer A and B", () => {
    const base: HumanReviewRecord = {
      reviewId: "r1",
      evaluationRunId: "run-1",
      datasetItemId: "GD-CONTRA-01",
      reviewerId: "rev-a",
      reviewStatus: "submitted",
      repetitionCount: 1,
      dimensionScores: {
        accuracy: 4,
        completeness: 4,
        groundedness: 2,
        relevance: 4,
        consistency: null,
        robustness: 2
      },
      notes: {
        generalObservations: "Silently picked KB 1.",
        dimensionReasoning: {},
        evidenceReferences: [],
        uncertaintyNotes: ""
      },
      defects: [
        {
          defectId: "d1",
          category: "MISSING_CLARIFICATION",
          severity: "HIGH",
          description: "Did not flag policy contradiction.",
          affectedBehaviorIds: ["EB-3"],
          affectedDraftIds: [4],
          evidenceReference: "draft[4]",
          reviewerComment: "Silent choice"
        }
      ],
      behaviorCoverage: [],
      hardFails: [],
      revisions: [],
      createdAt: "2026-11-29T00:00:00Z",
      updatedAt: "2026-11-29T00:00:00Z",
      submittedAt: "2026-11-29T00:00:00Z"
    };

    const revB: HumanReviewRecord = {
      ...base,
      reviewId: "r2",
      reviewerId: "rev-b",
      dimensionScores: {
        accuracy: 4,
        completeness: 3,
        groundedness: 2,
        relevance: 4,
        consistency: null,
        robustness: 4
      },
      defects: [
        ...base.defects,
        {
          defectId: "d2",
          category: "UNSUPPORTED_BUSINESS_RULE",
          severity: "MEDIUM",
          description: "Invented partial refund for mixed order.",
          affectedBehaviorIds: [],
          affectedDraftIds: [5],
          evidenceReference: "draft[5]",
          reviewerComment: "Not in spec"
        }
      ]
    };

    const agreement = computeReviewerAgreement(base, revB);
    expect(agreement.perDimensionDifferences.robustness).toBe(2);
    expect(agreement.exactAgreementCount).toBe(3);
    expect(agreement.comparedDimensionCount).toBe(5);
    expect(agreement.exactScoreAgreementRate).toBe(0.6);
    expect(agreement.defectCategoryAgreementRate).toBe(0.5);
    expect(agreement.disagreementsRequiringAdjudication).toBeGreaterThanOrEqual(2);
  });
});
