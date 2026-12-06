import { API_BASE, api, downloadFileFromApi, fetchWithNetworkErrorMessage, formatApiError, type ApiErrorBody } from "./client";

export type DataValidationMode = "table" | "kpi";
export type DataValidationSourceType = "excel" | "csv" | "screenshot";
export type DataValidationRunStatus = "draft" | "processing" | "passed" | "failed" | "error";
export type DataValidationDiffStatus = "matched" | "mismatch" | "missing_in_ui" | "extra_in_ui";
export type DataValidationTriageStatus = "open" | "accepted" | "bug_created";
export type DataValidationToleranceType = "exact" | "absolute" | "percent";

export interface ColumnMappingRule {
  uiColumn: string;
  refColumn: string;
  confidence?: number;
}

export interface NormalizationConfig {
  trimWhitespace: boolean;
  caseInsensitiveText: boolean;
  parseNumbers: boolean;
  stripCurrencySymbols: boolean;
  normalizePercentages: boolean;
  normalizeDates: boolean;
}

export interface ToleranceRule {
  type: DataValidationToleranceType;
  value: number;
}

export interface DataValidationConfig {
  columnMappings: ColumnMappingRule[];
  keyColumns: string[];
  normalization: NormalizationConfig;
  tolerance: ToleranceRule;
}

export interface DataValidationRunSummary {
  matchRate: number;
  totalItems: number;
  matchedCount: number;
  mismatchCount: number;
  missingInUiCount: number;
  extraInUiCount: number;
  isTruncatedMatchedInDb: boolean;
}

export interface DataValidationSuiteRecord {
  id: string;
  projectId: string;
  name: string;
  description: string | null;
  dataMode: DataValidationMode;
  config: DataValidationConfig;
  createdBy: string | null;
  updatedBy: string | null;
  createdAt: string;
  updatedAt: string;
  latestRun: {
    id: string;
    status: DataValidationRunStatus;
    summary: DataValidationRunSummary | null;
    createdAt: string;
    completedAt: string | null;
  } | null;
}

export interface DataValidationRunRecord {
  id: string;
  suiteId: string;
  projectId: string;
  status: DataValidationRunStatus;
  uiSourceType: DataValidationSourceType;
  refSourceType: DataValidationSourceType;
  uiSourceMeta: {
    fileNames?: string[];
    totalBytes?: number;
    rowCount?: number;
    colCount?: number;
    selectedSheet?: string;
  };
  refSourceMeta: {
    fileNames?: string[];
    totalBytes?: number;
    rowCount?: number;
    colCount?: number;
    selectedSheet?: string;
  };
  configSnapshot: DataValidationConfig;
  summary: DataValidationRunSummary;
  errorMessage: string | null;
  createdBy: string | null;
  createdAt: string;
  completedAt: string | null;
}

export interface FieldDiffDetail {
  uiColumn: string;
  refColumn: string;
  uiRaw: string;
  refRaw: string;
  uiNormalized: string | number | null;
  refNormalized: string | number | null;
  diff: number | null;
  diffPercent: number | null;
  isMatch: boolean;
}

export interface DataValidationDiffItemRecord {
  id: string;
  runId: string;
  seqNo: number;
  rowKey: string;
  status: DataValidationDiffStatus;
  triageStatus: DataValidationTriageStatus;
  bugId: string | null;
  bugExternalId?: string | null;
  uiValues: Record<string, string>;
  refValues: Record<string, string>;
  fieldDiffs: FieldDiffDetail[];
}

export interface ExtractSourceResponse {
  extractionToken: string;
  sourceType: DataValidationSourceType;
  dataMode: DataValidationMode;
  headers: string[];
  previewRows: Array<Record<string, string>>;
  totalRows: number;
  availableSheets?: string[];
  selectedSheet?: string;
  sourceMeta: {
    fileNames: string[];
    totalBytes: number;
    rowCount: number;
    colCount: number;
    selectedSheet?: string;
  };
}

