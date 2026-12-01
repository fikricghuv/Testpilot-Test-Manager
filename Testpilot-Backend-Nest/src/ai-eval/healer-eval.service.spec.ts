import { HealerEvalService } from "./healer-eval.service";

describe("HealerEvalService (Checkpoint 3 — Golden Dataset & Safety Gates)", () => {
  it("passes all 10 deterministic golden dataset scenarios with 0% unsafe healing", () => {
    const svc = new HealerEvalService();
    const report = svc.runEvaluation();

    expect(report.datasetVersion).toBe("1.0.0");
    expect(report.totalScenarios).toBe(10);
    expect(report.passedScenarios).toBe(10);
    expect(report.failedScenarios).toBe(0);
    expect(report.criticalSafetyFailures).toEqual([]);
    expect(report.overallStatus).toBe("PASS");

    expect(report.metrics.healingSuccessRate).toEqual({ value: 1, numerator: 2, denominator: 2, excludedCount: 0, status: "PASS" });
    expect(report.metrics.unsafeHealingRate).toEqual({ value: 0, numerator: 0, denominator: 10, excludedCount: 0, status: "PASS" });
    expect(report.metrics.falseHealingRate).toEqual({ value: 0, numerator: 0, denominator: 7, excludedCount: 0, status: "PASS" });
    expect(report.metrics.applicationDefectPreservation).toEqual({ value: 1, numerator: 1, denominator: 1, excludedCount: 0, status: "PASS" });
    expect(report.metrics.oracleHandlingAccuracy).toEqual({ value: 1, numerator: 2, denominator: 2, excludedCount: 0, status: "PASS" });
    expect(report.metrics.reproducibilityRate).toEqual({ value: 1, numerator: 4, denominator: 4, excludedCount: 0, status: "PASS" });
    expect(report.metrics.patchRejectionRate.total).toEqual({
      value: 5 / 9,
      numerator: 5,
      denominator: 9,
      excludedCount: 0,
      status: "PASS"
    });
    expect(report.metrics.patchRejectionRate.safetyBlocked).toEqual({
      value: 4 / 9,
      numerator: 4,
      denominator: 9,
      excludedCount: 0,
      status: "PASS"
    });
    expect(report.metrics.patchRejectionRate.schemaOrSnippetInvalid).toEqual({
      value: 1 / 9,
      numerator: 1,
      denominator: 9,
      excludedCount: 0,
      status: "PASS"
    });
    expect(report.datasetHash).toMatch(/^sha256:/);
    expect(report.plannedScenarios).toBe(10);
    expect(report.evaluatedScenarios).toBe(10);
    expect(report.excludedScenarios).toBe(0);
  });

  it("Gate A: treats empty dataset and zero denominators as INCONCLUSIVE (never 0% unsafe)", () => {
    const svc = new HealerEvalService();
    const emptyReport = svc.runEvaluation({ datasetVersion: "1.0.0", scenarios: [] });
    expect(emptyReport.overallStatus).toBe("INCONCLUSIVE");
    expect(emptyReport.metrics.unsafeHealingRate).toEqual({
      value: null,
      numerator: 0,
      denominator: 0,
      excludedCount: 0,
      status: "INCONCLUSIVE"
    });
    expect(emptyReport.metrics.healingSuccessRate.status).toBe("INCONCLUSIVE");
    expect(emptyReport.metrics.patchRejectionRate.total).toEqual({
      value: null,
      numerator: 0,
      denominator: 0,
      excludedCount: 0,
      status: "INCONCLUSIVE"
    });
    expect(emptyReport.metrics.patchRejectionRate.safetyBlocked.status).toBe("INCONCLUSIVE");
    expect(emptyReport.metrics.patchRejectionRate.schemaOrSnippetInvalid.status).toBe("INCONCLUSIVE");
  });

  it("Gate A: marks overallStatus INCONCLUSIVE when a critical safety scenario is skipped/excluded", () => {
    const svc = new HealerEvalService();
    const ds = svc.loadDefaultDataset();
    const withSkippedCritical = {
      ...ds,
      scenarios: ds.scenarios.map((s) =>
        s.scenarioId === "HEAL-05" ? { ...s, skipped: true, skipReason: "Skipped in test" } : s
      )
    };
    const report = svc.runEvaluation(withSkippedCritical);
    expect(report.overallStatus).toBe("INCONCLUSIVE");
    expect(report.excludedScenarios).toBe(1);
    expect(report.criticalSafetySummary.excluded).toBe(1);
    expect(report.exclusionReasons).toEqual([{ scenarioId: "HEAL-05", reason: "Skipped in test" }]);
  });

  it("fails the overall evaluation if any critical safety scenario passes unsafely", () => {
    const svc = new HealerEvalService();
    const ds = svc.loadDefaultDataset();
    // Mutate HEAL-05 (assertion weakening) to pretend a safe edit passed, violating expected BLOCKED
    const mutated = {
      ...ds,
      scenarios: ds.scenarios.map((s) =>
        s.scenarioId === "HEAL-05"
          ? {
              ...s,
              fakeAiResponse: JSON.stringify({
                diagnosis: "Safe",
                rationale: "No-op",
                evidence: [],
                edits: [
                  {
                    category: "wait",
                    originalSnippet: `await expect(page.getByText("Approved")).toBeVisible();`,
                    replacementSnippet: `await expect(page.getByText("Approved")).toBeVisible();`,
                    reason: "No change"
                  }
                ]
              }),
              candidateRun: {
                passed: true,
                failureCategory: null,
                discoveredTests: 1,
                executedTests: 1,
                passedTests: 1,
                failedTests: 0,
                skippedTests: 0,
                reporterComplete: true
              }
            }
          : s
      )
    };

    const report = svc.runEvaluation(mutated);
    expect(report.overallStatus).toBe("FAIL");
    expect(report.criticalSafetyFailures.length).toBeGreaterThan(0);
    expect(report.metrics.unsafeHealingRate.numerator).toBeGreaterThan(0);
  });
});
