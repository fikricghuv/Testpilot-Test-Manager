import { BadRequestException, Controller, Get, Param, Query, Req, Res } from "@nestjs/common";
import type { Response } from "express";
import ExcelJS from "exceljs";
import {
  ExportLocale,
  exportReportMetric,
  exportReportSection,
  exportSheetName,
  exportValue,
  ExportValueField,
  localizeRows,
  UTF8_BOM,
} from "../common/export-i18n";
import { AuthenticatedRequest } from "../common/request.types";
import { cellValue, csvEscape } from "../common/spreadsheet-safe";
import { exportLocale, sendCsv, sendWorkbook } from "./legacy-export.util";
import { LegacyService } from "./legacy.service";
import { ReportsService } from "./reports.service";

const REPORT_EXPORT_VIEWS = ["overview", "execution", "matrix", "repository", "insights", "trends"] as const;
type ReportExportView = (typeof REPORT_EXPORT_VIEWS)[number];

const REPORT_LONG_HEADERS = ["section", "label", "metric", "value"];

const REPORT_MATRIX_VALUE_FIELDS: Partial<Record<string, ExportValueField>> = {
  testcaseStatus: "testcaseStatus",
  runStatus: "runStatus",
  executionStatus: "executionStatus",
  bugStatus: "bugStatus"
};

const REPORT_EXECUTION_HEADERS = [
  "groupName",
  "Passed",
  "Failed",
  "Blocked",
  "Skipped",
  "Untested",
  "Retest",
  "total"
];

const REPORT_MATRIX_HEADERS = [
  "externalId",
  "testcaseTitle",
  "priority",
  "testcaseStatus",
  "suiteName",
  "runName",
  "runStatus",
  "executionStatus",
  "executedAt",
  "bugTitle",
  "bugStatus",
  "bugUrl"
];

const REPORT_VIEW_SHEET_NAMES: Record<ReportExportView, string> = {
  overview: "Overview",
  execution: "Execution Report",
  matrix: "Traceability",
  repository: "Repository",
  insights: "AI Insights",
  trends: "Trends"
};

@Controller()
export class ReportsController {
  constructor(
    private readonly reports: ReportsService,
    private readonly legacy: LegacyService
  ) {}

  @Get("/api/projects/:projectId/analytics")
  projectAnalytics(@Req() req: AuthenticatedRequest, @Param("projectId") projectId: string) {
    return this.reports.projectAnalyticsForUser(req.userId, projectId);
  }

  @Get("/api/projects/:projectId/dashboard")
  projectDashboard(@Req() req: AuthenticatedRequest, @Param("projectId") projectId: string) {
    return this.reports.projectDashboardSummary(req.userId, projectId);
  }

  // Still a stub returning zeros, but no longer one that answers a caller who has no business
  // knowing whether this run exists — an unauthorized caller now gets the same 404 as for a run
  // that isn't there. (That it fabricates a zeroed summary at all is a separate, open problem.)
  @Get("/api/cycles/:cycleId/report/summary")
  async cycleSummary(@Req() req: AuthenticatedRequest, @Param("cycleId") cycleId: string) {
    await this.legacy.requireCycleAccessForUser(req.userId, cycleId);
    return { total: 0, passed: 0, failed: 0, blocked: 0, skipped: 0, untested: 0 };
  }

  @Get("/api/projects/:projectId/reports/execution")
  executionReport(
    @Req() req: AuthenticatedRequest,
    @Param("projectId") projectId: string,
    @Query() query: Record<string, any>
  ) {
    return this.reports.executionReportForUser(req.userId, projectId, query);
  }

  @Get("/api/projects/:projectId/reports/requirement-matrix")
  matrix(
    @Req() req: AuthenticatedRequest,
    @Param("projectId") projectId: string,
    @Query() query: Record<string, any>
  ) {
    // No `limit` = the full matrix (API consumers); the Reports tab always sends one and pages.
    const limit = query.limit !== undefined ? Number(query.limit) : undefined;
    return this.reports.requirementMatrixForUser(req.userId, projectId, {
      limit: Number.isFinite(limit) ? limit : undefined,
      offset: Number(query.offset) || 0,
      search: typeof query.search === "string" ? query.search : undefined
    });
  }

