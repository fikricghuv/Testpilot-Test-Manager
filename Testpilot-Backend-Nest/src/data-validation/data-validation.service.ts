import {
  BadRequestException,
  ForbiddenException,
  forwardRef,
  Inject,
  Injectable,
  Logger,
  NotFoundException
} from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { DatabaseService } from "../database/database.service";
import { isUuid, LegacyService } from "../legacy/legacy.service";
import { PlanLimitsService } from "../plan-limits/plan-limits.service";
import { RateLimit, RateLimitService } from "../rate-limit/rate-limit.service";
import { StorageService } from "../storage/storage.service";
import { ComparisonEngineService } from "./comparison-engine.service";
import { DataParserService, sanitizeCellText, sanitizeHeaderName } from "./data-parser.service";
import {
  AutoMapSuggestionResponse,
  BULK_INSERT_BATCH_SIZE,
  ColumnMappingRule,
  ComputedDiffItem,
  DataValidationConfig,
  DataValidationDiffItemRecord,
  DataValidationDiffStatus,
  DataValidationMode,
  DataValidationRunRecord,
  DataValidationRunStatus,
  DataValidationRunSummary,
  DataValidationSourceType,
  DataValidationSuiteRecord,
  DataValidationToleranceType,
  DataValidationTriageStatus,
  DEFAULT_NORMALIZATION_CONFIG,
  DEFAULT_VALIDATION_CONFIG,
  ExtractedDataset,
  ExtractSourceResponse,
  FieldDiffDetail,
  MAX_MATCHED_DB_ITEMS,
  MAX_PREVIEW_ROWS,
  MAX_SCREENSHOT_FILES,
  MAX_TABLE_COLS,
  MAX_TABLE_ROWS
} from "./data-validation.types";
import { DataValidationExportService } from "./export.service";
import { MappingService } from "./mapping.service";
import { sniffImageMimeType, VisionExtractorService } from "./vision-extractor.service";

const VISION_EXTRACT_RATE_LIMIT: RateLimit = {
  bucket: "dv-vision-extract",
  limit: 20,
  windowSeconds: 5 * 60,
  perIp: false
};

interface SuiteDbRow {
  id: string;
  project_id: string;
  name: string;
  description: string | null;
  data_mode: DataValidationMode;
  config_json: Partial<DataValidationConfig> | null;
  created_by: string | null;
  updated_by: string | null;
  created_at: Date | string;
  updated_at: Date | string;
  latest_run_id?: string | null;
  latest_run_status?: DataValidationRunStatus | null;
  latest_run_summary?: DataValidationRunSummary | null;
  latest_run_created_at?: Date | string | null;
  latest_run_completed_at?: Date | string | null;
}

interface RunDbRow {
  id: string;
  suite_id: string;
  project_id: string;
  status: DataValidationRunStatus;
  ui_source_type: DataValidationSourceType;
  ref_source_type: DataValidationSourceType;
  ui_source_meta: Record<string, unknown> | null;
  ref_source_meta: Record<string, unknown> | null;
  config_snapshot_json: Partial<DataValidationConfig> | null;
  extracted_payload_key: string | null;
  preview_sample_json: Record<string, unknown> | null;
  summary_json: Partial<DataValidationRunSummary> | null;
  error_message: string | null;
  created_by: string | null;
  created_at: Date | string;
  completed_at: Date | string | null;
}

interface DiffItemDbRow {
  id: string;
  run_id: string;
  seq_no: number;
  row_key: string;
  status: DataValidationDiffStatus;
  triage_status: DataValidationTriageStatus;
  bug_id: string | null;
  bug_external_id?: string | null;
  ui_values: Record<string, string> | null;
  ref_values: Record<string, string> | null;
  field_diffs: FieldDiffDetail[] | null;
}

interface StoredExtractionBundle {
  projectId: string;
  organizationId: string;
  createdAt: string;
  dataset: ExtractedDataset;
  sourceMeta: ExtractSourceResponse["sourceMeta"];
}

function toIso(val: Date | string | null | undefined): string | null {
  if (!val) return null;
  return val instanceof Date ? val.toISOString() : String(val);
}