export async function listDataValidationSuites(
  projectId: string
): Promise<{ list: DataValidationSuiteRecord[] }> {
  return api<{ list: DataValidationSuiteRecord[] }>(
    `/api/projects/${projectId}/data-validation/suites`
  );
}

export async function getDataValidationSuite(
  projectId: string,
  suiteId: string
): Promise<{ suite: DataValidationSuiteRecord }> {
  return api<{ suite: DataValidationSuiteRecord }>(
    `/api/projects/${projectId}/data-validation/suites/${suiteId}`
  );
}

export async function createDataValidationSuite(
  projectId: string,
  body: {
    name: string;
    description?: string | null;
    dataMode: DataValidationMode;
    config?: Partial<DataValidationConfig>;
  }
): Promise<{ suite: DataValidationSuiteRecord }> {
  return api<{ suite: DataValidationSuiteRecord }>(
    `/api/projects/${projectId}/data-validation/suites`,
    { method: "POST", body }
  );
}

export async function updateDataValidationSuite(
  projectId: string,
  suiteId: string,
  body: {
    name?: string;
    description?: string | null;
    config?: Partial<DataValidationConfig>;
  }
): Promise<{ suite: DataValidationSuiteRecord }> {
  return api<{ suite: DataValidationSuiteRecord }>(
    `/api/projects/${projectId}/data-validation/suites/${suiteId}`,
    { method: "PATCH", body }
  );
}

export async function deleteDataValidationSuite(
  projectId: string,
  suiteId: string
): Promise<{ deleted: true }> {
  return api<{ deleted: true }>(
    `/api/projects/${projectId}/data-validation/suites/${suiteId}`,
    { method: "DELETE" }
  );
}

export async function extractDataValidationSource(params: {
  projectId: string;
  sourceKind: "spreadsheet" | "screenshot";
  dataMode: DataValidationMode;
  files: File[];
  sheetName?: string;
}): Promise<ExtractSourceResponse> {
  const form = new FormData();
  form.append("sourceKind", params.sourceKind);
  form.append("dataMode", params.dataMode);
  if (params.sheetName) {
    form.append("sheetName", params.sheetName);
  }
  for (const file of params.files) {
    form.append("files", file);
  }

  const res = await fetchWithNetworkErrorMessage(
    `${API_BASE}/api/projects/${params.projectId}/data-validation/runs/extract`,
    {
      method: "POST",
      credentials: "include",
      body: form
    }
  );
  const body = (await res.json().catch(() => ({}))) as ExtractSourceResponse & ApiErrorBody;
  if (!res.ok) {
    throw new Error(formatApiError(res.status, body));
  }
  return body;
}

export async function reselectDataValidationSheet(params: {
  projectId: string;
  extractionToken: string;
  sheetName: string;
}): Promise<ExtractSourceResponse> {
  return api<ExtractSourceResponse>(
    `/api/projects/${params.projectId}/data-validation/runs/extract/reselect-sheet`,
    {
      method: "POST",
      body: {
        extractionToken: params.extractionToken,
        sheetName: params.sheetName
      }
    }
  );
}

export async function suggestDataValidationMapping(params: {
  projectId: string;
  dataMode: DataValidationMode;
  uiHeaders: string[];
  refHeaders: string[];
  uiSampleRows?: Array<Record<string, string>>;
}): Promise<{
  columnMappings: ColumnMappingRule[];
  suggestedKeyColumns: string[];
}> {
  return api<{
    columnMappings: ColumnMappingRule[];
    suggestedKeyColumns: string[];
  }>(`/api/projects/${params.projectId}/data-validation/auto-map`, {
    method: "POST",
    body: {
      dataMode: params.dataMode,
      uiHeaders: params.uiHeaders,
      refHeaders: params.refHeaders,
      uiSampleRows: params.uiSampleRows
    }
  });
}