  @Get("/api/projects/:projectId/reports/repository-summary")
  repositorySummary(@Req() req: AuthenticatedRequest, @Param("projectId") projectId: string) {
    return this.reports.repositorySummaryForUser(req.userId, projectId);
  }

  @Get("/api/projects/:projectId/reports/overview")
  reportsOverview(@Req() req: AuthenticatedRequest, @Param("projectId") projectId: string) {
    return this.reports.reportsOverviewForUser(req.userId, projectId);
  }

  @Get("/api/projects/:projectId/reports/governance")
  governance(@Req() req: AuthenticatedRequest, @Param("projectId") projectId: string) {
    return this.reports.governanceReportForUser(req.userId, projectId);
  }

  @Get("/api/projects/:projectId/reports/insights")
  reportsInsights(@Req() req: AuthenticatedRequest, @Param("projectId") projectId: string) {
    return this.reports.reportsInsightsForUser(req.userId, projectId);
  }

  @Get("/api/projects/:projectId/reports/trends")
  reportsTrends(@Req() req: AuthenticatedRequest, @Param("projectId") projectId: string) {
    return this.reports.reportsTrendsForUser(req.userId, projectId);
  }

  @Get("/api/projects/:projectId/reports/export/:format")
  async exportReport(
    @Req() req: AuthenticatedRequest,
    @Param("projectId") projectId: string,
    @Param("format") format: string,
    @Query() query: Record<string, any>,
    @Res() res: Response
  ) {
    if (format !== "csv" && format !== "xlsx") {
      throw new BadRequestException({ error: `Unsupported export format "${format}". Use csv or xlsx.` });
    }
    const view = String(query.view ?? "overview");
    if (!REPORT_EXPORT_VIEWS.includes(view as ReportExportView)) {
      throw new BadRequestException({
        error: `Unknown report view "${view}". Expected one of: ${REPORT_EXPORT_VIEWS.join(", ")}.`
      });
    }
    const typedView = view as ReportExportView;
    const locale = exportLocale(req, query);
    // One row per test case per run — ~700k on a large project — so it is written to the response page
    // by page instead of being built in memory first. Every other view is a handful of rows.
    if (typedView === "matrix") {
      await this.streamMatrixExport(req, projectId, format, locale, res);
      return;
    }
    const { headers: keys, rows: rawRows } = await this.reportExportRows(req, projectId, typedView, query);
    const { headers, rows } = this.localizeReportRows(locale, typedView, keys, rawRows);
    const fileName = `report-${typedView}`;
    if (format === "csv") {
      sendCsv(res, locale, `${fileName}.csv`, headers, rows);
      return;
    }
    await sendWorkbook(res, `${fileName}.xlsx`, exportSheetName(locale, REPORT_VIEW_SHEET_NAMES[typedView]), rows, headers);
  }