export function sanitizeValidationConfig(raw: unknown, dataMode: DataValidationMode): DataValidationConfig {
  const obj = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};

  const rawMappings = Array.isArray(obj.columnMappings) ? obj.columnMappings.slice(0, MAX_TABLE_COLS) : [];
  const seenUi = new Set<string>();
  const columnMappings: ColumnMappingRule[] = [];
  for (const item of rawMappings) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const uiColumn = String(rec.uiColumn ?? "").trim().slice(0, 120);
    const refColumn = String(rec.refColumn ?? "").trim().slice(0, 120);
    if (!uiColumn || !refColumn || seenUi.has(uiColumn)) continue;
    seenUi.add(uiColumn);
    const conf = typeof rec.confidence === "number" && Number.isFinite(rec.confidence) ? rec.confidence : undefined;
    columnMappings.push({ uiColumn, refColumn, ...(conf !== undefined ? { confidence: conf } : {}) });
  }

  const rawKeys = Array.isArray(obj.keyColumns) ? obj.keyColumns.slice(0, 20) : [];
  const keyColumns =
    dataMode === "kpi"
      ? ["metric"]
      : Array.from(
          new Set(
            rawKeys
              .map((k) => String(k ?? "").trim().slice(0, 120))
              .filter(Boolean)
          )
        );

  const rawNorm =
    obj.normalization && typeof obj.normalization === "object" && !Array.isArray(obj.normalization)
      ? (obj.normalization as Record<string, unknown>)
      : {};
  const normalization = {
    trimWhitespace: typeof rawNorm.trimWhitespace === "boolean" ? rawNorm.trimWhitespace : DEFAULT_NORMALIZATION_CONFIG.trimWhitespace,
    caseInsensitiveText: typeof rawNorm.caseInsensitiveText === "boolean" ? rawNorm.caseInsensitiveText : DEFAULT_NORMALIZATION_CONFIG.caseInsensitiveText,
    parseNumbers: typeof rawNorm.parseNumbers === "boolean" ? rawNorm.parseNumbers : DEFAULT_NORMALIZATION_CONFIG.parseNumbers,
    stripCurrencySymbols: typeof rawNorm.stripCurrencySymbols === "boolean" ? rawNorm.stripCurrencySymbols : DEFAULT_NORMALIZATION_CONFIG.stripCurrencySymbols,
    normalizePercentages: typeof rawNorm.normalizePercentages === "boolean" ? rawNorm.normalizePercentages : DEFAULT_NORMALIZATION_CONFIG.normalizePercentages,
    normalizeDates: typeof rawNorm.normalizeDates === "boolean" ? rawNorm.normalizeDates : DEFAULT_NORMALIZATION_CONFIG.normalizeDates
  };

  const rawTol =
    obj.tolerance && typeof obj.tolerance === "object" && !Array.isArray(obj.tolerance)
      ? (obj.tolerance as Record<string, unknown>)
      : {};
  const tolTypeRaw = String(rawTol.type ?? "exact");
  const tolType: DataValidationToleranceType =
    tolTypeRaw === "absolute" || tolTypeRaw === "percent" ? tolTypeRaw : "exact";
  const tolValueNum = Number(rawTol.value ?? 0);
  const tolValue = Number.isFinite(tolValueNum) && tolValueNum >= 0 && tolValueNum <= 1e9 ? tolValueNum : 0;

  return {
    columnMappings:
      dataMode === "kpi" && columnMappings.length === 0
        ? [
            { uiColumn: "metric", refColumn: "metric", confidence: 1 },
            { uiColumn: "value", refColumn: "value", confidence: 1 }
          ]
        : columnMappings,
    keyColumns,
    normalization,
    tolerance: { type: tolType, value: tolType === "exact" ? 0 : tolValue }
  };
}

@Injectable()
export class DataValidationService {
  private readonly logger = new Logger(DataValidationService.name);

  constructor(
    private readonly db: DatabaseService,
    @Inject(forwardRef(() => LegacyService))
    private readonly legacy: LegacyService,
    private readonly storage: StorageService,
    private readonly rateLimit: RateLimitService,
    private readonly planLimits: PlanLimitsService,
    private readonly parser: DataParserService,
    private readonly vision: VisionExtractorService,
    private readonly mapper: MappingService,
    private readonly engine: ComparisonEngineService,
    private readonly exporter: DataValidationExportService
  ) {}

  private assertUuid(id: string, label: string): void {
    if (!isUuid(id)) {
      throw new NotFoundException({ error: `${label} not found.` });
    }
  }

  private async requireReadAccess(userId: string | null | undefined, projectId: string): Promise<{
    id: string;
    organizationId: string;
    callerRole: string;
  }> {
    const project = await this.legacy.requireProjectAccess(userId, projectId);
    const rec = project as Record<string, unknown>;
    return {
      id: String(rec.id),
      organizationId: String(rec.organization_id),
      callerRole: this.legacy.normalizeRole(String(rec.caller_role || ""))
    };
  }

  private async requireWriteAccess(userId: string | null | undefined, projectId: string): Promise<{
    id: string;
    organizationId: string;
    callerRole: string;
    uid: string;
  }> {
    const uid = this.legacy.requireSession(userId);
    const access = await this.requireReadAccess(uid, projectId);
    if (access.callerRole !== "owner" && access.callerRole !== "manager" && access.callerRole !== "team_lead" && access.callerRole !== "qa_engineer") {
      throw new ForbiddenException({
        error: "You do not have permission to modify Data Validation suites or runs in this project."
      });
    }
    return { ...access, uid };
  }

  private mapSuiteRow(row: SuiteDbRow): DataValidationSuiteRecord {
    return {
      id: row.id,
      projectId: row.project_id,
      name: row.name,
      description: row.description,
      dataMode: row.data_mode,
      config: sanitizeValidationConfig(row.config_json ?? DEFAULT_VALIDATION_CONFIG, row.data_mode),
      createdBy: row.created_by,
      updatedBy: row.updated_by,
      createdAt: toIso(row.created_at) ?? new Date().toISOString(),
      updatedAt: toIso(row.updated_at) ?? new Date().toISOString(),
      latestRun: row.latest_run_id
        ? {
            id: row.latest_run_id,
            status: row.latest_run_status ?? "draft",
            summary: row.latest_run_summary ?? null,
            createdAt: toIso(row.latest_run_created_at) ?? new Date().toISOString(),
            completedAt: toIso(row.latest_run_completed_at)
          }
        : null
    };
  }

  private mapRunRow(row: RunDbRow, dataMode: DataValidationMode = "table"): DataValidationRunRecord {
    const rawSum = row.summary_json ?? {};
    return {
      id: row.id,
      suiteId: row.suite_id,
      projectId: row.project_id,
      status: row.status,
      uiSourceType: row.ui_source_type,
      refSourceType: row.ref_source_type,
      uiSourceMeta: row.ui_source_meta ?? {},
      refSourceMeta: row.ref_source_meta ?? {},
      configSnapshot: sanitizeValidationConfig(row.config_snapshot_json ?? DEFAULT_VALIDATION_CONFIG, dataMode),
      summary: {
        matchRate: Number(rawSum.matchRate ?? 0),
        totalItems: Number(rawSum.totalItems ?? 0),
        matchedCount: Number(rawSum.matchedCount ?? 0),
        mismatchCount: Number(rawSum.mismatchCount ?? 0),
        missingInUiCount: Number(rawSum.missingInUiCount ?? 0),
        extraInUiCount: Number(rawSum.extraInUiCount ?? 0),
        isTruncatedMatchedInDb: Boolean(rawSum.isTruncatedMatchedInDb)
      },
      errorMessage: row.error_message,
      createdBy: row.created_by,
      createdAt: toIso(row.created_at) ?? new Date().toISOString(),
      completedAt: toIso(row.completed_at)
    };
  }

