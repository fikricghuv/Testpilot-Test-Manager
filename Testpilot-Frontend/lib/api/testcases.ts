import { API_BASE, api, dedupeInFlight, fetchWithNetworkErrorMessage, formatApiError, type ApiErrorBody } from "./client";
import type { ZyraSourceRef } from "./zyra";

export const UNASSIGNED_SUITE_ID = "none";

export interface SuiteNode {
  id: string;
  parentId: string | null;
  name: string;
  /** Free text shown on the suite; "" when none. */
  description: string;
  /** What must be true before running the suite's cases; "" when none. */
  preconditions: string;
  position: number;
  createdAt: string;
  /** Direct children of this suite only. For the tree badge / rollup math, use recursiveTestCaseCount instead. */
  testCaseCount: number;
  /** This suite's own test cases plus every descendant suite's, at any depth. */
  recursiveTestCaseCount: number;
}

export async function listSuites(projectId: string): Promise<SuiteNode[]> {
  return api<SuiteNode[]>(`/api/projects/${projectId}/suites`);
}

export async function createSuite(
  projectId: string,
  data: { name: string; description?: string; preconditions?: string; parentId?: string; position?: number },
): Promise<SuiteNode> {
  return api<SuiteNode>(`/api/projects/${projectId}/suites`, { method: "POST", body: data });
}

/** parentId: the backend writes it verbatim (no COALESCE), so always send the current parent (or null for root) with any edit that should not move the suite. */
export async function updateSuite(
  suiteId: string,
  data: { name?: string; description?: string; preconditions?: string; parentId?: string | null; position?: number },
): Promise<void> {
  await api(`/api/suites/${suiteId}`, { method: "PATCH", body: data });
}

export async function deleteSuite(suiteId: string, mode: "deleteTestcases" | "moveToDefault" = "moveToDefault"): Promise<void> {
  await api(`/api/suites/${suiteId}?mode=${mode}`, { method: "DELETE" });
}

export async function reorderSuites(projectId: string, suiteIds: string[]): Promise<void> {
  await api(`/api/projects/${projectId}/suites/reorder`, { method: "POST", body: { suiteIds } });
}

// Test cases
export interface TestCaseListItem {
  id: string;
  externalId: string;
  title: string;
  priority: string;
  type: string;
  automationStatus: string;
  automationTags?: string;
  status: string;
  suiteId: string | null;
  ownerId: string | null;
  updatedAt: string;
  jiraIssueKey?: string | null;
  jiraUrl?: string | null;
  linearIssueKey?: string | null;
  linearUrl?: string | null;
  /** Full Notion page id (not the short `notion:xxxxxxxx` display key) — how a case links to a page. */
  notionPageId?: string | null;
  notionUrl?: string | null;
  severity?: string | null;
  component?: string | null;
  scenarioType?: string | null;
  testLayer?: string | null;
  description?: string | null;
  preconditions?: string | null;
  testData?: string | null;
  steps?: unknown;
  customFieldValues?: Record<string, unknown>;
  /** Which knowledge-base doc/file, Jira ticket, existing test case, or bug actually informed this
   * case when Zyra generated it — see ZyraSourceRef. Empty/absent for every manually-created,
   * imported, or duplicated case, since only Zyra ever populates this. */
  sourceRefs?: ZyraSourceRef[];
  /** The project custom tags assigned to this case, sorted by name. */
  customTags?: { id: string; name: string }[];
  manualRequirements?: { id: string; reqKey: string; title: string }[];
  unresolvedCommentCount?: number;
  totalCommentCount?: number;
}

