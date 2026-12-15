import { BadRequestException, ForbiddenException, forwardRef, Inject, Injectable, NotFoundException, Optional } from "@nestjs/common";
import { DatabaseService } from "../database/database.service";
import { renderPdfFromHtml } from "../common/playwright-rpc.util";
import { escHtml } from "./document-pdf.templates";
import { isUuid, type Body } from "./legacy.helpers";
import { LegacyService } from "./legacy.service";
import { WorkspaceProjectsService } from "./workspace-projects.service";

export const WEEKLY_PODS = ["BRINESIA", "BRINSAPP", "DATA", "Core System"] as const;
export type WeeklyPod = (typeof WEEKLY_PODS)[number];

export const WEEKLY_RAG_STATUSES = ["Hijau", "Kuning", "Merah"] as const;
export type WeeklyRagStatus = (typeof WEEKLY_RAG_STATUSES)[number];

function normalizePod(raw: unknown): WeeklyPod {
  const val = String(raw ?? "").trim();
  const matched = WEEKLY_PODS.find((p) => p.toLowerCase() === val.toLowerCase());
  if (!matched) {
    throw new BadRequestException({ error: `Pod harus salah satu dari: ${WEEKLY_PODS.join(", ")}` });
  }
  return matched;
}

function normalizeRagStatus(raw: unknown): WeeklyRagStatus {
  const val = String(raw ?? "Hijau").trim();
  const matched = WEEKLY_RAG_STATUSES.find((s) => s.toLowerCase() === val.toLowerCase());
  if (!matched) {
    throw new BadRequestException({ error: `Status RAG harus salah satu dari: ${WEEKLY_RAG_STATUSES.join(", ")}` });
  }
  return matched;
}

function normalizeWeekStart(raw: unknown): string {
  const val = String(raw ?? "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(val)) {
    throw new BadRequestException({ error: "weekStart harus berformat YYYY-MM-DD" });
  }
  return val;
}

