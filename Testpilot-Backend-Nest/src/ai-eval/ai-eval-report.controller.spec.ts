import { BadRequestException, UnauthorizedException } from "@nestjs/common";
import { AiEvalReportController } from "./ai-eval-report.controller";

describe("AiEvalReportController Authorization & Run Trigger (Phase 4)", () => {
  it("rejects non-platform-admin callers on report, datasets, runs, and artifacts endpoints", async () => {
    const fakeSuperAdmin = { isPlatformAdmin: jest.fn(async () => false) };
    const controller = new AiEvalReportController(
      fakeSuperAdmin as never,
      {} as never,
      {} as never,
      {} as never
    );

    await expect(controller.listRuns({ userId: "regular-user" } as never)).rejects.toThrow(
      UnauthorizedException
    );
    await expect(controller.listDatasets({ userId: "regular-user" } as never)).rejects.toThrow(
      UnauthorizedException
    );
    await expect(
      controller.triggerRun(
        { userId: "regular-user" } as never,
        { provider: "deepseek", model: "deepseek-chat" }
      )
    ).rejects.toThrow(UnauthorizedException);
    await expect(controller.getReport({ userId: undefined } as never, "run-1")).rejects.toThrow(
      UnauthorizedException
    );
    await expect(controller.getRunArtifacts({ userId: "regular-user" } as never, "run-1")).rejects.toThrow(
      UnauthorizedException
    );
  });

  it("validates repetitions and triggers EvalRunnerService for platform admin", async () => {
    const fakeSuperAdmin = { isPlatformAdmin: jest.fn(async () => true) };
    const fakeRunner = {
      executeDataset: jest.fn(async () => [{ datasetId: "GD-COMP-01" }])
    };
    const controller = new AiEvalReportController(
      fakeSuperAdmin as never,
      {} as never,
      {} as never,
      fakeRunner as never
    );

    await expect(
      controller.triggerRun(
        { userId: "admin-1" } as never,
        { provider: "deepseek", model: "deepseek-chat", apiKey: "sk-test", repetitions: 0 }
      )
    ).rejects.toThrow(BadRequestException);

    const res = await controller.triggerRun(
      { userId: "admin-1" } as never,
      {
        provider: "deepseek",
        model: "deepseek-chat",
        apiKey: "sk-test",
        datasetItemIds: ["GD-COMP-01"],
        repetitions: 1
      }
    );

    expect(fakeRunner.executeDataset).toHaveBeenCalledTimes(1);
    expect(res.artifactCount).toBe(1);
    expect(res.provider).toBe("deepseek");
    expect(res.model).toBe("deepseek-chat");
  });
});
