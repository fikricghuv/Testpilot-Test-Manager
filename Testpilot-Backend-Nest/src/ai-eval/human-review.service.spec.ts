import { BadRequestException, ConflictException, ForbiddenException } from "@nestjs/common";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { HumanReviewService, ReviewInputPayload } from "./human-review.service";

describe("HumanReviewService (Phase 3)", () => {
  const datasetDir = path.resolve(__dirname, "../../eval/golden-dataset");
  const svc = new HumanReviewService();

  const validPayload = (groundedness = 4): ReviewInputPayload => ({
    dimensionScores: {
      accuracy: 4,
      completeness: 4,
      groundedness,
      relevance: 4,
      consistency: null,
      robustness: 4
    },
    notes: {
      generalObservations: "Solid coverage overall.",
      dimensionReasoning: { groundedness: "Checked against story quotes." },
      evidenceReferences: ["GD-INC-01:EB-1"],
      uncertaintyNotes: ""
    },
    defects: [
      {
        defectId: "DEF-1",
        category: "INAPPROPRIATE_ASSUMPTION",
        severity: "MEDIUM",
        description: "Assumed 5-minute OTP expiry without flagging.",
        affectedBehaviorIds: [],
        affectedDraftIds: [],
        evidenceReference: "rawLlmOutput line 12",
        reviewerComment: "Preserve even without behavior link."
      }
    ],
    behaviorCoverage: [
      {
        behaviorId: "EB-1",
        epistemicStatus: "EXPLICIT",
        severity: "critical",
        required: true,
        coverageStatus: "COVERED",
        linkedDraftIds: [0],
        reviewerDecision: "Covered",
        evidenceReference: "draft[0]"
      }
    ]
  });

  it("enforces blinded dual-review isolation until a reviewer submits, and prevents silent overwrites", () => {
    const reviewsDir = fs.mkdtempSync(path.join(os.tmpdir(), "phase3-rev-"));

    // Reviewer A saves a draft
    const draftA = svc.saveDraftReview({
      reviewsDir,
      datasetDir,
      runId: "run-1",
      datasetId: "GD-INC-01",
      reviewerId: "reviewer-a",
      repetitionCount: 1,
      payload: validPayload(3)
    });
    expect(draftA.reviewStatus).toBe("draft");

    // Reviewer B cannot see Reviewer A's draft scores/notes
    const viewByB = svc.listReviewsForParticipant({
      reviewsDir,
      runId: "run-1",
      datasetId: "GD-INC-01",
      requesterId: "reviewer-b"
    });
    expect(viewByB[0].redacted).toBe(true);
    expect(viewByB[0].record).toBeUndefined();

    // Reviewer A submits; Reviewer B still cannot see Reviewer A's scores until B submits
    const subA = svc.submitReview({
      reviewsDir,
      datasetDir,
      runId: "run-1",
      datasetId: "GD-INC-01",
      reviewerId: "reviewer-a",
      repetitionCount: 1,
      payload: validPayload(3)
    });
    expect(subA.reviewStatus).toBe("submitted");
    expect(subA.submittedAt).toBeTruthy();

    // Unresolved defect evidence was preserved and flagged
    expect(subA.defects[0].evidenceUnresolved).toBe(true);

    // Silent overwrite is blocked
    expect(() =>
      svc.submitReview({
        reviewsDir,
        datasetDir,
        runId: "run-1",
        datasetId: "GD-INC-01",
        reviewerId: "reviewer-a",
        repetitionCount: 1,
        payload: validPayload(5)
      })
    ).toThrow(ConflictException);

    // Reviewer B cannot revise Reviewer A's submitted review
    expect(() =>
      svc.reviseSubmittedReview({
        reviewsDir,
        datasetDir,
        runId: "run-1",
        datasetId: "GD-INC-01",
        reviewerId: "reviewer-a",
        actorId: "reviewer-b",
        reason: "Trying to hijack",
        payload: validPayload(5)
      })
    ).toThrow(ForbiddenException);

    // Reviewer B submits; now both can inspect each other's submitted reviews
    svc.submitReview({
      reviewsDir,
      datasetDir,
      runId: "run-1",
      datasetId: "GD-INC-01",
      reviewerId: "reviewer-b",
      repetitionCount: 1,
      payload: validPayload(5)
    });

    const viewByBAfter = svc.listReviewsForParticipant({
      reviewsDir,
      runId: "run-1",
      datasetId: "GD-INC-01",
      requesterId: "reviewer-b"
    });
    expect(viewByBAfter.every((v) => !v.redacted)).toBe(true);

    fs.rmSync(reviewsDir, { recursive: true, force: true });
  });

  it("rejects invalid defect categories/severities and unauthorized adjudication, and preserves both original reviews", () => {
    const reviewsDir = fs.mkdtempSync(path.join(os.tmpdir(), "phase3-adj-"));

    const badPayload = validPayload();
    (badPayload.defects[0] as unknown as Record<string, unknown>).category = "FAKE_CATEGORY";
    expect(() =>
      svc.submitReview({
        reviewsDir,
        datasetDir,
        runId: "run-1",
        datasetId: "GD-INC-01",
        reviewerId: "reviewer-a",
        repetitionCount: 1,
        payload: badPayload
      })
    ).toThrow(BadRequestException);

    svc.submitReview({
      reviewsDir,
      datasetDir,
      runId: "run-1",
      datasetId: "GD-INC-01",
      reviewerId: "reviewer-a",
      repetitionCount: 1,
      payload: validPayload(2)
    });
    svc.submitReview({
      reviewsDir,
      datasetDir,
      runId: "run-1",
      datasetId: "GD-INC-01",
      reviewerId: "reviewer-b",
      repetitionCount: 1,
      payload: validPayload(4)
    });

    // Unauthorized adjudicator rejected
    expect(() =>
      svc.adjudicateReviews({
        reviewsDir,
        datasetDir,
        runId: "run-1",
        datasetId: "GD-INC-01",
        adjudicatorId: "reviewer-a",
        authorizedAdjudicatorIds: ["qa-lead"],
        reviewerAId: "reviewer-a",
        reviewerBId: "reviewer-b",
        adjudicatedScores: validPayload(3).dimensionScores,
        finalDefects: validPayload(3).defects,
        finalBehaviorCoverage: validPayload(3).behaviorCoverage,
        adjudicatorRationale: "Agreed on 3."
      })
    ).toThrow(ForbiddenException);

    // Authorized adjudicator succeeds and preserves both original reviews
    const adj = svc.adjudicateReviews({
      reviewsDir,
      datasetDir,
      runId: "run-1",
      datasetId: "GD-INC-01",
      adjudicatorId: "qa-lead",
      authorizedAdjudicatorIds: ["qa-lead"],
      reviewerAId: "reviewer-a",
      reviewerBId: "reviewer-b",
      adjudicatedScores: validPayload(3).dimensionScores,
      finalDefects: validPayload(3).defects,
      finalBehaviorCoverage: validPayload(3).behaviorCoverage,
      adjudicatorRationale: "Draft flagged 1 assumption but missed 1; 3 is fair."
    });

    expect(adj.scoreDifferences.groundedness).toBe(2);
    expect(adj.adjudicatedScores.groundedness).toBe(3);

    // Both original reviews remain intact on disk
    const revAOnDisk = JSON.parse(
      fs.readFileSync(path.join(reviewsDir, "run-1", "GD-INC-01", "reviews", "reviewer-a.json"), "utf8")
    );
    expect(revAOnDisk.dimensionScores.groundedness).toBe(2);

    fs.rmSync(reviewsDir, { recursive: true, force: true });
  });
});
