import { BadRequestException, ForbiddenException, forwardRef, Inject, Injectable, NotFoundException } from "@nestjs/common";
import { renderPdfFromHtml } from "../common/playwright-rpc.util";
import { DatabaseService } from "../database/database.service";
import {
  buildDocumentChecklistPdfHtml,
  buildQaAssessmentPdfHtml,
  buildQaTestPlanPdfHtml,
  buildReleaseReadinessPdfHtml,
  escHtml
} from "./document-pdf.templates";
import { isUuid, toCamel, type Body } from "./legacy.helpers";
import { LegacyService } from "./legacy.service";

export interface ChecklistTemplateItem {
  docName: string;
  category: string;
  picName: string;
  isMandatory: boolean;
  notes: string;
}

const DOCUMENT_CHECKLIST_TEMPLATES: Record<string, ChecklistTemplateItem[]> = {
  new_project: [
    // A. Perencanaan
    { docName: "Izin Prinsip", category: "A. Perencanaan", picName: "Product Owner", isMandatory: true, notes: "" },
    { docName: "Perjanjian Kerja Sama External", category: "A. Perencanaan", picName: "Product", isMandatory: false, notes: "" },
    { docName: "Project Charter", category: "A. Perencanaan", picName: "Product Owner", isMandatory: true, notes: "" },
    { docName: "Business Requirement System", category: "A. Perencanaan", picName: "Product Owner", isMandatory: true, notes: "" },
    { docName: "Feasibility Study", category: "A. Perencanaan", picName: "Product Owner", isMandatory: true, notes: "" },
    { docName: "Form Request", category: "A. Perencanaan", picName: "Product Owner / Business Analyst", isMandatory: true, notes: "" },
    // B. Requirement
    { docName: "Timeline Jira", category: "B. Requirement", picName: "Business Analyst", isMandatory: true, notes: "" },
    { docName: "Business Requirement Document", category: "B. Requirement", picName: "Business Analyst", isMandatory: true, notes: "" },
    { docName: "Non Functional Requirement", category: "B. Requirement", picName: "Development Team", isMandatory: true, notes: "" },
    { docName: "Risk Register", category: "B. Requirement", picName: "Business Analyst", isMandatory: true, notes: "" },
    { docName: "Use Case Diagram", category: "B. Requirement", picName: "Developer", isMandatory: true, notes: "" },
    { docName: "Data Pembanding (Department Data)", category: "B. Requirement", picName: "Product Owner", isMandatory: true, notes: "" },
    // C. Desain Teknis
    { docName: "Entity Flow Diagram", category: "C. Desain Teknis", picName: "Developer", isMandatory: true, notes: "" },
    { docName: "Data Flow Diagram", category: "C. Desain Teknis", picName: "Developer", isMandatory: true, notes: "" },
    { docName: "Data Arsitektur (Department Data)", category: "C. Desain Teknis", picName: "Developer", isMandatory: true, notes: "" },
    { docName: "Data Dictionary", category: "C. Desain Teknis", picName: "Developer", isMandatory: true, notes: "" },
    { docName: "Specification API", category: "C. Desain Teknis", picName: "Developer", isMandatory: false, notes: "" },
    // D. Development Internal
    { docName: "Hasil Unit Test", category: "D. Development Internal", picName: "Developer", isMandatory: true, notes: "" },
    { docName: "Hasil Code Review", category: "D. Development Internal", picName: "Developer", isMandatory: true, notes: "" },
    { docName: "Change Log Document", category: "D. Development Internal", picName: "Developer", isMandatory: true, notes: "" },
    // E. Perencanaan Test (QA)
    { docName: "Plan Test", category: "E. Perencanaan Test (QA)", picName: "Quality Assurance", isMandatory: true, notes: "" },
    { docName: "Scenario Test", category: "E. Perencanaan Test (QA)", picName: "Quality Assurance", isMandatory: true, notes: "" },
    // F. Eksekusi Test
    { docName: "Hasil Smoke Testing", category: "F. Eksekusi Test", picName: "Quality Assurance", isMandatory: true, notes: "" },
    { docName: "Hasil SIT (Third Party Integration)", category: "F. Eksekusi Test", picName: "Quality Assurance", isMandatory: false, notes: "" },
    { docName: "Hasil Internal Testing", category: "F. Eksekusi Test", picName: "Quality Assurance", isMandatory: true, notes: "" },
    { docName: "Hasil Performance Test", category: "F. Eksekusi Test", picName: "Quality Assurance", isMandatory: false, notes: "" },
    { docName: "Hasil Security Test", category: "F. Eksekusi Test", picName: "Security", isMandatory: true, notes: "" },
    { docName: "Hasil Regression Test", category: "F. Eksekusi Test", picName: "Quality Assurance", isMandatory: true, notes: "" },
    { docName: "Berita Acara Show Progress", category: "F. Eksekusi Test", picName: "Business Analyst", isMandatory: false, notes: "" },
    // G. UAT & Sign-off
    { docName: "Hasil User Acceptance Test", category: "G. UAT & Sign-off", picName: "Quality Assurance", isMandatory: true, notes: "" },
    { docName: "Hasil Summary Report Testing", category: "G. UAT & Sign-off", picName: "Quality Assurance", isMandatory: true, notes: "" },
    { docName: "Berita Acara User Acceptance Test", category: "G. UAT & Sign-off", picName: "Business Analyst", isMandatory: true, notes: "" },
    { docName: "Risk Review", category: "G. UAT & Sign-off", picName: "CRM", isMandatory: true, notes: "" },
    { docName: "User Manual", category: "G. UAT & Sign-off", picName: "Business Analyst", isMandatory: true, notes: "" },
    { docName: "RoPA", category: "G. UAT & Sign-off", picName: "Product Owner", isMandatory: false, notes: "" },
    { docName: "Juklak & Juknis", category: "G. UAT & Sign-off", picName: "Product Owner", isMandatory: false, notes: "" },
    // H. Deployment & Governance
    { docName: "Release Readiness (Internal)", category: "H. Deployment & Governance", picName: "Quality Assurance", isMandatory: true, notes: "" },
    { docName: "Berita Acara Tabletop", category: "H. Deployment & Governance", picName: "Quality Assurance", isMandatory: true, notes: "" },
    { docName: "Berita Acara Komite Deploy", category: "H. Deployment & Governance", picName: "Business Analyst", isMandatory: true, notes: "" },
    { docName: "Berita Acara Deployment Dan Hasil Deployment Testing", category: "H. Deployment & Governance", picName: "CRM", isMandatory: true, notes: "" },
    { docName: "Berita Acara Serah Terima Aplikasi", category: "H. Deployment & Governance", picName: "Business Analyst", isMandatory: true, notes: "" }
  ],
  cr_trd: [
    // A. Perencanaan
    { docName: "Izin Prinsip", category: "A. Perencanaan", picName: "Product Owner", isMandatory: false, notes: "" },
    { docName: "Perjanjian Kerja Sama External", category: "A. Perencanaan", picName: "Product", isMandatory: false, notes: "" },
    { docName: "Form Technical Requirement Document", category: "A. Perencanaan", picName: "Product Owner", isMandatory: true, notes: "" },
    { docName: "Form Change Request", category: "A. Perencanaan", picName: "Product Owner", isMandatory: true, notes: "" },
    { docName: "Form Request", category: "A. Perencanaan", picName: "Product Owner / Business Analyst", isMandatory: true, notes: "" },
    // B. Requirement
    { docName: "Timeline Jira", category: "B. Requirement", picName: "Business Analyst", isMandatory: true, notes: "" },
    { docName: "Business Requirement Document", category: "B. Requirement", picName: "Business Analyst", isMandatory: false, notes: "" },
    { docName: "Non Functional Requirement", category: "B. Requirement", picName: "Development Team", isMandatory: false, notes: "" },
    { docName: "Risk Register", category: "B. Requirement", picName: "Business Analyst", isMandatory: false, notes: "" },
    { docName: "Use Case Diagram", category: "B. Requirement", picName: "Developer", isMandatory: false, notes: "" },
    { docName: "Data Pembanding (Department Data)", category: "B. Requirement", picName: "Product Owner", isMandatory: false, notes: "" },
    // C. Desain Teknis
    { docName: "Entity Flow Diagram", category: "C. Desain Teknis", picName: "Developer", isMandatory: false, notes: "" },
    { docName: "Data Flow Diagram", category: "C. Desain Teknis", picName: "Developer", isMandatory: false, notes: "" },
    { docName: "Data Arsitektur (Department Data)", category: "C. Desain Teknis", picName: "Developer", isMandatory: false, notes: "" },
    { docName: "Data Dictionary", category: "C. Desain Teknis", picName: "Developer", isMandatory: false, notes: "" },
    { docName: "Specification API", category: "C. Desain Teknis", picName: "Developer", isMandatory: false, notes: "" },
    // D. Development Internal
    { docName: "Hasil Unit Test", category: "D. Development Internal", picName: "Developer", isMandatory: false, notes: "" },
    { docName: "Hasil Code Review", category: "D. Development Internal", picName: "Developer", isMandatory: false, notes: "" },
    { docName: "Change Log Document", category: "D. Development Internal", picName: "Developer", isMandatory: true, notes: "" },
    // E. Perencanaan Test (QA)
    { docName: "Plan Test", category: "E. Perencanaan Test (QA)", picName: "Quality Assurance", isMandatory: true, notes: "" },
    { docName: "Scenario Test", category: "E. Perencanaan Test (QA)", picName: "Quality Assurance", isMandatory: true, notes: "" },
    // F. Eksekusi Test
    { docName: "Hasil Smoke Testing", category: "F. Eksekusi Test", picName: "Quality Assurance", isMandatory: true, notes: "" },
    { docName: "Hasil SIT (Third Party Integration)", category: "F. Eksekusi Test", picName: "Quality Assurance", isMandatory: false, notes: "" },
    { docName: "Hasil Internal Testing", category: "F. Eksekusi Test", picName: "Quality Assurance", isMandatory: true, notes: "" },
    { docName: "Hasil Performance Test", category: "F. Eksekusi Test", picName: "Quality Assurance", isMandatory: false, notes: "" },
    { docName: "Hasil Security Test", category: "F. Eksekusi Test", picName: "Security", isMandatory: false, notes: "" },
    { docName: "Hasil Regression Test", category: "F. Eksekusi Test", picName: "Quality Assurance", isMandatory: false, notes: "" },
    { docName: "Berita Acara Show Progress", category: "F. Eksekusi Test", picName: "Business Analyst", isMandatory: false, notes: "" },
    // G. UAT & Sign-off
    { docName: "Hasil User Acceptance Test", category: "G. UAT & Sign-off", picName: "Quality Assurance", isMandatory: true, notes: "" },
    { docName: "Hasil Summary Report Testing", category: "G. UAT & Sign-off", picName: "Quality Assurance", isMandatory: true, notes: "" },
    { docName: "Berita Acara User Acceptance Test", category: "G. UAT & Sign-off", picName: "Business Analyst", isMandatory: true, notes: "" },
    { docName: "Risk Review", category: "G. UAT & Sign-off", picName: "CRM", isMandatory: false, notes: "" },
    { docName: "User Manual", category: "G. UAT & Sign-off", picName: "Business Analyst", isMandatory: false, notes: "" },
    { docName: "RoPA", category: "G. UAT & Sign-off", picName: "Product Owner", isMandatory: false, notes: "" },
    { docName: "Juklak & Juknis", category: "G. UAT & Sign-off", picName: "Product Owner", isMandatory: false, notes: "" },
    // H. Deployment & Governance
    { docName: "Release Readiness (Internal)", category: "H. Deployment & Governance", picName: "Quality Assurance", isMandatory: true, notes: "" },
    { docName: "Berita Acara Tabletop", category: "H. Deployment & Governance", picName: "Quality Assurance", isMandatory: true, notes: "" },
    { docName: "Berita Acara Komite Deploy", category: "H. Deployment & Governance", picName: "Business Analyst", isMandatory: true, notes: "" },
    { docName: "Berita Acara Deployment Dan Hasil Deployment Testing", category: "H. Deployment & Governance", picName: "CRM", isMandatory: true, notes: "" },
    { docName: "Berita Acara Serah Terima Aplikasi", category: "H. Deployment & Governance", picName: "Business Analyst", isMandatory: false, notes: "" }
  ],
  adhoc_hotfix: [
    // A. Perencanaan
    { docName: "Form Request", category: "A. Perencanaan", picName: "Product Owner / Business Analyst", isMandatory: true, notes: "" },
    // B. Requirement
    { docName: "Timeline Jira", category: "B. Requirement", picName: "Business Analyst", isMandatory: false, notes: "" },
    { docName: "Data Pembanding (Department Data)", category: "B. Requirement", picName: "Product Owner", isMandatory: false, notes: "" },
    // G. UAT & Sign-off
    { docName: "Hasil Summary Report Testing", category: "G. UAT & Sign-off", picName: "Quality Assurance", isMandatory: true, notes: "" },
    { docName: "RoPA", category: "G. UAT & Sign-off", picName: "Product Owner", isMandatory: false, notes: "" }
  ],
  external_app: [
    // A. Perencanaan
    { docName: "Izin Prinsip", category: "A. Perencanaan", picName: "Product Owner", isMandatory: true, notes: "" },
    { docName: "Perjanjian Kerja Sama External", category: "A. Perencanaan", picName: "Product", isMandatory: true, notes: "" },
    { docName: "Project Charter", category: "A. Perencanaan", picName: "Product Owner", isMandatory: true, notes: "" },
    { docName: "Business Requirement System", category: "A. Perencanaan", picName: "Product Owner", isMandatory: false, notes: "" },
    { docName: "Feasibility Study", category: "A. Perencanaan", picName: "Product Owner", isMandatory: false, notes: "" },
    { docName: "Form Request", category: "A. Perencanaan", picName: "Product Owner / Business Analyst", isMandatory: true, notes: "" },
    // B. Requirement
    { docName: "Timeline Jira", category: "B. Requirement", picName: "Business Analyst", isMandatory: false, notes: "" },
    { docName: "Business Requirement Document", category: "B. Requirement", picName: "Business Analyst", isMandatory: false, notes: "" },
    { docName: "Non Functional Requirement", category: "B. Requirement", picName: "Development Team", isMandatory: true, notes: "" },
    { docName: "Risk Register", category: "B. Requirement", picName: "Business Analyst", isMandatory: true, notes: "" },
    { docName: "Use Case Diagram", category: "B. Requirement", picName: "Developer", isMandatory: false, notes: "" },
    { docName: "Data Pembanding (Department Data)", category: "B. Requirement", picName: "Product Owner", isMandatory: false, notes: "" },
    // C. Desain Teknis
    { docName: "Entity Flow Diagram", category: "C. Desain Teknis", picName: "Developer", isMandatory: false, notes: "" },
    { docName: "Data Flow Diagram", category: "C. Desain Teknis", picName: "Developer", isMandatory: false, notes: "" },
    { docName: "Data Arsitektur (Department Data)", category: "C. Desain Teknis", picName: "Developer", isMandatory: false, notes: "" },
    { docName: "Data Dictionary", category: "C. Desain Teknis", picName: "Developer", isMandatory: false, notes: "" },
    { docName: "Specification API", category: "C. Desain Teknis", picName: "Developer", isMandatory: false, notes: "" },
    // D. Development Internal
    { docName: "Hasil Unit Test", category: "D. Development Internal", picName: "Developer", isMandatory: false, notes: "" },
    { docName: "Hasil Code Review", category: "D. Development Internal", picName: "Developer", isMandatory: false, notes: "" },
    { docName: "Change Log Document", category: "D. Development Internal", picName: "Developer", isMandatory: false, notes: "" },
    // E. Perencanaan Test (QA)
    { docName: "Plan Test", category: "E. Perencanaan Test (QA)", picName: "Quality Assurance", isMandatory: true, notes: "" },
    { docName: "Scenario Test", category: "E. Perencanaan Test (QA)", picName: "Quality Assurance", isMandatory: true, notes: "" },
    // F. Eksekusi Test
    { docName: "Hasil Smoke Testing", category: "F. Eksekusi Test", picName: "Quality Assurance", isMandatory: true, notes: "" },
    { docName: "Hasil SIT (Third Party Integration)", category: "F. Eksekusi Test", picName: "Quality Assurance", isMandatory: true, notes: "" },
    { docName: "Hasil Internal Testing", category: "F. Eksekusi Test", picName: "Quality Assurance", isMandatory: true, notes: "" },
    { docName: "Hasil Performance Test", category: "F. Eksekusi Test", picName: "Quality Assurance", isMandatory: true, notes: "" },
    { docName: "Hasil Security Test", category: "F. Eksekusi Test", picName: "Security", isMandatory: true, notes: "" },
    { docName: "Hasil Regression Test", category: "F. Eksekusi Test", picName: "Quality Assurance", isMandatory: false, notes: "" },
    { docName: "Berita Acara Show Progress", category: "F. Eksekusi Test", picName: "Business Analyst", isMandatory: false, notes: "" },
    // G. UAT & Sign-off
    { docName: "Hasil User Acceptance Test", category: "G. UAT & Sign-off", picName: "Quality Assurance", isMandatory: true, notes: "" },
    { docName: "Hasil Summary Report Testing", category: "G. UAT & Sign-off", picName: "Quality Assurance", isMandatory: true, notes: "" },
    { docName: "Berita Acara User Acceptance Test", category: "G. UAT & Sign-off", picName: "Business Analyst", isMandatory: true, notes: "" },
    { docName: "Risk Review", category: "G. UAT & Sign-off", picName: "CRM", isMandatory: true, notes: "" },
    { docName: "User Manual", category: "G. UAT & Sign-off", picName: "Business Analyst", isMandatory: true, notes: "" },
    { docName: "RoPA", category: "G. UAT & Sign-off", picName: "Product Owner", isMandatory: false, notes: "" },
    { docName: "Juklak & Juknis", category: "G. UAT & Sign-off", picName: "Product Owner", isMandatory: true, notes: "" },
    // H. Deployment & Governance
    { docName: "Release Readiness (Internal)", category: "H. Deployment & Governance", picName: "Quality Assurance", isMandatory: true, notes: "" },
    { docName: "Berita Acara Tabletop", category: "H. Deployment & Governance", picName: "Quality Assurance", isMandatory: true, notes: "" },
    { docName: "Berita Acara Komite Deploy", category: "H. Deployment & Governance", picName: "Business Analyst", isMandatory: true, notes: "" },
    { docName: "Berita Acara Deployment Dan Hasil Deployment Testing", category: "H. Deployment & Governance", picName: "CRM", isMandatory: true, notes: "" },
    { docName: "Berita Acara Serah Terima Aplikasi", category: "H. Deployment & Governance", picName: "Business Analyst", isMandatory: true, notes: "" }
  ]
};

