import { BadRequestException, ForbiddenException, NotFoundException } from "@nestjs/common";
import archiver from "archiver";
import { sha256Script } from "../automation-agents/healing-patch.util";
import { ScriptRunnerController } from "./script-runner.controller";
import { ScriptRunnerService } from "./script-runner.service";
import { SCRIPT_RUNNER_JOB } from "./script-runner.constants";

const PROJECT_ID = "11111111-1111-4111-8111-111111111111";
const TESTCASE_ID = "22222222-2222-4222-8222-222222222222";
const USER_ID = "33333333-3333-4333-8333-333333333333";
const SCRIPT_ID = "44444444-4444-4444-8444-444444444444";
const VERSION_ID = "55555555-5555-4555-8555-555555555555";

function createMocks() {
  const query = jest.fn();
  const clientQuery = jest.fn();
  const db = {
    query,
    transaction: jest.fn(async (fn: (client: { query: jest.Mock }) => Promise<unknown>) =>
      fn({ query: clientQuery })
    )
  };
  const legacy = {
    requireSession: jest.fn((uid?: string | null) => {
      if (!uid) throw new BadRequestException({ error: "Authentication required" });
      return uid;
    }),
    requireProjectAccess: jest.fn().mockResolvedValue({ id: PROJECT_ID }),
    logProjectActivity: jest.fn().mockResolvedValue(undefined)
  };
  const queue = {
    add: jest.fn().mockResolvedValue({ id: "job-1" })
  };
  const storage = {
    put: jest.fn().mockResolvedValue(undefined)
  };
  const apiTokens = {
    issueToken: jest.fn().mockResolvedValue({
      id: "tok-1",
      name: "recorder:TC-1",
      scopes: ["read", "write"],
      tokenPrefix: "tsbo_…123456",
      lastUsedAt: null,
      createdAt: "2026-11-26T10:00:00Z",
      expiresAt: "2026-11-27T10:00:00Z",
      token: "tsbo_recorder_secret"
    })
  };

  const service = new ScriptRunnerService(db as any, legacy as any, storage as any, queue as any, apiTokens as any);
  return { service, db, query, clientQuery, legacy, storage, queue, apiTokens };
}

