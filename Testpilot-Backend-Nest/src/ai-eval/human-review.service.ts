import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException
} from "@nestjs/common";
import { randomUUID } from "crypto";
import * as fs from "fs";
import * as path from "path";
import {
  DimensionScores,
  EvalArtifact,
  EvaluationRunManifest,
  GoldenDatasetItem
} from "./ai-eval.types";
import { validateCoverageRecords } from "./coverage-and-agreement";
import { loadGoldenDatasetItemById } from "./dataset-loader";
import {
  AdjudicationRecord,
  BehaviorCoverageRecord,
  DEFECT_CATEGORIES,
  DEFECT_SEVERITIES,
  DefectCategory,
  DefectRecord,
  HumanReviewRecord,
  ReviewerNotes
} from "./human-review.types";
import { validateDimensionScores } from "./scoring-engine";

export interface ReviewInputPayload {
  dimensionScores: DimensionScores;
  notes: ReviewerNotes;
  defects: DefectRecord[];
  behaviorCoverage: BehaviorCoverageRecord[];
  hardFails?: HumanReviewRecord["hardFails"];
}

export interface BlindedReviewSummary {
  reviewerId: string;
  reviewStatus: "draft" | "submitted";
  redacted: boolean;
  record?: HumanReviewRecord;
}

