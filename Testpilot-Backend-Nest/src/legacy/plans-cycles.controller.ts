import { BadRequestException, Body, Controller, Delete, Get, HttpCode, NotImplementedException, Options, Param, Patch, Post, Query, Req, Res, UploadedFiles, UseInterceptors } from "@nestjs/common";
import { FilesInterceptor } from "@nestjs/platform-express";
import type { Response } from "express";
import { ExportValueField, localizeRows } from "../common/export-i18n";
import { sendStoredFile } from "../common/file-delivery";
import { AuthenticatedRequest } from "../common/request.types";
import { exportLocale, sendCsv } from "./legacy-export.util";
import { LegacyService } from "./legacy.service";
import { PlansCyclesService } from "./plans-cycles.service";

const CYCLE_EXPORT_VALUE_FIELDS: Partial<Record<string, ExportValueField>> = {
  priority: "priority",
  status: "executionStatus",
  type: "type"
};

@Controller()
export class PlansCyclesController {
  constructor(
    private readonly plansCycles: PlansCyclesService,
    private readonly legacy: LegacyService
  ) {}

  @Get("/api/projects/:projectId/plans")
  listPlans(@Req() req: AuthenticatedRequest, @Param("projectId") projectId: string) {
    return this.plansCycles.listPlansForUser(req.userId, projectId);
  }

  @Post("/api/projects/:projectId/plans")
  createPlan(@Req() req: AuthenticatedRequest, @Param("projectId") projectId: string, @Body() body: Record<string, any>) {
    return this.plansCycles.createPlan(req.userId, projectId, body);
  }

  @Get("/api/plans/:planId")
  getPlan(@Req() req: AuthenticatedRequest, @Param("planId") planId: string) {
    return this.plansCycles.getPlan(req.userId, planId);
  }

  @Patch("/api/plans/:planId")
  updatePlan(@Req() req: AuthenticatedRequest, @Param("planId") planId: string, @Body() body: Record<string, any>) {
    return this.plansCycles.updatePlan(req.userId, planId, body);
  }

  @Delete("/api/plans/:planId")
  deletePlan(@Req() req: AuthenticatedRequest, @Param("planId") planId: string) {
    return this.plansCycles.deletePlan(req.userId, planId);
  }

  @Get("/api/plans/:planId/items")
  planItems(@Req() req: AuthenticatedRequest, @Param("planId") planId: string) {
    return this.plansCycles.planItems(req.userId, planId);
  }

  @Post("/api/plans/:planId/items")
  addPlanItem(@Req() req: AuthenticatedRequest, @Param("planId") planId: string, @Body() body: Record<string, any>) {
    return this.plansCycles.addPlanItem(req.userId, planId, body);
  }

  @Delete("/api/plans/:planId/items/:itemId")
  removePlanItem(
    @Req() req: AuthenticatedRequest,
    @Param("planId") planId: string,
    @Param("itemId") itemId: string
  ) {
    return this.plansCycles.deletePlanItem(req.userId, planId, itemId);
  }

  @Get("/api/plans/:planId/runs")
  planRuns(@Req() req: AuthenticatedRequest, @Param("planId") planId: string) {
    return this.plansCycles.planRuns(req.userId, planId);
  }

  @Get("/api/plans/:planId/progress")
  planProgress(@Req() req: AuthenticatedRequest, @Param("planId") planId: string) {
    return this.plansCycles.planProgress(req.userId, planId);
  }

  @Get("/api/projects/:projectId/cycles")
  listCycles(@Req() req: AuthenticatedRequest, @Param("projectId") projectId: string, @Query() query: Record<string, any>) {
    // `?limit=N` returns only the newest N runs (the project home asks for four); without it, every run.
    return this.plansCycles.listCyclesForUser(req.userId, projectId, { limit: query.limit !== undefined ? Number(query.limit) : undefined });
  }

  @Post("/api/projects/:projectId/cycles")
  createCycle(@Req() req: AuthenticatedRequest, @Param("projectId") projectId: string, @Body() body: Record<string, any>) {
    return this.plansCycles.createCycleForUser(req.userId, projectId, body);
  }

  @Post("/api/projects/:projectId/cycles/from-plan")
  createCycleFromPlan(@Req() req: AuthenticatedRequest, @Param("projectId") projectId: string, @Body() body: Record<string, any>) {
    return this.plansCycles.createCycleForUser(req.userId, projectId, body);
  }

  @Post("/api/projects/:projectId/cycles/from-cases")
  createCycleFromCases(@Req() req: AuthenticatedRequest, @Param("projectId") projectId: string, @Body() body: Record<string, any>) {
    return this.plansCycles.createCycleForUser(req.userId, projectId, body);
  }

