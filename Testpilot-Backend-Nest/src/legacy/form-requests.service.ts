import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException
} from "@nestjs/common";
import { randomUUID } from "crypto";
import pdfParse from "pdf-parse";
import { DatabaseService } from "../database/database.service";
import { StorageService } from "../storage/storage.service";
import { DocumentWorkflowService } from "./document-workflow.service";
import { LegacyService } from "./legacy.service";
import {
  DEFAULT_FORM_REQUEST_STAMP,
  detectFormRequestStampPosition,
  extractFormRequestMetadataFromText,
  formatFormRequestNumber,
  getRegistrationPeriod,
  mergeFormRequestAndAssessmentPdfs,
  normalizeFormRequestType,
  stampFormRequestPdf,
  type ExtractedFormRequestMetadata
} from "./form-request-pdf.util";

export interface MulterPdfFile {
  buffer: Buffer;
  originalname: string;
  mimetype: string;
  size: number;
}

export interface FormRequestRecord {
  id: string;
  projectId: string | null;
  projectName: string | null;
  period: string;
  seqNo: number;
  requestNumber: string;
  requestName: string;
  requestType: string;
  requestBy: string;
  picQa: string;
  startDate: string;
  endDate: string;
  status: string;
  notes: string;
  originalPdfName: string | null;
  hasOriginalPdf: boolean;
  hasStampedPdf: boolean;
  stampX: number;
  stampY: number;
  stampFontSize: number;
  extractedMetadata: Record<string, unknown>;
  createdBy: string | null;
  canEdit: boolean;
  createdAt: string;
  updatedAt: string;
}

const MAX_PDF_BYTES = 20 * 1024 * 1024;
const EDITABLE_ROLES = new Set(["owner", "manager", "team_lead", "qa_engineer"]);
const LEAD_ROLES = new Set(["owner", "manager", "team_lead"]);

function mapRow(row: Record<string, any>, canEdit = false): FormRequestRecord {
  return {
    id: String(row.id),
    projectId: row.project_id ? String(row.project_id) : null,
    projectName: row.project_name ? String(row.project_name) : null,
    period: String(row.period),
    seqNo: Number(row.seq_no),
    requestNumber: String(row.request_number),
    requestName: String(row.request_name || ""),
    requestType: String(row.request_type || "Project"),
    requestBy: String(row.request_by || ""),
    picQa: String(row.pic_qa || ""),
    startDate: String(row.start_date || ""),
    endDate: String(row.end_date || ""),
    status: String(row.status || "Open"),
    notes: String(row.notes || ""),
    originalPdfName: row.original_pdf_name ? String(row.original_pdf_name) : null,
    hasOriginalPdf: Boolean(row.original_pdf_storage_path),
    hasStampedPdf: Boolean(row.stamped_pdf_storage_path),
    stampX:
      typeof row.stamp_x === "number" && Number.isFinite(row.stamp_x)
        ? row.stamp_x
        : DEFAULT_FORM_REQUEST_STAMP.x,
    stampY:
      typeof row.stamp_y === "number" && Number.isFinite(row.stamp_y)
        ? row.stamp_y
        : DEFAULT_FORM_REQUEST_STAMP.y,
    stampFontSize:
      typeof row.stamp_font_size === "number" && Number.isFinite(row.stamp_font_size)
        ? row.stamp_font_size
        : DEFAULT_FORM_REQUEST_STAMP.fontSize,
    extractedMetadata:
      row.extracted_metadata && typeof row.extracted_metadata === "object"
        ? (row.extracted_metadata as Record<string, unknown>)
        : {},
    createdBy: row.created_by ? String(row.created_by) : null,
    canEdit,
    createdAt: row.created_at ? new Date(row.created_at).toISOString() : "",
    updatedAt: row.updated_at ? new Date(row.updated_at).toISOString() : ""
  };
}

