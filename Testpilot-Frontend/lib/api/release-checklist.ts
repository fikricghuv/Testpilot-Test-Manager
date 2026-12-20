import { api, downloadFileFromApi } from "./client";

export type DocumentChecklistStatus = "Pending" | "In Progress" | "Ready" | "Not Applicable";

export interface DocumentChecklistItem {
  id: string;
  projectId: string;
  docName: string;
  category: string;
  isMandatory: boolean;
  status: DocumentChecklistStatus;
  picName: string;
  docUrl: string;
  notes: string;
  checkedBy: string | null;
  checkedByName?: string | null;
  checkedAt: string | null;
  position: number;
  createdAt: string;
  updatedAt: string;
}

export async function listDocumentChecklist(
  projectId: string
): Promise<{ list: DocumentChecklistItem[] }> {
  return api(`/api/projects/${encodeURIComponent(projectId)}/document-checklist`);
}

export async function createDocumentChecklistItem(
  projectId: string,
  data: {
    docName: string;
    category?: string;
    isMandatory?: boolean;
    status?: DocumentChecklistStatus;
    picName?: string;
    docUrl?: string;
    notes?: string;
  }
): Promise<DocumentChecklistItem> {
  return api(`/api/projects/${encodeURIComponent(projectId)}/document-checklist`, {
    method: "POST",
    body: data,
  });
}

export type DocumentChecklistScope = "new_project" | "cr_trd" | "adhoc_hotfix" | "external_app";

export interface DocumentChecklistTemplateItem {
  docName: string;
  category: string;
  picName: string;
  isMandatory: boolean;
  notes: string;
}

export async function getDocumentChecklistTemplates(
  projectId: string
): Promise<{ templates: Record<string, DocumentChecklistTemplateItem[]> }> {
  return api(`/api/projects/${encodeURIComponent(projectId)}/document-checklist/templates`);
}

export async function seedDefaultDocumentChecklist(
  projectId: string,
  scope: DocumentChecklistScope = "new_project",
  selectedDocNames?: string[]
): Promise<{ added: number }> {
  return api(`/api/projects/${encodeURIComponent(projectId)}/document-checklist/seed-defaults`, {
    method: "POST",
    body: { scope, ...(selectedDocNames ? { selectedDocNames } : {}) },
  });
}

export async function bulkDeleteDocumentChecklistItems(
  projectId: string,
  itemIds: string[]
): Promise<{ ok: boolean; deleted: number }> {
  return api(`/api/projects/${encodeURIComponent(projectId)}/document-checklist/bulk-delete`, {
    method: "POST",
    body: { itemIds },
  });
}

export async function updateDocumentChecklistItem(
  projectId: string,
  itemId: string,
  data: {
    docName?: string;
    category?: string;
    isMandatory?: boolean;
    status?: DocumentChecklistStatus;
    picName?: string;
    docUrl?: string;
    notes?: string;
  }
): Promise<DocumentChecklistItem> {
  return api(
    `/api/projects/${encodeURIComponent(projectId)}/document-checklist/${encodeURIComponent(itemId)}`,
    { method: "PATCH", body: data }
  );
}

export async function deleteDocumentChecklistItem(
  projectId: string,
  itemId: string
): Promise<{ ok: boolean }> {
  return api(
    `/api/projects/${encodeURIComponent(projectId)}/document-checklist/${encodeURIComponent(itemId)}`,
    { method: "DELETE" }
  );
}


// ── QA Readiness Release ──
export async function getReleaseReadiness(
  projectId: string
): Promise<{ data: Record<string, unknown> | null; updatedAt: string | null }> {
  return api(`/api/projects/${encodeURIComponent(projectId)}/release-readiness`);
}

export async function saveReleaseReadiness(
  projectId: string,
  data: Record<string, unknown>
): Promise<{ data: Record<string, unknown>; updatedAt: string }> {
  return api(`/api/projects/${encodeURIComponent(projectId)}/release-readiness`, {
    method: "PUT",
    body: { data },
  });
}

// ── QA Assessment (Intake & Dev Handover) ──
export async function getQaAssessment(
  projectId: string
): Promise<{ data: Record<string, unknown> | null; updatedAt: string | null }> {
  return api(`/api/projects/${encodeURIComponent(projectId)}/qa-assessment`);
}