  @Get("/api/cycles/:cycleId")
  getCycle(@Req() req: AuthenticatedRequest, @Param("cycleId") cycleId: string) {
    return this.plansCycles.getCycle(cycleId, req.userId);
  }

  @Patch("/api/cycles/:cycleId")
  updateCycle(@Req() req: AuthenticatedRequest, @Param("cycleId") cycleId: string, @Body() body: Record<string, any>) {
    return this.plansCycles.updateCycle(cycleId, req.userId, body);
  }

  @Delete("/api/cycles/:cycleId")
  deleteCycle(@Req() req: AuthenticatedRequest, @Param("cycleId") cycleId: string) {
    return this.plansCycles.deleteCycle(cycleId, req.userId);
  }

  @Post("/api/cycles/:cycleId/testcases")
  addCycleCases(@Req() req: AuthenticatedRequest, @Param("cycleId") cycleId: string, @Body() body: Record<string, any>) {
    return this.plansCycles.addCycleTestCases(cycleId, req.userId, body);
  }

  // Mirrors /api/projects/:projectId/testcases/bulk-delete: POST (not DELETE) so the id list
  // travels in a body, which no proxy strips the way it can from a DELETE.
  @Post("/api/cycles/:cycleId/testcases/bulk-delete")
  removeCycleCases(@Req() req: AuthenticatedRequest, @Param("cycleId") cycleId: string, @Body() body: Record<string, any>) {
    return this.plansCycles.removeCycleTestCases(cycleId, req.userId, body);
  }

  @Delete("/api/cycles/:cycleId/testcases/:testcaseId")
  removeCycleCase(@Req() req: AuthenticatedRequest, @Param("cycleId") cycleId: string, @Param("testcaseId") testcaseId: string) {
    return this.plansCycles.removeCycleTestCase(cycleId, req.userId, testcaseId);
  }

  @Get("/api/cycles/:cycleId/executions")
  executions(@Req() req: AuthenticatedRequest, @Param("cycleId") cycleId: string, @Query() query: Record<string, any>) {
    return this.plansCycles.executionsForUser(cycleId, req.userId, query);
  }

  @Patch("/api/cycles/:cycleId/executions/:executionId")
  updateExecution(@Req() req: AuthenticatedRequest, @Param("executionId") executionId: string, @Body() body: Record<string, any>) {
    return this.plansCycles.updateExecution(executionId, req.userId, body);
  }

  @Post("/api/cycles/:cycleId/executions/:executionId/attachments")
  @UseInterceptors(FilesInterceptor("files", 10, { limits: { fileSize: LegacyService.KB_MAX_UPLOAD_SIZE } }))
  uploadExecutionAttachments(
    @Req() req: AuthenticatedRequest,
    @Param("cycleId") cycleId: string,
    @Param("executionId") executionId: string,
    @UploadedFiles() files: Array<{ buffer: Buffer; originalname: string; mimetype: string; size: number }>
  ) {
    return this.plansCycles.uploadExecutionAttachments(cycleId, req.userId, executionId, files);
  }

  @Get("/api/cycles/:cycleId/executions/:executionId/attachments")
  listExecutionAttachments(
    @Req() req: AuthenticatedRequest,
    @Param("cycleId") cycleId: string,
    @Param("executionId") executionId: string
  ) {
    return this.plansCycles.listExecutionAttachments(cycleId, req.userId, executionId);
  }

  /**
   * Download (or, for an image/video, render) one evidence file from a run's result.
   *
   * The list endpoint above has existed without this one, so evidence has been storable and
   * listable but not retrievable — see getExecutionAttachmentAccess. `?inline=1` is a request, not
   * a guarantee: the service refuses inline for anything that is not an image or a video, so a
   * trace .zip or a log is always a download.
   */
  @Get("/api/cycles/:cycleId/executions/:executionId/attachments/:attachmentId/download")
  async downloadExecutionAttachment(
    @Req() req: AuthenticatedRequest,
    @Res() res: Response,
    @Param("cycleId") cycleId: string,
    @Param("executionId") executionId: string,
    @Param("attachmentId") attachmentId: string,
    @Query("inline") inline?: string
  ) {
    const access = await this.plansCycles.getExecutionAttachmentAccess(
      cycleId,
      req.userId,
      executionId,
      attachmentId,
      inline === "1" || inline === "true"
    );
    return sendStoredFile(res, access);
  }

