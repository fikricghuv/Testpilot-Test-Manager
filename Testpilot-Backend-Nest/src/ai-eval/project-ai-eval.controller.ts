import { Body, Controller, Delete, Get, Param, Patch, Post, Req } from "@nestjs/common";
import type { AuthenticatedRequest } from "../common/request.types";
import { DimensionScores } from "./ai-eval.types";
import {
  ProjectAiEvalService,
  ProjectEvalAssertions,
  ProjectEvalDatasetItem,
} from "./project-ai-eval.service";

@Controller("/api/projects/:projectId/ai-eval")
export class ProjectAiEvalController {
  constructor(private readonly projectEval: ProjectAiEvalService) {}

  @Get("/targets")
  listTargets(@Req() req: AuthenticatedRequest, @Param("projectId") projectId: string) {
    return this.projectEval.listTargets(req.userId, projectId);
  }

  @Post("/targets")
  createTarget(
    @Req() req: AuthenticatedRequest,
    @Param("projectId") projectId: string,
    @Body()
    body: {
      name: string;
      endpointUrl: string;
      headers?: Record<string, string>;
      requestBodyTemplate?: string;
      responseTextPath?: string;
    }
  ) {
    return this.projectEval.createTarget(req.userId, projectId, body || ({} as never));
  }

  @Patch("/targets/:targetId")
  updateTarget(
    @Req() req: AuthenticatedRequest,
    @Param("projectId") projectId: string,
    @Param("targetId") targetId: string,
    @Body()
    body: {
      name?: string;
      endpointUrl?: string;
      headers?: Record<string, string>;
      requestBodyTemplate?: string;
      responseTextPath?: string;
    }
  ) {
    return this.projectEval.updateTarget(req.userId, projectId, targetId, body || {});
  }

  @Delete("/targets/:targetId")
  deleteTarget(
    @Req() req: AuthenticatedRequest,
    @Param("projectId") projectId: string,
    @Param("targetId") targetId: string
  ) {
    return this.projectEval.deleteTarget(req.userId, projectId, targetId);
  }

  @Get("/datasets")
  listDatasets(@Req() req: AuthenticatedRequest, @Param("projectId") projectId: string) {
    return this.projectEval.listDatasets(req.userId, projectId);
  }

  @Post("/datasets")
  createDataset(
    @Req() req: AuthenticatedRequest,
    @Param("projectId") projectId: string,
    @Body()
    body: {
      title: string;
      category?: ProjectEvalDatasetItem["category"];
      prompt: string;
      expectedBehavior: string;
      forbiddenBehaviors?: string[];
      assertions?: ProjectEvalAssertions;
      severity?: ProjectEvalDatasetItem["severity"];
    }
  ) {
    return this.projectEval.createDatasetItem(req.userId, projectId, body || ({} as never));
  }

  @Patch("/datasets/:datasetId")
  updateDataset(
    @Req() req: AuthenticatedRequest,
    @Param("projectId") projectId: string,
    @Param("datasetId") datasetId: string,
    @Body()
    body: {
      title?: string;
      category?: ProjectEvalDatasetItem["category"];
      prompt?: string;
      expectedBehavior?: string;
      forbiddenBehaviors?: string[];
      assertions?: ProjectEvalAssertions;
      severity?: ProjectEvalDatasetItem["severity"];
    }
  ) {
    return this.projectEval.updateDatasetItem(req.userId, projectId, datasetId, body || {});
  }

  @Delete("/datasets/:datasetId")
  deleteDataset(
    @Req() req: AuthenticatedRequest,
    @Param("projectId") projectId: string,
    @Param("datasetId") datasetId: string
  ) {
    return this.projectEval.deleteDatasetItem(req.userId, projectId, datasetId);
  }

  @Get("/runs")
  listRuns(@Req() req: AuthenticatedRequest, @Param("projectId") projectId: string) {
    return this.projectEval.listRuns(req.userId, projectId);
  }

  @Post("/runs")
  triggerRun(
    @Req() req: AuthenticatedRequest,
    @Param("projectId") projectId: string,
    @Body() body: { targetId: string; datasetItemIds?: string[]; repetitions?: number }
  ) {
    return this.projectEval.triggerRun(req.userId, projectId, body || ({} as never));
  }

  @Post("/runs/:runId/items/:datasetId/review")
  submitReview(
    @Req() req: AuthenticatedRequest,
    @Param("projectId") projectId: string,
    @Param("runId") runId: string,
    @Param("datasetId") datasetId: string,
    @Body() body: { dimensionScores: DimensionScores; notes?: string }
  ) {
    return this.projectEval.submitItemReview(
      req.userId,
      projectId,
      runId,
      datasetId,
      body || ({} as never)
    );
  }
}
