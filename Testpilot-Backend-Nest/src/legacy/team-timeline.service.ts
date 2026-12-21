import { Injectable } from "@nestjs/common";
import { DatabaseService } from "../database/database.service";
import { LegacyService } from "./legacy.service";
import { resolveProjectWorkflowStage } from "./project-workflow-stage";

export interface TeamTimelineItem {
  id: string;
  requestNumber: string | null;
  title: string;
  requestType: string;
  picQa: string;
  projectId: string | null;
  projectName: string | null;
  workflowStage: string | null;
  status: string;
  startDate: string; // YYYY-MM-DD
  endDate: string;   // YYYY-MM-DD (today when ongoing)
  endDateLabel: string;
  isOngoing: boolean;
  executedTotal: number;
  executedDone: number;
  progressPct: number;
}

export interface ProjectReleaseStatusItem {
  projectId: string;
  projectKey: string;
  projectName: string;
  requestNumber: string | null;
  requestType: string | null;
  picQa: string | null;
  workflowStage: string;
  workflowStageMode: "auto" | "manual";
  isReleased: boolean;
  executedTotal: number;
  executedDone: number;
  progressPct: number;
  updatedAt: string | null;
}

export interface TeamMemberWorkload {
  key: string;
  userId: string | null;
  name: string;
  email: string | null;
  workloadLevel: "ringan" | "normal" | "padat";
  activeCount: number;
  releasedCount: number;
  executedCount: number;
  bugsReportedCount: number;
  lastActivity: {
    action: string;
    entityType: string;
    entityName: string;
    projectName: string | null;
    at: string;
  } | null;
  activeItems: TeamTimelineItem[];
}

export interface TeamTimelineResponse {
  rangeDays: number;
  since: string;
  summary: {
    activeMembers: number;
    activeItems: number;
    releasedProjects: number;
    unreleasedProjects: number;
    totalProjects: number;
    totalExecuted: number;
    totalBugsReported: number;
  };
  members: TeamMemberWorkload[];
  timelineItems: TeamTimelineItem[];
  projectReleaseStatuses: ProjectReleaseStatusItem[];
}

const MONTH_SHORT: Record<string, string> = {
  jan: "01", january: "01", januari: "01",
  feb: "02", february: "02", februari: "02",
  mar: "03", march: "03", maret: "03",
  apr: "04", april: "04",
  may: "05", mei: "05",
  jun: "06", june: "06", juni: "06",
  jul: "07", july: "07", juli: "07",
  aug: "08", august: "08", agustus: "08",
  sep: "09", september: "09",
  oct: "10", october: "10", oktober: "10",
  nov: "11", november: "11",
  dec: "12", december: "12", desember: "12"
};