  /** The parsed JSON of one `api` evidence file, for the in-place request/response viewer. */
  @Get("/api/cycles/:cycleId/executions/:executionId/attachments/:attachmentId/api-content")
  getExecutionApiEvidence(
    @Req() req: AuthenticatedRequest,
    @Param("cycleId") cycleId: string,
    @Param("executionId") executionId: string,
    @Param("attachmentId") attachmentId: string
  ) {
    return this.plansCycles.getExecutionApiEvidence(cycleId, req.userId, executionId, attachmentId);
  }

  /**
   * Mints a short-lived link the embedded Playwright trace viewer can read.
   *
   * The viewer is trace.playwright.dev running inside an iframe: it fetches the .zip itself, from
   * the browser, cross-origin and without credentials, so it cannot use the download route above.
   * This hands back a signed token instead; /api/public/trace/:token below is what redeems it.
   */
  @Delete("/api/cycles/:cycleId/executions/:executionId/attachments/:attachmentId")
  deleteExecutionAttachment(
    @Req() req: AuthenticatedRequest,
    @Param("cycleId") cycleId: string,
    @Param("executionId") executionId: string,
    @Param("attachmentId") attachmentId: string
  ) {
    return this.plansCycles.deleteExecutionAttachment(cycleId, req.userId, executionId, attachmentId);
  }

  @Get("/api/cycles/:cycleId/executions/:executionId/attachments/:attachmentId/trace-link")
  createExecutionTraceLink(
    @Req() req: AuthenticatedRequest,
    @Param("cycleId") cycleId: string,
    @Param("executionId") executionId: string,
    @Param("attachmentId") attachmentId: string
  ) {
    return this.plansCycles.createExecutionTraceLink(cycleId, req.userId, executionId, attachmentId);
  }

  @Get("/api/cycles/:cycleId/executions/:executionId/attachments/:attachmentId/trace-summary")
  getExecutionTraceSummary(
    @Req() req: AuthenticatedRequest,
    @Param("cycleId") cycleId: string,
    @Param("executionId") executionId: string,
    @Param("attachmentId") attachmentId: string
  ) {
    return this.plansCycles.getExecutionTraceSummary(cycleId, req.userId, executionId, attachmentId);
  }

  /**
   * Serves one trace archive to a holder of a valid link. Unauthenticated by design — see
   * createExecutionTraceLink in the service for why, and for what keeps the grant narrow.
   *
   * The bytes are streamed from storage rather than redirected to a presigned URL: the fetch comes
   * from a third-party origin, so the response needs CORS headers we control, and a private bucket
   * has none. Evidence is capped at MAX_EVIDENCE_FILE_SIZE (25 MB by default), so buffering one
   * trace is bounded.
   */
  @Options("/api/public/trace/:token")
  @HttpCode(204)
  publicTracePreflight(@Res() res: Response) {
    res.setHeader("Access-Control-Allow-Origin", "https://trace.playwright.dev");
    res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type, Range");
    res.setHeader("Access-Control-Allow-Private-Network", "true");
    res.setHeader("Vary", "Origin, Access-Control-Request-Private-Network");
    return res.send();
  }

  @Get("/api/public/trace/:token")
  async publicTrace(@Res() res: Response, @Param("token") token: string) {
    const trace = await this.plansCycles.getPublicTraceContent(token);
    // The viewer is a fixed, known origin, so it is named rather than wildcarded. No credentials
    // are involved either way — the token is the authorization.
    res.setHeader("Access-Control-Allow-Origin", "https://trace.playwright.dev");
    res.setHeader("Access-Control-Allow-Private-Network", "true");
    res.setHeader("Vary", "Origin");
    res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
    res.setHeader("Content-Type", "application/zip");
    // attachment, never inline: nothing served from this route may be rendered by a browser.
    res.setHeader("Content-Disposition", `attachment; filename="${encodeURIComponent(trace.fileName)}"`);
    res.setHeader("Cache-Control", "private, no-store");
    return res.send(trace.buffer);
  }

  @Post("/api/cycles/:cycleId/executions/bulk-assign")
  bulkAssign(@Req() req: AuthenticatedRequest, @Param("cycleId") cycleId: string, @Body() body: Record<string, any>) {
    return this.plansCycles.bulkAssignExecutions(cycleId, req.userId, body);
  }

  @Post("/api/cycles/:cycleId/executions/bulk-status")
  bulkStatus(@Req() req: AuthenticatedRequest, @Param("cycleId") cycleId: string, @Body() body: Record<string, any>) {
    return this.plansCycles.bulkUpdateExecutionStatus(cycleId, req.userId, body);
  }

  @Post("/api/cycles/:cycleId/executions/reorder")
  reorderCycleItems(@Req() req: AuthenticatedRequest, @Param("cycleId") cycleId: string, @Body() body: Record<string, any>) {
    return this.plansCycles.reorderCycleItems(cycleId, req.userId, body);
  }

