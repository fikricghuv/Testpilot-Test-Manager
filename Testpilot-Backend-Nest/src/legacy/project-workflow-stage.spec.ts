import { BadRequestException } from "@nestjs/common";
import {
  PROJECT_WORKFLOW_STAGES,
  resolveProjectWorkflowStage,
  validateWorkflowStageInput,
  WORKFLOW_STAGE_NOTE_MAX_LENGTH
} from "./project-workflow-stage";

describe("project-workflow-stage", () => {
  it("resolves automatic stage progression from project artifacts", () => {
    expect(resolveProjectWorkflowStage({})).toEqual({
      workflowStage: "requirements",
      workflowStageMode: "auto",
      workflowStageNote: ""
    });

    expect(resolveProjectWorkflowStage({ testCaseCount: 5 })).toEqual({
      workflowStage: "test_design",
      workflowStageMode: "auto",
      workflowStageNote: ""
    });

    expect(resolveProjectWorkflowStage({ testCaseCount: 5, inProgressCyclesCount: 1 })).toEqual({
      workflowStage: "testing",
      workflowStageMode: "auto",
      workflowStageNote: ""
    });

    expect(
      resolveProjectWorkflowStage({
        testCaseCount: 5,
        inProgressCyclesCount: 1,
        hasReleaseReadiness: true,
        releaseReadinessDecision: "No-Go",
        releaseReadinessSigned: false
      })
    ).toEqual({
      workflowStage: "release_readiness",
      workflowStageMode: "auto",
      workflowStageNote: ""
    });

    expect(
      resolveProjectWorkflowStage({
        testCaseCount: 5,
        hasReleaseReadiness: true,
        releaseReadinessDecision: "Go",
        releaseReadinessSigned: true
      })
    ).toEqual({
      workflowStage: "released",
      workflowStageMode: "auto",
      workflowStageNote: ""
    });
  });

  it("prefers valid manual override stage over automatic signals", () => {
    for (const stage of PROJECT_WORKFLOW_STAGES) {
      const resolved = resolveProjectWorkflowStage({
        manualStage: stage,
        manualNote: "  Menunggu jadwal UAT  ",
        testCaseCount: 10,
        inProgressCyclesCount: 2
      });
      expect(resolved).toEqual({
        workflowStage: stage,
        workflowStageMode: "manual",
        workflowStageNote: "Menunggu jadwal UAT"
      });
    }
  });

  it("validates workflowStage and workflowStageNote inputs", () => {
    expect(validateWorkflowStageInput("auto", "  note  ")).toEqual({ stage: null, note: "note" });
    expect(validateWorkflowStageInput(null, undefined)).toEqual({ stage: null, note: undefined });
    expect(validateWorkflowStageInput("komite_deployment", "")).toEqual({ stage: "komite_deployment", note: "" });
    expect(validateWorkflowStageInput("tabletop", undefined)).toEqual({ stage: "tabletop", note: undefined });

    expect(() => validateWorkflowStageInput("unknown_stage", undefined)).toThrow(BadRequestException);
    expect(() =>
      validateWorkflowStageInput(undefined, "x".repeat(WORKFLOW_STAGE_NOTE_MAX_LENGTH + 1))
    ).toThrow(BadRequestException);
  });
});