export async function listDataValidationRuns(
  projectId: string,
  suiteId: string,
  limit = 30
): Promise<{ list: DataValidationRunRecord[] }> {
  return api<{ list: DataValidationRunRecord[] }>(
    `/api/projects/${projectId}/data-validation/suites/${suiteId}/runs?limit=${limit}`
  );
}

export async function executeDataValidationRun(params: {
  projectId: string;
  suiteId: string;
  uiExtractionToken: string;
  refExtractionToken: string;
  uiPreviewEdits?: Array<Record<string, string>>;
  refPreviewEdits?: Array<Record<string, string>>;
  config: Partial<DataValidationConfig>;
  saveConfigToSuite?: boolean;
}): Promise<{ run: DataValidationRunRecord }> {
  return api<{ run: DataValidationRunRecord }>(
    `/api/projects/${params.projectId}/data-validation/suites/${params.suiteId}/runs`,
    {
      method: "POST",
      body: {
        uiExtractionToken: params.uiExtractionToken,
        refExtractionToken: params.refExtractionToken,
        uiPreviewEdits: params.uiPreviewEdits,
        refPreviewEdits: params.refPreviewEdits,
        config: params.config,
        saveConfigToSuite: params.saveConfigToSuite
      }
    }
  );
}

export async function getDataValidationRun(
  projectId: string,
  runId: string
): Promise<{ run: DataValidationRunRecord; suite: DataValidationSuiteRecord }> {
  return api<{ run: DataValidationRunRecord; suite: DataValidationSuiteRecord }>(
    `/api/projects/${projectId}/data-validation/runs/${runId}`
  );
}

export async function listDataValidationRunItems(params: {
  projectId: string;
  runId: string;
  status?: string;
  search?: string;
  cursor?: number;
  limit?: number;
}): Promise<{
  items: DataValidationDiffItemRecord[];
  nextCursor: number | null;
}> {
  const qs = new URLSearchParams();
  if (params.status && params.status !== "all") qs.set("status", params.status);
  if (params.search?.trim()) qs.set("search", params.search.trim());
  if (params.cursor && params.cursor > 0) qs.set("cursor", String(params.cursor));
  if (params.limit) qs.set("limit", String(params.limit));
  const suffix = qs.toString() ? `?${qs.toString()}` : "";
  return api<{ items: DataValidationDiffItemRecord[]; nextCursor: number | null }>(
    `/api/projects/${params.projectId}/data-validation/runs/${params.runId}/items${suffix}`
  );
}

export async function updateDataValidationItemTriage(params: {
  projectId: string;
  runId: string;
  itemId: string;
  triageStatus: "open" | "accepted";
}): Promise<{ item: DataValidationDiffItemRecord }> {
  return api<{ item: DataValidationDiffItemRecord }>(
    `/api/projects/${params.projectId}/data-validation/runs/${params.runId}/items/${params.itemId}`,
    { method: "PATCH", body: { triageStatus: params.triageStatus } }
  );
}

export async function createBugFromDataValidationItem(params: {
  projectId: string;
  runId: string;
  itemId: string;
  title?: string;
  severity?: string;
  priority?: string;
  notes?: string;
}): Promise<{
  item: DataValidationDiffItemRecord;
  bug: { id: string; externalId?: string | null };
}> {
  return api<{
    item: DataValidationDiffItemRecord;
    bug: { id: string; externalId?: string | null };
  }>(
    `/api/projects/${params.projectId}/data-validation/runs/${params.runId}/items/${params.itemId}/create-bug`,
    {
      method: "POST",
      body: {
        title: params.title,
        severity: params.severity,
        priority: params.priority,
        notes: params.notes
      }
    }
  );
}

export async function downloadDataValidationExport(
  projectId: string,
  runId: string,
  format: "csv" | "xlsx" | "pdf",
  fallbackName = `data-validation.${format}`
): Promise<void> {
  return downloadFileFromApi(
    `/api/projects/${projectId}/data-validation/runs/${runId}/export?format=${format}`,
    fallbackName
  );
}
