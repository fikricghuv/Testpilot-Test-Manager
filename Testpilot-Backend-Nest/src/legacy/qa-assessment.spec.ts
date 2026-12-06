import { BadRequestException, ForbiddenException } from "@nestjs/common";
import { DocumentWorkflowService } from "./document-workflow.service";

describe("DocumentWorkflowService — QA Assessment", () => {
  const PROJECT_ID = "11111111-1111-4111-8111-111111111111";
  const USER_ID = "22222222-2222-4222-8222-222222222222";

  function buildService(role = "qa_engineer") {
    const query = jest.fn(async (sql: string) => {
      if (sql.includes("SELECT data FROM project_qa_assessments")) {
        return { rows: [{ data: { qaLeadReviewer: "Old Lead", finalRiskLevel: "Low" } }] };
      }
      if (sql.includes("INSERT INTO project_qa_assessments")) {
        return {
          rows: [
            {
              data: { qaLeadReviewer: "Khairunnisa Kirana A.B", finalRiskLevel: "Medium" },
              updated_at: "2026-12-06T12:00:00.000Z"
            }
          ]
        };
      }
      if (sql.includes("FROM document_signature_workflows")) {
        return { rows: [{ id: "wf-1", status: "completed" }] };
      }
      return { rows: [] };
    });
    const db = {
      query,
      transaction: jest.fn(async (fn: (client: { query: jest.Mock }) => Promise<unknown>) => fn({ query }))
    };
    const legacy = {
      requireProjectAccess: jest.fn().mockResolvedValue({
        id: PROJECT_ID,
        caller_role: role
      }),
      normalizeRole: jest.fn((r: string) => r),
      logProjectActivity: jest.fn()
    };

    const service = new DocumentWorkflowService(db as never, legacy as never);
    return { service, db, legacy };
  }

  it("blocks viewer role from saving QA Assessment (403 Forbidden)", async () => {
    const { service } = buildService("viewer");
    await expect(
      service.saveQaAssessment(PROJECT_ID, USER_ID, {
        data: { qaLeadReviewer: "Test Lead" }
      })
    ).rejects.toThrow(ForbiddenException);
  });

  it("rejects oversized QA Assessment payloads", async () => {
    const { service } = buildService("qa_engineer");
    await expect(
      service.saveQaAssessment(PROJECT_ID, USER_ID, {
        data: { notesReason: "x".repeat(70_000) }
      })
    ).rejects.toThrow(BadRequestException);
  });

  it("saves QA Assessment and resets completed signature workflow when content changes", async () => {
    const { service, db, legacy } = buildService("qa_engineer");
    const res = await service.saveQaAssessment(PROJECT_ID, USER_ID, {
      data: {
        qaLeadReviewer: "Khairunnisa Kirana A.B",
        picQa: "Budi Santoso",
        finalRiskLevel: "Medium"
      }
    });

    expect(res.data).toEqual(
      expect.objectContaining({ qaLeadReviewer: "Khairunnisa Kirana A.B" })
    );
    expect(legacy.logProjectActivity).toHaveBeenCalledWith(
      PROJECT_ID,
      USER_ID,
      "updated",
      "qa_assessment",
      PROJECT_ID,
      "Budi Santoso",
      expect.any(Object)
    );
    const resetCall = db.query.mock.calls.find(([sql]: [string]) =>
      String(sql).includes("UPDATE document_signature_workflows")
    );
    expect(resetCall).toBeDefined();
  });

  it("does NOT reset completed signature workflow when only sign-off names or key order change", async () => {
    const { service, db } = buildService("qa_engineer");
    await service.saveQaAssessment(PROJECT_ID, USER_ID, {
      data: {
        finalRiskLevel: "Low",
        qaLeadReviewer: "Old Lead",
        makerName: "Pembuat Baru",
        approverName: "Khairunnisa Kirana AB",
        cityDateLabel: "Jakarta, Desember 2026"
      }
    });

    const resetCall = db.query.mock.calls.find(([sql]) =>
      String(sql).includes("UPDATE document_signature_workflows")
    );
    expect(resetCall).toBeUndefined();
  });
});