  private mapDiffItemRow(row: DiffItemDbRow): DataValidationDiffItemRecord {
    return {
      id: row.id,
      runId: row.run_id,
      seqNo: row.seq_no,
      rowKey: row.row_key,
      status: row.status,
      triageStatus: row.triage_status,
      bugId: row.bug_id,
      bugExternalId: row.bug_external_id ?? null,
      uiValues: row.ui_values ?? {},
      refValues: row.ref_values ?? {},
      fieldDiffs: Array.isArray(row.field_diffs) ? row.field_diffs : []
    };
  }

  async listSuites(
    userId: string | null | undefined,
    projectId: string
  ): Promise<{ list: DataValidationSuiteRecord[] }> {
    const access = await this.requireReadAccess(userId, projectId);
    const { rows } = await this.db.query<SuiteDbRow>(
      `SELECT s.*,
              lr.id AS latest_run_id,
              lr.status AS latest_run_status,
              lr.summary_json AS latest_run_summary,
              lr.created_at AS latest_run_created_at,
              lr.completed_at AS latest_run_completed_at
         FROM data_validation_suites s
         LEFT JOIN LATERAL (
           SELECT r.id, r.status, r.summary_json, r.created_at, r.completed_at
             FROM data_validation_runs r
            WHERE r.suite_id = s.id AND r.project_id = $1
            ORDER BY r.created_at DESC, r.id DESC
            LIMIT 1
         ) lr ON TRUE
        WHERE s.project_id = $1 AND s.deleted_at IS NULL
        ORDER BY s.updated_at DESC, s.id DESC
        LIMIT 200`,
      [access.id]
    );
    return { list: rows.map((r) => this.mapSuiteRow(r)) };
  }

  async getSuite(
    userId: string | null | undefined,
    projectId: string,
    suiteId: string
  ): Promise<{ suite: DataValidationSuiteRecord }> {
    const access = await this.requireReadAccess(userId, projectId);
    this.assertUuid(suiteId, "Validation suite");

    const { rows } = await this.db.query<SuiteDbRow>(
      `SELECT s.*,
              lr.id AS latest_run_id,
              lr.status AS latest_run_status,
              lr.summary_json AS latest_run_summary,
              lr.created_at AS latest_run_created_at,
              lr.completed_at AS latest_run_completed_at
         FROM data_validation_suites s
         LEFT JOIN LATERAL (
           SELECT r.id, r.status, r.summary_json, r.created_at, r.completed_at
             FROM data_validation_runs r
            WHERE r.suite_id = s.id AND r.project_id = $1
            ORDER BY r.created_at DESC, r.id DESC
            LIMIT 1
         ) lr ON TRUE
        WHERE s.id = $2 AND s.project_id = $1 AND s.deleted_at IS NULL`,
      [access.id, suiteId]
    );
    if (!rows[0]) {
      throw new NotFoundException({ error: "Validation suite not found." });
    }
    return { suite: this.mapSuiteRow(rows[0]) };
  }

  async createSuite(
    userId: string | null | undefined,
    projectId: string,
    body: {
      name?: string;
      description?: string | null;
      dataMode?: DataValidationMode;
      config?: Partial<DataValidationConfig>;
    }
  ): Promise<{ suite: DataValidationSuiteRecord }> {
    const access = await this.requireWriteAccess(userId, projectId);
    const name = String(body?.name ?? "").trim();
    if (!name) {
      throw new BadRequestException({ error: "Suite name is required." });
    }
    if (name.length > 255) {
      throw new BadRequestException({ error: "Suite name must be 255 characters or fewer." });
    }
    const description = body?.description ? String(body.description).trim().slice(0, 2000) : null;
    const dataMode: DataValidationMode = body?.dataMode === "kpi" ? "kpi" : "table";
    const config = sanitizeValidationConfig(body?.config ?? DEFAULT_VALIDATION_CONFIG, dataMode);

    const { rows } = await this.db.query<SuiteDbRow>(
      `INSERT INTO data_validation_suites (project_id, name, description, data_mode, config_json, created_by, updated_by)
       VALUES ($1, $2, $3, $4, $5::jsonb, $6, $6)
       RETURNING *`,
      [access.id, name, description, dataMode, JSON.stringify(config), access.uid]
    );
    return { suite: this.mapSuiteRow(rows[0]) };
  }

  async updateSuite(
    userId: string | null | undefined,
    projectId: string,
    suiteId: string,
    body: {
      name?: string;
      description?: string | null;
      config?: Partial<DataValidationConfig>;
    }
  ): Promise<{ suite: DataValidationSuiteRecord }> {
    const access = await this.requireWriteAccess(userId, projectId);
    this.assertUuid(suiteId, "Validation suite");

    const existingRes = await this.db.query<SuiteDbRow>(
      "SELECT * FROM data_validation_suites WHERE id = $1 AND project_id = $2 AND deleted_at IS NULL",
      [suiteId, access.id]
    );
    const current = existingRes.rows[0];
    if (!current) {
      throw new NotFoundException({ error: "Validation suite not found." });
    }

    const name = body.name !== undefined ? String(body.name).trim() : current.name;
    if (!name || name.length > 255) {
      throw new BadRequestException({ error: "Suite name must be between 1 and 255 characters." });
    }
    const description =
      body.description !== undefined
        ? body.description
          ? String(body.description).trim().slice(0, 2000)
          : null
        : current.description;
    const config =
      body.config !== undefined
        ? sanitizeValidationConfig(body.config, current.data_mode)
        : sanitizeValidationConfig(current.config_json, current.data_mode);

    await this.db.query(
      `UPDATE data_validation_suites
          SET name = $1, description = $2, config_json = $3::jsonb, updated_by = $4, updated_at = now()
        WHERE id = $5 AND project_id = $6`,
      [name, description, JSON.stringify(config), access.uid, suiteId, access.id]
    );
    return this.getSuite(access.uid, access.id, suiteId);
  }