/**
 * Handles project document checklists, release readiness forms, and multi-step
 * document signature workflows extracted from LegacyService.
 */
@Injectable()
export class DocumentWorkflowService {
  constructor(
    private readonly db: DatabaseService,
    @Inject(forwardRef(() => LegacyService)) private readonly legacy: LegacyService
  ) {}

  private requireUser(userId?: string | null): string {
    if (!userId) throw new BadRequestException({ error: "Authentication required" });
    return userId;
  }

  async listDocumentChecklist(projectId: string, userId: string | null | undefined) {
    await this.legacy.requireProjectAccess(this.requireUser(userId), projectId);
    const res = await this.db.query(
      `SELECT dc.*, u.name AS checked_by_name
       FROM project_document_checklists dc
       LEFT JOIN users u ON u.id = dc.checked_by
       WHERE dc.project_id = $1 AND dc.deleted_at IS NULL
       ORDER BY dc.position ASC, dc.created_at ASC`,
      [projectId]
    );
    return { list: res.rows.map(toCamel) };
  }

  async createDocumentChecklistItem(projectId: string, userId: string | null | undefined, body: Body) {
    const uid = this.requireUser(userId);
    await this.legacy.requireProjectAccess(uid, projectId);
    const docName = String(body.docName ?? "").trim();
    if (!docName) throw new BadRequestException("Document name is required.");
    const category = String(body.category || "QA").trim() || "QA";
    const isMandatory = body.isMandatory !== false;
    const status = String(body.status || "Pending").trim() || "Pending";
    const picName = String(body.picName || "").trim();
    const docUrl = String(body.docUrl || "").trim();
    const notes = String(body.notes || "").trim();
    const isReady = status === "Ready";

    const posRes = await this.db.query<{ next_pos: number }>(
      `SELECT COALESCE(MAX(position), 0)::int + 1 AS next_pos FROM project_document_checklists WHERE project_id = $1 AND deleted_at IS NULL`,
      [projectId]
    );
    const position = posRes.rows[0]?.next_pos ?? 1;

    const res = await this.db.query(
      `INSERT INTO project_document_checklists
       (project_id, doc_name, category, is_mandatory, status, pic_name, doc_url, notes, checked_by, checked_at, position, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
       RETURNING *`,
      [
        projectId,
        docName,
        category,
        isMandatory,
        status,
        picName,
        docUrl,
        notes,
        isReady ? uid : null,
        isReady ? new Date() : null,
        position,
        uid
      ]
    );
    const created = toCamel(res.rows[0]);
    void this.legacy.logProjectActivity(projectId, uid, "created", "document_checklist", created.id, docName, {
      category,
      isMandatory,
      status,
    });
    return created;
  }