function toIsoDay(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function parseFlexibleDate(raw: string | null | undefined, fallback: string): { iso: string; isOngoing: boolean } {
  const s = String(raw || "").trim();
  if (!s || /^(ongoing|tbd|tba|-|n\/a)$/i.test(s)) {
    return { iso: fallback, isOngoing: true };
  }
  const isoMatch = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (isoMatch) {
    return { iso: `${isoMatch[1]}-${isoMatch[2]}-${isoMatch[3]}`, isOngoing: false };
  }
  const dmyMatch = /^(\d{1,2})[\s/-]([A-Za-z]+)[\s/-](\d{2,4})$/.exec(s);
  if (dmyMatch) {
    const [, d, mon, yRaw] = dmyMatch;
    const m = MONTH_SHORT[mon.toLowerCase()];
    if (m) {
      const y = yRaw.length === 2 ? `20${yRaw}` : yRaw;
      return { iso: `${y}-${m}-${d.padStart(2, "0")}`, isOngoing: false };
    }
  }
  const wMatch = /^w([1-5])\s+([A-Za-z]+)(?:\s+(\d{2,4}))?$/i.exec(s);
  if (wMatch) {
    const [, wStr, mon, yRaw] = wMatch;
    const m = MONTH_SHORT[mon.toLowerCase()];
    if (m) {
      const y = yRaw ? (yRaw.length === 2 ? `20${yRaw}` : yRaw) : fallback.slice(0, 4);
      const day = Math.min(28, Number(wStr) * 7);
      return { iso: `${y}-${m}-${String(day).padStart(2, "0")}`, isOngoing: false };
    }
  }
  return { iso: fallback, isOngoing: true };
}

function normalizePersonKey(name: string | null | undefined): string {
  return String(name || "").trim().toLowerCase().replace(/\s+/g, " ");
}

function isDoneStatus(status: string | null | undefined): boolean {
  const s = String(status || "").trim().toLowerCase();
  return s === "done" || s === "completed" || s === "closed" || s === "cancelled" || s === "canceled";
}

function computeWorkloadLevel(activeCount: number): "ringan" | "normal" | "padat" {
  if (activeCount >= 4) return "padat";
  if (activeCount >= 2) return "normal";
  return "ringan";
}

@Injectable()
export class TeamTimelineService {
  constructor(
    private readonly db: DatabaseService,
    private readonly legacy: LegacyService
  ) {}

  async getTeamTimeline(
    userId: string | null | undefined,
    params: { days?: number; period?: string } = {}
  ): Promise<TeamTimelineResponse> {
    const uid = this.legacy.requireSession(userId);
    const rangeDays = Math.min(180, Math.max(7, Number(params.days) || 30));
    const now = new Date();
    const todayIso = toIsoDay(now);
    const sinceDate = new Date(now.getTime() - rangeDays * 86_400_000);
    const sinceIso = sinceDate.toISOString();

    const periodFilter = params.period?.trim() || "";
    const frParams: unknown[] = [uid];
    let frPeriodSql = "";
    if (periodFilter) {
      frParams.push(periodFilter);
      frPeriodSql = `AND fr.period = $${frParams.length}`;
    }

    const [
      membersRes,
      projectsRes,
      projectSignalsRes,
      formRequestsRes,
      projectExecRes,
      userExecRes,
      userBugsRes,
      lastActivityRes
    ] = await Promise.all([
      // 1. All team members sharing any accessible project
      this.db.query<{ id: string; name: string | null; email: string }>(
        `SELECT DISTINCT u.id, u.name, u.email, COALESCE(u.name, u.email) AS display_name
         FROM project_members pm_me
         JOIN project_members pm_peer ON pm_peer.project_id = pm_me.project_id
         JOIN users u ON u.id = pm_peer.user_id
         WHERE pm_me.user_id = $1
         ORDER BY display_name ASC`,
        [uid]
      ),
      // 2. All accessible non-archived projects with latest linked form request
      this.db.query<{
        id: string;
        key: string;
        name: string;
        workflow_stage: string | null;
        workflow_stage_note: string | null;
        workflow_stage_updated_at: string | null;
        updated_at: string | null;
        request_number: string | null;
        request_type: string | null;
        pic_qa: string | null;
      }>(
        `SELECT p.id, p.key, p.name, p.workflow_stage, p.workflow_stage_note,
                p.workflow_stage_updated_at, p.updated_at,
                fr.request_number, fr.request_type, fr.pic_qa
         FROM projects p
         JOIN project_members pm ON pm.project_id = p.id
         LEFT JOIN form_requests fr ON fr.project_id = p.id
         WHERE pm.user_id = $1 AND p.archived_at IS NULL
         ORDER BY p.updated_at DESC`,
        [uid]
      ),
      // 3. Signals for automatic workflowStage resolution
      this.db.query<{
        project_id: string;
        testcase_count: string;
        in_progress_cycles: string;
        has_rr: boolean;
        rr_decision: string | null;
        rr_signed: boolean;
      }>(
        `SELECT p.id AS project_id,
                (SELECT COUNT(*) FROM testcases t WHERE t.project_id = p.id AND t.deleted_at IS NULL)::text AS testcase_count,
                (SELECT COUNT(*) FROM cycles c WHERE c.project_id = p.id AND c.deleted_at IS NULL AND LOWER(COALESCE(c.status, '')) = 'in progress')::text AS in_progress_cycles,
                EXISTS (SELECT 1 FROM project_release_readiness rr WHERE rr.project_id = p.id) AS has_rr,
                (SELECT rr.data->>'releaseDecision' FROM project_release_readiness rr WHERE rr.project_id = p.id LIMIT 1) AS rr_decision,
                EXISTS (
                  SELECT 1 FROM document_signature_workflows dsw
                  WHERE dsw.project_id = p.id
                    AND dsw.doc_type = 'release_readiness'
                    AND dsw.status = 'completed'
                ) AS rr_signed
         FROM projects p
         JOIN project_members pm ON pm.project_id = p.id
         WHERE pm.user_id = $1 AND p.archived_at IS NULL`,
        [uid]
      ),
      // 4. Form requests accessible to the user
      this.db.query(
        `SELECT fr.id, fr.project_id, fr.request_number, fr.request_name, fr.request_type,
                fr.pic_qa, fr.start_date, fr.end_date, fr.status, fr.created_at, fr.updated_at,
                p.name AS project_name, p.workflow_stage
         FROM form_requests fr
         LEFT JOIN projects p ON p.id = fr.project_id
         WHERE (
           fr.project_id IN (SELECT pm.project_id FROM project_members pm WHERE pm.user_id = $1)
           OR (fr.project_id IS NULL AND fr.created_by = $1)
         )
         ${frPeriodSql}
         ORDER BY fr.period DESC, fr.seq_no DESC
         LIMIT 300`,
        frParams
      ),
      // 5. Execution progress per project
      this.db.query<{ project_id: string; total: string; done: string }>(
        `SELECT c.project_id,
                COUNT(e.id)::text AS total,
                COUNT(e.id) FILTER (WHERE LOWER(COALESCE(e.status, '')) NOT IN ('', 'untested'))::text AS done
         FROM cycles c
         JOIN cycle_items ci ON ci.cycle_id = c.id AND ci.deleted_at IS NULL
         JOIN executions e ON e.cycle_item_id = ci.id AND e.deleted_at IS NULL
         WHERE c.deleted_at IS NULL
           AND c.project_id IN (SELECT pm.project_id FROM project_members pm WHERE pm.user_id = $1)
         GROUP BY c.project_id`,
        [uid]
      ),
      // 6. Executions performed per user within rangeDays
      this.db.query<{ user_id: string; count: string }>(
        `SELECT e.executed_by AS user_id, COUNT(*)::text AS count
         FROM executions e
         JOIN cycle_items ci ON ci.id = e.cycle_item_id AND ci.deleted_at IS NULL
         JOIN cycles c ON c.id = ci.cycle_id AND c.deleted_at IS NULL
         WHERE e.deleted_at IS NULL
           AND e.executed_by IS NOT NULL
           AND e.executed_at >= $2::timestamptz
           AND c.project_id IN (SELECT pm.project_id FROM project_members pm WHERE pm.user_id = $1)
         GROUP BY e.executed_by`,
        [uid, sinceIso]
      ),
      // 7. Bugs reported per user within rangeDays
      this.db.query<{ user_id: string; count: string }>(
        `SELECT b.reported_by AS user_id, COUNT(*)::text AS count
         FROM bugs b
         WHERE b.deleted_at IS NULL
           AND b.reported_by IS NOT NULL
           AND b.created_at >= $2::timestamptz
           AND b.project_id IN (SELECT pm.project_id FROM project_members pm WHERE pm.user_id = $1)
         GROUP BY b.reported_by`,
        [uid, sinceIso]
      ),
      // 8. Most recent activity log per user
      this.db.query<{
        actor_id: string;
        action: string;
        entity_type: string;
        entity_name: string | null;
        project_name: string | null;
        created_at: string;
      }>(
        `SELECT DISTINCT ON (a.actor_id)
                a.actor_id, a.action, a.entity_type, a.entity_name, p.name AS project_name, a.created_at
         FROM audit_logs a
         LEFT JOIN projects p ON p.id = a.project_id
         WHERE a.actor_id IS NOT NULL
           AND a.project_id IN (SELECT pm.project_id FROM project_members pm WHERE pm.user_id = $1)
         ORDER BY a.actor_id, a.created_at DESC`,
        [uid]
      )
    ]);

    const projectProgress = new Map<string, { total: number; done: number }>();
    for (const row of projectExecRes.rows) {
      projectProgress.set(row.project_id, {
        total: Number(row.total || 0),
        done: Number(row.done || 0)
      });
    }

    const signalsByProject = new Map(
      projectSignalsRes.rows.map((s) => [s.project_id, s])
    );

    const execByUser = new Map<string, number>();
    for (const row of userExecRes.rows) {
      execByUser.set(row.user_id, Number(row.count || 0));
    }

    const bugsByUser = new Map<string, number>();
    for (const row of userBugsRes.rows) {
      bugsByUser.set(row.user_id, Number(row.count || 0));
    }

    const activityByUser = new Map<string, TeamMemberWorkload["lastActivity"]>();
    for (const row of lastActivityRes.rows) {
      activityByUser.set(row.actor_id, {
        action: row.action,
        entityType: row.entity_type,
        entityName: row.entity_name || "",
        projectName: row.project_name,
        at: row.created_at ? new Date(row.created_at).toISOString() : ""
      });
    }

    // Resolve each project's live workflow stage (released vs not yet released)
    const stageByProject = new Map<string, { stage: string; mode: "auto" | "manual" }>();
    const projectReleaseStatuses: ProjectReleaseStatusItem[] = projectsRes.rows.map((p) => {
      const sig = signalsByProject.get(p.id);
      const resolved = resolveProjectWorkflowStage({
        manualStage: p.workflow_stage,
        manualNote: p.workflow_stage_note,
        testCaseCount: Number(sig?.testcase_count || 0),
        inProgressCyclesCount: Number(sig?.in_progress_cycles || 0),
        hasReleaseReadiness: Boolean(sig?.has_rr),
        releaseReadinessDecision: sig?.rr_decision ?? null,
        releaseReadinessSigned: Boolean(sig?.rr_signed)
      });
      stageByProject.set(p.id, {
        stage: resolved.workflowStage,
        mode: resolved.workflowStageMode
      });
      const prog = projectProgress.get(p.id);
      const total = prog?.total ?? 0;
      const done = prog?.done ?? 0;
      const progressPct = total > 0 ? Math.round((done / total) * 100) : 0;
      const updatedSource = p.workflow_stage_updated_at || p.updated_at;

      return {
        projectId: p.id,
        projectKey: p.key,
        projectName: p.name,
        requestNumber: p.request_number || null,
        requestType: p.request_type || null,
        picQa: p.pic_qa ? String(p.pic_qa).trim() : null,
        workflowStage: resolved.workflowStage,
        workflowStageMode: resolved.workflowStageMode,
        isReleased: resolved.workflowStage === "released",
        executedTotal: total,
        executedDone: done,
        progressPct,
        updatedAt: updatedSource ? new Date(updatedSource).toISOString() : null
      };
    });

    projectReleaseStatuses.sort((a, b) => {
      if (a.isReleased !== b.isReleased) return a.isReleased ? -1 : 1;
      return (b.updatedAt || "").localeCompare(a.updatedAt || "");
    });

    const memberMap = new Map<string, TeamMemberWorkload>();
    for (const u of membersRes.rows) {
      const displayName = (u.name || u.email || "Unknown").trim();
      const key = normalizePersonKey(displayName);
      if (!key) continue;
      memberMap.set(key, {
        key,
        userId: u.id,
        name: displayName,
        email: u.email,
        workloadLevel: "ringan",
        activeCount: 0,
        releasedCount: 0,
        executedCount: execByUser.get(u.id) ?? 0,
        bugsReportedCount: bugsByUser.get(u.id) ?? 0,
        lastActivity: activityByUser.get(u.id) ?? null,
        activeItems: []
      });
    }

    const ensureMember = (picName: string): TeamMemberWorkload => {
      const trimmed = picName.trim() || "Belum ditugaskan";
      const key = normalizePersonKey(trimmed);
      let existing = memberMap.get(key);
      if (!existing) {
        existing = {
          key,
          userId: null,
          name: trimmed,
          email: null,
          workloadLevel: "ringan",
          activeCount: 0,
          releasedCount: 0,
          executedCount: 0,
          bugsReportedCount: 0,
          lastActivity: null,
          activeItems: []
        };
        memberMap.set(key, existing);
      }
      return existing;
    };

    const timelineItems: TeamTimelineItem[] = [];

    for (const fr of formRequestsRes.rows) {
      const createdIso = fr.created_at ? toIsoDay(new Date(fr.created_at)) : todayIso;
      const startParsed = parseFlexibleDate(fr.start_date, createdIso);
      const endParsed = parseFlexibleDate(fr.end_date, todayIso);
      const prog = fr.project_id ? projectProgress.get(String(fr.project_id)) : undefined;
      const total = prog?.total ?? 0;
      const done = prog?.done ?? 0;
      const progressPct = total > 0 ? Math.round((done / total) * 100) : 0;
      const picQa = String(fr.pic_qa || "").trim() || "Belum ditugaskan";
      const resolvedStage = fr.project_id ? stageByProject.get(String(fr.project_id))?.stage ?? null : null;
      const isProjectReleased = resolvedStage === "released";

      const item: TeamTimelineItem = {
        id: String(fr.id),
        requestNumber: fr.request_number ? String(fr.request_number) : null,
        title: String(fr.request_name || ""),
        requestType: String(fr.request_type || "Project"),
        picQa,
        projectId: fr.project_id ? String(fr.project_id) : null,
        projectName: fr.project_name ? String(fr.project_name) : null,
        workflowStage: resolvedStage,
        status: isProjectReleased ? "Released" : String(fr.status || "Open"),
        startDate: startParsed.iso,
        endDate: endParsed.iso < startParsed.iso ? startParsed.iso : endParsed.iso,
        endDateLabel: String(fr.end_date || "").trim() || "Ongoing",
        isOngoing: endParsed.isOngoing && !isDoneStatus(fr.status) && !isProjectReleased,
        executedTotal: total,
        executedDone: done,
        progressPct
      };

      timelineItems.push(item);

      const member = ensureMember(picQa);
      if (isProjectReleased || isDoneStatus(fr.status)) {
        if (isProjectReleased) member.releasedCount += 1;
      } else {
        member.activeCount += 1;
        member.activeItems.push(item);
      }
    }

    const members = Array.from(memberMap.values())
      .map((m) => ({
        ...m,
        workloadLevel: computeWorkloadLevel(m.activeCount)
      }))
      .sort((a, b) => {
        if (b.activeCount !== a.activeCount) return b.activeCount - a.activeCount;
        if (b.executedCount !== a.executedCount) return b.executedCount - a.executedCount;
        return a.name.localeCompare(b.name);
      });

    const releasedProjects = projectReleaseStatuses.filter((p) => p.isReleased).length;
    const totalProjects = projectReleaseStatuses.length;
    const totalExecuted = members.reduce((sum, m) => sum + m.executedCount, 0);
    const totalBugsReported = members.reduce((sum, m) => sum + m.bugsReportedCount, 0);
    const activeItemsCount = timelineItems.filter(
      (i) => i.workflowStage !== "released" && !isDoneStatus(i.status)
    ).length;

    return {
      rangeDays,
      since: sinceIso,
      summary: {
        activeMembers: members.filter((m) => m.activeCount > 0 || m.executedCount > 0 || m.bugsReportedCount > 0).length,
        activeItems: activeItemsCount,
        releasedProjects,
        unreleasedProjects: totalProjects - releasedProjects,
        totalProjects,
        totalExecuted,
        totalBugsReported
      },
      members,
      timelineItems,
      projectReleaseStatuses
    };
  }
}
