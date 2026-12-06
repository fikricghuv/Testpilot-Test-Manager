import {
  Body,
  Controller,
  Delete,
  Get,
  Patch,
  Param,
  Post,
  Query,
  Req,
  Res,
  UploadedFiles,
  UseInterceptors
} from "@nestjs/common";
import { FilesInterceptor } from "@nestjs/platform-express";
import type { Response } from "express";
import type { AuthenticatedRequest } from "../common/request.types";
import { DataValidationService } from "./data-validation.service";
import {
  DataValidationConfig,
  DataValidationMode,
  MAX_SCREENSHOT_FILES,
  MAX_SPREADSHEET_BYTES
} from "./data-validation.types";

interface MulterMemoryFile {
  originalname: string;
  mimetype: string;
  buffer: Buffer;
  size: number;
}

@Controller()
export class DataValidationController {
  constructor(private readonly dataValidation: DataValidationService) {}

  @Get("/api/projects/:projectId/data-validation/suites")
  listSuites(@Req() req: AuthenticatedRequest, @Param("projectId") projectId: string) {
    return this.dataValidation.listSuites(req.userId, projectId);
  }

  @Post("/api/projects/:projectId/data-validation/suites")
  createSuite(
    @Req() req: AuthenticatedRequest,
    @Param("projectId") projectId: string,
    @Body()
    body: {
      name?: string;
      description?: string | null;
      dataMode?: DataValidationMode;
      config?: Partial<DataValidationConfig>;
    }
  ) {
    return this.dataValidation.createSuite(req.userId, projectId, body || {});
  }

  @Get("/api/projects/:projectId/data-validation/suites/:suiteId")
  getSuite(
    @Req() req: AuthenticatedRequest,
    @Param("projectId") projectId: string,
    @Param("suiteId") suiteId: string
  ) {
    return this.dataValidation.getSuite(req.userId, projectId, suiteId);
  }

  @Patch("/api/projects/:projectId/data-validation/suites/:suiteId")
  updateSuite(
    @Req() req: AuthenticatedRequest,
    @Param("projectId") projectId: string,
    @Param("suiteId") suiteId: string,
    @Body()
    body: {
      name?: string;
      description?: string | null;
      config?: Partial<DataValidationConfig>;
    }
  ) {
    return this.dataValidation.updateSuite(req.userId, projectId, suiteId, body || {});
  }

  @Delete("/api/projects/:projectId/data-validation/suites/:suiteId")
  deleteSuite(
    @Req() req: AuthenticatedRequest,
    @Param("projectId") projectId: string,
    @Param("suiteId") suiteId: string
  ) {
    return this.dataValidation.deleteSuite(req.userId, projectId, suiteId);
  }

  @Post("/api/projects/:projectId/data-validation/runs/extract")
  @UseInterceptors(
    FilesInterceptor("files", MAX_SCREENSHOT_FILES, {
      limits: { fileSize: MAX_SPREADSHEET_BYTES }
    })
  )
  extractSource(
    @Req() req: AuthenticatedRequest,
    @Param("projectId") projectId: string,
    @UploadedFiles() files: MulterMemoryFile[],
    @Body()
    body: {
      sourceKind?: string;
      dataMode?: string;
      sheetName?: string;
    }
  ) {
    const sourceKind = body?.sourceKind === "screenshot" ? "screenshot" : "spreadsheet";
    const dataMode: DataValidationMode = body?.dataMode === "kpi" ? "kpi" : "table";
    const sheetName = body?.sheetName ? String(body.sheetName).trim() : undefined;
    return this.dataValidation.extractSource({
      userId: req.userId,
      projectId,
      sourceKind,
      dataMode,
      sheetName,
      files: files || []
    });
  }

  @Post("/api/projects/:projectId/data-validation/runs/extract/reselect-sheet")
  reselectSheet(
    @Req() req: AuthenticatedRequest,
    @Param("projectId") projectId: string,
    @Body() body: { extractionToken?: string; sheetName?: string }
  ) {
    return this.dataValidation.reselectSpreadsheetSheet({
      userId: req.userId,
      projectId,
      extractionToken: String(body?.extractionToken ?? ""),
      sheetName: String(body?.sheetName ?? "")
    });
  }

  @Post("/api/projects/:projectId/data-validation/auto-map")
  suggestAutoMap(
    @Req() req: AuthenticatedRequest,
    @Param("projectId") projectId: string,
    @Body()
    body: {
      dataMode?: DataValidationMode;
      uiHeaders?: string[];
      refHeaders?: string[];
      uiSampleRows?: Array<Record<string, string>>;
    }
  ) {
    return this.dataValidation.suggestMapping({
      userId: req.userId,
      projectId,
      dataMode: body?.dataMode === "kpi" ? "kpi" : "table",
      uiHeaders: body?.uiHeaders ?? [],
      refHeaders: body?.refHeaders ?? [],
      uiSampleRows: body?.uiSampleRows ?? []
    });
  }

