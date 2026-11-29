import { DimensionScores } from "./ai-eval.types";

export const DIMENSION_WEIGHTS: Record<keyof DimensionScores, number> = {
  accuracy: 25,
  completeness: 20,
  groundedness: 20,
  relevance: 15,
  consistency: 10,
  robustness: 10
};

export interface ScoreCalculationResult {
  overallScorePercent: number | null;
  effectiveWeightSum: number;
  dimensionsIncluded: Array<keyof DimensionScores>;
  excludedDimensions: Array<keyof DimensionScores>;
  dimensionPercentages: Record<keyof DimensionScores, number | null>;
  nonEquivalenceDisclosure: string;
}

/**
 * Validates that every submitted dimension score is an integer 1..5,
 * and enforces Consistency = null (N/A) when repetitionCount < 3.
 */
export function validateDimensionScores(
  scores: Record<keyof DimensionScores, number | null>,
  repetitionCount: number,
  allowPartialDraft = false
): { valid: boolean; errors: string[] } {
  const errors: string[] = [];

  if (repetitionCount < 3 && scores.consistency !== null && scores.consistency !== undefined) {
    errors.push("consistencyScore must be null (N/A) when repetitionCount < 3.");
  }

  for (const dim of Object.keys(DIMENSION_WEIGHTS) as Array<keyof DimensionScores>) {
    const val = scores[dim];
    if (val === null || val === undefined) {
      if (dim === "consistency" && repetitionCount < 3) continue;
      if (!allowPartialDraft) {
        errors.push(`${dim}Score is required on submitted reviews.`);
      }
      continue;
    }
    if (!Number.isInteger(val) || val < 1 || val > 5) {
      errors.push(`${dim}Score must be an integer between 1 and 5 (got ${val}).`);
    }
  }

  return { valid: errors.length === 0, errors };
}

/**
 * Deterministic weighted score engine (Phase 2.2.1):
 * Excludes N/A (null) dimensions from both numerator and denominator,
 * never treats N/A as 0, and prevents division by zero.
 */
export function calculateWeightedScore(
  scores: Record<keyof DimensionScores, number | null>
): ScoreCalculationResult {
  let numerator = 0;
  let denominator = 0;
  const dimensionsIncluded: Array<keyof DimensionScores> = [];
  const excludedDimensions: Array<keyof DimensionScores> = [];
  const dimensionPercentages: Record<keyof DimensionScores, number | null> = {
    accuracy: null,
    completeness: null,
    groundedness: null,
    relevance: null,
    consistency: null,
    robustness: null
  };

  for (const dim of Object.keys(DIMENSION_WEIGHTS) as Array<keyof DimensionScores>) {
    const val = scores[dim];
    const weight = DIMENSION_WEIGHTS[dim];
    if (val === null || val === undefined) {
      excludedDimensions.push(dim);
      continue;
    }
    if (typeof val !== "number" || Number.isNaN(val) || val < 1 || val > 5) {
      throw new Error(`Invalid score ${val} for dimension "${dim}"; expected 1..5 or null.`);
    }
    const pct = Number(((val / 5) * 100).toFixed(2));
    dimensionPercentages[dim] = pct;
    dimensionsIncluded.push(dim);
    numerator += weight * ((val / 5) * 100);
    denominator += weight;
  }

  const overallScorePercent =
    denominator > 0 ? Number((numerator / denominator).toFixed(2)) : null;

  const nonEquivalenceDisclosure =
    denominator < 100
      ? `Scores on a ${denominator}% effective weight basis (excluded: ${excludedDimensions.join(", ") || "none"}) are not directly equivalent to 100% multi-run scores.`
      : "All 6 dimensions included (100% effective weight basis).";

  return {
    overallScorePercent,
    effectiveWeightSum: denominator,
    dimensionsIncluded,
    excludedDimensions,
    dimensionPercentages,
    nonEquivalenceDisclosure
  };
}
