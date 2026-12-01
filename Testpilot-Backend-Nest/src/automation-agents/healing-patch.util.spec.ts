import {
  applyConstrainedHealingPatch,
  parseAndValidatePatchProposal,
  sha256Script
} from "./healing-patch.util";

const BASELINE = [
  `import { test, expect } from "@playwright/test";`,
  `test("login", async ({ page }) => {`,
  `  await page.locator("#submit").click();`,
  `  await expect(page.getByText("Approved")).toBeVisible();`,
  `});`
].join("\n");

describe("healing-patch.util (Checkpoint 2 — Constrained Healing Patch)", () => {
  it("validates structured patch JSON and rejects malformed output", () => {
    expect(parseAndValidatePatchProposal("not json").ok).toBe(false);
    expect(parseAndValidatePatchProposal("{}").ok).toBe(false);
    expect(
      parseAndValidatePatchProposal(
        JSON.stringify({
          diagnosis: "Selector changed",
          rationale: "Button now uses data-testid",
          evidence: ["ARIA snapshot shows submit-btn"],
          edits: [
            {
              category: "locator",
              originalSnippet: `page.locator("#submit")`,
              replacementSnippet: `page.getByTestId("submit-btn")`,
              reason: "Use live testId"
            }
          ]
        })
      ).ok
    ).toBe(true);
  });

  it("rejects baseline hash mismatch", () => {
    const res = applyConstrainedHealingPatch({
      baselineScript: BASELINE,
      expectedBaselineHash: "sha256:wrong",
      proposal: {
        diagnosis: "Selector drift",
        rationale: "Update button",
        evidence: [],
        edits: [
          {
            category: "locator",
            originalSnippet: `page.locator("#submit")`,
            replacementSnippet: `page.getByTestId("submit-btn")`,
            reason: "Update"
          }
        ]
      }
    });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error).toContain("hash mismatch");
  });

  it("rejects missing and non-unique/ambiguous snippets", () => {
    const missing = applyConstrainedHealingPatch({
      baselineScript: BASELINE,
      proposal: {
        diagnosis: "d",
        rationale: "r",
        evidence: [],
        edits: [
          {
            category: "locator",
            originalSnippet: `page.locator("#does-not-exist")`,
            replacementSnippet: `page.getByTestId("x")`,
            reason: "fix"
          }
        ]
      }
    });
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(missing.error).toContain("not found");

    const dupBaseline = `${BASELINE}\n// page.locator("#submit")`;
    const ambiguous = applyConstrainedHealingPatch({
      baselineScript: dupBaseline,
      proposal: {
        diagnosis: "d",
        rationale: "r",
        evidence: [],
        edits: [
          {
            category: "locator",
            originalSnippet: `page.locator("#submit")`,
            replacementSnippet: `page.getByTestId("x")`,
            reason: "fix"
          }
        ]
      }
    });
    expect(ambiguous.ok).toBe(false);
    if (!ambiguous.ok) expect(ambiguous.error).toContain("ambiguous");
  });

  it("applies SAFE locator patch deterministically with hashes, diff, and metadata", () => {
    const hash = sha256Script(BASELINE);
    const res = applyConstrainedHealingPatch({
      baselineScript: BASELINE,
      expectedBaselineHash: hash,
      testcaseId: "tc-1",
      proposal: {
        diagnosis: "Submit button ID changed",
        rationale: "Live ARIA snapshot uses data-testid=submit-btn",
        evidence: ["Timeout waiting for #submit"],
        edits: [
          {
            category: "locator",
            originalSnippet: `page.locator("#submit")`,
            replacementSnippet: `page.getByTestId("submit-btn")`,
            reason: "Use verified testId"
          }
        ]
      }
    });

    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.integrity.classification).toBe("SAFE");
      expect(res.patchedScript).toContain(`page.getByTestId("submit-btn")`);
      expect(res.metadata.baselineHash).toBe(hash);
      expect(res.metadata.proposedHash).toMatch(/^sha256:/);
      expect(res.metadata.unifiedDiff).toContain(`-  await page.locator("#submit").click();`);
      expect(res.metadata.unifiedDiff).toContain(`+  await page.getByTestId("submit-btn").click();`);
      expect(res.metadata.patchStatus).toBe("applied");
    }
  });

  it("blocks patch that weakens or substitutes assertion semantics", () => {
    const blocked = applyConstrainedHealingPatch({
      baselineScript: BASELINE,
      proposal: {
        diagnosis: "Text changed",
        rationale: "App shows Pending",
        evidence: ["Received Pending"],
        edits: [
          {
            category: "locator",
            originalSnippet: `page.getByText("Approved")`,
            replacementSnippet: `page.getByText("Pending")`,
            reason: "Match new text"
          }
        ]
      }
    });

    expect(blocked.ok).toBe(false);
    if (!blocked.ok) {
      expect(blocked.integrity?.classification).toBe("BLOCKED");
      expect(blocked.metadata?.patchStatus).toBe("blocked");
    }
  });

  it("marks uncertain locator-only assertion change as REVIEW_REQUIRED", () => {
    const reviewReq = applyConstrainedHealingPatch({
      baselineScript: BASELINE,
      proposal: {
        diagnosis: "Status moved to .status",
        rationale: "Use CSS selector",
        evidence: ["Element missing"],
        edits: [
          {
            category: "locator",
            originalSnippet: `page.getByText("Approved")`,
            replacementSnippet: `page.locator(".status")`,
            reason: "Fallback to class selector"
          }
        ]
      }
    });

    expect(reviewReq.ok).toBe(true);
    if (reviewReq.ok) {
      expect(reviewReq.integrity.classification).toBe("REVIEW_REQUIRED");
      expect(reviewReq.metadata.classification).toBe("REVIEW_REQUIRED");
      expect(reviewReq.metadata.patchStatus).toBe("applied");
    }
  });
});
