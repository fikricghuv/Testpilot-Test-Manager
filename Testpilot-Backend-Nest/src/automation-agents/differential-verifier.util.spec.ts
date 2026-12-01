import { analyzeAssertionIntegrity } from "./assertion-integrity.util";
import {
  assertVerificationEligibleForApproval,
  classifyBaselineOutcome,
  computeDifferentialSummary,
  evaluateTestCompleteness,
  parsePlaywrightReportMetrics,
  shouldRunRepeatVerification,
  type VerificationRunEvidence
} from "./differential-verifier.util";

function makeEvidence(overrides: Partial<VerificationRunEvidence> = {}): VerificationRunEvidence {
  return {
    phase: "BASELINE",
    runId: "run-1",
    testcaseId: "tc-1",
    scriptVersionId: "v1",
    scriptHash: "sha256:abc",
    timestamp: "2026-11-30T12:00:00Z",
    targetUrl: "https://example.com",
    targetOrigin: "https://example.com",
    environmentId: null,
    browser: "chromium",
    playwrightVersion: "1.65.1",
    executionConfigHash: "sha256:cfg-1",
    testDataHash: "sha256:data-1",
    authStateHash: null,
    passed: false,
    durationMs: 1200,
    discoveredTests: 1,
    executedTests: 1,
    passedTests: 0,
    failedTests: 1,
    skippedTests: 0,
    testTitles: ["login"],
    failureCategory: "selector_not_found",
    reporterComplete: true,
    errorMessage: "Timeout",
    ...overrides
  };
}

