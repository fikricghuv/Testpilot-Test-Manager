import { Body, Controller, Delete, Get, Param, Patch, Post, Put, Query, Req, Res } from "@nestjs/common";
import type { Response } from "express";
import { collidesWithLocalizedHeader, ExportLocale, exportSheetName, ExportValueField, localizeRows } from "../common/export-i18n";
import { CustomFieldDefinitionDto, normalizeTestcaseHeader, RESERVED_TESTCASE_HEADERS } from "../custom-fields/custom-fields.types";
import { AuthenticatedRequest } from "../common/request.types";
import { CustomFieldsService } from "../custom-fields/custom-fields.service";
import { exportLocale, sendCsv, sendWorkbook } from "./legacy-export.util";
import { LegacyService } from "./legacy.service";
import { TestcasesService } from "./testcases.service";

const TESTCASE_EXPORT_BASE_HEADERS = [
  "externalId",
  "title",
  "suiteName",
  "priority",
  "status",
  "type",
  "severity",
  "automationStatus",
  "preconditions",
  "steps",
  "expectedResult",
  "tags",
  "suite",
  "component"
];

const TESTCASE_EXPORT_VALUE_FIELDS: Partial<Record<string, ExportValueField>> = {
  priority: "priority",
  status: "testcaseStatus",
  type: "type",
  severity: "severity",
  automationStatus: "automationStatus"
};

@Controller()
export class TestcasesController {
  constructor(
    private readonly testcases: TestcasesService,
    private readonly customFields: CustomFieldsService,
    private readonly legacy: LegacyService
  ) {}

  // — so a custom field named e.g. "Статус" is checked against the localized headers as well.
  private sampleColumnName(definition: CustomFieldDefinitionDto, locale: ExportLocale = "en", baseKeys: string[] = []): string {
    const name = definition.name;
    if (RESERVED_TESTCASE_HEADERS.has(normalizeTestcaseHeader(name))) return `${name} (Custom Field)`;
    if (collidesWithLocalizedHeader(locale, name, baseKeys)) return `${name} (Пользовательское поле)`;
    return name;
  }

  // Builds a value that is valid for the definition's own config, so the template's worked example
  // row can always be re-imported as-is instead of tripping the very validation it's meant to
  // demonstrate (a maxLength, a min/max, a date-range restriction, or — for a select — simply having
  // no active option to offer). Mirrors the parsing ImportTestCasesModal.tsx's
  // coerceCustomFieldImportValue expects on the way back in.
  private sampleCustomFieldValue(definition: CustomFieldDefinitionDto): string {
    const config = definition.config || {};
    switch (definition.fieldType) {
      case "text":
      case "long_text": {
        const sample = "Sample value";
        return config.maxLength != null && config.maxLength < sample.length ? sample.slice(0, config.maxLength) : sample;
      }
      case "boolean":
        return config.displayFormat === "true_false" ? "True" : "Yes";
      case "number": {
        let sample = config.min ?? config.max ?? 1;
        if (config.decimalsAllowed === false) sample = Math.round(sample);
        return String(sample);
      }
      case "date":
        // Today always satisfies any allowPastDates/allowFutureDates combination — see
        // checkDateRange in custom-field-validation.ts, which only rejects date < today or date > today.
        return new Date().toISOString().slice(0, 10);
      case "single_select": {
        const active = (config.options || []).find((o) => o.active);
        return active ? active.label : "";
      }
      case "multi_select": {
        const activeOptions = (config.options || []).filter((o) => o.active);
        const count = Math.min(Math.max(1, config.minSelected ?? 1), config.maxSelected ?? (activeOptions.length || 1));
        return activeOptions
          .slice(0, count)
          .map((o) => o.label)
          .join(", ");
      }
      default:
        return "";
    }
  }

  @Get("/api/projects/:projectId/suites")
  listSuites(@Req() req: AuthenticatedRequest, @Param("projectId") projectId: string) {
    return this.testcases.listSuitesForUser(req.userId, projectId);
  }

  @Post("/api/projects/:projectId/suites")
  createSuite(@Req() req: AuthenticatedRequest, @Param("projectId") projectId: string, @Body() body: Record<string, any>) {
    return this.testcases.createSuiteForUser(req.userId, projectId, body);
  }

  @Post("/api/projects/:projectId/suites/reorder")
  reorderSuites(@Req() req: AuthenticatedRequest, @Param("projectId") projectId: string, @Body() body: Record<string, any>) {
    return this.testcases.reorderSuites(req.userId, projectId, body);
  }

