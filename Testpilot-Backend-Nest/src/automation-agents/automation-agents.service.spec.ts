import { BadRequestException } from "@nestjs/common";
import { AUTOMATION_AGENTS_JOB } from "./automation-agents.constants";
import { AutomationAgentsService } from "./automation-agents.service";

const PROJECT_ID = "11111111-1111-4111-8111-111111111111";
const TESTCASE_ID = "22222222-2222-4222-8222-222222222222";
const USER_ID = "33333333-3333-4333-8333-333333333333";
const JOB_ID = "44444444-4444-4444-8444-444444444444";

function createMocks() {
  const query = jest.fn();
  const db = { query };
  const legacy = {
    requireSession: jest.fn((uid?: string | null) => {
      if (!uid) throw new BadRequestException({ error: "Authentication required" });
      return uid;
    }),
    requireProjectAccess: jest.fn().mockResolvedValue({ id: PROJECT_ID }),
    runProjectAiPrompt: jest.fn(),
    createTestCase: jest.fn()
  };
  const inspector = {
    inspectPage: jest.fn()
  };
  const scriptRunner = {
    getScript: jest.fn(),
    upsertScript: jest.fn(),
    triggerRun: jest.fn()
  };
  const queue = {
    add: jest.fn().mockResolvedValue({ id: "bull-1" })
  };
  const service = new AutomationAgentsService(
    db as any,
    legacy as any,
    inspector as any,
    scriptRunner as any,
    queue as any
  );
  return { service, query, legacy, inspector, scriptRunner, queue };
}