  async deleteSuite(
    userId: string | null | undefined,
    projectId: string,
    suiteId: string
  ): Promise<{ deleted: true }> {
    const access = await this.requireWriteAccess(userId, projectId);
    this.assertUuid(suiteId, "Validation suite");

    // Collect storage keys from runs so we can purge disk/S3 files asynchronously
    const runsRes = await this.db.query<{
      extracted_payload_key: string | null;
      ui_source_meta: Record<string, unknown> | null;
      ref_source_meta: Record<string, unknown> | null;
    }>(
      "SELECT extracted_payload_key, ui_source_meta, ref_source_meta FROM data_validation_runs WHERE suite_id = $1 AND project_id = $2",
      [suiteId, access.id]
    );

    const updateRes = await this.db.query(
      `UPDATE data_validation_suites
          SET deleted_at = now(), updated_by = $1, updated_at = now()
        WHERE id = $2 AND project_id = $3 AND deleted_at IS NULL
        RETURNING id`,
      [access.uid, suiteId, access.id]
    );
    if (!updateRes.rows[0]) {
      throw new NotFoundException({ error: "Validation suite not found." });
    }

    const keysToPurge = new Set<string>();
    for (const r of runsRes.rows) {
      if (r.extracted_payload_key) keysToPurge.add(r.extracted_payload_key);
      const uiKeys = Array.isArray(r.ui_source_meta?.storageKeys) ? r.ui_source_meta.storageKeys : [];
      const refKeys = Array.isArray(r.ref_source_meta?.storageKeys) ? r.ref_source_meta.storageKeys : [];
      for (const k of [...uiKeys, ...refKeys]) {
        if (typeof k === "string" && k.startsWith(`data-validation/${access.organizationId}/${access.id}/`)) {
          keysToPurge.add(k);
        }
      }
    }
    void Promise.all(Array.from(keysToPurge).map((k) => this.storage.delete(k).catch(() => undefined)));

    return { deleted: true };
  }

  /**
   * Parses uploaded Excel/CSV or extracts Screenshot(s) via AI Vision, stores the normalized dataset
   * in StorageService under a tenant-scoped UUID token, and returns a capped 100-row preview.
   */
  async extractSource(params: {
    userId: string | null | undefined;
    projectId: string;
    sourceKind: "spreadsheet" | "screenshot";
    dataMode: DataValidationMode;
    sheetName?: string;
    files: Array<{ originalname: string; mimetype: string; buffer: Buffer; size: number }>;
  }): Promise<ExtractSourceResponse> {
    const { userId, projectId, sourceKind, dataMode, sheetName, files } = params;
    const access = await this.requireWriteAccess(userId, projectId);

    if (!files || files.length === 0) {
      throw new BadRequestException({ error: "Please select a file or screenshot to upload." });
    }

    const totalIncomingBytes = files.reduce((acc, f) => acc + (f.buffer?.length ?? 0), 0);
    await this.planLimits.assertStorageAvailable(access.organizationId, totalIncomingBytes);

    let dataset: ExtractedDataset;
    const uploadedStorageKeys: string[] = [];

    if (sourceKind === "screenshot") {
      if (files.length > MAX_SCREENSHOT_FILES) {
        throw new BadRequestException({
          error: `At most ${MAX_SCREENSHOT_FILES} screenshots can be extracted at once.`
        });
      }
      await this.rateLimit.hit(VISION_EXTRACT_RATE_LIMIT, `${access.uid}:${access.id}`);

      // Validate magic bytes & store original screenshot evidence with UUID-only storage keys
      const imageParts = [];
      for (const f of files) {
        const mime = sniffImageMimeType(f.buffer);
        const ext = mime === "image/png" ? "png" : mime === "image/webp" ? "webp" : "jpg";
        const key = `data-validation/${access.organizationId}/${access.id}/screenshots/${randomUUID()}.${ext}`;
        await this.storage.put(key, f.buffer, mime);
        uploadedStorageKeys.push(key);
        imageParts.push({
          buffer: f.buffer,
          fileName: String(f.originalname || `screenshot.${ext}`).slice(0, 120),
          mimeType: mime
        });
      }

      try {
        dataset = await this.vision.extractFromScreenshots({
          projectId: access.id,
          dataMode,
          images: imageParts
        });
      } catch (err) {
        // Clean up stored screenshots if extraction fails so failed attempts don't leak storage
        void Promise.all(uploadedStorageKeys.map((k) => this.storage.delete(k).catch(() => undefined)));
        throw err;
      }
    } else {
      if (files.length > 1) {
        throw new BadRequestException({ error: "Please upload one Excel (.xlsx) or CSV (.csv) file per panel." });
      }
      const file = files[0];
      dataset = await this.parser.parseFile({
        buffer: file.buffer,
        fileName: file.originalname,
        mimeType: file.mimetype,
        dataMode,
        sheetName
      });
      // Keep original .xlsx so QA can switch sheet without re-uploading if needed
      if (dataset.sourceType === "excel") {
        const rawKey = `data-validation/${access.organizationId}/${access.id}/spreadsheets/${randomUUID()}.xlsx`;
        await this.storage.put(
          rawKey,
          file.buffer,
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        );
        uploadedStorageKeys.push(rawKey);
      }
    }

    const extractionToken = randomUUID();
    const sourceMeta: ExtractSourceResponse["sourceMeta"] = {
      fileNames: files.map((f) => String(f.originalname || "upload").slice(0, 140)),
      totalBytes: totalIncomingBytes,
      rowCount: dataset.totalRows,
      colCount: dataset.headers.length,
      ...(dataset.selectedSheet ? { selectedSheet: dataset.selectedSheet } : {}),
      storageKeys: uploadedStorageKeys
    };

    const bundle: StoredExtractionBundle = {
      projectId: access.id,
      organizationId: access.organizationId,
      createdAt: new Date().toISOString(),
      dataset,
      sourceMeta
    };
    const bundleKey = this.extractionBundleKey(access.organizationId, access.id, extractionToken);
    await this.storage.put(bundleKey, Buffer.from(JSON.stringify(bundle), "utf8"), "application/json");

    return {
      extractionToken,
      sourceType: dataset.sourceType,
      dataMode: dataset.dataMode,
      headers: dataset.headers,
      previewRows: dataset.rows.slice(0, MAX_PREVIEW_ROWS),
      totalRows: dataset.totalRows,
      availableSheets: dataset.availableSheets,
      selectedSheet: dataset.selectedSheet,
      sourceMeta
    };
  }

