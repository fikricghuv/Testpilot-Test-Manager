import { computeOverallScore, EvalReportService } from "./eval-report.service";
import { EvalArtifact, HumanReviewEntry } from "./ai-eval.types";

describe("EvalReportService (Phase 2.2.1)", () => {
  it("computes the exact 78.89% worked example when Consistency is N/A", () => {
    const res = computeOverallScore({
      accuracy: 4,
      completeness: 4,
      groundedness: 3,
      relevance: 5,
      consistency: null,
      robustness: 4
    });
    expect(res.effectiveWeightSum).toBe(90);
    expect(res.excludedDimensions).toEqual(["consistency"]);
    expect(res.overallScorePercent).toBe(78.89);
  });

  it("deduplicates repeated item failures and discloses retries separately", () => {
    const makeArtifact = (attemptNumber: number, status: "success" | "json_parse_error"): EvalArtifact => ({
      artifactSchemaVersion: "1.0.0",
      runId: "r1",
      datasetId: "GD-COMP-01",
      datasetVersion: "2.2.1",
      datasetCategory: "complex",
      attemptNumber,
      timestamp: "2026-11-29T09:00:00.000Z",
      reproducibility: {
        provider: "openai",
        model: "gpt-4o",
        modelConfig: {},
        promptVersionHash: "sha256:p1",
        contextHash: "sha256:c1",
        outputSchemaVersion: "zyra-draft-v1",
        evaluatorVersion: "phase-a-1.0.0",
        appVersion: "0.1.0",
        gitCommitSha: "abc123"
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
      rawLlmOutputMeta: { finishReason: "stop", providerRequestId: "req-1" },
      parsedOutput: { parseMode: status === "success" ? "strict" : "failed", salvagedCount: 0, candidates: [] },
      normalizedOutput: { drafts: [], fallbackFieldsByIndex: [] },
      validationResults: {
        structuralPassRate: status === "success" ? 1 : 0,
        totalDrafts: status === "success" ? 1 : 0,
        validDraftCount: status === "success" ? 1 : 0,
        invalidDraftIndices: [],
        draftErrors: [],
        warnings: [],
        intraBatchDuplicateCandidates: []
      },
      executionMeta: {
        status,
        finalAttemptStatus: status,
        failureLayer: status === "json_parse_error" ? "json_parse" : null,
        infrastructureRetries: attemptNumber === 1 ? 1 : 0,
        retryEvents: [],
        recoveredAfterRetry: attemptNumber === 1 && status === "success",
        latencyMs: 100,
        tokenUsage: { input: 10, output: 10, cached: 0, total: 20 }
      },
      humanReview: null
    });

    const svc = new EvalReportService();
    const reviews: HumanReviewEntry[] = [];
    const report = svc.buildReport(
      [makeArtifact(1, "success"), makeArtifact(2, "json_parse_error"), makeArtifact(3, "json_parse_error")],
      reviews
    );

    expect(report.hardFailSummary.uniqueFailedItemIds).toEqual(["GD-COMP-01"]);
    expect(report.hardFailSummary.failedAttemptCount).toBe(2);
    expect(report.hardFailSummary.infrastructureRetries).toBe(1);
    expect(report.hardFailSummary.attemptsRecoveredAfterRetry).toBe(1);
    expect(report.hardFailSummary.unrecoveredFailuresByLayer.json_parse).toBe(2);
    expect(report.overview.passed).toBe(false);
  });
});