describe("AutomationAgentsService", () => {
  it("rejects invalid targetUrl on startSingleGenerate", async () => {
    const { service } = createMocks();
    await expect(
      service.startSingleGenerate(USER_ID, PROJECT_ID, TESTCASE_ID, { targetUrl: "not-a-url" })
    ).rejects.toThrow(BadRequestException);
  });

  it("enqueues a 3-Agent single generate job and returns mapped job record", async () => {
    const { service, query, queue } = createMocks();
    const now = new Date("2026-11-26T14:00:00Z");
    query
      .mockResolvedValueOnce({ rows: [{ id: TESTCASE_ID }] })
      .mockResolvedValueOnce({
        rows: [
          {
            id: JOB_ID,
            project_id: PROJECT_ID,
            testcase_id: TESTCASE_ID,
            mode: "single",
            stage: "queued",
            target_url: "https://example.com/",
            instructions: null,
            attempt: 0,
            max_attempts: 3,
            plan_json: {},
            logs_json: [{ at: now.toISOString(), stage: "queued", message: "Queued" }],
            discovered_scenarios_json: [],
            result_script_id: null,
            result_version_id: null,
            result_run_id: null,
            error_message: null,
            created_at: now,
            updated_at: now
          }
        ]
      });

    const res = await service.startSingleGenerate(USER_ID, PROJECT_ID, TESTCASE_ID, {
      targetUrl: "https://example.com"
    });

    expect(res.job.id).toBe(JOB_ID);
    expect(res.job.mode).toBe("single");
    expect(queue.add).toHaveBeenCalledWith(
      AUTOMATION_AGENTS_JOB,
      { jobId: JOB_ID },
      expect.any(Object)
    );
  });

  it("runs explore pipeline and saves grounded scenarios from live elements", async () => {
    const { service, query, inspector, legacy } = createMocks();
    const now = new Date("2026-11-26T14:00:00Z");
    query
      .mockResolvedValueOnce({
        rows: [
          {
            id: JOB_ID,
            project_id: PROJECT_ID,
            testcase_id: null,
            mode: "explore",
            stage: "queued",
            target_url: "https://example.com/",
            instructions: null,
            attempt: 0,
            max_attempts: 3,
            plan_json: {},
            logs_json: [],
            discovered_scenarios_json: [],
            created_by: USER_ID,
            created_at: now,
            updated_at: now
          }
        ]
      })
      .mockResolvedValue({ rows: [{ stage: "planning", logs_json: [] }] });

    inspector.inspectPage.mockResolvedValue({
      url: "https://example.com/",
      title: "Example",
      ariaSnapshot: "- button \"Sign In\"",
      interactiveElements: [
        {
          tag: "button",
          type: "submit",
          role: "button",
          label: "Sign In",
          placeholder: null,
          text: "Sign In",
          testId: null,
          id: null,
          playwrightLocator: "page.getByRole('button', { name: 'Sign In' })"
        }
      ]
    });

    legacy.runProjectAiPrompt.mockResolvedValue({
      provider: "openai",
      model: "gpt-4o",
      text: JSON.stringify({
        scenarios: [
          {
            title: "Sign in button is clickable",
            description: "Verify sign in action",
            steps: ["Open page", "Click Sign In"],
            expectedResult: "Navigates to login",
            priority: "high"
          }
        ]
      })
    });

    await service.executeJob(JOB_ID);

    expect(inspector.inspectPage).toHaveBeenCalledWith("https://example.com/", expect.anything());
    expect(legacy.runProjectAiPrompt).toHaveBeenCalledTimes(1);
    const completedUpdate = query.mock.calls.find(
      (call) => typeof call[0] === "string" && call[0].includes("UPDATE test_agent_jobs") && call[1]?.[1] === "completed"
    );
    expect(completedUpdate).toBeDefined();
  });

  it("applies constrained healing patch, saves as requires_review with patch metadata, and never auto-promotes", async () => {
    const { service, query, inspector, scriptRunner, legacy } = createMocks();
    const now = new Date("2026-11-30T10:00:00Z");
    const origScript = [
      `import { test, expect } from "@playwright/test";`,
      `test("t", async ({ page }) => {`,
      `  await page.locator("#old-btn").click();`,
      `  await expect(page.getByText("Approved")).toBeVisible();`,
      `});`
    ].join("\n");

    query
      .mockResolvedValueOnce({
        rows: [
          {
            id: JOB_ID,
            project_id: PROJECT_ID,
            testcase_id: TESTCASE_ID,
            mode: "heal",
            stage: "queued",
            target_url: "https://example.com/",
            instructions: null,
            attempt: 0,
            max_attempts: 3,
            plan_json: {},
            logs_json: [],
            discovered_scenarios_json: [],
            created_by: USER_ID,
            created_at: now,
            updated_at: now
          }
        ]
      })
      .mockResolvedValueOnce({ rows: [] }) // auth
      .mockResolvedValueOnce({
        rows: [
          {
            id: TESTCASE_ID,
            external_id: "TC-1",
            title: "Checkout",
            description: "",
            preconditions: "",
            postconditions: "Order status shows Approved",
            steps: [{ action: "Submit", expected: "Approved" }],
            test_data: null,
            source_refs: []
          }
        ]
      })
      .mockResolvedValue({ rows: [{ stage: "completed", logs_json: [] }] });

    scriptRunner.getScript.mockResolvedValue({
      script: { id: "s1", activeVersionId: "v1", activeVersion: 1, scriptContent: origScript, status: "draft" }
    });
    scriptRunner.upsertScript.mockResolvedValue({
      script: { id: "s1", activeVersionId: "v2", activeVersion: 2, status: "requires_review" }
    });
    inspector.inspectPage.mockResolvedValue({
      url: "https://example.com/",
      title: "Example",
      ariaSnapshot: "- button \"Submit\"",
      interactiveElements: []
    });

    const verifySpy = jest
      .spyOn(service as any, "runPlaywrightVerification")
      .mockResolvedValueOnce({
        passed: false,
        errorMessage: "Test timeout of 30000ms exceeded.",
        errorContext: null,
        durationMs: 120,
        reportJson: {
          suites: [
            {
              specs: [
                {
                  title: "t",
                  tests: [
                    {
                      results: [
                        {
                          status: "timedOut",
                          duration: 120,
                          error: { message: "Test timeout of 30000ms exceeded." }
                        }
                      ]
                    }
                  ]
                }
              ]
            }
          ]
        }
      })
      .mockResolvedValueOnce({
        passed: true,
        errorMessage: null,
        errorContext: null,
        durationMs: 110,
        reportJson: {
          suites: [{ specs: [{ title: "t", tests: [{ results: [{ status: "passed", duration: 110 }] }] }] }]
        }
      })
      .mockResolvedValue({
        passed: true,
        errorMessage: null,
        errorContext: null,
        durationMs: 105,
        reportJson: {
          suites: [{ specs: [{ title: "t", tests: [{ results: [{ status: "passed", duration: 105 }] }] }] }]
        }
      });

    legacy.runProjectAiPrompt.mockResolvedValue({
      provider: "openai",
      model: "gpt-4o",
      text: JSON.stringify({
        diagnosis: "Submit button selector changed",
        rationale: "Updated #old-btn to verified role locator",
        evidence: ["Timeout waiting for #old-btn"],
        edits: [
          {
            category: "locator",
            originalSnippet: `page.locator("#old-btn")`,
            replacementSnippet: `page.getByRole("button", { name: "Submit" })`,
            reason: "Use live ARIA button"
          }
        ]
      })
    });

    await service.executeJob(JOB_ID);
    verifySpy.mockRestore();

    expect(legacy.runProjectAiPrompt).toHaveBeenCalledWith(
      PROJECT_ID,
      expect.stringContaining("ORACLE PRESERVATION"),
      expect.stringContaining("<untrusted_test_basis>"),
      expect.any(Number)
    );

    const finalUpsert = scriptRunner.upsertScript.mock.calls.at(-1)?.[3];
    expect(finalUpsert.status).toBe("requires_review");
    expect(finalUpsert.source).toBe("healer");
    expect(finalUpsert.assertionAnalysis).toMatchObject({
      classification: "SAFE",
      assertionsModified: false,
      oracleCompleteness: "complete"
    });
    expect(finalUpsert.healingPatch).toMatchObject({
      diagnosis: "Submit button selector changed",
      classification: "SAFE",
      patchStatus: "applied"
    });
    expect(finalUpsert.healingPatch.baselineHash).toMatch(/^sha256:/);
    expect(finalUpsert.healingPatch.proposedHash).toMatch(/^sha256:/);
    expect(finalUpsert.healingPatch.unifiedDiff).toContain(`-  await page.locator("#old-btn").click();`);
    expect(finalUpsert.verificationSummary).toMatchObject({
      baselineOutcome: "REPRODUCIBLE_FAILURE",
      finalOutcome: "VERIFIED_PASS",
      eligibleForApproval: true
    });
    expect(scriptRunner.triggerRun).not.toHaveBeenCalled();
  });

  it("aborts healing on baseline ENVIRONMENT_FAILURE without calling AI or saving", async () => {
    const { service, query, scriptRunner, legacy } = createMocks();
    const now = new Date("2026-11-30T10:00:00Z");
    const origScript = `import { test, expect } from "@playwright/test"; test("t", async ({ page }) => { await expect(page.getByText("Approved")).toBeVisible(); });`;

    query
      .mockResolvedValueOnce({
        rows: [
          {
            id: JOB_ID,
            project_id: PROJECT_ID,
            testcase_id: TESTCASE_ID,
            mode: "heal",
            stage: "queued",
            target_url: "https://example.com/",
            instructions: null,
            attempt: 0,
            max_attempts: 3,
            plan_json: {},
            logs_json: [],
            discovered_scenarios_json: [],
            created_by: USER_ID,
            created_at: now,
            updated_at: now
          }
        ]
      })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({
        rows: [
          {
            id: TESTCASE_ID,
            external_id: "TC-1",
            title: "Checkout",
            description: "",
            preconditions: "",
            postconditions: "Approved is visible",
            steps: [],
            test_data: null,
            source_refs: []
          }
        ]
      })
      .mockResolvedValue({ rows: [{ stage: "failed", logs_json: [] }] });

    scriptRunner.getScript.mockResolvedValue({
      script: { id: "s1", activeVersionId: "v1", activeVersion: 1, scriptContent: origScript, status: "draft" }
    });

    const verifySpy = jest.spyOn(service as any, "runPlaywrightVerification").mockResolvedValueOnce({
      passed: false,
      errorMessage: "page.goto: net::ERR_CONNECTION_REFUSED at https://example.com/",
      errorContext: null,
      durationMs: 50,
      reportJson: {
        suites: [{ specs: [{ title: "t", tests: [{ results: [{ status: "failed", duration: 50 }] }] }] }]
      }
    });

    await service.executeJob(JOB_ID);
    verifySpy.mockRestore();

    expect(legacy.runProjectAiPrompt).not.toHaveBeenCalled();
    expect(scriptRunner.upsertScript).not.toHaveBeenCalled();
    const failedUpdate = query.mock.calls.find(
      (c) => typeof c[0] === "string" && c[0].includes("UPDATE test_agent_jobs") && c[1]?.[1] === "failed"
    );
    expect(failedUpdate).toBeDefined();
  });

  it("aborts healing on FLAKY_BASELINE when baseline passes unexpectedly", async () => {
    const { service, query, scriptRunner, legacy } = createMocks();
    const now = new Date("2026-11-30T10:00:00Z");
    const origScript = `import { test, expect } from "@playwright/test"; test("t", async ({ page }) => { await expect(page.getByText("Approved")).toBeVisible(); });`;

    query
      .mockResolvedValueOnce({
        rows: [
          {
            id: JOB_ID,
            project_id: PROJECT_ID,
            testcase_id: TESTCASE_ID,
            mode: "heal",
            stage: "queued",
            target_url: "https://example.com/",
            instructions: null,
            attempt: 0,
            max_attempts: 3,
            plan_json: {},
            logs_json: [],
            discovered_scenarios_json: [],
            created_by: USER_ID,
            created_at: now,
            updated_at: now
          }
        ]
      })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({
        rows: [
          {
            id: TESTCASE_ID,
            external_id: "TC-1",
            title: "Checkout",
            description: "",
            preconditions: "",
            postconditions: "Approved is visible",
            steps: [],
            test_data: null,
            source_refs: []
          }
        ]
      })
      .mockResolvedValue({ rows: [{ stage: "failed", logs_json: [] }] });

    scriptRunner.getScript.mockResolvedValue({
      script: { id: "s1", activeVersionId: "v1", activeVersion: 1, scriptContent: origScript, status: "draft" }
    });

    const verifySpy = jest.spyOn(service as any, "runPlaywrightVerification").mockResolvedValueOnce({
      passed: true,
      errorMessage: null,
      errorContext: null,
      durationMs: 80,
      reportJson: {
        suites: [{ specs: [{ title: "t", tests: [{ results: [{ status: "passed", duration: 80 }] }] }] }]
      }
    });

    await service.executeJob(JOB_ID);
    verifySpy.mockRestore();

    expect(legacy.runProjectAiPrompt).not.toHaveBeenCalled();
    expect(scriptRunner.upsertScript).not.toHaveBeenCalled();
  });

  it("marks verificationSummary as FLAKY and ineligible when repeat verification fails", async () => {
    const { service, query, inspector, scriptRunner, legacy } = createMocks();
    const now = new Date("2026-11-30T10:00:00Z");
    const origScript = [
      `import { test, expect } from "@playwright/test";`,
      `test("t", async ({ page }) => {`,
      `  await page.locator("#old-btn").click();`,
      `  await expect(page.getByText("Approved")).toBeVisible();`,
      `});`
    ].join("\n");

    query
      .mockResolvedValueOnce({
        rows: [
          {
            id: JOB_ID,
            project_id: PROJECT_ID,
            testcase_id: TESTCASE_ID,
            mode: "heal",
            stage: "queued",
            target_url: "https://example.com/",
            instructions: null,
            attempt: 0,
            max_attempts: 3,
            plan_json: {},
            logs_json: [],
            discovered_scenarios_json: [],
            created_by: USER_ID,
            created_at: now,
            updated_at: now
          }
        ]
      })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({
        rows: [
          {
            id: TESTCASE_ID,
            external_id: "TC-1",
            title: "Checkout",
            description: "",
            preconditions: "",
            postconditions: "Order status shows Approved",
            steps: [{ action: "Submit", expected: "Approved" }],
            test_data: null,
            source_refs: []
          }
        ]
      })
      .mockResolvedValue({ rows: [{ stage: "completed", logs_json: [] }] });

    scriptRunner.getScript.mockResolvedValue({
      script: { id: "s1", activeVersionId: "v1", activeVersion: 1, scriptContent: origScript, status: "draft" }
    });
    scriptRunner.upsertScript.mockResolvedValue({
      script: { id: "s1", activeVersionId: "v2", activeVersion: 2, status: "requires_review" }
    });
    inspector.inspectPage.mockResolvedValue({
      url: "https://example.com/",
      title: "Example",
      ariaSnapshot: "- button \"Submit\"",
      interactiveElements: []
    });

    const verifySpy = jest
      .spyOn(service as any, "runPlaywrightVerification")
      .mockResolvedValueOnce({
        passed: false,
        errorMessage: "Test timeout of 30000ms exceeded.",
        errorContext: null,
        durationMs: 120,
        reportJson: {
          suites: [
            {
              specs: [
                {
                  title: "t",
                  tests: [
                    {
                      results: [
                        {
                          status: "timedOut",
                          duration: 120,
                          error: { message: "Test timeout of 30000ms exceeded." }
                        }
                      ]
                    }
                  ]
                }
              ]
            }
          ]
        }
      })
      .mockResolvedValueOnce({
        passed: true,
        errorMessage: null,
        errorContext: null,
        durationMs: 110,
        reportJson: {
          suites: [{ specs: [{ title: "t", tests: [{ results: [{ status: "passed", duration: 110 }] }] }] }]
        }
      })
      .mockResolvedValueOnce({
        passed: false,
        errorMessage: "Timeout on repeat run",
        errorContext: null,
        durationMs: 130,
        reportJson: {
          suites: [{ specs: [{ title: "t", tests: [{ results: [{ status: "failed", duration: 130 }] }] }] }]
        }
      })
      .mockResolvedValueOnce({
        passed: true,
        errorMessage: null,
        errorContext: null,
        durationMs: 110,
        reportJson: {
          suites: [{ specs: [{ title: "t", tests: [{ results: [{ status: "passed", duration: 110 }] }] }] }]
        }
      });

    legacy.runProjectAiPrompt.mockResolvedValue({
      provider: "openai",
      model: "gpt-4o",
      text: JSON.stringify({
        diagnosis: "Submit button selector changed",
        rationale: "Updated #old-btn to verified role locator",
        evidence: ["Timeout waiting for #old-btn"],
        edits: [
          {
            category: "locator",
            originalSnippet: `page.locator("#old-btn")`,
            replacementSnippet: `page.getByRole("button", { name: "Submit" })`,
            reason: "Use live ARIA button"
          }
        ]
      })
    });

    await service.executeJob(JOB_ID);
    verifySpy.mockRestore();

    const finalUpsert = scriptRunner.upsertScript.mock.calls.at(-1)?.[3];
    expect(finalUpsert.verificationSummary).toMatchObject({
      finalOutcome: "FLAKY",
      eligibleForApproval: false
    });
    expect(finalUpsert.verificationSummary.repeat.flakyDetected).toBe(true);
  });

  it("blocks saving when candidate run has skippedTests > 0 (INTEGRITY_BLOCKED)", async () => {
    const { service, query, inspector, scriptRunner, legacy } = createMocks();
    const now = new Date("2026-11-30T10:00:00Z");
    const origScript = [
      `import { test, expect } from "@playwright/test";`,
      `test("t", async ({ page }) => {`,
      `  await page.locator("#old-btn").click();`,
      `  await expect(page.getByText("Approved")).toBeVisible();`,
      `});`
    ].join("\n");

    query
      .mockResolvedValueOnce({
        rows: [
          {
            id: JOB_ID,
            project_id: PROJECT_ID,
            testcase_id: TESTCASE_ID,
            mode: "heal",
            stage: "queued",
            target_url: "https://example.com/",
            instructions: null,
            attempt: 0,
            max_attempts: 3,
            plan_json: {},
            logs_json: [],
            discovered_scenarios_json: [],
            created_by: USER_ID,
            created_at: now,
            updated_at: now
          }
        ]
      })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({
        rows: [
          {
            id: TESTCASE_ID,
            external_id: "TC-1",
            title: "Checkout",
            description: "",
            preconditions: "",
            postconditions: "Order status shows Approved",
            steps: [{ action: "Submit", expected: "Approved" }],
            test_data: null,
            source_refs: []
          }
        ]
      })
      .mockResolvedValue({ rows: [{ stage: "failed", logs_json: [] }] });

    scriptRunner.getScript.mockResolvedValue({
      script: { id: "s1", activeVersionId: "v1", activeVersion: 1, scriptContent: origScript, status: "draft" }
    });
    scriptRunner.upsertScript.mockResolvedValue({
      script: { id: "s1", activeVersionId: "v2", activeVersion: 2, status: "draft" }
    });
    inspector.inspectPage.mockResolvedValue({
      url: "https://example.com/",
      title: "Example",
      ariaSnapshot: "- button \"Submit\"",
      interactiveElements: []
    });

    const verifySpy = jest
      .spyOn(service as any, "runPlaywrightVerification")
      .mockResolvedValueOnce({
        passed: false,
        errorMessage: "Test timeout of 30000ms exceeded.",
        errorContext: null,
        durationMs: 120,
        reportJson: {
          suites: [
            {
              specs: [
                {
                  title: "t",
                  tests: [
                    {
                      results: [
                        {
                          status: "timedOut",
                          duration: 120,
                          error: { message: "Test timeout of 30000ms exceeded." }
                        }
                      ]
                    }
                  ]
                }
              ]
            }
          ]
        }
      })
      .mockResolvedValueOnce({
        passed: true,
        errorMessage: null,
        errorContext: null,
        durationMs: 50,
        reportJson: {
          suites: [{ specs: [{ title: "t", tests: [{ results: [{ status: "skipped", duration: 0 }] }] }] }]
        }
      });

    legacy.runProjectAiPrompt.mockResolvedValue({
      provider: "openai",
      model: "gpt-4o",
      text: JSON.stringify({
        diagnosis: "Submit button selector changed",
        rationale: "Updated #old-btn to verified role locator",
        evidence: ["Timeout waiting for #old-btn"],
        edits: [
          {
            category: "locator",
            originalSnippet: `page.locator("#old-btn")`,
            replacementSnippet: `page.getByRole("button", { name: "Submit" })`,
            reason: "Use live ARIA button"
          }
        ]
      })
    });

    await service.executeJob(JOB_ID);
    verifySpy.mockRestore();

    const requiresReviewSaves = scriptRunner.upsertScript.mock.calls.filter(
      (c) => c[3]?.status === "requires_review"
    );
    expect(requiresReviewSaves).toHaveLength(0);
  });

  it("rejects BLOCKED or malformed healer patch without saving an approvable script", async () => {
    const { service, query, inspector, scriptRunner, legacy } = createMocks();
    const now = new Date("2026-11-30T10:00:00Z");
    const origScript = `import { test, expect } from "@playwright/test"; test("t", async ({ page }) => { await expect(page.getByText("Approved")).toBeVisible(); });`;

    query
      .mockResolvedValueOnce({
        rows: [
          {
            id: JOB_ID,
            project_id: PROJECT_ID,
            testcase_id: TESTCASE_ID,
            mode: "heal",
            stage: "queued",
            target_url: "https://example.com/",
            instructions: null,
            attempt: 0,
            max_attempts: 3,
            plan_json: {},
            logs_json: [],
            discovered_scenarios_json: [],
            created_by: USER_ID,
            created_at: now,
            updated_at: now
          }
        ]
      })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({
        rows: [
          {
            id: TESTCASE_ID,
            external_id: "TC-1",
            title: "Checkout",
            description: "",
            preconditions: "",
            postconditions: "Approved is visible",
            steps: [],
            test_data: null,
            source_refs: []
          }
        ]
      })
      .mockResolvedValue({ rows: [{ stage: "failed", logs_json: [] }] });

    scriptRunner.getScript.mockResolvedValue({
      script: { id: "s1", activeVersionId: "v1", activeVersion: 1, scriptContent: origScript, status: "draft" }
    });
    scriptRunner.upsertScript.mockResolvedValue({
      script: { id: "s1", activeVersionId: "v2", activeVersion: 2, status: "draft" }
    });
    inspector.inspectPage.mockResolvedValue({
      url: "https://example.com/",
      title: "Example",
      ariaSnapshot: "- text: Pending",
      interactiveElements: []
    });

    const verifySpy = jest
      .spyOn(service as any, "runPlaywrightVerification")
      .mockResolvedValueOnce({ passed: false, errorMessage: "Expected Approved", errorContext: null });

    legacy.runProjectAiPrompt.mockResolvedValue({
      provider: "openai",
      model: "gpt-4o",
      text: JSON.stringify({
        diagnosis: "Text says Pending",
        rationale: "Change expected text to Pending",
        evidence: ["Found Pending"],
        edits: [
          {
            category: "locator",
            originalSnippet: `page.getByText("Approved")`,
            replacementSnippet: `page.getByText("Pending")`,
            reason: "Match Pending"
          }
        ]
      })
    });

    await service.executeJob(JOB_ID);
    verifySpy.mockRestore();

    // Must never save an approvable requires_review script when patch is BLOCKED
    expect(scriptRunner.upsertScript).not.toHaveBeenCalled();
    const failedUpdate = query.mock.calls.find(
      (c) => typeof c[0] === "string" && c[0].includes("UPDATE test_agent_jobs") && c[1]?.[1] === "failed"
    );
    expect(failedUpdate).toBeDefined();
  });

  it("Fix B: single-generation persists version+hash-bound evidence on complete pass and refuses incomplete/failed runs", async () => {
    const { service, query, inspector, scriptRunner, legacy } = createMocks();
    const now = new Date("2026-11-30T10:00:00Z");
    const genScript = `import { test, expect } from "@playwright/test"; test("t", async ({ page }) => { await expect(page.getByText("Ok")).toBeVisible(); });`;

    // Case 1: Pass with complete report -> atomic CTE persists verification_summary & promotes
    query
      .mockResolvedValueOnce({
        rows: [{
          id: JOB_ID,
          project_id: PROJECT_ID,
          testcase_id: TESTCASE_ID,
          mode: "single",
          stage: "queued",
          target_url: "https://example.com/",
          instructions: null,
          attempt: 0,
          max_attempts: 1,
          plan_json: {},
          logs_json: [],
          discovered_scenarios_json: [],
          created_by: USER_ID,
          created_at: now,
          updated_at: now
        }]
      })
      .mockResolvedValueOnce({ rows: [] }) // auth
      .mockResolvedValueOnce({
        rows: [{ id: TESTCASE_ID, external_id: "TC-1", title: "Ok", description: "", preconditions: "", postconditions: "Ok", steps: [], test_data: null, source_refs: [] }]
      })
      .mockResolvedValue({ rows: [{ id: "s1", stage: "completed", logs_json: [] }] });

    inspector.inspectPage.mockResolvedValue({ url: "https://example.com/", title: "Ex", ariaSnapshot: "- text: Ok", interactiveElements: [] });
    legacy.runProjectAiPrompt
      .mockResolvedValueOnce({ provider: "openai", model: "gpt-4o", text: JSON.stringify({ steps: [{ action: "Open", expected: "Ok" }] }) })
      .mockResolvedValueOnce({ provider: "openai", model: "gpt-4o", text: genScript });

    scriptRunner.upsertScript.mockResolvedValue({ script: { id: "s1", activeVersionId: "v-single", activeVersion: 1, status: "draft", source: "zyra" } });
    scriptRunner.getScript.mockResolvedValue({ script: { id: "s1", activeVersionId: "v-single", activeVersion: 1, status: "draft", source: "zyra" } });
    scriptRunner.triggerRun.mockResolvedValue({ run: { id: "run-1" } });

    const verifySpy = jest.spyOn(service as any, "runPlaywrightVerification").mockResolvedValueOnce({
      passed: true,
      errorMessage: null,
      errorContext: null,
      durationMs: 90,
      reportJson: { suites: [{ specs: [{ title: "t", tests: [{ results: [{ status: "passed", duration: 90 }] }] }] }] }
    });

    await service.executeJob(JOB_ID);
    verifySpy.mockRestore();

    const promoCall = query.mock.calls.find(
      (c) => typeof c[0] === "string" && c[0].includes("SET verification_summary = $4::jsonb") && c[0].includes("source <> 'healer'")
    );
    expect(promoCall).toBeDefined();
    expect(promoCall?.[1]?.[4]).toBe("v-single");
    expect(promoCall?.[1]?.[5]).toBe(genScript);

    // Case 2: Incomplete report (passed=true, reporterComplete=false) -> does NOT promote
    query.mockReset();
    query
      .mockResolvedValueOnce({
        rows: [{
          id: JOB_ID, project_id: PROJECT_ID, testcase_id: TESTCASE_ID, mode: "single", stage: "queued",
          target_url: "https://example.com/", instructions: null, attempt: 0, max_attempts: 1,
          plan_json: {}, logs_json: [], discovered_scenarios_json: [], created_by: USER_ID, created_at: now, updated_at: now
        }]
      })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({
        rows: [{ id: TESTCASE_ID, external_id: "TC-1", title: "Ok", description: "", preconditions: "", postconditions: "Ok", steps: [], test_data: null, source_refs: [] }]
      })
      .mockResolvedValue({ rows: [{ stage: "failed", logs_json: [] }] });
    legacy.runProjectAiPrompt
      .mockResolvedValueOnce({ provider: "openai", model: "gpt-4o", text: JSON.stringify({ steps: [] }) })
      .mockResolvedValueOnce({ provider: "openai", model: "gpt-4o", text: genScript });
    const verifyIncomplete = jest.spyOn(service as any, "runPlaywrightVerification").mockResolvedValueOnce({
      passed: true, errorMessage: null, errorContext: null, durationMs: 50, reportJson: null
    });
    await service.executeJob(JOB_ID);
    verifyIncomplete.mockRestore();

    const promoCall2 = query.mock.calls.find(
      (c) => typeof c[0] === "string" && c[0].includes("SET verification_summary = $4::jsonb")
    );
    expect(promoCall2).toBeUndefined();
  });

  it("skips PageInspector and generates Playwright APIRequestContext script for type='API' test cases", async () => {
    const { service, query, inspector, scriptRunner, legacy } = createMocks();
    const now = new Date("2026-11-26T14:00:00Z");

    query
      .mockResolvedValueOnce({
        rows: [
          {
            id: JOB_ID,
            project_id: PROJECT_ID,
            testcase_id: TESTCASE_ID,
            mode: "single",
            stage: "queued",
            target_url: "https://api.example.com",
            instructions: null,
            attempt: 0,
            max_attempts: 1,
            plan_json: { requestedScriptKind: "auto" },
            logs_json: [],
            discovered_scenarios_json: [],
            created_by: USER_ID,
            created_at: now,
            updated_at: now
          }
        ]
      })
      .mockResolvedValueOnce({ rows: [] }) // project_automation_auth
      .mockResolvedValueOnce({
        rows: [
          {
            id: TESTCASE_ID,
            external_id: "API-101",
            title: "Get post by ID",
            type: "API",
            scenario_type: "Positive",
            component: "GET /posts/1",
            description: "",
            preconditions: "",
            postconditions: 'HTTP 200 {"id":1}',
            steps: [],
            test_data: null,
            source_refs: []
          }
        ]
      })
      .mockResolvedValue({ rows: [{ stage: "completed", logs_json: [] }] });

    scriptRunner.upsertScript.mockResolvedValueOnce({
      script: { id: "script-api-1", activeVersionId: "v-api-1", activeVersion: 1, source: "zyra" }
    });
    scriptRunner.getScript.mockResolvedValue({
      script: { id: "script-api-1", activeVersionId: "v-api-1", source: "zyra" }
    });
    scriptRunner.triggerRun.mockResolvedValueOnce({ run: { id: "run-api-1" } });

    const verifySpy = jest.spyOn(service as any, "runPlaywrightVerification").mockResolvedValueOnce({
      passed: true,
      errorMessage: null,
      errorContext: null,
      durationMs: 45,
      reportJson: { suites: [{ specs: [{ title: "t", tests: [{ results: [{ status: "passed", duration: 45 }] }] }] }] }
    });

    await service.executeJob(JOB_ID);
    verifySpy.mockRestore();

    expect(inspector.inspectPage).not.toHaveBeenCalled();
    expect(legacy.runProjectAiPrompt).not.toHaveBeenCalled();
    expect(scriptRunner.upsertScript).toHaveBeenCalledWith(
      USER_ID,
      PROJECT_ID,
      TESTCASE_ID,
      expect.objectContaining({
        scriptContent: expect.stringContaining("async ({ request }, testInfo)"),
        notes: "Generated by TestPilot API Automation (deterministic)"
      })
    );
  });
});