describe("ScriptRunnerService", () => {
  it("returns empty script state when no script exists for testcase", async () => {
    const { service, query } = createMocks();
    query
      .mockResolvedValueOnce({ rows: [{ id: TESTCASE_ID, title: "Login", external_id: "TC-1" }] })
      .mockResolvedValueOnce({ rows: [] });

    const res = await service.getScript(USER_ID, PROJECT_ID, TESTCASE_ID);
    expect(res).toEqual({ script: null, versions: [], recentRuns: [] });
  });

  it("rejects empty scriptContent or invalid targetUrl on upsert", async () => {
    const { service, query } = createMocks();
    query.mockResolvedValue({ rows: [{ id: TESTCASE_ID, title: "Login", external_id: "TC-1" }] });

    await expect(
      service.upsertScript(USER_ID, PROJECT_ID, TESTCASE_ID, { scriptContent: "   " })
    ).rejects.toThrow(BadRequestException);

    await expect(
      service.upsertScript(USER_ID, PROJECT_ID, TESTCASE_ID, {
        scriptContent: "test('ok', async () => {});",
        targetUrl: "ftp://invalid.local"
      })
    ).rejects.toThrow(BadRequestException);
  });

  it("creates a new script and version inside a transaction", async () => {
    const { service, query, clientQuery, legacy } = createMocks();
    const now = new Date("2026-11-25T10:00:00Z");

    query
      .mockResolvedValueOnce({ rows: [{ id: TESTCASE_ID, title: "Login", external_id: "TC-1" }] })
      .mockResolvedValueOnce({
        rows: [{
          id: SCRIPT_ID,
          project_id: PROJECT_ID,
          testcase_id: TESTCASE_ID,
          framework: "playwright-ts",
          target_url: "https://example.com/",
          status: "draft",
          active_version_id: VERSION_ID,
          active_version: 1,
          script_content: "test('login', async () => {});",
          source: "manual",
          created_at: now,
          updated_at: now
        }]
      })
      .mockResolvedValueOnce({
        rows: [{
          id: VERSION_ID,
          script_id: SCRIPT_ID,
          version: 1,
          script_content: "test('login', async () => {});",
          source: "manual",
          notes: "Initial",
          verified_locators: {},
          created_by: USER_ID,
          created_at: now
        }]
      })
      .mockResolvedValueOnce({ rows: [] });

    clientQuery
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ id: SCRIPT_ID }] })
      .mockResolvedValueOnce({ rows: [{ max_ver: 0 }] })
      .mockResolvedValueOnce({ rows: [{ id: VERSION_ID }] })
      .mockResolvedValueOnce({ rows: [] });

    const res = await service.upsertScript(USER_ID, PROJECT_ID, TESTCASE_ID, {
      scriptContent: "test('login', async () => {});",
      targetUrl: "https://example.com",
      notes: "Initial"
    });

    expect(res.script?.activeVersion).toBe(1);
    expect(res.versions).toHaveLength(1);
    expect(legacy.logProjectActivity).toHaveBeenCalledTimes(1);
  });

  it("throws NotFoundException when activating an unknown version", async () => {
    const { service, query, clientQuery } = createMocks();
    query.mockResolvedValueOnce({ rows: [{ id: TESTCASE_ID, title: "Login", external_id: "TC-1" }] });
    clientQuery.mockResolvedValueOnce({ rows: [] });

    await expect(
      service.activateVersion(USER_ID, PROJECT_ID, TESTCASE_ID, VERSION_ID)
    ).rejects.toThrow(NotFoundException);
  });

  it("throws BadRequestException when triggering a run without a saved script", async () => {
    const { service, query } = createMocks();
    query
      .mockResolvedValueOnce({ rows: [{ id: TESTCASE_ID, title: "Login", external_id: "TC-1" }] })
      .mockResolvedValueOnce({ rows: [] });

    await expect(service.triggerRun(USER_ID, PROJECT_ID, TESTCASE_ID)).rejects.toThrow(BadRequestException);
  });

  it("creates cycle, execution, run record and enqueues BullMQ job on triggerRun", async () => {
    const { service, query, clientQuery, queue } = createMocks();
    const now = new Date("2026-11-25T10:00:00Z");
    const runId = "66666666-6666-4666-8666-666666666666";

    query
      .mockResolvedValueOnce({ rows: [{ id: TESTCASE_ID, title: "Login", external_id: "TC-1" }] })
      .mockResolvedValueOnce({
        rows: [{ id: SCRIPT_ID, active_version_id: VERSION_ID, target_url: "https://example.com" }]
      });

    clientQuery
      .mockResolvedValueOnce({ rows: [{ id: "cycle-1" }] })
      .mockResolvedValueOnce({ rows: [{ id: "ci-1" }] })
      .mockResolvedValueOnce({ rows: [{ id: "exec-1" }] })
      .mockResolvedValueOnce({
        rows: [{
          id: runId,
          project_id: PROJECT_ID,
          testcase_id: TESTCASE_ID,
          script_id: SCRIPT_ID,
          version_id: VERSION_ID,
          cycle_id: "cycle-1",
          execution_id: "exec-1",
          status: "queued",
          target_url: "https://example.com",
          duration_ms: null,
          stdout: null,
          stderr: null,
          error_message: null,
          triggered_by: USER_ID,
          started_at: null,
          finished_at: null,
          created_at: now
        }]
      });

    const res = await service.triggerRun(USER_ID, PROJECT_ID, TESTCASE_ID);
    expect(res.run.status).toBe("queued");
    expect(queue.add).toHaveBeenCalledWith(
      SCRIPT_RUNNER_JOB,
      { runId, browser: "chromium" },
      expect.objectContaining({ removeOnComplete: 50, removeOnFail: 50 })
    );
  });

  it("deletes only the active version and falls back to the latest remaining version", async () => {
    const { service, query, clientQuery } = createMocks();
    const now = new Date("2026-11-25T10:00:00Z");
    const v2Id = "77777777-7777-4777-8777-777777777777";

    query
      .mockResolvedValueOnce({ rows: [{ id: TESTCASE_ID, title: "Login", external_id: "TC-1" }] })
      .mockResolvedValueOnce({
        rows: [{
          id: SCRIPT_ID,
          project_id: PROJECT_ID,
          testcase_id: TESTCASE_ID,
          framework: "playwright-ts",
          target_url: null,
          status: "draft",
          active_version_id: VERSION_ID,
          active_version: 1,
          script_content: "test('v1', async () => {});",
          source: "manual",
          created_at: now,
          updated_at: now
        }]
      })
      .mockResolvedValueOnce({
        rows: [{
          id: VERSION_ID,
          script_id: SCRIPT_ID,
          version: 1,
          script_content: "test('v1', async () => {});",
          source: "manual",
          notes: null,
          verified_locators: {},
          created_by: USER_ID,
          created_at: now
        }]
      })
      .mockResolvedValueOnce({ rows: [] });

    clientQuery
      .mockResolvedValueOnce({ rows: [{ script_id: SCRIPT_ID, active_version_id: v2Id, script_status: "draft" }] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ id: VERSION_ID, source: "manual", review_decision: null }] })
      .mockResolvedValueOnce({ rows: [] });

    const res = await service.deleteVersion(USER_ID, PROJECT_ID, TESTCASE_ID, v2Id);
    expect(res.script?.activeVersion).toBe(1);
    expect(res.versions).toHaveLength(1);
    expect(clientQuery).toHaveBeenCalledWith(
      expect.stringContaining("UPDATE test_scripts SET active_version_id = $2"),
      [SCRIPT_ID, VERSION_ID, "draft", USER_ID]
    );
  });

  it("deletes parent test_scripts row when deleting the last remaining version", async () => {
    const { service, query, clientQuery } = createMocks();

    query
      .mockResolvedValueOnce({ rows: [{ id: TESTCASE_ID, title: "Login", external_id: "TC-1" }] })
      .mockResolvedValueOnce({ rows: [] });

    clientQuery
      .mockResolvedValueOnce({ rows: [{ script_id: SCRIPT_ID, active_version_id: VERSION_ID }] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] });

    const res = await service.deleteVersion(USER_ID, PROJECT_ID, TESTCASE_ID, VERSION_ID);
    expect(res).toEqual({ script: null, versions: [], recentRuns: [] });
    expect(clientQuery).toHaveBeenCalledWith(`DELETE FROM test_scripts WHERE id = $1`, [SCRIPT_ID]);
  });

  it("extracts compact response-only API evidence from a Playwright trace.zip", async () => {
    const { service } = createMocks();
    const archive = archiver("zip", { zlib: { level: 9 } });
    const chunks: Buffer[] = [];
    archive.on("data", (chunk: Buffer) => chunks.push(chunk));
    const done = new Promise<Buffer>((resolve, reject) => {
      archive.on("end", () => resolve(Buffer.concat(chunks)));
      archive.on("error", reject);
    });

    const snapshotLine = JSON.stringify({
      type: "resource-snapshot",
      snapshot: {
        startedDateTime: "2026-11-26T00:00:00.000Z",
        time: 12.4,
        request: {
          method: "POST",
          url: "https://api.example.com/ProgramDetail",
          headers: [{ name: "content-type", value: "application/json" }],
          postData: { mimeType: "application/json", text: "", _file: "resources/req.json" }
        },
        response: {
          status: 200,
          statusText: "OK",
          headers: [{ name: "content-type", value: "application/json" }],
          content: { mimeType: "application/json", _file: "resources/res.json" }
        }
      }
    });

    archive.append(`${snapshotLine}\n`, { name: "0-trace.network" });
    archive.append(JSON.stringify({ FIDProgram: 75 }), { name: "resources/req.json" });
    archive.append(JSON.stringify({ ok: true }), { name: "resources/res.json" });
    await archive.finalize();

    const zipBuffer = await done;
    const evidence = service.extractApiResponseEvidence(zipBuffer);
    expect(evidence?.calls).toHaveLength(1);
    expect(evidence?.calls[0]).toEqual({
      method: "POST",
      url: "https://api.example.com/ProgramDetail",
      status: 200,
      statusText: "OK",
      durationMs: 12,
      request: { headers: [], body: null },
      response: { headers: [], body: '{"ok":true}' }
    });
  });

  it("issues a scoped recorder session token after reclaiming prior recorder tokens", async () => {
    const { service, query, apiTokens } = createMocks();
    query
      .mockResolvedValueOnce({ rows: [{ id: TESTCASE_ID, title: "Login", external_id: "TC-1" }] })
      .mockResolvedValueOnce({ rows: [] });

    const res = await service.issueRecorderSession(USER_ID, PROJECT_ID, TESTCASE_ID);

    expect(query).toHaveBeenCalledWith(
      expect.stringContaining("DELETE FROM api_tokens"),
      [PROJECT_ID, USER_ID]
    );
    expect(apiTokens.issueToken).toHaveBeenCalledWith(
      USER_ID,
      PROJECT_ID,
      "recorder:TC-1",
      ["read", "write"],
      1
    );
    expect(res).toEqual({
      token: "tsbo_recorder_secret",
      expiresAt: "2026-11-27T10:00:00Z",
      projectId: PROJECT_ID,
      testcaseId: TESTCASE_ID,
      testcaseTitle: "Login",
      testcaseExternalId: "TC-1"
    });
  });

  it("creates one cycle and queues all runnable scripts in a suite on triggerSuiteRun", async () => {
    const { service, query, clientQuery, queue } = createMocks();
    const SUITE_ID = "66666666-6666-4666-8666-666666666666";
    const now = new Date("2026-11-26T15:00:00Z");

    query
      .mockResolvedValueOnce({ rows: [{ id: SUITE_ID, name: "Auth Suite" }] })
      .mockResolvedValueOnce({
        rows: [
          {
            testcase_id: TESTCASE_ID,
            title: "Login",
            script_id: SCRIPT_ID,
            active_version_id: VERSION_ID,
            target_url: "https://example.com/"
          }
        ]
      });

    clientQuery
      .mockResolvedValueOnce({ rows: [{ id: "cycle-suite-1" }] })
      .mockResolvedValueOnce({ rows: [{ id: "ci-1" }] })
      .mockResolvedValueOnce({ rows: [{ id: "exec-1" }] })
      .mockResolvedValueOnce({
        rows: [
          {
            id: "run-suite-1",
            project_id: PROJECT_ID,
            testcase_id: TESTCASE_ID,
            script_id: SCRIPT_ID,
            version_id: VERSION_ID,
            cycle_id: "cycle-suite-1",
            execution_id: "exec-1",
            status: "queued",
            target_url: "https://example.com/",
            duration_ms: null,
            stdout: null,
            stderr: null,
            error_message: null,
            triggered_by: USER_ID,
            started_at: null,
            finished_at: null,
            created_at: now
          }
        ]
      });

    const res = await service.triggerSuiteRun(USER_ID, PROJECT_ID, SUITE_ID);
    expect(res.cycleId).toBe("cycle-suite-1");
    expect(res.queuedCount).toBe(1);
    expect(queue.add).toHaveBeenCalledWith(
      SCRIPT_RUNNER_JOB,
      { runId: "run-suite-1", browser: "chromium" },
      expect.any(Object)
    );
  });

  it("exports HTML, JSON, and JUnit XML reports for a cycle", async () => {
    const { service, query } = createMocks();
    const CYCLE_ID = "77777777-7777-4777-8777-777777777777";
    const cases = [
      {
        testcase_id: TESTCASE_ID,
        external_id: "TC-1",
        title: "Login works",
        exec_status: "Passed",
        duration_ms: 1200,
        error_message: null,
        executed_at: "2026-11-26T15:00:00Z",
        stdout: "ok",
        stderr: null,
        target_url: "https://example.com"
      },
      {
        testcase_id: "88888888-8888-4888-8888-888888888888",
        external_id: "TC-2",
        title: "Logout fails",
        exec_status: "Failed",
        duration_ms: 800,
        error_message: "Button not found",
        executed_at: "2026-11-26T15:00:02Z",
        stdout: null,
        stderr: "Timeout",
        target_url: "https://example.com"
      }
    ];

    query
      .mockResolvedValueOnce({ rows: [{ id: CYCLE_ID, name: "Suite Run: Auth", status: "Completed", started_at: null, closed_at: null }] })
      .mockResolvedValueOnce({ rows: cases })
      .mockResolvedValueOnce({ rows: [{ id: CYCLE_ID, name: "Suite Run: Auth", status: "Completed", started_at: null, closed_at: null }] })
      .mockResolvedValueOnce({ rows: cases })
      .mockResolvedValueOnce({ rows: [{ id: CYCLE_ID, name: "Suite Run: Auth", status: "Completed", started_at: null, closed_at: null }] })
      .mockResolvedValueOnce({ rows: cases });

    const html = await service.exportCycleReport(USER_ID, PROJECT_ID, CYCLE_ID, "html");
    expect(html.fileName).toBe("suite-run-auth.html");
    expect(html.content).toContain("Suite Run: Auth");
    expect(html.content).toContain("Button not found");

    const json = await service.exportCycleReport(USER_ID, PROJECT_ID, CYCLE_ID, "json");
    const parsed = JSON.parse(String(json.content));
    expect(parsed.stats).toMatchObject({ total: 2, expected: 1, unexpected: 1 });

    const junit = await service.exportCycleReport(USER_ID, PROJECT_ID, CYCLE_ID, "junit");
    expect(junit.fileName).toBe("suite-run-auth.xml");
    expect(junit.content).toContain('<failure message="Button not found">');
  });

  it("blocks direct PUT /script promotion to verified for healer or requires_review scripts", async () => {
    const { service, query, clientQuery } = createMocks();
    query.mockResolvedValueOnce({ rows: [{ id: TESTCASE_ID, title: "Login", external_id: "TC-1" }] });
    clientQuery
      .mockResolvedValueOnce({ rows: [] }) // INSERT ON CONFLICT
      .mockResolvedValueOnce({
        rows: [{ id: SCRIPT_ID, status: "requires_review", active_source: "healer", active_review_decision: null }]
      });

    await expect(
      service.upsertScript(USER_ID, PROJECT_ID, TESTCASE_ID, {
        scriptContent: "test('ok', async () => {});",
        status: "verified"
      })
    ).rejects.toThrow(BadRequestException);
  });

  it("approves and rejects healed scripts via reviewScript with mandatory verification, auth, & revert", async () => {
    const { service, query, clientQuery, legacy, db } = createMocks();
    const controller = new ScriptRunnerController(service);
    legacy.requireProjectAccess.mockResolvedValue({ id: PROJECT_ID, caller_role: "qa_engineer" });
    (legacy as any).normalizeRole = jest.fn((r: string) => (r || "qa_engineer") as any);

    // 1. Public HTTP controller rejects skipVerification bypass
    expect(() =>
      controller.reviewScript(
        { userId: USER_ID } as any,
        PROJECT_ID,
        TESTCASE_ID,
        { decision: "approve", skipVerification: true }
      )
    ).toThrow(BadRequestException);

    // 2. Unauthorized reviewer is rejected with ForbiddenException
    legacy.requireProjectAccess.mockResolvedValueOnce({ id: PROJECT_ID, caller_role: "viewer" });
    (legacy as any).normalizeRole = jest.fn((r: string) => (r === "viewer" ? ("viewer" as any) : ("qa_engineer" as any)));
    await expect(
      service.reviewScript(USER_ID, PROJECT_ID, TESTCASE_ID, { decision: "approve" })
    ).rejects.toThrow(ForbiddenException);

    // 3. Failed verification blocks promotion to verified
    const verifySpy = jest
      .spyOn(service as any, "verifyScriptContentBeforeApproval")
      .mockRejectedValueOnce(new BadRequestException("Approval blocked: script failed verification"))
      .mockResolvedValueOnce(undefined);

    const failSummary = {
      baselineOutcome: "REPRODUCIBLE_FAILURE",
      finalOutcome: "VERIFIED_PASS",
      eligibleForApproval: true,
      ineligibleReasons: [],
      completeness: { passed: true },
      integrityClassification: "SAFE",
      oracleCompleteness: "complete",
      baseline: {
        phase: "BASELINE",
        runId: "r0",
        testcaseId: TESTCASE_ID,
        scriptVersionId: "v1",
        scriptHash: sha256Script("old"),
        timestamp: "2026-11-30T12:00:00Z",
        targetUrl: "https://example.com",
        targetOrigin: "https://example.com",
        browser: "chromium",
        playwrightVersion: "1.65.1",
        executionConfigHash: "sha256:cfg",
        testDataHash: "sha256:data",
        passed: false,
        durationMs: 100,
        discoveredTests: 1,
        executedTests: 1,
        passedTests: 0,
        failedTests: 1,
        skippedTests: 0,
        testTitles: ["fail"],
        failureCategory: "selector_not_found",
        reporterComplete: true,
        errorMessage: "err"
      },
      candidate: {
        phase: "HEALED_CANDIDATE",
        runId: "r1",
        testcaseId: TESTCASE_ID,
        scriptVersionId: VERSION_ID,
        scriptHash: sha256Script("test('fail', () => {});"),
        timestamp: "2026-11-30T12:00:00Z",
        targetUrl: "https://example.com",
        targetOrigin: "https://example.com",
        browser: "chromium",
        playwrightVersion: "1.65.1",
        executionConfigHash: "sha256:cfg",
        testDataHash: "sha256:data",
        passed: true,
        durationMs: 100,
        discoveredTests: 1,
        executedTests: 1,
        passedTests: 1,
        failedTests: 0,
        skippedTests: 0,
        testTitles: ["fail"],
        failureCategory: null,
        reporterComplete: true,
        errorMessage: null
      }
    };

    query
      .mockResolvedValueOnce({ rows: [{ id: TESTCASE_ID, title: "Login", external_id: "TC-1" }] })
      .mockResolvedValueOnce({ rows: [{ id: SCRIPT_ID, status: "requires_review", target_url: "https://example.com", active_version_id: VERSION_ID }] })
      .mockResolvedValueOnce({ rows: [{ id: VERSION_ID, version: 2, script_content: "test('fail', () => {});", source: "healer", verification_summary: failSummary }] });

    await expect(
      service.reviewScript(USER_ID, PROJECT_ID, TESTCASE_ID, { decision: "approve" })
    ).rejects.toThrow(BadRequestException);
    expect(clientQuery).not.toHaveBeenCalled();

    // 4. Ineligible healer verification_summary (FLAKY / hash mismatch) blocks approval
    query
      .mockResolvedValueOnce({ rows: [{ id: TESTCASE_ID, title: "Login", external_id: "TC-1" }] })
      .mockResolvedValueOnce({ rows: [{ id: SCRIPT_ID, status: "requires_review", target_url: "https://example.com", active_version_id: VERSION_ID }] })
      .mockResolvedValueOnce({
        rows: [{
          id: VERSION_ID,
          version: 2,
          script_content: "test('ok', () => {});",
          source: "healer",
          verification_summary: {
            finalOutcome: "FLAKY",
            eligibleForApproval: false,
            ineligibleReasons: ["Flaky repeat run"],
            candidate: { scriptHash: sha256Script("test('ok', () => {});"), scriptVersionId: VERSION_ID }
          }
        }]
      });

    await expect(
      service.reviewScript(USER_ID, PROJECT_ID, TESTCASE_ID, { decision: "approve" })
    ).rejects.toThrow(BadRequestException);
    expect(clientQuery).not.toHaveBeenCalled();

    // 5. Successful verification + eligible verification_summary allows promotion to verified
    const evBase = {
      phase: "BASELINE",
      runId: "r1",
      testcaseId: TESTCASE_ID,
      scriptVersionId: "v1",
      scriptHash: sha256Script("old"),
      timestamp: "2026-11-30T12:00:00Z",
      targetUrl: "https://example.com",
      targetOrigin: "https://example.com",
      browser: "chromium",
      playwrightVersion: "1.65.1",
      executionConfigHash: "sha256:cfg",
      testDataHash: "sha256:data",
      passed: false,
      durationMs: 100,
      discoveredTests: 1,
      executedTests: 1,
      passedTests: 0,
      failedTests: 1,
      skippedTests: 0,
      testTitles: ["ok"],
      failureCategory: "selector_not_found",
      reporterComplete: true,
      errorMessage: "err"
    };
    const validSummary = {
      baselineOutcome: "REPRODUCIBLE_FAILURE",
      finalOutcome: "VERIFIED_PASS",
      eligibleForApproval: true,
      ineligibleReasons: [],
      completeness: { passed: true },
      integrityClassification: "SAFE",
      oracleCompleteness: "complete",
      baseline: evBase,
      candidate: {
        ...evBase,
        phase: "HEALED_CANDIDATE",
        scriptVersionId: VERSION_ID,
        scriptHash: sha256Script("test('ok', () => {});"),
        passed: true,
        passedTests: 1,
        failedTests: 0,
        failureCategory: null
      }
    };
    query
      .mockResolvedValueOnce({ rows: [{ id: TESTCASE_ID, title: "Login", external_id: "TC-1" }] })
      .mockResolvedValueOnce({ rows: [{ id: SCRIPT_ID, status: "requires_review", target_url: "https://example.com", active_version_id: VERSION_ID }] })
      .mockResolvedValueOnce({
        rows: [{
          id: VERSION_ID,
          version: 2,
          script_content: "test('ok', () => {});",
          source: "healer",
          verification_summary: validSummary
        }]
      })
      .mockResolvedValueOnce({ rows: [{ id: SCRIPT_ID, project_id: PROJECT_ID, testcase_id: TESTCASE_ID, framework: "playwright-ts", status: "verified", active_version_id: VERSION_ID, active_version: 2, script_content: "test('ok', () => {});", source: "healer", created_at: new Date(), updated_at: new Date() }] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] });

    const approved = await service.reviewScript(USER_ID, PROJECT_ID, TESTCASE_ID, {
      decision: "approve",
      notes: "Selectors verified"
    });
    expect(verifySpy).toHaveBeenCalledTimes(2);
    verifySpy.mockRestore();
    expect(approved.script?.status).toBe("verified");
    expect(legacy.logProjectActivity).toHaveBeenCalledWith(
      PROJECT_ID,
      USER_ID,
      "approved_healed_script",
      "testcase",
      TESTCASE_ID,
      "Login",
      expect.objectContaining({ versionId: VERSION_ID, version: 2 })
    );

    // 5. Reject path reverts to prior version
    const PRIOR_VER = "66666666-6666-4666-8666-666666666666";
    query
      .mockResolvedValueOnce({ rows: [{ id: TESTCASE_ID, title: "Login", external_id: "TC-1" }] })
      .mockResolvedValueOnce({ rows: [{ id: SCRIPT_ID, status: "requires_review", target_url: "https://example.com", active_version_id: VERSION_ID }] })
      .mockResolvedValueOnce({ rows: [{ id: VERSION_ID, version: 2, script_content: "test('ok', () => {});", source: "healer" }] })
      .mockResolvedValueOnce({ rows: [{ id: SCRIPT_ID, project_id: PROJECT_ID, testcase_id: TESTCASE_ID, framework: "playwright-ts", status: "draft", active_version_id: PRIOR_VER, active_version: 1, script_content: "orig", source: "zyra", created_at: new Date(), updated_at: new Date() }] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] });

    clientQuery
      .mockResolvedValueOnce({ rows: [] }) // UPDATE version rejected
      .mockResolvedValueOnce({ rows: [{ id: PRIOR_VER, review_decision: null }] }) // fallback version
      .mockResolvedValueOnce({ rows: [] }); // UPDATE test_scripts

    const rejected = await service.reviewScript(USER_ID, PROJECT_ID, TESTCASE_ID, {
      decision: "reject",
      notes: "Weakened assertion"
    });
    expect(rejected.script?.status).toBe("draft");
    expect(rejected.script?.activeVersionId).toBe(PRIOR_VER);
    expect(db.transaction).toHaveBeenCalled();
  });

  it("Gate C: fails closed on null healer verification_summary and blocks activating rejected/unapproved healer versions", async () => {
    const { service, query, clientQuery, legacy } = createMocks();
    legacy.requireProjectAccess.mockResolvedValue({ id: PROJECT_ID, caller_role: "qa_engineer" });
    (legacy as any).normalizeRole = jest.fn(() => "qa_engineer");

    // 1. Null verification_summary on healer version must fail closed
    query
      .mockResolvedValueOnce({ rows: [{ id: TESTCASE_ID, title: "Login", external_id: "TC-1" }] })
      .mockResolvedValueOnce({ rows: [{ id: SCRIPT_ID, status: "requires_review", target_url: "https://example.com", active_version_id: VERSION_ID }] })
      .mockResolvedValueOnce({ rows: [{ id: VERSION_ID, version: 2, script_content: "test('ok', () => {});", source: "healer", verification_summary: null }] });

    await expect(
      service.reviewScript(USER_ID, PROJECT_ID, TESTCASE_ID, { decision: "approve" })
    ).rejects.toThrow(BadRequestException);

    // 2. activateVersion rejects rejected versions
    query.mockResolvedValueOnce({ rows: [{ id: TESTCASE_ID, title: "Login", external_id: "TC-1" }] });
    clientQuery.mockResolvedValueOnce({
      rows: [{ script_id: SCRIPT_ID, source: "healer", review_decision: "rejected", script_status: "draft" }]
    });
    await expect(
      service.activateVersion(USER_ID, PROJECT_ID, TESTCASE_ID, VERSION_ID)
    ).rejects.toThrow(BadRequestException);

    // 3. activateVersion rejects unapproved healer versions
    query.mockResolvedValueOnce({ rows: [{ id: TESTCASE_ID, title: "Login", external_id: "TC-1" }] });
    clientQuery.mockResolvedValueOnce({
      rows: [{ script_id: SCRIPT_ID, source: "healer", review_decision: null, script_status: "requires_review" }]
    });
    await expect(
      service.activateVersion(USER_ID, PROJECT_ID, TESTCASE_ID, VERSION_ID)
    ).rejects.toThrow(BadRequestException);

    // 4. triggerRun blocks unapproved healer versions
    query
      .mockResolvedValueOnce({ rows: [{ id: TESTCASE_ID, title: "Login", external_id: "TC-1" }] })
      .mockResolvedValueOnce({
        rows: [{ id: SCRIPT_ID, active_version_id: VERSION_ID, target_url: "https://example.com", source: "healer", review_decision: null }]
      });
    await expect(
      service.triggerRun(USER_ID, PROJECT_ID, TESTCASE_ID)
    ).rejects.toThrow(BadRequestException);
  });

  it("Fix A: triggerSuiteRun enforces version approval even with onlyVerified=false, and executeRunJob revalidates at worker time", async () => {
    const { service, query, clientQuery, queue } = createMocks();
    query
      .mockResolvedValueOnce({ rows: [{ id: "suite-1", name: "Auth" }] })
      .mockResolvedValueOnce({
        rows: [{ testcase_id: TESTCASE_ID, title: "Login", script_id: SCRIPT_ID, active_version_id: VERSION_ID, target_url: "https://example.com" }]
      });
    clientQuery
      .mockResolvedValueOnce({ rows: [{ id: "cycle-1" }] })
      .mockResolvedValueOnce({ rows: [{ id: "ci-1" }] })
      .mockResolvedValueOnce({ rows: [{ id: "exec-1" }] })
      .mockResolvedValueOnce({
        rows: [{
          id: "run-1",
          project_id: PROJECT_ID,
          testcase_id: TESTCASE_ID,
          script_id: SCRIPT_ID,
          version_id: VERSION_ID,
          cycle_id: "cycle-1",
          execution_id: "exec-1",
          status: "queued",
          target_url: "https://example.com",
          duration_ms: null,
          stdout: null,
          stderr: null,
          error_message: null,
          triggered_by: USER_ID,
          started_at: null,
          finished_at: null,
          created_at: new Date()
        }]
      });

    await service.triggerSuiteRun(USER_ID, PROJECT_ID, "11111111-1111-4111-8111-111111111111", {
      onlyVerified: false
    });
    const suiteSql = String(query.mock.calls[1]?.[0] || "");
    expect(suiteSql).toContain("v.review_decision IS DISTINCT FROM 'rejected'");
    expect(suiteSql).toContain("(v.source <> 'healer' OR v.review_decision = 'approved')");
    expect(queue.add).toHaveBeenCalledTimes(1);

    // executeRunJob blocks rejected, unapproved healer, and stale active_version_id
    const finalizeSpy = jest.spyOn(service as any, "finalizeRun").mockResolvedValue(undefined);
    for (const badRow of [
      { source: "manual", review_decision: "rejected", active_version_id: VERSION_ID },
      { source: "healer", review_decision: null, active_version_id: VERSION_ID },
      { source: "healer", review_decision: "approved", active_version_id: "99999999-9999-4999-8999-999999999999" }
    ]) {
      query
        .mockResolvedValueOnce({
          rows: [{
            id: "run-bad",
            project_id: PROJECT_ID,
            testcase_id: TESTCASE_ID,
            version_id: VERSION_ID,
            cycle_id: "c1",
            execution_id: "e1",
            target_url: "https://example.com",
            triggered_by: USER_ID,
            script_content: "test('x', () => {});",
            ...badRow
          }]
        })
        .mockResolvedValueOnce({ rows: [] });
      await service.executeRunJob("run-bad", "chromium");
    }
    expect(finalizeSpy).toHaveBeenCalledTimes(3);
    for (const call of finalizeSpy.mock.calls) {
      expect(call[3]).toMatchObject({ status: "error" });
    }
    finalizeSpy.mockRestore();
  });

  it("Fix C: deleteVersion skips rejected/unapproved fallback and clears active_version_id when none eligible", async () => {
    const { service, query, clientQuery } = createMocks();
    const V_APPROVED = "77777777-7777-4777-8777-777777777777";
    const V_REJECTED = "88888888-8888-4888-8888-888888888888";

    // Case 1: Latest remaining is rejected, older approved exists -> falls back to older approved
    query
      .mockResolvedValueOnce({ rows: [{ id: TESTCASE_ID, title: "Login", external_id: "TC-1" }] })
      .mockResolvedValueOnce({ rows: [] });
    clientQuery
      .mockResolvedValueOnce({ rows: [{ script_id: SCRIPT_ID, active_version_id: VERSION_ID, script_status: "verified" }] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({
        rows: [
          { id: V_REJECTED, source: "healer", review_decision: "rejected" },
          { id: V_APPROVED, source: "healer", review_decision: "approved" }
        ]
      })
      .mockResolvedValueOnce({ rows: [] });

    await service.deleteVersion(USER_ID, PROJECT_ID, TESTCASE_ID, VERSION_ID);
    expect(clientQuery.mock.calls[3]?.[1]).toEqual([SCRIPT_ID, V_APPROVED, "verified", USER_ID]);

    // Case 2: Only unapproved healer remains -> clears active_version_id = NULL & sets requires_review
    query
      .mockResolvedValueOnce({ rows: [{ id: TESTCASE_ID, title: "Login", external_id: "TC-1" }] })
      .mockResolvedValue({ rows: [] });
    clientQuery.mockReset();
    clientQuery
      .mockResolvedValueOnce({ rows: [{ script_id: SCRIPT_ID, active_version_id: VERSION_ID, script_status: "verified" }] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ id: V_REJECTED, source: "healer", review_decision: null }] })
      .mockResolvedValueOnce({ rows: [] });

    await service.deleteVersion(USER_ID, PROJECT_ID, TESTCASE_ID, VERSION_ID);
    expect(String(clientQuery.mock.calls[3]?.[0])).toContain("active_version_id = NULL");
    expect(clientQuery.mock.calls[3]?.[1]).toEqual([SCRIPT_ID, "requires_review", USER_ID]);
  });

  it("Fix D: recordHeadedRun blocks rejected and unapproved healer versions, and binds version+hash on official headed runs", async () => {
    const { service, query, clientQuery } = createMocks();
    query
      .mockResolvedValueOnce({ rows: [{ id: TESTCASE_ID, title: "Login", external_id: "TC-1" }] })
      .mockResolvedValueOnce({ rows: [{ id: SCRIPT_ID, active_version_id: VERSION_ID, source: "healer", review_decision: "rejected", script_content: "t" }] });
    await expect(
      service.recordHeadedRun(USER_ID, PROJECT_ID, TESTCASE_ID, { status: "passed" })
    ).rejects.toThrow(BadRequestException);

    query
      .mockResolvedValueOnce({ rows: [{ id: TESTCASE_ID, title: "Login", external_id: "TC-1" }] })
      .mockResolvedValueOnce({ rows: [{ id: SCRIPT_ID, active_version_id: VERSION_ID, source: "healer", review_decision: null, script_content: "t" }] });
    await expect(
      service.recordHeadedRun(USER_ID, PROJECT_ID, TESTCASE_ID, { status: "passed" })
    ).rejects.toThrow(BadRequestException);

    query
      .mockResolvedValueOnce({ rows: [{ id: TESTCASE_ID, title: "Login", external_id: "TC-1" }] })
      .mockResolvedValueOnce({ rows: [{ id: SCRIPT_ID, active_version_id: VERSION_ID, source: "healer", review_decision: "approved", script_content: "test('ok', () => {});" }] });
    clientQuery
      .mockResolvedValueOnce({ rows: [{ id: "cycle-h" }] })
      .mockResolvedValueOnce({ rows: [{ id: "ci-h" }] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ id: "exec-h" }] })
      .mockResolvedValueOnce({ rows: [{ id: "run-h", project_id: PROJECT_ID, testcase_id: TESTCASE_ID, script_id: SCRIPT_ID, version_id: VERSION_ID, cycle_id: "cycle-h", execution_id: "exec-h", status: "passed", target_url: null, duration_ms: 100, stdout: null, stderr: null, error_message: null, triggered_by: USER_ID, started_at: new Date(), finished_at: new Date(), created_at: new Date() }] });

    const headed = await service.recordHeadedRun(USER_ID, PROJECT_ID, TESTCASE_ID, { status: "passed", durationMs: 100 });
    expect(headed.run?.versionId).toBe(VERSION_ID);
    const execInsertArgs = clientQuery.mock.calls[3]?.[1];
    expect(String(execInsertArgs?.[5])).toContain(`version:${VERSION_ID}`);
    expect(String(execInsertArgs?.[5])).toContain(sha256Script("test('ok', () => {});"));
  });
});