  /**
   * Re-parses a different worksheet from an already-uploaded .xlsx extraction token without re-uploading bytes.
   */
  async reselectSpreadsheetSheet(params: {
    userId: string | null | undefined;
    projectId: string;
    extractionToken: string;
    sheetName: string;
  }): Promise<ExtractSourceResponse> {
    const access = await this.requireWriteAccess(params.userId, params.projectId);
    this.assertUuid(params.extractionToken, "Extraction token");

    const bundle = await this.loadExtractionBundle(access.organizationId, access.id, params.extractionToken);
    const xlsxKey = bundle.sourceMeta.storageKeys.find((k) => k.endsWith(".xlsx"));
    if (!xlsxKey || bundle.dataset.sourceType !== "excel") {
      throw new BadRequestException({ error: "Worksheet selection is only available for .xlsx uploads." });
    }

    const rawBuffer = await this.storage.getBuffer(xlsxKey);
    const reparsed = await this.parser.parseXlsx(rawBuffer, bundle.dataset.dataMode, params.sheetName);

    const newToken = randomUUID();
    const updatedMeta: ExtractSourceResponse["sourceMeta"] = {
      ...bundle.sourceMeta,
      rowCount: reparsed.totalRows,
      colCount: reparsed.headers.length,
      selectedSheet: reparsed.selectedSheet
    };
    const nextBundle: StoredExtractionBundle = {
      projectId: access.id,
      organizationId: access.organizationId,
      createdAt: new Date().toISOString(),
      dataset: reparsed,
      sourceMeta: updatedMeta
    };
    await this.storage.put(
      this.extractionBundleKey(access.organizationId, access.id, newToken),
      Buffer.from(JSON.stringify(nextBundle), "utf8"),
      "application/json"
    );

    return {
      extractionToken: newToken,
      sourceType: reparsed.sourceType,
      dataMode: reparsed.dataMode,
      headers: reparsed.headers,
      previewRows: reparsed.rows.slice(0, MAX_PREVIEW_ROWS),
      totalRows: reparsed.totalRows,
      availableSheets: reparsed.availableSheets,
      selectedSheet: reparsed.selectedSheet,
      sourceMeta: updatedMeta
    };
  }

  async suggestMapping(params: {
    userId: string | null | undefined;
    projectId: string;
    dataMode: DataValidationMode;
    uiHeaders: string[];
    refHeaders: string[];
    uiSampleRows?: Array<Record<string, string>>;
  }): Promise<AutoMapSuggestionResponse> {
    await this.requireReadAccess(params.userId, params.projectId);
    const uiHeaders = Array.isArray(params.uiHeaders)
      ? params.uiHeaders.slice(0, MAX_TABLE_COLS).map((h) => String(h ?? "").trim()).filter(Boolean)
      : [];
    const refHeaders = Array.isArray(params.refHeaders)
      ? params.refHeaders.slice(0, MAX_TABLE_COLS).map((h) => String(h ?? "").trim()).filter(Boolean)
      : [];
    const sample = Array.isArray(params.uiSampleRows) ? params.uiSampleRows.slice(0, 50) : [];
    return this.mapper.suggestMappings({
      dataMode: params.dataMode === "kpi" ? "kpi" : "table",
      uiHeaders,
      refHeaders,
      uiSampleRows: sample
    });
  }

