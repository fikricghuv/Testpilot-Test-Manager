import { BadRequestException, ForbiddenException } from "@nestjs/common";
import { WeeklyReportService, WEEKLY_PODS } from "./weekly-report.service";

const WS_ID = "11111111-1111-4111-8111-111111111111";
const USER_A = "22222222-2222-4222-8222-222222222222";
const USER_B = "33333333-3333-4333-8333-333333333333";
const ENTRY_ID = "44444444-4444-4444-8444-444444444444";

type DbQueryMock = jest.Mock<Promise<{ rows: any[] }>, [string, unknown[]?]>;

function makeService(opts?: { role?: string; queryImpl?: DbQueryMock }) {
  const query: DbQueryMock = opts?.queryImpl ?? jest.fn<Promise<{ rows: any[] }>, [string, unknown[]?]>();
  const db = { query };
  const workspaceProjects = {
    workspace: jest.fn().mockResolvedValue({
      id: WS_ID,
      role: opts?.role ?? "qa_engineer",
    }),
  };
  const service = new WeeklyReportService(db as never, workspaceProjects as never);
  return { service, query, workspaceProjects };
}

describe("WeeklyReportService", () => {
  it("validates pod and projectName on createEntry and clamps progressPercent", async () => {
    const query: DbQueryMock = jest.fn(async (sql: string, _params?: unknown[]) => {
      if (sql.includes("FROM users")) {
        return { rows: [{ name: "Fikri", email: "fikri@example.com" }] };
      }
      if (sql.includes("INSERT INTO weekly_qa_entries")) {
        return {
          rows: [
            {
              id: ENTRY_ID,
              workspace_id: WS_ID,
              user_id: USER_A,
              qa_name: "Fikri",
              week_start: "2026-12-04",
              report_date: "2026-12-07",
              pod: "BRINSAPP",
              project_id: null,
              project_name: "Pengembangan Subrogasi - KPRS",
              task_summary: "Komite Development",
              test_cases_executed: 40,
              defect_critical: 0,
              defect_major: 0,
              defect_minor: 0,
              blocker_risk: "",
              progress_percent: 100,
              needs_escalation: false,
              notes: "",
              next_week_plan: "Deployment test",
              created_at: new Date().toISOString(),
              updated_at: new Date().toISOString(),
            },
          ],
        };
      }
      return { rows: [] };
    });

    const { service } = makeService({ queryImpl: query });

    await expect(
      service.createEntry(USER_A, { weekStart: "2026-12-04", pod: "UNKNOWN_POD", projectName: "Test" })
    ).rejects.toThrow(BadRequestException);

    await expect(
      service.createEntry(USER_A, { weekStart: "2026-12-04", pod: "DATA", projectName: "   " })
    ).rejects.toThrow(BadRequestException);

    await expect(
      service.createEntry(USER_A, { weekStart: "2026-12-04", reportDate: "2026-12-15", pod: "DATA", projectName: "Test" })
    ).rejects.toThrow(BadRequestException);

    await expect(
      service.createEntry(USER_A, { weekStart: "2026-12-04", reportDate: "2026-12-03", pod: "DATA", projectName: "Test" })
    ).rejects.toThrow(BadRequestException);

    const created = await service.createEntry(USER_A, {
      weekStart: "2026-12-04",
      reportDate: "2026-12-07",
      pod: "brinsapp",
      projectName: "Pengembangan Subrogasi - KPRS",
      taskSummary: "Komite Development",
      testCasesExecuted: 40,
      progressPercent: 150,
      nextWeekPlan: "Deployment test",
    });

    expect(created.pod).toBe("BRINSAPP");
    expect(created.qaName).toBe("Fikri");
    expect(created.reportDate).toBe("2026-12-07");
    const insertArgs = query.mock.calls.find((c) => String(c[0]).includes("INSERT INTO weekly_qa_entries"))?.[1] ?? [];
    expect(insertArgs[14]).toBe(100); // clamped progressPercent
  });

  it("enforces ownership on updateEntry and deleteEntry for qa_engineer, allows lead/owner", async () => {
    const query: DbQueryMock = jest.fn(async (sql: string, _params?: unknown[]) => {
      if (sql.includes("SELECT * FROM weekly_qa_entries WHERE id =") || sql.includes("SELECT id, user_id FROM weekly_qa_entries")) {
        return { rows: [{ id: ENTRY_ID, user_id: USER_A, project_id: null, week_start: "2026-12-04" }] };
      }
      if (sql.includes("UPDATE weekly_qa_entries")) {
        return {
          rows: [
            {
              id: ENTRY_ID,
              workspace_id: WS_ID,
              user_id: USER_A,
              qa_name: "Fikri",
              week_start: "2026-12-04",
              pod: "DATA",
              project_id: null,
              project_name: "Risk Alert",
              task_summary: "Updated",
              test_cases_executed: 10,
              defect_critical: 0,
              defect_major: 0,
              defect_minor: 0,
              blocker_risk: "",
              progress_percent: 95,
              needs_escalation: false,
              notes: "",
              next_week_plan: "",
              created_at: "",
              updated_at: "",
            },
          ],
        };
      }
      return { rows: [] };
    });

    const { service: memberService } = makeService({ role: "qa_engineer", queryImpl: query });
    await expect(
      memberService.updateEntry(USER_B, ENTRY_ID, { taskSummary: "Hijack" })
    ).rejects.toThrow(ForbiddenException);

    await expect(memberService.deleteEntry(USER_B, ENTRY_ID)).rejects.toThrow(ForbiddenException);

    const { service: ownerService } = makeService({ role: "owner", queryImpl: query });
    const updated = await ownerService.updateEntry(USER_B, ENTRY_ID, { taskSummary: "Updated" });
    expect(updated.taskSummary).toBe("Updated");

    const deleted = await ownerService.deleteEntry(USER_B, ENTRY_ID);
    expect(deleted).toEqual({ deleted: true, id: ENTRY_ID });
  });

  it("aggregates activeMembers, testCases, defects, and nextWeekPlan in syncPodSummaryFromEntries", async () => {
    const query: DbQueryMock = jest.fn(async (sql: string, _params?: unknown[]) => {
      if (sql.includes("FROM weekly_qa_entries")) {
        return {
          rows: [
            {
              qa_name: "Noval",
              project_name: "Risk Alert - Lumina",
              task_summary: "Komite deploy",
              test_cases_executed: 50,
              defect_critical: 0,
              defect_major: 1,
              defect_minor: 2,
              next_week_plan: "Deploy Test",
            },
            {
              qa_name: "Hanif",
              project_name: "Migrasi Data",
              task_summary: "Regression",
              test_cases_executed: 33,
              defect_critical: 0,
              defect_major: 0,
              defect_minor: 1,
              next_week_plan: "Sudah deployment",
            },
          ],
        };
      }
      if (sql.includes("SELECT * FROM weekly_pod_summaries")) {
        return { rows: [] };
      }
      if (sql.includes("INSERT INTO weekly_pod_summaries")) {
        const args = query.mock.calls.at(-1)?.[1] ?? [];
        return {
          rows: [
            {
              id: "55555555-5555-4555-8555-555555555555",
              workspace_id: WS_ID,
              week_start: "2026-12-04",
              pod: "DATA",
              pic_user_id: null,
              pic_name: args[4],
              active_members: args[5],
              total_test_cases: args[6],
              defect_critical: args[7],
              defect_major: args[8],
              defect_minor: args[9],
              rag_status: args[10],
              main_risk_highlight: args[11],
              needs_lead_decision: args[12],
              next_week_plan: args[13],
              updated_at: new Date().toISOString(),
            },
          ],
        };
      }
      return { rows: [] };
    });

    const { service } = makeService({ queryImpl: query });
    const synced = await service.syncPodSummaryFromEntries(USER_A, "DATA", { weekStart: "2026-12-04" });

    expect(synced.pod).toBe("DATA");
    expect(synced.activeMembers).toBe("- Noval\n- Hanif");
    expect(synced.totalTestCases).toBe(83);
    expect(synced.defectCritical).toBe(0);
    expect(synced.defectMajor).toBe(1);
    expect(synced.defectMinor).toBe(3);
    expect(synced.nextWeekPlan).toBe("1. Risk Alert - Lumina -> Deploy Test\n2. Migrasi Data -> Sudah deployment");
  });

  it("lists all 4 PODs and exports Excel columns for both entries and pod tabs", async () => {
    const query: DbQueryMock = jest.fn(async (sql: string, _params?: unknown[]) => {
      if (sql.includes("FROM weekly_qa_entries") && sql.includes("ORDER BY week_start DESC")) {
        return {
          rows: [
            {
              id: ENTRY_ID,
              workspace_id: WS_ID,
              user_id: USER_A,
              qa_name: "Fikri",
              week_start: "2026-12-04",
              pod: "BRINSAPP",
              project_id: null,
              project_name: "Adhoc - Perubahan Fee base AKUA",
              task_summary: "Deployment test",
              test_cases_executed: 40,
              defect_critical: 0,
              defect_major: 0,
              defect_minor: 0,
              blocker_risk: "",
              progress_percent: 100,
              needs_escalation: false,
              notes: "",
              next_week_plan: "",
              created_at: "",
              updated_at: "",
            },
          ],
        };
      }
      return { rows: [] };
    });

    const { service } = makeService({ queryImpl: query });

    const podList = await service.listPodSummaries(USER_A, { weekStart: "2026-12-04" });
    expect(podList.summaries.map((s) => s.pod)).toEqual([...WEEKLY_PODS]);

    const entriesXlsx = await service.exportExcelData(USER_A, { weekStart: "2026-12-04", tab: "entries" });
    expect(entriesXlsx.headers).toContain("Nama QA");
    expect(entriesXlsx.headers).toContain("Test Case Dijalankan");
    expect(entriesXlsx.rows).toHaveLength(1);
    expect((entriesXlsx.rows[0] as Record<string, unknown>)["Progress vs Timeline (%)"]).toBe("100%");

    const podXlsx = await service.exportExcelData(USER_A, { weekStart: "2026-12-04", tab: "pod" });
    expect(podXlsx.headers).toContain("Status (RAG)");
    expect(podXlsx.rows).toHaveLength(4);
  });

  it("syncs Dept Head POD item from POD summary & QA entries and exports dept_head Excel", async () => {
    const query: DbQueryMock = jest.fn(async (sql: string, _params?: unknown[]) => {
      if (sql.includes("FROM weekly_pod_summaries") && sql.includes("LIMIT 1")) {
        return {
          rows: [
            {
              pod: "BRINESIA",
              rag_status: "Hijau",
              main_risk_highlight: "MCOC persiapan UAT internal.",
              needs_lead_decision: false,
              next_week_plan: "Lanjut UAT RAS dan PNM ULaMM Monitoring.",
            },
          ],
        };
      }
      if (sql.includes("FROM weekly_qa_entries")) {
        return {
          rows: [
            {
              project_name: "RAS",
              blocker_risk: "Status penutupan defect perlu dipastikan.",
              defect_critical: 6,
              defect_major: 5,
              defect_minor: 22,
              next_week_plan: "Konfirmasi status defect RAS",
            },
          ],
        };
      }
      if (sql.includes("FROM weekly_dept_head_pod_items") && sql.includes("LIMIT 1")) {
        return { rows: [] };
      }
      if (sql.includes("INSERT INTO weekly_dept_head_pod_items")) {
        const args = query.mock.calls.at(-1)?.[1] ?? [];
        return {
          rows: [
            {
              id: "66666666-6666-4666-8666-666666666666",
              workspace_id: WS_ID,
              week_start: "2026-12-04",
              pod: "BRINESIA",
              rag_status: args[3],
              highlight_main_issue: args[4],
              resource_issue: args[5],
              dept_head_decision: args[6],
              follow_up: args[7],
              updated_at: new Date().toISOString(),
            },
          ],
        };
      }
      if (sql.includes("FROM weekly_dept_head_pod_items")) {
        return {
          rows: [
            {
              id: "66666666-6666-4666-8666-666666666666",
              pod: "BRINESIA",
              rag_status: "Hijau",
              highlight_main_issue: "RAS dalam pengujian",
              resource_issue: "-",
              dept_head_decision: "Monitoring kesiapan UAT",
              follow_up: "Lanjut UAT RAS",
            },
          ],
        };
      }
      if (sql.includes("FROM weekly_dept_head_strategic")) {
        return {
          rows: [
            {
              id: "77777777-7777-4777-8777-777777777777",
              top_cross_pod_risks: "Brinesia: defect RAS 6 Critical",
              resource_hiring_needs: "Dibutuhkan resource tambahan",
              pending_go_no_go: "Tidak ada",
              other_notes: "",
            },
          ],
        };
      }
      return { rows: [] };
    });

    const { service } = makeService({ role: "owner", queryImpl: query });
    const synced = await service.syncDeptHeadPodFromSummary(USER_A, "BRINESIA", { weekStart: "2026-12-04" });

    expect(synced.pod).toBe("BRINESIA");
    expect(synced.highlightMainIssue).toContain("MCOC persiapan UAT internal.");
    expect(synced.highlightMainIssue).toContain("RAS (6 Critical, 5 Major, 22 Minor)");
    expect(synced.followUp).toBe("Lanjut UAT RAS dan PNM ULaMM Monitoring.");

    const dhXlsx = await service.exportExcelData(USER_A, { weekStart: "2026-12-04", tab: "dept_head" });
    expect(dhXlsx.headers).toContain("Keputusan yang Dibutuhkan Dept Head");
    expect(dhXlsx.rows.length).toBeGreaterThanOrEqual(9); // 4 PODs + blank + header + 4 strategic rows
  });
});