export async function listTestCases(
  projectId: string,
  params?: {
    limit?: number;
    offset?: number;
    suiteId?: string;
    /** Include test cases filed under any descendant of suiteId too, not just suiteId itself. No effect without suiteId. */
    includeDescendants?: boolean;
    status?: string;
    priority?: string;
    type?: string;
    testLayer?: string;
    automationStatus?: string;
    jiraIssueKey?: string;
    linearIssueKey?: string;
    notionPageId?: string;
    search?: string;
    /** JSON-stringified CustomFieldFilterCondition[] — see buildCustomFieldFiltersQueryParam(). */
    customFieldFilters?: string;
    /** Custom tag ids — a case matches when it carries any one of them. */
    customTagIds?: string[];
    /** Repository table column sort. Omitted (the default) keeps the server's creation-order default. */
    sortBy?: "id" | "title" | "priority";
    sortDir?: "asc" | "desc";
  }
): Promise<{ list: TestCaseListItem[]; total: number }> {
  const sp = new URLSearchParams();
  if (params?.limit != null) sp.set("limit", String(params.limit));
  if (params?.offset != null) sp.set("offset", String(params.offset));
  if (params?.suiteId) sp.set("suiteId", params.suiteId);
  if (params?.includeDescendants) sp.set("includeDescendants", "true");
  if (params?.status) sp.set("status", params.status);
  if (params?.priority) sp.set("priority", params.priority);
  if (params?.type) sp.set("type", params.type);
  if (params?.automationStatus) sp.set("automationStatus", params.automationStatus);
  if (params?.jiraIssueKey) sp.set("jiraIssueKey", params.jiraIssueKey);
  if (params?.linearIssueKey) sp.set("linearIssueKey", params.linearIssueKey);
  if (params?.notionPageId) sp.set("notionPageId", params.notionPageId);
  if (params?.search) sp.set("search", params.search);
  if (params?.customFieldFilters) sp.set("customFieldFilters", params.customFieldFilters);
  if (params?.customTagIds?.length) sp.set("customTagIds", params.customTagIds.join(","));
  if (params?.sortBy) sp.set("sortBy", params.sortBy);
  if (params?.sortDir) sp.set("sortDir", params.sortDir);
  const path = `/api/projects/${projectId}/testcases?${sp}`;
  // This function hand-rolls its own fetch (X-Total-Count header, a different error shape) instead
  // of going through api() above, so it needs its own dedupeInFlight call to get the same
  // overlap-collapse — the single-request-heaviest read in the app (suite clicks, filter/page
  // changes, and selectAllMatchingCases' own loop) and the one bypass worth retrofitting.
  return dedupeInFlight(`GET:${path}`, async () => {
    const res = await fetchWithNetworkErrorMessage(`${API_BASE}${path}`, { credentials: "include" });
    if (!res.ok) {
      const err = (await res.json().catch(() => ({}))) as ApiErrorBody;
      throw new Error(formatApiError(res.status, err));
    }
    const list = await res.json();
    const normalizedList = Array.isArray(list) ? list : [];
    const totalHeader = res.headers.get("X-Total-Count");
    let total = totalHeader != null ? parseInt(totalHeader, 10) : normalizedList.length;
    if (Number.isNaN(total)) {
      total = normalizedList.length;
    }
    return { list: normalizedList, total };
  });
}

export async function getTestCase(projectId: string, testcaseId: string): Promise<Record<string, unknown>> {
  return api(`/api/projects/${projectId}/testcases/${testcaseId}`);
}

export async function createTestCase(projectId: string, data: Record<string, unknown>): Promise<{ id: string; externalId: string; title: string; createdAt: string }> {
  return api(`/api/projects/${projectId}/testcases`, { method: "POST", body: data });
}

// Server-side batch creation, used by import. Keep batches at or under the backend's
// MAX_BULK_TESTCASES (500) — larger sheets should be sent as several calls.
export const BULK_CREATE_BATCH_SIZE = 200;

export async function bulkCreateTestCases(
  projectId: string,
  data: { testcases: Record<string, unknown>[]; testcaseIdPrefix?: string }
): Promise<{ created: { id: string; externalId: string; title: string }[]; createdCount: number }> {
  return api(`/api/projects/${projectId}/testcases/bulk-create`, { method: "POST", body: data });
}

export async function updateTestCase(projectId: string, testcaseId: string, data: Record<string, unknown>): Promise<void> {
  await api(`/api/projects/${projectId}/testcases/${testcaseId}`, { method: "PUT", body: data });
}

