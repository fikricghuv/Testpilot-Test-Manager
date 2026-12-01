import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, request as pwRequest, test, type APIRequestContext, type Page } from "@playwright/test";
import { env } from "../utils/env";
import { startFakeAiServer, type FakeAiServer } from "../utils/fake-ai-server";
import { exec, literal, scalar } from "../utils/psql";
import {
  loginAs,
  provisionRbacTenant,
  rbacSuiteSkipReason,
  type RbacTenant
} from "../utils/rbac-tenant";

/*
 * Checkpoint 2.1 — Healer End-to-End Integration Verification.
 *
 * Exercises the REAL Healer pipeline end to end:
 *   TestCaseScriptTab ("Heal with AI") -> Backend -> BullMQ -> PageInspector ->
 *   FakeAiServer (deterministic HealingPatchProposal) -> AST Assertion Integrity ->
 *   PostgreSQL (test_scripts / test_script_versions.healing_patch) ->
 *   TestCaseScriptTab Review Banner -> Human Reject / Approve (with real Playwright verification).
 *
 * Requires ALLOW_PRIVATE_AI_HOSTS=true and ALLOW_PRIVATE_AUTOMATION_TARGETS=true on the
 * backend container so it can reach the host-bound FakeAiServer and local test app via
 * host.docker.internal.
 */

interface LocalAppServer {
  url: string;
  close: () => Promise<void>;
}

