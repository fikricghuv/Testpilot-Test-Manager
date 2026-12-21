export interface CapturedAssertion {
  kind: "expect" | "step";
  title: string;
  subtitle?: string | null;
  status: "passed" | "failed";
  line?: number | null;
  column?: number | null;
  error?: string | null;
}

export interface AssertionActualResultSummary {
  text: string;
  hasFailedAssertion: boolean;
  totalAssertions: number;
}

interface RawAssertionReport {
  tests?: Array<{
    title?: string;
    status?: string;
    assertions?: CapturedAssertion[];
  }>;
}

interface PlaywrightJsonStep {
  title?: string;
  category?: string;
  error?: { message?: string };
  location?: { line?: number; column?: number };
  steps?: PlaywrightJsonStep[];
}

/**
 * Minimal, zero-dependency Playwright custom reporter (CommonJS) written into
 * each ephemeral run directory so `expect()` assertions are captured even when
 * Playwright's built-in JSON reporter omits `category === "expect"` steps.
 */
export const PLAYWRIGHT_ASSERTIONS_REPORTER_SCRIPT = `
const fs = require("fs");

class RuangQaAssertionsReporter {
  constructor(options = {}) {
    this.outputFile = options.outputFile || "assertions.json";
    this.byKey = new Map();
    this.order = [];
  }

  onTestBegin(test, result) {
    const key = test.id + "::" + (result.retry || 0);
    if (!this.byKey.has(key)) {
      this.byKey.set(key, {
        testId: test.id,
        title: test.title || "",
        retry: result.retry || 0,
        status: "unknown",
        assertions: []
      });
      this.order.push(key);
    }
  }

  onStepEnd(test, result, step) {
    const category = step && typeof step.category === "string" ? step.category : "";
    if (category !== "expect" && category !== "test.step") return;
    const key = test.id + "::" + (result.retry || 0);
    let entry = this.byKey.get(key);
    if (!entry) {
      entry = {
        testId: test.id,
        title: test.title || "",
        retry: result.retry || 0,
        status: "unknown",
        assertions: []
      };
      this.byKey.set(key, entry);
      this.order.push(key);
    }
    const errMsg = step.error && step.error.message ? String(step.error.message).slice(0, 800) : null;
    entry.assertions.push({
      kind: category === "expect" ? "expect" : "step",
      title: typeof step.title === "string" ? step.title : "",
      subtitle: typeof step.subtitle === "string" && step.subtitle.trim() ? step.subtitle.trim() : null,
      status: step.error ? "failed" : "passed",
      line: step.location && typeof step.location.line === "number" ? step.location.line : null,
      column: step.location && typeof step.location.column === "number" ? step.location.column : null,
      error: errMsg
    });
  }

  onTestEnd(test, result) {
    const key = test.id + "::" + (result.retry || 0);
    const entry = this.byKey.get(key);
    if (entry) {
      entry.status = result.status || "unknown";
    }
  }

  onEnd() {
    const latestByTestId = new Map();
    for (const key of this.order) {
      const entry = this.byKey.get(key);
      if (!entry) continue;
      const prev = latestByTestId.get(entry.testId);
      if (!prev || entry.retry >= prev.retry) {
        latestByTestId.set(entry.testId, entry);
      }
    }
    const payload = {
      tests: Array.from(latestByTestId.values()).map((t) => ({
        title: t.title,
        status: t.status,
        assertions: t.assertions
      }))
    };
    try {
      fs.writeFileSync(this.outputFile, JSON.stringify(payload, null, 2), "utf8");
    } catch {
      // Best-effort reporter; runner falls back to standard Playwright JSON report.
    }
  }
}

module.exports = RuangQaAssertionsReporter;
`.trimStart();

