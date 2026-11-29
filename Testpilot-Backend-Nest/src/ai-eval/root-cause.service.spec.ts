import { BadRequestException, NotFoundException } from "@nestjs/common";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { HumanReviewService } from "./human-review.service";
import { RootCauseService } from "./root-cause.service";

describe("RootCauseService (Phase 4)", () => {
  const datasetDir = path.resolve(__dirname, "../../eval/golden-dataset");
  const reviewSvc = new HumanReviewService();
  const rcSvc = new RootCauseService();

  it("classifies defect root cause without mutating original review files and rejects unknown defectIds", () => {
    const reviewsDir = fs.mkdtempSync(path.join(os.tmpdir(), "phase4-rc-"));

    const rev = reviewSvc.submitReview({
      reviewsDir,
      datasetDir,
      runId: "run-rc",
      datasetId: "GD-INC-01",
      reviewerId: "rev-a",
      repetitionCount: 1,
      payload: {
        dimensionScores: {
          accuracy: 4,
          completeness: 4,
          groundedness: 2,
          relevance: 4,
          consistency: null,
          robustness: 3
        },
        notes: {
          generalObservations: "Invented 5 attempts.",
          dimensionReasoning: {},
          evidenceReferences: [],
          uncertaintyNotes: ""
        },
        defects: [
          {
            defectId: "DEF-RC-1",
            category: "INAPPROPRIATE_ASSUMPTION",
            severity: "HIGH",
            description: "Assumed 5-attempt lockout without marking assumption.",
            affectedBehaviorIds: ["EB-4"],
            affectedDraftIds: [2],
            evidenceReference: "draft[2]",
            reviewerComment: "Not in spec"
          }
        ],
        behaviorCoverage: []
      }
    });

    const revPath = path.join(reviewsDir, "run-rc", "GD-INC-01", "reviews", "rev-a.json");
    const revBefore = fs.readFileSync(revPath, "utf8");

    expect(() =>
      rcSvc.classifyDefectRootCause({
        reviewsDir,
        runId: "run-rc",
        datasetId: "GD-INC-01",
        defectId: "DEF-MISSING",
        layer: "PROMPT_INSTRUCTION",
        status: "SUSPECTED",
        evidenceSummary: "e",
        rationale: "r",
        classifiedBy: "lead"
      })
    ).toThrow(NotFoundException);

    expect(() =>
      rcSvc.classifyDefectRootCause({
        reviewsDir,
        runId: "run-rc",
        datasetId: "GD-INC-01",
        defectId: "DEF-RC-1",
        layer: "PROMPT_INSTRUCTION",
        status: "CONFIRMED",
        evidenceSummary: "",
        rationale: "",
        classifiedBy: "lead"
      })
    ).toThrow(BadRequestException);

    const rc = rcSvc.classifyDefectRootCause({
      reviewsDir,
      runId: "run-rc",
      datasetId: "GD-INC-01",
      defectId: "DEF-RC-1",
      layer: "PROMPT_INSTRUCTION",
      status: "SUSPECTED",
      evidenceSummary: "Prompt did not hedge unstated numeric thresholds.",
      rationale: "Draft 2 invented 5 attempts.",
      classifiedBy: "qa-lead"
    });

    expect(rc.layer).toBe("PROMPT_INSTRUCTION");
    expect(rc.status).toBe("SUSPECTED");
    expect(rc.revisions).toEqual([]);

    // Updating root cause preserves audit trail in revisions[]
    const rcUpdated = rcSvc.classifyDefectRootCause({
      reviewsDir,
      runId: "run-rc",
      datasetId: "GD-INC-01",
      defectId: "DEF-RC-1",
      layer: "MODEL_REASONING",
      status: "CONFIRMED",
      evidenceSummary: "Prompt already hedged; model ignored instruction.",
      rationale: "Confirmed after inspecting raw prompt.",
      classifiedBy: "qa-lead-2"
    });
    expect(rcUpdated.revisions.length).toBe(1);
    expect(rcUpdated.revisions[0].previousLayer).toBe("PROMPT_INSTRUCTION");
    expect(rcUpdated.revisions[0].previousStatus).toBe("SUSPECTED");
    expect(fs.readFileSync(revPath, "utf8")).toBe(revBefore);
    expect(rev.reviewId).toBeTruthy();

    fs.rmSync(reviewsDir, { recursive: true, force: true });
  });
});
