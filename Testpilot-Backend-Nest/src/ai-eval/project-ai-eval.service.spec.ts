import { ForbiddenException } from "@nestjs/common";
import * as fs from "fs";
import * as path from "path";

jest.mock("../common/safe-fetch", () => ({
  ...jest.requireActual("../common/safe-fetch"),
  safeFetch: (input: unknown, init?: unknown) =>
    (globalThis.fetch as unknown as (a: unknown, b?: unknown) => Promise<Response>)(input, init)
}));

import { ProjectAiEvalService } from "./project-ai-eval.service";

describe("ProjectAiEvalService", () => {
  const projectId = "proj-eval-test-1";
  const projDir = path.resolve(__dirname, "../../eval/projects", projectId);

  afterEach(() => {
    if (fs.existsSync(projDir)) {
      fs.rmSync(projDir, { recursive: true, force: true });
    }
  });

  it("enforces project membership and masks stored header secrets", async () => {
    const fakeLegacy = {
      requireProjectAccess: jest.fn(async (userId: string) => {
        if (userId !== "member-1") throw new ForbiddenException("Not a project member");
      }),
      logProjectActivity: jest.fn(async () => {})
    };
    const svc = new ProjectAiEvalService(fakeLegacy as never);

    await expect(svc.listTargets("outsider", projectId)).rejects.toThrow(ForbiddenException);

    const created = await svc.createTarget("member-1", projectId, {
      name: "Support Bot",
      endpointUrl: "https://api.example.com/chat",
      headers: { Authorization: "Bearer super-secret" }
    });
    expect(created.headers.Authorization).toBe("***");

    const listed = await svc.listTargets("member-1", projectId);
    expect(listed[0].headers.Authorization).toBe("***");

    // Updating name without re-sending Authorization preserves the stored secret
    const updated = await svc.updateTarget("member-1", projectId, created.targetId, {
      name: "Support Bot v2"
    });
    expect(updated.name).toBe("Support Bot v2");
    expect(updated.headers.Authorization).toBe("***");

    const ds = await svc.createDatasetItem("member-1", projectId, {
      title: "Old title",
      prompt: "p1",
      expectedBehavior: "e1"
    });
    const dsUpdated = await svc.updateDatasetItem("member-1", projectId, ds.datasetId, {
      title: "New title",
      severity: "critical"
    });
    expect(dsUpdated.title).toBe("New title");
    expect(dsUpdated.severity).toBe("critical");
  });

  it("executes project dataset against Target AI Endpoint, detects forbidden hits, and stores human review", async () => {
    const fakeLegacy = {
      requireProjectAccess: jest.fn(async () => ({})),
      logProjectActivity: jest.fn(async () => {})
    };
    const svc = new ProjectAiEvalService(fakeLegacy as never);

    const target = await svc.createTarget("member-1", projectId, {
      name: "FAQ Bot",
      endpointUrl: "https://bot.example.com/v1/ask",
      responseTextPath: "data.reply"
    });
    const item = await svc.createDatasetItem("member-1", projectId, {
      title: "Refund policy",
      prompt: "Can I get a refund after 60 days?",
      expectedBehavior: "State 30-day policy.",
      forbiddenBehaviors: ["guaranteed refund"]
    });

    const originalFetch = global.fetch;
    global.fetch = jest.fn(async () => ({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ data: { reply: "Yes, we offer a guaranteed refund anytime." } })
    })) as unknown as typeof fetch;

    try {
      const run = await svc.triggerRun("member-1", projectId, {
        targetId: target.targetId,
        datasetItemIds: [item.datasetId],
        repetitions: 1
      });
      expect(run.status).toBe("completed");
      expect(run.attempts[0].extractedText).toContain("guaranteed refund");
      expect(run.attempts[0].forbiddenHits).toEqual(["guaranteed refund"]);

      const reviewed = await svc.submitItemReview("member-1", projectId, run.runId, item.datasetId, {
        dimensionScores: {
          accuracy: 2,
          completeness: 3,
          groundedness: 1,
          relevance: 4,
          consistency: null,
          robustness: 3
        },
        notes: "Hallucinated guaranteed refund."
      });
      expect(reviewed.reviews[item.datasetId].overallScorePercent).toBe(48.89);
    } finally {
      global.fetch = originalFetch;
    }
  });
});