  async getDocumentChecklistTemplates(projectId: string, userId: string | null | undefined) {
    const uid = this.requireUser(userId);
    await this.legacy.requireProjectAccess(uid, projectId);
    return { templates: DOCUMENT_CHECKLIST_TEMPLATES };
  }

  async seedDefaultDocumentChecklist(
    projectId: string,
    userId: string | null | undefined,
    scope?: string,
    selectedDocNames?: string[]
  ) {
    const uid = this.requireUser(userId);
    await this.legacy.requireProjectAccess(uid, projectId);
    const scopeKey = scope && DOCUMENT_CHECKLIST_TEMPLATES[scope] ? scope : "new_project";
    const allTemplateItems = DOCUMENT_CHECKLIST_TEMPLATES[scopeKey];
    const allowSet =
      Array.isArray(selectedDocNames)
        ? new Set(selectedDocNames.map((name) => String(name || "").trim().toLowerCase()).filter(Boolean))
        : null;
    const templateItems = allowSet
      ? allTemplateItems.filter((item) => allowSet.has(item.docName.trim().toLowerCase()))
      : allTemplateItems;

    const existingRes = await this.db.query<{ doc_name: string; position: number }>(
      `SELECT doc_name, position FROM project_document_checklists WHERE project_id = $1 AND deleted_at IS NULL`,
      [projectId]
    );
    const existingNames = new Set(existingRes.rows.map((r) => r.doc_name.trim().toLowerCase()));
    let nextPos = existingRes.rows.reduce((max, r) => Math.max(max, r.position || 0), 0) + 1;

    let added = 0;
    for (const item of templateItems) {
      if (existingNames.has(item.docName.toLowerCase())) continue;
      await this.db.query(
        `INSERT INTO project_document_checklists
         (project_id, doc_name, category, is_mandatory, status, pic_name, notes, position, created_by)
         VALUES ($1, $2, $3, $4, 'Pending', $5, $6, $7, $8)`,
        [projectId, item.docName, item.category, item.isMandatory, item.picName, item.notes, nextPos++, uid]
      );
      added += 1;
    }
    if (added > 0) {
      void this.legacy.logProjectActivity(
        projectId,
        uid,
        "created",
        "document_checklist",
        projectId,
        `${added} template document(s) (${scopeKey})`,
        { scope: scopeKey, added, reason: `Loaded ${added} document checklist item(s) for ${scopeKey}` }
      );
    }
    return { added };
  }

