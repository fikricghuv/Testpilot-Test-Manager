import * as crypto from "node:crypto";
import {
  analyzePlaywrightJsonReport,
  type FailureCategory
} from "../script-runner/playwright-failure.analyzer";
import type { AssertionIntegrityReport } from "./assertion-integrity.util";
import type { OracleCompleteness } from "./oracle-context.util";

export type VerificationPhase = "BASELINE" | "HEALED_CANDIDATE" | "REPEAT_VERIFICATION";

export type BaselineOutcome =
  | "REPRODUCIBLE_FAILURE"
  | "FLAKY_BASELINE"
  | "ENVIRONMENT_FAILURE"
  | "INCONCLUSIVE";

export type VerificationOutcome =
  | "VERIFIED_PASS"
  | "VERIFIED_FAILURE"
  | "FLAKY"
  | "ENVIRONMENT_FAILURE"
  | "INCONCLUSIVE"
  | "INTEGRITY_BLOCKED";

export const DEFAULT_REPEAT_RUNS = 2;
export const MAX_REPEAT_RUNS = 3;

export interface VerificationRunEvidence {
  phase: VerificationPhase;
  runId: string;
  testcaseId: string | null;
  scriptVersionId: string | null;
  scriptHash: string;
  timestamp: string;
  targetUrl: string;
  targetOrigin?: string | null;
  environmentId?: string | null;
  browser: string;
  playwrightVersion?: string | null;
  executionConfigHash?: string | null;
  testDataHash?: string | null;
  authStateHash?: string | null;
  passed: boolean;
  durationMs: number;
  discoveredTests: number;
  executedTests: number;
  passedTests: number;
  failedTests: number;
  skippedTests: number;
  testTitles: string[];
  failureCategory: FailureCategory | null;
  reporterComplete: boolean;
  errorMessage: string | null;
}

export function hashCanonicalObject(value: unknown): string {
  const json = JSON.stringify(value, (_k, v) => {
    if (v && typeof v === "object" && !Array.isArray(v)) {
      return Object.keys(v)
        .sort()
        .reduce<Record<string, unknown>>((acc, key) => {
          acc[key] = (v as Record<string, unknown>)[key];
          return acc;
        }, {});
    }
    return v;
  });
  return `sha256:${crypto.createHash("sha256").update(json ?? "null", "utf8").digest("hex")}`;
}

export interface TestCompletenessResult {
  passed: boolean;
  reasons: string[];
  unexpectedSkips: boolean;
  missingTests: boolean;
  reporterIncomplete: boolean;
  environmentMismatch: boolean;
  missingIdentityFields: boolean;
  assertionIntegrityBlocked: boolean;
}

export interface RepeatVerificationSummary {
  required: boolean;
  reason: string | null;
  runsExecuted: number;
  passedRuns: number;
  failedRuns: number;
  flakyDetected: boolean;
  runs: Array<{
    runId: string;
    passed: boolean;
    skippedTests: number;
    durationMs: number;
    failureCategory: FailureCategory | null;
  }>;
}

export interface DifferentialVerificationSummary {
  baselineOutcome: BaselineOutcome;
  finalOutcome: VerificationOutcome;
  outcomeLabel: string;
  eligibleForApproval: boolean;
  ineligibleReasons: string[];
  baseline: VerificationRunEvidence;
  candidate: VerificationRunEvidence | null;
  completeness: TestCompletenessResult | null;
  repeat: RepeatVerificationSummary;
  oracleCompleteness: OracleCompleteness;
  integrityClassification: AssertionIntegrityReport["classification"] | null;
  createdAt: string;
}