  @Patch("/api/suites/:suiteId")
  updateSuite(@Req() req: AuthenticatedRequest, @Param("suiteId") suiteId: string, @Body() body: Record<string, any>) {
    return this.testcases.updateSuite(req.userId, suiteId, body);
  }

  @Delete("/api/suites/:suiteId")
  deleteSuite(@Req() req: AuthenticatedRequest, @Param("suiteId") suiteId: string, @Query("mode") mode?: string) {
    return this.testcases.deleteSuite(req.userId, suiteId, mode);
  }

  @Get("/api/projects/:projectId/testcases")
  async listTestCases(
    @Req() req: AuthenticatedRequest,
    @Param("projectId") projectId: string,
    @Query() query: Record<string, any>,
    @Res() res: Response
  ) {
    const result = await this.testcases.listTestCasesForUser(req.userId, projectId, query);
    res.setHeader("X-Total-Count", String(result.total));
    if (result.hasMore !== undefined) res.setHeader("X-Has-More", String(result.hasMore));
    if (result.nextCursor) res.setHeader("X-Next-Cursor", result.nextCursor);
    res.json(result.rows);
  }

  @Post("/api/projects/:projectId/testcases")
  createTestCase(@Req() req: AuthenticatedRequest, @Param("projectId") projectId: string, @Body() body: Record<string, any>) {
    return this.testcases.createTestCaseForUser(req.userId, projectId, body);
  }

  @Get("/api/projects/:projectId/testcases/linked-jira-keys")
  linkedJiraKeys(@Req() req: AuthenticatedRequest, @Param("projectId") projectId: string) {
    return this.testcases.linkedJiraKeys(projectId, req.userId);
  }

  @Get("/api/projects/:projectId/testcases/linked-linear-keys")
  linkedLinearKeys(@Req() req: AuthenticatedRequest, @Param("projectId") projectId: string) {
    return this.testcases.linkedLinearKeys(projectId, req.userId);
  }

  @Get("/api/projects/:projectId/testcases/linked-notion-pages")
  linkedNotionPages(@Req() req: AuthenticatedRequest, @Param("projectId") projectId: string) {
    return this.testcases.linkedNotionPages(projectId, req.userId);
  }

  @Get("/api/projects/:projectId/testcases/:testcaseId")
  getTestCase(
    @Req() req: AuthenticatedRequest,
    @Param("projectId") projectId: string,
    @Param("testcaseId") testcaseId: string
  ) {
    return this.testcases.getTestCaseForUser(req.userId, projectId, testcaseId);
  }

  @Put("/api/projects/:projectId/testcases/:testcaseId")
  updateTestCase(
    @Req() req: AuthenticatedRequest,
    @Param("projectId") projectId: string,
    @Param("testcaseId") testcaseId: string,
    @Body() body: Record<string, any>
  ) {
    return this.testcases.updateTestCaseForUser(req.userId, projectId, testcaseId, body);
  }

  @Delete("/api/projects/:projectId/testcases/:testcaseId")
  deleteTestCase(
    @Req() req: AuthenticatedRequest,
    @Param("projectId") projectId: string,
    @Param("testcaseId") testcaseId: string
  ) {
    return this.testcases.deleteTestCaseForUser(req.userId, projectId, testcaseId);
  }

  @Post("/api/projects/:projectId/testcases/:testcaseId/duplicate")
  duplicateTestCase(
    @Req() req: AuthenticatedRequest,
    @Param("projectId") projectId: string,
    @Param("testcaseId") testcaseId: string
  ) {
    return this.testcases.duplicateTestCaseForUser(req.userId, projectId, testcaseId);
  }

  @Post("/api/projects/:projectId/testcases/bulk-create")
  bulkCreate(@Req() req: AuthenticatedRequest, @Param("projectId") projectId: string, @Body() body: Record<string, any>) {
    return this.testcases.bulkCreateTestCases(projectId, req.userId, body);
  }

  @Post("/api/projects/:projectId/testcases/bulk-update")
  bulkUpdate(@Req() req: AuthenticatedRequest, @Param("projectId") projectId: string, @Body() body: Record<string, any>) {
    return this.testcases.bulkUpdateTestCases(projectId, req.userId, body);
  }

  @Post("/api/projects/:projectId/testcases/bulk-delete")
  bulkDelete(@Req() req: AuthenticatedRequest, @Param("projectId") projectId: string, @Body() body: Record<string, any>) {
    return this.testcases.bulkDeleteTestCases(projectId, req.userId, body.testcaseIds || []);
  }