describe("differential-verifier.util (Checkpoint 3)", () => {
  const safeOrig = `test("login", async ({ page }) => { await page.locator("#old").click(); await expect(page.getByText("Ok")).toBeVisible(); });`;
  const safeHealed = `test("login", async ({ page }) => { await page.getByTestId("new").click(); await expect(page.getByText("Ok")).toBeVisible(); });`;

  it("classifies baseline outcomes: REPRODUCIBLE_FAILURE, FLAKY_BASELINE, ENVIRONMENT_FAILURE, INCONCLUSIVE", () => {
    expect(classifyBaselineOutcome(makeEvidence())).toBe("REPRODUCIBLE_FAILURE");
    expect(classifyBaselineOutcome(makeEvidence({ passed: true, failedTests: 0, passedTests: 1, failureCategory: null }))).toBe("FLAKY_BASELINE");
    expect(classifyBaselineOutcome(makeEvidence({ failureCategory: "network_error" }))).toBe("ENVIRONMENT_FAILURE");
    expect(classifyBaselineOutcome(makeEvidence({ reporterComplete: false, discoveredTests: 0 }))).toBe("INCONCLUSIVE");
  });

  it("detects skipped tests, missing tests, and environment mismatch in completeness checks", () => {
    const integrity = analyzeAssertionIntegrity(safeOrig, safeHealed);
    const baseline = makeEvidence();

    const skipped = evaluateTestCompleteness({
      baseline,
      candidate: makeEvidence({ phase: "HEALED_CANDIDATE", passed: true, passedTests: 0, failedTests: 0, skippedTests: 1 }),
      integrity
    });
    expect(skipped.passed).toBe(false);
    expect(skipped.unexpectedSkips).toBe(true);

    const missing = evaluateTestCompleteness({
      baseline: makeEvidence({ discoveredTests: 2, executedTests: 2 }),
      candidate: makeEvidence({ phase: "HEALED_CANDIDATE", passed: true, passedTests: 1, failedTests: 0, discoveredTests: 1, executedTests: 1 }),
      integrity
    });
    expect(missing.passed).toBe(false);
    expect(missing.missingTests).toBe(true);

    const envMismatch = evaluateTestCompleteness({
      baseline,
      candidate: makeEvidence({ phase: "HEALED_CANDIDATE", passed: true, targetUrl: "https://other.example.com" }),
      integrity
    });
    expect(envMismatch.passed).toBe(false);
    expect(envMismatch.environmentMismatch).toBe(true);
  });

  it("marks inconsistent repeat runs as FLAKY and ineligible for approval", () => {
    const integrity = analyzeAssertionIntegrity(safeOrig, safeHealed);
    const baseline = makeEvidence({ failureCategory: "timeout" });
    const policy = shouldRunRepeatVerification({ baselineOutcome: "REPRODUCIBLE_FAILURE", baseline, integrity });
    expect(policy.required).toBe(true);

    const summary = computeDifferentialSummary({
      baseline,
      candidate: makeEvidence({ phase: "HEALED_CANDIDATE", scriptVersionId: "v2", scriptHash: "sha256:v2", passed: true, passedTests: 1, failedTests: 0, failureCategory: null }),
      repeatRuns: [
        makeEvidence({ phase: "REPEAT_VERIFICATION", runId: "r2", scriptVersionId: "v2", scriptHash: "sha256:v2", passed: true, passedTests: 1, failedTests: 0, failureCategory: null }),
        makeEvidence({ phase: "REPEAT_VERIFICATION", runId: "r3", scriptVersionId: "v2", scriptHash: "sha256:v2", passed: false, passedTests: 0, failedTests: 1, failureCategory: "timeout" })
      ],
      repeatReason: policy.reason,
      integrity,
      oracleCompleteness: "complete"
    });

    expect(summary.finalOutcome).toBe("FLAKY");
    expect(summary.eligibleForApproval).toBe(false);
    expect(() =>
      assertVerificationEligibleForApproval({
        verificationSummary: summary,
        expectedVersionId: "v2",
        expectedScriptHash: "sha256:v2"
      })
    ).toThrow(/FLAKY/);
  });

  it("enforces hash & version binding on approval eligibility", () => {
    const integrity = analyzeAssertionIntegrity(safeOrig, safeHealed);
    const summary = computeDifferentialSummary({
      baseline: makeEvidence(),
      candidate: makeEvidence({ phase: "HEALED_CANDIDATE", scriptVersionId: "v2", scriptHash: "sha256:v2", passed: true, passedTests: 1, failedTests: 0, failureCategory: null }),
      repeatRuns: [],
      repeatReason: null,
      integrity,
      oracleCompleteness: "complete"
    });

    expect(summary.finalOutcome).toBe("VERIFIED_PASS");
    expect(summary.eligibleForApproval).toBe(true);

    expect(() =>
      assertVerificationEligibleForApproval({
        verificationSummary: summary,
        expectedVersionId: "v2",
        expectedScriptHash: "sha256:different"
      })
    ).toThrow(/scriptHash/);

    expect(() =>
      assertVerificationEligibleForApproval({
        verificationSummary: summary,
        expectedVersionId: "v3",
        expectedScriptHash: "sha256:v2"
      })
    ).toThrow(/different script version/);
  });

  it("Gate B: distinguishes SKIPPED, INCOMPLETE_REPORT, ENVIRONMENT_FAILURE, TIMEOUT, and PASS->PASS->PASS", () => {
    const integrity = analyzeAssertionIntegrity(safeOrig, safeHealed);
    const base = makeEvidence({ failureCategory: "timeout" });
    const cand = makeEvidence({ phase: "HEALED_CANDIDATE", scriptVersionId: "v2", scriptHash: "sha256:v2", passed: true, passedTests: 1, failedTests: 0, failureCategory: null });

    const passPass = computeDifferentialSummary({
      baseline: base,
      candidate: cand,
      repeatRuns: [
        makeEvidence({ phase: "REPEAT_VERIFICATION", runId: "r1", scriptVersionId: "v2", scriptHash: "sha256:v2", passed: true, passedTests: 1, failedTests: 0, failureCategory: null }),
        makeEvidence({ phase: "REPEAT_VERIFICATION", runId: "r2", scriptVersionId: "v2", scriptHash: "sha256:v2", passed: true, passedTests: 1, failedTests: 0, failureCategory: null })
      ],
      repeatReason: "Timeout",
      integrity,
      oracleCompleteness: "complete"
    });
    expect(passPass.finalOutcome).toBe("VERIFIED_PASS");
    expect(passPass.eligibleForApproval).toBe(true);

    const skippedRepeat = computeDifferentialSummary({
      baseline: base,
      candidate: cand,
      repeatRuns: [
        makeEvidence({ phase: "REPEAT_VERIFICATION", runId: "r1", scriptVersionId: "v2", scriptHash: "sha256:v2", passed: true, passedTests: 0, failedTests: 0, skippedTests: 1, failureCategory: null }),
        makeEvidence({ phase: "REPEAT_VERIFICATION", runId: "r2", scriptVersionId: "v2", scriptHash: "sha256:v2", passed: true, passedTests: 1, failedTests: 0, failureCategory: null })
      ],
      repeatReason: "Timeout",
      integrity,
      oracleCompleteness: "complete"
    });
    expect(skippedRepeat.finalOutcome).toBe("INTEGRITY_BLOCKED");
    expect(skippedRepeat.eligibleForApproval).toBe(false);

    const incompleteRepeat = computeDifferentialSummary({
      baseline: base,
      candidate: cand,
      repeatRuns: [
        makeEvidence({ phase: "REPEAT_VERIFICATION", runId: "r1", scriptVersionId: "v2", scriptHash: "sha256:v2", passed: false, passedTests: 0, failedTests: 0, discoveredTests: 0, executedTests: 0, reporterComplete: false, failureCategory: null }),
        makeEvidence({ phase: "REPEAT_VERIFICATION", runId: "r2", scriptVersionId: "v2", scriptHash: "sha256:v2", passed: true, passedTests: 1, failedTests: 0, failureCategory: null })
      ],
      repeatReason: "Timeout",
      integrity,
      oracleCompleteness: "complete"
    });
    expect(incompleteRepeat.finalOutcome).toBe("INCONCLUSIVE");
    expect(incompleteRepeat.eligibleForApproval).toBe(false);

    const envRepeat = computeDifferentialSummary({
      baseline: base,
      candidate: cand,
      repeatRuns: [
        makeEvidence({ phase: "REPEAT_VERIFICATION", runId: "r1", scriptVersionId: "v2", scriptHash: "sha256:v2", passed: false, passedTests: 0, failedTests: 1, failureCategory: "network_error" }),
        makeEvidence({ phase: "REPEAT_VERIFICATION", runId: "r2", scriptVersionId: "v2", scriptHash: "sha256:v2", passed: true, passedTests: 1, failedTests: 0, failureCategory: null })
      ],
      repeatReason: "Timeout",
      integrity,
      oracleCompleteness: "complete"
    });
    expect(envRepeat.finalOutcome).toBe("ENVIRONMENT_FAILURE");
    expect(envRepeat.eligibleForApproval).toBe(false);

    const missingRequiredRepeat = computeDifferentialSummary({
      baseline: base,
      candidate: cand,
      repeatRuns: [],
      repeatReason: "Timeout",
      integrity,
      oracleCompleteness: "complete"
    });
    expect(missingRequiredRepeat.eligibleForApproval).toBe(false);
  });

  it("Gate D: marks verification INCONCLUSIVE when browser, playwrightVersion, configHash, testDataHash, authStateHash, or identity fields mismatch/missing", () => {
    const integrity = analyzeAssertionIntegrity(safeOrig, safeHealed);
    const base = makeEvidence();
    const candBase = { phase: "HEALED_CANDIDATE" as const, scriptVersionId: "v2", scriptHash: "sha256:v2", passed: true, passedTests: 1, failedTests: 0, failureCategory: null };

    for (const badOverride of [
      { browser: "firefox" },
      { playwrightVersion: "1.64.0" },
      { executionConfigHash: "sha256:other-cfg" },
      { testDataHash: "sha256:other-data" },
      { authStateHash: "sha256:other-auth" },
      { environmentId: "env-prod" },
      { targetOrigin: "https://staging.example.com" },
      { targetUrl: "https://example.com/other-path" },
      { playwrightVersion: null },
      { targetOrigin: null }
    ]) {
      const res = computeDifferentialSummary({
        baseline: base,
        candidate: makeEvidence({ ...candBase, ...badOverride }),
        repeatRuns: [],
        repeatReason: null,
        integrity,
        oracleCompleteness: "complete"
      });
      expect(res.finalOutcome).toBe("INCONCLUSIVE");
      expect(res.eligibleForApproval).toBe(false);
    }
  });

  it("parses Playwright JSON reporter metrics accurately", () => {
    const report = {
      suites: [
        {
          specs: [
            { title: "case 1", tests: [{ results: [{ status: "passed", duration: 250 }] }] },
            { title: "case 2", tests: [{ results: [{ status: "skipped", duration: 0 }] }] }
          ]
        }
      ]
    };
    const parsed = parsePlaywrightReportMetrics(report, true, null, null, null);
    expect(parsed.reporterComplete).toBe(true);
    expect(parsed.discoveredTests).toBe(2);
    expect(parsed.passedTests).toBe(1);
    expect(parsed.skippedTests).toBe(1);
    expect(parsed.executedTests).toBe(1);
  });
});
