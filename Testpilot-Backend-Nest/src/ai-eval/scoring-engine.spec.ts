import { calculateWeightedScore, validateDimensionScores } from "./scoring-engine";

describe("Scoring Engine (Phase 3)", () => {
  it("computes 100% weight basis when all 6 dimensions are scored (k >= 3)", () => {
    const res = calculateWeightedScore({
      accuracy: 5,
      completeness: 4,
      groundedness: 4,
      relevance: 5,
      consistency: 4,
      robustness: 5
    });
    expect(res.effectiveWeightSum).toBe(100);
    expect(res.excludedDimensions).toEqual([]);
    expect(res.overallScorePercent).toBe(90);
  });

  it("excludes Consistency (N/A) from numerator and denominator for k=1 (worked example 78.89%)", () => {
    const res = calculateWeightedScore({
      accuracy: 4,
      completeness: 4,
      groundedness: 3,
      relevance: 5,
      consistency: null,
      robustness: 4
    });
    expect(res.effectiveWeightSum).toBe(90);
    expect(res.dimensionsIncluded).toEqual([
      "accuracy",
      "completeness",
      "groundedness",
      "relevance",
      "robustness"
    ]);
    expect(res.excludedDimensions).toEqual(["consistency"]);
    expect(res.overallScorePercent).toBe(78.89);
    expect(res.nonEquivalenceDisclosure).toContain("not directly equivalent");
  });

  it("handles all-null scores without division by zero", () => {
    const res = calculateWeightedScore({
      accuracy: null,
      completeness: null,
      groundedness: null,
      relevance: null,
      consistency: null,
      robustness: null
    });
    expect(res.effectiveWeightSum).toBe(0);
    expect(res.overallScorePercent).toBeNull();
  });

  it("rejects out-of-range or non-integer scores", () => {
    expect(() =>
      calculateWeightedScore({
        accuracy: 6,
        completeness: 4,
        groundedness: 4,
        relevance: 4,
        consistency: null,
        robustness: 4
      })
    ).toThrow(/Invalid score/);

    const check = validateDimensionScores(
      {
        accuracy: 3.5,
        completeness: 4,
        groundedness: 4,
        relevance: 4,
        consistency: null,
        robustness: 4
      },
      1
    );
    expect(check.valid).toBe(false);
  });

  it("enforces Consistency = N/A when k < 3 and allows it when k >= 3", () => {
    const badK1 = validateDimensionScores(
      {
        accuracy: 4,
        completeness: 4,
        groundedness: 4,
        relevance: 4,
        consistency: 4,
        robustness: 4
      },
      1
    );
    expect(badK1.valid).toBe(false);

    const goodK3 = validateDimensionScores(
      {
        accuracy: 4,
        completeness: 4,
        groundedness: 4,
        relevance: 4,
        consistency: 4,
        robustness: 4
      },
      3
    );
    expect(goodK3.valid).toBe(true);
  });

  it("produces deterministic results across repeated calls", () => {
    const input = {
      accuracy: 4,
      completeness: 3,
      groundedness: 5,
      relevance: 4,
      consistency: null,
      robustness: 4
    };
    expect(calculateWeightedScore(input)).toEqual(calculateWeightedScore(input));
  });
});