  async updateDocumentChecklistItem(projectId: string, itemId: string, userId: string | null | undefined, body: Body) {
    const uid = this.requireUser(userId);
    await this.legacy.requireProjectAccess(uid, projectId);
    if (!isUuid(itemId)) throw new BadRequestException("Invalid checklist item id.");

    const existing = await this.db.query(
      `SELECT * FROM project_document_checklists WHERE id = $1 AND project_id = $2 AND deleted_at IS NULL`,
      [itemId, projectId]
    );
    if (!existing.rows.length) throw new NotFoundException("Checklist item not found.");
    const cur = existing.rows[0];

    const docName = body.docName !== undefined ? String(body.docName).trim() : cur.doc_name;
    if (!docName) throw new BadRequestException("Document name is required.");
    const category = body.category !== undefined ? String(body.category).trim() || "QA" : cur.category;
    const isMandatory = body.isMandatory !== undefined ? Boolean(body.isMandatory) : cur.is_mandatory;
    const status = body.status !== undefined ? String(body.status).trim() || "Pending" : cur.status;
    const picName = body.picName !== undefined ? String(body.picName).trim() : cur.pic_name;
    const docUrl = body.docUrl !== undefined ? String(body.docUrl).trim() : cur.doc_url;
    const notes = body.notes !== undefined ? String(body.notes).trim() : cur.notes;

    let checkedBy = cur.checked_by;
    let checkedAt = cur.checked_at;
    if (body.status !== undefined) {
      if (status === "Ready") {
        checkedBy = uid;
        checkedAt = new Date();
      } else {
        checkedBy = null;
        checkedAt = null;
      }
    }

    const res = await this.db.query(
      `UPDATE project_document_checklists
       SET doc_name = $3, category = $4, is_mandatory = $5, status = $6,
           pic_name = $7, doc_url = $8, notes = $9, checked_by = $10, checked_at = $11, updated_at = now()
       WHERE id = $1 AND project_id = $2 AND deleted_at IS NULL
       RETURNING *`,
      [itemId, projectId, docName, category, isMandatory, status, picName, docUrl, notes, checkedBy, checkedAt]
    );
    const updated = toCamel(res.rows[0]);
    const reason =
      body.status !== undefined
        ? `Status set to ${status}`
        : body.isMandatory !== undefined
          ? `Requirement set to ${isMandatory ? "Mandatory" : "Optional"}`
          : "Document checklist item updated";
    void this.legacy.logProjectActivity(projectId, uid, "updated", "document_checklist", itemId, docName, {
      status,
      isMandatory,
      reason,
    });
    return updated;
  }

  async deleteDocumentChecklistItem(projectId: string, itemId: string, userId: string | null | undefined) {
    const uid = this.requireUser(userId);
    await this.legacy.requireProjectAccess(uid, projectId);
    if (!isUuid(itemId)) throw new BadRequestException("Invalid checklist item id.");
    const res = await this.db.query<{ doc_name: string }>(
      `UPDATE project_document_checklists SET deleted_at = now(), updated_at = now()
       WHERE id = $1 AND project_id = $2 AND deleted_at IS NULL
       RETURNING doc_name`,
      [itemId, projectId]
    );
    if (res.rows[0]) {
      void this.legacy.logProjectActivity(projectId, uid, "deleted", "document_checklist", itemId, res.rows[0].doc_name, {});
    }
    return { ok: true };
  }

  async bulkDeleteDocumentChecklistItems(
    projectId: string,
    userId: string | null | undefined,
    itemIds: unknown
  ) {
    const uid = this.requireUser(userId);
    await this.legacy.requireProjectAccess(uid, projectId);
    const validIds = Array.isArray(itemIds)
      ? Array.from(new Set(itemIds.map((id) => String(id || "").trim()).filter((id) => isUuid(id))))
      : [];
    if (validIds.length === 0) {
      throw new BadRequestException("Select at least one valid checklist item to delete.");
    }
    const res = await this.db.query<{ id: string; doc_name: string }>(
      `UPDATE project_document_checklists
       SET deleted_at = now(), updated_at = now()
       WHERE project_id = $1 AND id = ANY($2::uuid[]) AND deleted_at IS NULL
       RETURNING id, doc_name`,
      [projectId, validIds]
    );
    const deleted = res.rows.length;
    if (deleted > 0) {
      void this.legacy.logProjectActivity(
        projectId,
        uid,
        "deleted",
        "document_checklist",
        projectId,
        `${deleted} document checklist item(s)`,
        { count: deleted, docNames: res.rows.map((r) => r.doc_name).slice(0, 10) }
      );
    }
    return { ok: true, deleted };
  }