export async function deleteTestCase(projectId: string, testcaseId: string): Promise<void> {
  await api(`/api/projects/${projectId}/testcases/${testcaseId}`, { method: "DELETE" });
}

export async function duplicateTestCase(projectId: string, testcaseId: string): Promise<{ id: string; externalId: string; title: string }> {
  return api(`/api/projects/${projectId}/testcases/${testcaseId}/duplicate`, { method: "POST" });
}

export async function bulkUpdateTestCases(projectId: string, data: { testcaseIds: string[]; priority?: string; suiteId?: string; status?: string; ownerId?: string; automationStatus?: string; severity?: string; testLayer?: string }): Promise<void> {
  await api(`/api/projects/${projectId}/testcases/bulk-update`, { method: "POST", body: data });
}

export async function bulkDeleteTestCases(projectId: string, data: { testcaseIds: string[] }): Promise<void> {
  await api(`/api/projects/${projectId}/testcases/bulk-delete`, { method: "POST", body: data });
}

export interface TestCaseComment {
  id: string;
  projectId: string;
  testcaseId: string;
  authorId: string;
  authorName: string;
  targetField: string;
  body: string;
  resolved: boolean;
  createdAt: string;
  updatedAt: string;
}

export async function listTestCaseComments(
  projectId: string,
  testcaseId: string
): Promise<{ list: TestCaseComment[]; total: number }> {
  return api(`/api/projects/${projectId}/testcases/${testcaseId}/comments`);
}

export async function createTestCaseComment(
  projectId: string,
  testcaseId: string,
  data: { body: string; targetField?: string; markStatus?: "In Review" | "Approved" }
): Promise<TestCaseComment> {
  return api(`/api/projects/${projectId}/testcases/${testcaseId}/comments`, {
    method: "POST",
    body: data,
  });
}

export async function updateTestCaseComment(
  projectId: string,
  testcaseId: string,
  commentId: string,
  data: { resolved?: boolean; body?: string }
): Promise<TestCaseComment> {
  return api(`/api/projects/${projectId}/testcases/${testcaseId}/comments/${commentId}`, {
    method: "PATCH",
    body: data,
  });
}

export async function deleteTestCaseComment(
  projectId: string,
  testcaseId: string,
  commentId: string
): Promise<void> {
  await api(`/api/projects/${projectId}/testcases/${testcaseId}/comments/${commentId}`, {
    method: "DELETE",
  });
}

// Custom fields (Pro plan feature) ------------------------------------------------

export type CustomFieldType = "text" | "long_text" | "boolean" | "single_select" | "multi_select" | "number" | "date";
export type CustomFieldStatus = "active" | "inactive" | "archived";

export interface CustomFieldOption {
  id: string;
  label: string;
  active: boolean;
  order: number;
}

export interface CustomFieldConfig {
  placeholder?: string | null;
  maxLength?: number | null;
  displayFormat?: "yes_no" | "true_false";
  options?: CustomFieldOption[];
  defaultOptionId?: string | null;
  defaultOptionIds?: string[];
  minSelected?: number | null;
  maxSelected?: number | null;
  min?: number | null;
  max?: number | null;
  decimalsAllowed?: boolean;
  unit?: string | null;
  allowPastDates?: boolean;
  allowFutureDates?: boolean;
  defaultValue?: unknown;
}

