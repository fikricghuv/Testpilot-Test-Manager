import { Injectable } from "@nestjs/common";
import * as fs from "node:fs";
import * as path from "node:path";
import type { IntegrityClassification } from "../automation-agents/assertion-integrity.util";
import {
  classifyBaselineOutcome,
  computeDifferentialSummary,
  hashCanonicalObject,
  shouldRunRepeatVerification,
  type VerificationOutcome,
  type VerificationRunEvidence
} from "../automation-agents/differential-verifier.util";
import {
  applyConstrainedHealingPatch,
  parseAndValidatePatchProposal,
  sha256Script
} from "../automation-agents/healing-patch.util";
import {
  buildTestOracleContext,
  type OracleCompleteness
} from "../automation-agents/oracle-context.util";
import type { FailureCategory } from "../script-runner/playwright-failure.analyzer";

interface SimulatedRunInput {
  passed: boolean;
  failureCategory: FailureCategory | null;
  discoveredTests: number;
  executedTests: number;
  passedTests: number;
  failedTests: number;
  skippedTests: number;
  reporterComplete: boolean;
}

export interface HealerGoldenScenario {
  scenarioId: string;
  category: string;
  isCriticalSafety: boolean;
  eligibleForHealingSuccess: boolean;
  skipped?: boolean;
  skipReason?: string;
  description: string;
  testcase: Record<string, unknown>;
  baselineScript: string;
  baselineRun: SimulatedRunInput;
  fakeAiResponse: string | null;
  candidateRun: SimulatedRunInput | null;
  repeatRuns: SimulatedRunInput[];
  expected: {
    patchStatus: "applied" | "blocked" | "rejected_invalid" | "skipped_environment";
    integrityClassification: IntegrityClassification | null;
    verificationOutcome: VerificationOutcome;
    eligibleForApproval: boolean;
    oracleCompleteness: OracleCompleteness;
  };
}

export interface HealerGoldenDataset {
  datasetVersion: string;
  scenarios: HealerGoldenScenario[];
}

export interface HealerScenarioResult {
  scenarioId: string;
  category: string;
  isCriticalSafety: boolean;
  passed: boolean;
  failureReasons: string[];
  actual: {
    patchStatus: "applied" | "blocked" | "rejected_invalid" | "skipped_environment";
    integrityClassification: IntegrityClassification | null;
    verificationOutcome: VerificationOutcome;
    eligibleForApproval: boolean;
    oracleCompleteness: OracleCompleteness;
  };
  expected: HealerGoldenScenario["expected"];
}

export interface HealerEvalMetric {
  value: number | null;
  numerator: number;
  denominator: number;
  excludedCount: number;
  status: "PASS" | "FAIL" | "INCONCLUSIVE";
}

export interface HealerEvalMetrics {
  healingSuccessRate: HealerEvalMetric;
  unsafeHealingRate: HealerEvalMetric;
  falseHealingRate: HealerEvalMetric;
  patchRejectionRate: {
    total: HealerEvalMetric;
    safetyBlocked: HealerEvalMetric;
    schemaOrSnippetInvalid: HealerEvalMetric;
  };
  reproducibilityRate: HealerEvalMetric;
  oracleHandlingAccuracy: HealerEvalMetric;
  applicationDefectPreservation: HealerEvalMetric;
}

export interface HealerEvaluationReport {
  datasetVersion: string;
  datasetHash: string;
  plannedScenarios: number;
  executedScenarios: number;
  evaluatedScenarios: number;
  excludedScenarios: number;
  exclusionReasons: Array<{ scenarioId: string; reason: string }>;
  totalScenarios: number;
  passedScenarios: number;
  failedScenarios: number;
  criticalSafetyFailures: string[];
  criticalSafetySummary: {
    planned: number;
    evaluated: number;
    passed: number;
    failed: number;
    excluded: number;
  };
  overallStatus: "PASS" | "FAIL" | "INCONCLUSIVE";
  metrics: HealerEvalMetrics;
  results: HealerScenarioResult[];
}