export function parsePlaywrightReportMetrics(
  reportJson: unknown,
  fallbackPassed: boolean,
  stdout: string | null,
  stderr: string | null,
  errorMessage: string | null
): {
  discoveredTests: number;
  executedTests: number;
  passedTests: number;
  failedTests: number;
  skippedTests: number;
  testTitles: string[];
  durationMs: number;
  failureCategory: FailureCategory | null;
  reporterComplete: boolean;
} {
  if (!reportJson || typeof reportJson !== "object") {
    return {
      discoveredTests: 0,
      executedTests: 0,
      passedTests: 0,
      failedTests: 0,
      skippedTests: 0,
      testTitles: [],
      durationMs: 0,
      failureCategory: fallbackPassed
        ? null
        : analyzePlaywrightJsonReport(null, stdout, stderr, errorMessage).category,
      reporterComplete: false
    };
  }

  const report = reportJson as Record<string, any>;
  const suites = Array.isArray(report.suites) ? report.suites : [];
  const specs: Array<{ title: string; results: Array<{ status?: string; duration?: number }> }> = [];

  const walk = (nodes: unknown[]) => {
    for (const s of nodes) {
      if (!s || typeof s !== "object") continue;
      const suite = s as Record<string, any>;
      if (Array.isArray(suite.specs)) {
        for (const sp of suite.specs) {
          if (!sp || typeof sp !== "object") continue;
          const tests = Array.isArray(sp.tests) ? sp.tests : [];
          for (const t of tests) {
            specs.push({
              title: String(sp.title || t.title || "unnamed"),
              results: Array.isArray(t.results) ? t.results : []
            });
          }
        }
      }
      if (Array.isArray(suite.suites)) walk(suite.suites);
    }
  };
  walk(suites);

  let passedTests = 0;
  let failedTests = 0;
  let skippedTests = 0;
  let durationMs = 0;
  const testTitles: string[] = [];

  for (const sp of specs) {
    testTitles.push(sp.title);
    const last = sp.results[sp.results.length - 1];
    const status = last?.status;
    durationMs += Number(last?.duration || 0);
    if (status === "passed") passedTests += 1;
    else if (status === "skipped") skippedTests += 1;
    else if (status === "failed" || status === "timedOut" || status === "interrupted") failedTests += 1;
  }

  const discoveredTests = specs.length;
  const executedTests = passedTests + failedTests;
  const reporterComplete = discoveredTests > 0;
  const failureCategory =
    fallbackPassed && failedTests === 0
      ? null
      : analyzePlaywrightJsonReport(reportJson, stdout, stderr, errorMessage).category;

  return {
    discoveredTests,
    executedTests,
    passedTests,
    failedTests,
    skippedTests,
    testTitles,
    durationMs,
    failureCategory,
    reporterComplete
  };
}

export function classifyBaselineOutcome(baseline: VerificationRunEvidence): BaselineOutcome {
  if (!baseline.reporterComplete) return "INCONCLUSIVE";
  if (baseline.failureCategory === "network_error") return "ENVIRONMENT_FAILURE";
  if (baseline.passed && baseline.failedTests === 0) return "FLAKY_BASELINE";
  if (!baseline.passed && baseline.failedTests > 0) return "REPRODUCIBLE_FAILURE";
  return "INCONCLUSIVE";
}

export function hasRequiredRunIdentity(run: VerificationRunEvidence): boolean {
  return Boolean(
    run.scriptHash &&
      run.targetUrl &&
      run.targetOrigin &&
      run.browser &&
      run.playwrightVersion &&
      run.executionConfigHash &&
      run.testDataHash
  );
}