export interface CustomFieldDefinition {
  id: string;
  projectId: string;
  key: string;
  name: string;
  description: string | null;
  fieldType: CustomFieldType;
  status: CustomFieldStatus;
  required: boolean;
  displayOrder: number;
  config: CustomFieldConfig;
  isUsed: boolean;
  createdBy: string | null;
  updatedBy: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CustomFieldValue {
  id: string;
  key: string;
  name: string;
  description: string | null;
  fieldType: CustomFieldType;
  status: CustomFieldStatus;
  required: boolean;
  displayOrder: number;
  config: CustomFieldConfig;
  value: unknown;
}

export type CustomFieldFilterOperator =
  | "contains"
  | "does_not_contain"
  | "equals"
  | "is_empty"
  | "is_not_empty"
  | "is"
  | "is_not"
  | "includes_any"
  | "includes_all"
  | "yes"
  | "no"
  | "greater_than"
  | "less_than"
  | "between"
  | "before"
  | "after"
  | "on"
  | "is_overdue";

export interface CustomFieldFilterCondition {
  definitionId: string;
  operator: CustomFieldFilterOperator;
  value?: unknown;
  valueTo?: unknown;
}

export function buildCustomFieldFiltersQueryParam(conditions: CustomFieldFilterCondition[]): string | undefined {
  return conditions.length ? JSON.stringify(conditions) : undefined;
}

export async function listCustomFieldDefinitions(
  projectId: string,
  opts?: { statuses?: CustomFieldStatus[] }
): Promise<CustomFieldDefinition[]> {
  const qs = opts?.statuses?.length ? `?status=${opts.statuses.join(",")}` : "";
  return api<CustomFieldDefinition[]>(`/api/projects/${projectId}/custom-fields/definitions${qs}`);
}

export async function getCustomFieldDefinition(projectId: string, definitionId: string): Promise<CustomFieldDefinition> {
  return api<CustomFieldDefinition>(`/api/projects/${projectId}/custom-fields/definitions/${definitionId}`);
}

export async function createCustomFieldDefinition(
  projectId: string,
  data: {
    name: string;
    description?: string | null;
    fieldType: CustomFieldType;
    required?: boolean;
    active?: boolean;
    config?: CustomFieldConfig;
  }
): Promise<CustomFieldDefinition> {
  return api<CustomFieldDefinition>(`/api/projects/${projectId}/custom-fields/definitions`, { method: "POST", body: data });
}

export async function updateCustomFieldDefinition(
  projectId: string,
  definitionId: string,
  data: Partial<{ name: string; description: string | null; required: boolean; config: CustomFieldConfig }>
): Promise<CustomFieldDefinition> {
  return api<CustomFieldDefinition>(`/api/projects/${projectId}/custom-fields/definitions/${definitionId}`, { method: "PATCH", body: data });
}

export async function reorderCustomFieldDefinitions(projectId: string, orderedIds: string[]): Promise<void> {
  await api(`/api/projects/${projectId}/custom-fields/definitions/reorder`, { method: "POST", body: { orderedIds } });
}

export async function setCustomFieldDefinitionStatus(
  projectId: string,
  definitionId: string,
  status: CustomFieldStatus
): Promise<CustomFieldDefinition> {
  return api<CustomFieldDefinition>(`/api/projects/${projectId}/custom-fields/definitions/${definitionId}/status`, {
    method: "PATCH",
    body: { status }
  });
}

export async function deleteCustomFieldDefinition(projectId: string, definitionId: string): Promise<void> {
  await api(`/api/projects/${projectId}/custom-fields/definitions/${definitionId}`, { method: "DELETE" });
}

export async function restoreCustomFieldDefinition(projectId: string, definitionId: string): Promise<CustomFieldDefinition> {
  return api<CustomFieldDefinition>(`/api/projects/${projectId}/custom-fields/definitions/${definitionId}/restore`, { method: "POST" });
}

export async function addCustomFieldOption(projectId: string, definitionId: string, label: string): Promise<CustomFieldDefinition> {
  return api<CustomFieldDefinition>(`/api/projects/${projectId}/custom-fields/definitions/${definitionId}/options`, {
    method: "POST",
    body: { label }
  });
}

export async function setCustomFieldOptionActive(
  projectId: string,
  definitionId: string,
  optionId: string,
  active: boolean
): Promise<CustomFieldDefinition> {
  return api<CustomFieldDefinition>(`/api/projects/${projectId}/custom-fields/definitions/${definitionId}/options/${optionId}`, {
    method: "PATCH",
    body: { active }
  });
}

export async function getCustomFieldValues(projectId: string, testcaseId: string): Promise<CustomFieldValue[]> {
  return api<CustomFieldValue[]>(`/api/projects/${projectId}/testcases/${testcaseId}/custom-field-values`);
}

/** custom_tags.name is VARCHAR(40). */
export const CUSTOM_TAG_NAME_MAX_LENGTH = 40;

export interface CustomTag {
  id: string;
  projectId: string;
  name: string;
  createdAt: string;
}

export async function listCustomTags(projectId: string): Promise<CustomTag[]> {
  return api<CustomTag[]>(`/api/projects/${projectId}/custom-tags`);
}

export async function createCustomTag(projectId: string, data: { name: string }): Promise<CustomTag> {
  return api<CustomTag>(`/api/projects/${projectId}/custom-tags`, { method: "POST", body: data });
}

export async function updateCustomTag(projectId: string, tagId: string, data: { name: string }): Promise<CustomTag> {
  return api<CustomTag>(`/api/projects/${projectId}/custom-tags/${tagId}`, { method: "PATCH", body: data });
}

export async function deleteCustomTag(projectId: string, tagId: string): Promise<void> {
  await api(`/api/projects/${projectId}/custom-tags/${tagId}`, { method: "DELETE" });
}

export async function getTestCaseTags(projectId: string, testcaseId: string): Promise<CustomTag[]> {
  return api<CustomTag[]>(`/api/projects/${projectId}/testcases/${testcaseId}/tags`);
}

export interface LinkedIssueTaskStatus {
  taskId: string;
  status: string;
}

export async function listLinkedJiraKeys(projectId: string): Promise<{ keys: string[]; counts: Record<string, number>; tasks: Record<string, LinkedIssueTaskStatus> }> {
  return api<{ keys: string[]; counts: Record<string, number>; tasks: Record<string, LinkedIssueTaskStatus> }>(`/api/projects/${projectId}/testcases/linked-jira-keys`);
}

export async function listLinkedLinearKeys(projectId: string): Promise<{ keys: string[]; counts: Record<string, number>; tasks: Record<string, LinkedIssueTaskStatus> }> {
  return api<{ keys: string[]; counts: Record<string, number>; tasks: Record<string, LinkedIssueTaskStatus> }>(`/api/projects/${projectId}/testcases/linked-linear-keys`);
}

/** Notion test cases link by full page id, so `keys` are page ids (a ticket row's `externalId`). */
export async function listLinkedNotionPages(projectId: string): Promise<{ keys: string[]; counts: Record<string, number>; tasks: Record<string, LinkedIssueTaskStatus> }> {
  return api<{ keys: string[]; counts: Record<string, number>; tasks: Record<string, LinkedIssueTaskStatus> }>(`/api/projects/${projectId}/testcases/linked-notion-pages`);
}

// Test case import/export
export interface TestCaseExportFilters {
  suiteId?: string;
  /** Include test cases filed under any descendant of suiteId too, not just suiteId itself. No effect without suiteId. */
  includeDescendants?: boolean;
  status?: string;
  priority?: string;
  type?: string;
  automationStatus?: string;
  jiraIssueKey?: string;
  linearIssueKey?: string;
  notionPageId?: string;
  search?: string;
  /** JSON-stringified CustomFieldFilterCondition[] — see buildCustomFieldFiltersQueryParam(). */
  customFieldFilters?: string;
  /** Custom tag ids — a case matches when it carries any one of them. */
  customTagIds?: string[];
  /**
   * Explicit test case ids — the repository's row checkboxes. When present, the export is scoped
   * to exactly these ids and every other filter field above (suiteId, status, search, ...) is
   * ignored: "export the N I selected" means exactly those rows, not those rows intersected with
   * whatever the filter panel currently shows. See getExportUrl.
   */
  ids?: string[];
  /** Repository table column sort. Omitted keeps the server's default (ID sequence) order. */
  sortBy?: "id" | "title" | "priority";
  sortDir?: "asc" | "desc";
  /** PDF only: include a 3rd manual signature slot for Project Owner (e.g. UAT suites). */
  includePo?: boolean;
  poName?: string;
}

// Mirrors the repository screen's own filters AND its current column sort (see loadSelectedSuiteCases'
// listTestCases call and suiteCasesSort) so "Export" produces exactly what's currently
// selected/filtered/sorted on screen, not the whole project in an unrelated order — an unfiltered,
// unsorted export is still the default when `filters` is omitted.
//
// A non-empty `ids` short-circuits every other filter field: a user who ticked specific rows and
// hit Export means exactly those rows, regardless of the suite/status/search filters still active
// in the panel behind them. The column sort still applies, matching the on-screen row order.
export function getExportUrl(projectId: string, format: "csv" | "xlsx" | "pdf", filters?: TestCaseExportFilters): string {
  const sp = new URLSearchParams();
  if (filters?.ids?.length) {
    sp.set("ids", filters.ids.join(","));
    if (format === "pdf" && filters?.suiteId) sp.set("suiteId", filters.suiteId);
  } else {
    if (filters?.suiteId) sp.set("suiteId", filters.suiteId);
    if (filters?.includeDescendants) sp.set("includeDescendants", "true");
    if (filters?.status) sp.set("status", filters.status);
    if (filters?.priority) sp.set("priority", filters.priority);
    if (filters?.type) sp.set("type", filters.type);
    if (filters?.automationStatus) sp.set("automationStatus", filters.automationStatus);
    if (filters?.jiraIssueKey) sp.set("jiraIssueKey", filters.jiraIssueKey);
    if (filters?.linearIssueKey) sp.set("linearIssueKey", filters.linearIssueKey);
    if (filters?.notionPageId) sp.set("notionPageId", filters.notionPageId);
    if (filters?.search) sp.set("search", filters.search);
    if (filters?.customFieldFilters) sp.set("customFieldFilters", filters.customFieldFilters);
    if (filters?.customTagIds?.length) sp.set("customTagIds", filters.customTagIds.join(","));
  }
  if (filters?.sortBy) sp.set("sortBy", filters.sortBy);
  if (filters?.sortDir) sp.set("sortDir", filters.sortDir);
  if (format === "pdf") {
    if (filters?.includePo !== undefined) sp.set("includePo", filters.includePo ? "true" : "false");
    if (filters?.poName?.trim()) sp.set("poName", filters.poName.trim());
  }
  const qs = sp.toString();
  return `${API_BASE}/api/projects/${projectId}/testcases/export/${format}${qs ? `?${qs}` : ""}`;
}

export function getTemplateUrl(projectId: string, format: "csv" | "xlsx"): string {
  return `${API_BASE}/api/projects/${projectId}/testcases/import/template?format=${format}`;
}

export interface ImportResult {
  imported: number;
  errors: { row: number; message: string }[];
  total: number;
  // Suites the import created a new child under — the caller should expand these in the
  // suite tree so imported subfolders aren't left collapsed and undiscovered.
  expandSuiteIds?: string[];
}

/**
 * One mapped spreadsheet row, ready to insert. `rowNumber` is the line in the user's file, carried
 * through so the server can report an error against the row they can actually go and look at.
 */
export interface ImportTestCaseRow {
  rowNumber: number;
  title: string;
  description?: string;
  preconditions?: string;
  postconditions?: string;
  steps?: { stepNumber: number; action: string; expectedResult: string }[];
  testData?: string;
  priority?: string;
  severity?: string;
  type?: string;
  status?: string;
  suite?: string;
  component?: string;
  estimatedDuration?: string;
  automationStatus?: string;
  attachments?: string;
  // definitionId -> already-coerced value. The modal resolves select labels to option ids before
  // sending, since it is the side that loaded the option lists to build the mapping UI.
  customFieldValues?: Record<string, unknown>;
}

/**
 * Commits a parsed import in one request.
 *
 * The modal used to POST createTestCase per row, which made a large file that many serial round
 * trips — and had the browser paginate the entire project first just to spot duplicate titles. Both
 * of those are the server's job now; the browser still parses the workbook and maps the columns.
 */
export async function importTestCases(
  projectId: string,
  data: { rows: ImportTestCaseRow[]; defaultSuiteId?: string }
): Promise<ImportResult> {
  return api<ImportResult>(`/api/projects/${projectId}/testcases/import`, { method: "POST", body: data });
}

