import { McpError, RpcCode, type McpTool, type McpToolContext } from "./mcp.types";
import { requireProjectOwnedRow, requireString } from "./mcp.tools";

function requireService<T>(svc: T | undefined, name: string): T {
  if (!svc) {
    throw new McpError(RpcCode.InternalError, `${name} is not available in this MCP server context`);
  }
  return svc;
}

/**
 * Extended MCP tools covering Test Plans, Manual Requirements, Playwright Script Runner,
 * Custom Fields/Tags, Project Reports, QA Governance, Weekly Reports, Data Validation,
 * and Performance Tests.
 */
export function buildExtendedMcpTools(): McpTool[] {
  return [
    // ------------------------------------------------------------------ Test Plans
    {
      name: "list_plans",
      description: "List all test plans in the token's project.",
      requiredScope: "read",
      inputSchema: {
        type: "object",
        properties: {},
        additionalProperties: false
      },
      handler: async (_args, ctx) => {
        const list = await ctx.legacy.listPlansForUser(ctx.userId, ctx.projectId);
        return { plans: list };
      }
    },
    {
      name: "get_plan",
      description: "Get one test plan by id, including its linked cycles/progress and QA plan metadata.",
      requiredScope: "read",
      inputSchema: {
        type: "object",
        properties: {
          planId: { type: "string" }
        },
        required: ["planId"],
        additionalProperties: false
      },
      handler: async (args, ctx) => {
        const planId = requireString(args, "planId");
        await requireProjectOwnedRow(ctx, "plans", planId, "Test plan");
        return ctx.legacy.getPlan(ctx.userId, planId);
      }
    },
    {
      name: "create_plan",
      description: "Create a new test plan in the token's project. Required: name.",
      requiredScope: "write",
      inputSchema: {
        type: "object",
        properties: {
          name: { type: "string" },
          description: { type: "string" },
          targetRelease: { type: "string" },
          startDate: { type: "string", description: "YYYY-MM-DD" },
          dueDate: { type: "string", description: "YYYY-MM-DD" }
        },
        required: ["name"],
        additionalProperties: false
      },
      handler: async (args, ctx) => {
        requireString(args, "name");
        return ctx.legacy.createPlan(ctx.userId, ctx.projectId, args);
      }
    },
    {
      name: "update_plan",
      description: "Update an existing test plan's name, description, targetRelease, startDate, or dueDate.",
      requiredScope: "write",
      inputSchema: {
        type: "object",
        properties: {
          planId: { type: "string" },
          name: { type: "string" },
          description: { type: "string" },
          targetRelease: { type: "string" },
          startDate: { type: "string" },
          dueDate: { type: "string" }
        },
        required: ["planId"],
        additionalProperties: false
      },
      handler: async (args, ctx) => {
        const planId = requireString(args, "planId");
        await requireProjectOwnedRow(ctx, "plans", planId, "Test plan");
        return ctx.legacy.updatePlan(ctx.userId, planId, args);
      }
    },

    // ------------------------------------------------------------------ Manual Requirements
    {
      name: "list_requirements",
      description: "List manual requirements in the token's project. Optional filters: search, status, priority.",
      requiredScope: "read",
      inputSchema: {
        type: "object",
        properties: {
          search: { type: "string" },
          status: { type: "string" },
          priority: { type: "string" }
        },
        additionalProperties: false
      },
      handler: async (args, ctx) => {
        return ctx.legacy.listManualRequirements(ctx.projectId, ctx.userId, args);
      }
    },
    {
      name: "create_requirement",
      description: "Create a manual requirement in the token's project. Required: title.",
      requiredScope: "write",
      inputSchema: {
        type: "object",
        properties: {
          reqKey: { type: "string" },
          module: { type: "string" },
          title: { type: "string" },
          description: { type: "string" },
          sourceDoc: { type: "string" },
          priority: { type: "string", enum: ["P0", "P1", "P2", "P3"] },
          status: { type: "string", enum: ["Draft", "Approved", "In Progress", "Covered", "Deprecated"] }
        },
        required: ["title"],
        additionalProperties: false
      },
      handler: async (args, ctx) => {
        requireString(args, "title");
        return ctx.legacy.createManualRequirement(ctx.projectId, ctx.userId, args);
      }
    },
    {
      name: "update_requirement",
      description: "Update a manual requirement in the token's project. Required: requirementId.",
      requiredScope: "write",
      inputSchema: {
        type: "object",
        properties: {
          requirementId: { type: "string" },
          reqKey: { type: "string" },
          module: { type: "string" },
          title: { type: "string" },
          description: { type: "string" },
          sourceDoc: { type: "string" },
          priority: { type: "string", enum: ["P0", "P1", "P2", "P3"] },
          status: { type: "string", enum: ["Draft", "Approved", "In Progress", "Covered", "Deprecated"] }
        },
        required: ["requirementId"],
        additionalProperties: false
      },
      handler: async (args, ctx) => {
        const requirementId = requireString(args, "requirementId");
        return ctx.legacy.updateManualRequirement(ctx.projectId, requirementId, ctx.userId, args);
      }
    },

    // ------------------------------------------------------------------ Automation Script Runner
    {
      name: "get_testcase_script",
      description: "Get the Playwright automation script, version history, and recent runs for a test case.",
      requiredScope: "read",
      inputSchema: {
        type: "object",
        properties: {
          testcaseId: { type: "string" }
        },
        required: ["testcaseId"],
        additionalProperties: false
      },
      handler: async (args, ctx) => {
        const testcaseId = requireString(args, "testcaseId");
        const svc = requireService(ctx.scriptRunner, "ScriptRunnerService");
        return svc.getScript(ctx.userId, ctx.projectId, testcaseId);
      }
    },
    {
      name: "save_testcase_script",
      description: "Create or update the Playwright script for a test case. Required: testcaseId, scriptContent.",
      requiredScope: "write",
      inputSchema: {
        type: "object",
        properties: {
          testcaseId: { type: "string" },
          scriptContent: { type: "string" },
          framework: { type: "string", enum: ["playwright-ts"] },
          targetUrl: { type: "string" },
          notes: { type: "string" }
        },
        required: ["testcaseId", "scriptContent"],
        additionalProperties: false
      },
      handler: async (args, ctx) => {
        const testcaseId = requireString(args, "testcaseId");
        const scriptContent = requireString(args, "scriptContent");
        const svc = requireService(ctx.scriptRunner, "ScriptRunnerService");
        return svc.upsertScript(ctx.userId, ctx.projectId, testcaseId, {
          scriptContent,
          framework: args.framework === "playwright-ts" ? "playwright-ts" : undefined,
          targetUrl: typeof args.targetUrl === "string" ? args.targetUrl : undefined,
          notes: typeof args.notes === "string" ? args.notes : undefined
        });
      }
    },
    {
      name: "run_testcase_script",
      description: "Trigger an automated Playwright script run for a test case.",
      requiredScope: "write",
      inputSchema: {
        type: "object",
        properties: {
          testcaseId: { type: "string" },
          targetUrl: { type: "string" },
          browser: { type: "string", enum: ["chromium", "firefox", "webkit"] },
          retries: { type: "integer" }
        },
        required: ["testcaseId"],
        additionalProperties: false
      },
      handler: async (args, ctx) => {
        const testcaseId = requireString(args, "testcaseId");
        const svc = requireService(ctx.scriptRunner, "ScriptRunnerService");
        return svc.triggerRun(ctx.userId, ctx.projectId, testcaseId, {
          targetUrl: typeof args.targetUrl === "string" ? args.targetUrl : undefined,
          browser:
            args.browser === "chromium" || args.browser === "firefox" || args.browser === "webkit"
              ? args.browser
              : undefined,
          retries: typeof args.retries === "number" ? args.retries : undefined
        });
      }
    },
    {
      name: "get_script_run_status",
      description: "Get the status, stdout/stderr logs, and error details of a test case script run.",
      requiredScope: "read",
      inputSchema: {
        type: "object",
        properties: {
          testcaseId: { type: "string" },
          runId: { type: "string" }
        },
        required: ["testcaseId", "runId"],
        additionalProperties: false
      },
      handler: async (args, ctx) => {
        const testcaseId = requireString(args, "testcaseId");
        const runId = requireString(args, "runId");
        const svc = requireService(ctx.scriptRunner, "ScriptRunnerService");
        return svc.getRun(ctx.userId, ctx.projectId, testcaseId, runId);
      }
    },

    // ------------------------------------------------------------------ Custom Fields & Tags
    {
      name: "list_custom_fields",
      description: "List custom field definitions configured for the token's project.",
      requiredScope: "read",
      inputSchema: {
        type: "object",
        properties: {
          status: { type: "string", enum: ["active", "archived"] }
        },
        additionalProperties: false
      },
      handler: async (args, ctx) => {
        const svc = requireService(ctx.customFields, "CustomFieldsService");
        const statuses: Array<"active" | "archived"> | undefined =
          args.status === "active" || args.status === "archived" ? [args.status] : undefined;
        const fields = await svc.listDefinitions(ctx.userId, ctx.projectId, statuses);
        return { fields };
      }
    },
    {
      name: "list_custom_tags",
      description: "List custom tags configured for the token's project.",
      requiredScope: "read",
      inputSchema: {
        type: "object",
        properties: {},
        additionalProperties: false
      },
      handler: async (_args, ctx) => {
        const svc = requireService(ctx.customTags, "CustomTagsService");
        const tags = await svc.listTags(ctx.userId, ctx.projectId);
        return { tags };
      }
    },

    // ------------------------------------------------------------------ Project Summary & Reports
    {
      name: "get_project_summary",
      description: "Get the project dashboard summary (test cases, pass rate, active runs, open bugs).",
      requiredScope: "read",
      inputSchema: {
        type: "object",
        properties: {},
        additionalProperties: false
      },
      handler: async (_args, ctx) => {
        const svc = requireService(ctx.reports, "ReportsService");
        return svc.projectDashboardSummary(ctx.userId, ctx.projectId);
      }
    },
    {
      name: "get_reports_overview",
      description: "Get the project reports overview (KPIs, execution breakdown, bug stats, coverage).",
      requiredScope: "read",
      inputSchema: {
        type: "object",
        properties: {},
        additionalProperties: false
      },
      handler: async (_args, ctx) => {
        const svc = requireService(ctx.reports, "ReportsService");
        return svc.reportsOverviewForUser(ctx.userId, ctx.projectId);
      }
    },

    // ------------------------------------------------------------------ QA Governance
    {
      name: "get_qa_assessment",
      description: "Get the QA Assessment (Dev -> QA handover) form data and signature workflow for the project.",
      requiredScope: "read",
      inputSchema: {
        type: "object",
        properties: {},
        additionalProperties: false
      },
      handler: async (_args, ctx) => {
        const svc = requireService(ctx.documentWorkflow, "DocumentWorkflowService");
        return svc.getQaAssessment(ctx.projectId, ctx.userId);
      }
    },
    {
      name: "get_release_readiness",
      description: "Get the Release Readiness checklist, defect summary, and sign-off status for the project.",
      requiredScope: "read",
      inputSchema: {
        type: "object",
        properties: {},
        additionalProperties: false
      },
      handler: async (_args, ctx) => {
        const svc = requireService(ctx.documentWorkflow, "DocumentWorkflowService");
        return svc.getReleaseReadiness(ctx.projectId, ctx.userId);
      }
    },
    {
      name: "get_document_checklist",
      description: "Get the QA Document Checklist and readiness summary for the project.",
      requiredScope: "read",
      inputSchema: {
        type: "object",
        properties: {},
        additionalProperties: false
      },
      handler: async (_args, ctx) => {
        const svc = requireService(ctx.documentWorkflow, "DocumentWorkflowService");
        return svc.listDocumentChecklist(ctx.projectId, ctx.userId);
      }
    },

    // ------------------------------------------------------------------ Weekly Report
    {
      name: "get_weekly_auto_metrics",
      description: "Compute automatic weekly QA metrics (executed test cases, defects) for a weekStart (YYYY-MM-DD).",
      requiredScope: "read",
      inputSchema: {
        type: "object",
        properties: {
          weekStart: { type: "string", description: "YYYY-MM-DD" },
          projectId: { type: "string" }
        },
        additionalProperties: false
      },
      handler: async (args, ctx) => {
        const svc = requireService(ctx.weeklyReport, "WeeklyReportService");
        return svc.getAutoMetrics(ctx.userId, {
          weekStart: typeof args.weekStart === "string" ? args.weekStart : undefined,
          projectId: typeof args.projectId === "string" ? args.projectId : ctx.projectId
        });
      }
    },
    {
      name: "list_weekly_entries",
      description: "List weekly QA report entries. Optional filters: weekStart (YYYY-MM-DD), pod, projectId.",
      requiredScope: "read",
      inputSchema: {
        type: "object",
        properties: {
          weekStart: { type: "string" },
          pod: { type: "string" },
          projectId: { type: "string" }
        },
        additionalProperties: false
      },
      handler: async (args, ctx) => {
        const svc = requireService(ctx.weeklyReport, "WeeklyReportService");
        return svc.listEntries(ctx.userId, {
          weekStart: typeof args.weekStart === "string" ? args.weekStart : undefined,
          pod: typeof args.pod === "string" ? args.pod : undefined,
          projectId: typeof args.projectId === "string" ? args.projectId : ctx.projectId
        });
      }
    },
    {
      name: "create_weekly_entry",
      description: "Create a weekly QA report entry. Required: projectName, weekStart (YYYY-MM-DD), reportDate (YYYY-MM-DD).",
      requiredScope: "write",
      inputSchema: {
        type: "object",
        properties: {
          qaName: { type: "string" },
          weekStart: { type: "string" },
          reportDate: { type: "string" },
          pod: { type: "string" },
          projectName: { type: "string" },
          taskSummary: { type: "string" },
          testCasesExecuted: { type: "integer" },
          defectCritical: { type: "integer" },
          defectMajor: { type: "integer" },
          defectMinor: { type: "integer" },
          blockerRisk: { type: "string" },
          progressPercent: { type: "integer" },
          needsEscalation: { type: "boolean" },
          notes: { type: "string" },
          nextWeekPlan: { type: "string" }
        },
        required: ["projectName", "weekStart", "reportDate"],
        additionalProperties: false
      },
      handler: async (args, ctx) => {
        requireString(args, "projectName");
        requireString(args, "weekStart");
        requireString(args, "reportDate");
        const svc = requireService(ctx.weeklyReport, "WeeklyReportService");
        return svc.createEntry(ctx.userId, { ...args, projectId: ctx.projectId });
      }
    },

    // ------------------------------------------------------------------ Data Validation & Performance Tests
    {
      name: "list_data_validation_suites",
      description: "List Data Validation suites in the token's project.",
      requiredScope: "read",
      inputSchema: {
        type: "object",
        properties: {},
        additionalProperties: false
      },
      handler: async (_args, ctx) => {
        const svc = requireService(ctx.dataValidation, "DataValidationService");
        return svc.listSuites(ctx.userId, ctx.projectId);
      }
    },
    {
      name: "list_data_validation_runs",
      description: "List comparison runs for a Data Validation suite. Required: suiteId.",
      requiredScope: "read",
      inputSchema: {
        type: "object",
        properties: {
          suiteId: { type: "string" },
          limit: { type: "integer" }
        },
        required: ["suiteId"],
        additionalProperties: false
      },
      handler: async (args, ctx) => {
        const suiteId = requireString(args, "suiteId");
        const svc = requireService(ctx.dataValidation, "DataValidationService");
        return svc.listSuiteRuns(
          ctx.userId,
          ctx.projectId,
          suiteId,
          typeof args.limit === "number" ? args.limit : undefined
        );
      }
    },
    {
      name: "get_data_validation_diff",
      description: "Get diff items from a Data Validation run. Required: runId. Optional: status, search, limit.",
      requiredScope: "read",
      inputSchema: {
        type: "object",
        properties: {
          runId: { type: "string" },
          status: { type: "string" },
          search: { type: "string" },
          limit: { type: "integer" }
        },
        required: ["runId"],
        additionalProperties: false
      },
      handler: async (args, ctx) => {
        const runId = requireString(args, "runId");
        const svc = requireService(ctx.dataValidation, "DataValidationService");
        return svc.listRunItems({
          userId: ctx.userId,
          projectId: ctx.projectId,
          runId,
          status: typeof args.status === "string" ? args.status : undefined,
          search: typeof args.search === "string" ? args.search : undefined,
          limit: typeof args.limit === "number" ? args.limit : 50
        });
      }
    },
    {
      name: "list_performance_tests",
      description: "List k6 performance test scenarios in the token's project.",
      requiredScope: "read",
      inputSchema: {
        type: "object",
        properties: {},
        additionalProperties: false
      },
      handler: async (_args, ctx) => {
        const svc = requireService(ctx.performanceTests, "PerformanceTestsService");
        return svc.listTests(ctx.userId, ctx.projectId);
      }
    },
    {
      name: "run_performance_test",
      description: "Trigger a k6 performance test run. Required: testId.",
      requiredScope: "write",
      inputSchema: {
        type: "object",
        properties: {
          testId: { type: "string" }
        },
        required: ["testId"],
        additionalProperties: false
      },
      handler: async (args, ctx) => {
        const testId = requireString(args, "testId");
        const svc = requireService(ctx.performanceTests, "PerformanceTestsService");
        return svc.triggerRun(ctx.userId, ctx.projectId, testId);
      }
    },
    {
      name: "get_performance_run_summary",
      description: "Get the status and metrics summary of a performance test run. Required: testId, runId.",
      requiredScope: "read",
      inputSchema: {
        type: "object",
        properties: {
          testId: { type: "string" },
          runId: { type: "string" }
        },
        required: ["testId", "runId"],
        additionalProperties: false
      },
      handler: async (args, ctx) => {
        const testId = requireString(args, "testId");
        const runId = requireString(args, "runId");
        const svc = requireService(ctx.performanceTests, "PerformanceTestsService");
        return svc.getRun(ctx.userId, ctx.projectId, testId, runId);
      }
    }
  ];
}
