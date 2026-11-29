import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { BaselineReportService } from "./baseline-report.service";
import { HumanReviewService } from "./human-review.service";
import { RootCauseService } from "./root-cause.service";

describe("BaselineReportService (Phase 4)", () => {
  const datasetDir = path.resolve(__dirname, "../../eval/golden-dataset");
  const reviewSvc = new HumanReviewService();
  const rcSvc = new RootCauseService();
  const reportSvc = new BaselineReportService(rcSvc);

  function seedRun(params: {
    runsDir: string;
    runId: string;
    datasetIds: string[];
    repetitionCount: number;
    promptHash: string;
    datasetVersion?: string;
  }) {
    const runDir = path.join(params.runsDir, params.runId);
    fs.mkdirSync(runDir, { recursive: true });
    const artifactsMeta = [];

    for (const dsId of params.datasetIds) {
      const relPath = path.join("items", dsId, "attempt-001.json");
      const full = path.join(runDir, relPath);
      fs.mkdirSync(path.dirname(full), { recursive: true });
      fs.writeFileSync(
        full,
        JSON.stringify({
          artifactSchemaVersion: "1.0.0",
          runId: params.runId,
          datasetId: dsId,
          datasetVersion: params.datasetVersion || "1.0.0",
          datasetCategory: "incomplete",
          attemptNumber: 1,
          timestamp: "2026-11-29T10:00:00Z",
          reproducibility: {
            provider: "deepseek",
            model: "deepseek-chat",
            modelConfig: {},
            promptVersionHash: params.promptHash,
            contextHash: "sha256:ctx",
            outputSchemaVersion: "zyra-draft-v1",
            evaluatorVersion: "phase-2-1.0.0",
            appVersion: "0.1.0",
            gitCommitSha: "abc"
          },
          rawInput: { story: "s", acceptanceCriteria: "", contextSources: [] },
          retrievedContextSnapshot: [],
          retrievalMetadata: {
            mode: "pinned_dataset_context",
            knowledgeConfidence: "none",
            sourceCount: 0,
            contextOrdering: []
          },
          rawLlmOutput: "{}",
          rawLlmOutputMeta: { finishReason: "stop", providerRequestId: "r1" },
          parsedOutput: { parseMode: "strict", salvagedCount: 0, candidates: [] },
          normalizedOutput: { drafts: [], fallbackFieldsByIndex: [] },
          validationResults: {
            structuralPassRate: 1,
            totalDrafts: 1,
            validDraftCount: 1,
            invalidDraftIndices: [],
            draftErrors: [],
            warnings: [],
            intraBatchDuplicateCandidates: []
          },
          executionMeta: {
            status: "success",
            finalAttemptStatus: "success",
            failureLayer: null,
            infrastructureRetries: 0,
            retryEvents: [],
            recoveredAfterRetry: false,
            latencyMs: 100,
            tokenUsage: { input: 10, output: 10, cached: 0, total: 20 }
          },
          humanReview: null
        })
      );
      artifactsMeta.push({
        datasetId: dsId,
        attemptNumber: 1,
        relativePath: relPath,
        status: "success",
        failureLayer: null,
        artifactSha256: "sha256:dummy"
      });
    }

    fs.writeFileSync(
      path.join(runDir, "manifest.json"),
      JSON.stringify({
        evaluationRunId: params.runId,
        datasetVersion: params.datasetVersion || "1.0.0",
        datasetItemIds: params.datasetIds,
        provider: "deepseek",
        model: "deepseek-chat",
        repetitionCount: params.repetitionCount,
        evaluationConfig: {
          requestedCount: 8,
          outputSchemaVersion: "zyra-draft-v1",
          evaluatorVersion: "phase-2-1.0.0",
          contextMode: "pinned_dataset_context",
          appVersion: "0.1.0",
          gitCommitSha: "abc"
        },
        accounting: {
          datasetItemCount: params.datasetIds.length,
          repetitionCount: params.repetitionCount,
          evaluationAttemptCount: params.datasetIds.length * params.repetitionCount,
          infrastructureRetryCount: 0,
          uniqueFailedItemIds: [],
          failedAttemptCount: 0,
          recoveredAttemptCount: 0,
          unrecoveredFailuresByLayer: {
            infra: 0,
            model_generation: 0,
            json_parse: 0,
            structural_validation: 0,
            normalization_fallback: 0,
            semantic_correctness: 0
          },
          hardFailTriggered: false
        },
        artifacts: artifactsMeta,
        status: "completed",
        startedAt: "2026-11-29T10:00:00Z",
        completedAt: "2026-11-29T10:01:00Z"
      })
    );
  }

  it("builds baseline report using adjudicated scores, handles N/A, preserves counting integrity, and exports JSON/CSV/MD", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "phase4-rep-"));
    const runsDir = path.join(tmp, "runs");
    const reviewsDir = path.join(tmp, "reviews");

    seedRun({
      runsDir,
      runId: "run-base",
      datasetIds: ["GD-INC-01", "GD-CONTRA-01"],
      repetitionCount: 1,
      promptHash: "sha256:p1"
    });

    // Submit dual reviews and adjudicate GD-INC-01; leave GD-CONTRA-01 unreviewed (tests incomplete run handling)
    const incPayload = (g: number) => ({
      dimensionScores: {
        accuracy: 4,
        completeness: 4,
        groundedness: g,
        relevance: 5,
        consistency: null,
        robustness: 4
      },
      notes: { generalObservations: "obs", dimensionReasoning: {}, evidenceReferences: [], uncertaintyNotes: "" },
      defects: [
        {
          defectId: "D1",
          category: "INAPPROPRIATE_ASSUMPTION" as const,
          severity: "HIGH" as const,
          description: "Assumed lockout count.",
          affectedBehaviorIds: ["EB-4"],
          affectedDraftIds: [1, 2],
          affectedAttemptNumbers: [1],
          evidenceReference: "draft[1,2]",
          reviewerComment: "c"
        }
      ],
      behaviorCoverage: [
        {
          behaviorId: "EB-1",
          epistemicStatus: "EXPLICIT" as const,
          severity: "critical" as const,
          required: true,
          coverageStatus: "COVERED" as const,
          linkedDraftIds: [0],
          reviewerDecision: "ok",
          evidenceReference: "d0"
        },
        {
          behaviorId: "EB-2",
          epistemicStatus: "EXPLICIT" as const,
          severity: "critical" as const,
          required: true,
          coverageStatus: "COVERED" as const,
          linkedDraftIds: [1],
          reviewerDecision: "ok",
          evidenceReference: "d1"
        },
        {
          behaviorId: "EB-3",
          epistemicStatus: "DERIVED" as const,
          severity: "high" as const,
          required: true,
          coverageStatus: "NOT_COVERED" as const,
          linkedDraftIds: [],
          reviewerDecision: "miss",
          evidenceReference: "none"
        },
        {
          behaviorId: "EB-4",
          epistemicStatus: "UNKNOWN" as const,
          severity: "medium" as const,
          required: false,
          coverageStatus: "UNCERTAIN" as const,
          linkedDraftIds: [],
          reviewerDecision: "excluded",
          evidenceReference: "none"
        }
      ]
    });

    reviewSvc.submitReview({ reviewsDir, datasetDir, runId: "run-base", datasetId: "GD-INC-01", reviewerId: "r1", repetitionCount: 1, payload: incPayload(2) });
    reviewSvc.submitReview({ reviewsDir, datasetDir, runId: "run-base", datasetId: "GD-INC-01", reviewerId: "r2", repetitionCount: 1, payload: incPayload(4) });
    reviewSvc.adjudicateReviews({
      reviewsDir,
      datasetDir,
      runId: "run-base",
      datasetId: "GD-INC-01",
      adjudicatorId: "lead",
      authorizedAdjudicatorIds: ["lead"],
      reviewerAId: "r1",
      reviewerBId: "r2",
      adjudicatedScores: incPayload(3).dimensionScores,
      finalDefects: incPayload(3).defects,
      finalBehaviorCoverage: incPayload(3).behaviorCoverage,
      adjudicatorRationale: "3 is fair."
    });

    const report = reportSvc.buildBaselineReport({ datasetDir, runsDir, reviewsDir, runId: "run-base" });

    expect(report.overallQuality.overallScorePercent).toBe(78.89);
    expect(report.overallQuality.effectiveWeightSum).toBe(90);
    expect(report.reviewCompleteness.status).toBe("incomplete");
    expect(report.reviewCompleteness.baselineReadinessStatus).toBe("INCOMPLETE");
    expect(report.reviewCompleteness.successfullyExecutedItems).toBe(2);
    expect(report.reviewCompleteness.itemsWithCompletedReviews).toBe(1);
    expect(report.reviewCompleteness.itemsAwaitingReview).toBe(1);
    expect(report.reviewCompleteness.reviewCompletenessPercent).toBe(50);
    expect(report.reviewCompleteness.missingReviewItemIds).toEqual(["GD-CONTRA-01"]);
    expect(report.requiredBehaviorCoverage.totalRequiredBehaviors).toBe(3);
    expect(report.requiredBehaviorCoverage.covered).toBe(2);
    expect(report.requiredBehaviorCoverage.excludedAssumptionOrUnknown).toBe(1);
    expect(report.defectAnalysis.countingIntegrity.defectRecordCount).toBe(1);
    expect(report.defectAnalysis.countingIntegrity.uniqueAffectedDraftCount).toBe(2);
    expect(report.defectAnalysis.countingIntegrity.uniqueAffectedAttemptCount).toBe(1);
    expect(report.defectAnalysis.countingIntegrity.uniqueAffectedDatasetItemCount).toBe(1);
    expect(report.rootCauseAnalysis.byStatus.UNKNOWN).toBe(1);

    const csv = reportSvc.exportCsvBundle(report);
    expect(csv.dimensionScoresCsv).toContain("accuracy,4,1,false");
    expect(csv.defectsCsv).toContain("D1,GD-INC-01,incomplete,INAPPROPRIATE_ASSUMPTION,HIGH");
    expect(reportSvc.exportMarkdown(report)).toContain("## 1. Executive Summary");
    expect(JSON.parse(reportSvc.exportJson(report)).evaluationRunId).toBe("run-base");

    const summaries = reportSvc.listRunSummaries({ datasetDir, runsDir, reviewsDir });
    expect(summaries.length).toBe(1);
    expect(summaries[0].runId).toBe("run-base");
    expect(summaries[0].baselineReadinessStatus).toBe("INCOMPLETE");
    expect(summaries[0].criticalHighDefectCount).toBe(1);

    const artBundle = reportSvc.getRunArtifacts(runsDir, "run-base");
    expect(artBundle.manifest.evaluationRunId).toBe("run-base");
    expect(artBundle.attempts.length).toBe(2);

    fs.rmSync(tmp, { recursive: true, force: true });
  });

  it("detects comparable, partially comparable (k=1 vs k=5), and non-comparable runs", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "phase4-cmp-"));
    const runsDir = path.join(tmp, "runs");
    const reviewsDir = path.join(tmp, "reviews");

    seedRun({ runsDir, runId: "r-k1", datasetIds: ["GD-INC-01"], repetitionCount: 1, promptHash: "sha256:p1", datasetVersion: "1.0.0" });
    seedRun({ runsDir, runId: "r-k5", datasetIds: ["GD-INC-01"], repetitionCount: 5, promptHash: "sha256:p2", datasetVersion: "1.0.0" });
    seedRun({ runsDir, runId: "r-v2", datasetIds: ["GD-INC-01"], repetitionCount: 1, promptHash: "sha256:p2", datasetVersion: "2.0.0" });

    const partial = reportSvc.compareRuns({ datasetDir, runsDir, reviewsDir, baselineRunId: "r-k1", candidateRunId: "r-k5" });
    expect(partial.comparisonStatus).toBe("PARTIALLY_COMPARABLE");
    expect(partial.comparedRunIds).toEqual(["r-k1", "r-k5"]);
    expect(partial.comparisonCreatedAt).toBeTruthy();
    expect(partial.comparabilityReasons.length).toBeGreaterThan(0);
    expect(partial.defectTrends.trendEvaluationAllowed).toBe(false);

    const notComp = reportSvc.compareRuns({ datasetDir, runsDir, reviewsDir, baselineRunId: "r-k1", candidateRunId: "r-v2" });
    expect(notComp.comparability.status).toBe("NOT_COMPARABLE");

    fs.rmSync(tmp, { recursive: true, force: true });
  });
});