export async function saveQaAssessment(
  projectId: string,
  data: Record<string, unknown>
): Promise<{ data: Record<string, unknown>; updatedAt: string }> {
  return api(`/api/projects/${encodeURIComponent(projectId)}/qa-assessment`, {
    method: "PUT",
    body: { data },
  });
}

export async function downloadQaAssessmentPdf(projectId: string): Promise<void> {
  return downloadFileFromApi(
    `/api/projects/${encodeURIComponent(projectId)}/qa-assessment/export/pdf`,
    "qa-assessment.pdf"
  );
}

export async function downloadReleaseReadinessPdf(projectId: string): Promise<void> {
  return downloadFileFromApi(
    `/api/projects/${encodeURIComponent(projectId)}/release-readiness/export/pdf`,
    "release-readiness.pdf"
  );
}

export async function downloadDocumentChecklistPdf(projectId: string): Promise<void> {
  return downloadFileFromApi(
    `/api/projects/${encodeURIComponent(projectId)}/document-checklist/export/pdf`,
    "document-checklist.pdf"
  );
}

export async function downloadQaTestPlanPdf(projectId: string, planId: string): Promise<void> {
  return downloadFileFromApi(
    `/api/projects/${encodeURIComponent(projectId)}/plans/${encodeURIComponent(planId)}/export/pdf`,
    "qa-test-plan.pdf"
  );
}

// ── Document Signature Workflows (Berjenjang) ──
export interface DocumentSignatureStep {
  id: string;
  stepOrder: number;
  slotKey: string;
  slotLabel: string;
  roleLabel: string;
  assignedUserId: string | null;
  assignedUserName: string | null;
  assignedUserEmail: string | null;
  status: "pending" | "signed" | "rejected";
  signedByUserId: string | null;
  signedName: string | null;
  signatureDataUrl: string | null;
  signedAt: string | null;
  rejectionReason: string | null;
}

export interface DocumentSignatureWorkflow {
  id: string | null;
  projectId: string;
  docType: string;
  docId: string;
  docTitle: string;
  status: "draft" | "pending" | "completed" | "rejected";
  requestedBy: string | null;
  requestedByName: string | null;
  requestedAt: string | null;
  rejectedBy: string | null;
  rejectedByName: string | null;
  rejectedAt: string | null;
  rejectionReason: string | null;
  updatedAt: string | null;
  steps: DocumentSignatureStep[];
}

export async function getDocumentSignatureWorkflow(
  projectId: string,
  docType: string,
  docId: string
): Promise<DocumentSignatureWorkflow> {
  return api(
    `/api/projects/${encodeURIComponent(projectId)}/signatures/${encodeURIComponent(docType)}/${encodeURIComponent(docId)}`
  );
}

export interface PendingSignatureItem {
  stepId: string;
  slotLabel: string;
  roleLabel: string;
  projectId: string;
  projectName: string;
  docType: string;
  docId: string;
  docTitle: string;
  requestedAt: string | null;
  requestedByName: string | null;
  href: string;
}

export function listMyPendingSignatures(): Promise<PendingSignatureItem[]> {
  return api<PendingSignatureItem[]>("/api/workspace/signatures/pending");
}

export async function requestDocumentSignature(
  projectId: string,
  docType: string,
  docId: string,
  payload: {
    docTitle?: string;
    steps: Array<{ slotKey: string; slotLabel: string; roleLabel?: string; assignedUserId: string }>;
  }
): Promise<DocumentSignatureWorkflow> {
  return api(
    `/api/projects/${encodeURIComponent(projectId)}/signatures/${encodeURIComponent(docType)}/${encodeURIComponent(docId)}/request`,
    { method: "POST", body: payload }
  );
}

export async function signDocumentStep(
  projectId: string,
  docType: string,
  docId: string
): Promise<DocumentSignatureWorkflow> {
  return api(
    `/api/projects/${encodeURIComponent(projectId)}/signatures/${encodeURIComponent(docType)}/${encodeURIComponent(docId)}/sign`,
    { method: "POST" }
  );
}

export async function rejectDocumentStep(
  projectId: string,
  docType: string,
  docId: string,
  reason: string
): Promise<DocumentSignatureWorkflow> {
  return api(
    `/api/projects/${encodeURIComponent(projectId)}/signatures/${encodeURIComponent(docType)}/${encodeURIComponent(docId)}/reject`,
    { method: "POST", body: { reason } }
  );
}