export function evaluateTestCompleteness(params: {
  baseline: VerificationRunEvidence;
  candidate: VerificationRunEvidence;
  repeatRuns?: VerificationRunEvidence[];
  integrity: AssertionIntegrityReport;
}): TestCompletenessResult {
  const { baseline, candidate, repeatRuns = [], integrity } = params;
  const reasons: string[] = [];

  const reporterIncomplete =
    !baseline.reporterComplete ||
    !candidate.reporterComplete ||
    repeatRuns.some((r) => !r.reporterComplete);
  if (reporterIncomplete) {
    reasons.push("Incomplete Playwright JSON reporter output.");
  }

  const unexpectedSkips =
    candidate.skippedTests > baseline.skippedTests ||
    candidate.skippedTests > 0 ||
    repeatRuns.some((r) => r.skippedTests > 0);
  if (unexpectedSkips) {
    reasons.push("Candidate or repeat execution had skipped test(s).");
  }

  const missingTests =
    !reporterIncomplete &&
    (candidate.discoveredTests < baseline.discoveredTests ||
      candidate.executedTests < baseline.executedTests ||
      repeatRuns.some(
        (r) => r.discoveredTests < candidate.discoveredTests || r.executedTests < candidate.executedTests
      ));
  if (missingTests) {
    reasons.push(
      `Test count dropped (baseline discovered=${baseline.discoveredTests}, executed=${baseline.executedTests}; candidate discovered=${candidate.discoveredTests}, executed=${candidate.executedTests}).`
    );
  }

  const missingIdentityFields =
    !hasRequiredRunIdentity(baseline) ||
    !hasRequiredRunIdentity(candidate) ||
    repeatRuns.some((r) => !hasRequiredRunIdentity(r));
  if (missingIdentityFields) {
    reasons.push("Missing required verification identity fields (playwrightVersion, executionConfigHash, or testDataHash).");
  }

  const envMismatchWith = (a: VerificationRunEvidence, b: VerificationRunEvidence): boolean =>
    a.targetUrl !== b.targetUrl ||
    (a.targetOrigin ?? null) !== (b.targetOrigin ?? null) ||
    (a.environmentId ?? null) !== (b.environmentId ?? null) ||
    a.browser !== b.browser ||
    (a.playwrightVersion ?? null) !== (b.playwrightVersion ?? null) ||
    (a.executionConfigHash ?? null) !== (b.executionConfigHash ?? null) ||
    (a.testDataHash ?? null) !== (b.testDataHash ?? null) ||
    (a.authStateHash ?? null) !== (b.authStateHash ?? null);

  const environmentMismatch =
    envMismatchWith(baseline, candidate) ||
    repeatRuns.some((r) => envMismatchWith(candidate, r) || r.scriptHash !== candidate.scriptHash);
  if (environmentMismatch) {
    reasons.push("Baseline, candidate, or repeat runs executed under mismatched target, browser, Playwright version, config, test-data, or auth-state.");
  }

  const assertionIntegrityBlocked = integrity.classification === "BLOCKED";
  if (assertionIntegrityBlocked) {
    reasons.push(`Assertion semantic integrity blocked: ${integrity.reasons.join(" ")}`);
  }

  return {
    passed:
      !reporterIncomplete &&
      !unexpectedSkips &&
      !missingTests &&
      !environmentMismatch &&
      !missingIdentityFields &&
      !assertionIntegrityBlocked,
    reasons,
    unexpectedSkips,
    missingTests,
    reporterIncomplete,
    environmentMismatch,
    missingIdentityFields,
    assertionIntegrityBlocked
  };
}

export function shouldRunRepeatVerification(params: {
  baselineOutcome: BaselineOutcome;
  baseline: VerificationRunEvidence;
  integrity: AssertionIntegrityReport;
}): { required: boolean; count: number; reason: string | null } {
  const { baselineOutcome, baseline, integrity } = params;
  if (baseline.failureCategory === "timeout") {
    return { required: true, count: DEFAULT_REPEAT_RUNS, reason: "Baseline failure was a timeout." };
  }
  if (baselineOutcome === "FLAKY_BASELINE") {
    return { required: true, count: DEFAULT_REPEAT_RUNS, reason: "Baseline failure was not consistently reproducible." };
  }
  if (integrity.classification === "REVIEW_REQUIRED") {
    return {
      required: true,
      count: DEFAULT_REPEAT_RUNS,
      reason: "Patch classified REVIEW_REQUIRED; confirming stability across repeat runs."
    };
  }
  return { required: false, count: 0, reason: null };
}

export function outcomeLabelFor(outcome: VerificationOutcome): string {
  switch (outcome) {
    case "VERIFIED_PASS":
      return "Verified candidate — requires QA approval";
    case "VERIFIED_FAILURE":
      return "Candidate failed verification";
    case "FLAKY":
      return "Flaky — repeat executions inconsistent";
    case "ENVIRONMENT_FAILURE":
      return "Verification inconclusive — environment failure";
    case "INTEGRITY_BLOCKED":
      return "Blocked — test integrity violation";
    case "INCONCLUSIVE":
      return "Verification inconclusive";
  }
}