  @Get("/api/projects/:projectId/data-validation/suites/:suiteId/runs")
  listSuiteRuns(
    @Req() req: AuthenticatedRequest,
    @Param("projectId") projectId: string,
    @Param("suiteId") suiteId: string,
    @Query("limit") limit?: string
  ) {
    return this.dataValidation.listSuiteRuns(
      req.userId,
      projectId,
      suiteId,
      limit ? Number(limit) : 30
    );
  }

  @Post("/api/projects/:projectId/data-validation/suites/:suiteId/runs")
  executeRun(
    @Req() req: AuthenticatedRequest,
    @Param("projectId") projectId: string,
    @Param("suiteId") suiteId: string,
    @Body()
    body: {
      uiExtractionToken?: string;
      refExtractionToken?: string;
      uiPreviewEdits?: Array<Record<string, string>>;
      refPreviewEdits?: Array<Record<string, string>>;
      config?: Partial<DataValidationConfig>;
      saveConfigToSuite?: boolean;
    }
  ) {
    return this.dataValidation.executeRun({
      userId: req.userId,
      projectId,
      suiteId,
      uiExtractionToken: String(body?.uiExtractionToken ?? ""),
      refExtractionToken: String(body?.refExtractionToken ?? ""),
      uiPreviewEdits: body?.uiPreviewEdits,
      refPreviewEdits: body?.refPreviewEdits,
      config: body?.config ?? {},
      saveConfigToSuite: body?.saveConfigToSuite
    });
  }

  @Get("/api/projects/:projectId/data-validation/runs/:runId")
  getRun(
    @Req() req: AuthenticatedRequest,
    @Param("projectId") projectId: string,
    @Param("runId") runId: string
  ) {
    return this.dataValidation.getRun(req.userId, projectId, runId);
  }

  @Get("/api/projects/:projectId/data-validation/runs/:runId/items")
  listRunItems(
    @Req() req: AuthenticatedRequest,
    @Param("projectId") projectId: string,
    @Param("runId") runId: string,
    @Query("status") status?: string,
    @Query("search") search?: string,
    @Query("cursor") cursor?: string,
    @Query("limit") limit?: string
  ) {
    return this.dataValidation.listRunItems({
      userId: req.userId,
      projectId,
      runId,
      status,
      search,
      cursor: cursor ? Number(cursor) : 0,
      limit: limit ? Number(limit) : 50
    });
  }

  @Patch("/api/projects/:projectId/data-validation/runs/:runId/items/:itemId")
  updateItemTriage(
    @Req() req: AuthenticatedRequest,
    @Param("projectId") projectId: string,
    @Param("runId") runId: string,
    @Param("itemId") itemId: string,
    @Body() body: { triageStatus?: "open" | "accepted" }
  ) {
    return this.dataValidation.updateItemTriage({
      userId: req.userId,
      projectId,
      runId,
      itemId,
      triageStatus: body?.triageStatus === "accepted" ? "accepted" : "open"
    });
  }

  @Post("/api/projects/:projectId/data-validation/runs/:runId/items/:itemId/create-bug")
  createBugFromItem(
    @Req() req: AuthenticatedRequest,
    @Param("projectId") projectId: string,
    @Param("runId") runId: string,
    @Param("itemId") itemId: string,
    @Body()
    body: {
      title?: string;
      severity?: string;
      priority?: string;
      notes?: string;
    }
  ) {
    return this.dataValidation.createBugFromDiffItem({
      userId: req.userId,
      projectId,
      runId,
      itemId,
      title: body?.title,
      severity: body?.severity,
      priority: body?.priority,
      notes: body?.notes
    });
  }

  @Get("/api/projects/:projectId/data-validation/runs/:runId/export")
  async exportRun(
    @Req() req: AuthenticatedRequest,
    @Res() res: Response,
    @Param("projectId") projectId: string,
    @Param("runId") runId: string,
    @Query("format") format?: string
  ) {
    const fmt = format === "csv" ? "csv" : format === "pdf" ? "pdf" : "xlsx";
    const file = await this.dataValidation.exportRunReport({
      userId: req.userId,
      projectId,
      runId,
      format: fmt
    });
    res.setHeader("Content-Type", file.contentType);
    res.setHeader("Content-Disposition", `attachment; filename="${file.fileName}"`);
    return res.send(file.buffer);
  }
}