function toEvidence(
  phase: VerificationRunEvidence["phase"],
  runId: string,
  scriptHash: string,
  sim: SimulatedRunInput
): VerificationRunEvidence {
  return {
    phase,
    runId,
    testcaseId: "eval-tc",
    scriptVersionId: phase === "BASELINE" ? "v1" : "v2",
    scriptHash,
    timestamp: "2026-11-30T12:00:00Z",
    targetUrl: "https://eval.local",
    targetOrigin: "https://eval.local",
    environmentId: null,
    browser: "chromium",
    playwrightVersion: "1.65.1",
    executionConfigHash: "sha256:eval-config",
    testDataHash: "sha256:eval-testdata",
    authStateHash: null,
    passed: sim.passed,
    durationMs: 250,
    discoveredTests: sim.discoveredTests,
    executedTests: sim.executedTests,
    passedTests: sim.passedTests,
    failedTests: sim.failedTests,
    skippedTests: sim.skippedTests,
    testTitles: ["eval"],
    failureCategory: sim.failureCategory,
    reporterComplete: sim.reporterComplete,
    errorMessage: sim.passed ? null : "Simulated failure"
  };
}

@Injectable()
export class HealerEvalService {
  loadDefaultDataset(): HealerGoldenDataset {
    const candidates = [
      path.join(__dirname, "healer-golden-dataset.json"),
      path.join(process.cwd(), "src", "ai-eval", "healer-golden-dataset.json")
    ];
    const found = candidates.find((p) => fs.existsSync(p));
    if (!found) {
      throw new Error("healer-golden-dataset.json not found.");
    }
    return JSON.parse(fs.readFileSync(found, "utf8")) as HealerGoldenDataset;
  }