function addDaysYmd(ymd: string, days: number): string {
  const d = new Date(`${ymd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function normalizeReportDate(raw: unknown, weekStart: string): string {
  if (raw === undefined || raw === null || String(raw).trim() === "") {
    return weekStart;
  }
  const val = String(raw).trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(val)) {
    throw new BadRequestException({ error: "reportDate harus berformat YYYY-MM-DD" });
  }
  const weekEnd = addDaysYmd(weekStart, 6);
  if (val < weekStart || val > weekEnd) {
    throw new BadRequestException({
      error: `Tanggal laporan harus berada dalam rentang minggu ${weekStart} s/d ${weekEnd}.`,
    });
  }
  return val;
}

function clampNonNegativeInt(raw: unknown, max = 1000000): number {
  const n = Number(raw ?? 0);
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.min(max, Math.round(n));
}

function formatDateIndo(dateStr: string): string {
  const d = new Date(`${dateStr}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return dateStr;
  return d.toLocaleDateString("id-ID", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

@Injectable()
export class WeeklyReportService {
  constructor(
    private readonly db: DatabaseService,
    private readonly workspaceProjects: WorkspaceProjectsService,
    @Optional() @Inject(forwardRef(() => LegacyService)) private readonly legacy?: LegacyService
  ) {}

  private requireUser(userId?: string | null): string {
    if (!userId) throw new BadRequestException({ error: "Authentication required" });
    return userId;
  }

  private async getWorkspaceContext(userId: string) {
    const ws = await this.workspaceProjects.workspace(userId);
    const workspaceId = String(ws.id || ws.workspaceId);
    if (!isUuid(workspaceId)) {
      throw new NotFoundException({ error: "Workspace not found" });
    }
    const role = String(ws.role || "qa_engineer").toLowerCase();
    const isLeadOrAdmin = role === "owner" || role === "manager" || role === "admin" || role === "lead_qa";
    return { workspaceId, role, isLeadOrAdmin };
  }

  private mapEntryRow(row: Record<string, any>) {
    const weekRaw = row.week_start instanceof Date ? row.week_start.toISOString().slice(0, 10) : String(row.week_start).slice(0, 10);
    const reportRaw = row.report_date
      ? row.report_date instanceof Date
        ? row.report_date.toISOString().slice(0, 10)
        : String(row.report_date).slice(0, 10)
      : weekRaw;
    return {
      id: String(row.id),
      workspaceId: String(row.workspace_id),
      userId: String(row.user_id),
      qaName: String(row.qa_name || ""),
      weekStart: weekRaw,
      reportDate: reportRaw,
      pod: String(row.pod),
      projectId: row.project_id ? String(row.project_id) : null,
      projectName: String(row.project_name || ""),
      taskSummary: String(row.task_summary || ""),
      testCasesExecuted: Number(row.test_cases_executed ?? 0),
      defectCritical: Number(row.defect_critical ?? 0),
      defectMajor: Number(row.defect_major ?? 0),
      defectMinor: Number(row.defect_minor ?? 0),
      blockerRisk: String(row.blocker_risk || ""),
      progressPercent: Number(row.progress_percent ?? 0),
      needsEscalation: Boolean(row.needs_escalation),
      notes: String(row.notes || ""),
      nextWeekPlan: String(row.next_week_plan || ""),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  async listEntries(userId: string | null | undefined, query: Body = {}) {
    const uid = this.requireUser(userId);
    const { workspaceId, isLeadOrAdmin } = await this.getWorkspaceContext(uid);
    const weekStart = query.weekStart ? normalizeWeekStart(query.weekStart) : null;
    const pod = query.pod && String(query.pod).trim() !== "all" ? normalizePod(query.pod) : null;

    const filters: string[] = ["workspace_id = $1"];
    const values: unknown[] = [workspaceId];

    if (weekStart) {
      values.push(weekStart);
      filters.push(`week_start = $${values.length}`);
    }
    if (pod) {
      values.push(pod);
      filters.push(`pod = $${values.length}`);
    }

    const res = await this.db.query<Record<string, any>>(
      `SELECT * FROM weekly_qa_entries
       WHERE ${filters.join(" AND ")}
       ORDER BY week_start DESC, pod ASC, qa_name ASC, created_at ASC`,
      values
    );

    const entries = res.rows.map((r) => this.mapEntryRow(r));
    const submitterNames = Array.from(new Set(entries.map((e) => e.qaName).filter(Boolean)));

    return {
      weekStart,
      pods: WEEKLY_PODS,
      isLeadOrAdmin,
      entries,
      activeSubmitters: submitterNames,
    };
  }

  async createEntry(userId: string | null | undefined, body: Body) {
    const uid = this.requireUser(userId);
    const { workspaceId } = await this.getWorkspaceContext(uid);

    const weekStart = normalizeWeekStart(body.weekStart);
    const reportDate = normalizeReportDate(body.reportDate, weekStart);
    const pod = normalizePod(body.pod);
    const projectName = String(body.projectName ?? "").trim();
    if (!projectName) {
      throw new BadRequestException({ error: "Nama proyek wajib diisi." });
    }

    const projectId = body.projectId && isUuid(String(body.projectId)) ? String(body.projectId) : null;

    let qaName = String(body.qaName ?? "").trim();
    if (!qaName) {
      const userRes = await this.db.query<{ name: string | null; email: string | null }>(
        "SELECT name, email FROM users WHERE id = $1 LIMIT 1",
        [uid]
      );
      qaName = userRes.rows[0]?.name || userRes.rows[0]?.email || "QA Member";
    }

    const res = await this.db.query<Record<string, any>>(
      `INSERT INTO weekly_qa_entries (
         workspace_id, user_id, qa_name, week_start, report_date, pod, project_id, project_name,
         task_summary, test_cases_executed, defect_critical, defect_major, defect_minor,
         blocker_risk, progress_percent, needs_escalation, notes, next_week_plan
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)
       RETURNING *`,
      [
        workspaceId,
        uid,
        qaName,
        weekStart,
        reportDate,
        pod,
        projectId,
        projectName,
        String(body.taskSummary ?? "").trim(),
        clampNonNegativeInt(body.testCasesExecuted),
        clampNonNegativeInt(body.defectCritical),
        clampNonNegativeInt(body.defectMajor),
        clampNonNegativeInt(body.defectMinor),
        String(body.blockerRisk ?? "").trim(),
        clampNonNegativeInt(body.progressPercent, 100),
        Boolean(body.needsEscalation),
        String(body.notes ?? "").trim(),
        String(body.nextWeekPlan ?? "").trim(),
      ]
    );

    const created = this.mapEntryRow(res.rows[0]);
    void this.legacy?.logWorkspaceActivity(
      workspaceId,
      uid,
      "weekly_report_created",
      "weekly_report_entry",
      created.id,
      `${created.pod} · ${created.projectName}`,
      { weekStart, reportDate, qaName: created.qaName }
    );
    return created;
  }

  async updateEntry(userId: string | null | undefined, entryId: string, body: Body) {
    const uid = this.requireUser(userId);
    if (!isUuid(entryId)) throw new NotFoundException({ error: "Entry not found." });

    const { workspaceId, isLeadOrAdmin } = await this.getWorkspaceContext(uid);
    const existingRes = await this.db.query<Record<string, any>>(
      `SELECT * FROM weekly_qa_entries WHERE id = $1 AND workspace_id = $2 LIMIT 1`,
      [entryId, workspaceId]
    );
    const existing = existingRes.rows[0];
    if (!existing) throw new NotFoundException({ error: "Entry not found." });

    if (String(existing.user_id) !== uid && !isLeadOrAdmin) {
      throw new ForbiddenException({ error: "Anda hanya dapat mengubah laporan milik Anda sendiri." });
    }

    const existingWeekStart =
      existing.week_start instanceof Date ? existing.week_start.toISOString().slice(0, 10) : String(existing.week_start).slice(0, 10);
    const weekStart = body.weekStart !== undefined ? normalizeWeekStart(body.weekStart) : undefined;
    const effectiveWeekStart = weekStart ?? existingWeekStart;
    const reportDate = body.reportDate !== undefined ? normalizeReportDate(body.reportDate, effectiveWeekStart) : undefined;
    const pod = body.pod !== undefined ? normalizePod(body.pod) : undefined;
    const projectName = body.projectName !== undefined ? String(body.projectName).trim() : undefined;
    if (projectName !== undefined && !projectName) {
      throw new BadRequestException({ error: "Nama proyek tidak boleh kosong." });
    }
    const projectId =
      body.projectId === null || body.projectId === ""
        ? null
        : body.projectId !== undefined && isUuid(String(body.projectId))
        ? String(body.projectId)
        : existing.project_id;

    const res = await this.db.query<Record<string, any>>(
      `UPDATE weekly_qa_entries
       SET qa_name = COALESCE($1, qa_name),
           week_start = COALESCE($2, week_start),
           report_date = COALESCE($3, report_date),
           pod = COALESCE($4, pod),
           project_id = $5,
           project_name = COALESCE($6, project_name),
           task_summary = COALESCE($7, task_summary),
           test_cases_executed = COALESCE($8, test_cases_executed),
           defect_critical = COALESCE($9, defect_critical),
           defect_major = COALESCE($10, defect_major),
           defect_minor = COALESCE($11, defect_minor),
           blocker_risk = COALESCE($12, blocker_risk),
           progress_percent = COALESCE($13, progress_percent),
           needs_escalation = COALESCE($14, needs_escalation),
           notes = COALESCE($15, notes),
           next_week_plan = COALESCE($16, next_week_plan),
           updated_at = now()
       WHERE id = $17 AND workspace_id = $18
       RETURNING *`,
      [
        body.qaName !== undefined ? String(body.qaName).trim() : null,
        weekStart ?? null,
        reportDate ?? null,
        pod ?? null,
        projectId,
        projectName ?? null,
        body.taskSummary !== undefined ? String(body.taskSummary).trim() : null,
        body.testCasesExecuted !== undefined ? clampNonNegativeInt(body.testCasesExecuted) : null,
        body.defectCritical !== undefined ? clampNonNegativeInt(body.defectCritical) : null,
        body.defectMajor !== undefined ? clampNonNegativeInt(body.defectMajor) : null,
        body.defectMinor !== undefined ? clampNonNegativeInt(body.defectMinor) : null,
        body.blockerRisk !== undefined ? String(body.blockerRisk).trim() : null,
        body.progressPercent !== undefined ? clampNonNegativeInt(body.progressPercent, 100) : null,
        body.needsEscalation !== undefined ? Boolean(body.needsEscalation) : null,
        body.notes !== undefined ? String(body.notes).trim() : null,
        body.nextWeekPlan !== undefined ? String(body.nextWeekPlan).trim() : null,
        entryId,
        workspaceId,
      ]
    );

    const updated = this.mapEntryRow(res.rows[0]);
    void this.legacy?.logWorkspaceActivity(
      workspaceId,
      uid,
      "weekly_report_updated",
      "weekly_report_entry",
      updated.id,
      `${updated.pod} · ${updated.projectName}`,
      { weekStart: updated.weekStart, reportDate: updated.reportDate, qaName: updated.qaName }
    );
    return updated;
  }

  async deleteEntry(userId: string | null | undefined, entryId: string) {
    const uid = this.requireUser(userId);
    if (!isUuid(entryId)) throw new NotFoundException({ error: "Entry not found." });

    const { workspaceId, isLeadOrAdmin } = await this.getWorkspaceContext(uid);
    const existingRes = await this.db.query<{ id: string; user_id: string }>(
      `SELECT id, user_id FROM weekly_qa_entries WHERE id = $1 AND workspace_id = $2 LIMIT 1`,
      [entryId, workspaceId]
    );
    const existing = existingRes.rows[0];
    if (!existing) throw new NotFoundException({ error: "Entry not found." });

    if (String(existing.user_id) !== uid && !isLeadOrAdmin) {
      throw new ForbiddenException({ error: "Anda hanya dapat menghapus laporan milik Anda sendiri." });
    }

    await this.db.query(`DELETE FROM weekly_qa_entries WHERE id = $1 AND workspace_id = $2`, [entryId, workspaceId]);
    void this.legacy?.logWorkspaceActivity(workspaceId, uid, "weekly_report_deleted", "weekly_report_entry", entryId, null, {});
    return { deleted: true, id: entryId };
  }

  async getAutoMetrics(userId: string | null | undefined, query: Body = {}) {
    const uid = this.requireUser(userId);
    await this.getWorkspaceContext(uid);

    const weekStart = normalizeWeekStart(query.weekStart);
    const projectId = String(query.projectId ?? "").trim();
    if (!isUuid(projectId)) {
      throw new BadRequestException({ error: "projectId wajib valid UUID." });
    }

    const execRes = await this.db.query<{ cnt: string }>(
      `SELECT COUNT(e.id)::text AS cnt
       FROM executions e
       JOIN cycle_items ci ON ci.id = e.cycle_item_id
       JOIN cycles c ON c.id = ci.cycle_id
       WHERE c.project_id = $1
         AND e.deleted_at IS NULL
         AND e.status IS DISTINCT FROM 'Untested'
         AND COALESCE(e.executed_at, e.updated_at) >= $2::date
         AND COALESCE(e.executed_at, e.updated_at) < ($2::date + INTERVAL '7 days')`,
      [projectId, weekStart]
    );

    const bugRes = await this.db.query<{
      crit: string;
      maj: string;
      min: string;
    }>(
      `SELECT
         COUNT(*) FILTER (WHERE LOWER(COALESCE(severity, '')) = 'critical')::text AS crit,
         COUNT(*) FILTER (WHERE LOWER(COALESCE(severity, '')) IN ('high', 'major'))::text AS maj,
         COUNT(*) FILTER (WHERE LOWER(COALESCE(severity, '')) IN ('medium', 'low', 'minor'))::text AS min
       FROM bugs
       WHERE project_id = $1
         AND deleted_at IS NULL
         AND created_at >= $2::date
         AND created_at < ($2::date + INTERVAL '7 days')`,
      [projectId, weekStart]
    );

    return {
      weekStart,
      projectId,
      testCasesExecuted: Number(execRes.rows[0]?.cnt ?? 0),
      defectCritical: Number(bugRes.rows[0]?.crit ?? 0),
      defectMajor: Number(bugRes.rows[0]?.maj ?? 0),
      defectMinor: Number(bugRes.rows[0]?.min ?? 0),
    };
  }

  async listPodSummaries(userId: string | null | undefined, query: Body = {}) {
    const uid = this.requireUser(userId);
    const { workspaceId } = await this.getWorkspaceContext(uid);
    const weekStart = normalizeWeekStart(query.weekStart);

    const [savedRes, entriesRes] = await Promise.all([
      this.db.query<Record<string, any>>(
        `SELECT * FROM weekly_pod_summaries WHERE workspace_id = $1 AND week_start = $2`,
        [workspaceId, weekStart]
      ),
      this.db.query<Record<string, any>>(
        `SELECT pod, qa_name, test_cases_executed, defect_critical, defect_major, defect_minor, next_week_plan, project_name
         FROM weekly_qa_entries
         WHERE workspace_id = $1 AND week_start = $2
         ORDER BY created_at ASC`,
        [workspaceId, weekStart]
      ),
    ]);

    const savedByPod = new Map<string, Record<string, any>>();
    for (const row of savedRes.rows) {
      savedByPod.set(String(row.pod), row);
    }

    const liveByPod = new Map<
      string,
      { members: Set<string>; totalTc: number; crit: number; maj: number; min: number; entryCount: number }
    >();
    for (const row of entriesRes.rows) {
      const p = String(row.pod);
      const cur = liveByPod.get(p) ?? { members: new Set(), totalTc: 0, crit: 0, maj: 0, min: 0, entryCount: 0 };
      if (row.qa_name) cur.members.add(String(row.qa_name));
      cur.totalTc += Number(row.test_cases_executed ?? 0);
      cur.crit += Number(row.defect_critical ?? 0);
      cur.maj += Number(row.defect_major ?? 0);
      cur.min += Number(row.defect_minor ?? 0);
      cur.entryCount += 1;
      liveByPod.set(p, cur);
    }

    const summaries = WEEKLY_PODS.map((pod) => {
      const saved = savedByPod.get(pod);
      const live = liveByPod.get(pod);
      const liveMembersText = live ? Array.from(live.members).map((m) => `- ${m}`).join("\n") : "";
      return {
        id: saved ? String(saved.id) : null,
        workspaceId,
        weekStart,
        pod,
        picUserId: saved?.pic_user_id ? String(saved.pic_user_id) : null,
        picName: String(saved?.pic_name ?? ""),
        activeMembers: saved ? String(saved.active_members ?? "") : liveMembersText,
        totalTestCases: saved ? Number(saved.total_test_cases ?? 0) : live?.totalTc ?? 0,
        defectCritical: saved ? Number(saved.defect_critical ?? 0) : live?.crit ?? 0,
        defectMajor: saved ? Number(saved.defect_major ?? 0) : live?.maj ?? 0,
        defectMinor: saved ? Number(saved.defect_minor ?? 0) : live?.min ?? 0,
        ragStatus: String(saved?.rag_status ?? "Hijau") as WeeklyRagStatus,
        mainRiskHighlight: String(saved?.main_risk_highlight ?? "Tidak ada"),
        needsLeadDecision: Boolean(saved?.needs_lead_decision ?? false),
        nextWeekPlan: String(saved?.next_week_plan ?? ""),
        liveEntryCount: live?.entryCount ?? 0,
        isSynced: Boolean(saved),
        updatedAt: saved?.updated_at ?? null,
      };
    });

    return { weekStart, pods: WEEKLY_PODS, summaries };
  }

  async upsertPodSummary(userId: string | null | undefined, podParam: string, body: Body) {
    const uid = this.requireUser(userId);
    const { workspaceId } = await this.getWorkspaceContext(uid);
    const pod = normalizePod(podParam);
    const weekStart = normalizeWeekStart(body.weekStart);
    const ragStatus = normalizeRagStatus(body.ragStatus);

    const picUserId = body.picUserId && isUuid(String(body.picUserId)) ? String(body.picUserId) : null;

    const res = await this.db.query<Record<string, any>>(
      `INSERT INTO weekly_pod_summaries (
         workspace_id, week_start, pod, pic_user_id, pic_name, active_members,
         total_test_cases, defect_critical, defect_major, defect_minor,
         rag_status, main_risk_highlight, needs_lead_decision, next_week_plan, updated_by
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
       ON CONFLICT (workspace_id, week_start, pod)
       DO UPDATE SET
         pic_user_id = EXCLUDED.pic_user_id,
         pic_name = EXCLUDED.pic_name,
         active_members = EXCLUDED.active_members,
         total_test_cases = EXCLUDED.total_test_cases,
         defect_critical = EXCLUDED.defect_critical,
         defect_major = EXCLUDED.defect_major,
         defect_minor = EXCLUDED.defect_minor,
         rag_status = EXCLUDED.rag_status,
         main_risk_highlight = EXCLUDED.main_risk_highlight,
         needs_lead_decision = EXCLUDED.needs_lead_decision,
         next_week_plan = EXCLUDED.next_week_plan,
         updated_by = EXCLUDED.updated_by,
         updated_at = now()
       RETURNING *`,
      [
        workspaceId,
        weekStart,
        pod,
        picUserId,
        String(body.picName ?? "").trim(),
        String(body.activeMembers ?? "").trim(),
        clampNonNegativeInt(body.totalTestCases),
        clampNonNegativeInt(body.defectCritical),
        clampNonNegativeInt(body.defectMajor),
        clampNonNegativeInt(body.defectMinor),
        ragStatus,
        String(body.mainRiskHighlight ?? "").trim(),
        Boolean(body.needsLeadDecision),
        String(body.nextWeekPlan ?? "").trim(),
        uid,
      ]
    );

    const row = res.rows[0];
    void this.legacy?.logWorkspaceActivity(
      workspaceId,
      uid,
      "weekly_pod_updated",
      "weekly_pod_summary",
      String(row.id),
      `${pod} (${weekStart})`,
      { pod, weekStart, ragStatus }
    );
    return {
      id: String(row.id),
      workspaceId: String(row.workspace_id),
      weekStart,
      pod: String(row.pod),
      picUserId: row.pic_user_id ? String(row.pic_user_id) : null,
      picName: String(row.pic_name ?? ""),
      activeMembers: String(row.active_members ?? ""),
      totalTestCases: Number(row.total_test_cases ?? 0),
      defectCritical: Number(row.defect_critical ?? 0),
      defectMajor: Number(row.defect_major ?? 0),
      defectMinor: Number(row.defect_minor ?? 0),
      ragStatus: String(row.rag_status ?? "Hijau") as WeeklyRagStatus,
      mainRiskHighlight: String(row.main_risk_highlight ?? ""),
      needsLeadDecision: Boolean(row.needs_lead_decision),
      nextWeekPlan: String(row.next_week_plan ?? ""),
      isSynced: true,
      updatedAt: row.updated_at,
    };
  }

  async syncPodSummaryFromEntries(userId: string | null | undefined, podParam: string, body: Body) {
    const uid = this.requireUser(userId);
    const { workspaceId } = await this.getWorkspaceContext(uid);
    const pod = normalizePod(podParam);
    const weekStart = normalizeWeekStart(body.weekStart);

    const [entriesRes, existingRes] = await Promise.all([
      this.db.query<Record<string, any>>(
        `SELECT qa_name, project_name, task_summary, test_cases_executed, defect_critical, defect_major, defect_minor, next_week_plan
         FROM weekly_qa_entries
         WHERE workspace_id = $1 AND week_start = $2 AND pod = $3
         ORDER BY created_at ASC`,
        [workspaceId, weekStart, pod]
      ),
      this.db.query<Record<string, any>>(
        `SELECT * FROM weekly_pod_summaries WHERE workspace_id = $1 AND week_start = $2 AND pod = $3 LIMIT 1`,
        [workspaceId, weekStart, pod]
      ),
    ]);

    const members = Array.from(new Set(entriesRes.rows.map((r) => String(r.qa_name || "").trim()).filter(Boolean)));
    const activeMembers = members.map((m) => `- ${m}`).join("\n");
    const totalTestCases = entriesRes.rows.reduce((acc, r) => acc + Number(r.test_cases_executed ?? 0), 0);
    const defectCritical = entriesRes.rows.reduce((acc, r) => acc + Number(r.defect_critical ?? 0), 0);
    const defectMajor = entriesRes.rows.reduce((acc, r) => acc + Number(r.defect_major ?? 0), 0);
    const defectMinor = entriesRes.rows.reduce((acc, r) => acc + Number(r.defect_minor ?? 0), 0);

    const planLines: string[] = [];
    const seenPlans = new Set<string>();
    entriesRes.rows.forEach((r) => {
      const proj = String(r.project_name || "").trim();
      const plan = String(r.next_week_plan || "").trim();
      const fallback = String(r.task_summary || "").trim();
      const text = plan || fallback;
      if (!proj && !text) return;
      const line = proj && text ? `${proj} -> ${text}` : proj || text;
      if (!seenPlans.has(line.toLowerCase())) {
        seenPlans.add(line.toLowerCase());
        planLines.push(`${planLines.length + 1}. ${line}`);
      }
    });

    const existing = existingRes.rows[0];
    return this.upsertPodSummary(uid, pod, {
      weekStart,
      picUserId: existing?.pic_user_id ?? null,
      picName: existing?.pic_name || members[0] || "",
      activeMembers,
      totalTestCases,
      defectCritical,
      defectMajor,
      defectMinor,
      ragStatus: existing?.rag_status || "Hijau",
      mainRiskHighlight: existing?.main_risk_highlight || "Tidak ada",
      needsLeadDecision: existing?.needs_lead_decision ?? false,
      nextWeekPlan: planLines.join("\n"),
    });
  }

  async getDeptHeadReport(userId: string | null | undefined, query: Body = {}) {
    const uid = this.requireUser(userId);
    const { workspaceId } = await this.getWorkspaceContext(uid);
    const weekStart = normalizeWeekStart(query.weekStart);

    const [podItemsRes, strategicRes, podSummariesRes] = await Promise.all([
      this.db.query<Record<string, any>>(
        `SELECT * FROM weekly_dept_head_pod_items WHERE workspace_id = $1 AND week_start = $2`,
        [workspaceId, weekStart]
      ),
      this.db.query<Record<string, any>>(
        `SELECT * FROM weekly_dept_head_strategic WHERE workspace_id = $1 AND week_start = $2 LIMIT 1`,
        [workspaceId, weekStart]
      ),
      this.db.query<Record<string, any>>(
        `SELECT * FROM weekly_pod_summaries WHERE workspace_id = $1 AND week_start = $2`,
        [workspaceId, weekStart]
      ),
    ]);

    const itemByPod = new Map<string, Record<string, any>>();
    for (const row of podItemsRes.rows) itemByPod.set(String(row.pod), row);

    const summaryByPod = new Map<string, Record<string, any>>();
    for (const row of podSummariesRes.rows) summaryByPod.set(String(row.pod), row);

    const podItems = WEEKLY_PODS.map((pod) => {
      const saved = itemByPod.get(pod);
      const podSum = summaryByPod.get(pod);
      return {
        id: saved ? String(saved.id) : null,
        workspaceId,
        weekStart,
        pod,
        ragStatus: String(saved?.rag_status ?? podSum?.rag_status ?? "Hijau") as WeeklyRagStatus,
        highlightMainIssue: String(saved?.highlight_main_issue ?? (podSum?.main_risk_highlight && podSum.main_risk_highlight !== "Tidak ada" ? podSum.main_risk_highlight : "")),
        resourceIssue: String(saved?.resource_issue ?? "-"),
        deptHeadDecision: String(saved?.dept_head_decision ?? ""),
        followUp: String(saved?.follow_up ?? ""),
        isSaved: Boolean(saved),
        updatedAt: saved?.updated_at ?? null,
      };
    });

    const strat = strategicRes.rows[0];
    const strategic = {
      id: strat ? String(strat.id) : null,
      workspaceId,
      weekStart,
      topCrossPodRisks: String(strat?.top_cross_pod_risks ?? ""),
      resourceHiringNeeds: String(strat?.resource_hiring_needs ?? ""),
      pendingGoNoGo: String(strat?.pending_go_no_go ?? ""),
      otherNotes: String(strat?.other_notes ?? ""),
      updatedAt: strat?.updated_at ?? null,
    };

    return { weekStart, pods: WEEKLY_PODS, podItems, strategic };
  }

  async upsertDeptHeadPodItem(userId: string | null | undefined, podParam: string, body: Body) {
    const uid = this.requireUser(userId);
    const { workspaceId } = await this.getWorkspaceContext(uid);
    const pod = normalizePod(podParam);
    const weekStart = normalizeWeekStart(body.weekStart);
    const ragStatus = normalizeRagStatus(body.ragStatus);

    const res = await this.db.query<Record<string, any>>(
      `INSERT INTO weekly_dept_head_pod_items (
         workspace_id, week_start, pod, rag_status, highlight_main_issue,
         resource_issue, dept_head_decision, follow_up, updated_by
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
       ON CONFLICT (workspace_id, week_start, pod)
       DO UPDATE SET
         rag_status = EXCLUDED.rag_status,
         highlight_main_issue = EXCLUDED.highlight_main_issue,
         resource_issue = EXCLUDED.resource_issue,
         dept_head_decision = EXCLUDED.dept_head_decision,
         follow_up = EXCLUDED.follow_up,
         updated_by = EXCLUDED.updated_by,
         updated_at = now()
       RETURNING *`,
      [
        workspaceId,
        weekStart,
        pod,
        ragStatus,
        String(body.highlightMainIssue ?? "").trim(),
        String(body.resourceIssue ?? "-").trim() || "-",
        String(body.deptHeadDecision ?? "").trim(),
        String(body.followUp ?? "").trim(),
        uid,
      ]
    );

    const row = res.rows[0];
    void this.legacy?.logWorkspaceActivity(
      workspaceId,
      uid,
      "weekly_dept_head_updated",
      "weekly_dept_head",
      String(row.id),
      `${pod} (${weekStart})`,
      { pod, weekStart, ragStatus }
    );
    return {
      id: String(row.id),
      workspaceId: String(row.workspace_id),
      weekStart,
      pod: String(row.pod),
      ragStatus: String(row.rag_status ?? "Hijau") as WeeklyRagStatus,
      highlightMainIssue: String(row.highlight_main_issue ?? ""),
      resourceIssue: String(row.resource_issue ?? "-"),
      deptHeadDecision: String(row.dept_head_decision ?? ""),
      followUp: String(row.follow_up ?? ""),
      isSaved: true,
      updatedAt: row.updated_at,
    };
  }

  async syncDeptHeadPodFromSummary(userId: string | null | undefined, podParam: string, body: Body) {
    const uid = this.requireUser(userId);
    const { workspaceId } = await this.getWorkspaceContext(uid);
    const pod = normalizePod(podParam);
    const weekStart = normalizeWeekStart(body.weekStart);

    const [podSumRes, entriesRes, existingRes] = await Promise.all([
      this.db.query<Record<string, any>>(
        `SELECT * FROM weekly_pod_summaries WHERE workspace_id = $1 AND week_start = $2 AND pod = $3 LIMIT 1`,
        [workspaceId, weekStart, pod]
      ),
      this.db.query<Record<string, any>>(
        `SELECT project_name, blocker_risk, defect_critical, defect_major, defect_minor, next_week_plan
         FROM weekly_qa_entries
         WHERE workspace_id = $1 AND week_start = $2 AND pod = $3
         ORDER BY created_at ASC`,
        [workspaceId, weekStart, pod]
      ),
      this.db.query<Record<string, any>>(
        `SELECT * FROM weekly_dept_head_pod_items WHERE workspace_id = $1 AND week_start = $2 AND pod = $3 LIMIT 1`,
        [workspaceId, weekStart, pod]
      ),
    ]);

    const podSum = podSumRes.rows[0];
    const existing = existingRes.rows[0];

    const highlightParts: string[] = [];
    if (podSum?.main_risk_highlight && String(podSum.main_risk_highlight).trim() && String(podSum.main_risk_highlight).trim() !== "Tidak ada") {
      highlightParts.push(String(podSum.main_risk_highlight).trim());
    }
    const defectNotes = entriesRes.rows
      .filter((r) => Number(r.defect_critical ?? 0) > 0 || Number(r.defect_major ?? 0) > 0)
      .map((r) => `${r.project_name} (${r.defect_critical} Critical, ${r.defect_major} Major, ${r.defect_minor} Minor)`);
    if (defectNotes.length > 0) {
      highlightParts.push(`Defect tercatat: ${defectNotes.join("; ")}.`);
    }
    const blockers = entriesRes.rows.map((r) => String(r.blocker_risk || "").trim()).filter(Boolean);
    if (blockers.length > 0) {
      highlightParts.push(blockers.join(" "));
    }

    const followUpDraft =
      String(podSum?.next_week_plan ?? "").trim() ||
      entriesRes.rows
        .map((r) => {
          const p = String(r.next_week_plan || "").trim();
          return p ? `${r.project_name}: ${p}` : "";
        })
        .filter(Boolean)
        .join("; ");

    return this.upsertDeptHeadPodItem(uid, pod, {
      weekStart,
      ragStatus: podSum?.rag_status || existing?.rag_status || "Hijau",
      highlightMainIssue: highlightParts.join(" ") || existing?.highlight_main_issue || "",
      resourceIssue: existing?.resource_issue || "-",
      deptHeadDecision:
        existing?.dept_head_decision ||
        (podSum?.needs_lead_decision ? "Perlu review & keputusan Dept Head terkait eskalasi POD." : "Monitoring kesiapan release & eskalasi bila diperlukan."),
      followUp: followUpDraft || existing?.follow_up || "",
    });
  }

  async upsertDeptHeadStrategic(userId: string | null | undefined, body: Body) {
    const uid = this.requireUser(userId);
    const { workspaceId } = await this.getWorkspaceContext(uid);
    const weekStart = normalizeWeekStart(body.weekStart);

    const res = await this.db.query<Record<string, any>>(
      `INSERT INTO weekly_dept_head_strategic (
         workspace_id, week_start, top_cross_pod_risks, resource_hiring_needs,
         pending_go_no_go, other_notes, updated_by
       ) VALUES ($1,$2,$3,$4,$5,$6,$7)
       ON CONFLICT (workspace_id, week_start)
       DO UPDATE SET
         top_cross_pod_risks = EXCLUDED.top_cross_pod_risks,
         resource_hiring_needs = EXCLUDED.resource_hiring_needs,
         pending_go_no_go = EXCLUDED.pending_go_no_go,
         other_notes = EXCLUDED.other_notes,
         updated_by = EXCLUDED.updated_by,
         updated_at = now()
       RETURNING *`,
      [
        workspaceId,
        weekStart,
        String(body.topCrossPodRisks ?? "").trim(),
        String(body.resourceHiringNeeds ?? "").trim(),
        String(body.pendingGoNoGo ?? "").trim(),
        String(body.otherNotes ?? "").trim(),
        uid,
      ]
    );

    const row = res.rows[0];
    void this.legacy?.logWorkspaceActivity(
      workspaceId,
      uid,
      "weekly_dept_head_updated",
      "weekly_dept_head",
      String(row.id),
      `Ringkasan Strategis (${weekStart})`,
      { weekStart }
    );
    return {
      id: String(row.id),
      workspaceId: String(row.workspace_id),
      weekStart,
      topCrossPodRisks: String(row.top_cross_pod_risks ?? ""),
      resourceHiringNeeds: String(row.resource_hiring_needs ?? ""),
      pendingGoNoGo: String(row.pending_go_no_go ?? ""),
      otherNotes: String(row.other_notes ?? ""),
      updatedAt: row.updated_at,
    };
  }

  async syncDeptHeadStrategicFromPods(userId: string | null | undefined, body: Body) {
    const uid = this.requireUser(userId);
    const weekStart = normalizeWeekStart(body.weekStart);
    const { podItems, strategic } = await this.getDeptHeadReport(uid, { weekStart });

    const riskSnippets = podItems
      .filter((p) => p.highlightMainIssue.trim())
      .map((p) => `${p.pod}: ${p.highlightMainIssue.trim()}`);

    const decisionSnippets = podItems
      .filter((p) => p.deptHeadDecision.trim())
      .map((p) => `${p.pod}: ${p.deptHeadDecision.trim()}`);

    return this.upsertDeptHeadStrategic(uid, {
      weekStart,
      topCrossPodRisks: riskSnippets.join(" ") || strategic.topCrossPodRisks,
      resourceHiringNeeds: strategic.resourceHiringNeeds,
      pendingGoNoGo: strategic.pendingGoNoGo || decisionSnippets.join(" "),
      otherNotes: strategic.otherNotes,
    });
  }

  async exportExcelData(userId: string | null | undefined, query: Body = {}) {
    const uid = this.requireUser(userId);
    const weekStart = normalizeWeekStart(query.weekStart);
    const tab = String(query.tab || "entries").toLowerCase();

    if (tab === "dept_head") {
      const { podItems, strategic } = await this.getDeptHeadReport(uid, { weekStart });
      const headers = [
        "Minggu (tgl mulai)",
        "Pod",
        "Status (RAG)",
        "Highlight / Isu Utama",
        "Isu Resource (jika ada)",
        "Keputusan yang Dibutuhkan Dept Head",
        "Tindak Lanjut",
      ];
      const rows: Array<Record<string, unknown>> = podItems.map((p) => ({
        "Minggu (tgl mulai)": formatDateIndo(p.weekStart),
        Pod: p.pod,
        "Status (RAG)": p.ragStatus,
        "Highlight / Isu Utama": p.highlightMainIssue,
        "Isu Resource (jika ada)": p.resourceIssue,
        "Keputusan yang Dibutuhkan Dept Head": p.deptHeadDecision,
        "Tindak Lanjut": p.followUp,
      }));
      rows.push(
        { "Minggu (tgl mulai)": "", Pod: "", "Status (RAG)": "", "Highlight / Isu Utama": "", "Isu Resource (jika ada)": "", "Keputusan yang Dibutuhkan Dept Head": "", "Tindak Lanjut": "" },
        { "Minggu (tgl mulai)": "RINGKASAN STRATEGIS MINGGU INI", Pod: "", "Status (RAG)": "", "Highlight / Isu Utama": "", "Isu Resource (jika ada)": "", "Keputusan yang Dibutuhkan Dept Head": "", "Tindak Lanjut": "" },
        { "Minggu (tgl mulai)": "Top risiko lintas pod", Pod: strategic.topCrossPodRisks, "Status (RAG)": "", "Highlight / Isu Utama": "", "Isu Resource (jika ada)": "", "Keputusan yang Dibutuhkan Dept Head": "", "Tindak Lanjut": "" },
        { "Minggu (tgl mulai)": "Kebutuhan resource / hiring", Pod: strategic.resourceHiringNeeds, "Status (RAG)": "", "Highlight / Isu Utama": "", "Isu Resource (jika ada)": "", "Keputusan yang Dibutuhkan Dept Head": "", "Tindak Lanjut": "" },
        { "Minggu (tgl mulai)": "Keputusan Go/No-Go tertunda", Pod: strategic.pendingGoNoGo, "Status (RAG)": "", "Highlight / Isu Utama": "", "Isu Resource (jika ada)": "", "Keputusan yang Dibutuhkan Dept Head": "", "Tindak Lanjut": "" },
        { "Minggu (tgl mulai)": "Lainnya", Pod: strategic.otherNotes, "Status (RAG)": "", "Highlight / Isu Utama": "", "Isu Resource (jika ada)": "", "Keputusan yang Dibutuhkan Dept Head": "", "Tindak Lanjut": "" }
      );
      return {
        fileName: `laporan-dept-head-${weekStart}.xlsx`,
        sheetName: "Laporan Dept Head",
        headers,
        rows,
      };
    }

    if (tab === "pod") {
      const { summaries } = await this.listPodSummaries(uid, { weekStart });
      const headers = [
        "Minggu (tgl mulai)",
        "Pod",
        "PIC",
        "Anggota Aktif",
        "Total Test Case",
        "Defect Critical",
        "Defect Major",
        "Defect Minor",
        "Status (RAG)",
        "Risiko Utama / Highlight",
        "Butuh Keputusan QA Lead?",
        "Plan seminggu kedepan",
      ];
      const rows = summaries.map((s) => ({
        "Minggu (tgl mulai)": formatDateIndo(s.weekStart),
        Pod: s.pod,
        PIC: s.picName,
        "Anggota Aktif": s.activeMembers,
        "Total Test Case": s.totalTestCases,
        "Defect Critical": s.defectCritical,
        "Defect Major": s.defectMajor,
        "Defect Minor": s.defectMinor,
        "Status (RAG)": s.ragStatus,
        "Risiko Utama / Highlight": s.mainRiskHighlight,
        "Butuh Keputusan QA Lead?": s.needsLeadDecision ? "Ya" : "Tidak",
        "Plan seminggu kedepan": s.nextWeekPlan,
      }));
      return {
        fileName: `ringkasan-pod-${weekStart}.xlsx`,
        sheetName: "Ringkasan POD",
        headers,
        rows,
      };
    }

    const { entries } = await this.listEntries(uid, { weekStart });
    const headers = [
      "Minggu (tgl mulai)",
      "Tanggal Laporan",
      "Nama QA",
      "Pod",
      "Proyek",
      "Ringkasan Task Testing",
      "Test Case Dijalankan",
      "Defect Critical",
      "Defect Major",
      "Defect Minor",
      "Blocker / Risiko",
      "Progress vs Timeline (%)",
      "Butuh Eskalasi?",
      "Catatan Tambahan",
      "Plan seminggu kedepan",
    ];
    const rows = entries.map((e) => ({
      "Minggu (tgl mulai)": formatDateIndo(e.weekStart),
      "Tanggal Laporan": formatDateIndo(e.reportDate),
      "Nama QA": e.qaName,
      Pod: e.pod,
      Proyek: e.projectName,
      "Ringkasan Task Testing": e.taskSummary,
      "Test Case Dijalankan": e.testCasesExecuted,
      "Defect Critical": e.defectCritical,
      "Defect Major": e.defectMajor,
      "Defect Minor": e.defectMinor,
      "Blocker / Risiko": e.blockerRisk,
      "Progress vs Timeline (%)": `${e.progressPercent}%`,
      "Butuh Eskalasi?": e.needsEscalation ? "Ya" : "Tidak",
      "Catatan Tambahan": e.notes,
      "Plan seminggu kedepan": e.nextWeekPlan,
    }));

    return {
      fileName: `laporan-mingguan-qa-${weekStart}.xlsx`,
      sheetName: "Laporan QA",
      headers,
      rows,
    };
  }

  async exportPdf(userId: string | null | undefined, query: Body = {}) {
    const uid = this.requireUser(userId);
    const weekStart = normalizeWeekStart(query.weekStart);
    const tab = String(query.tab || "entries").toLowerCase();
    const weekLabel = formatDateIndo(weekStart);

    let title = `Laporan Mingguan QA — Minggu ${weekLabel}`;
    let tableHtml = "";

    if (tab === "dept_head") {
      title = `Laporan Mingguan Lead QA ke Dept Head — Minggu ${weekLabel}`;
      const { podItems, strategic } = await this.getDeptHeadReport(uid, { weekStart });
      const podRowsHtml = podItems
        .map(
          (p) => `<tr>
            <td><strong>${escHtml(p.pod)}</strong></td>
            <td><span class="rag rag-${escHtml(p.ragStatus.toLowerCase())}">${escHtml(p.ragStatus)}</span></td>
            <td class="pre">${escHtml(p.highlightMainIssue || "-")}</td>
            <td class="pre">${escHtml(p.resourceIssue || "-")}</td>
            <td class="pre">${escHtml(p.deptHeadDecision || "-")}</td>
            <td class="pre">${escHtml(p.followUp || "-")}</td>
          </tr>`
        )
        .join("");

      tableHtml = `<table>
        <thead>
          <tr>
            <th style="width:78px;">Pod</th>
            <th style="width:60px;">Status (RAG)</th>
            <th style="width:220px;">Highlight / Isu Utama</th>
            <th style="width:90px;">Isu Resource</th>
            <th style="width:185px;">Keputusan Dibutuhkan Dept Head</th>
            <th>Tindak Lanjut</th>
          </tr>
        </thead>
        <tbody>${podRowsHtml}</tbody>
      </table>
      <div style="margin-top:14px;break-inside:avoid;page-break-inside:avoid;">
        <div style="font-size:10px;font-weight:700;color:#1e3a5f;text-transform:uppercase;margin-bottom:6px;">Ringkasan Strategis Minggu Ini</div>
        <table>
          <tbody>
            <tr><th style="width:190px;background:#f1f5f9;color:#0f172a;">Top risiko lintas pod</th><td class="pre">${escHtml(strategic.topCrossPodRisks || "-")}</td></tr>
            <tr><th style="background:#f1f5f9;color:#0f172a;">Kebutuhan resource / hiring</th><td class="pre">${escHtml(strategic.resourceHiringNeeds || "-")}</td></tr>
            <tr><th style="background:#f1f5f9;color:#0f172a;">Keputusan Go/No-Go tertunda</th><td class="pre">${escHtml(strategic.pendingGoNoGo || "-")}</td></tr>
            <tr><th style="background:#f1f5f9;color:#0f172a;">Lainnya</th><td class="pre">${escHtml(strategic.otherNotes || "-")}</td></tr>
          </tbody>
        </table>
      </div>`;
    } else if (tab === "pod") {
      title = `Ringkasan Mingguan per POD — Minggu ${weekLabel}`;
      const { summaries } = await this.listPodSummaries(uid, { weekStart });
      const rowsHtml = summaries
        .map(
          (s) => `<tr>
            <td><strong>${escHtml(s.pod)}</strong></td>
            <td>${escHtml(s.picName || "-")}</td>
            <td class="pre">${escHtml(s.activeMembers || "-")}</td>
            <td class="num">${s.totalTestCases}</td>
            <td class="num">${s.defectCritical}</td>
            <td class="num">${s.defectMajor}</td>
            <td class="num">${s.defectMinor}</td>
            <td><span class="rag rag-${escHtml(s.ragStatus.toLowerCase())}">${escHtml(s.ragStatus)}</span></td>
            <td class="pre">${escHtml(s.mainRiskHighlight || "-")}</td>
            <td>${s.needsLeadDecision ? "Ya" : "Tidak"}</td>
            <td class="pre">${escHtml(s.nextWeekPlan || "-")}</td>
          </tr>`
        )
        .join("");

      tableHtml = `<table>
        <thead>
          <tr>
            <th style="width:70px;">Pod</th>
            <th style="width:70px;">PIC</th>
            <th style="width:95px;">Anggota Aktif</th>
            <th class="num" style="width:52px;">Total TC</th>
            <th class="num" style="width:42px;">Crit</th>
            <th class="num" style="width:42px;">Maj</th>
            <th class="num" style="width:42px;">Min</th>
            <th style="width:55px;">RAG</th>
            <th style="width:120px;">Risiko / Highlight</th>
            <th style="width:55px;">Keputusan Lead?</th>
            <th>Plan Seminggu Kedepan</th>
          </tr>
        </thead>
        <tbody>${rowsHtml}</tbody>
      </table>`;
    } else {
      const { entries } = await this.listEntries(uid, { weekStart });
      const rowsHtml =
        entries.length > 0
          ? entries
              .map(
                (e) => `<tr>
                <td>${escHtml(e.qaName)}</td>
                <td>${escHtml(e.pod)}</td>
                <td><strong>${escHtml(e.projectName)}</strong></td>
                <td class="pre">${escHtml(e.taskSummary || "-")}</td>
                <td class="num">${e.testCasesExecuted}</td>
                <td class="num">${e.defectCritical}</td>
                <td class="num">${e.defectMajor}</td>
                <td class="num">${e.defectMinor}</td>
                <td class="pre">${escHtml(e.blockerRisk || "-")}</td>
                <td class="num">${e.progressPercent}%</td>
                <td>${e.needsEscalation ? "Ya" : "Tidak"}</td>
                <td class="pre">${escHtml(e.notes || "-")}</td>
                <td class="pre">${escHtml(e.nextWeekPlan || "-")}</td>
              </tr>`
              )
              .join("")
          : `<tr><td colspan="13" style="text-align:center;color:#64748b;padding:18px;">Belum ada laporan QA pada minggu ini.</td></tr>`;

      tableHtml = `<table>
        <thead>
          <tr>
            <th style="width:65px;">Nama QA</th>
            <th style="width:65px;">Pod</th>
            <th style="width:115px;">Proyek</th>
            <th style="width:130px;">Ringkasan Task</th>
            <th class="num" style="width:44px;">TC</th>
            <th class="num" style="width:36px;">Crit</th>
            <th class="num" style="width:36px;">Maj</th>
            <th class="num" style="width:36px;">Min</th>
            <th style="width:95px;">Blocker</th>
            <th class="num" style="width:45px;">Prog</th>
            <th style="width:46px;">Eskalasi</th>
            <th style="width:95px;">Catatan</th>
            <th>Plan Seminggu Kedepan</th>
          </tr>
        </thead>
        <tbody>${rowsHtml}</tbody>
      </table>`;
    }

    const html = `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>${escHtml(title)}</title>
  <style>
    @page { size: A4 landscape; margin: 10mm 10mm 12mm 10mm; }
    * { box-sizing: border-box; }
    body { font-family: Arial, Helvetica, sans-serif; font-size: 8.5px; color: #111827; margin: 0; }
    .hdr { border: 1px solid #cbd5e1; border-top: 3px solid #1e3a5f; padding: 8px 12px; margin-bottom: 10px; background: #f8fafc; display: flex; justify-content: space-between; align-items: baseline; }
    .hdr h1 { margin: 0; font-size: 13px; color: #1e3a5f; }
    .hdr .sub { font-size: 8.5px; color: #475569; }
    table { width: 100%; border-collapse: collapse; table-layout: fixed; }
    thead { display: table-header-group; }
    th { background: #1e3a5f; color: #fff; font-size: 8px; text-align: left; padding: 5px; border: 1px solid #1e3a5f; }
    td { border: 1px solid #cbd5e1; padding: 5px; vertical-align: top; word-wrap: break-word; overflow-wrap: break-word; }
    tr { break-inside: avoid; page-break-inside: avoid; }
    .num { text-align: right; font-variant-numeric: tabular-nums; }
    .pre { white-space: pre-wrap; }
    .rag { display: inline-block; padding: 1px 6px; border-radius: 3px; font-weight: 700; font-size: 8px; }
    .rag-hijau { background: #dcfce7; color: #15803d; }
    .rag-kuning { background: #fef3c7; color: #b45309; }
    .rag-merah { background: #fee2e2; color: #b91c1c; }
  </style>
</head>
<body>
  <div class="hdr">
    <h1>${escHtml(title)}</h1>
    <div class="sub">Cut-off Mingguan · Minggu mulai ${escHtml(weekLabel)}</div>
  </div>
  ${tableHtml}
</body>
</html>`;

    const buffer = await renderPdfFromHtml({
      html,
      landscape: true,
      footerTemplate: `<div style="width:100%;font-size:8px;color:#64748b;padding:0 10mm;display:flex;justify-content:space-between;"><span>${escHtml(title)}</span><span>Page <span class="pageNumber"></span> of <span class="totalPages"></span></span></div>`,
      margin: { top: "10mm", bottom: "12mm", left: "10mm", right: "10mm" },
    });

    return {
      fileName: `${tab === "dept_head" ? "laporan-dept-head" : tab === "pod" ? "ringkasan-pod" : "laporan-mingguan-qa"}-${weekStart}.pdf`,
      buffer,
    };
  }
}
