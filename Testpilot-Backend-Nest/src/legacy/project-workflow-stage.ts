import { BadRequestException } from "@nestjs/common";

export const PROJECT_WORKFLOW_STAGES = [
  "requirements",
  "test_design",
  "testing",
  "waiting_uat",
  "uat",
  "tabletop",
  "komite_deployment",
  "release_readiness",
  "released",
  "on_hold"
] as const;

export type ProjectWorkflowStage = (typeof PROJECT_WORKFLOW_STAGES)[number];
export type ProjectWorkflowStageMode = "auto" | "manual";

const VALID_STAGES = new Set<string>(PROJECT_WORKFLOW_STAGES);
export const WORKFLOW_STAGE_NOTE_MAX_LENGTH = 160;

export interface WorkflowStageSignals {
  manualStage?: string | null;
  manualNote?: string | null;
  testCaseCount?: number;
  inProgressCyclesCount?: number;
  hasReleaseReadiness?: boolean;
  releaseReadinessDecision?: string | null;
  releaseReadinessSigned?: boolean;
}

export interface ResolvedProjectWorkflowStage {
  workflowStage: ProjectWorkflowStage;
  workflowStageMode: ProjectWorkflowStageMode;
  workflowStageNote: string;
}

export function isValidWorkflowStage(value: unknown): value is ProjectWorkflowStage {
  return typeof value === "string" && VALID_STAGES.has(value);
}

/**
 * Validates incoming `workflowStage` and `workflowStageNote` from project updates.
 * `null` or `""` clears any manual override and returns the project to automatic stage detection.
 */
export function validateWorkflowStageInput(
  rawStage: unknown,
  rawNote: unknown
): { stage?: ProjectWorkflowStage | null; note?: string } {
  let stage: ProjectWorkflowStage | null | undefined;
  if (rawStage !== undefined) {
    if (rawStage === null || rawStage === "" || rawStage === "auto") {
      stage = null;
    } else if (typeof rawStage === "string" && VALID_STAGES.has(rawStage.trim())) {
      stage = rawStage.trim() as ProjectWorkflowStage;
    } else {
      throw new BadRequestException({
        error: `Invalid workflowStage. Allowed values: auto, ${PROJECT_WORKFLOW_STAGES.join(", ")}.`
      });
    }
  }

  let note: string | undefined;
  if (rawNote !== undefined) {
    const trimmed = typeof rawNote === "string" ? rawNote.trim() : String(rawNote ?? "").trim();
    if (trimmed.length > WORKFLOW_STAGE_NOTE_MAX_LENGTH) {
      throw new BadRequestException({
        error: `workflowStageNote must be ${WORKFLOW_STAGE_NOTE_MAX_LENGTH} characters or fewer.`
      });
    }
    note = trimmed;
  }

  return { stage, note };
}

/**
 * Resolves the effective QA workflow stage of a project.
 * Manual overrides (e.g. `waiting_uat`, `uat`, `on_hold`, `released`) always take precedence;
 * otherwise the stage is inferred from live project artifacts.
 */
export function resolveProjectWorkflowStage(signals: WorkflowStageSignals): ResolvedProjectWorkflowStage {
  const note = (signals.manualNote ?? "").trim();
  if (signals.manualStage && isValidWorkflowStage(signals.manualStage)) {
    return {
      workflowStage: signals.manualStage,
      workflowStageMode: "manual",
      workflowStageNote: note
    };
  }

  if (signals.hasReleaseReadiness) {
    const decision = (signals.releaseReadinessDecision ?? "").trim().toLowerCase();
    const isGo = decision === "go" || decision === "conditional go";
    if (isGo && signals.releaseReadinessSigned) {
      return { workflowStage: "released", workflowStageMode: "auto", workflowStageNote: note };
    }
    return { workflowStage: "release_readiness", workflowStageMode: "auto", workflowStageNote: note };
  }

  if ((signals.inProgressCyclesCount ?? 0) > 0) {
    return { workflowStage: "testing", workflowStageMode: "auto", workflowStageNote: note };
  }

  if ((signals.testCaseCount ?? 0) > 0) {
    return { workflowStage: "test_design", workflowStageMode: "auto", workflowStageNote: note };
  }

  return { workflowStage: "requirements", workflowStageMode: "auto", workflowStageNote: note };
}