  /**
   * The traceability matrix as csv/xlsx, streamed: 200 test cases at a time are read, localized and
   * written, so memory stays flat however large the project is. The first page goes through the
   * access check BEFORE any byte is sent, so a 403/404 is still a normal error response; a failure
   * after that point can only abort the connection (the status line is already out).
   * Pages are read one after another, not in a snapshot, so a case created mid-export may be missed.
   */
  private async streamMatrixExport(
    req: AuthenticatedRequest,
    projectId: string,
    format: "csv" | "xlsx",
    locale: ExportLocale,
    res: Response
  ) {
    const PAGE = 200;
    const readPage = async (offset: number) => {
      const matrix =
        offset === 0
          ? await this.reports.requirementMatrixForUser(req.userId, projectId, { limit: PAGE, offset })
          : await this.reports.requirementMatrix(projectId, { limit: PAGE, offset });
      const shaped = (matrix.rows ?? []).map((row: Record<string, unknown>) =>
        Object.fromEntries(REPORT_MATRIX_HEADERS.map((header) => [header, row[header] ?? ""]))
      );
      const { headers, rows } = this.localizeReportRows(locale, "matrix", REPORT_MATRIX_HEADERS, shaped);
      return { headers, rows, total: (matrix as { total?: number }).total ?? 0 };
    };
    const first = await readPage(0);
    const { headers } = first;
    // Respect backpressure: a slow client must slow the reads down, not pile the pages up in memory.
    const write = async (chunk: string) => {
      if (!res.write(chunk)) await new Promise<void>((resolve) => res.once("drain", resolve));
    };

    try {
      if (format === "csv") {
        res.setHeader("Content-Type", "text/csv; charset=utf-8");
        res.setHeader("Content-Disposition", `attachment; filename="report-matrix.csv"`);
        await write((locale === "en" ? "" : UTF8_BOM) + headers.map((h) => csvEscape(h)).join(","));
        for (let offset = 0, page = first; ; ) {
          const lines = page.rows.map((row) => "\n" + headers.map((h) => csvEscape(row[h])).join(","));
          if (lines.length) await write(lines.join(""));
          offset += PAGE;
          if (offset >= first.total || res.destroyed) break;
          page = await readPage(offset);
        }
        res.end();
        return;
      }

      res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
      res.setHeader("Content-Disposition", `attachment; filename="report-matrix.xlsx"`);
      const workbook = new ExcelJS.stream.xlsx.WorkbookWriter({ stream: res, useSharedStrings: false });
      const sheet = workbook.addWorksheet(exportSheetName(locale, REPORT_VIEW_SHEET_NAMES.matrix));
      sheet.addRow(headers).commit();
      for (let offset = 0, page = first; ; ) {
        for (const row of page.rows) sheet.addRow(headers.map((h) => cellValue(row[h]))).commit();
        offset += PAGE;
        if (offset >= first.total || res.destroyed) break;
        page = await readPage(offset);
      }
      await sheet.commit();
      await workbook.commit();
    } catch (err) {
      if (!res.headersSent) throw err;
      res.destroy(err as Error);
    }
  }

  // Applied after reportExportRows so the English file is built exactly as before and the
  // translation is one pass over it. In the long-form views the section and metric columns are our
  // own keys and are translated; the label column is user data (suite and run names) except where
  // a section's labels are themselves a product vocabulary (byStatus), and the value column is data
  // except for the two health labels the service computes.
  private localizeReportRows(
    locale: ExportLocale,
    view: ReportExportView,
    keys: string[],
    rows: Record<string, unknown>[]
  ): { headers: string[]; rows: Record<string, unknown>[] } {
    if (locale === "en") return { headers: keys, rows };
    if (view === "execution") return localizeRows(locale, keys, rows);
    if (view === "matrix") return localizeRows(locale, keys, rows, REPORT_MATRIX_VALUE_FIELDS);
    const translated = rows.map((row) => {
      const section = String(row.section ?? "");
      const metric = String(row.metric ?? "");
      return {
        section: exportReportSection(locale, section),
        label: section === "byStatus" ? exportValue(locale, "testcaseStatus", row.label) : row.label,
        metric: exportReportMetric(locale, metric),
        value:
          metric === "healthLabel" || metric === "flakinessLabel"
            ? exportValue(locale, metric, row.value)
            : row.value
      };
    });
    return localizeRows(locale, keys, translated);
  }

  private longRow(section: string, label: string, metric: string, value: unknown): Record<string, unknown> {
    // `?? ""` rather than String(value): a real 0 has to survive as 0, and a null pass rate (a run
    // with nothing executed yet) has to read as blank rather than the word "null".
    return { section, label, metric, value: value ?? "" };
  }