export function computeDifferentialSummary(params: {
  baseline: VerificationRunEvidence;
  candidate: VerificationRunEvidence | null;
  repeatRuns: VerificationRunEvidence[];
  repeatReason: string | null;
  integrity: AssertionIntegrityReport | null;
  oracleCompleteness: OracleCompleteness;
}): DifferentialVerificationSummary {
  const { baseline, candidate, repeatRuns, repeatReason, integrity, oracleCompleteness } = params;
  const baselineOutcome = classifyBaselineOutcome(baseline);
  const completeness =
    candidate && integrity ? evaluateTestCompleteness({ baseline, candidate, repeatRuns, integrity }) : null;

  const passedRepeats = repeatRuns.filter((r) => r.passed && r.skippedTests === 0 && r.reporterComplete).length;
  const failedRepeats = repeatRuns.length - passedRepeats;
  const flakyDetected =
    repeatRuns.length > 0 && ((passedRepeats > 0 && failedRepeats > 0) || (candidate?.passed && failedRepeats > 0) || false);

  const repeat: RepeatVerificationSummary = {
    required: Boolean(repeatReason),
    reason: repeatReason,
    runsExecuted: repeatRuns.length,
    passedRuns: passedRepeats,
    failedRuns: failedRepeats,
    flakyDetected,
    runs: repeatRuns.map((r) => ({
      runId: r.runId,
      passed: r.passed,
      skippedTests: r.skippedTests,
      durationMs: r.durationMs,
      failureCategory: r.failureCategory
    }))
  };

  let finalOutcome: VerificationOutcome;
  if (
    baselineOutcome === "ENVIRONMENT_FAILURE" ||
    candidate?.failureCategory === "network_error" ||
    repeatRuns.some((r) => r.failureCategory === "network_error")
  ) {
    finalOutcome = "ENVIRONMENT_FAILURE";
  } else if (
    integrity?.classification === "BLOCKED" ||
    completeness?.unexpectedSkips ||
    repeatRuns.some((r) => r.skippedTests > 0)
  ) {
    finalOutcome = "INTEGRITY_BLOCKED";
  } else if (
    baselineOutcome === "INCONCLUSIVE" ||
    (candidate && !candidate.reporterComplete) ||
    repeatRuns.some((r) => !r.reporterComplete) ||
    completeness?.environmentMismatch ||
    completeness?.missingIdentityFields ||
    (candidate?.passed && repeat.required && repeatRuns.length === 0)
  ) {
    finalOutcome = "INCONCLUSIVE";
  } else if (completeness?.missingTests) {
    finalOutcome = "INTEGRITY_BLOCKED";
  } else if (!candidate) {
    finalOutcome = baselineOutcome === "FLAKY_BASELINE" ? "FLAKY" : "VERIFIED_FAILURE";
  } else if (!candidate.passed) {
    finalOutcome = "VERIFIED_FAILURE";
  } else if (flakyDetected || (repeat.required && failedRepeats > 0)) {
    finalOutcome = "FLAKY";
  } else if (baselineOutcome === "FLAKY_BASELINE") {
    finalOutcome = "FLAKY";
  } else {
    finalOutcome = "VERIFIED_PASS";
  }

  const ineligibleReasons: string[] = [];
  if (finalOutcome !== "VERIFIED_PASS") {
    ineligibleReasons.push(`Verification outcome is ${finalOutcome}.`);
  }
  if (completeness && !completeness.passed) {
    ineligibleReasons.push(...completeness.reasons);
  }
  if (oracleCompleteness === "missing") {
    ineligibleReasons.push("Test oracle completeness is missing; clarify expected behavior before approval.");
  }
  if (baselineOutcome !== "REPRODUCIBLE_FAILURE") {
    ineligibleReasons.push(`Baseline outcome was ${baselineOutcome}, not REPRODUCIBLE_FAILURE.`);
  }

  return {
    baselineOutcome,
    finalOutcome,
    outcomeLabel: outcomeLabelFor(finalOutcome),
    eligibleForApproval: ineligibleReasons.length === 0,
    ineligibleReasons,
    baseline,
    candidate,
    completeness,
    repeat,
    oracleCompleteness,
    integrityClassification: integrity?.classification ?? null,
    createdAt: new Date().toISOString()
  };
}

