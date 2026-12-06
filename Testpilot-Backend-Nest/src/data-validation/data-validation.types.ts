export type DataValidationMode = "table" | "kpi";
export type DataValidationSourceType = "excel" | "csv" | "screenshot";
export type DataValidationRunStatus = "draft" | "processing" | "passed" | "failed" | "error";
export type DataValidationDiffStatus = "matched" | "mismatch" | "missing_in_ui" | "extra_in_ui";
export type DataValidationTriageStatus = "open" | "accepted" | "bug_created";
export type DataValidationToleranceType = "exact" | "absolute" | "percent";

export const MAX_SPREADSHEET_BYTES = 10 * 1024 * 1024; // 10 MB
export const MAX_UNCOMPRESSED_XLSX_BYTES = 35 * 1024 * 1024; // 35 MB zip-bomb cap
export const MAX_XLSX_ZIP_ENTRIES = 500;
export const MAX_SCREENSHOT_BYTES = 5 * 1024 * 1024; // 5 MB per image
export const MAX_SCREENSHOT_FILES = 5;
export const MAX_TABLE_ROWS = 50_000;
export const MAX_TABLE_COLS = 100;
export const MAX_PREVIEW_ROWS = 100;
export const MAX_MATCHED_DB_ITEMS = 2_000;
export const CHUNK_YIELD_ROWS = 1_000;
export const BULK_INSERT_BATCH_SIZE = 1_000;
export const MAX_CELL_LENGTH = 4_000;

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
  keyColumns: string[]; // UI column names acting as primary/composite key (for 'table' mode)
  normalization: NormalizationConfig;
  tolerance: ToleranceRule;
}

export interface ExtractedDataset {
  dataMode: DataValidationMode;
  sourceType: DataValidationSourceType;
  headers: string[];
  rows: Array<Record<string, string>>;
  totalRows: number;
  availableSheets?: string[];
  selectedSheet?: string;
  storageKeys?: string[];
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
    storageKeys: string[];
  };
}

export interface AutoMapSuggestionResponse {
  columnMappings: ColumnMappingRule[];
  suggestedKeyColumns: string[];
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

export interface ComputedDiffItem {
  seqNo: number;
  rowKey: string;
  status: DataValidationDiffStatus;
  uiValues: Record<string, string>;
  refValues: Record<string, string>;
  fieldDiffs: FieldDiffDetail[];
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
  uiSourceMeta: Record<string, unknown>;
  refSourceMeta: Record<string, unknown>;
  configSnapshot: DataValidationConfig;
  summary: DataValidationRunSummary;
  errorMessage: string | null;
  createdBy: string | null;
  createdAt: string;
  completedAt: string | null;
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

export const DEFAULT_NORMALIZATION_CONFIG: NormalizationConfig = {
  trimWhitespace: true,
  caseInsensitiveText: true,
  parseNumbers: true,
  stripCurrencySymbols: true,
  normalizePercentages: true,
  normalizeDates: true
};

export const DEFAULT_VALIDATION_CONFIG: DataValidationConfig = {
  columnMappings: [],
  keyColumns: [],
  normalization: DEFAULT_NORMALIZATION_CONFIG,
  tolerance: { type: "exact", value: 0 }
};
