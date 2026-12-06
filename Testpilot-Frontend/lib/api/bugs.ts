import { API_BASE, api, downloadFileFromApi, formatApiError, fetchWithNetworkErrorMessage, type ApiErrorBody } from "./client";
import { EVIDENCE_MAX_FILES_PER_REQUEST } from "../validation";

export interface BugLink {
  id: string;
  testcaseId: string | null;
  testcaseTitle: string | null;
  testcaseExternalId: string | null;
  cycleId: string | null;
  cycleName: string | null;
  executionId: string | null;
}

export interface BugLinkInput {
  testcaseId?: string | null;
  cycleId?: string | null;
  executionId?: string | null;
}

export interface BugAttachment {
  id: string;
  fileName: string;
  contentType: string;
  fileSize: number;
  createdAt: string;
}

export type BugSeverity = "Critical" | "High" | "Medium" | "Low";

/*
 * Priority is nullable and separate from severity: severity is how bad the defect is, priority is
 * how soon it gets worked on (Basecamp 10226247009). null means untriaged — a real state, distinct
 * from any of P0..P3.
 */
export type BugPriority = "P0" | "P1" | "P2" | "P3";

export interface BugItem {
  id: string;
  /** Per-project sequential key, e.g. "E2E-BUG-14" — always present, unlike integrationIssueKey
   *  which is only set once the bug is linked to an external tracker (Jira/Linear). */
  externalId: string;
  title: string;
  description: string;
  externalUrl: string;
  status: string;
  /** null = not selected (V130), the same convention as priority. */
  severity: BugSeverity | null;
  priority: BugPriority | null;
  executionId: string | null;
  testcaseId: string | null;
  cycleId: string | null;
  reportedBy: string | null;
  reporterName: string;
  reporterEmail: string;
  assigneeId: string | null;
  assigneeName: string | null;
  assigneeType?: "user" | "agent" | null;
  /** Calendar day as "YYYY-MM-DD" (no time, no timezone); null = no due date. */
  dueDate: string | null;
  integrationProvider: "JIRA" | "LINEAR" | null;
  integrationIssueKey: string | null;
  betterbugsUrl: string | null;
  links: BugLink[];
  attachments: BugAttachment[];
  createdAt: string;
  updatedAt: string;
}

export async function listBugs(
  projectId: string,
  params?: { status?: string; cycleId?: string; assigneeId?: string; testcaseId?: string }
): Promise<BugItem[]> {
  const sp = new URLSearchParams();
  if (params?.status) sp.set("status", params.status);
  if (params?.cycleId) sp.set("cycleId", params.cycleId);
  if (params?.assigneeId) sp.set("assigneeId", params.assigneeId);
  if (params?.testcaseId) sp.set("testcaseId", params.testcaseId);
  const query = sp.toString();
  return api(`/api/projects/${projectId}/bugs${query ? `?${query}` : ""}`);
}

export async function getBug(bugId: string): Promise<BugItem> {
  return api(`/api/bugs/${bugId}`);
}

/**
 * Project-scoped bug lookup: accepts either the bug's uuid or its external id (e.g. "PRO-BUG-12"),
 * so the Bug Details page's URL can be addressed and shared by the stable, human-readable id.
 */
export async function getProjectBug(projectId: string, bugId: string): Promise<BugItem> {
  return api(`/api/projects/${projectId}/bugs/${bugId}`);
}

/**
 * One comment on a bug, or a reply to one (V131). The list is flat and oldest first; replies carry
 * their thread's top comment as `parentCommentId` and nest only one level deep. No resolution.
 */
export interface BugComment {
  id: string;
  bugId: string;
  /** null for a top-level comment. */
  parentCommentId: string | null;
  authorId: string | null;
  /** Name, else email; "Unknown" once the author's account is gone. */
  authorName: string;
  /** Markdown — render with renderMarkdown (lib/markdown.ts), never as raw HTML. */
  body: string;
  /** True once the text or the files have been changed after posting. */
  isEdited: boolean;
  /** The author may edit until this moment (an hour after posting); the server enforces it. */
  editableUntil: string;
  /** The comment's own files; downloaded through the same route as bug evidence. */
  attachments: BugAttachment[];
  createdAt: string;
  updatedAt: string;
}

const bugCommentsPath = (projectId: string, bugId: string) => `/api/projects/${projectId}/bugs/${bugId}/comments`;

/** A comment write that carries files goes as multipart; the server reads `body` and the rest from fields. */
async function sendBugCommentForm(path: string, method: "POST" | "PATCH", form: FormData): Promise<BugComment> {
  const res = await fetchWithNetworkErrorMessage(`${API_BASE}${path}`, { method, credentials: "include", body: form });
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as ApiErrorBody;
    throw new Error(formatApiError(res.status, err));
  }
  return res.json();
}

export async function listBugComments(projectId: string, bugId: string): Promise<{ list: BugComment[]; total: number }> {
  return api(bugCommentsPath(projectId, bugId));
}

/** With `parentCommentId` the comment is a reply; it must name a top-level comment (one level deep). */
export async function createBugComment(
  projectId: string,
  bugId: string,
  body: string,
  files: File[] = [],
  parentCommentId: string | null = null
): Promise<BugComment> {
  if (!files.length) {
    return api(bugCommentsPath(projectId, bugId), { method: "POST", body: { body, ...(parentCommentId ? { parentCommentId } : {}) } });
  }
  const form = new FormData();
  form.append("body", body);
  if (parentCommentId) form.append("parentCommentId", parentCommentId);
  for (const file of files) form.append("files", file);
  return sendBugCommentForm(bugCommentsPath(projectId, bugId), "POST", form);
}