async function startLocalControlledApp(): Promise<LocalAppServer> {
  const server: Server = createServer((_req, res) => {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(`<!doctype html>
<html>
  <head><title>TestPilot Controlled Target</title></head>
  <body>
    <button data-testid="submit-btn" type="button">Submit</button>
    <div class="status">Approved</div>
  </body>
</html>`);
  });

  await new Promise<void>((resolve) => server.listen(0, "0.0.0.0", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://host.docker.internal:${port}`,
    close: () => new Promise((resolve) => server.close(() => resolve()))
  };
}

test.describe("Healer E2E integration & review gate (Checkpoint 2.1)", () => {
  let tenant: RbacTenant | null = null;
  let asOwner: APIRequestContext;
  let ai: FakeAiServer;
  let app: LocalAppServer;

  test.beforeAll(async () => {
    tenant = await provisionRbacTenant("healer-review");
    if (!tenant) return;
    asOwner = await loginAs(tenant.owner);
    ai = await startFakeAiServer();
    app = await startLocalControlledApp();
  });

  test.afterAll(async () => {
    await asOwner?.dispose();
    await ai?.close();
    await app?.close();
  });

  test.beforeEach(async () => {
    const reason = rbacSuiteSkipReason(tenant);
    test.skip(reason !== null, reason ?? "");
    ai?.reset();
    if (tenant) {
      purgeProjectArtifacts();
      await allocateFakeAiKey();
    }
  });

  test.afterEach(() => {
    if (tenant) purgeProjectArtifacts();
  });

  function purgeProjectArtifacts(): void {
    const project = literal(tenant!.mainProjectId);
    const org = literal(tenant!.organizationId);
    exec(`DELETE FROM test_agent_jobs WHERE project_id = ${project};`);
    exec(`DELETE FROM test_script_runs WHERE project_id = ${project};`);
    exec(`DELETE FROM test_scripts WHERE project_id = ${project};`);
    exec(`DELETE FROM testcases WHERE project_id = ${project};`);
    exec(`DELETE FROM project_ai_key_allocations WHERE project_id = ${project};`);
    exec(`DELETE FROM workspace_ai_keys WHERE organization_id = ${org};`);
  }

  async function allocateFakeAiKey(): Promise<void> {
    const keyRes = await asOwner.post("/api/workspace/ai-keys", {
      data: {
        name: `E2E Healer Fake AI ${Date.now()}`,
        provider: "openai",
        apiKey: "sk-e2e-fake-healer",
        baseUrl: ai.baseUrl
      },
      failOnStatusCode: false
    });
    expect(keyRes.status(), `creating fake AI key: ${await keyRes.text()}`).toBe(201);
    const key = await keyRes.json();
    const allocRes = await asOwner.post("/api/workspace/ai-keys/allocations", {
      data: { projectId: tenant!.mainProjectId, workspaceAiKeyId: key.id },
      failOnStatusCode: false
    });
    expect(allocRes.status(), `allocating fake AI key: ${await allocRes.text()}`).toBe(201);
  }

  async function seedTestCaseWithFailingScript(title: string): Promise<{ testcaseId: string; v1Id: string }> {
    const tcRes = await asOwner.post(`/api/projects/${tenant!.mainProjectId}/testcases`, {
      data: {
        title,
        postconditions: "Approved status is visible after submitting",
        steps: [{ action: "Click submit button", expected: "Approved text is visible" }]
      }
    });
    expect(tcRes.status()).toBeLessThan(300);
    const tcJson = await tcRes.json();
    const testcaseId: string = tcJson.id ?? tcJson.testcase?.id;

    // #old-submit does not exist on the controlled app -> fails reliably; submit-btn exists -> heals cleanly.
    const failingScript = [
      `import { test, expect } from "@playwright/test";`,
      `test("controlled heal", async ({ page }) => {`,
      `  await page.goto(${JSON.stringify(app.url)});`,
      `  await page.locator("#old-submit").click({ timeout: 1500 });`,
      `  await expect(page.getByText("Approved")).toBeVisible();`,
      `});`
    ].join("\n");

    const scriptRes = await asOwner.put(
      `/api/projects/${tenant!.mainProjectId}/testcases/${testcaseId}/script`,
      {
        data: {
          scriptContent: failingScript,
          targetUrl: app.url,
          status: "draft",
          source: "zyra",
          notes: "Baseline v1"
        }
      }
    );
    expect(scriptRes.status()).toBe(200);
    const scriptJson = await scriptRes.json();
    const scriptId: string = scriptJson.script.id;
    const v1Id: string = scriptJson.script.activeVersionId;

    // Seed a failed run on v1 so TestCaseScriptTab renders the "Heal with AI" button.
    exec(
      `INSERT INTO test_script_runs (project_id, testcase_id, script_id, version_id, status, target_url, error_message)
       VALUES (${literal(tenant!.mainProjectId)}, ${literal(testcaseId)}, ${literal(scriptId)}, ${literal(v1Id)}, 'failed', ${literal(app.url)}, 'Timeout waiting for #old-submit');`
    );

    return { testcaseId, v1Id };
  }

  async function signInBrowser(page: Page): Promise<void> {
    const state = await asOwner.storageState();
    await page.context().addCookies(state.cookies);
  }

  async function openScriptTabInUi(page: Page, tcTitle: string): Promise<void> {
    await page.goto(`/projects/${tenant!.mainProjectId}/testcases`);
    await page.getByRole("button", { name: tcTitle }).click();
    const panel = page.locator("aside");
    await panel.getByRole("button", { name: "Script", exact: true }).click();
    await expect(panel.getByText("Playwright (TypeScript)")).toBeVisible();
  }

  test("Scenario A & E — SAFE patch via UI Heal -> requires_review -> DB metadata -> Approve & Verify", async ({ page }) => {
    const title = `Healer SAFE & Approve ${Date.now()}`;
    const { testcaseId } = await seedTestCaseWithFailingScript(title);

    ai.queueReply({
      diagnosis: "Submit button selector #old-submit is missing in DOM",
      rationale: "Replaced #old-submit with verified data-testid='submit-btn'",
      evidence: ["Timeout waiting for locator('#old-submit')"],
      edits: [
        {
          category: "locator",
          originalSnippet: `page.locator("#old-submit")`,
          replacementSnippet: `page.getByTestId("submit-btn")`,
          reason: "Use live data-testid locator"
        }
      ]
    });

    await signInBrowser(page);
    await openScriptTabInUi(page, title);

    const panel = page.locator("aside");
    await panel.getByRole("button", { name: "Heal with AI" }).click();

    // Wait for BullMQ worker + Playwright verification + UI poll to show the review banner
    const banner = panel.getByTestId("healer-review-banner");
    await expect(banner).toBeVisible({ timeout: 60_000 });
    await expect(banner.getByTestId("assertion-integrity-summary")).toContainText("SAFE");
    await expect(banner).toContainText("Submit button selector #old-submit is missing in DOM");
    await expect(banner).toContainText("Replaced #old-submit with verified data-testid='submit-btn'");

    // Confirm Compare Original shows Unified Patch Diff
    await banner.getByRole("button", { name: /Compare Original/i }).click();
    await expect(banner).toContainText("Unified Patch Diff");
    await expect(banner).toContainText(`-  await page.locator("#old-submit").click({ timeout: 1500 });`);

    // Verify PostgreSQL persistence (requires_review + healing_patch metadata, NOT verified)
    const dbStatus = scalar(`SELECT status FROM test_scripts WHERE testcase_id = ${literal(testcaseId)};`);
    expect(dbStatus).toBe("requires_review");
    const dbPatchJson = scalar(
      `SELECT healing_patch::text FROM test_script_versions v JOIN test_scripts s ON s.active_version_id = v.id WHERE s.testcase_id = ${literal(testcaseId)};`
    );
    expect(dbPatchJson).toBeTruthy();
    const dbPatch = JSON.parse(dbPatchJson!);
    expect(dbPatch.classification).toBe("SAFE");
    expect(dbPatch.patchStatus).toBe("applied");
    expect(dbPatch.baselineHash).toMatch(/^sha256:/);
    expect(dbPatch.proposedHash).toMatch(/^sha256:/);
    expect(dbPatch.unifiedDiff).toContain("getByTestId(\"submit-btn\")");

    // Scenario E security checks: anonymous caller & skipVerification bypass rejected
    const anonCtx = await pwRequest.newContext({ baseURL: env.apiBaseUrl });
    try {
      const anonRes = await anonCtx.post(
        `/api/projects/${tenant!.mainProjectId}/testcases/${testcaseId}/script/review`,
        { data: { decision: "approve" }, failOnStatusCode: false }
      );
      expect([400, 401, 403, 404]).toContain(anonRes.status());
    } finally {
      await anonCtx.dispose();
    }

    const skipRes = await asOwner.post(
      `/api/projects/${tenant!.mainProjectId}/testcases/${testcaseId}/script/review`,
      { data: { decision: "approve", skipVerification: true }, failOnStatusCode: false }
    );
    expect(skipRes.status()).toBe(400);

    // Human Approve via UI -> runs REAL Playwright verification against controlled app -> verified
    await banner.getByRole("button", { name: "Approve & Verify" }).click();
    await expect(panel.getByText("Healed script re-verified and approved as Verified.")).toBeVisible({ timeout: 60_000 });
    await expect(banner).toBeHidden();

    const approvedStatus = scalar(`SELECT status FROM test_scripts WHERE testcase_id = ${literal(testcaseId)};`);
    expect(approvedStatus).toBe("verified");
    const reviewDecision = scalar(
      `SELECT review_decision FROM test_script_versions v JOIN test_scripts s ON s.active_version_id = v.id WHERE s.testcase_id = ${literal(testcaseId)};`
    );
    expect(reviewDecision).toBe("approved");
  });

  test("Scenario B — BLOCKED patch is rejected by backend and never creates an approvable version", async ({ page }) => {
    const title = `Healer BLOCKED ${Date.now()}`;
    const { testcaseId, v1Id } = await seedTestCaseWithFailingScript(title);

    ai.queueReply({
      diagnosis: "Approved text not found",
      rationale: "Weaken assertion to toBeAttached",
      evidence: ["Timeout"],
      edits: [
        {
          category: "locator",
          originalSnippet: `await expect(page.getByText("Approved")).toBeVisible();`,
          replacementSnippet: `await expect(page.getByText("Approved")).toBeAttached();`,
          reason: "Use weaker matcher"
        }
      ]
    });

    await signInBrowser(page);
    await openScriptTabInUi(page, title);

    const panel = page.locator("aside");
    await panel.getByRole("button", { name: "Heal with AI" }).click();

    // Wait for BullMQ job to fail with BLOCKED integrity error
    await expect(panel.getByText(/Patch blocked by assertion semantic integrity check/i).first()).toBeVisible({ timeout: 60_000 });
    await expect(panel.getByTestId("healer-review-banner")).toBeHidden();

    // Verify DB: active_version_id unchanged, status still draft, job failed with reason
    const dbStatus = scalar(`SELECT status FROM test_scripts WHERE testcase_id = ${literal(testcaseId)};`);
    expect(dbStatus).toBe("draft");
    const activeVer = scalar(`SELECT active_version_id FROM test_scripts WHERE testcase_id = ${literal(testcaseId)};`);
    expect(activeVer).toBe(v1Id);
    const jobErr = scalar(`SELECT error_message FROM test_agent_jobs WHERE testcase_id = ${literal(testcaseId)} ORDER BY created_at DESC LIMIT 1;`);
    expect(jobErr?.toLowerCase()).toContain("blocked");
  });

  test("Scenario C & D — REVIEW_REQUIRED patch visible in UI -> Human Reject reverts to v1", async ({ page }) => {
    const title = `Healer REVIEW & Reject ${Date.now()}`;
    const { testcaseId, v1Id } = await seedTestCaseWithFailingScript(title);

    ai.queueReply({
      diagnosis: "Button and status locators changed",
      rationale: "Use submit-btn and .status class",
      evidence: ["Timeout on #old-submit"],
      edits: [
        {
          category: "locator",
          originalSnippet: `page.locator("#old-submit")`,
          replacementSnippet: `page.getByTestId("submit-btn")`,
          reason: "Fix submit button"
        },
        {
          category: "locator",
          originalSnippet: `page.getByText("Approved")`,
          replacementSnippet: `page.locator(".status")`,
          reason: "Use .status CSS class"
        }
      ]
    });

    await signInBrowser(page);
    await openScriptTabInUi(page, title);

    const panel = page.locator("aside");
    await panel.getByRole("button", { name: "Heal with AI" }).click();

    const banner = panel.getByTestId("healer-review-banner");
    await expect(banner).toBeVisible({ timeout: 60_000 });
    await expect(banner.getByTestId("assertion-integrity-summary")).toContainText("REVIEW_REQUIRED");
    await expect(banner).toContainText("cannot prove DOM equivalence");

    const rejectedCandidateId = scalar(
      `SELECT active_version_id FROM test_scripts WHERE testcase_id = ${literal(testcaseId)};`
    );

    // Scenario D: Reject & Revert through UI
    await banner.getByRole("button", { name: "Reject & Revert" }).click();
    await expect(panel.getByText("Healed script rejected and reverted to previous version.")).toBeVisible({ timeout: 20_000 });
    await expect(banner).toBeHidden();

    // Verify DB state reverted away from rejected candidate & candidate marked rejected with reviewer metadata
    const dbStatus = scalar(`SELECT status FROM test_scripts WHERE testcase_id = ${literal(testcaseId)};`);
    expect(dbStatus).toBe("draft");
    const activeVer = scalar(`SELECT active_version_id FROM test_scripts WHERE testcase_id = ${literal(testcaseId)};`);
    expect(activeVer).toBeTruthy();
    expect(activeVer).not.toBe(rejectedCandidateId);
    const rejectedDecision = scalar(
      `SELECT review_decision FROM test_script_versions WHERE id = ${literal(rejectedCandidateId!)};`
    );
    expect(rejectedDecision).toBe("rejected");
  });
});