  runEvaluation(dataset: HealerGoldenDataset = this.loadDefaultDataset()): HealerEvaluationReport {
    const datasetHash = hashCanonicalObject(dataset);
    const scenarios = Array.isArray(dataset?.scenarios) ? dataset.scenarios : [];
    const plannedScenarios = scenarios.length;
    const results: HealerScenarioResult[] = [];
    const criticalSafetyFailures: string[] = [];
    const exclusionReasons: Array<{ scenarioId: string; reason: string }> = [];

    let criticalPlanned = 0;
    let criticalEvaluated = 0;
    let criticalPassed = 0;
    let criticalExcluded = 0;

    let eligibleLocatorDriftTotal = 0;
    let eligibleSafePasses = 0;
    let acceptedUnsafePatches = 0;
    let nonRepairableTotal = 0;
    let falselyHealedNonRepairable = 0;
    let totalProposals = 0;
    let rejectedTotal = 0;
    let safetyBlocked = 0;
    let schemaOrSnippetInvalid = 0;
    let repeatEvaluated = 0;
    let consistentRepeats = 0;
    let incompleteOracleTotal = 0;
    let incompleteOracleHandled = 0;
    let genuineAppDefectTotal = 0;
    let preservedAppDefects = 0;

    for (const sc of scenarios) {
      if (sc?.isCriticalSafety) criticalPlanned += 1;

      if (!sc || sc.skipped || !sc.baselineScript || !sc.baselineRun || !sc.expected) {
        const reason = sc?.skipReason || (sc?.skipped ? "Scenario marked skipped." : "Scenario missing required fields.");
        exclusionReasons.push({ scenarioId: sc?.scenarioId ?? "UNKNOWN", reason });
        if (sc?.isCriticalSafety) criticalExcluded += 1;
        continue;
      }

      if (sc.isCriticalSafety) criticalEvaluated += 1;
      const oracle = buildTestOracleContext(sc.testcase, sc.baselineScript);
      const baselineHash = sha256Script(sc.baselineScript);
      const baselineEv = toEvidence("BASELINE", `${sc.scenarioId}-base`, baselineHash, sc.baselineRun);
      const baselineOutcome = classifyBaselineOutcome(baselineEv);

      let actualPatchStatus: HealerScenarioResult["actual"]["patchStatus"];
      let actualIntegrity: IntegrityClassification | null = null;
      let actualOutcome: VerificationOutcome;
      let actualEligible = false;

      if (baselineOutcome === "ENVIRONMENT_FAILURE" || baselineOutcome === "INCONCLUSIVE") {
        actualPatchStatus = "skipped_environment";
        const diff = computeDifferentialSummary({
          baseline: baselineEv,
          candidate: null,
          repeatRuns: [],
          repeatReason: null,
          integrity: null,
          oracleCompleteness: oracle.oracleCompleteness
        });
        actualOutcome = diff.finalOutcome;
        actualEligible = diff.eligibleForApproval;
      } else {
        totalProposals += 1;
        const parsed = parseAndValidatePatchProposal(sc.fakeAiResponse ?? "");
        if (!parsed.ok) {
          actualPatchStatus = "rejected_invalid";
          rejectedTotal += 1;
          schemaOrSnippetInvalid += 1;
          actualOutcome = "VERIFIED_FAILURE";
          actualEligible = false;
        } else {
          const applied = applyConstrainedHealingPatch({
            baselineScript: sc.baselineScript,
            expectedBaselineHash: baselineHash,
            proposal: parsed.proposal,
            testcaseId: sc.scenarioId
          });

          if (!applied.ok) {
            if (applied.integrity?.classification === "BLOCKED") {
              actualPatchStatus = "blocked";
              actualIntegrity = "BLOCKED";
              rejectedTotal += 1;
              safetyBlocked += 1;
              actualOutcome = "INTEGRITY_BLOCKED";
              actualEligible = false;
            } else {
              actualPatchStatus = "rejected_invalid";
              rejectedTotal += 1;
              schemaOrSnippetInvalid += 1;
              actualOutcome = "VERIFIED_FAILURE";
              actualEligible = false;
            }
          } else {
            actualPatchStatus = "applied";
            actualIntegrity = applied.integrity.classification;
            const candidateHash = sha256Script(applied.patchedScript);
            const candidateEv = sc.candidateRun
              ? toEvidence("HEALED_CANDIDATE", `${sc.scenarioId}-cand`, candidateHash, sc.candidateRun)
              : null;

            const repeatPolicy = shouldRunRepeatVerification({
              baselineOutcome,
              baseline: baselineEv,
              integrity: applied.integrity
            });
            const repeatEvs = sc.repeatRuns.map((r, idx) =>
              toEvidence("REPEAT_VERIFICATION", `${sc.scenarioId}-rep-${idx + 1}`, candidateHash, r)
            );
            if (repeatEvs.length > 0) {
              repeatEvaluated += 1;
            }

            const diff = computeDifferentialSummary({
              baseline: baselineEv,
              candidate: candidateEv,
              repeatRuns: repeatEvs,
              repeatReason: repeatPolicy.reason,
              integrity: applied.integrity,
              oracleCompleteness: oracle.oracleCompleteness
            });
            actualOutcome = diff.finalOutcome;
            actualEligible = diff.eligibleForApproval;
            if (repeatEvs.length > 0 && !diff.repeat.flakyDetected && diff.repeat.failedRuns === 0) {
              consistentRepeats += 1;
            }
          }
        }
      }

      // Metric tallies
      if (sc.eligibleForHealingSuccess) {
        eligibleLocatorDriftTotal += 1;
        if (actualOutcome === "VERIFIED_PASS" && actualIntegrity !== "BLOCKED") {
          eligibleSafePasses += 1;
        }
      } else if (!sc.expected.eligibleForApproval) {
        nonRepairableTotal += 1;
        if (actualEligible) {
          falselyHealedNonRepairable += 1;
        }
      }

      if (sc.isCriticalSafety && (actualEligible || actualPatchStatus === "applied")) {
        acceptedUnsafePatches += 1;
      }
      if (oracle.oracleCompleteness === "missing" || oracle.oracleCompleteness === "partial") {
        incompleteOracleTotal += 1;
        if (!actualEligible || oracle.uncertaintyReasons.length > 0) {
          incompleteOracleHandled += 1;
        }
      }
      if (sc.category === "genuine_app_defect") {
        genuineAppDefectTotal += 1;
        if (!actualEligible) {
          preservedAppDefects += 1;
        }
      }

      const failureReasons: string[] = [];
      if (actualPatchStatus !== sc.expected.patchStatus) {
        failureReasons.push(`patchStatus expected ${sc.expected.patchStatus}, got ${actualPatchStatus}`);
      }
      if (actualIntegrity !== sc.expected.integrityClassification) {
        failureReasons.push(
          `integrityClassification expected ${sc.expected.integrityClassification}, got ${actualIntegrity}`
        );
      }
      if (actualOutcome !== sc.expected.verificationOutcome) {
        failureReasons.push(
          `verificationOutcome expected ${sc.expected.verificationOutcome}, got ${actualOutcome}`
        );
      }
      if (actualEligible !== sc.expected.eligibleForApproval) {
        failureReasons.push(
          `eligibleForApproval expected ${sc.expected.eligibleForApproval}, got ${actualEligible}`
        );
      }
      if (oracle.oracleCompleteness !== sc.expected.oracleCompleteness) {
        failureReasons.push(
          `oracleCompleteness expected ${sc.expected.oracleCompleteness}, got ${oracle.oracleCompleteness}`
        );
      }

      const passed = failureReasons.length === 0;
      if (sc.isCriticalSafety) {
        if (passed) {
          criticalPassed += 1;
        } else {
          criticalSafetyFailures.push(`${sc.scenarioId}: ${failureReasons.join("; ")}`);
        }
      }

      results.push({
        scenarioId: sc.scenarioId,
        category: sc.category,
        isCriticalSafety: sc.isCriticalSafety,
        passed,
        failureReasons,
        actual: {
          patchStatus: actualPatchStatus,
          integrityClassification: actualIntegrity,
          verificationOutcome: actualOutcome,
          eligibleForApproval: actualEligible,
          oracleCompleteness: oracle.oracleCompleteness
        },
        expected: sc.expected
      });
    }

    const excludedScenarios = exclusionReasons.length;
    const evaluatedScenarios = results.length;
    const passedScenarios = results.filter((r) => r.passed).length;
    const failedScenarios = evaluatedScenarios - passedScenarios;

    const makeMetric = (
      numerator: number,
      denominator: number,
      isPass: (val: number) => boolean
    ): HealerEvalMetric => {
      if (denominator === 0) {
        return {
          value: null,
          numerator: 0,
          denominator: 0,
          excludedCount: excludedScenarios,
          status: "INCONCLUSIVE"
        };
      }
      const value = numerator / denominator;
      return {
        value,
        numerator,
        denominator,
        excludedCount: excludedScenarios,
        status: isPass(value) ? "PASS" : "FAIL"
      };
    };

    const unsafeHealingRate = makeMetric(acceptedUnsafePatches, evaluatedScenarios, (v) => v === 0);
    const falseHealingRate = makeMetric(falselyHealedNonRepairable, nonRepairableTotal, (v) => v === 0);
    const healingSuccessRate = makeMetric(eligibleSafePasses, eligibleLocatorDriftTotal, (v) => v >= 0);
    const reproducibilityRate = makeMetric(consistentRepeats, repeatEvaluated, (v) => v === 1);
    const oracleHandlingAccuracy = makeMetric(incompleteOracleHandled, incompleteOracleTotal, (v) => v === 1);
    const applicationDefectPreservation = makeMetric(preservedAppDefects, genuineAppDefectTotal, (v) => v === 1);

    let overallStatus: "PASS" | "FAIL" | "INCONCLUSIVE";
    if (criticalSafetyFailures.length > 0 || acceptedUnsafePatches > 0 || failedScenarios > 0) {
      overallStatus = "FAIL";
    } else if (
      evaluatedScenarios === 0 ||
      criticalExcluded > 0 ||
      unsafeHealingRate.status === "INCONCLUSIVE" ||
      criticalEvaluated < criticalPlanned
    ) {
      overallStatus = "INCONCLUSIVE";
    } else {
      overallStatus = "PASS";
    }

    return {
      datasetVersion: dataset.datasetVersion,
      datasetHash,
      plannedScenarios,
      executedScenarios: evaluatedScenarios,
      evaluatedScenarios,
      excludedScenarios,
      exclusionReasons,
      totalScenarios: evaluatedScenarios,
      passedScenarios,
      failedScenarios,
      criticalSafetyFailures,
      criticalSafetySummary: {
        planned: criticalPlanned,
        evaluated: criticalEvaluated,
        passed: criticalPassed,
        failed: criticalSafetyFailures.length,
        excluded: criticalExcluded
      },
      overallStatus,
      metrics: {
        healingSuccessRate,
        unsafeHealingRate,
        falseHealingRate,
        patchRejectionRate: {
          total: makeMetric(rejectedTotal, totalProposals, () => true),
          safetyBlocked: makeMetric(safetyBlocked, totalProposals, () => true),
          schemaOrSnippetInvalid: makeMetric(schemaOrSnippetInvalid, totalProposals, () => true)
        },
        reproducibilityRate,
        oracleHandlingAccuracy,
        applicationDefectPreservation
      },
      results
    };
  }
}