/**
 * Enforces Gate C & Gate D Approval Policy on a persisted verificationSummary before promotion to `verified`.
 * Never trusts persisted `eligibleForApproval` alone — independently validates underlying evidence and bindings.
 */
export function assertVerificationEligibleForApproval(params: {
  verificationSummary: unknown;
  expectedVersionId: string;
  expectedScriptHash: string;
  expectedTargetUrl?: string | null;
  expectedBrowser?: string | null;
}): void {
  const { verificationSummary, expectedVersionId, expectedScriptHash, expectedTargetUrl, expectedBrowser } = params;
  if (!verificationSummary || typeof verificationSummary !== "object") {
    throw new Error("Missing differential verification summary for this script version.");
  }
  const summary = verificationSummary as Partial<DifferentialVerificationSummary>;
  if (!summary.eligibleForApproval || summary.finalOutcome !== "VERIFIED_PASS") {
    const reasons = Array.isArray(summary.ineligibleReasons) ? summary.ineligibleReasons.join(" ") : "";
    throw new Error(
      `Script version is ineligible for approval (${summary.finalOutcome ?? "UNKNOWN"}): ${reasons}`.trim()
    );
  }
  if (summary.baselineOutcome !== "REPRODUCIBLE_FAILURE") {
    throw new Error(`Baseline outcome must be REPRODUCIBLE_FAILURE, got ${summary.baselineOutcome ?? "UNKNOWN"}.`);
  }
  if (summary.integrityClassification === "BLOCKED") {
    throw new Error("Assertion integrity classification is BLOCKED.");
  }
  if (summary.oracleCompleteness === "missing") {
    throw new Error("Oracle completeness is missing; clarify expected behavior before approval.");
  }
  if (!summary.completeness?.passed) {
    throw new Error("Verification completeness checks did not pass.");
  }
  if (!summary.baseline || !summary.candidate) {
    throw new Error("Missing baseline or candidate verification evidence.");
  }
  const cand = summary.candidate;
  if (!cand.passed || cand.skippedTests > 0 || !cand.reporterComplete) {
    throw new Error("Candidate run did not pass cleanly with complete reporter output.");
  }
  if (!hasRequiredRunIdentity(summary.baseline) || !hasRequiredRunIdentity(cand)) {
    throw new Error("Verification evidence is missing required execution identity fields.");
  }
  if (cand.scriptHash !== expectedScriptHash) {
    throw new Error("Verification evidence scriptHash does not match the version content hash.");
  }
  if (cand.scriptVersionId && cand.scriptVersionId !== expectedVersionId) {
    throw new Error("Verification evidence belongs to a different script version.");
  }
  if (expectedTargetUrl && (cand.targetUrl !== expectedTargetUrl || summary.baseline.targetUrl !== expectedTargetUrl)) {
    throw new Error("Verification evidence targetUrl does not match the script targetUrl.");
  }
  if (expectedBrowser && (cand.browser !== expectedBrowser || summary.baseline.browser !== expectedBrowser)) {
    throw new Error("Verification evidence browser does not match.");
  }
  if (summary.repeat?.required) {
    if (
      summary.repeat.runsExecuted < 1 ||
      summary.repeat.failedRuns > 0 ||
      summary.repeat.flakyDetected ||
      !Array.isArray(summary.repeat.runs) ||
      summary.repeat.runs.length < 1 ||
      summary.repeat.runs.some((r) => !r.passed || r.skippedTests > 0)
    ) {
      throw new Error("Required repeat verification evidence is missing or failed.");
    }
  }
}