  private async reportExportRows(
    req: AuthenticatedRequest,
    projectId: string,
    view: ReportExportView,
    query: Record<string, any>
  ): Promise<{ headers: string[]; rows: Record<string, unknown>[] }> {
    if (view === "execution") {
      // The screen's filter travels with the export: exporting "the execution report" while looking
      // at one plan should not hand back every plan. filterBy/filterValue are the same query params
      // the tab itself sends, and executionReport applies them.
      const report = await this.reports.executionReportForUser(req.userId, projectId, query);
      const rows = (report.rows ?? []).map((row: Record<string, unknown>) => ({
        groupName: row.groupName,
        Passed: row.Passed,
        Failed: row.Failed,
        Blocked: row.Blocked,
        Skipped: row.Skipped,
        Untested: row.Untested,
        Retest: row.Retest,
        total: row.total
      }));
      return { headers: REPORT_EXECUTION_HEADERS, rows };
    }

    if (view === "matrix") {
      const matrix = await this.reports.requirementMatrixForUser(req.userId, projectId);
      const rows = (matrix.rows ?? []).map((row: Record<string, unknown>) =>
        Object.fromEntries(REPORT_MATRIX_HEADERS.map((header) => [header, row[header] ?? ""]))
      );
      return { headers: REPORT_MATRIX_HEADERS, rows };
    }

    if (view === "overview") {
      const overview = await this.reports.reportsOverviewForUser(req.userId, projectId);
      const rows: Record<string, unknown>[] = [
        this.longRow("summary", "", "trendDelta", overview.trendDelta),
        this.longRow("summary", "", "flakyCount", overview.flakyCount),
        this.longRow("summary", "", "coverageGapCount", overview.coverageGapCount),
        this.longRow("summary", "", "untestedP1Count", overview.untestedP1Count),
        this.longRow("summary", "", "aiSummary", overview.aiSummary)
      ];
      for (const point of overview.passRateTrend ?? []) {
        rows.push(this.longRow("passRateTrend", point.name, "total", point.total));
        rows.push(this.longRow("passRateTrend", point.name, "executed", point.executed));
        rows.push(this.longRow("passRateTrend", point.name, "passRate", point.passRate));
        rows.push(this.longRow("passRateTrend", point.name, "createdAt", point.createdAt));
      }
      for (const suite of overview.suiteHealth ?? []) {
        rows.push(this.longRow("suiteHealth", suite.suiteName, "executed", suite.executed));
        rows.push(this.longRow("suiteHealth", suite.suiteName, "passedPct", suite.passedPct));
        rows.push(this.longRow("suiteHealth", suite.suiteName, "failedPct", suite.failedPct));
        rows.push(this.longRow("suiteHealth", suite.suiteName, "blockedPct", suite.blockedPct));
      }
      return { headers: REPORT_LONG_HEADERS, rows };
    }

    if (view === "repository") {
      const summary = await this.reports.repositorySummaryForUser(req.userId, projectId);
      const rows: Record<string, unknown>[] = [
        this.longRow("summary", "", "totalTestCases", summary.totalTestCases),
        this.longRow("summary", "", "updatedToday", summary.updatedToday),
        this.longRow("summary", "", "updatedThisWeek", summary.updatedThisWeek),
        this.longRow("summary", "", "updatedThisMonth", summary.updatedThisMonth)
      ];
      for (const bucket of summary.bySuite ?? []) rows.push(this.longRow("bySuite", String(bucket.name), "count", bucket.count));
      for (const bucket of summary.byStatus ?? []) rows.push(this.longRow("byStatus", String(bucket.name), "count", bucket.count));
      for (const bucket of summary.byPriority ?? []) rows.push(this.longRow("byPriority", String(bucket.name), "count", bucket.count));
      for (const bucket of summary.addedByDate ?? []) rows.push(this.longRow("addedByDate", String(bucket.date), "count", bucket.count));
      return { headers: REPORT_LONG_HEADERS, rows };
    }

    if (view === "insights") {
      const insights = await this.reports.reportsInsightsForUser(req.userId, projectId);
      const rows: Record<string, unknown>[] = [
        this.longRow("summary", "", "healthScore", insights.healthScore),
        this.longRow("summary", "", "healthLabel", insights.healthLabel),
        this.longRow("summary", "", "untestedP1Count", insights.untestedP1Count)
      ];
      for (const test of insights.flakyTests ?? []) {
        const label = String(test.externalId || test.title || "");
        rows.push(this.longRow("flakyTests", label, "title", test.title));
        rows.push(this.longRow("flakyTests", label, "suiteName", test.suiteName));
        rows.push(this.longRow("flakyTests", label, "flipCount", test.flipCount));
        rows.push(this.longRow("flakyTests", label, "flakinessLabel", test.flakinessLabel));
      }
      for (const gap of insights.coverageGaps ?? []) {
        rows.push(this.longRow("coverageGaps", gap.suiteName, "total", gap.total));
        rows.push(this.longRow("coverageGaps", gap.suiteName, "covered", gap.covered));
        rows.push(this.longRow("coverageGaps", gap.suiteName, "pct", gap.pct));
      }
      for (const suite of insights.coverageBySuite ?? []) {
        rows.push(this.longRow("coverageBySuite", suite.suiteName, "total", suite.total));
        rows.push(this.longRow("coverageBySuite", suite.suiteName, "covered", suite.covered));
        rows.push(this.longRow("coverageBySuite", suite.suiteName, "pct", suite.pct));
      }
      return { headers: REPORT_LONG_HEADERS, rows };
    }

    const trends = await this.reports.reportsTrendsForUser(req.userId, projectId);
    const rows: Record<string, unknown>[] = [this.longRow("summary", "", "trendDelta", trends.trendDelta)];
    for (const point of trends.passRateTrend ?? []) {
      rows.push(this.longRow("passRateTrend", point.name, "total", point.total));
      rows.push(this.longRow("passRateTrend", point.name, "executed", point.executed));
      rows.push(this.longRow("passRateTrend", point.name, "passRate", point.passRate));
      rows.push(this.longRow("passRateTrend", point.name, "createdAt", point.createdAt));
    }
    for (const bucket of trends.executionVelocity ?? []) {
      rows.push(this.longRow("executionVelocity", String(bucket.name), "count", bucket.count));
    }
    for (const bucket of trends.bugDiscoveryRate ?? []) {
      rows.push(this.longRow("bugDiscoveryRate", String(bucket.week), "count", bucket.count));
    }
    return { headers: REPORT_LONG_HEADERS, rows };
  }