/** Author only. Omitted fields are left as they are. */
export async function updateBugComment(
  projectId: string,
  bugId: string,
  commentId: string,
  changes: { body?: string; removeAttachmentIds?: string[]; files?: File[] }
): Promise<BugComment> {
  const path = `${bugCommentsPath(projectId, bugId)}/${commentId}`;
  const { files = [], ...json } = changes;
  if (!files.length) return api(path, { method: "PATCH", body: json });
  const form = new FormData();
  if (json.body !== undefined) form.append("body", json.body);
  if (json.removeAttachmentIds?.length) form.append("removeAttachmentIds", JSON.stringify(json.removeAttachmentIds));
  for (const file of files) form.append("files", file);
  return sendBugCommentForm(path, "PATCH", form);
}

/** The author, or a project owner/manager. */
export async function deleteBugComment(projectId: string, bugId: string, commentId: string): Promise<void> {
  await api(`${bugCommentsPath(projectId, bugId)}/${commentId}`, { method: "DELETE" });
}

export async function createBug(projectId: string, data: {
  title: string;
  description?: string;
  externalUrl?: string;
  severity?: BugSeverity;
  priority?: BugPriority | null;
  // null/omitted both mean unassigned on create; there is no "clear" distinction to make yet.
  assigneeId?: string | null;
  dueDate?: string | null;
  integrationProvider?: "JIRA" | "LINEAR" | null;
  integrationIssueKey?: string | null;
  betterbugsUrl?: string | null;
  links: BugLinkInput[];
}): Promise<BugItem> {
  return api(`/api/projects/${projectId}/bugs`, { method: "POST", body: data });
}

export async function updateBug(bugId: string, data: {
  title?: string;
  description?: string;
  externalUrl?: string;
  status?: string;
  // null clears it back to not selected; omitted leaves the stored value alone.
  severity?: BugSeverity | null;
  // null clears it back to untriaged; omitted leaves the stored value alone.
  priority?: BugPriority | null;
  // null clears the assignee; omitted leaves the stored value alone.
  assigneeId?: string | null;
  // null clears the due date; omitted leaves the stored value alone.
  dueDate?: string | null;
  integrationProvider?: "JIRA" | "LINEAR" | null;
  integrationIssueKey?: string | null;
  betterbugsUrl?: string | null;
  links?: BugLinkInput[];
}): Promise<BugItem> {
  return api(`/api/bugs/${bugId}`, { method: "PATCH", body: data });
}

export async function deleteBug(bugId: string): Promise<void> {
  await api(`/api/bugs/${bugId}`, { method: "DELETE" });
}

export async function addBugLink(bugId: string, link: BugLinkInput): Promise<BugItem> {
  return api(`/api/bugs/${bugId}/links`, { method: "POST", body: link });
}

export async function removeBugLink(bugId: string, linkId: string): Promise<BugItem> {
  return api(`/api/bugs/${bugId}/links/${linkId}`, { method: "DELETE" });
}

/**
 * Uploads bug attachments in batches of EVIDENCE_MAX_FILES_PER_REQUEST — the server rejects a
 * request carrying more files than that outright, so a batch larger than the limit is split into
 * multiple sequential requests against the same bug rather than sent as one request that fails.
 * `onBatchUploaded` fires after each batch persists, so a caller can drop those files from
 * whatever "still needs uploading" state it retries from, instead of re-sending files that already
 * made it to the bug if a later batch fails.
 */
export async function uploadBugAttachments(
  projectId: string,
  bugId: string,
  files: File[],
  onBatchUploaded?: (batch: File[]) => void
): Promise<{ list: BugAttachment[]; total: number }> {
  const list: BugAttachment[] = [];
  for (let i = 0; i < files.length; i += EVIDENCE_MAX_FILES_PER_REQUEST) {
    const batch = files.slice(i, i + EVIDENCE_MAX_FILES_PER_REQUEST);
    const formData = new FormData();
    for (const file of batch) formData.append("files", file);
    const res = await fetch(`${API_BASE}/api/projects/${projectId}/bugs/${bugId}/attachments`, {
      method: "POST",
      credentials: "include",
      body: formData,
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({ error: res.statusText }));
      throw new Error((err as { error?: string }).error || String(res.status));
    }
    const batchResult = (await res.json()) as { list: BugAttachment[]; total: number };
    list.push(...batchResult.list);
    onBatchUploaded?.(batch);
  }
  return { list, total: list.length };
}

export async function deleteExecutionEvidence(
  cycleId: string,
  executionId: string,
  attachmentId: string
): Promise<void> {
  await api(`/api/cycles/${cycleId}/executions/${executionId}/attachments/${attachmentId}`, { method: "DELETE" });
}

export async function deleteBugAttachment(attachmentId: string): Promise<void> {
  await api(`/api/bugs/attachments/${attachmentId}`, { method: "DELETE" });
}

export function getBugAttachmentDownloadUrl(projectId: string, attachmentId: string): string {
  return `${API_BASE}/api/projects/${projectId}/bugs/attachments/${attachmentId}/download`;
}

export async function downloadBugsPdfReport(
  projectId: string,
  payload: {
    bugIds?: string[];
    includeDetails?: boolean;
    includeEvidence?: boolean;
    filterSummary?: string;
  }
): Promise<void> {
  return downloadFileFromApi(
    `/api/projects/${encodeURIComponent(projectId)}/bugs/export/pdf`,
    "bug-report.pdf",
    { method: "POST", body: payload }
  );
}

// Workspace analytics (dashboard – all projects in workspace)