function stripAnsi(str: string): string {
  return str.replace(/\u001b\[[0-9;]*m/g, "");
}

function isGenericExpectTitle(title: string): boolean {
  const trimmed = title.trim();
  if (!trimmed) return true;
  return (
    /^expect\s+["']?[\w.]+["']?$/i.test(trimmed) ||
    /^expect\.\w+$/i.test(trimmed)
  );
}

function extractScriptExpressionAtLine(scriptContent: string | null, line: number | null | undefined): string | null {
  if (!scriptContent || !line || line < 1) return null;
  const lines = scriptContent.split(/\r?\n/);
  const idx = line - 1;
  if (idx < 0 || idx >= lines.length) return null;

  const first = lines[idx]?.trim() ?? "";
  if (!first) return null;

  let snippet = first;
  if (/expect\s*\(/.test(first) && !first.includes(";")) {
    let openParens = (first.match(/\(/g) || []).length - (first.match(/\)/g) || []).length;
    for (let next = idx + 1; next < Math.min(lines.length, idx + 4) && openParens > 0; next++) {
      const nextLine = (lines[next] ?? "").trim();
      snippet += " " + nextLine;
      openParens += (nextLine.match(/\(/g) || []).length - (nextLine.match(/\)/g) || []).length;
      if (nextLine.includes(";")) break;
    }
  }

  snippet = snippet
    .replace(/^await\s+/, "")
    .replace(/;\s*$/, "")
    .replace(/\s+/g, " ")
    .trim();

  if (!snippet) return null;
  return snippet.length > 180 ? `${snippet.slice(0, 177)}...` : snippet;
}

function formatAssertionLabel(item: CapturedAssertion, scriptContent: string | null): string {
  const rawTitle = stripAnsi(item.title || "").trim();
  const rawSubtitle = item.subtitle ? stripAnsi(item.subtitle).trim() : "";

  if (item.kind === "step") {
    return rawTitle || "Unnamed step";
  }

  let label = rawTitle;
  if (isGenericExpectTitle(rawTitle)) {
    const expr = extractScriptExpressionAtLine(scriptContent, item.line);
    if (expr) {
      label = expr;
    }
  }

  if (rawSubtitle && !label.includes(rawSubtitle)) {
    label = `${label} (${rawSubtitle})`;
  }

  return (label || "Assertion").trim();
}

function formatAssertionErrorDetail(rawError: string | null | undefined): string {
  if (!rawError) return "";
  const cleaned = stripAnsi(rawError);
  const expectedMatch = /Expected(?:\s+value)?:\s*(.+)/i.exec(cleaned);
  const receivedMatch = /Received(?:\s+value)?:\s*(.+)/i.exec(cleaned);

  if (expectedMatch && receivedMatch) {
    const exp = expectedMatch[1].trim().slice(0, 120);
    const rec = receivedMatch[1].trim().slice(0, 120);
    return `Expected ${exp}, received ${rec}`;
  }

  const meaningful = cleaned
    .split(/\r?\n/)
    .map((l) => l.trim())
    .find(
      (l) =>
        l.length > 0 &&
        !l.startsWith("at ") &&
        !l.startsWith("Call log:") &&
        !l.startsWith("Locator:") &&
        !l.startsWith("Timeout:")
    );

  if (!meaningful) return "";
  const compact = meaningful.replace(/^Error:\s*/i, "").trim();
  return compact.length > 160 ? `${compact.slice(0, 157)}...` : compact;
}

function collectFromAssertionsReport(report: unknown): CapturedAssertion[] {
  if (!report || typeof report !== "object") return [];
  const parsed = report as RawAssertionReport;
  if (!Array.isArray(parsed.tests)) return [];

  const all: CapturedAssertion[] = [];
  for (const t of parsed.tests) {
    if (!t || !Array.isArray(t.assertions)) continue;
    for (const a of t.assertions) {
      if (!a || typeof a !== "object") continue;
      if (a.kind !== "expect" && a.kind !== "step") continue;
      all.push({
        kind: a.kind,
        title: typeof a.title === "string" ? a.title : "",
        subtitle: typeof a.subtitle === "string" ? a.subtitle : null,
        status: a.status === "failed" ? "failed" : "passed",
        line: typeof a.line === "number" ? a.line : null,
        column: typeof a.column === "number" ? a.column : null,
        error: typeof a.error === "string" ? a.error : null
      });
    }
  }
  return all;
}

function collectStepsRecursive(steps: unknown, out: CapturedAssertion[]): void {
  if (!Array.isArray(steps)) return;
  for (const raw of steps) {
    if (!raw || typeof raw !== "object") continue;
    const step = raw as PlaywrightJsonStep;
    const title = typeof step.title === "string" ? step.title.trim() : "";
    const isHook = /^(Before Hooks|After Hooks|Worker Cleanup|Fixture\s)/i.test(title);
    if (!isHook && title) {
      const kind: "expect" | "step" =
        step.category === "expect" || /^expect\b/i.test(title) ? "expect" : "step";
      out.push({
        kind,
        title,
        status: step.error ? "failed" : "passed",
        line: typeof step.location?.line === "number" ? step.location.line : null,
        column: typeof step.location?.column === "number" ? step.location.column : null,
        error: step.error?.message ? String(step.error.message).slice(0, 800) : null
      });
    }
    if (Array.isArray(step.steps)) {
      collectStepsRecursive(step.steps, out);
    }
  }
}

function collectFromJsonReport(reportJson: unknown): CapturedAssertion[] {
  if (!reportJson || typeof reportJson !== "object") return [];
  const report = reportJson as Record<string, unknown>;
  const suites = Array.isArray(report.suites) ? report.suites : [];
  const out: CapturedAssertion[] = [];

  const walkSuites = (list: unknown[]) => {
    for (const s of list) {
      if (!s || typeof s !== "object") continue;
      const suite = s as Record<string, unknown>;
      if (Array.isArray(suite.specs)) {
        for (const spec of suite.specs) {
          if (!spec || typeof spec !== "object") continue;
          const tests = (spec as Record<string, unknown>).tests;
          if (!Array.isArray(tests)) continue;
          for (const test of tests) {
            if (!test || typeof test !== "object") continue;
            const results = (test as Record<string, unknown>).results;
            if (!Array.isArray(results) || results.length === 0) continue;
            const latest = results[results.length - 1] as Record<string, unknown>;
            collectStepsRecursive(latest?.steps, out);
          }
        }
      }
      if (Array.isArray(suite.suites)) {
        walkSuites(suite.suites);
      }
    }
  };

  walkSuites(suites);
  return out;
}

/**
 * Formats captured Playwright assertions into a concise, human-readable string
 * suitable for `executions.actual_result`. Returns `null` when no assertion or
 * user step metadata was captured so the caller can fall back gracefully.
 */
export function buildAssertionActualResult(opts: {
  assertionsReport?: unknown | null;
  jsonReport?: unknown | null;
  scriptContent?: string | null;
  maxItems?: number;
  maxChars?: number;
}): AssertionActualResultSummary | null {
  const maxItems = opts.maxItems ?? 20;
  const maxChars = opts.maxChars ?? 1500;
  const scriptContent = opts.scriptContent ?? null;

  let collected = collectFromAssertionsReport(opts.assertionsReport);
  if (collected.length === 0) {
    collected = collectFromJsonReport(opts.jsonReport);
  }
  if (collected.length === 0) return null;

  const expectItems = collected.filter((c) => c.kind === "expect");
  const selected = expectItems.length > 0 ? expectItems : collected;

  const formatted = selected.map((item) => {
    const label = formatAssertionLabel(item, scriptContent);
    if (item.status === "failed") {
      const detail = formatAssertionErrorDetail(item.error);
      return {
        failed: true,
        line: detail ? `✗ ${label} — ${detail}` : `✗ ${label}`
      };
    }
    return {
      failed: false,
      line: `✓ ${label}`
    };
  });

  const failedLines = formatted.filter((f) => f.failed);
  const passedLines = formatted.filter((f) => !f.failed);

  // When a run fails, ensure failed assertions are never pushed out by truncation.
  const ordered = failedLines.length > 0 ? [...failedLines, ...passedLines] : formatted;

  const kept: string[] = [];
  let length = 0;
  for (const item of ordered) {
    if (kept.length >= maxItems) break;
    const extra = (kept.length > 0 ? 1 : 0) + item.line.length;
    if (kept.length > 0 && length + extra > maxChars) break;
    const line =
      kept.length === 0 && item.line.length > maxChars
        ? `${item.line.slice(0, maxChars - 3)}...`
        : item.line;
    kept.push(line);
    length += (kept.length > 1 ? 1 : 0) + line.length;
  }

  const omitted = ordered.length - kept.length;
  if (omitted > 0) {
    const suffix = `… (+${omitted} more assertion${omitted === 1 ? "" : "s"})`;
    if (length + 1 + suffix.length <= maxChars + 40) {
      kept.push(suffix);
    }
  }

  if (kept.length === 0) return null;

  return {
    text: kept.join("\n"),
    hasFailedAssertion: failedLines.length > 0,
    totalAssertions: selected.length
  };
}
