import { McpService } from "./mcp.service";
import { RpcCode } from "./mcp.types";
import type { ApiTokenContext } from "../common/request.types";

const PROJECT = "2b23dfb3-d1c7-4991-83d7-55082228ed91";

function makePrincipal(scopes: Array<"read" | "write">): ApiTokenContext {
  return {
    tokenId: "tok-1",
    projectId: PROJECT,
    userId: "user-1",
    scopes
  };
}

describe("Extended MCP tool groups", () => {
  it("exposes all 27 new tools across the 8 groups in tools/list", async () => {
    const svc = new McpService({} as never, { query: jest.fn().mockResolvedValue({ rows: [] }) } as never);
    const res = await svc.handleRequest(
      { jsonrpc: "2.0", id: 1, method: "tools/list", params: {} },
      makePrincipal(["read"]),
      PROJECT
    );
    expect("result" in res).toBe(true);
    if (!("result" in res)) return;
    const names = (res.result as { tools: Array<{ name: string }> }).tools.map((t) => t.name);
    for (const expected of [
      "list_plans",
      "get_plan",
      "create_plan",
      "update_plan",
      "list_requirements",
      "create_requirement",
      "update_requirement",
      "get_testcase_script",
      "save_testcase_script",
      "run_testcase_script",
      "get_script_run_status",
      "list_custom_fields",
      "list_custom_tags",
      "get_project_summary",
      "get_reports_overview",
      "get_qa_assessment",
      "get_release_readiness",
      "get_document_checklist",
      "get_weekly_auto_metrics",
      "list_weekly_entries",
      "create_weekly_entry",
      "list_data_validation_suites",
      "list_data_validation_runs",
      "get_data_validation_diff",
      "list_performance_tests",
      "run_performance_test",
      "get_performance_run_summary"
    ]) {
      expect(names).toContain(expected);
    }
  });

  it("denies write tools from new groups when token only has read scope", async () => {
    const svc = new McpService({} as never, { query: jest.fn().mockResolvedValue({ rows: [] }) } as never);
    for (const toolName of [
      "create_plan",
      "create_requirement",
      "save_testcase_script",
      "run_testcase_script",
      "create_weekly_entry",
      "run_performance_test"
    ]) {
      const res = await svc.handleRequest(
        { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: toolName, arguments: {} } },
        makePrincipal(["read"]),
        PROJECT
      );
      expect("error" in res).toBe(true);
      if ("error" in res) {
        expect(res.error.code).toBe(RpcCode.ScopeDenied);
      }
    }
  });

  it("delegates read and write tools to their respective domain services", async () => {
    const legacy = {
      listPlansForUser: jest.fn().mockResolvedValue([{ id: "plan-1", name: "Regression" }]),
      createManualRequirement: jest.fn().mockResolvedValue({ id: "req-1", title: "Login" })
    };
    const db = {
      query: jest.fn().mockResolvedValue({ rows: [{ id: "actor-1" }] })
    };
    const scriptRunner = {
      getScript: jest.fn().mockResolvedValue({ script: null, versions: [], recentRuns: [] })
    };
    const customFields = {
      listDefinitions: jest.fn().mockResolvedValue([{ id: "cf-1", name: "Browser" }])
    };
    const customTags = {
      listTags: jest.fn().mockResolvedValue([{ id: "tag-1", name: "smoke" }])
    };
    const reports = {
      projectDashboardSummary: jest.fn().mockResolvedValue({ totalTestCases: 12 })
    };
    const documentWorkflow = {
      getQaAssessment: jest.fn().mockResolvedValue({ data: {} })
    };
    const weeklyReport = {
      listEntries: jest.fn().mockResolvedValue({ list: [] })
    };
    const dataValidation = {
      listSuites: jest.fn().mockResolvedValue({ suites: [] })
    };
    const performanceTests = {
      listTests: jest.fn().mockResolvedValue({ list: [] })
    };

    const svc = new McpService(
      legacy as never,
      db as never,
      documentWorkflow as never,
      reports as never,
      weeklyReport as never,
      scriptRunner as never,
      customFields as never,
      customTags as never,
      dataValidation as never,
      performanceTests as never
    );

    const calls: Array<[string, Record<string, unknown>, jest.Mock]> = [
      ["list_plans", {}, legacy.listPlansForUser],
      ["create_requirement", { title: "Login" }, legacy.createManualRequirement],
      ["get_testcase_script", { testcaseId: "tc-1" }, scriptRunner.getScript],
      ["list_custom_fields", { status: "active" }, customFields.listDefinitions],
      ["list_custom_tags", {}, customTags.listTags],
      ["get_project_summary", {}, reports.projectDashboardSummary],
      ["get_qa_assessment", {}, documentWorkflow.getQaAssessment],
      ["list_weekly_entries", {}, weeklyReport.listEntries],
      ["list_data_validation_suites", {}, dataValidation.listSuites],
      ["list_performance_tests", {}, performanceTests.listTests]
    ];

    for (const [name, args, spy] of calls) {
      const res = await svc.handleRequest(
        { jsonrpc: "2.0", id: name, method: "tools/call", params: { name, arguments: args } },
        makePrincipal(["read", "write"]),
        PROJECT
      );
      expect("result" in res).toBe(true);
      expect(spy).toHaveBeenCalledTimes(1);
    }
  });
});
