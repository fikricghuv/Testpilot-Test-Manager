import * as fs from "fs";
import * as os from "os";
import * as path from "path";

jest.mock("../common/safe-fetch", () => ({
  ...jest.requireActual("../common/safe-fetch"),
  safeFetch: (input: unknown, init?: unknown) =>
    (globalThis.fetch as unknown as (a: unknown, b?: unknown) => Promise<Response>)(input, init)
}));

import { BadRequestException } from "@nestjs/common";
import { LegacyService } from "../legacy/legacy.service";
import { loadGoldenDataset } from "./dataset-loader";
import { EvalRunnerService } from "./eval-runner.service";

describe("EvalRunnerService (Phase 2)", () => {
  const datasetDir = path.resolve(__dirname, "../../eval/golden-dataset");

  it("writes manifest.json, atomic attempt artifacts, retryEvents, and verifies SHA-256 integrity", async () => {
    const items = loadGoldenDataset(datasetDir).slice(0, 1);
    const tmpOut = fs.mkdtempSync(path.join(os.tmpdir(), "ai-eval-test-"));
    let calls = 0;

    const fakeLegacy = {
      runZyraGenerationDryRun: jest.fn(async () => {
        calls += 1;
        if (calls === 1) {
          throw Object.assign(new Error("429 Too Many Requests"), { status: 429 });
        }
        return {
          aiResult: {
            drafts: [
              {
                title: "Auto-approve claim <= $500",
                stepsJson: JSON.stringify([{ step: 1, action: "Submit $400 claim", expected: "Auto-approved in 24h" }]),
                expectedSummary: "Claim is auto-approved within 24h.",
                priority: "P1",
                severity: "Critical"
              }
            ],
            usage: { input: 500, output: 200, cached: 0, total: 700 },
            requestId: "req-abc-123",
            evalMeta: {
              rawContent: '{"drafts":[{"title":"Auto-approve claim <= $500"}]}',
              parseMode: "strict",
              parsedCandidates: [{ title: "Auto-approve claim <= $500" }],
              salvagedCount: 0,
              fallbackFieldsByIndex: [[]],
              finishReason: "stop",
              providerRequestId: "req-abc-123"
            }
          },
          promptVersionHash: "sha256:prompt",
          contextHash: "sha256:ctx",
          modelConfig: { temperature: 0.2 },
          latencyMs: 123
        };
      })
    };

    const runner = new EvalRunnerService(fakeLegacy as never);
    const artifacts = await runner.executeDataset(items, {
      runId: "test-run-1",
      provider: "openai",
      model: "gpt-4o",
      apiKey: "sk-test",
      repetitions: 1,
      outputDir: tmpOut
    });

    expect(artifacts.length).toBe(1);
    expect(artifacts[0].executionMeta.status).toBe("success");
    expect(artifacts[0].executionMeta.infrastructureRetries).toBe(1);
    expect(artifacts[0].executionMeta.retryEvents.length).toBe(1);
    expect(artifacts[0].executionMeta.recoveredAfterRetry).toBe(true);
    expect(artifacts[0].rawLlmOutputMeta.finishReason).toBe("stop");
    expect(artifacts[0].rawLlmOutputMeta.providerRequestId).toBe("req-abc-123");

    const runDir = path.join(tmpOut, "test-run-1");
    const integrity = runner.inspectRunIntegrity(runDir);
    expect(integrity.verifiedCount).toBe(1);
    expect(integrity.corruptedPaths).toEqual([]);
    expect(integrity.manifest.accounting.evaluationAttemptCount).toBe(1);
    expect(integrity.manifest.accounting.infrastructureRetryCount).toBe(1);

    // Tamper detection check
    const attemptFile = path.join(runDir, integrity.manifest.artifacts[0].relativePath);
    fs.appendFileSync(attemptFile, "\n");
    const tampered = runner.inspectRunIntegrity(runDir);
    expect(tampered.corruptedPaths).toEqual([integrity.manifest.artifacts[0].relativePath]);

    fs.rmSync(tmpOut, { recursive: true, force: true });
  });

  it("supports k=5 repetitions independently without inflating attempts on retries", async () => {
    const items = loadGoldenDataset(datasetDir).slice(0, 1);
    const tmpOut = fs.mkdtempSync(path.join(os.tmpdir(), "ai-eval-k5-"));
    let seq = 0;

    const fakeLegacy = {
      runZyraGenerationDryRun: jest.fn(async () => {
        seq += 1;
        return {
          aiResult: {
            drafts: [
              {
                title: `Draft run ${seq}`,
                stepsJson: JSON.stringify([{ step: 1, action: "Act", expected: "Exp" }]),
                expectedSummary: "Expected.",
                priority: "P1",
                severity: "High"
              }
            ],
            usage: { input: 100, output: 50, cached: 0, total: 150 },
            evalMeta: {
              rawContent: `{"seq":${seq}}`,
              parseMode: "strict",
              parsedCandidates: [],
              salvagedCount: 0,
              fallbackFieldsByIndex: [[]],
              finishReason: "stop",
              providerRequestId: null
            }
          },
          promptVersionHash: "sha256:p",
          contextHash: "sha256:c",
          modelConfig: {},
          latencyMs: 10
        };
      })
    };

    const runner = new EvalRunnerService(fakeLegacy as never);
    const artifacts = await runner.executeDataset(items, {
      runId: "test-k5",
      provider: "deepseek",
      model: "deepseek-chat",
      apiKey: "sk-test",
      repetitions: 5,
      outputDir: tmpOut
    });

    expect(artifacts.length).toBe(5);
    expect(artifacts.map((a) => a.attemptNumber)).toEqual([1, 2, 3, 4, 5]);
    const integrity = runner.inspectRunIntegrity(path.join(tmpOut, "test-k5"));
    expect(integrity.verifiedCount).toBe(5);
    expect(integrity.manifest.accounting.evaluationAttemptCount).toBe(5);

    fs.rmSync(tmpOut, { recursive: true, force: true });
  });

  it("does not retry permanent 401/ai_key_invalid errors", async () => {
    const items = loadGoldenDataset(datasetDir).slice(0, 1);
    const tmpOut = fs.mkdtempSync(path.join(os.tmpdir(), "ai-eval-perm-"));

    const fakeLegacy = {
      runZyraGenerationDryRun: jest.fn(async () => {
        throw new BadRequestException({ error: "Invalid key", code: "ai_key_invalid" });
      })
    };

    const runner = new EvalRunnerService(fakeLegacy as never);
    const artifacts = await runner.executeDataset(items, {
      runId: "test-perm",
      provider: "openai",
      model: "gpt-4o",
      apiKey: "sk-bad",
      repetitions: 1,
      outputDir: tmpOut
    });

    expect(fakeLegacy.runZyraGenerationDryRun).toHaveBeenCalledTimes(1);
    expect(artifacts[0].executionMeta.status).toBe("infra_error");
    expect(artifacts[0].executionMeta.infrastructureRetries).toBe(0);
    expect(artifacts[0].executionMeta.failureLayer).toBe("infra");
    fs.rmSync(tmpOut, { recursive: true, force: true });
  });

  it("classifies empty/refusal 0-draft responses as model_generation_error and malformed JSON as json_parse_error", async () => {
    const items = loadGoldenDataset(datasetDir).slice(0, 1);
    const tmpOut = fs.mkdtempSync(path.join(os.tmpdir(), "ai-eval-layers-"));

    const fakeLegacyEmpty = {
      runZyraGenerationDryRun: jest.fn(async () => {
        throw Object.assign(new Error("AI testcase generation returned no testcase drafts"), {
          zyraUsage: { input: 200, output: 10, cached: 0, total: 210 },
          zyraEvalMeta: {
            rawContent: "I cannot assist with that request.",
            parseMode: "failed",
            parsedCandidates: [],
            salvagedCount: 0,
            fallbackFieldsByIndex: [],
            finishReason: "stop",
            providerRequestId: "req-refusal"
          }
        });
      })
    };

    const runner1 = new EvalRunnerService(fakeLegacyEmpty as never);
    const res1 = await runner1.executeDataset(items, {
      runId: "test-gen-err",
      provider: "openai",
      model: "gpt-4o",
      apiKey: "sk-test",
      repetitions: 1,
      outputDir: tmpOut
    });
    expect(res1[0].executionMeta.status).toBe("model_generation_error");
    expect(res1[0].executionMeta.failureLayer).toBe("model_generation");

    const fakeLegacyMalformed = {
      runZyraGenerationDryRun: jest.fn(async () => {
        throw Object.assign(new Error("AI testcase generation returned no testcase drafts"), {
          zyraUsage: { input: 300, output: 50, cached: 0, total: 350 },
          zyraEvalMeta: {
            rawContent: '{"drafts": [invalid',
            parseMode: "failed",
            parsedCandidates: [],
            salvagedCount: 0,
            fallbackFieldsByIndex: [],
            finishReason: "length",
            providerRequestId: "req-trunc"
          }
        });
      })
    };

    const runner2 = new EvalRunnerService(fakeLegacyMalformed as never);
    const res2 = await runner2.executeDataset(items, {
      runId: "test-parse-err",
      provider: "openai",
      model: "gpt-4o",
      apiKey: "sk-test",
      repetitions: 1,
      outputDir: tmpOut
    });
    expect(res2[0].executionMeta.status).toBe("json_parse_error");
    expect(res2[0].executionMeta.failureLayer).toBe("json_parse");
    expect(res2[0].rawLlmOutputMeta.finishReason).toBe("length");

    fs.rmSync(tmpOut, { recursive: true, force: true });
  });

  it("makes zero database writes when executing LegacyService.runZyraGenerationDryRun", async () => {
    const dbSpy = { query: jest.fn() };
    const legacy = new (LegacyService as unknown as new (...args: unknown[]) => LegacyService)(
      dbSpy,
      ...Array(21).fill(undefined)
    );
    const originalFetch = global.fetch;
    global.fetch = jest.fn(async () => ({
      ok: true,
      status: 200,
      headers: { get: (h: string) => (h === "x-request-id" ? "req-live-1" : "application/json") },
      json: async () => ({
        choices: [
          {
            finish_reason: "stop",
            message: {
              content: JSON.stringify({
                drafts: [
                  {
                    title: "Valid OTP login",
                    preconditions: "User exists",
                    stepsJson: JSON.stringify([{ step: 1, action: "Enter 6-digit OTP", expected: "Logged in" }]),
                    expectedSummary: "User is logged in.",
                    priority: "P1",
                    severity: "Critical",
                    sourceRefs: []
                  }
                ]
              })
            }
          }
        ],
        usage: { prompt_tokens: 100, completion_tokens: 80, total_tokens: 180 }
      })
    })) as unknown as typeof fetch;

    try {
      const res = await legacy.runZyraGenerationDryRun({
        provider: "openai",
        model: "gpt-4o",
        apiKey: "sk-test",
        story: "Users log in with 6-digit OTP."
      });
      expect(dbSpy.query).not.toHaveBeenCalled();
      expect(res.aiResult.drafts.length).toBe(1);
      expect(res.aiResult.evalMeta?.finishReason).toBe("stop");
      expect(res.aiResult.evalMeta?.providerRequestId).toBe("req-live-1");
    } finally {
      global.fetch = originalFetch;
    }
  });
});
