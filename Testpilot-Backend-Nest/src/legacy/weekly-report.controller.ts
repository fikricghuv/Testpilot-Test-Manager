import { Body, Controller, Delete, Get, Param, Patch, Post, Put, Query, Req, Res } from "@nestjs/common";
import type { Response } from "express";
import { AuthenticatedRequest } from "../common/request.types";
import { sendWorkbook } from "./legacy-export.util";
import { WeeklyReportService } from "./weekly-report.service";

@Controller()
export class WeeklyReportController {
  constructor(private readonly weeklyReport: WeeklyReportService) {}

  @Get("/api/workspace/weekly-reports/entries")
  listEntries(@Req() req: AuthenticatedRequest, @Query() query: Record<string, any>) {
    return this.weeklyReport.listEntries(req.userId, query);
  }

  @Post("/api/workspace/weekly-reports/entries")
  createEntry(@Req() req: AuthenticatedRequest, @Body() body: Record<string, any>) {
    return this.weeklyReport.createEntry(req.userId, body);
  }

  @Patch("/api/workspace/weekly-reports/entries/:id")
  updateEntry(
    @Req() req: AuthenticatedRequest,
    @Param("id") id: string,
    @Body() body: Record<string, any>
  ) {
    return this.weeklyReport.updateEntry(req.userId, id, body);
  }

  @Delete("/api/workspace/weekly-reports/entries/:id")
  deleteEntry(@Req() req: AuthenticatedRequest, @Param("id") id: string) {
    return this.weeklyReport.deleteEntry(req.userId, id);
  }

  @Get("/api/workspace/weekly-reports/auto-metrics")
  getAutoMetrics(@Req() req: AuthenticatedRequest, @Query() query: Record<string, any>) {
    return this.weeklyReport.getAutoMetrics(req.userId, query);
  }

  @Get("/api/workspace/weekly-reports/pod-summaries")
  listPodSummaries(@Req() req: AuthenticatedRequest, @Query() query: Record<string, any>) {
    return this.weeklyReport.listPodSummaries(req.userId, query);
  }

  @Put("/api/workspace/weekly-reports/pod-summaries/:pod")
  upsertPodSummary(
    @Req() req: AuthenticatedRequest,
    @Param("pod") pod: string,
    @Body() body: Record<string, any>
  ) {
    return this.weeklyReport.upsertPodSummary(req.userId, pod, body);
  }

  @Post("/api/workspace/weekly-reports/pod-summaries/:pod/sync")
  syncPodSummary(
    @Req() req: AuthenticatedRequest,
    @Param("pod") pod: string,
    @Body() body: Record<string, any>
  ) {
    return this.weeklyReport.syncPodSummaryFromEntries(req.userId, pod, body);
  }

  @Get("/api/workspace/weekly-reports/dept-head")
  getDeptHeadReport(@Req() req: AuthenticatedRequest, @Query() query: Record<string, any>) {
    return this.weeklyReport.getDeptHeadReport(req.userId, query);
  }

  @Put("/api/workspace/weekly-reports/dept-head/pods/:pod")
  upsertDeptHeadPodItem(
    @Req() req: AuthenticatedRequest,
    @Param("pod") pod: string,
    @Body() body: Record<string, any>
  ) {
    return this.weeklyReport.upsertDeptHeadPodItem(req.userId, pod, body);
  }

  @Post("/api/workspace/weekly-reports/dept-head/pods/:pod/sync")
  syncDeptHeadPod(
    @Req() req: AuthenticatedRequest,
    @Param("pod") pod: string,
    @Body() body: Record<string, any>
  ) {
    return this.weeklyReport.syncDeptHeadPodFromSummary(req.userId, pod, body);
  }

  @Put("/api/workspace/weekly-reports/dept-head/strategic")
  upsertDeptHeadStrategic(@Req() req: AuthenticatedRequest, @Body() body: Record<string, any>) {
    return this.weeklyReport.upsertDeptHeadStrategic(req.userId, body);
  }

  @Post("/api/workspace/weekly-reports/dept-head/strategic/sync")
  syncDeptHeadStrategic(@Req() req: AuthenticatedRequest, @Body() body: Record<string, any>) {
    return this.weeklyReport.syncDeptHeadStrategicFromPods(req.userId, body);
  }

  @Get("/api/workspace/weekly-reports/export/xlsx")
  async exportXlsx(
    @Req() req: AuthenticatedRequest,
    @Query() query: Record<string, any>,
    @Res() res: Response
  ) {
    const data = await this.weeklyReport.exportExcelData(req.userId, query);
    await sendWorkbook(res, data.fileName, data.sheetName, data.rows, data.headers);
  }

  @Get("/api/workspace/weekly-reports/export/pdf")
  async exportPdf(
    @Req() req: AuthenticatedRequest,
    @Query() query: Record<string, any>,
    @Res() res: Response
  ) {
    const file = await this.weeklyReport.exportPdf(req.userId, query);
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `attachment; filename="${file.fileName}"`);
    return res.send(file.buffer);
  }
}