  @Post("/api/projects/:projectId/testcases/import")
  importTestCases(@Req() req: AuthenticatedRequest, @Param("projectId") projectId: string, @Body() body: Record<string, any>) {
    return this.testcases.importTestCases(req.userId, projectId, body);
  }

  @Get("/api/projects/:projectId/testcases/:testcaseId/comments")
  listTestCaseComments(
    @Req() req: AuthenticatedRequest,
    @Param("projectId") projectId: string,
    @Param("testcaseId") testcaseId: string
  ) {
    return this.testcases.listTestCaseComments(req.userId, projectId, testcaseId);
  }

  @Post("/api/projects/:projectId/testcases/:testcaseId/comments")
  createTestCaseComment(
    @Req() req: AuthenticatedRequest,
    @Param("projectId") projectId: string,
    @Param("testcaseId") testcaseId: string,
    @Body() body: Record<string, any>
  ) {
    return this.testcases.createTestCaseComment(req.userId, projectId, testcaseId, body);
  }

  @Patch("/api/projects/:projectId/testcases/:testcaseId/comments/:commentId")
  updateTestCaseComment(
    @Req() req: AuthenticatedRequest,
    @Param("projectId") projectId: string,
    @Param("testcaseId") testcaseId: string,
    @Param("commentId") commentId: string,
    @Body() body: Record<string, any>
  ) {
    return this.testcases.updateTestCaseComment(req.userId, projectId, testcaseId, commentId, body);
  }

  @Delete("/api/projects/:projectId/testcases/:testcaseId/comments/:commentId")
  deleteTestCaseComment(
    @Req() req: AuthenticatedRequest,
    @Param("projectId") projectId: string,
    @Param("testcaseId") testcaseId: string,
    @Param("commentId") commentId: string
  ) {
    return this.testcases.deleteTestCaseComment(req.userId, projectId, testcaseId, commentId);
  }

  @Get("/api/projects/:projectId/testcases/export/csv")
  async exportCsv(
    @Req() req: AuthenticatedRequest,
    @Param("projectId") projectId: string,
    @Query() query: Record<string, any>,
    @Res() res: Response
  ) {
    const definitions = await this.customFields.listActiveDefinitionsForColumns(req.userId, projectId);
    const rows = await this.testcases.exportTestCases(projectId, definitions, query);
    const keys = [...TESTCASE_EXPORT_BASE_HEADERS, ...definitions.map((d) => `cf_${d.key}`)];
    const locale = exportLocale(req, query);
    const localized = localizeRows(locale, keys, rows, TESTCASE_EXPORT_VALUE_FIELDS, keys.slice(TESTCASE_EXPORT_BASE_HEADERS.length));
    sendCsv(res, locale, "testcases.csv", localized.headers, localized.rows);
  }

  @Get("/api/projects/:projectId/testcases/export/xlsx")
  async exportXlsx(
    @Req() req: AuthenticatedRequest,
    @Param("projectId") projectId: string,
    @Query() query: Record<string, any>,
    @Res() res: Response
  ) {
    const definitions = await this.customFields.listActiveDefinitionsForColumns(req.userId, projectId);
    const rows = await this.testcases.exportTestCases(projectId, definitions, query);
    const keys = [...TESTCASE_EXPORT_BASE_HEADERS, ...definitions.map((d) => `cf_${d.key}`)];
    const locale = exportLocale(req, query);
    const localized = localizeRows(locale, keys, rows, TESTCASE_EXPORT_VALUE_FIELDS, keys.slice(TESTCASE_EXPORT_BASE_HEADERS.length));
    await sendWorkbook(res, "testcases.xlsx", exportSheetName(locale, "Test Cases"), localized.rows, localized.headers);
  }