  async getReleaseReadiness(projectId: string, userId: string | null | undefined) {
    await this.legacy.requireProjectAccess(this.requireUser(userId), projectId);
    const res = await this.db.query<{ data: Record<string, unknown>; updated_at: string }>(
      `SELECT data, updated_at FROM project_release_readiness WHERE project_id = $1 LIMIT 1`,
      [projectId]
    );
    return {
      data: res.rows[0]?.data ?? null,
      updatedAt: res.rows[0]?.updated_at ?? null,
    };
  }

  async saveReleaseReadiness(projectId: string, userId: string | null | undefined, body: Body) {
    const uid = this.requireUser(userId);
    await this.legacy.requireProjectAccess(uid, projectId);
    const payload = body?.data && typeof body.data === "object" ? body.data : body;
    const prevRow = (
      await this.db.query<{ data: Record<string, unknown> | null }>(
        `SELECT data FROM project_release_readiness WHERE project_id = $1`,
        [projectId]
      )
    ).rows[0];
    const res = await this.db.query<{ data: Record<string, unknown>; updated_at: string }>(
      `INSERT INTO project_release_readiness (project_id, data, updated_by)
       VALUES ($1, $2::jsonb, $3)
       ON CONFLICT (project_id) DO UPDATE
         SET data = EXCLUDED.data,
             updated_by = EXCLUDED.updated_by,
             updated_at = now()
       RETURNING data, updated_at`,
      [projectId, JSON.stringify(payload ?? {}), uid]
    );
    const docTitle =
      typeof (payload as Record<string, unknown>)?.applicationProject === "string" &&
      (payload as Record<string, unknown>).applicationProject
        ? String((payload as Record<string, unknown>).applicationProject)
        : "Release Readiness";
    void this.legacy.logProjectActivity(projectId, uid, "updated", "release_readiness", projectId, docTitle, {
      reason: "Updated QA Readiness Release form",
    });
    if (prevRow?.data && this.docContentChanged(prevRow.data, payload)) {
      await this.resetSignatureWorkflowOnEdit(projectId, "release_readiness", "default");
    }
    return {
      data: res.rows[0]?.data ?? payload,
      updatedAt: res.rows[0]?.updated_at ?? new Date().toISOString(),
    };
  }

  async getQaAssessment(projectId: string, userId: string | null | undefined) {
    await this.legacy.requireProjectAccess(this.requireUser(userId), projectId);
    const res = await this.db.query<{ data: Record<string, unknown>; updated_at: string }>(
      `SELECT data, updated_at FROM project_qa_assessments WHERE project_id = $1 LIMIT 1`,
      [projectId]
    );
    return {
      data: res.rows[0]?.data ?? null,
      updatedAt: res.rows[0]?.updated_at ?? null,
    };
  }

  async saveQaAssessment(projectId: string, userId: string | null | undefined, body: Body) {
    const uid = this.requireUser(userId);
    const project = (await this.legacy.requireProjectAccess(uid, projectId)) as Record<string, unknown>;
    const role = this.legacy.normalizeRole(String(project.caller_role || ""));
    if (role !== "owner" && role !== "manager" && role !== "team_lead" && role !== "qa_engineer") {
      throw new ForbiddenException({
        error: "You do not have permission to edit the QA Assessment for this project.",
      });
    }
    const payload = body?.data && typeof body.data === "object" && !Array.isArray(body.data) ? body.data : body;
    const serialized = JSON.stringify(payload ?? {});
    if (serialized.length > 64_000) {
      throw new BadRequestException({ error: "QA Assessment payload is too large." });
    }
    const prevRow = (
      await this.db.query<{ data: Record<string, unknown> | null }>(
        `SELECT data FROM project_qa_assessments WHERE project_id = $1`,
        [projectId]
      )
    ).rows[0];
    const res = await this.db.query<{ data: Record<string, unknown>; updated_at: string }>(
      `INSERT INTO project_qa_assessments (project_id, data, updated_by)
       VALUES ($1, $2::jsonb, $3)
       ON CONFLICT (project_id) DO UPDATE
         SET data = EXCLUDED.data,
             updated_by = EXCLUDED.updated_by,
             updated_at = now()
       RETURNING data, updated_at`,
      [projectId, serialized, uid]
    );
    const picQa =
      typeof (payload as Record<string, unknown>)?.picQa === "string" && (payload as Record<string, unknown>).picQa
        ? String((payload as Record<string, unknown>).picQa)
        : "QA Assessment";
    void this.legacy.logProjectActivity(projectId, uid, "updated", "qa_assessment", projectId, picQa, {
      reason: "Updated QA Assessment form",
    });
    if (prevRow?.data && this.docContentChanged(prevRow.data, payload)) {
      await this.resetSignatureWorkflowOnEdit(projectId, "qa_assessment", "default");
    }
    return {
      data: res.rows[0]?.data ?? payload,
      updatedAt: res.rows[0]?.updated_at ?? new Date().toISOString(),
    };
  }

  private signatureNotificationLink(projectId: string, docType: string, docId: string) {
    if (docType === "qa_test_plan") {
      return { linkEntityType: "test_plan", linkEntityId: `${projectId}:${docId}` };
    }
    if (docType === "qa_assessment") {
      return { linkEntityType: "qa_assessment", linkEntityId: projectId };
    }
    if (docType === "test_suite_cases") {
      return { linkEntityType: "test_suite", linkEntityId: `${projectId}:${docId}` };
    }
    return { linkEntityType: "release_readiness", linkEntityId: projectId };
  }

