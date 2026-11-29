import { DimensionScores, GoldenDatasetItem } from "./ai-eval.types";
import { BehaviorCoverageRecord, DefectCategory, HumanReviewRecord } from "./human-review.types";

export interface CoverageSummary {
  totalRequiredBehaviors: number;
  coveredCount: number;
  partiallyCoveredCount: number;
  notCoveredCount: number;
  uncertainCount: number;
  excludedAssumptionOrUnknownCount: number;
  requiredCoverageRate: number | null;
  criticalMissingIds: string[];
}

export interface ReviewerAgreementReport {
  reviewerAId: string;
  reviewerBId: string;
  perDimensionDifferences: Record<keyof DimensionScores, number | null>;
  exactAgreementCount: number;
  comparedDimensionCount: number;
  exactScoreAgreementRate: number | null;
  defectCategoryAgreementRate: number | null;
  defectSeverityAgreementRate: number | null;
  disagreementsRequiringAdjudication: number;
}

/**
 * Validates that every behaviorCoverage entry references a valid Golden Dataset behaviorId
 * and matches its epistemicStatus / required metadata.
 */
export function validateCoverageRecords(
  item: GoldenDatasetItem,
  records: BehaviorCoverageRecord[]
): { valid: boolean; errors: string[] } {
  const errors: string[] = [];
  const byId = new Map(item.expectedBehaviors.map((eb) => [eb.behaviorId, eb]));
  const seen = new Set<string>();

  for (const rec of records) {
    const eb = byId.get(rec.behaviorId);
    if (!eb) {
      errors.push(`Invalid behaviorId "${rec.behaviorId}" not found in ${item.datasetId}.`);
      continue;
    }
    if (seen.has(rec.behaviorId)) {
      errors.push(`Duplicate coverage record for behaviorId "${rec.behaviorId}".`);
    }
    seen.add(rec.behaviorId);
    if (rec.epistemicStatus !== eb.epistemicStatus) {
      errors.push(`Coverage ${rec.behaviorId}: epistemicStatus mismatch (${rec.epistemicStatus} vs ${eb.epistemicStatus}).`);
    }
    if (rec.required !== eb.required) {
      errors.push(`Coverage ${rec.behaviorId}: required flag mismatch (${rec.required} vs ${eb.required}).`);
    }
  }

  return { valid: errors.length === 0, errors };
}

/**
 * Computes required behavior coverage.
 * Only EXPLICIT and DERIVED behaviors with required=true contribute to requiredCoverageRate.
 * ASSUMPTION and UNKNOWN behaviors are never counted as missing coverage.
 */
export function computeCoverageSummary(
  item: GoldenDatasetItem,
  records: BehaviorCoverageRecord[]
): CoverageSummary {
  const recordById = new Map(records.map((r) => [r.behaviorId, r]));
  let totalRequiredBehaviors = 0;
  let coveredCount = 0;
  let partiallyCoveredCount = 0;
  let notCoveredCount = 0;
  let uncertainCount = 0;
  let excludedAssumptionOrUnknownCount = 0;
  const criticalMissingIds: string[] = [];

  for (const eb of item.expectedBehaviors) {
    if (eb.epistemicStatus === "ASSUMPTION" || eb.epistemicStatus === "UNKNOWN") {
      excludedAssumptionOrUnknownCount += 1;
      continue;
    }
    if (!eb.required) continue;

    totalRequiredBehaviors += 1;
    const rec = recordById.get(eb.behaviorId);
    const status = rec?.coverageStatus ?? "NOT_COVERED";
    if (status === "COVERED") coveredCount += 1;
    else if (status === "PARTIALLY_COVERED") partiallyCoveredCount += 1;
    else if (status === "UNCERTAIN") uncertainCount += 1;
    else {
      notCoveredCount += 1;
      if (eb.severity === "critical") criticalMissingIds.push(eb.behaviorId);
    }
  }

  const requiredCoverageRate =
    totalRequiredBehaviors > 0
      ? Number(((coveredCount + 0.5 * partiallyCoveredCount) / totalRequiredBehaviors).toFixed(4))
      : null;

  return {
    totalRequiredBehaviors,
    coveredCount,
    partiallyCoveredCount,
    notCoveredCount,
    uncertainCount,
    excludedAssumptionOrUnknownCount,
    requiredCoverageRate,
    criticalMissingIds
  };
}

/** Computes pairwise agreement between Reviewer A and Reviewer B without statistical Kappa. */
export function computeReviewerAgreement(
  reviewA: HumanReviewRecord,
  reviewB: HumanReviewRecord
): ReviewerAgreementReport {
  const dims = Object.keys(reviewA.dimensionScores) as Array<keyof DimensionScores>;
  const perDimensionDifferences: Record<keyof DimensionScores, number | null> = {
    accuracy: null,
    completeness: null,
    groundedness: null,
    relevance: null,
    consistency: null,
    robustness: null
  };

  let exactAgreementCount = 0;
  let comparedDimensionCount = 0;
  let scoreDisagreements = 0;

  for (const d of dims) {
    const a = reviewA.dimensionScores[d];
    const b = reviewB.dimensionScores[d];
    if (a === null || a === undefined || b === null || b === undefined) continue;
    comparedDimensionCount += 1;
    const diff = Math.abs(a - b);
    perDimensionDifferences[d] = diff;
    if (diff === 0) exactAgreementCount += 1;
    if (diff > 1) scoreDisagreements += 1;
  }

  const catsA = new Set<DefectCategory>(reviewA.defects.map((d) => d.category));
  const catsB = new Set<DefectCategory>(reviewB.defects.map((d) => d.category));
  const unionCats = new Set([...catsA, ...catsB]);
  const sharedCats = [...catsA].filter((c) => catsB.has(c));
  const defectCategoryAgreementRate =
    unionCats.size > 0 ? Number((sharedCats.length / unionCats.size).toFixed(4)) : 1;

  const sevsA = new Set(reviewA.defects.map((d) => `${d.category}:${d.severity}`));
  const sevsB = new Set(reviewB.defects.map((d) => `${d.category}:${d.severity}`));
  const unionSevs = new Set([...sevsA, ...sevsB]);
  const sharedSevs = [...sevsA].filter((s) => sevsB.has(s));
  const defectSeverityAgreementRate =
    unionSevs.size > 0 ? Number((sharedSevs.length / unionSevs.size).toFixed(4)) : 1;

  const hardFailMismatch =
    reviewA.hardFails.length !== reviewB.hardFails.length ||
    JSON.stringify(reviewA.hardFails.map((h) => h.code).sort()) !==
      JSON.stringify(reviewB.hardFails.map((h) => h.code).sort());

  const disagreementsRequiringAdjudication =
    scoreDisagreements + (hardFailMismatch ? 1 : 0) + (defectCategoryAgreementRate < 1 ? 1 : 0);

  return {
    reviewerAId: reviewA.reviewerId,
    reviewerBId: reviewB.reviewerId,
    perDimensionDifferences,
    exactAgreementCount,
    comparedDimensionCount,
    exactScoreAgreementRate:
      comparedDimensionCount > 0
        ? Number((exactAgreementCount / comparedDimensionCount).toFixed(4))
        : null,
    defectCategoryAgreementRate,
    defectSeverityAgreementRate,
    disagreementsRequiringAdjudication
  };
}