  async executeRun(params: {
    userId: string | null | undefined;
    projectId: string;
    suiteId: string;
    uiExtractionToken: string;
    refExtractionToken: string;
    uiPreviewEdits?: Array<Record<string, string>>;
    refPreviewEdits?: Array<Record<string, string>>;
    config: Partial<DataValidationConfig>;
    saveConfigToSuite?: boolean;
  }): Promise<{ run: DataValidationRunRecord }> {
    const access = await this.requireWriteAccess(params.userId, params.projectId);
    this.assertUuid(params.suiteId, "Validation suite");
    this.assertUuid(params.uiExtractionToken, "UI extraction token");
    this.assertUuid(params.refExtractionToken, "Reference extraction token");

    const suiteRes = await this.db.query<SuiteDbRow>(
      "SELECT * FROM data_validation_suites WHERE id = $1 AND project_id = $2 AND deleted_at IS NULL",
      [params.suiteId, access.id]
    );
    const suite = suiteRes.rows[0];
    if (!suite) {
      throw new NotFoundException({ error: "Validation suite not found." });
    }

    const uiBundle = await this.loadExtractionBundle(access.organizationId, access.id, params.uiExtractionToken);
    const refBundle = await this.loadExtractionBundle(access.organizationId, access.id, params.refExtractionToken);

    const uiRows = this.applyPreviewOverrides(uiBundle.dataset, params.uiPreviewEdits);
    const refRows = this.applyPreviewOverrides(refBundle.dataset, params.refPreviewEdits);
    const validatedConfig = sanitizeValidationConfig(params.config, suite.data_mode);

    const { items, summary } = await this.engine.compare({
      dataMode: suite.data_mode,
      uiRows,
      refRows,
      config: validatedConfig
    });

    const isPassed =
      summary.mismatchCount === 0 &&
      summary.missingInUiCount === 0 &&
      summary.extraInUiCount === 0;
    const status: DataValidationRunStatus = isPassed ? "passed" : "failed";

    // Cap stored matched rows in PostgreSQL to prevent table bloat on 50k-row datasets;
    // all mismatch/missing/extra rows are stored in full, and full run diff archive is saved in StorageService.
    let matchedStored = 0;
    const dbItems: ComputedDiffItem[] = [];
    for (const item of items) {
      if (item.status === "matched") {
        if (matchedStored >= MAX_MATCHED_DB_ITEMS) continue;
        matchedStored++;
      }
      dbItems.push(item);
    }
    const isTruncatedMatchedInDb = summary.matchedCount > MAX_MATCHED_DB_ITEMS;
    const fullSummary: DataValidationRunSummary = {
      ...summary,
      isTruncatedMatchedInDb
    };

    const runPayloadKey = `data-validation/${access.organizationId}/${access.id}/runs/${randomUUID()}.json`;
    await this.storage.put(
      runPayloadKey,
      Buffer.from(
        JSON.stringify({
          suiteName: suite.name,
          config: validatedConfig,
          summary: fullSummary,
          items
        }),
        "utf8"
      ),
      "application/json"
    );

    const previewSample = {
      uiPreview: uiRows.slice(0, 25),
      refPreview: refRows.slice(0, 25)
    };

    const runRow = await this.db.transaction(async (client) => {
      const insertRun = await client.query<RunDbRow>(
        `INSERT INTO data_validation_runs
           (suite_id, project_id, status, ui_source_type, ref_source_type, ui_source_meta, ref_source_meta,
            config_snapshot_json, extracted_payload_key, preview_sample_json, summary_json, created_by, completed_at)
         VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb, $8::jsonb, $9, $10::jsonb, $11::jsonb, $12, now())
         RETURNING *`,
        [
          suite.id,
          access.id,
          status,
          uiBundle.dataset.sourceType,
          refBundle.dataset.sourceType,
          JSON.stringify(uiBundle.sourceMeta),
          JSON.stringify(refBundle.sourceMeta),
          JSON.stringify(validatedConfig),
          runPayloadKey,
          JSON.stringify(previewSample),
          JSON.stringify(fullSummary),
          access.uid
        ]
      );
      const createdRun = insertRun.rows[0];

      // Bulk UNNEST insert in chunks of 1,000 rows (1 DB round-trip per 1,000 items)
      for (let offset = 0; offset < dbItems.length; offset += BULK_INSERT_BATCH_SIZE) {
        const batch = dbItems.slice(offset, offset + BULK_INSERT_BATCH_SIZE);
        const seqNos = batch.map((b) => b.seqNo);
        const rowKeys = batch.map((b) => b.rowKey);
        const statuses = batch.map((b) => b.status);
        const uiValuesArr = batch.map((b) => JSON.stringify(b.uiValues));
        const refValuesArr = batch.map((b) => JSON.stringify(b.refValues));
        const fieldDiffsArr = batch.map((b) => JSON.stringify(b.fieldDiffs));

        await client.query(
          `INSERT INTO data_validation_diff_items
             (run_id, project_id, seq_no, row_key, status, ui_values, ref_values, field_diffs)
           SELECT $1::uuid, $2::uuid, u.seq_no, u.row_key, u.status, u.ui_vals::jsonb, u.ref_vals::jsonb, u.f_diffs::jsonb
             FROM UNNEST(
               $3::int[],
               $4::text[],
               $5::varchar[],
               $6::text[],
               $7::text[],
               $8::text[]
             ) AS u(seq_no, row_key, status, ui_vals, ref_vals, f_diffs)`,
          [createdRun.id, access.id, seqNos, rowKeys, statuses, uiValuesArr, refValuesArr, fieldDiffsArr]
        );
      }

      if (params.saveConfigToSuite !== false) {
        await client.query(
          `UPDATE data_validation_suites
              SET config_json = $1::jsonb, updated_by = $2, updated_at = now()
            WHERE id = $3 AND project_id = $4`,
          [JSON.stringify(validatedConfig), access.uid, suite.id, access.id]
        );
      } else {
        await client.query(
          "UPDATE data_validation_suites SET updated_at = now() WHERE id = $1 AND project_id = $2",
          [suite.id, access.id]
        );
      }

      return createdRun;
    });

    return { run: this.mapRunRow(runRow, suite.data_mode) };
  }

  async listSuiteRuns(
    userId: string | null | undefined,
    projectId: string,
    suiteId: string,
    limit = 30
  ): Promise<{ list: DataValidationRunRecord[] }> {
    const access = await this.requireReadAccess(userId, projectId);
    this.assertUuid(suiteId, "Validation suite");

    const suiteRes = await this.db.query<{ data_mode: DataValidationMode }>(
      "SELECT data_mode FROM data_validation_suites WHERE id = $1 AND project_id = $2 AND deleted_at IS NULL",
      [suiteId, access.id]
    );
    if (!suiteRes.rows[0]) {
      throw new NotFoundException({ error: "Validation suite not found." });
    }
    const clampedLimit = Math.min(Math.max(Number(limit) || 30, 1), 100);
    const { rows } = await this.db.query<RunDbRow>(
      `SELECT * FROM data_validation_runs
        WHERE suite_id = $1 AND project_id = $2
        ORDER BY created_at DESC, id DESC
        LIMIT $3`,
      [suiteId, access.id, clampedLimit]
    );
    return { list: rows.map((r) => this.mapRunRow(r, suiteRes.rows[0].data_mode)) };
  }

  async getRun(
    userId: string | null | undefined,
    projectId: string,
    runId: string
  ): Promise<{ run: DataValidationRunRecord; suite: DataValidationSuiteRecord }> {
    const access = await this.requireReadAccess(userId, projectId);
    this.assertUuid(runId, "Validation run");

    const runRes = await this.db.query<RunDbRow>(
      "SELECT * FROM data_validation_runs WHERE id = $1 AND project_id = $2",
      [runId, access.id]
    );
    const runRow = runRes.rows[0];
    if (!runRow) {
      throw new NotFoundException({ error: "Validation run not found." });
    }
    const { suite } = await this.getSuite(userId, access.id, runRow.suite_id);
    return {
      run: this.mapRunRow(runRow, suite.dataMode),
      suite
    };
  }