  private async notifySingleUser(
    targetUserId: string | null | undefined,
    opts: { type: string; title: string; body?: string; linkEntityType?: string; linkEntityId?: string }
  ) {
    if (!targetUserId) return;
    await this.db.query(
      `INSERT INTO notifications (user_id, type, title, body, link_entity_type, link_entity_id)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [targetUserId, opts.type, opts.title, opts.body || null, opts.linkEntityType || null, opts.linkEntityId || null]
    );
  }

  docContentChanged(prev: unknown, next: unknown): boolean {
    if (!prev || typeof prev !== "object" || !next || typeof next !== "object") return true;
    const IGNORED_SIGNOFF_KEYS = new Set([
      "signOff",
      "makerName",
      "makerRole",
      "approverName",
      "approverRole",
      "cityDateLabel",
    ]);
    const canonicalize = (val: unknown): unknown => {
      if (Array.isArray(val)) return val.map(canonicalize);
      if (val && typeof val === "object") {
        const sorted: Record<string, unknown> = {};
        for (const k of Object.keys(val as Record<string, unknown>).sort()) {
          sorted[k] = canonicalize((val as Record<string, unknown>)[k]);
        }
        return sorted;
      }
      return val;
    };
    const strip = (obj: Record<string, unknown>) => {
      const copy: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(obj)) {
        if (!IGNORED_SIGNOFF_KEYS.has(k)) {
          copy[k] = v;
        }
      }
      return JSON.stringify(canonicalize(copy));
    };
    return strip(prev as Record<string, unknown>) !== strip(next as Record<string, unknown>);
  }

  async resetSignatureWorkflowOnEdit(projectId: string, docType: string, docId: string) {
    const wfRes = await this.db.query<{ id: string; status: string }>(
      `SELECT id, status FROM document_signature_workflows
       WHERE project_id = $1 AND doc_type = $2 AND doc_id = $3`,
      [projectId, docType, docId]
    );
    const wf = wfRes.rows[0];
    if (!wf || (wf.status !== "pending" && wf.status !== "completed")) return;

    await this.db.transaction(async (client) => {
      await client.query(
        `UPDATE document_signature_workflows
         SET status = 'draft',
             rejected_by = NULL,
             rejected_at = NULL,
             rejection_reason = NULL,
             updated_at = now()
         WHERE id = $1`,
        [wf.id]
      );
      await client.query(
        `UPDATE document_signature_steps
         SET status = 'pending',
             signed_by_user_id = NULL,
             signed_name = NULL,
             signature_data_url = NULL,
             signed_at = NULL,
             rejection_reason = NULL
         WHERE workflow_id = $1`,
        [wf.id]
      );
    });
    void this.legacy.logProjectActivity(projectId, null, "updated", "signature_workflow", wf.id, `${docType}:${docId}`, {
      action: "reset_on_edit",
      docType,
      docId,
    });
  }

  private async loadDocumentSignatureWorkflow(projectId: string, docType: string, docId: string) {
    const wfRes = await this.db.query<Record<string, any>>(
      `SELECT w.*,
              req.name AS requested_by_name,
              req.email AS requested_by_email,
              rej.name AS rejected_by_name
       FROM document_signature_workflows w
       LEFT JOIN users req ON req.id = w.requested_by
       LEFT JOIN users rej ON rej.id = w.rejected_by
       WHERE w.project_id = $1 AND w.doc_type = $2 AND w.doc_id = $3`,
      [projectId, docType, docId]
    );
    const wf = wfRes.rows[0];
    if (!wf) {
      return {
        id: null,
        projectId,
        docType,
        docId,
        docTitle: "",
        status: "draft",
        requestedBy: null,
        requestedByName: null,
        requestedAt: null,
        rejectedBy: null,
        rejectedByName: null,
        rejectedAt: null,
        rejectionReason: null,
        updatedAt: null,
        steps: [],
      };
    }

    const stepsRes = await this.db.query<Record<string, any>>(
      `SELECT s.*,
              u.name AS assigned_user_name,
              u.email AS assigned_user_email
       FROM document_signature_steps s
       LEFT JOIN users u ON u.id = s.assigned_user_id
       WHERE s.workflow_id = $1
       ORDER BY s.step_order ASC`,
      [wf.id]
    );

    return {
      id: wf.id,
      projectId: wf.project_id,
      docType: wf.doc_type,
      docId: wf.doc_id,
      docTitle: wf.doc_title ?? "",
      status: wf.status,
      requestedBy: wf.requested_by,
      requestedByName: wf.requested_by_name || wf.requested_by_email || null,
      requestedAt: wf.requested_at,
      rejectedBy: wf.rejected_by,
      rejectedByName: wf.rejected_by_name || null,
      rejectedAt: wf.rejected_at,
      rejectionReason: wf.rejection_reason,
      updatedAt: wf.updated_at,
      steps: stepsRes.rows.map((s) => ({
        id: s.id,
        stepOrder: s.step_order,
        slotKey: s.slot_key,
        slotLabel: s.slot_label,
        roleLabel: s.role_label,
        assignedUserId: s.assigned_user_id,
        assignedUserName: s.assigned_user_name || s.assigned_user_email || null,
        assignedUserEmail: s.assigned_user_email || null,
        status: s.status,
        signedByUserId: s.signed_by_user_id,
        signedName: s.signed_name,
        signatureDataUrl: s.signature_data_url,
        signedAt: s.signed_at,
        rejectionReason: s.rejection_reason,
      })),
    };
  }

  async getDocumentSignatureWorkflow(userId: string | null | undefined, projectId: string, docType: string, docId: string) {
    const uid = this.requireUser(userId);
    await this.legacy.requireProjectAccess(uid, projectId);
    return this.loadDocumentSignatureWorkflow(projectId, docType, docId);
  }

  async listMyPendingSignatures(userId: string | null | undefined) {
    const uid = this.requireUser(userId);
    const res = await this.db.query<{
      step_id: string;
      slot_label: string;
      role_label: string;
      project_id: string;
      project_name: string;
      doc_type: string;
      doc_id: string;
      doc_title: string;
      requested_at: string | null;
      requested_by_name: string | null;
    }>(
      `SELECT s.id AS step_id,
              s.slot_label,
              s.role_label,
              w.project_id,
              p.name AS project_name,
              w.doc_type,
              w.doc_id,
              w.doc_title,
              w.requested_at,
              COALESCE(req.name, req.email) AS requested_by_name
       FROM document_signature_steps s
       JOIN document_signature_workflows w ON w.id = s.workflow_id
       JOIN projects p ON p.id = w.project_id AND p.deleted_at IS NULL
       LEFT JOIN users req ON req.id = w.requested_by
       WHERE w.status = 'pending'
         AND s.assigned_user_id = $1
         AND s.status = 'pending'
         AND NOT EXISTS (
           SELECT 1
           FROM document_signature_steps prev
           WHERE prev.workflow_id = w.id
             AND prev.step_order < s.step_order
             AND prev.status <> 'signed'
         )
       ORDER BY w.requested_at DESC NULLS LAST
       LIMIT 12`,
      [uid]
    );

    return res.rows.map((r) => ({
      stepId: r.step_id,
      slotLabel: r.slot_label,
      roleLabel: r.role_label,
      projectId: r.project_id,
      projectName: r.project_name,
      docType: r.doc_type,
      docId: r.doc_id,
      docTitle: r.doc_title || r.doc_type,
      requestedAt: r.requested_at,
      requestedByName: r.requested_by_name,
      href:
        r.doc_type === "qa_test_plan"
          ? `/projects/${r.project_id}/plans/${r.doc_id}`
          : r.doc_type === "qa_assessment"
          ? `/projects/${r.project_id}/qa-assessment`
          : r.doc_type === "test_suite_cases"
          ? `/projects/${r.project_id}/testcases?suiteId=${r.doc_id}`
          : `/projects/${r.project_id}/release-readiness`,
    }));
  }

  async requestDocumentSignature(
    userId: string | null | undefined,
    projectId: string,
    docType: string,
    docId: string,
    body: Body
  ) {
    const uid = this.requireUser(userId);
    await this.legacy.requireProjectAccess(uid, projectId);

    const rawSteps = Array.isArray(body?.steps) ? body.steps : [];
    if (rawSteps.length < 2) {
      throw new BadRequestException({ error: "Minimal 2 tahap tanda tangan (mis. Tester dan Lead) diperlukan." });
    }

    const steps = rawSteps.map((s: any, idx: number) => {
      const assignedUserId = String(s?.assignedUserId || "").trim();
      if (!assignedUserId) {
        throw new BadRequestException({ error: `User untuk tahap "${s?.slotLabel || idx + 1}" wajib dipilih.` });
      }
      return {
        stepOrder: idx + 1,
        slotKey: String(s?.slotKey || `step_${idx + 1}`).slice(0, 64),
        slotLabel: String(s?.slotLabel || `Tahap ${idx + 1}`).slice(0, 128),
        roleLabel: String(s?.roleLabel || "").slice(0, 128),
        assignedUserId,
      };
    });

    const userRes = await this.db.query<{ name: string | null; email: string; signature_data_url: string | null }>(
      `SELECT name, email, signature_data_url FROM users WHERE id = $1`,
      [uid]
    );
    const signer = userRes.rows[0];
    if (!signer?.signature_data_url) {
      throw new BadRequestException({
        error: "Anda belum mengupload tanda tangan (TTD) di halaman My Account.",
      });
    }
    const signerFullName = (signer.name || signer.email || "").trim();
    const docTitle = String(body?.docTitle || docType).trim() || docType;

    const workflowId = await this.db.transaction(async (client) => {
      const wfUpsert = await client.query<{ id: string }>(
        `INSERT INTO document_signature_workflows
           (project_id, doc_type, doc_id, doc_title, status, requested_by, requested_at, rejected_by, rejected_at, rejection_reason, updated_at)
         VALUES ($1, $2, $3, $4, 'pending', $5, now(), NULL, NULL, NULL, now())
         ON CONFLICT (project_id, doc_type, doc_id) DO UPDATE
           SET doc_title = EXCLUDED.doc_title,
               status = 'pending',
               requested_by = EXCLUDED.requested_by,
               requested_at = now(),
               rejected_by = NULL,
               rejected_at = NULL,
               rejection_reason = NULL,
               updated_at = now()
         RETURNING id`,
        [projectId, docType, docId, docTitle, uid]
      );
      const workflowId = wfUpsert.rows[0].id;
      await client.query(`DELETE FROM document_signature_steps WHERE workflow_id = $1`, [workflowId]);

      for (const st of steps) {
        const isFirst = st.stepOrder === 1;
        await client.query(
          `INSERT INTO document_signature_steps
             (workflow_id, step_order, slot_key, slot_label, role_label, assigned_user_id, status, signed_by_user_id, signed_name, signature_data_url, signed_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, ${isFirst ? "now()" : "NULL"})`,
          [
            workflowId,
            st.stepOrder,
            st.slotKey,
            st.slotLabel,
            st.roleLabel,
            st.assignedUserId,
            isFirst ? "signed" : "pending",
            isFirst ? uid : null,
            isFirst ? signerFullName : null,
            isFirst ? signer.signature_data_url : null,
          ]
        );
      }
      return workflowId;
    });

    void this.legacy.logProjectActivity(projectId, uid, "created", "signature_workflow", workflowId, docTitle, {
      action: "requested",
      docType,
      docId,
      stepsCount: steps.length,
    });

    const nextStep = steps[1];
    if (nextStep && nextStep.assignedUserId !== uid) {
      const link = this.signatureNotificationLink(projectId, docType, docId);
      await this.notifySingleUser(nextStep.assignedUserId, {
        type: "signature_requested",
        title: `Permintaan TTD (${nextStep.slotLabel}): ${docTitle}`,
        body: `${signerFullName} telah menandatangani dan meminta tanda tangan Anda.`,
        ...link,
      });
    }

    return this.loadDocumentSignatureWorkflow(projectId, docType, docId);
  }

  async signDocumentStep(userId: string | null | undefined, projectId: string, docType: string, docId: string) {
    const uid = this.requireUser(userId);
    await this.legacy.requireProjectAccess(uid, projectId);

    const wf = await this.loadDocumentSignatureWorkflow(projectId, docType, docId);
    if (!wf.id || wf.status !== "pending") {
      throw new BadRequestException({ error: "Tidak ada permintaan tanda tangan aktif untuk dokumen ini." });
    }
    const nextPending = wf.steps.find((s) => s.status === "pending");
    if (!nextPending) {
      throw new BadRequestException({ error: "Semua tahap tanda tangan sudah selesai." });
    }
    if (nextPending.assignedUserId !== uid) {
      throw new ForbiddenException({
        error: `Saat ini giliran ${nextPending.assignedUserName || nextPending.slotLabel} untuk menandatangani dokumen ini.`,
      });
    }

    const userRes = await this.db.query<{ name: string | null; email: string; signature_data_url: string | null }>(
      `SELECT name, email, signature_data_url FROM users WHERE id = $1`,
      [uid]
    );
    const signer = userRes.rows[0];
    if (!signer?.signature_data_url) {
      throw new BadRequestException({
        error: "Anda belum mengupload tanda tangan (TTD) di halaman My Account.",
      });
    }
    const signerFullName = (signer.name || signer.email || "").trim();

    await this.db.query(
      `UPDATE document_signature_steps
       SET status = 'signed',
           signed_by_user_id = $2,
           signed_name = $3,
           signature_data_url = $4,
           signed_at = now()
       WHERE id = $1`,
      [nextPending.id, uid, signerFullName, signer.signature_data_url]
    );

    const remaining = wf.steps.filter((s) => s.stepOrder > nextPending.stepOrder && s.status === "pending");
    const link = this.signatureNotificationLink(projectId, docType, docId);
    if (remaining.length > 0) {
      const nextStep = remaining[0];
      await this.db.query(`UPDATE document_signature_workflows SET updated_at = now() WHERE id = $1`, [wf.id]);
      if (nextStep.assignedUserId && nextStep.assignedUserId !== uid) {
        await this.notifySingleUser(nextStep.assignedUserId, {
          type: "signature_requested",
          title: `Giliran TTD (${nextStep.slotLabel}): ${wf.docTitle}`,
          body: `${signerFullName} telah menyetujui. Sekarang giliran Anda menandatangani.`,
          ...link,
        });
      }
    } else {
      await this.db.query(`UPDATE document_signature_workflows SET status = 'completed', updated_at = now() WHERE id = $1`, [wf.id]);
      if (wf.requestedBy && wf.requestedBy !== uid) {
        await this.notifySingleUser(wf.requestedBy, {
          type: "signature_completed",
          title: `Semua TTD selesai: ${wf.docTitle}`,
          body: `Seluruh pihak yang dibutuhkan telah menandatangani dokumen ini.`,
          ...link,
        });
      }
    }

    void this.legacy.logProjectActivity(projectId, uid, "updated", "signature_workflow", wf.id, wf.docTitle, {
      action: "signed",
      docType,
      docId,
      stepOrder: nextPending.stepOrder,
      slotKey: nextPending.slotKey,
      completed: remaining.length === 0,
    });

    return this.loadDocumentSignatureWorkflow(projectId, docType, docId);
  }

  async rejectDocumentStep(
    userId: string | null | undefined,
    projectId: string,
    docType: string,
    docId: string,
    body: Body
  ) {
    const uid = this.requireUser(userId);
    await this.legacy.requireProjectAccess(uid, projectId);

    const reason = String(body?.reason || "").trim();
    if (!reason) {
      throw new BadRequestException({ error: "Catatan alasan penolakan (Reject) wajib diisi." });
    }

    const wf = await this.loadDocumentSignatureWorkflow(projectId, docType, docId);
    if (!wf.id || wf.status !== "pending") {
      throw new BadRequestException({ error: "Tidak ada permintaan tanda tangan aktif untuk ditolak." });
    }
    const nextPending = wf.steps.find((s) => s.status === "pending");
    if (!nextPending) {
      throw new BadRequestException({ error: "Tidak ada tahap aktif untuk ditolak." });
    }
    if (nextPending.assignedUserId !== uid) {
      throw new ForbiddenException({
        error: `Saat ini giliran ${nextPending.assignedUserName || nextPending.slotLabel}, Anda tidak bisa menolak tahap ini.`,
      });
    }

    await this.db.transaction(async (client) => {
      await client.query(
        `UPDATE document_signature_steps
         SET status = 'rejected', rejection_reason = $2
         WHERE id = $1`,
        [nextPending.id, reason]
      );
      await client.query(
        `UPDATE document_signature_workflows
         SET status = 'rejected',
             rejected_by = $2,
             rejected_at = now(),
             rejection_reason = $3,
             updated_at = now()
         WHERE id = $1`,
        [wf.id, uid, reason]
      );
    });

    if (wf.requestedBy && wf.requestedBy !== uid) {
      const link = this.signatureNotificationLink(projectId, docType, docId);
      await this.notifySingleUser(wf.requestedBy, {
        type: "signature_rejected",
        title: `TTD Ditolak (${nextPending.slotLabel}): ${wf.docTitle}`,
        body: `Alasan: ${reason}`,
        ...link,
      });
    }

    void this.legacy.logProjectActivity(projectId, uid, "updated", "signature_workflow", wf.id, wf.docTitle, {
      action: "rejected",
      docType,
      docId,
      stepOrder: nextPending.stepOrder,
      slotKey: nextPending.slotKey,
      reason,
    });

    return this.loadDocumentSignatureWorkflow(projectId, docType, docId);
  }

  private safeSlug(raw: string, fallback: string): string {
    return (
      String(raw || "")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 48) || fallback
    );
  }

  async exportQaAssessmentPdf(projectId: string, userId: string | null | undefined) {
    const uid = this.requireUser(userId);
    const project = (await this.legacy.requireProjectAccess(uid, projectId)) as Record<string, unknown>;
    const projectName = String(project.name || "Project");
    const [assessmentRes, wf] = await Promise.all([
      this.getQaAssessment(projectId, uid),
      this.loadDocumentSignatureWorkflow(projectId, "qa_assessment", "default"),
    ]);
    const html = buildQaAssessmentPdfHtml(
      (assessmentRes.data ?? {}) as Record<string, unknown>,
      projectName,
      wf.steps
    );
    const buffer = await renderPdfFromHtml({
      html,
      footerTemplate: `<div style="width:100%;font-size:8px;color:#64748b;padding:0 18mm;display:flex;justify-content:space-between;"><span>QA Assessment — ${escHtml(projectName)}</span><span>Page <span class="pageNumber"></span> of <span class="totalPages"></span></span></div>`,
      margin: { top: "16mm", bottom: "16mm", left: "18mm", right: "18mm" },
    });
    return {
      fileName: `qa-assessment-${this.safeSlug(projectName, "project")}.pdf`,
      buffer,
    };
  }

  async exportReleaseReadinessPdf(projectId: string, userId: string | null | undefined) {
    const uid = this.requireUser(userId);
    const project = (await this.legacy.requireProjectAccess(uid, projectId)) as Record<string, unknown>;
    const projectName = String(project.name || "Project");
    const [rrRes, wf] = await Promise.all([
      this.getReleaseReadiness(projectId, uid),
      this.loadDocumentSignatureWorkflow(projectId, "release_readiness", "default"),
    ]);
    const html = buildReleaseReadinessPdfHtml(
      (rrRes.data ?? {}) as Record<string, unknown>,
      projectName,
      wf.steps
    );
    const buffer = await renderPdfFromHtml({
      html,
      landscape: true,
      footerTemplate: `<div style="width:100%;font-size:8px;color:#64748b;padding:0 11mm;display:flex;justify-content:space-between;"><span>QA Readiness Release — ${escHtml(projectName)}</span><span>Page <span class="pageNumber"></span> of <span class="totalPages"></span></span></div>`,
      margin: { top: "8mm", bottom: "12mm", left: "11mm", right: "11mm" },
    });
    return {
      fileName: `release-readiness-${this.safeSlug(projectName, "project")}.pdf`,
      buffer,
    };
  }

  async exportDocumentChecklistPdf(projectId: string, userId: string | null | undefined) {
    const uid = this.requireUser(userId);
    const project = (await this.legacy.requireProjectAccess(uid, projectId)) as Record<string, unknown>;
    const projectName = String(project.name || "Project");
    const [{ list }, userRes] = await Promise.all([
      this.listDocumentChecklist(projectId, uid),
      this.db.query<{ name: string | null; email: string | null }>(
        "SELECT name, email FROM users WHERE id = $1 LIMIT 1",
        [uid]
      ),
    ]);
    const preparedBy = userRes.rows[0]?.name || userRes.rows[0]?.email || "QA Team";
    const html = buildDocumentChecklistPdfHtml({
      items: list,
      projectName,
      preparedBy,
    });
    const buffer = await renderPdfFromHtml({
      html,
      footerTemplate: `<div style="width:100%;font-size:8px;color:#64748b;padding:0 12mm;display:flex;justify-content:space-between;"><span>Komite Deploy Checklist — ${escHtml(projectName)}</span><span>Page <span class="pageNumber"></span> of <span class="totalPages"></span></span></div>`,
      margin: { top: "14mm", bottom: "16mm", left: "12mm", right: "12mm" },
    });
    return {
      fileName: `document-checklist-${this.safeSlug(projectName, "project")}.pdf`,
      buffer,
    };
  }

  async exportQaTestPlanPdf(projectId: string, planId: string, userId: string | null | undefined) {
    const uid = this.requireUser(userId);
    await this.legacy.requireProjectAccess(uid, projectId);
    if (!isUuid(planId)) {
      throw new NotFoundException({ error: "Plan not found." });
    }
    const planRes = await this.db.query<{
      name: string | null;
      target_release: string | null;
      qa_plan: Record<string, unknown> | null;
    }>(
      `SELECT name, target_release, qa_plan FROM plans WHERE id = $1 AND project_id = $2 AND deleted_at IS NULL LIMIT 1`,
      [planId, projectId]
    );
    const plan = planRes.rows[0];
    if (!plan) {
      throw new NotFoundException({ error: "Plan not found." });
    }
    const wf = await this.loadDocumentSignatureWorkflow(projectId, "qa_test_plan", planId);
    const html = buildQaTestPlanPdfHtml(
      (plan.qa_plan ?? {}) as Record<string, unknown>,
      String(plan.name || "QA Test Plan"),
      String(plan.target_release || ""),
      wf.steps
    );
    const buffer = await renderPdfFromHtml({
      html,
      footerTemplate: `<div style="width:100%;font-size:8px;color:#64748b;padding:0 14mm;display:flex;justify-content:space-between;"><span>FORM QA TEST PLAN</span><span>Page <span class="pageNumber"></span> of <span class="totalPages"></span></span></div>`,
      margin: { top: "12mm", bottom: "14mm", left: "14mm", right: "14mm" },
    });
    return {
      fileName: `qa-test-plan-${this.safeSlug(String(plan.name || "plan"), "plan")}.pdf`,
      buffer,
    };
  }
}
