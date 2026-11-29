import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
  Req,
  UnauthorizedException
} from "@nestjs/common";
import * as path from "path";
import { SuperAdminService } from "../admin/super-admin.service";
import { AuthenticatedRequest } from "../common/request.types";
import { BaselineReportService } from "./baseline-report.service";
import { loadGoldenDataset } from "./dataset-loader";
import { EvalRunnerService } from "./eval-runner.service";
import { RootCauseLayer, RootCauseService, RootCauseStatus } from "./root-cause.service";

export type EvaluationRole = "PLATFORM_ADMIN" | "EVALUATION_LEAD" | "EVALUATION_REVIEWER";

@Controller("/api/admin/ai-eval")
export class AiEvalReportController {
  private readonly datasetDir = path.resolve(__dirname, "../../eval/golden-dataset");
  private readonly runsDir = path.resolve(__dirname, "../../eval/runs");
  private readonly reviewsDir = path.resolve(__dirname, "../../eval/reviews");

  constructor(
    private readonly superAdmin: SuperAdminService,
    private readonly baselineReport: BaselineReportService,
    private readonly rootCauseService: RootCauseService,
    private readonly evalRunner: EvalRunnerService
  ) {}

  /**
   * Resolves the caller's evaluation role on the backend.
   * Current limitation: TestPilot's existing auth model only distinguishes Platform Admins
   * (via SuperAdminService); dedicated EVALUATION_LEAD / EVALUATION_REVIEWER roles can be
   * plugged into this seam without changing downstream endpoints.
   */
  private async resolveEvaluationRole(
    req: AuthenticatedRequest,
    allowedRoles: EvaluationRole[] = ["PLATFORM_ADMIN", "EVALUATION_LEAD"]
  ): Promise<{ userId: string; role: EvaluationRole }> {
    if (!req.userId || !(await this.superAdmin.isPlatformAdmin(req.userId))) {
      throw new UnauthorizedException("Platform admin access required for AI evaluation reports.");
    }
    const role: EvaluationRole = "PLATFORM_ADMIN";
    if (!allowedRoles.includes(role)) {
      throw new UnauthorizedException("Insufficient evaluation role.");
    }
    return { userId: req.userId, role };
  }

  private async requirePlatformAdmin(req: AuthenticatedRequest): Promise<string> {
    const { userId } = await this.resolveEvaluationRole(req, ["PLATFORM_ADMIN", "EVALUATION_LEAD", "EVALUATION_REVIEWER"]);
    return userId;
  }

  @Get("/datasets")
  async listDatasets(@Req() req: AuthenticatedRequest) {
    await this.requirePlatformAdmin(req);
    const items = loadGoldenDataset(this.datasetDir);
    return {
      datasets: items.map((i) => ({
        datasetId: i.datasetId,
        datasetVersion: i.datasetVersion,
        title: i.title,
        category: i.category
      }))
    };
  }

  @Get("/runs")
  async listRuns(@Req() req: AuthenticatedRequest) {
    await this.requirePlatformAdmin(req);
    const runIds = this.baselineReport.listRunIds(this.runsDir);
    const runs = this.baselineReport.listRunSummaries({
      datasetDir: this.datasetDir,
      runsDir: this.runsDir,
      reviewsDir: this.reviewsDir
    });
    return { runIds, runs };
  }