  /**
   * Keyset-paginated diff items (`seq_no > cursor`) utilizing `idx_dv_diff_items_run_status_seq`.
   */
  async listRunItems(params: {
    userId: string | null | undefined;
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
    const access = await this.requireReadAccess(params.userId, params.projectId);
    this.assertUuid(params.runId, "Validation run");

    // Verify run belongs to this project and its suite isn't deleted
    const runCheck = await this.db.query<{ id: string }>(
      `SELECT r.id
         FROM data_validation_runs r
         JOIN data_validation_suites s ON s.id = r.suite_id
        WHERE r.id = $1 AND r.project_id = $2 AND s.deleted_at IS NULL`,
      [params.runId, access.id]
    );
    if (!runCheck.rows[0]) {
      throw new NotFoundException({ error: "Validation run not found." });
    }

    const cursor = Math.max(0, Number(params.cursor) || 0);
    const limit = Math.min(Math.max(Number(params.limit) || 50, 1), 200);
    const validStatuses = new Set(["matched", "mismatch", "missing_in_ui", "extra_in_ui"]);
    const statusFilter = params.status && validStatuses.has(params.status) ? params.status : null;
    const search = params.search ? String(params.search).trim().slice(0, 100) : "";

    const values: unknown[] = [params.runId, access.id, cursor];
    const whereClauses = ["di.run_id = $1", "di.project_id = $2", "di.seq_no > $3"];
    if (statusFilter) {
      values.push(statusFilter);
      whereClauses.push(`di.status = $${values.length}`);
    }
    if (search) {
      values.push(`%${search.replace(/[%_\\]/g, "\\$&")}%`);
      whereClauses.push(`di.row_key ILIKE $${values.length} ESCAPE '\\'`);
    }
    values.push(limit + 1);

    const { rows } = await this.db.query<DiffItemDbRow>(
      `SELECT di.*, b.external_id AS bug_external_id
         FROM data_validation_diff_items di
         LEFT JOIN bugs b ON b.id = di.bug_id AND b.deleted_at IS NULL
        WHERE ${whereClauses.join(" AND ")}
        ORDER BY di.seq_no ASC
        LIMIT $${values.length}`,
      values
    );

    const hasMore = rows.length > limit;
    const pageRows = hasMore ? rows.slice(0, limit) : rows;
    const nextCursor = hasMore ? pageRows[pageRows.length - 1].seq_no : null;

    return {
      items: pageRows.map((r) => this.mapDiffItemRow(r)),
      nextCursor
    };
  }

  async updateItemTriage(params: {
    userId: string | null | undefined;
    projectId: string;
    runId: string;
    itemId: string;
    triageStatus: "open" | "accepted";
  }): Promise<{ item: DataValidationDiffItemRecord }> {
    const access = await this.requireWriteAccess(params.userId, params.projectId);
    this.assertUuid(params.runId, "Validation run");
    this.assertUuid(params.itemId, "Diff item");

    if (params.triageStatus !== "open" && params.triageStatus !== "accepted") {
      throw new BadRequestException({ error: "triageStatus must be 'open' or 'accepted'." });
    }

    const { rows } = await this.db.query<DiffItemDbRow>(
      `UPDATE data_validation_diff_items
          SET triage_status = $1
        WHERE id = $2 AND run_id = $3 AND project_id = $4
        RETURNING *`,
      [params.triageStatus, params.itemId, params.runId, access.id]
    );
    if (!rows[0]) {
      throw new NotFoundException({ error: "Diff item not found." });
    }
    return { item: this.mapDiffItemRow(rows[0]) };
  }

  async createBugFromDiffItem(params: {
    userId: string | null | undefined;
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
    const access = await this.requireWriteAccess(params.userId, params.projectId);
    this.assertUuid(params.runId, "Validation run");
    this.assertUuid(params.itemId, "Diff item");

    const { run, suite } = await this.getRun(access.uid, access.id, params.runId);
    const itemRes = await this.db.query<DiffItemDbRow>(
      "SELECT * FROM data_validation_diff_items WHERE id = $1 AND run_id = $2 AND project_id = $3",
      [params.itemId, params.runId, access.id]
    );
    const itemRow = itemRes.rows[0];
    if (!itemRow) {
      throw new NotFoundException({ error: "Diff item not found." });
    }
    const item = this.mapDiffItemRow(itemRow);

    const statusLabel =
      item.status === "missing_in_ui"
        ? "Missing in UI"
        : item.status === "extra_in_ui"
          ? "Extra Row in UI"
          : "Data Mismatch";
    const defaultTitle = `[Data Validation] ${suite.name} — ${statusLabel} on "${item.rowKey}"`.slice(0, 240);
    const title = (params.title ? String(params.title).trim() : defaultTitle).slice(0, 240);

    const mismatchedFields = item.fieldDiffs.filter((f) => !f.isMatch);
    const diffLines = (mismatchedFields.length > 0 ? mismatchedFields : item.fieldDiffs).map((fd) => {
      const delta =
        fd.diff !== null
          ? fd.diffPercent !== null
            ? ` (Diff: ${fd.diff}, ${fd.diffPercent}%)`
            : ` (Diff: ${fd.diff})`
          : "";
      return `- **${fd.uiColumn}** (Ref: \`${fd.refColumn}\`): UI = \`${fd.uiRaw || "(empty)"}\` vs Expected = \`${fd.refRaw || "(empty)"}\`${delta}`;
    });

    const notesSection = params.notes?.trim() ? `\n\n### QA Notes\n${String(params.notes).trim().slice(0, 2000)}` : "";
    const description = [
      `Reported from **Data Validation** suite **${suite.name}** (Run \`${run.id}\`).`,
      `- **Row / Metric Key:** \`${item.rowKey}\``,
      `- **Discrepancy Type:** ${statusLabel}`,
      `- **UI Source:** ${run.uiSourceType.toUpperCase()} | **Reference Source:** ${run.refSourceType.toUpperCase()}`,
      `- **Tolerance Rule:** ${run.configSnapshot.tolerance.type} (${run.configSnapshot.tolerance.value})`,
      "",
      "### Field Comparison",
      ...diffLines
    ].join("\n") + notesSection;

    const createdBug = (await this.legacy.createBug(access.id, access.uid, {
      title,
      description,
      severity: params.severity || "Major",
      priority: params.priority || "High",
      status: "Open",
      links: []
    })) as Record<string, unknown>;

    const bugId = String(createdBug.id || "");
    const bugExternalId = createdBug.externalId ? String(createdBug.externalId) : null;

    const updatedRes = await this.db.query<DiffItemDbRow>(
      `UPDATE data_validation_diff_items
          SET triage_status = 'bug_created', bug_id = $1
        WHERE id = $2 AND run_id = $3 AND project_id = $4
        RETURNING *`,
      [bugId, item.id, run.id, access.id]
    );

    const updatedItem = this.mapDiffItemRow({
      ...updatedRes.rows[0],
      bug_external_id: bugExternalId
    });

    return {
      item: updatedItem,
      bug: { id: bugId, externalId: bugExternalId }
    };
  }

  async exportRunReport(params: {
    userId: string | null | undefined;
    projectId: string;
    runId: string;
    format: "csv" | "xlsx" | "pdf";
  }): Promise<{ fileName: string; contentType: string; buffer: Buffer }> {
    const access = await this.requireReadAccess(params.userId, params.projectId);
    const { run, suite } = await this.getRun(params.userId, access.id, params.runId);

    // Prefer full archive from StorageService if matched rows were truncated in PostgreSQL,
    // while overlaying latest triage statuses from DB!
    const dbRes = await this.db.query<DiffItemDbRow>(
      `SELECT * FROM data_validation_diff_items
        WHERE run_id = $1 AND project_id = $2
        ORDER BY seq_no ASC`,
      [run.id, access.id]
    );
    const dbItems = dbRes.rows.map((r) => this.mapDiffItemRow(r));

    let exportItems: Array<DataValidationDiffItemRecord | ComputedDiffItem> = dbItems;
    if (run.summary.isTruncatedMatchedInDb) {
      const keyRes = await this.db.query<{ extracted_payload_key: string | null }>(
        "SELECT extracted_payload_key FROM data_validation_runs WHERE id = $1 AND project_id = $2",
        [run.id, access.id]
      );
      const archiveKey = keyRes.rows[0]?.extracted_payload_key;
      if (archiveKey && (await this.storage.exists(archiveKey))) {
        try {
          const rawBuf = await this.storage.getBuffer(archiveKey);
          const parsed = JSON.parse(rawBuf.toString("utf8")) as { items?: ComputedDiffItem[] };
          if (Array.isArray(parsed.items)) {
            const triageBySeq = new Map(dbItems.map((d) => [d.seqNo, d]));
            exportItems = parsed.items.map((it) => triageBySeq.get(it.seqNo) ?? it);
          }
        } catch (err) {
          this.logger.warn(`Falling back to DB diff items for export of run ${run.id}: ${String(err)}`);
        }
      }
    }

    return this.exporter.buildExportFile({
      format: params.format,
      suiteName: suite.name,
      run,
      items: exportItems
    });
  }

  private extractionBundleKey(orgId: string, projectId: string, token: string): string {
    return `data-validation/${orgId}/${projectId}/extractions/${token}.json`;
  }

  private async loadExtractionBundle(
    orgId: string,
    projectId: string,
    token: string
  ): Promise<StoredExtractionBundle> {
    const key = this.extractionBundleKey(orgId, projectId, token);
    if (!(await this.storage.exists(key))) {
      throw new BadRequestException({
        error: "Extracted data session was not found or has expired. Please re-upload the file."
      });
    }
    try {
      const buf = await this.storage.getBuffer(key);
      const parsed = JSON.parse(buf.toString("utf8")) as StoredExtractionBundle;
      if (parsed.projectId !== projectId || parsed.organizationId !== orgId) {
        throw new ForbiddenException({ error: "Extraction session does not belong to this project." });
      }
      return parsed;
    } catch (err) {
      if (err instanceof ForbiddenException) throw err;
      throw new BadRequestException({ error: "Unable to read extracted dataset. Please re-upload the file." });
    }
  }

  /**
   * Applies optional QA inline preview edits safely onto the first N preview rows
   * (or replaces the dataset rows when totalRows <= MAX_PREVIEW_ROWS so row additions/deletions in OCR preview work!).
   */
  private applyPreviewOverrides(
    dataset: ExtractedDataset,
    previewEdits?: Array<Record<string, string>>
  ): Array<Record<string, string>> {
    if (!Array.isArray(previewEdits) || previewEdits.length === 0) {
      return dataset.rows;
    }

    const seenHeaders = new Set<string>();
    const safeHeaders = dataset.headers.map((h, idx) => sanitizeHeaderName(h, idx, seenHeaders));

    const cleanEdits = previewEdits.slice(0, MAX_PREVIEW_ROWS).map((rawRow) => {
      const clean = Object.create(null) as Record<string, string>;
      if (rawRow && typeof rawRow === "object") {
        for (const h of safeHeaders) {
          clean[h] = Object.prototype.hasOwnProperty.call(rawRow, h) ? sanitizeCellText(rawRow[h]) : "";
        }
      }
      return clean;
    });

    if (dataset.rows.length <= MAX_PREVIEW_ROWS) {
      return cleanEdits.slice(0, MAX_TABLE_ROWS);
    }

    // For large datasets (>100 rows), overlay edits onto the first preview slice while keeping remaining rows intact
    return [...cleanEdits, ...dataset.rows.slice(cleanEdits.length)];
  }
}
