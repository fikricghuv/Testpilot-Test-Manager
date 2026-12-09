import { DocumentWorkflowService } from "./document-workflow.service";

describe("DocumentWorkflowService — Signature Audit Logging", () => {
  const PROJECT_ID = "11111111-1111-4111-8111-111111111111";
  const USER_1 = "22222222-2222-4222-8222-222222222222";
  const USER_2 = "33333333-3333-4333-8333-333333333333";

  function buildService(opts?: { wfStatus?: string; stepAssignedTo?: string }) {
    const query = jest.fn(async (sql: string) => {
      if (sql.includes("SELECT name, email, signature_data_url FROM users")) {
        return { rows: [{ name: "Tester One", email: "t1@example.com", signature_data_url: "data:image/png;base64,abc" }] };
      }
      if (sql.includes("INSERT INTO document_signature_workflows")) {
        return { rows: [{ id: "wf-1" }] };
      }
      if (sql.includes("SELECT id, status FROM document_signature_workflows")) {
        return { rows: [{ id: "wf-1", status: opts?.wfStatus ?? "pending" }] };
      }
      if (sql.includes("SELECT w.*")) {
        return {
          rows: [
            {
              id: "wf-1",
              project_id: PROJECT_ID,
              doc_type: "release_readiness",
              doc_id: "default",
              doc_title: "Release Readiness v1",
              status: opts?.wfStatus ?? "pending",
              requested_by: USER_1
            }
          ]
        };
      }
      if (sql.includes("FROM document_signature_steps s")) {
        return {
          rows: [
            {
              id: "step-1",
              step_order: 1,
              slot_key: "pelaksana",
              slot_label: "Pelaksana",
              role_label: "QA",
              assigned_user_id: USER_1,
              status: "signed"
            },
            {
              id: "step-2",
              step_order: 2,
              slot_key: "menyetujui",
              slot_label: "Menyetujui",
              role_label: "Lead",
              assigned_user_id: opts?.stepAssignedTo ?? USER_2,
              status: "pending"
            }
          ]
        };
      }
      return { rows: [] };
    });

    const db = {
      query,
      transaction: jest.fn(async (fn: (client: { query: jest.Mock }) => Promise<unknown>) => fn({ query }))
    };
    const legacy = {
      requireProjectAccess: jest.fn().mockResolvedValue({ id: PROJECT_ID, caller_role: "qa_engineer" }),
      logProjectActivity: jest.fn()
    };

    const service = new DocumentWorkflowService(db as never, legacy as never);
    return { service, legacy };
  }

  it("logs signature_workflow creation when requestDocumentSignature is called", async () => {
    const { service, legacy } = buildService();
    await service.requestDocumentSignature(USER_1, PROJECT_ID, "release_readiness", "default", {
      docTitle: "Release Readiness v1",
      steps: [
        { slotKey: "pelaksana", slotLabel: "Pelaksana", assignedUserId: USER_1 },
        { slotKey: "menyetujui", slotLabel: "Menyetujui", assignedUserId: USER_2 }
      ]
    });
    expect(legacy.logProjectActivity).toHaveBeenCalledWith(
      PROJECT_ID,
      USER_1,
      "created",
      "signature_workflow",
      "wf-1",
      "Release Readiness v1",
      expect.objectContaining({ action: "requested", docType: "release_readiness", docId: "default", stepsCount: 2 })
    );
  });

  it("logs signature_workflow completion when final step is signed", async () => {
    const { service, legacy } = buildService({ stepAssignedTo: USER_2 });
    await service.signDocumentStep(USER_2, PROJECT_ID, "release_readiness", "default");
    expect(legacy.logProjectActivity).toHaveBeenCalledWith(
      PROJECT_ID,
      USER_2,
      "updated",
      "signature_workflow",
      "wf-1",
      "Release Readiness v1",
      expect.objectContaining({ action: "signed", docType: "release_readiness", docId: "default", stepOrder: 2, completed: true })
    );
  });

  it("logs signature_workflow rejection when rejectDocumentStep is called", async () => {
    const { service, legacy } = buildService({ stepAssignedTo: USER_2 });
    await service.rejectDocumentStep(USER_2, PROJECT_ID, "release_readiness", "default", { reason: "Blocker open" });
    expect(legacy.logProjectActivity).toHaveBeenCalledWith(
      PROJECT_ID,
      USER_2,
      "updated",
      "signature_workflow",
      "wf-1",
      "Release Readiness v1",
      expect.objectContaining({ action: "rejected", docType: "release_readiness", docId: "default", reason: "Blocker open" })
    );
  });

  it("logs signature_workflow reset_on_edit when resetSignatureWorkflowOnEdit resets an active workflow", async () => {
    const { service, legacy } = buildService({ wfStatus: "completed" });
    await service.resetSignatureWorkflowOnEdit(PROJECT_ID, "qa_assessment", "default");
    expect(legacy.logProjectActivity).toHaveBeenCalledWith(
      PROJECT_ID,
      null,
      "updated",
      "signature_workflow",
      "wf-1",
      "qa_assessment:default",
      expect.objectContaining({ action: "reset_on_edit", docType: "qa_assessment", docId: "default" })
    );
  });
});
