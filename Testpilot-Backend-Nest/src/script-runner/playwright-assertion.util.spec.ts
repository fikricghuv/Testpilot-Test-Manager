import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import {
  buildAssertionActualResult,
  PLAYWRIGHT_ASSERTIONS_REPORTER_SCRIPT
} from "./playwright-assertion.util";

describe("buildAssertionActualResult", () => {
  it("formats custom expect assertion titles from the assertions report", () => {
    const summary = buildAssertionActualResult({
      assertionsReport: {
        tests: [
          {
            title: "Login succeeds",
            status: "passed",
            assertions: [
              {
                kind: "expect",
                title: "Dashboard ditampilkan setelah login berhasil",
                status: "passed"
              },
              {
                kind: "expect",
                title: "HTTP status assertion",
                status: "passed"
              }
            ]
          }
        ]
      }
    });

    expect(summary).toEqual({
      text: "✓ Dashboard ditampilkan setelah login berhasil\n✓ HTTP status assertion",
      hasFailedAssertion: false,
      totalAssertions: 2
    });
  });

  it("enriches generic Playwright expect titles using the script line", () => {
    const scriptContent = [
      'import { test, expect } from "@playwright/test";',
      'test("login", async ({ page }) => {',
      '  await page.goto("/login");',
      '  await expect(page.getByRole("heading", { name: "Dashboard" })).toBeVisible();',
      "});"
    ].join("\n");

    const summary = buildAssertionActualResult({
      scriptContent,
      assertionsReport: {
        tests: [
          {
            title: "login",
            status: "passed",
            assertions: [
              {
                kind: "expect",
                title: 'Expect "toBeVisible"',
                status: "passed",
                line: 4
              }
            ]
          }
        ]
      }
    });

    expect(summary).toEqual({
      text: '✓ expect(page.getByRole("heading", { name: "Dashboard" })).toBeVisible()',
      hasFailedAssertion: false,
      totalAssertions: 1
    });
  });

  it("prioritizes failed assertions with concise expected/received details and strips ANSI codes", () => {
    const summary = buildAssertionActualResult({
      assertionsReport: {
        tests: [
          {
            title: "login",
            status: "failed",
            assertions: [
              {
                kind: "expect",
                title: "Redirect ke halaman dashboard",
                status: "passed"
              },
              {
                kind: "expect",
                title: "Nama user muncul di header",
                status: "failed",
                error:
                  '\u001b[31mError: expect(received).toBe(expected)\u001b[0m\nExpected: "Budi"\nReceived: "Guest"\n    at test.spec.ts:12:5'
              }
            ]
          }
        ]
      }
    });

    expect(summary?.hasFailedAssertion).toBe(true);
    expect(summary?.text).toBe(
      '✗ Nama user muncul di header — Expected "Budi", received "Guest"\n✓ Redirect ke halaman dashboard'
    );
  });

  it("falls back to test.step entries from Playwright JSON report when custom report is missing", () => {
    const summary = buildAssertionActualResult({
      jsonReport: {
        suites: [
          {
            specs: [
              {
                tests: [
                  {
                    results: [
                      {
                        status: "passed",
                        steps: [
                          { title: "Before Hooks" },
                          { title: "Verify login redirects to dashboard", category: "test.step" },
                          { title: "After Hooks" }
                        ]
                      }
                    ]
                  }
                ]
              }
            ]
          }
        ]
      }
    });

    expect(summary).toEqual({
      text: "✓ Verify login redirects to dashboard",
      hasFailedAssertion: false,
      totalAssertions: 1
    });
  });

  it("returns null when no assertions or user steps are present", () => {
    expect(buildAssertionActualResult({ assertionsReport: null, jsonReport: null })).toBeNull();
    expect(buildAssertionActualResult({ assertionsReport: { tests: [] } })).toBeNull();
  });

  it("truncates long assertion lists cleanly while keeping failed assertions first", () => {
    const assertions: Array<{ kind: "expect"; title: string; status: "passed" | "failed" }> =
      Array.from({ length: 6 }, (_, i) => ({
        kind: "expect",
        title: `Assertion passed ${i + 1}`,
        status: "passed"
      }));
    assertions.push({
      kind: "expect",
      title: "Assertion critical failed",
      status: "failed"
    });

    const summary = buildAssertionActualResult({
      assertionsReport: { tests: [{ assertions }] },
      maxItems: 3
    });

    expect(summary?.hasFailedAssertion).toBe(true);
    expect(summary?.text).toContain("✗ Assertion critical failed");
    expect(summary?.text).toContain("(+4 more assertions)");
  });
});

describe("PLAYWRIGHT_ASSERTIONS_REPORTER_SCRIPT", () => {
  it("writes only the latest retry assertions per test to outputFile", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ruangqa-reporter-test-"));
    const reporterPath = path.join(tmpDir, "reporter.cjs");
    const outPath = path.join(tmpDir, "assertions.json");
    try {
      fs.writeFileSync(reporterPath, PLAYWRIGHT_ASSERTIONS_REPORTER_SCRIPT, "utf8");
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const Reporter = require(reporterPath);
      const reporter = new Reporter({ outputFile: outPath });

      const test = { id: "t1", title: "Login test" };
      reporter.onTestBegin(test, { retry: 0 });
      reporter.onStepEnd(test, { retry: 0 }, {
        category: "expect",
        title: "Old retry assertion",
        error: { message: "failed once" }
      });
      reporter.onTestEnd(test, { retry: 0, status: "failed" });

      reporter.onTestBegin(test, { retry: 1 });
      reporter.onStepEnd(test, { retry: 1 }, {
        category: "pw:api",
        title: "page.goto"
      });
      reporter.onStepEnd(test, { retry: 1 }, {
        category: "expect",
        title: "Dashboard visible",
        location: { line: 10, column: 3 }
      });
      reporter.onTestEnd(test, { retry: 1, status: "passed" });
      reporter.onEnd();

      const written = JSON.parse(fs.readFileSync(outPath, "utf8"));
      expect(written).toEqual({
        tests: [
          {
            title: "Login test",
            status: "passed",
            assertions: [
              {
                kind: "expect",
                title: "Dashboard visible",
                subtitle: null,
                status: "passed",
                line: 10,
                column: 3,
                error: null
              }
            ]
          }
        ]
      });
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
