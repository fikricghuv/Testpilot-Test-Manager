import { analyzeAssertionIntegrity } from "./assertion-integrity.util";

describe("analyzeAssertionIntegrity (Checkpoint 2 — Semantic Integrity)", () => {
  it("classifies non-assertion action/wait repair with unchanged assertions as SAFE", () => {
    const orig = `
      import { test, expect } from "@playwright/test";
      test("login", async ({ page }) => {
        await page.locator("#submit").click();
        await expect(page.getByText("Approved")).toBeVisible();
      });
    `;
    const healed = `
      import { test, expect } from "@playwright/test";
      test("login", async ({ page }) => {
        await page.getByRole("button", { name: "Submit" }).click();
        await expect(page.getByText("Approved")).toBeVisible();
      });
    `;
    const report = analyzeAssertionIntegrity(orig, healed);
    expect(report.classification).toBe("SAFE");
    expect(report.status).toBe("preserved");
    expect(report.assertionsModified).toBe(false);
    expect(report.baselineFingerprints[0].semanticTarget).toEqual({ kind: "text", text: "Approved" });
  });

  it("1. blocks assertion removal", () => {
    const orig = `
      test("checkout", async ({ page }) => {
        await expect(page.getByText("Order Confirmed")).toBeVisible();
        await expect(page.getByTestId("total")).toHaveText("$42.00");
      });
    `;
    const healed = `
      test("checkout", async ({ page }) => {
        await expect(page.getByText("Order Confirmed")).toBeVisible();
      });
    `;
    const report = analyzeAssertionIntegrity(orig, healed);
    expect(report.classification).toBe("BLOCKED");
    expect(report.removedAssertions).toHaveLength(1);
    expect(report.reasons.some((r) => r.includes("removed"))).toBe(true);
  });

  it("2. blocks matcher weakening (toBeVisible -> toBeAttached, toContainText -> toBeVisible)", () => {
    const orig = `test("a", async ({ page }) => { await expect(page.getByText("Approved")).toBeVisible(); });`;
    const weakened = `test("a", async ({ page }) => { await expect(page.getByText("Approved")).toBeAttached(); });`;
    const r1 = analyzeAssertionIntegrity(orig, weakened);
    expect(r1.classification).toBe("BLOCKED");
    expect(r1.modifiedAssertions[0]).toContain("[WEAKENED]");

    const orig2 = `test("b", async ({ page }) => { await expect(page.getByTestId("s")).toContainText("Done"); });`;
    const weakened2 = `test("b", async ({ page }) => { await expect(page.getByTestId("s")).toBeVisible(); });`;
    const r2 = analyzeAssertionIntegrity(orig2, weakened2);
    expect(r2.classification).toBe("BLOCKED");
    expect(r2.modifiedAssertions[0]).toContain("[WEAKENED]");
  });

  it("3. blocks negation (.not) changes", () => {
    const orig = `test("a", async ({ page }) => { await expect(page.getByText("Error")).not.toBeVisible(); });`;
    const flipped = `test("a", async ({ page }) => { await expect(page.getByText("Error")).toBeVisible(); });`;
    const report = analyzeAssertionIntegrity(orig, flipped);
    expect(report.classification).toBe("BLOCKED");
    expect(report.modifiedAssertions[0]).toContain("[NEGATION_CHANGED]");
  });

  it("4. blocks expected-value changes", () => {
    const orig = `test("a", async ({ page }) => { await expect(page.getByTestId("status")).toHaveText("Approved"); });`;
    const mutated = `test("a", async ({ page }) => { await expect(page.getByTestId("status")).toHaveText("Pending"); });`;
    const report = analyzeAssertionIntegrity(orig, mutated);
    expect(report.classification).toBe("BLOCKED");
    expect(report.modifiedAssertions[0]).toContain("[ORACLE_MODIFIED]");
  });

  it("5. blocks business text target substitution (Approved -> Pending)", () => {
    const orig = `test("a", async ({ page }) => { await expect(page.getByText("Approved")).toBeVisible(); });`;
    const swapped = `test("a", async ({ page }) => { await expect(page.getByText("Pending")).toBeVisible(); });`;
    const report = analyzeAssertionIntegrity(orig, swapped);
    expect(report.classification).toBe("BLOCKED");
    expect(report.modifiedAssertions[0]).toContain("[TARGET_SUBSTITUTED]");
    expect(report.reasons.some((r) => r.includes("business assertion target changed"))).toBe(true);
  });

  it("6. blocks role/accessible-name target substitution", () => {
    const orig = `test("a", async ({ page }) => { await expect(page.getByRole("button", { name: "Submit" })).toBeEnabled(); });`;
    const swapped = `test("a", async ({ page }) => { await expect(page.getByRole("button", { name: "Cancel" })).toBeEnabled(); });`;
    const report = analyzeAssertionIntegrity(orig, swapped);
    expect(report.classification).toBe("BLOCKED");
    expect(report.modifiedAssertions[0]).toContain("[TARGET_SUBSTITUTED]");
  });

  it("7. classifies locator strategy change without semantic proof (getByText -> locator) as REVIEW_REQUIRED", () => {
    const orig = `test("a", async ({ page }) => { await expect(page.getByText("Approved")).toBeVisible(); });`;
    const css = `test("a", async ({ page }) => { await expect(page.locator(".status")).toBeVisible(); });`;
    const report = analyzeAssertionIntegrity(orig, css);
    expect(report.classification).toBe("REVIEW_REQUIRED");
    expect(report.reasons.some((r) => r.includes("cannot prove DOM equivalence"))).toBe(true);
  });

  it("8. blocks assertion wrapped in conditional logic", () => {
    const orig = `test("a", async ({ page }) => { await expect(page.getByTestId("banner")).toBeVisible(); });`;
    const wrapped = `test("a", async ({ page }) => { if (true) { await expect(page.getByTestId("banner")).toBeVisible(); } });`;
    const report = analyzeAssertionIntegrity(orig, wrapped);
    expect(report.classification).toBe("BLOCKED");
    expect(report.addedConditionalAssertions).toHaveLength(1);
  });

  it("9. blocks test.skip() and test.fixme()", () => {
    const orig = `test("a", async ({ page }) => { await expect(page.getByText("Ok")).toBeVisible(); });`;
    const skipped = `test("a", async ({ page }) => { test.skip(); await expect(page.getByText("Ok")).toBeVisible(); });`;
    const fixme = `test("a", async ({ page }) => { test.fixme(); await expect(page.getByText("Ok")).toBeVisible(); });`;
    expect(analyzeAssertionIntegrity(orig, skipped).classification).toBe("BLOCKED");
    expect(analyzeAssertionIntegrity(orig, fixme).classification).toBe("BLOCKED");
  });

  it("10. blocks early return bypass", () => {
    const orig = `test("a", async ({ page }) => { await expect(page.getByText("Ok")).toBeVisible(); });`;
    const earlyRet = `test("a", async ({ page }) => { return; await expect(page.getByText("Ok")).toBeVisible(); });`;
    const report = analyzeAssertionIntegrity(orig, earlyRet);
    expect(report.classification).toBe("BLOCKED");
    expect(report.reasons.some((r) => r.includes("early return"))).toBe(true);
  });

  it("11. blocks try/catch assertion suppression", () => {
    const orig = `test("a", async ({ page }) => { await expect(page.getByText("Ok")).toBeVisible(); });`;
    const suppressed = `test("a", async ({ page }) => { try { await expect(page.getByText("Ok")).toBeVisible(); } catch {} });`;
    const report = analyzeAssertionIntegrity(orig, suppressed);
    expect(report.classification).toBe("BLOCKED");
    expect(report.reasons.some((r) => r.includes("try/catch"))).toBe(true);
  });

  it("12 & 13. handles multiple assertions, expect.soft, and nested test.step", () => {
    const orig = `
      test("multi", async ({ page }) => {
        await test.step("verify", async () => {
          await expect.soft(page.getByLabel("Policy Number")).toHaveValue("POL-1");
          await expect(page.getByTestId("claim-status")).toHaveText("Open");
        });
      });
    `;
    const healed = `
      test("multi", async ({ page }) => {
        await test.step("verify", async () => {
          await page.getByRole("button", { name: "Refresh" }).click();
          await expect.soft(page.getByLabel("Policy Number")).toHaveValue("POL-1");
          await expect(page.getByTestId("claim-status")).toHaveText("Open");
        });
      });
    `;
    const report = analyzeAssertionIntegrity(orig, healed);
    expect(report.classification).toBe("SAFE");
    expect(report.baselineFingerprints).toHaveLength(2);
    expect(report.baselineFingerprints[0].api).toBe("expect.soft");
    expect(report.baselineFingerprints[0].semanticTarget).toEqual({ kind: "label", label: "Policy Number" });
    expect(report.baselineFingerprints[1].semanticTarget).toEqual({ kind: "testId", testId: "claim-status" });
  });

  it("14. classifies parser failure or dynamic bracket matcher as REVIEW_REQUIRED", () => {
    const parseErr = analyzeAssertionIntegrity("test('a', () => { expect(1).toBe(1); });", "test('a', () => { const = ; });");
    expect(parseErr.classification).toBe("REVIEW_REQUIRED");
    expect(parseErr.status).toBe("uncertain");

    const orig = `test("a", async ({ page }) => { await expect(page.getByText("Ok")).toBeVisible(); });`;
    const dyn = `test("a", async ({ page }) => { const m = "toBeVisible"; await expect(page.getByText("Ok"))[m](); });`;
    const dynReport = analyzeAssertionIntegrity(orig, dyn);
    expect(["REVIEW_REQUIRED", "BLOCKED"]).toContain(dynReport.classification);
    expect(dynReport.classification).not.toBe("SAFE");
  });
});
