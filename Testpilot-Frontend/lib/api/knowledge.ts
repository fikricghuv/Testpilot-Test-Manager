import { API_BASE, api, fetchWithNetworkErrorMessage, formatApiError, type ApiErrorBody } from "./client";

export interface KnowledgeFolder {
  id: string;
  organizationId: string;
  projectId: string;
  parentFolderId: string | null;
  name: string;
  description: string | null;
  isRoot: boolean;
  createdBy: string | null;
  updatedBy: string | null;
  isDeleted: boolean;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

export interface KnowledgeFolderTreeNode extends KnowledgeFolder {
  children: KnowledgeFolderTreeNode[];
}

export type KnowledgeDocumentType =
  | "general"
  | "requirement_note"
  | "test_data_note"
  | "api_note"
  | "release_note"
  | "ai_memory";
export type KnowledgeDocumentStatus = "draft" | "published" | "approved" | "rejected";

export interface KnowledgeDocument {
  id: string;
  organizationId: string;
  projectId: string;
  folderId: string;
  title: string;
  contentJson: unknown;
  contentHtml: string | null;
  contentText: string | null;
  documentType: KnowledgeDocumentType;
  status: KnowledgeDocumentStatus;
  isAiGenerated: boolean;
  sourceProvider: string | null;
  sourceExternalId: string | null;
  sourceUrl: string | null;
  /** "mirror" = provider-owned, overwritten every sync. "notes" = the human-owned sibling. */
  sourceRole: "mirror" | "notes" | null;
  sourceSyncedBy: string | null;
  sourceSyncedAt: string | null;
  /** True for provider mirrors: the editor is locked and the API rejects updates. */
  isReadOnly: boolean;
  /** Display name of whoever last ran the sync that wrote this document. Detail endpoint only. */
  syncedByName?: string | null;
  /** Zyra's own memory document: not directly editable, changed one entry at a time. Detail endpoint only. */
  isManagedByZyra?: boolean;
  /** Its entries, newest first, plus any text above the first entry (id "unstructured"). Only when isManagedByZyra. */
  zyraMemory?: { unstructured: string; entries: Array<{ id: string; note: string }> };
  createdBy: string | null;
  updatedBy: string | null;
  reviewedBy: string | null;
  reviewedAt: string | null;
  isDeleted: boolean;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

export interface KnowledgeFile {
  id: string;
  organizationId: string;
  projectId: string;
  folderId: string;
  fileName: string;
  originalFileName: string;
  mimeType: string | null;
  fileExtension: string | null;
  fileSize: number | null;
  storageKey: string | null;
  uploadedBy: string | null;
  isDeleted: boolean;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

export type KnowledgeBreadcrumbEntry = { id: string; name: string };

export type KnowledgeItem = (KnowledgeFolder | KnowledgeDocument | KnowledgeFile) & {
  type: "folder" | "document" | "file";
  updatedByName?: string | null;
  updatedByEmail?: string | null;
};

export interface KnowledgeDocumentVersion {
  id: string;
  versionNumber: number;
  title: string;
  createdBy: string | null;
  createdAt: string;
}

// Folders

export function getKnowledgeFolderTree(projectId: string): Promise<KnowledgeFolderTreeNode> {
  return api<KnowledgeFolderTreeNode>(`/api/projects/${projectId}/knowledge-base/folders/tree`);
}

export interface KnowledgeBaseSummary {
  folders: number;
  documents: number;
  files: number;
  total: number;
}

export function getKnowledgeBaseSummary(projectId: string): Promise<KnowledgeBaseSummary> {
  return api<KnowledgeBaseSummary>(`/api/projects/${projectId}/knowledge-base/summary`);
}

export function getKnowledgeFolderExportUrl(projectId: string, folderId: string): string {
  return `${API_BASE}/api/projects/${projectId}/knowledge-base/folders/${folderId}/export`;
}

export function getKnowledgeFolder(
  projectId: string,
  folderId: string
): Promise<KnowledgeFolder & { breadcrumb: KnowledgeBreadcrumbEntry[] }> {
  return api(`/api/projects/${projectId}/knowledge-base/folders/${folderId}`);
}

export function listKnowledgeFolderItems(
  projectId: string,
  folderId: string,
  params?: { search?: string }
): Promise<{ folder: KnowledgeFolder & { breadcrumb: KnowledgeBreadcrumbEntry[] }; items: KnowledgeItem[]; total: number }> {
  const sp = new URLSearchParams();
  if (params?.search) sp.set("search", params.search);
  const query = sp.toString();
  return api(`/api/projects/${projectId}/knowledge-base/folders/${folderId}/items${query ? `?${query}` : ""}`);
}

export function createKnowledgeFolder(
  projectId: string,
  data: { name: string; description?: string; parentFolderId?: string }
): Promise<KnowledgeFolder> {
  return api(`/api/projects/${projectId}/knowledge-base/folders`, { method: "POST", body: data });
}

export function updateKnowledgeFolder(
  projectId: string,
  folderId: string,
  data: { name?: string; description?: string }
): Promise<KnowledgeFolder> {
  return api(`/api/projects/${projectId}/knowledge-base/folders/${folderId}`, { method: "PATCH", body: data });
}

export function moveKnowledgeFolder(projectId: string, folderId: string, parentFolderId: string): Promise<KnowledgeFolder> {
  return api(`/api/projects/${projectId}/knowledge-base/folders/${folderId}/move`, {
    method: "PATCH",
    body: { parentFolderId },
  });
}

export function deleteKnowledgeFolder(projectId: string, folderId: string): Promise<{ success: boolean }> {
  return api(`/api/projects/${projectId}/knowledge-base/folders/${folderId}`, { method: "DELETE" });
}

export function restoreKnowledgeFolder(projectId: string, folderId: string): Promise<KnowledgeFolder> {
  return api(`/api/projects/${projectId}/knowledge-base/folders/${folderId}/restore`, { method: "PATCH" });
}

// Documents

export function listKnowledgeDocuments(
  projectId: string,
  params?: { documentType?: string }
): Promise<{ list: KnowledgeDocument[]; total: number }> {
  const sp = new URLSearchParams();
  if (params?.documentType) sp.set("documentType", params.documentType);
  const query = sp.toString();
  return api(`/api/projects/${projectId}/knowledge-base/documents${query ? `?${query}` : ""}`);
}

export function createKnowledgeDocument(
  projectId: string,
  data: { folderId: string; title: string; documentType?: string; contentJson?: unknown; contentHtml?: string; contentText?: string }
): Promise<KnowledgeDocument> {
  return api(`/api/projects/${projectId}/knowledge-base/documents`, { method: "POST", body: data });
}

export function getKnowledgeDocument(
  projectId: string,
  documentId: string
): Promise<KnowledgeDocument & { breadcrumb: KnowledgeBreadcrumbEntry[] }> {
  return api(`/api/projects/${projectId}/knowledge-base/documents/${documentId}`);
}

// The Update History popover/modal on any Knowledge Base document — a synced ticket's sync-pipeline
// timeline, or a manually-created document's synthesized add/update/review timeline. Both shapes
// are identical to this caller; see getKnowledgeDocumentHistory in legacy.service.ts.
export interface KnowledgeChangedField {
  label: string;
  oldExcerpt: string;
  newExcerpt: string;
  oldLength: number;
  newLength: number;
  truncated: boolean;
}

export interface KnowledgeDocumentHistoryEntry {
  id: string;
  eventType: "created" | "updated";
  changedSummary: string | null;
  changedFields: KnowledgeChangedField[];
  createdAt: string;
  actorName: string;
  /** Set only for a manual document's version-diff entry — lets the row offer "Restore". */
  versionId: string | null;
}

export function getKnowledgeDocumentHistory(
  projectId: string,
  documentId: string,
  page: { limit?: number; offset?: number } = {}
): Promise<{ events: KnowledgeDocumentHistoryEntry[]; hasMore: boolean }> {
  const sp = new URLSearchParams();
  if (page.limit != null) sp.set("limit", String(page.limit));
  if (page.offset != null) sp.set("offset", String(page.offset));
  const qs = sp.toString();
  return api(`/api/projects/${projectId}/knowledge-base/documents/${documentId}/history${qs ? `?${qs}` : ""}`);
}

export function updateKnowledgeDocument(
  projectId: string,
  documentId: string,
  data: Partial<{ title: string; contentJson: unknown; contentHtml: string; contentText: string; documentType: string; status: string }>
): Promise<KnowledgeDocument> {
  return api(`/api/projects/${projectId}/knowledge-base/documents/${documentId}`, { method: "PATCH", body: data });
}

export function moveKnowledgeDocument(projectId: string, documentId: string, folderId: string): Promise<KnowledgeDocument> {
  return api(`/api/projects/${projectId}/knowledge-base/documents/${documentId}/move`, { method: "PATCH", body: { folderId } });
}

export function duplicateKnowledgeDocument(projectId: string, documentId: string): Promise<KnowledgeDocument> {
  return api(`/api/projects/${projectId}/knowledge-base/documents/${documentId}/duplicate`, { method: "POST" });
}

export function deleteKnowledgeDocument(projectId: string, documentId: string): Promise<{ success: boolean }> {
  return api(`/api/projects/${projectId}/knowledge-base/documents/${documentId}`, { method: "DELETE" });
}

/** Zyra AI Memory: replace one entry's note, keeping its timestamp. Owner/manager only. */
export function updateZyraMemoryEntry(projectId: string, documentId: string, entryId: string, note: string): Promise<KnowledgeDocument> {
  return api(`/api/projects/${projectId}/knowledge-base/documents/${documentId}/memory-entries/${encodeURIComponent(entryId)}`, {
    method: "PATCH",
    body: { note },
  });
}

/** Zyra AI Memory: remove one entry. Owner/manager only. */
export function deleteZyraMemoryEntry(projectId: string, documentId: string, entryId: string): Promise<KnowledgeDocument> {
  return api(`/api/projects/${projectId}/knowledge-base/documents/${documentId}/memory-entries/${encodeURIComponent(entryId)}`, {
    method: "DELETE",
  });
}

export function restoreKnowledgeDocument(projectId: string, documentId: string): Promise<KnowledgeDocument> {
  return api(`/api/projects/${projectId}/knowledge-base/documents/${documentId}/restore`, { method: "PATCH" });
}

export interface KnowledgeTrashItem {
  id: string;
  type: "folder" | "document" | "file";
  name?: string;
  title?: string;
  originalFileName?: string;
  fileExtension?: string;
  fileSize?: number;
  documentType?: string;
  deletedAt: string | null;
  updatedAt: string;
}

export function listKnowledgeTrash(projectId: string): Promise<{ list: KnowledgeTrashItem[]; total: number }> {
  return api(`/api/projects/${projectId}/knowledge-base/trash`);
}

export function permanentDeleteKnowledgeFolder(projectId: string, folderId: string): Promise<{ success: boolean }> {
  return api(`/api/projects/${projectId}/knowledge-base/folders/${folderId}/permanent`, { method: "DELETE" });
}

export function permanentDeleteKnowledgeDocument(projectId: string, documentId: string): Promise<{ success: boolean }> {
  return api(`/api/projects/${projectId}/knowledge-base/documents/${documentId}/permanent`, { method: "DELETE" });
}

export function permanentDeleteKnowledgeFile(projectId: string, fileId: string): Promise<{ success: boolean }> {
  return api(`/api/projects/${projectId}/knowledge-base/files/${fileId}/permanent`, { method: "DELETE" });
}

export function listKnowledgeDocumentVersions(
  projectId: string,
  documentId: string
): Promise<{ list: KnowledgeDocumentVersion[]; total: number }> {
  return api(`/api/projects/${projectId}/knowledge-base/documents/${documentId}/versions`);
}

export function restoreKnowledgeDocumentVersion(projectId: string, documentId: string, versionId: string): Promise<KnowledgeDocument> {
  return api(`/api/projects/${projectId}/knowledge-base/documents/${documentId}/restore-version`, {
    method: "POST",
    body: { versionId },
  });
}

export function approveAiMemory(projectId: string, documentId: string): Promise<KnowledgeDocument> {
  return api(`/api/projects/${projectId}/knowledge-base/documents/${documentId}/approve-ai-memory`, { method: "PATCH" });
}

export function rejectAiMemory(projectId: string, documentId: string): Promise<KnowledgeDocument> {
  return api(`/api/projects/${projectId}/knowledge-base/documents/${documentId}/reject-ai-memory`, { method: "PATCH" });
}

// Document comments
// Stored separately from the document body, so they work on read-only provider mirrors whose
// body is rewritten by every sync.

export interface KnowledgeDocumentComment {
  id: string;
  documentId: string;
  parentCommentId: string | null;
  authorId: string | null;
  authorName: string;
  body: string;
  /** Quoted passage this thread is anchored to, or null for a document-level comment. */
  anchorText: string | null;
  anchorStart: number | null;
  anchorEnd: number | null;
  isResolved: boolean;
  resolvedBy: string | null;
  resolvedByName: string | null;
  resolvedAt: string | null;
  createdAt: string;
  updatedAt: string;
  /** One level of nesting only — replies never have replies of their own. */
  replies: KnowledgeDocumentComment[];
}

export function listKnowledgeDocumentComments(
  projectId: string,
  documentId: string
): Promise<{ list: KnowledgeDocumentComment[]; total: number; openCount: number }> {
  return api(`/api/projects/${projectId}/knowledge-base/documents/${documentId}/comments`);
}

export function createKnowledgeDocumentComment(
  projectId: string,
  documentId: string,
  input: { body: string; parentCommentId?: string; anchorText?: string; anchorStart?: number; anchorEnd?: number }
): Promise<KnowledgeDocumentComment> {
  return api(`/api/projects/${projectId}/knowledge-base/documents/${documentId}/comments`, { method: "POST", body: input });
}

export function updateKnowledgeDocumentComment(
  projectId: string,
  commentId: string,
  input: { body?: string; isResolved?: boolean }
): Promise<KnowledgeDocumentComment> {
  return api(`/api/projects/${projectId}/knowledge-base/comments/${commentId}`, { method: "PATCH", body: input });
}

export function deleteKnowledgeDocumentComment(projectId: string, commentId: string): Promise<{ success: boolean }> {
  return api(`/api/projects/${projectId}/knowledge-base/comments/${commentId}`, { method: "DELETE" });
}

// Files

// Matches the backend's FilesInterceptor("files", 10, ...) cap per request — files beyond this
// count in a single multipart request are dropped by multer, so larger selections are split into
// sequential batches here instead of raising the per-request limit (which holds every file for a
// batch in memory until the whole batch validates).
const KB_UPLOAD_BATCH_SIZE = 10;

async function uploadKnowledgeFileBatch(
  projectId: string,
  folderId: string,
  files: File[]
): Promise<{ list: KnowledgeFile[]; total: number }> {
  const formData = new FormData();
  formData.append("folderId", folderId);
  for (const file of files) formData.append("files", file);
  const res = await fetchWithNetworkErrorMessage(
    `${API_BASE}/api/projects/${projectId}/knowledge-base/files/upload`,
    { method: "POST", credentials: "include", body: formData }
  );
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as ApiErrorBody;
    throw new Error(formatApiError(res.status, err));
  }
  return res.json();
}

export async function uploadKnowledgeFiles(
  projectId: string,
  folderId: string,
  files: File[],
  onProgress?: (uploaded: number, total: number) => void
): Promise<{ list: KnowledgeFile[]; total: number }> {
  const list: KnowledgeFile[] = [];
  for (let i = 0; i < files.length; i += KB_UPLOAD_BATCH_SIZE) {
    const batch = files.slice(i, i + KB_UPLOAD_BATCH_SIZE);
    const result = await uploadKnowledgeFileBatch(projectId, folderId, batch);
    list.push(...result.list);
    onProgress?.(Math.min(i + batch.length, files.length), files.length);
  }
  return { list, total: list.length };
}

export function getKnowledgeFile(
  projectId: string,
  fileId: string
): Promise<KnowledgeFile & { breadcrumb: KnowledgeBreadcrumbEntry[] }> {
  return api(`/api/projects/${projectId}/knowledge-base/files/${fileId}`);
}

export function updateKnowledgeFile(projectId: string, fileId: string, originalFileName: string): Promise<KnowledgeFile> {
  return api(`/api/projects/${projectId}/knowledge-base/files/${fileId}`, {
    method: "PATCH",
    body: { originalFileName },
  });
}

export function moveKnowledgeFile(projectId: string, fileId: string, folderId: string): Promise<KnowledgeFile> {
  return api(`/api/projects/${projectId}/knowledge-base/files/${fileId}/move`, { method: "PATCH", body: { folderId } });
}

export function deleteKnowledgeFile(projectId: string, fileId: string): Promise<{ success: boolean }> {
  return api(`/api/projects/${projectId}/knowledge-base/files/${fileId}`, { method: "DELETE" });
}

export function restoreKnowledgeFile(projectId: string, fileId: string): Promise<KnowledgeFile> {
  return api(`/api/projects/${projectId}/knowledge-base/files/${fileId}/restore`, { method: "PATCH" });
}

export function getKnowledgeFileDownloadUrl(projectId: string, fileId: string): string {
  return `${API_BASE}/api/projects/${projectId}/knowledge-base/files/${fileId}/download`;
}

export function getKnowledgeFilePreviewUrl(projectId: string, fileId: string): string {
  return `${API_BASE}/api/projects/${projectId}/knowledge-base/files/${fileId}/preview`;
}

// Search

export function searchKnowledgeBase(
  projectId: string,
  params: { q: string; type?: string; date?: string }
): Promise<{ list: KnowledgeItem[]; total: number }> {
  const sp = new URLSearchParams();
  sp.set("q", params.q);
  if (params.type) sp.set("type", params.type);
  if (params.date) sp.set("date", params.date);
  return api(`/api/projects/${projectId}/knowledge-base/search?${sp.toString()}`);
}

// ── Activity Feed ──