  /** Owner-or-manager: applies a run's and its results' past state from another tool onto this run. See importRunHistory. */
  @Post("/api/cycles/:cycleId/history-import")
  importRunHistory(@Req() req: AuthenticatedRequest, @Param("cycleId") cycleId: string, @Body() body: Record<string, any>) {
    return this.plansCycles.importRunHistory(req.userId, cycleId, body);
  }

  @Post("/api/cycles/:cycleId/share")
  shareCycle(@Req() req: AuthenticatedRequest, @Param("cycleId") cycleId: string, @Body() body: Record<string, any>) {
    return this.plansCycles.shareCycle(cycleId, req.userId, body);
  }

  /*
   * Scheduled runs are NOT IMPLEMENTED. There is no schedules table and no runner; these four routes
   * were stubs that answered 2xx — createSchedule handed back `{ id: "local-schedule", ...body }`
   * without storing anything, and the list, update and delete routes did nothing at all. A schedule
   * the user created, was told about, and can never see again is worse than a feature that says it
   * isn't there.
   *
   * Implementing it is a feature (a cron parser, a scheduler, a runner), not a bug fix, so it is left
   * out and recorded in docs/e2e-coverage-waves.md — see the red EXO-A-07/08/10 in
   * e2e/api/execution-ops.spec.ts. What is fixed here is the part that is unambiguous: they no longer
   * answer a caller with no session or no access to the project, and creating one no longer claims
   * success. 501 is the honest status for "the route exists, the feature does not".
   */
  @Get("/api/projects/:projectId/cycles/schedules")
  async schedules(@Req() req: AuthenticatedRequest, @Param("projectId") projectId: string) {
    await this.legacy.requireProjectAccess(req.userId, projectId);
    return [];
  }

  // Nothing is persisted yet (see the comment above), but a one-time schedule's runAt is still
  // validated up front: a caller bypassing the UI's own datetime-local `min` and submit-time check
  // must not be able to submit a past or malformed instant just because the route 501s regardless —
  // the rule has to hold at the API, not only in the form that happens to enforce it today.
  private validateScheduleRunAt(body: Record<string, any>): void {
    if (body?.scheduleType !== "one_time") return;
    const raw = body?.runAt;
    if (typeof raw !== "string" || !raw || Number.isNaN(Date.parse(raw))) {
      throw new BadRequestException({ error: "Run At must be a valid date and time" });
    }
    if (Date.parse(raw) <= Date.now()) {
      throw new BadRequestException({ error: "Date and time must be in future" });
    }
  }

  @Post("/api/projects/:projectId/cycles/schedules")
  async createSchedule(
    @Req() req: AuthenticatedRequest,
    @Param("projectId") projectId: string,
    @Body() body: Record<string, any>
  ) {
    await this.legacy.requireProjectAccess(req.userId, projectId);
    this.validateScheduleRunAt(body);
    throw new NotImplementedException({ error: "Scheduled runs are not available yet" });
  }

  @Patch("/api/cycles/schedules/:scheduleId")
  async updateSchedule(@Req() req: AuthenticatedRequest, @Param("scheduleId") _scheduleId: string) {
    await this.legacy.requireSession(req.userId);
    throw new NotImplementedException({ error: "Scheduled runs are not available yet" });
  }

  @Delete("/api/cycles/schedules/:scheduleId")
  async deleteSchedule(@Req() req: AuthenticatedRequest, @Param("scheduleId") _scheduleId: string) {
    await this.legacy.requireSession(req.userId);
    throw new NotImplementedException({ error: "Scheduled runs are not available yet" });
  }

  @Get("/api/public/shared-runs/:token")
  publicRun(@Param("token") token: string) {
    return this.plansCycles.publicCycle(token);
  }

  @Get("/api/public/shared-runs/:token/executions")
  publicExecutions(@Param("token") token: string) {
    return this.plansCycles.publicCycleExecutions(token);
  }


  @Get("/api/cycles/:cycleId/export/csv")
  async exportCycle(
    @Req() req: AuthenticatedRequest,
    @Param("cycleId") cycleId: string,
    @Query() query: Record<string, any>,
    @Res() res: Response
  ) {
    const rows = await this.plansCycles.exportCycleExecutions(req.userId, cycleId);
    const keys = ["externalId", "title", "status", "priority", "type", "actualResult", "executedAt", "defectKey", "defectUrl"];
    const locale = exportLocale(req, query);
    const localized = localizeRows(locale, keys, rows, CYCLE_EXPORT_VALUE_FIELDS);
    sendCsv(res, locale, "test-run.csv", localized.headers, localized.rows);
  }
}