  @Post("/runs")
  async triggerRun(
    @Req() req: AuthenticatedRequest,
    @Body()
    body: {
      provider: string;
      model: string;
      apiKey?: string;
      baseUrl?: string | null;
      datasetItemIds?: string[];
      repetitions?: number;
    }
  ) {
    await this.requirePlatformAdmin(req);
    const provider = String(body.provider || "").trim().toLowerCase();
    const model = String(body.model || "").trim();
    if (!provider || !model) {
      throw new BadRequestException("provider and model are required.");
    }

    const repetitions = Number(body.repetitions ?? 1);
    if (!Number.isInteger(repetitions) || repetitions < 1 || repetitions > 10) {
      throw new BadRequestException("repetitions (k) must be an integer between 1 and 10.");
    }

    const envKeyMap: Record<string, string | undefined> = {
      deepseek: process.env.DEEPSEEK_API_KEY,
      openai: process.env.OPENAI_API_KEY,
      anthropic: process.env.ANTHROPIC_API_KEY,
      google: process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY
    };
    const apiKey = String(body.apiKey || envKeyMap[provider] || "").trim();
    const localProviders = new Set(["ollama", "lmstudio", "vllm"]);
    if (!apiKey && !localProviders.has(provider)) {
      throw new BadRequestException(
        `API key is required for provider "${provider}" (or configure it in server .env).`
      );
    }

    const items = loadGoldenDataset(this.datasetDir);
    const runId = `eval-${new Date().toISOString().replace(/[:.]/g, "-")}`;
    const artifacts = await this.evalRunner.executeDataset(items, {
      runId,
      provider,
      model,
      apiKey,
      baseUrl: body.baseUrl ?? null,
      datasetItemIds: body.datasetItemIds,
      repetitions,
      outputDir: this.runsDir
    });

    return {
      runId,
      artifactCount: artifacts.length,
      provider,
      model,
      repetitions
    };
  }

  @Get("/runs/:runId/artifacts")
  async getRunArtifacts(@Req() req: AuthenticatedRequest, @Param("runId") runId: string) {
    await this.requirePlatformAdmin(req);
    return this.baselineReport.getRunArtifacts(this.runsDir, runId);
  }

  @Get("/runs/:runId/report")
  async getReport(@Req() req: AuthenticatedRequest, @Param("runId") runId: string) {
    await this.requirePlatformAdmin(req);
    return this.baselineReport.buildBaselineReport({
      datasetDir: this.datasetDir,
      runsDir: this.runsDir,
      reviewsDir: this.reviewsDir,
      runId
    });
  }

  @Get("/compare")
  async compareRuns(
    @Req() req: AuthenticatedRequest,
    @Query("baseline") baselineRunId: string,
    @Query("candidate") candidateRunId: string
  ) {
    await this.requirePlatformAdmin(req);
    if (!baselineRunId || !candidateRunId) {
      throw new BadRequestException("Both baseline and candidate query parameters are required.");
    }
    return this.baselineReport.compareRuns({
      datasetDir: this.datasetDir,
      runsDir: this.runsDir,
      reviewsDir: this.reviewsDir,
      baselineRunId,
      candidateRunId
    });
  }

  @Get("/runs/:runId/export/:format")
  async exportReport(
    @Req() req: AuthenticatedRequest,
    @Param("runId") runId: string,
    @Param("format") format: string,
    @Query("compareTo") compareTo?: string
  ) {
    await this.requirePlatformAdmin(req);
    const report = this.baselineReport.buildBaselineReport({
      datasetDir: this.datasetDir,
      runsDir: this.runsDir,
      reviewsDir: this.reviewsDir,
      runId
    });
    const comparison = compareTo
      ? this.baselineReport.compareRuns({
          datasetDir: this.datasetDir,
          runsDir: this.runsDir,
          reviewsDir: this.reviewsDir,
          baselineRunId: compareTo,
          candidateRunId: runId
        })
      : undefined;

    if (format === "json") {
      return { format: "json", content: this.baselineReport.exportJson(report) };
    }
    if (format === "csv") {
      return { format: "csv", files: this.baselineReport.exportCsvBundle(report, comparison) };
    }
    if (format === "markdown" || format === "md") {
      return { format: "markdown", content: this.baselineReport.exportMarkdown(report, comparison) };
    }
    throw new BadRequestException(`Unsupported export format "${format}"; use json, csv, or markdown.`);
  }

  @Post("/runs/:runId/items/:datasetId/root-causes")
  async classifyRootCause(
    @Req() req: AuthenticatedRequest,
    @Param("runId") runId: string,
    @Param("datasetId") datasetId: string,
    @Body()
    body: {
      defectId: string;
      layer: RootCauseLayer;
      status: RootCauseStatus;
      evidenceSummary: string;
      rationale: string;
    }
  ) {
    const userId = await this.requirePlatformAdmin(req);
    return this.rootCauseService.classifyDefectRootCause({
      reviewsDir: this.reviewsDir,
      runId,
      datasetId,
      defectId: body.defectId,
      layer: body.layer,
      status: body.status,
      evidenceSummary: body.evidenceSummary,
      rationale: body.rationale,
      classifiedBy: userId
    });
  }
}