  @Get("/api/projects/:projectId/testcases/export/pdf")
  async exportPdf(
    @Req() req: AuthenticatedRequest,
    @Param("projectId") projectId: string,
    @Query() query: Record<string, any>,
    @Res() res: Response
  ) {
    const file = await this.testcases.exportTestCasesPdf(req.userId, projectId, query);
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `attachment; filename="${file.fileName}"`);
    return res.send(file.buffer);
  }

  @Get("/api/projects/:projectId/testcases/import/template")
  async template(
    @Req() req: AuthenticatedRequest,
    @Param("projectId") projectId: string,
    @Query("format") format: string | undefined,
    @Query("lang") lang: string | undefined,
    @Res() res: Response
  ) {
    // The payload is a constant, but the route is project-scoped and only ever linked to from a
    // signed-in screen. Authorizing it keeps it consistent with every other route under
    // /api/projects/:id — it was the one that answered with no session, and that served the same
    // 200 for a project id that doesn't exist.
    await this.legacy.requireProjectAccess(req.userId, projectId);
    // Every mandatory (and every other active) custom field must show up here: skipping one gives
    // the user nothing to fill in for it, so the importer's own required-field check then rejects
    // every row — see LegacyController.template()'s history for the incident this fixes.
    const definitions = await this.customFields.listActiveDefinitionsForColumns(req.userId, projectId);
    const row: Record<string, string> = {
      title: "Example login test",
      description: "Verify a valid user can sign in.",
      preconditions: "User account exists.",
      postconditions: "User lands on the dashboard with an active session.",
      // "action => expected result" per step, separated by " | " — the expected result after
      // "=>" is optional but importing it this way carries it into each step's Expected Result.
      steps: "Open login page => Login form is displayed | Enter valid credentials => Fields accept the input | Submit the form => User is redirected to the dashboard",
      // The Map Columns screen also offers a plain Action/Expected Result pair for a file with one
      // step per row instead of the "=>"/"|" DSL above (see ImportTestCasesModal.tsx's handleImport).
      // Populated here so those two fields auto-map instead of showing "-- Skip --" out of the box;
      // mirrors the DSL's first step so both examples agree. Steps stays mapped in this same file, so
      // on import it still wins over these two exactly as it always has — this pair only matters once
      // Steps itself is left unmapped.
      action: "Open login page",
      expectedResult: "Login form is displayed",
      testData: "user@example.com",
      priority: "P2",
      severity: "Medium",
      type: "Functional",
      status: "Draft",
      suite: "Authentication",
      component: "Login",
      // Same shape the field itself validates: plain minutes or an "Xh Ym" form — see
      // normalizeEstimatedDuration in legacy.service.ts.
      estimatedDuration: "10m",
      automationStatus: "Not Automated",
      attachments: "Screenshot attached: successful-login.png"
    };
    const locale = exportLocale(req, { lang });
    // The worked example is our own copy, not user data, so a Russian template gets a Russian one.
    // The step DSL's "=>" and " | " separators and the "10m" duration are syntax, not prose.
    if (locale === "ru") {
      Object.assign(row, {
        title: "Пример теста входа",
        description: "Проверить, что пользователь с верными данными может войти.",
        preconditions: "Учётная запись пользователя существует.",
        postconditions: "Пользователь попадает на панель управления с активной сессией.",
        steps:
          "Открыть страницу входа => Отображается форма входа | Ввести верные учётные данные => Поля принимают ввод | Отправить форму => Пользователь перенаправлен на панель управления",
        action: "Открыть страницу входа",
        expectedResult: "Отображается форма входа",
        suite: "Аутентификация",
        component: "Вход",
        attachments: "Приложен снимок экрана: successful-login.png"
      });
    }
    const baseKeys = Object.keys(row);
    const keys = [...baseKeys];
    for (const definition of definitions) {
      const column = this.sampleColumnName(definition, locale, baseKeys);
      row[column] = this.sampleCustomFieldValue(definition);
      keys.push(column);
    }
    const localized = localizeRows(locale, keys, [row], TESTCASE_EXPORT_VALUE_FIELDS, keys.slice(baseKeys.length));
    if (format === "xlsx") {
      await sendWorkbook(res, "testcase-import-template.xlsx", exportSheetName(locale, "Test Cases"), localized.rows, localized.headers);
      return;
    }
    sendCsv(res, locale, "testcase-import-template.csv", localized.headers, localized.rows);
  }

  /*
   * The import itself is POST .../testcases/import, declared next to the other bulk test case routes
   * above. It reads its body: an earlier pair of stubs here ignored theirs and hard-returned
   * {imported: 0} to any caller, signed in or not, so anything trusting them imported nothing and was
   * told it worked.
   *
   * The browser still parses the workbook and maps the columns
   * (Testpilot-Frontend/components/ImportTestCasesModal.tsx) — only the commit is server-side. It used to
   * POST one createTestCase per row, which is what made a large file take minutes.
   *
   * There is still no .../import/preview: the preview is built from the parsed workbook in the
   * browser and never needed a round trip.
   */

}