function csvCell(value: unknown): string {
  const s = String(value ?? "");
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

@Injectable()
export class FormRequestsService {
  constructor(
    private readonly db: DatabaseService,
    private readonly storage: StorageService,
    private readonly legacy: LegacyService,
    private readonly documentWorkflow: DocumentWorkflowService
  ) {}

  private requireUser(userId: string | null | undefined): string {
    return this.legacy.requireSession(userId);
  }

  private assertPdfFile(file: MulterPdfFile | undefined): asserts file is MulterPdfFile {
    if (!file || !file.buffer || file.buffer.length === 0) {
      throw new BadRequestException({ error: "File PDF wajib diunggah." });
    }
    if (file.size > MAX_PDF_BYTES || file.buffer.length > MAX_PDF_BYTES) {
      throw new BadRequestException({ error: "Ukuran file PDF maksimal 20 MB." });
    }
    const lowerName = (file.originalname || "").toLowerCase();
    const isPdf =
      file.mimetype === "application/pdf" ||
      lowerName.endsWith(".pdf") ||
      file.buffer.subarray(0, 5).toString("ascii") === "%PDF-";
    if (!isPdf) {
      throw new BadRequestException({ error: "Format file harus berupa PDF." });
    }
  }

  private async allocateNextNumber(
    client: { query: (sql: string, params?: unknown[]) => Promise<{ rows: any[] }> },
    period: string
  ): Promise<{ seqNo: number; requestNumber: string }> {
    const res = await client.query(
      `INSERT INTO form_request_counters (period, last_seq, updated_at)
       VALUES ($1, 1, now())
       ON CONFLICT (period) DO UPDATE
         SET last_seq = form_request_counters.last_seq + 1,
             updated_at = now()
       RETURNING last_seq`,
      [period]
    );
    const seqNo = Number(res.rows[0].last_seq);
    return {
      seqNo,
      requestNumber: formatFormRequestNumber(seqNo, period)
    };
  }

  async parsePdfMetadata(
    projectId: string,
    userId: string | null | undefined,
    file: MulterPdfFile | undefined
  ): Promise<{ fileName: string; metadata: ExtractedFormRequestMetadata }> {
    const uid = this.requireUser(userId);
    await this.legacy.requireProjectAccess(uid, projectId);
    this.assertPdfFile(file);

    try {
      const parsed = await pdfParse(file.buffer);
      const metadata = extractFormRequestMetadataFromText(parsed.text || "");
      return {
        fileName: file.originalname || "form-request.pdf",
        metadata
      };
    } catch {
      return {
        fileName: file.originalname || "form-request.pdf",
        metadata: {
          requestName: null,
          requestType: null,
          requestBy: null,
          productOwner: null,
          startDate: null,
          endDate: null,
          environment: null,
          description: null
        }
      };
    }
  }

  async listGlobalFormRequests(
    userId: string | null | undefined,
    filters: { period?: string; type?: string; picQa?: string; search?: string }
  ): Promise<{ items: FormRequestRecord[]; periods: string[] }> {
    const uid = this.requireUser(userId);
    const wsRoleRes = await this.db.query<{ role: string }>(
      `SELECT role FROM organization_members WHERE user_id = $1`,
      [uid]
    );
    const isWorkspaceLead = wsRoleRes.rows.some((r) => LEAD_ROLES.has(this.legacy.normalizeRole(r.role)));

    const params: unknown[] = [uid];
    const visibilitySql = isWorkspaceLead
      ? `(
           fr.project_id IN (SELECT pm2.project_id FROM project_members pm2 WHERE pm2.user_id = $1)
           OR fr.created_by = $1
           OR (fr.project_id IS NULL AND fr.created_by IN (
             SELECT om2.user_id FROM organization_members om2
             WHERE om2.organization_id IN (SELECT om1.organization_id FROM organization_members om1 WHERE om1.user_id = $1)
           ))
         )`
      : `(fr.project_id IN (SELECT pm2.project_id FROM project_members pm2 WHERE pm2.user_id = $1) OR fr.created_by = $1)`;
    const where: string[] = [visibilitySql];

    if (filters.period?.trim()) {
      params.push(filters.period.trim());
      where.push(`fr.period = $${params.length}`);
    }
    if (filters.type?.trim()) {
      params.push(filters.type.trim());
      where.push(`LOWER(fr.request_type) = LOWER($${params.length})`);
    }
    if (filters.picQa?.trim()) {
      params.push(`%${filters.picQa.trim()}%`);
      where.push(`COALESCE(fr.pic_qa, '') ILIKE $${params.length}`);
    }
    if (filters.search?.trim()) {
      params.push(`%${filters.search.trim()}%`);
      where.push(
        `(fr.request_number ILIKE $${params.length} OR fr.request_name ILIKE $${params.length} OR COALESCE(fr.request_by, '') ILIKE $${params.length} OR COALESCE(fr.pic_qa, '') ILIKE $${params.length})`
      );
    }

    const [rowsRes, periodsRes] = await Promise.all([
      this.db.query(
        `SELECT fr.*, p.name AS project_name, pm.role AS project_role
         FROM form_requests fr
         LEFT JOIN projects p ON p.id = fr.project_id
         LEFT JOIN project_members pm ON pm.project_id = fr.project_id AND pm.user_id = $1
         WHERE ${where.join(" AND ")}
         ORDER BY fr.period DESC, fr.seq_no DESC
         LIMIT 500`,
        params
      ),
      this.db.query<{ period: string }>(
        `SELECT DISTINCT fr.period
         FROM form_requests fr
         WHERE ${visibilitySql}
         ORDER BY fr.period DESC`,
        [uid]
      )
    ]);

    return {
      items: rowsRes.rows.map((row) => {
        const isCreator = row.created_by && String(row.created_by) === uid;
        const projRole = row.project_role ? this.legacy.normalizeRole(String(row.project_role)) : "";
        const canEdit = Boolean(isCreator || isWorkspaceLead || LEAD_ROLES.has(projRole));
        return mapRow(row, canEdit);
      }),
      periods: periodsRes.rows.map((r) => r.period)
    };
  }

  async exportGlobalCsv(
    userId: string | null | undefined,
    filters: { period?: string; type?: string; picQa?: string; search?: string }
  ): Promise<{ fileName: string; content: string }> {
    const { items } = await this.listGlobalFormRequests(userId, filters);
    const header = [
      "No",
      "Nama Request",
      "Type Request",
      "Request by",
      "PIC QA",
      "Start Date",
      "End Date",
      "Notes (No. Request)",
      "Status",
      "Project"
    ];
    const lines = [header.map(csvCell).join(",")];
    items.forEach((item, idx) => {
      lines.push(
        [
          idx + 1,
          item.requestName,
          item.requestType,
          item.requestBy,
          item.picQa,
          item.startDate,
          item.endDate,
          item.requestNumber,
          item.status,
          item.projectName || ""
        ]
          .map(csvCell)
          .join(",")
      );
    });
    const suffix = filters.period?.trim() || getRegistrationPeriod();
    return {
      fileName: `form-request-register-${suffix}.csv`,
      content: lines.join("\n")
    };
  }

  async getProjectFormRequest(
    projectId: string,
    userId: string | null | undefined
  ): Promise<{ item: FormRequestRecord | null }> {
    const uid = this.requireUser(userId);
    await this.legacy.requireProjectAccess(uid, projectId);
    const res = await this.db.query(
      `SELECT fr.*, p.name AS project_name
       FROM form_requests fr
       LEFT JOIN projects p ON p.id = fr.project_id
       WHERE fr.project_id = $1
       LIMIT 1`,
      [projectId]
    );
    return { item: res.rows[0] ? mapRow(res.rows[0]) : null };
  }

  async saveProjectFormRequest(
    projectId: string,
    userId: string | null | undefined,
    body: Record<string, any>,
    file?: MulterPdfFile
  ): Promise<{ item: FormRequestRecord }> {
    const uid = this.requireUser(userId);
    const project = (await this.legacy.requireProjectAccess(uid, projectId)) as Record<string, unknown>;
    const role = this.legacy.normalizeRole(String(project.caller_role || ""));
    if (!EDITABLE_ROLES.has(role)) {
      throw new ForbiddenException({
        error: "Anda tidak memiliki izin untuk mengubah Form Request di project ini."
      });
    }

    if (file) {
      this.assertPdfFile(file);
    }

    const requestName = String(body?.requestName || project.name || "").trim();
    if (!requestName) {
      throw new BadRequestException({ error: "Nama Request wajib diisi." });
    }
    const requestType = normalizeFormRequestType(body?.requestType);
    const requestBy = String(body?.requestBy ?? "").trim();
    const picQa = String(body?.picQa ?? "").trim();
    const startDate = String(body?.startDate ?? "").trim();
    const endDate = String(body?.endDate ?? "").trim() || "Ongoing";
    const status = String(body?.status ?? "Open").trim() || "Open";
    const notes = String(body?.notes ?? "").trim();

    let extractedMetadata: Record<string, unknown> = {};
    if (file) {
      try {
        const parsed = await pdfParse(file.buffer);
        extractedMetadata = extractFormRequestMetadataFromText(parsed.text || "") as unknown as Record<string, unknown>;
      } catch {
        extractedMetadata = {};
      }
    }

    const existingRes = await this.db.query(
      `SELECT * FROM form_requests WHERE project_id = $1 LIMIT 1`,
      [projectId]
    );
    const existing = existingRes.rows[0] as Record<string, any> | undefined;

    const stampX =
      body?.stampX !== undefined && body?.stampX !== "" && Number.isFinite(Number(body.stampX))
        ? Number(body.stampX)
        : existing?.stamp_x ?? DEFAULT_FORM_REQUEST_STAMP.x;
    const stampY =
      body?.stampY !== undefined && body?.stampY !== "" && Number.isFinite(Number(body.stampY))
        ? Number(body.stampY)
        : existing?.stamp_y ?? DEFAULT_FORM_REQUEST_STAMP.y;
    const stampFontSize =
      body?.stampFontSize !== undefined &&
      body?.stampFontSize !== "" &&
      Number.isFinite(Number(body.stampFontSize))
        ? Number(body.stampFontSize)
        : existing?.stamp_font_size ?? DEFAULT_FORM_REQUEST_STAMP.fontSize;

    const saved = await this.db.transaction(async (client) => {
      let row: Record<string, any>;
      if (existing) {
        const updated = await client.query(
          `UPDATE form_requests
           SET request_name = $2,
               request_type = $3,
               request_by = $4,
               pic_qa = $5,
               start_date = $6,
               end_date = $7,
               status = $8,
               notes = $9,
               stamp_x = $10,
               stamp_y = $11,
               stamp_font_size = $12,
               extracted_metadata = CASE WHEN $13::boolean THEN $14::jsonb ELSE extracted_metadata END,
               updated_by = $15,
               updated_at = now()
           WHERE id = $1
           RETURNING *`,
          [
            existing.id,
            requestName,
            requestType,
            requestBy,
            picQa,
            startDate,
            endDate,
            status,
            notes,
            stampX,
            stampY,
            stampFontSize,
            Boolean(file),
            JSON.stringify(extractedMetadata),
            uid
          ]
        );
        row = updated.rows[0];
      } else {
        const period = getRegistrationPeriod();
        const { seqNo, requestNumber } = await this.allocateNextNumber(client, period);
        const inserted = await client.query(
          `INSERT INTO form_requests (
             project_id, period, seq_no, request_number, request_name, request_type,
             request_by, pic_qa, start_date, end_date, status, notes,
             stamp_x, stamp_y, stamp_font_size, extracted_metadata, created_by, updated_by
           )
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16::jsonb,$17,$17)
           RETURNING *`,
          [
            projectId,
            period,
            seqNo,
            requestNumber,
            requestName,
            requestType,
            requestBy,
            picQa,
            startDate,
            endDate,
            status,
            notes,
            stampX,
            stampY,
            stampFontSize,
            JSON.stringify(extractedMetadata),
            uid
          ]
        );
        row = inserted.rows[0];
      }

      // Keep QA Assessment's `requestNumber` field in sync if row exists or create lightly.
      await client.query(
        `INSERT INTO project_qa_assessments (project_id, data, updated_by)
         VALUES ($1, jsonb_build_object('requestNumber', $2::text), $3)
         ON CONFLICT (project_id) DO UPDATE
           SET data = jsonb_set(COALESCE(project_qa_assessments.data, '{}'::jsonb), '{requestNumber}', to_jsonb($2::text), true),
               updated_by = $3,
               updated_at = now()`,
        [projectId, String(row.request_number), uid]
      );

      return row;
    });

    let finalRow = saved;
    if (file) {
      finalRow = await this.storeAndStampPdf(saved, file);
    } else if (saved.original_pdf_storage_path) {
      // Re-stamp only if coordinates changed on an existing PDF.
      const coordsChanged =
        existing &&
        (existing.stamp_x !== stampX ||
          existing.stamp_y !== stampY ||
          existing.stamp_font_size !== stampFontSize);
      if (coordsChanged) {
        finalRow = await this.restampExistingPdf(saved);
      }
    }

    void this.legacy.logProjectActivity(
      projectId,
      uid,
      existing ? "updated" : "created",
      "form_request",
      String(finalRow.id),
      String(finalRow.request_number),
      { requestName, requestType, hasPdf: Boolean(file || finalRow.original_pdf_storage_path) }
    );

    return { item: mapRow({ ...finalRow, project_name: project.name }) };
  }

  async createGlobalFormRequest(
    userId: string | null | undefined,
    body: Record<string, any>
  ): Promise<{ item: FormRequestRecord }> {
    const uid = this.requireUser(userId);
    const requestName = String(body?.requestName || "").trim();
    if (!requestName) {
      throw new BadRequestException({ error: "Nama Request wajib diisi." });
    }
    const requestType = normalizeFormRequestType(body?.requestType);
    const requestBy = String(body?.requestBy ?? "").trim();
    const picQa = String(body?.picQa ?? "").trim();
    const startDate = String(body?.startDate ?? "").trim();
    const endDate = String(body?.endDate ?? "").trim() || "Ongoing";
    const status = String(body?.status ?? "Open").trim() || "Open";
    const notes = String(body?.notes ?? "").trim();
    const projectId = typeof body?.projectId === "string" && body.projectId.trim() ? body.projectId.trim() : null;

    if (projectId) {
      return this.saveProjectFormRequest(projectId, uid, body);
    }

    const row = await this.db.transaction(async (client) => {
      const period = getRegistrationPeriod();
      const { seqNo, requestNumber } = await this.allocateNextNumber(client, period);
      const inserted = await client.query(
        `INSERT INTO form_requests (
           project_id, period, seq_no, request_number, request_name, request_type,
           request_by, pic_qa, start_date, end_date, status, notes, created_by, updated_by
         )
         VALUES (NULL,$1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$12)
         RETURNING *`,
        [period, seqNo, requestNumber, requestName, requestType, requestBy, picQa, startDate, endDate, status, notes, uid]
      );
      return inserted.rows[0];
    });

    return { item: mapRow(row) };
  }

  async updateGlobalFormRequest(
    id: string,
    userId: string | null | undefined,
    body: Record<string, any>
  ): Promise<{ item: FormRequestRecord }> {
    const uid = this.requireUser(userId);
    const res = await this.db.query(`SELECT * FROM form_requests WHERE id = $1 LIMIT 1`, [id]);
    const existing = res.rows[0] as Record<string, any> | undefined;
    if (!existing) throw new NotFoundException({ error: "Form Request tidak ditemukan." });

    const isCreator = existing.created_by && String(existing.created_by) === uid;
    if (!isCreator) {
      let allowed = false;
      if (existing.project_id) {
        const project = (await this.legacy.requireProjectAccess(uid, String(existing.project_id))) as Record<string, unknown>;
        const role = this.legacy.normalizeRole(String(project.caller_role || ""));
        allowed = LEAD_ROLES.has(role);
      } else {
        const wsRoleRes = await this.db.query<{ role: string }>(
          `SELECT om1.role
           FROM organization_members om1
           JOIN organization_members om2 ON om2.organization_id = om1.organization_id
           WHERE om1.user_id = $1 AND om2.user_id = $2`,
          [uid, existing.created_by]
        );
        allowed = wsRoleRes.rows.some((r) => LEAD_ROLES.has(this.legacy.normalizeRole(r.role)));
      }
      if (!allowed) {
        throw new ForbiddenException({
          error: "Hanya pembuat request, Lead QA, atau Admin yang dapat mengedit Form Request ini."
        });
      }
    }

    const updated = await this.db.query(
      `UPDATE form_requests
       SET request_name = COALESCE($2, request_name),
           request_type = COALESCE($3, request_type),
           request_by = COALESCE($4, request_by),
           pic_qa = COALESCE($5, pic_qa),
           start_date = COALESCE($6, start_date),
           end_date = COALESCE($7, end_date),
           status = COALESCE($8, status),
           notes = COALESCE($9, notes),
           updated_by = $10,
           updated_at = now()
       WHERE id = $1
       RETURNING *`,
      [
        id,
        body?.requestName !== undefined ? String(body.requestName).trim() : null,
        body?.requestType !== undefined ? normalizeFormRequestType(body.requestType) : null,
        body?.requestBy !== undefined ? String(body.requestBy).trim() : null,
        body?.picQa !== undefined ? String(body.picQa).trim() : null,
        body?.startDate !== undefined ? String(body.startDate).trim() : null,
        body?.endDate !== undefined ? String(body.endDate).trim() : null,
        body?.status !== undefined ? String(body.status).trim() : null,
        body?.notes !== undefined ? String(body.notes).trim() : null,
        uid
      ]
    );
    return { item: mapRow(updated.rows[0], true) };
  }

  async deleteGlobalFormRequest(
    id: string,
    userId: string | null | undefined,
    reason?: string
  ): Promise<{ ok: true; item: FormRequestRecord }> {
    const uid = this.requireUser(userId);
    const res = await this.db.query(`SELECT * FROM form_requests WHERE id = $1 LIMIT 1`, [id]);
    const existing = res.rows[0] as Record<string, any> | undefined;
    if (!existing) throw new NotFoundException({ error: "Form Request tidak ditemukan." });

    const isCreator = existing.created_by && String(existing.created_by) === uid;
    if (!isCreator) {
      if (existing.project_id) {
        const project = (await this.legacy.requireProjectAccess(uid, String(existing.project_id))) as Record<string, unknown>;
        const role = this.legacy.normalizeRole(String(project.caller_role || ""));
        if (!LEAD_ROLES.has(role)) {
          throw new ForbiddenException({
            error: "Hanya pembuat request, QA Lead, atau Admin yang dapat membatalkan Form Request ini."
          });
        }
      } else {
        const wsRoleRes = await this.db.query<{ role: string }>(
          `SELECT om1.role
           FROM organization_members om1
           JOIN organization_members om2 ON om2.organization_id = om1.organization_id
           WHERE om1.user_id = $1 AND om2.user_id = $2`,
          [uid, existing.created_by]
        );
        const isLead = wsRoleRes.rows.some((r) => LEAD_ROLES.has(this.legacy.normalizeRole(r.role)));
        if (!isLead) {
          throw new ForbiddenException({
            error: "Hanya pembuat request, QA Lead, atau Admin yang dapat membatalkan Form Request ini."
          });
        }
      }
    }

    const cleanReason = typeof reason === "string" ? reason.trim() : "";
    const prevNotes = String(existing.notes || "").trim();
    const voidNote = cleanReason ? `[Cancelled: ${cleanReason}]` : "";
    const nextNotes = voidNote
      ? prevNotes
        ? `${prevNotes}\n${voidNote}`
        : voidNote
      : prevNotes;

    const updated = await this.db.query(
      `UPDATE form_requests
       SET status = 'Cancelled',
           notes = $2,
           updated_by = $3,
           updated_at = now()
       WHERE id = $1
       RETURNING *`,
      [id, nextNotes, uid]
    );
    return { ok: true, item: mapRow(updated.rows[0], true) };
  }

  async updateStampCoordinates(
    projectId: string,
    userId: string | null | undefined,
    body: Record<string, any>
  ): Promise<{ item: FormRequestRecord }> {
    const uid = this.requireUser(userId);
    const project = (await this.legacy.requireProjectAccess(uid, projectId)) as Record<string, unknown>;
    const role = this.legacy.normalizeRole(String(project.caller_role || ""));
    if (!EDITABLE_ROLES.has(role)) {
      throw new ForbiddenException({
        error: "Anda tidak memiliki izin untuk menyesuaikan posisi stempel PDF."
      });
    }
    const res = await this.db.query(
      `SELECT * FROM form_requests WHERE project_id = $1 LIMIT 1`,
      [projectId]
    );
    const existing = res.rows[0] as Record<string, any> | undefined;
    if (!existing) {
      throw new NotFoundException({ error: "Form Request belum dibuat untuk project ini." });
    }
    if (!existing.original_pdf_storage_path) {
      throw new BadRequestException({ error: "Belum ada PDF Form Request yang diunggah." });
    }

    const stampX = Number.isFinite(Number(body?.stampX)) ? Number(body.stampX) : existing.stamp_x ?? DEFAULT_FORM_REQUEST_STAMP.x;
    const stampY = Number.isFinite(Number(body?.stampY)) ? Number(body.stampY) : existing.stamp_y ?? DEFAULT_FORM_REQUEST_STAMP.y;
    const stampFontSize = Number.isFinite(Number(body?.stampFontSize))
      ? Number(body.stampFontSize)
      : existing.stamp_font_size ?? DEFAULT_FORM_REQUEST_STAMP.fontSize;

    const updated = await this.db.query(
      `UPDATE form_requests
       SET stamp_x = $2, stamp_y = $3, stamp_font_size = $4, updated_by = $5, updated_at = now()
       WHERE id = $1
       RETURNING *`,
      [existing.id, stampX, stampY, stampFontSize, uid]
    );
    const restamped = await this.restampExistingPdf(updated.rows[0]);
    return { item: mapRow({ ...restamped, project_name: project.name }) };
  }

  async getProjectFormRequestPdf(
    projectId: string,
    userId: string | null | undefined,
    variant: "stamped" | "original"
  ): Promise<{ fileName: string; buffer: Buffer }> {
    const uid = this.requireUser(userId);
    await this.legacy.requireProjectAccess(uid, projectId);
    const res = await this.db.query(
      `SELECT request_number, original_pdf_name, original_pdf_storage_path, stamped_pdf_storage_path
       FROM form_requests
       WHERE project_id = $1
       LIMIT 1`,
      [projectId]
    );
    const row = res.rows[0] as Record<string, any> | undefined;
    if (!row) throw new NotFoundException({ error: "Form Request belum dibuat." });

    const key =
      variant === "original"
        ? row.original_pdf_storage_path
        : row.stamped_pdf_storage_path || row.original_pdf_storage_path;
    if (!key) throw new NotFoundException({ error: "File PDF Form Request belum tersedia." });

    const buffer = await this.storage.getBuffer(String(key));
    const safeNo = String(row.request_number).replace(/[\\/]/g, "-");
    const baseName = row.original_pdf_name
      ? String(row.original_pdf_name).replace(/\.pdf$/i, "")
      : `form-request-${safeNo}`;
    return {
      fileName: variant === "original" ? `${baseName}.pdf` : `Form Request - ${safeNo}.pdf`,
      buffer
    };
  }

  async exportMergedQaAssessmentPdf(
    projectId: string,
    userId: string | null | undefined
  ): Promise<{ fileName: string; buffer: Buffer }> {
    const uid = this.requireUser(userId);
    const [qaPdf, frRes] = await Promise.all([
      this.documentWorkflow.exportQaAssessmentPdf(projectId, uid),
      this.db.query(
        `SELECT request_number, stamped_pdf_storage_path, original_pdf_storage_path
         FROM form_requests
         WHERE project_id = $1
         LIMIT 1`,
        [projectId]
      )
    ]);
    const fr = frRes.rows[0] as Record<string, any> | undefined;
    const frKey = fr?.stamped_pdf_storage_path || fr?.original_pdf_storage_path;
    if (!frKey) {
      return qaPdf;
    }

    const frBuffer = await this.storage.getBuffer(String(frKey));
    const merged = await mergeFormRequestAndAssessmentPdfs(frBuffer, qaPdf.buffer);
    const safeNo = String(fr.request_number).replace(/[\\/]/g, "-");
    return {
      fileName: `FR & QA Assessment - ${safeNo}.pdf`,
      buffer: merged
    };
  }

  private async storeAndStampPdf(row: Record<string, any>, file: MulterPdfFile): Promise<Record<string, any>> {
    const reqId = String(row.id);
    const prefix = `form-requests/${reqId}`;
    const originalKey = `${prefix}/original-${randomUUID()}.pdf`;
    const stampedKey = `${prefix}/stamped-${randomUUID()}.pdf`;

    const detected = await detectFormRequestStampPosition(file.buffer);
    const useX = detected.x;
    const useY = detected.y;
    const useFontSize = detected.fontSize;

    const stampedBuffer = await stampFormRequestPdf(file.buffer, String(row.request_number), {
      x: useX,
      y: useY,
      fontSize: useFontSize
    });

    await Promise.all([
      this.storage.put(originalKey, file.buffer, "application/pdf"),
      this.storage.put(stampedKey, stampedBuffer, "application/pdf")
    ]);

    const updated = await this.db.query(
      `UPDATE form_requests
       SET original_pdf_name = $2,
           original_pdf_storage_path = $3,
           stamped_pdf_storage_path = $4,
           stamp_x = $5,
           stamp_y = $6,
           stamp_font_size = $7,
           updated_at = now()
       WHERE id = $1
       RETURNING *`,
      [reqId, file.originalname || "form-request.pdf", originalKey, stampedKey, useX, useY, useFontSize]
    );

    if (row.original_pdf_storage_path) {
      await this.storage.delete(String(row.original_pdf_storage_path)).catch(() => undefined);
    }
    if (row.stamped_pdf_storage_path) {
      await this.storage.delete(String(row.stamped_pdf_storage_path)).catch(() => undefined);
    }

    return updated.rows[0];
  }

  private async restampExistingPdf(row: Record<string, any>): Promise<Record<string, any>> {
    const originalBuffer = await this.storage.getBuffer(String(row.original_pdf_storage_path));
    const stampedBuffer = await stampFormRequestPdf(originalBuffer, String(row.request_number), {
      x: typeof row.stamp_x === "number" ? row.stamp_x : DEFAULT_FORM_REQUEST_STAMP.x,
      y: typeof row.stamp_y === "number" ? row.stamp_y : DEFAULT_FORM_REQUEST_STAMP.y,
      fontSize: typeof row.stamp_font_size === "number" ? row.stamp_font_size : DEFAULT_FORM_REQUEST_STAMP.fontSize
    });
    const stampedKey = `form-requests/${row.id}/stamped-${randomUUID()}.pdf`;
    await this.storage.put(stampedKey, stampedBuffer, "application/pdf");
    const updated = await this.db.query(
      `UPDATE form_requests
       SET stamped_pdf_storage_path = $2,
           updated_at = now()
       WHERE id = $1
       RETURNING *`,
      [row.id, stampedKey]
    );
    if (row.stamped_pdf_storage_path) {
      await this.storage.delete(String(row.stamped_pdf_storage_path)).catch(() => undefined);
    }
    return updated.rows[0];
  }
}