function writeAtomic(targetPath: string, data: unknown): void {
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  const tmp = `${targetPath}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), "utf8");
  fs.renameSync(tmp, targetPath);
}

function validateDefects(defects: DefectRecord[]): void {
  const validCats = new Set<string>(DEFECT_CATEGORIES);
  const validSevs = new Set<string>(DEFECT_SEVERITIES);

  for (const d of defects) {
    if (!d.defectId || !d.defectId.trim()) {
      throw new BadRequestException("Each defect must have a non-empty defectId.");
    }
    if (!validCats.has(d.category)) {
      throw new BadRequestException(`Invalid defect category "${d.category}".`);
    }
    if (!validSevs.has(d.severity)) {
      throw new BadRequestException(`Invalid defect severity "${d.severity}".`);
    }
    if (!d.description || !d.description.trim()) {
      throw new BadRequestException(`Defect ${d.defectId} must have a non-empty description.`);
    }
    // Preserve defects even when evidence references cannot yet be linked.
    if (
      (!d.affectedBehaviorIds || d.affectedBehaviorIds.length === 0) &&
      (!d.affectedDraftIds || d.affectedDraftIds.length === 0)
    ) {
      d.evidenceUnresolved = true;
    }
  }
}

@Injectable()
export class HumanReviewService {
  private reviewFilePath(reviewsDir: string, runId: string, datasetId: string, reviewerId: string): string {
    return path.join(reviewsDir, runId, datasetId, "reviews", `${reviewerId}.json`);
  }

  private adjudicationFilePath(reviewsDir: string, runId: string, datasetId: string): string {
    return path.join(reviewsDir, runId, datasetId, "adjudication.json");
  }

  /**
   * Loads the full evidence bundle for human reviewers:
   * Golden Dataset requirement/behaviors + Run Manifest + all attempt artifacts
   * (including raw, parsed, normalized, and validation outputs).
   */
  getReviewEvidenceBundle(params: {
    datasetDir: string;
    runsDir: string;
    runId: string;
    datasetId: string;
  }): {
    datasetItem: GoldenDatasetItem;
    manifest: EvaluationRunManifest;
    attempts: EvalArtifact[];
  } {
    const datasetItem = loadGoldenDatasetItemById(params.datasetDir, params.datasetId);
    const runDir = path.join(params.runsDir, params.runId);
    const manifestPath = path.join(runDir, "manifest.json");
    if (!fs.existsSync(manifestPath)) {
      throw new NotFoundException(`Evaluation run "${params.runId}" manifest not found.`);
    }
    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8")) as EvaluationRunManifest;
    const attempts: EvalArtifact[] = [];

    for (const entry of manifest.artifacts) {
      if (entry.datasetId !== params.datasetId) continue;
      const fullPath = path.join(runDir, entry.relativePath);
      if (fs.existsSync(fullPath)) {
        attempts.push(JSON.parse(fs.readFileSync(fullPath, "utf8")) as EvalArtifact);
      }
    }
    if (attempts.length === 0) {
      throw new NotFoundException(`No attempt artifacts found for ${params.datasetId} in run ${params.runId}.`);
    }

    return { datasetItem, manifest, attempts };
  }

  saveDraftReview(params: {
    reviewsDir: string;
    datasetDir: string;
    runId: string;
    datasetId: string;
    reviewerId: string;
    repetitionCount: number;
    payload: ReviewInputPayload;
  }): HumanReviewRecord {
    const filePath = this.reviewFilePath(params.reviewsDir, params.runId, params.datasetId, params.reviewerId);
    let existing: HumanReviewRecord | null = null;
    if (fs.existsSync(filePath)) {
      existing = JSON.parse(fs.readFileSync(filePath, "utf8")) as HumanReviewRecord;
      if (existing.reviewStatus === "submitted") {
        throw new ConflictException("Submitted review cannot be overwritten as a draft; use reviseSubmittedReview().");
      }
    }

    const scoreCheck = validateDimensionScores(params.payload.dimensionScores, params.repetitionCount, true);
    if (!scoreCheck.valid) {
      throw new BadRequestException(scoreCheck.errors.join(" "));
    }
    validateDefects(params.payload.defects);
    const item = loadGoldenDatasetItemById(params.datasetDir, params.datasetId);
    const covCheck = validateCoverageRecords(item, params.payload.behaviorCoverage);
    if (!covCheck.valid) {
      throw new BadRequestException(covCheck.errors.join(" "));
    }

    const now = new Date().toISOString();
    const record: HumanReviewRecord = {
      reviewId: existing?.reviewId || randomUUID(),
      evaluationRunId: params.runId,
      datasetItemId: params.datasetId,
      reviewerId: params.reviewerId,
      reviewStatus: "draft",
      repetitionCount: params.repetitionCount,
      dimensionScores: params.payload.dimensionScores,
      notes: params.payload.notes,
      defects: params.payload.defects,
      behaviorCoverage: params.payload.behaviorCoverage,
      hardFails: params.payload.hardFails || [],
      revisions: existing?.revisions || [],
      createdAt: existing?.createdAt || now,
      updatedAt: now,
      submittedAt: null
    };

    writeAtomic(filePath, record);
    return record;
  }

  submitReview(params: {
    reviewsDir: string;
    datasetDir: string;
    runId: string;
    datasetId: string;
    reviewerId: string;
    repetitionCount: number;
    payload: ReviewInputPayload;
  }): HumanReviewRecord {
    const filePath = this.reviewFilePath(params.reviewsDir, params.runId, params.datasetId, params.reviewerId);
    let existing: HumanReviewRecord | null = null;
    if (fs.existsSync(filePath)) {
      existing = JSON.parse(fs.readFileSync(filePath, "utf8")) as HumanReviewRecord;
      if (existing.reviewStatus === "submitted") {
        throw new ConflictException("Review is already submitted and cannot be silently overwritten.");
      }
    }

    const scoreCheck = validateDimensionScores(params.payload.dimensionScores, params.repetitionCount, false);
    if (!scoreCheck.valid) {
      throw new BadRequestException(scoreCheck.errors.join(" "));
    }
    validateDefects(params.payload.defects);
    const item = loadGoldenDatasetItemById(params.datasetDir, params.datasetId);
    const covCheck = validateCoverageRecords(item, params.payload.behaviorCoverage);
    if (!covCheck.valid) {
      throw new BadRequestException(covCheck.errors.join(" "));
    }

    const now = new Date().toISOString();
    const record: HumanReviewRecord = {
      reviewId: existing?.reviewId || randomUUID(),
      evaluationRunId: params.runId,
      datasetItemId: params.datasetId,
      reviewerId: params.reviewerId,
      reviewStatus: "submitted",
      repetitionCount: params.repetitionCount,
      dimensionScores: params.payload.dimensionScores,
      notes: params.payload.notes,
      defects: params.payload.defects,
      behaviorCoverage: params.payload.behaviorCoverage,
      hardFails: params.payload.hardFails || [],
      revisions: existing?.revisions || [],
      createdAt: existing?.createdAt || now,
      updatedAt: now,
      submittedAt: now
    };

    writeAtomic(filePath, record);
    return record;
  }

  /** Audited revision of a previously submitted review (only by the owning reviewer). */
  reviseSubmittedReview(params: {
    reviewsDir: string;
    datasetDir: string;
    runId: string;
    datasetId: string;
    reviewerId: string;
    actorId: string;
    reason: string;
    payload: ReviewInputPayload;
  }): HumanReviewRecord {
    if (params.actorId !== params.reviewerId) {
      throw new ForbiddenException("Reviewers cannot edit another reviewer's submitted record.");
    }
    if (!params.reason || !params.reason.trim()) {
      throw new BadRequestException("A non-empty audit reason is required to revise a submitted review.");
    }
    const filePath = this.reviewFilePath(params.reviewsDir, params.runId, params.datasetId, params.reviewerId);
    if (!fs.existsSync(filePath)) {
      throw new NotFoundException("Submitted review not found.");
    }
    const existing = JSON.parse(fs.readFileSync(filePath, "utf8")) as HumanReviewRecord;
    if (existing.reviewStatus !== "submitted") {
      throw new BadRequestException("Only submitted reviews require audited revisions.");
    }

    const scoreCheck = validateDimensionScores(params.payload.dimensionScores, existing.repetitionCount, false);
    if (!scoreCheck.valid) {
      throw new BadRequestException(scoreCheck.errors.join(" "));
    }
    validateDefects(params.payload.defects);
    const item = loadGoldenDatasetItemById(params.datasetDir, params.datasetId);
    const covCheck = validateCoverageRecords(item, params.payload.behaviorCoverage);
    if (!covCheck.valid) {
      throw new BadRequestException(covCheck.errors.join(" "));
    }

    const now = new Date().toISOString();
    const updated: HumanReviewRecord = {
      ...existing,
      dimensionScores: params.payload.dimensionScores,
      notes: params.payload.notes,
      defects: params.payload.defects,
      behaviorCoverage: params.payload.behaviorCoverage,
      hardFails: params.payload.hardFails || [],
      revisions: [
        ...existing.revisions,
        {
          revisionNumber: existing.revisions.length + 1,
          editedAt: now,
          editedBy: params.actorId,
          reason: params.reason,
          previousScores: existing.dimensionScores,
          previousDefects: existing.defects
        }
      ],
      updatedAt: now
    };

    writeAtomic(filePath, updated);
    return updated;
  }

  /**
   * Enforces blinded dual-review isolation:
   * A reviewer cannot see another reviewer's scores, notes, or defects until they have
   * submitted their own review (or unless requesterId is an authorized adjudicator).
   */
  listReviewsForParticipant(params: {
    reviewsDir: string;
    runId: string;
    datasetId: string;
    requesterId: string;
    authorizedAdjudicatorIds?: string[];
  }): BlindedReviewSummary[] {
    const dir = path.join(params.reviewsDir, params.runId, params.datasetId, "reviews");
    if (!fs.existsSync(dir)) return [];

    const records = fs
      .readdirSync(dir)
      .filter((f) => f.endsWith(".json"))
      .sort()
      .map((f) => JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")) as HumanReviewRecord);

    const isAdjudicator = (params.authorizedAdjudicatorIds || []).includes(params.requesterId);
    const requesterSubmitted = records.some(
      (r) => r.reviewerId === params.requesterId && r.reviewStatus === "submitted"
    );

    return records.map((rec) => {
      const canView =
        isAdjudicator ||
        rec.reviewerId === params.requesterId ||
        (requesterSubmitted && rec.reviewStatus === "submitted");

      if (!canView) {
        return {
          reviewerId: rec.reviewerId,
          reviewStatus: rec.reviewStatus,
          redacted: true
        };
      }
      return {
        reviewerId: rec.reviewerId,
        reviewStatus: rec.reviewStatus,
        redacted: false,
        record: rec
      };
    });
  }

  adjudicateReviews(params: {
    reviewsDir: string;
    datasetDir: string;
    runId: string;
    datasetId: string;
    adjudicatorId: string;
    authorizedAdjudicatorIds: string[];
    reviewerAId: string;
    reviewerBId: string;
    adjudicatedScores: DimensionScores;
    finalDefects: DefectRecord[];
    finalBehaviorCoverage: BehaviorCoverageRecord[];
    adjudicatorRationale: string;
  }): AdjudicationRecord {
    if (!params.authorizedAdjudicatorIds.includes(params.adjudicatorId)) {
      throw new ForbiddenException(`User "${params.adjudicatorId}" is not authorized to adjudicate.`);
    }
    if (!params.adjudicatorRationale || !params.adjudicatorRationale.trim()) {
      throw new BadRequestException("Adjudicator rationale is required.");
    }

    const pathA = this.reviewFilePath(params.reviewsDir, params.runId, params.datasetId, params.reviewerAId);
    const pathB = this.reviewFilePath(params.reviewsDir, params.runId, params.datasetId, params.reviewerBId);
    if (!fs.existsSync(pathA) || !fs.existsSync(pathB)) {
      throw new NotFoundException("Both Reviewer A and Reviewer B reviews must exist before adjudication.");
    }

    const revA = JSON.parse(fs.readFileSync(pathA, "utf8")) as HumanReviewRecord;
    const revB = JSON.parse(fs.readFileSync(pathB, "utf8")) as HumanReviewRecord;
    if (revA.reviewStatus !== "submitted" || revB.reviewStatus !== "submitted") {
      throw new ConflictException("Both Reviewer A and Reviewer B must submit their reviews before adjudication.");
    }

    const scoreCheck = validateDimensionScores(params.adjudicatedScores, revA.repetitionCount, false);
    if (!scoreCheck.valid) {
      throw new BadRequestException(scoreCheck.errors.join(" "));
    }
    validateDefects(params.finalDefects);
    const item = loadGoldenDatasetItemById(params.datasetDir, params.datasetId);
    const covCheck = validateCoverageRecords(item, params.finalBehaviorCoverage);
    if (!covCheck.valid) {
      throw new BadRequestException(covCheck.errors.join(" "));
    }

    const scoreDifferences: Record<keyof DimensionScores, number | null> = {
      accuracy: null,
      completeness: null,
      groundedness: null,
      relevance: null,
      consistency: null,
      robustness: null
    };
    for (const dim of Object.keys(scoreDifferences) as Array<keyof DimensionScores>) {
      const a = revA.dimensionScores[dim];
      const b = revB.dimensionScores[dim];
      if (a !== null && a !== undefined && b !== null && b !== undefined) {
        scoreDifferences[dim] = Math.abs(a - b);
      }
    }

    const catsA = new Set<DefectCategory>(revA.defects.map((d) => d.category));
    const catsB = new Set<DefectCategory>(revB.defects.map((d) => d.category));
    const sharedCategories = [...catsA].filter((c) => catsB.has(c));

    const adjudication: AdjudicationRecord = {
      adjudicationId: randomUUID(),
      evaluationRunId: params.runId,
      datasetItemId: params.datasetId,
      adjudicatorId: params.adjudicatorId,
      reviewerAId: params.reviewerAId,
      reviewerBId: params.reviewerBId,
      reviewerAScores: revA.dimensionScores,
      reviewerBScores: revB.dimensionScores,
      scoreDifferences,
      defectDifferences: {
        onlyInReviewerA: revA.defects.filter((d) => !catsB.has(d.category)),
        onlyInReviewerB: revB.defects.filter((d) => !catsA.has(d.category)),
        sharedCategories
      },
      adjudicatedScores: params.adjudicatedScores,
      finalDefects: params.finalDefects,
      finalBehaviorCoverage: params.finalBehaviorCoverage,
      adjudicatorRationale: params.adjudicatorRationale,
      adjudicatedAt: new Date().toISOString()
    };

    writeAtomic(this.adjudicationFilePath(params.reviewsDir, params.runId, params.datasetId), adjudication);
    return adjudication;
  }
}