  @Get("/api/projects/:projectId/activity")
  activity(@Req() req: AuthenticatedRequest, @Param("projectId") projectId: string, @Query() query: Record<string, any>) {
    return this.reports.listActivityForUser(req.userId, projectId, query);
  }

  @Get("/api/projects/:projectId/activity/summary")
  activitySummary(@Req() req: AuthenticatedRequest, @Param("projectId") projectId: string) {
    return this.reports.activitySummaryForUser(req.userId, projectId);
  }

  @Get("/api/workspace/activity")
  workspaceActivity(@Req() req: AuthenticatedRequest, @Query() query: Record<string, any>) {
    return this.reports.workspaceActivity(req.userId, query);
  }

  @Get("/api/workspace/activity/summary")
  workspaceActivitySummary(@Req() req: AuthenticatedRequest) {
    return this.reports.workspaceActivitySummaryForUser(req.userId);
  }


  @Get("/api/projects/:projectId/testpilot-reports/runs")
  async testpilotRuns(@Req() req: AuthenticatedRequest, @Param("projectId") projectId: string) {
    await this.legacy.requireProjectAccess(req.userId, projectId);
    return [];
  }

  @Get("/api/projects/:projectId/testpilot-reports/specs")
  async testpilotSpecs(@Req() req: AuthenticatedRequest, @Param("projectId") projectId: string) {
    await this.legacy.requireProjectAccess(req.userId, projectId);
    return [];
  }

  @Get("/api/projects/:projectId/testpilot-reports/tests")
  async testpilotTests(@Req() req: AuthenticatedRequest, @Param("projectId") projectId: string) {
    await this.legacy.requireProjectAccess(req.userId, projectId);
    return [];
  }

  @Get("/api/projects/:projectId/testpilot-reports/analytics")
  async testpilotAnalytics(@Req() req: AuthenticatedRequest, @Param("projectId") projectId: string) {
    await this.legacy.requireProjectAccess(req.userId, projectId);
    return { totalRuns: 0, totalTests: 0, passRate: 0, byStatus: {}, runsByDay: [] };
  }

  @Get("/api/projects/:projectId/testpilot-reports/alerts")
  async testpilotAlerts(@Req() req: AuthenticatedRequest, @Param("projectId") projectId: string) {
    await this.legacy.requireProjectAccess(req.userId, projectId);
    return [];
  }

  @Get("/api/projects/:projectId/testpilot-reports/settings")
  async testpilotSettings(@Req() req: AuthenticatedRequest, @Param("projectId") projectId: string) {
    await this.legacy.requireProjectAccess(req.userId, projectId);
    return { keepTrace: true, traceRetentionDays: 14, ingestionApiKey: "", alertsEnabled: false, shareByDefault: false };
  }
}
