import { validateGeneratedDrafts } from "./deterministic-validator";

describe("Deterministic Output Validator", () => {
  it("passes a clean valid draft", () => {
    const res = validateGeneratedDrafts({
      drafts: [
        {
          title: "Verify valid 6-digit OTP grants access",
          stepsJson: JSON.stringify([{ step: 1, action: "Submit 6-digit OTP 123456", expected: "User is logged in" }]),
          expectedSummary: "User is authenticated and redirected to dashboard.",
          priority: "P1",
          severity: "Critical"
        }
      ],
      fallbackFieldsByIndex: [[]],
      parseMode: "strict",
      salvagedCount: 0
    });
    expect(res.structuralPassRate).toBe(1);
    expect(res.invalidDraftIndices).toEqual([]);
    expect(res.warnings).toEqual([]);
  });

  it("marks draft invalid when normalization injected a fallback expectedSummary", () => {
    const res = validateGeneratedDrafts({
      drafts: [
        {
          title: "Check OTP",
          stepsJson: JSON.stringify([{ step: 1, action: "Enter OTP", expected: "OK" }]),
          expectedSummary: "The workflow behaves as expected.",
          priority: "P1",
          severity: "High"
        }
      ],
      fallbackFieldsByIndex: [["expectedSummary"]],
      parseMode: "strict",
      salvagedCount: 0
    });
    expect(res.structuralPassRate).toBe(0);
    expect(res.invalidDraftIndices).toEqual([0]);
    expect(res.draftErrors[0].layer).toBe("normalization_fallback");
    expect(res.draftErrors[0].code).toBe("FALLBACK_FIELD_USED");
  });

  it("flags empty steps, invalid priority, and salvage warnings", () => {
    const res = validateGeneratedDrafts({
      drafts: [
        {
          title: "Empty steps case",
          stepsJson: "[]",
          expectedSummary: "Should fail.",
          priority: "P0",
          severity: "High"
        }
      ],
      fallbackFieldsByIndex: [[]],
      parseMode: "salvaged",
      salvagedCount: 1
    });
    expect(res.invalidDraftIndices).toEqual([0]);
    expect(res.draftErrors.map((e) => e.code)).toEqual(["EMPTY_OR_INVALID_STEPS", "INVALID_PRIORITY"]);
    expect(res.warnings[0]).toContain("RESPONSE_SALVAGE_WARNING");
  });

  it("detects high-overlap intra-batch duplicate candidates", () => {
    const res = validateGeneratedDrafts({
      drafts: [
        {
          title: "Verify valid 6-digit OTP login succeeds",
          stepsJson: JSON.stringify([{ step: 1, action: "Enter email and valid 6-digit OTP", expected: "Login succeeds" }]),
          expectedSummary: "User logs in.",
          priority: "P1",
          severity: "High"
        },
        {
          title: "Verify valid 6-digit OTP login works",
          stepsJson: JSON.stringify([{ step: 1, action: "Enter email and valid 6-digit OTP", expected: "Login succeeds" }]),
          expectedSummary: "User logs in.",
          priority: "P1",
          severity: "High"
        }
      ],
      fallbackFieldsByIndex: [[], []],
      parseMode: "strict",
      salvagedCount: 0
    });
    expect(res.intraBatchDuplicateCandidates.length).toBe(1);
    expect(res.intraBatchDuplicateCandidates[0].indexA).toBe(0);
    expect(res.intraBatchDuplicateCandidates[0].indexB).toBe(1);
  });
});
