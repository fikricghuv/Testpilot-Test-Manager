"use client";

import { useRouter } from "next/navigation";
import { useParams } from "@/lib/routeParams";
import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import {
  IconArrowRight,
  IconCheck,
  IconClipboardCheck,
  IconPlayerPlay,
  IconBug,
  IconTrendingUp,
  IconTrendingDown,
  IconActivity,
  IconBook,
  IconPlus,
} from "@tabler/icons-react";
import {
  listCycles,
  listActivity,
  getProjectDashboardSummary,
  getQaAssessment,
  getDocumentSignatureWorkflow,
  updateProject,
  type DocumentSignatureWorkflow,
  type ProjectDashboardSummary,
  type ProjectWorkflowStage,
  type ProjectWorkflowStageMode,
  type TestRunListItem,
  type ActivityLogItem,
} from "@/lib/api";
import { normalizeQaAssessment, type QaAssessmentData } from "@/components/assessment/QaAssessmentPdf";
import {
  PROJECT_WORKFLOW_STAGE_META,
  PROJECT_WORKFLOW_STAGE_ORDER,
  ProjectStageBadge,
} from "@/components/project/ProjectStageBadge";
import { Button, Card, StatusChip, type StatusChipProps } from "@/components/ui";
import { ProjectDashboardSkeleton } from "@/components/skeletons";
import { PageHeader, StandardPageLayout, Breadcrumbs } from "@/components/workflows";
import { useAppData } from "@/components/app/AppDataProvider";
import { useProjectData } from "@/components/project/ProjectDataProvider";
import { OwnerAvatar } from "@/components/testplans/PlanCard";
import { getPageCache, setPageCache } from "@/lib/pageDataCache";
import { formatRelative } from "@/lib/date";
import { readStoredValue, writeStoredValue } from "@/lib/storage";

interface DashboardData {
  summary: ProjectDashboardSummary;
  runs: TestRunListItem[];
  activities: ActivityLogItem[];
  qaAssessment?: QaAssessmentData | null;
  qaAssessmentWf?: DocumentSignatureWorkflow | null;
  qaAssessmentLoaded?: boolean;
}

function runStatusTone(status: string): StatusChipProps["tone"] {
  switch (status) {
    case "Planning":
      return "warning";
    case "In Progress":
      return "info";
    case "Completed":
      return "success";
    default:
      return "neutral";
  }
}

const ENTITY_LABEL: Record<string, string> = {
  testcase: "a test case",
  suite: "a suite",
  plan: "a test plan",
  cycle: "a test run",
  bug: "a bug",
  knowledge_folder: "a folder",
  knowledge_document: "a knowledge document",
  knowledge_file: "a file",
  execution: "an execution",
  zyra_chat: "an Asisten QA chat",
};

function normalizeDashboardAgentName(name: string | null | undefined): string {
  const trimmed = (name || "").trim();
  if (!trimmed || /^zyra(\b|\s)/i.test(trimmed)) return "Asisten QA";
  return trimmed;
}

// Keeps this feed honest: only ever summarizes real actor/action/entity fields from the
// activity log, never invents narrative detail (e.g. pass-rate deltas) the log doesn't carry.
function describeActivity(item: ActivityLogItem): string {
  const actor = item.actorKind === "agent" ? normalizeDashboardAgentName(item.actorName) : item.actorName || item.actorEmail || "System";
  const action = item.action;
  const verb = action.includes("delet")
    ? "deleted"
    : action.includes("creat") || action.startsWith("zyra_") && action.includes("creat")
      ? "created"
      : action.includes("updat")
        ? "updated"
        : action.includes("mov")
          ? "moved"
          : action.includes("approv")
            ? "approved"
            : action.includes("reject")
              ? "rejected"
              : action.replace(/_/g, " ");
  const entityLabel = ENTITY_LABEL[item.entityType] || item.entityType.replace(/_/g, " ");
  return `${actor} ${verb} ${entityLabel}${item.entityName ? `: ${item.entityName}` : ""}`;
}

function activityDotColor(item: ActivityLogItem): string {
  if (item.actorKind === "agent") return "var(--ai-primary)";
  if (item.action.includes("delet") || item.action.includes("reject")) return "var(--error)";
  if (item.action.includes("creat") || item.action.includes("approv")) return "var(--success)";
  if (item.action.includes("updat") || item.action.includes("mov")) return "var(--info)";
  return "var(--muted-soft)";
}

function ThinBar({ children, mounted = true }: { children: ReactNode; mounted?: boolean }) {
  return (
    <div className="mt-2 h-[3px] overflow-hidden rounded-full bg-[var(--surface-secondary)]">
      <div
        className="flex h-full w-full origin-left gap-[1px]"
        style={{
          transform: mounted ? "scaleX(1)" : "scaleX(0)",
          transition: "transform 500ms var(--ease-out)",
        }}
      >
        {children}
      </div>
    </div>
  );
}

function AnimatedNumber({ value, duration = 450 }: { value: number; duration?: number }) {
  const prefersReducedMotion =
    typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const [display, setDisplay] = useState<number>(() => (prefersReducedMotion ? value : 0));

  useEffect(() => {
    if (prefersReducedMotion) return;
    let rafId = 0;
    const start = performance.now();
    const tick = (now: number) => {
      const progress = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - progress, 3);
      setDisplay(Math.round(value * eased));
      if (progress < 1) rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [value, duration, prefersReducedMotion]);

  return <>{prefersReducedMotion ? value : display}</>;
}

/* ═══════════════════ MAIN PAGE ═══════════════════ */

export default function ProjectDashboardPage() {
  const params = useParams();
  const router = useRouter();
  const projectId = params.id as string;
  const { currentUser, refetchProjects } = useAppData();
  const { project, refetchProject } = useProjectData();
  const [updatingStage, setUpdatingStage] = useState(false);
  const [dismissedGuideByProject, setDismissedGuideByProject] = useState<Record<string, boolean>>({});
  const cacheKey = `dashboard:${projectId}`;
  const cached = getPageCache<DashboardData>(cacheKey);

  const [qaAssessment, setQaAssessment] = useState<QaAssessmentData | null>(cached?.qaAssessment ?? null);
  const [qaAssessmentWf, setQaAssessmentWf] = useState<DocumentSignatureWorkflow | null>(cached?.qaAssessmentWf ?? null);
  const [qaAssessmentLoaded, setQaAssessmentLoaded] = useState<boolean>(Boolean(cached?.qaAssessmentLoaded));

  const [summary, setSummary] = useState<ProjectDashboardSummary | null>(cached?.summary ?? null);
  const [runs, setRuns] = useState<TestRunListItem[]>(cached?.runs ?? []);
  const [activities, setActivities] = useState<ActivityLogItem[]>(cached?.activities ?? []);
  // Only the true first visit to this project's dashboard has no cache to seed from — every
  // later visit renders the last-known data immediately while the effect below revalidates
  // it in the background, instead of blocking behind the spinner on every single click.
  const [loading, setLoading] = useState(!cached);
  // The runs and activity panels fill in after the summary has already put the page on screen.
  const [panelsLoading, setPanelsLoading] = useState(!cached);
  const [barsMounted, setBarsMounted] = useState(() =>
    typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );

  useEffect(() => {
    if (loading || !summary || barsMounted) return;
    const id = requestAnimationFrame(() => setBarsMounted(true));
    return () => cancelAnimationFrame(id);
  }, [loading, summary, barsMounted]);

  useEffect(() => {
    // Reset for the new projectId — otherwise navigating from one project's dashboard straight
    // to another's (the whole project card is a single Link) reuses this same mounted page
    // instance, and stale project/summary from the previous project would render underneath —
    // or, if the previous project's request settles after this one starts, its state updates
    // would clobber state that belongs to the new project. `cancelled` guards against that race.
    // Wrapped in an async IIFE (rather than setState calls direct in the effect body) so the
    // cache-hit seeding below doesn't trip react-hooks/set-state-in-effect.
    let cancelled = false;
    (async () => {
      const key = `dashboard:${projectId}`;
      const existing = getPageCache<DashboardData>(key);
      if (existing) {
        setSummary(existing.summary);
        setRuns(existing.runs);
        setActivities(existing.activities);
        if (existing.qaAssessmentLoaded) {
          setQaAssessment(existing.qaAssessment ?? null);
          setQaAssessmentWf(existing.qaAssessmentWf ?? null);
          setQaAssessmentLoaded(true);
        }
        setLoading(false);
        setPanelsLoading(false);
      } else {
        setLoading(true);
        setPanelsLoading(true);
        setSummary(null);
        setQaAssessmentLoaded(false);
      }
      if (!currentUser) {
        router.replace("/login");
        return;
      }
      try {
        // Only the summary gates the page. Recent runs and recent activity are side panels: they load
        // alongside it but never hold it back, and when one fails (the activity feed timing out was a 500
        // that bounced users off the project) the dashboard still renders with that panel empty instead of
        // redirecting away. Each failure is absorbed here so it cannot surface as an unhandled rejection
        // while the summary is still being awaited.
        const runsRes = listCycles(projectId, { limit: 4 }).then(
          (value) => value,
          () => null
        );
        const activityRes = listActivity(projectId, { limit: 10 }).then(
          (value) => value,
          () => null
        );
        const qaAssessmentRes = getQaAssessment(projectId).then(
          (value) => value,
          () => null
        );
        const qaAssessmentWfRes = getDocumentSignatureWorkflow(projectId, "qa_assessment", "default").then(
          (value) => value,
          () => null
        );
        const [summaryRes, qaAssValue, qaAssWfValue] = await Promise.all([
          getProjectDashboardSummary(projectId),
          qaAssessmentRes,
          qaAssessmentWfRes,
        ]);
        if (cancelled) return;
        const normalizedQaAss = qaAssValue?.data ? normalizeQaAssessment(qaAssValue.data) : null;
        setQaAssessment(normalizedQaAss);
        setQaAssessmentWf(qaAssWfValue);
        setQaAssessmentLoaded(true);
        setSummary(summaryRes);
        setLoading(false);

        const [cyclesValue, activityValue] = await Promise.all([
          runsRes,
          activityRes,
        ]);
        if (cancelled) return;
        const next: DashboardData = {
          summary: summaryRes,
          runs: cyclesValue ? cyclesValue.slice(0, 4) : [],
          activities: activityValue ? activityValue.list : [],
          qaAssessment: normalizedQaAss,
          qaAssessmentWf: qaAssWfValue,
          qaAssessmentLoaded: true,
        };
        // A degraded result is shown but not cached, so the next visit retries the failed panel.
        if (cyclesValue && activityValue) setPageCache(key, next);
        setRuns(next.runs);
        setActivities(next.activities);
        setPanelsLoading(false);
      } catch {
        if (!cancelled) router.replace("/projects");
      } finally {
        if (!cancelled) {
          setLoading(false);
          setPanelsLoading(false);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [projectId, router, currentUser]);

  if (loading || !summary) {
    return <ProjectDashboardSkeleton />;
  }

  const name = (project.name as string) ?? "";
  const description = (project.description as string) ?? "";
  const callerRole = String(project.callerRole ?? "").toLowerCase();
  const canUpdateStage = true;
  const workflowStage = (project.workflowStage as ProjectWorkflowStage | undefined) ?? "requirements";
  const workflowStageMode = (project.workflowStageMode as ProjectWorkflowStageMode | undefined) ?? "auto";
  const workflowStageNote = (project.workflowStageNote as string | undefined) ?? "";
  const guideStorageKey = `testpilot_guide_dismissed:${projectId}`;
  const isGuideBannerDismissed =
    Boolean(dismissedGuideByProject[projectId]) || readStoredValue(guideStorageKey) === "1";
  const showGuideBanner =
    !panelsLoading &&
    summary.testCases.total === 0 &&
    runs.length === 0 &&
    !isGuideBannerDismissed;

  function handleDismissGuideBanner() {
    writeStoredValue(guideStorageKey, "1");
    setDismissedGuideByProject((prev) => ({ ...prev, [projectId]: true }));
  }

  async function handleQuickStageChange(nextValue: string) {
    setUpdatingStage(true);
    try {
      await updateProject(projectId, {
        workflowStage: nextValue === "auto" ? null : (nextValue as ProjectWorkflowStage),
      });
      await Promise.all([refetchProject(), refetchProjects()]);
    } finally {
      setUpdatingStage(false);
    }
  }

  const bySeverity = summary.openBugs.bySeverity;
  const openBugsTotal = summary.openBugs.total;
  const severityPct = (n: number) => (openBugsTotal > 0 ? (n / openBugsTotal) * 100 : 0);

  const SEVERITY_ROWS: { label: string; count: number; text: string; bg: string; bar: string }[] = [
    { label: "Critical", count: bySeverity.Critical, text: "var(--error-foreground)", bg: "var(--error-soft)", bar: "var(--error)" },
    { label: "High", count: bySeverity.High, text: "var(--warning-foreground)", bg: "var(--warning-soft)", bar: "var(--warning)" },
    { label: "Medium", count: bySeverity.Medium, text: "var(--muted)", bg: "var(--surface-secondary)", bar: "var(--muted-soft)" },
    { label: "Low", count: bySeverity.Low, text: "var(--success-foreground)", bg: "var(--success-soft)", bar: "var(--success)" },
  ];
  // Open bugs with no severity selected (V130). Shown in the bar and the breakdown so the rows
  // still add up to the total, but never as the stat card's badge — that names the worst severity.
  const noSeverity = summary.openBugs.noSeverity ?? 0;
  const BREAKDOWN_ROWS =
    noSeverity > 0
      ? [
          ...SEVERITY_ROWS,
          { label: "Not selected", count: noSeverity, text: "var(--muted-soft)", bg: "var(--surface-secondary)", bar: "var(--ink-200)" },
        ]
      : SEVERITY_ROWS;
  // The "Open bugs" stat card's badge used to only ever show Critical's count — so a project with,
  // say, 5 High bugs and 0 Critical showed no count badge at all, even though a non-zero count
  // existed. Falls through in severity order to the first non-zero row instead.
  const topSeverityRow = SEVERITY_ROWS.find((row) => row.count > 0);

  return (
    <StandardPageLayout
      header={
        <PageHeader
          title={name}
          subtitle={description || undefined}
          breadcrumb={
            <Breadcrumbs
              items={[
                { label: "Projects", href: "/projects" },
                { label: name || "Project" },
              ]}
            />
          }
          actions={
            <>
              {canUpdateStage ? (
                <select
                  aria-label="Project workflow stage"
                  value={workflowStageMode === "manual" ? workflowStage : "auto"}
                  disabled={updatingStage}
                  onChange={(e) => void handleQuickStageChange(e.target.value)}
                  className="h-9 rounded-[6px] border border-[var(--border)] bg-[var(--surface)] px-2.5 text-[13px] font-medium text-[var(--foreground)] outline-none focus:border-[var(--brand-primary)] disabled:opacity-60"
                >
                  <option value="auto">
                    Stage: Auto ({PROJECT_WORKFLOW_STAGE_META[workflowStage]?.label ?? "Requirements"})
                  </option>
                  {PROJECT_WORKFLOW_STAGE_ORDER.map((stage) => (
                    <option key={stage} value={stage}>
                      Stage: {PROJECT_WORKFLOW_STAGE_META[stage].label}
                    </option>
                  ))}
                </select>
              ) : (
                <ProjectStageBadge stage={workflowStage} mode={workflowStageMode} note={workflowStageNote} />
              )}
              <Link
                href={`/projects/${projectId}/cycles?create=1`}
                className="inline-flex h-9 items-center gap-2 rounded-[6px] border border-[var(--border-strong)] bg-[var(--surface)] px-4 text-[13px] font-medium text-[var(--foreground)] transition-[background-color,border-color,color,transform] duration-150 hover:bg-[var(--surface-secondary)] active:scale-[0.98]"
              >
                <IconPlayerPlay size={15} stroke={1.75} />
                New run
              </Link>
              <Link
                href={`/projects/${projectId}/plans?create=1`}
                className="inline-flex h-9 items-center gap-2 rounded-[6px] bg-[var(--denim)] px-4 text-[13px] font-medium text-white shadow-sm transition-[background-color,transform] duration-[var(--motion-fast)] ease-[var(--ease-out)] hover:bg-[var(--denim-400)] active:scale-[0.98]"
              >
                <IconPlus size={15} stroke={2} />
                New test plan
              </Link>
            </>
          }
        />
      }
    >
      {/* Horizontal Release Stage Stepper */}
      {(() => {
        const mainStages = PROJECT_WORKFLOW_STAGE_ORDER.filter((s) => s !== "on_hold");
        const isOnHold = workflowStage === "on_hold";
        const currentIdx = isOnHold ? -1 : mainStages.indexOf(workflowStage);
        const stepProgress = isOnHold
          ? 0
          : Math.round(((Math.max(0, currentIdx) + 1) / mainStages.length) * 100);

        return (
          <div data-slot="card" className="shadow-card rounded-[8px] bg-[var(--card)] px-4 py-3.5">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--muted)]">
                  Release Pipeline
                </span>
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-medium tabular-nums ${
                    isOnHold
                      ? "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300"
                      : "border-[var(--brand-primary)]/30 bg-[var(--brand-soft)] text-[var(--brand-primary)]"
                  }`}
                >
                  {isOnHold
                    ? "Paused · On Hold"
                    : `Step ${currentIdx + 1}/${mainStages.length} · ${PROJECT_WORKFLOW_STAGE_META[workflowStage]?.label}`}
                </span>
                {workflowStageNote && (
                  <span className="max-w-xs truncate text-[11px] text-[var(--muted)]" title={workflowStageNote}>
                    — {workflowStageNote}
                  </span>
                )}
              </div>
              <div className="flex items-center gap-2.5">
                {!isOnHold && (
                  <span className="text-[11px] font-medium text-[var(--muted)] tabular-nums">
                    <AnimatedNumber value={stepProgress} duration={360} />%
                  </span>
                )}
                {canUpdateStage && (
                  <button
                    type="button"
                    disabled={updatingStage}
                    onClick={() => void handleQuickStageChange(isOnHold ? "auto" : "on_hold")}
                    className={`cursor-pointer rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition-[background-color,border-color,color,transform] duration-[var(--motion-fast)] ease-[var(--ease-out)] active:scale-[0.97] disabled:opacity-50 ${
                      isOnHold
                        ? "border-amber-500/40 bg-amber-500/15 text-amber-700 dark:text-amber-300"
                        : "border-[var(--border)] bg-[var(--background)] text-[var(--muted)] hover:border-[var(--border-strong)] hover:text-[var(--foreground)]"
                    }`}
                  >
                    {isOnHold ? "Resume Pipeline" : "On Hold"}
                  </button>
                )}
              </div>
            </div>

            <div className={`overflow-x-auto pb-0.5 transition-opacity duration-200 ease-[var(--ease-out)] ${isOnHold ? "opacity-55" : "opacity-100"}`}>
              <div className="grid min-w-[740px] grid-cols-9">
                {mainStages.map((stage, idx) => {
                  const isDone = !isOnHold && idx < currentIdx;
                  const isActive = !isOnHold && idx === currentIdx;
                  const isLast = idx === mainStages.length - 1;
                  const label = PROJECT_WORKFLOW_STAGE_META[stage].label;

                  return (
                    <button
                      key={stage}
                      type="button"
                      disabled={!canUpdateStage || updatingStage}
                      onClick={() => void handleQuickStageChange(stage)}
                      title={`Set stage to ${label}`}
                      className="group relative flex flex-col items-center px-1 text-center disabled:cursor-default"
                    >
                      {/* Connector lines (base track + GPU-accelerated scaleX fill) */}
                      {idx > 0 && (
                        <span aria-hidden="true" className="absolute left-0 right-1/2 top-[11px] h-[2px] overflow-hidden bg-[var(--border)]">
                          <span
                            className={`block h-full w-full origin-left bg-[var(--brand-primary)] transition-transform duration-300 ease-[var(--ease-out-quad)] ${
                              isDone || isActive ? "scale-x-100" : "scale-x-0"
                            }`}
                          />
                        </span>
                      )}
                      {!isLast && (
                        <span aria-hidden="true" className="absolute left-1/2 right-0 top-[11px] h-[2px] overflow-hidden bg-[var(--border)]">
                          <span
                            className={`block h-full w-full origin-left bg-[var(--brand-primary)] transition-transform duration-300 ease-[var(--ease-out-quad)] ${
                              isDone ? "scale-x-100" : "scale-x-0"
                            }`}
                          />
                        </span>
                      )}

                      {/* Step node */}
                      <span className="relative z-10 flex h-6 w-6 items-center justify-center">
                        {isActive && (
                          <span
                            aria-hidden="true"
                            className="animate-pipeline-pulse absolute inset-0 rounded-full bg-[var(--brand-primary)]"
                          />
                        )}
                        <span
                          className={`relative flex h-6 w-6 items-center justify-center rounded-full border text-[10.5px] font-semibold tabular-nums transition-[transform,background-color,border-color,color,box-shadow] duration-[var(--motion-fast)] ease-[var(--ease-out-quad)] group-hover:-translate-y-[1px] group-active:scale-[0.94] ${
                            isActive
                              ? "border-[var(--brand-primary)] bg-[var(--brand-primary)] text-white ring-4 ring-[var(--brand-soft)]"
                              : isDone
                              ? "border-[var(--brand-primary)] bg-[var(--surface)] text-[var(--brand-primary)] group-hover:bg-[var(--brand-soft)]"
                              : "border-[var(--border-strong)] bg-[var(--surface)] text-[var(--muted)] group-hover:border-[var(--foreground)]/40 group-hover:text-[var(--foreground)]"
                          }`}
                        >
                          {isDone ? <IconCheck size={12} stroke={2.5} /> : idx + 1}
                        </span>
                      </span>

                      {/* Step label */}
                      <span
                        className={`mt-1.5 w-full truncate text-[11px] leading-tight transition-colors duration-[var(--motion-fast)] ${
                          isActive
                            ? "font-semibold text-[var(--foreground)]"
                            : isDone
                            ? "font-medium text-[var(--foreground)]/80"
                            : "text-[var(--muted)] group-hover:text-[var(--foreground)]"
                        }`}
                      >
                        {label}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        );
      })()}

      {/* QA Assessment & Governance Gate Bar */}
      {qaAssessmentLoaded && (() => {
        const wfStatus = qaAssessmentWf?.status;
        const signedCount = qaAssessmentWf?.steps?.filter((s) => s.status === "signed").length ?? 0;
        const totalSigners = qaAssessmentWf?.steps?.length ?? 0;

        const riskColor =
          qaAssessment?.finalRiskLevel === "High"
            ? "text-[var(--error-foreground)]"
            : qaAssessment?.finalRiskLevel === "Medium"
            ? "text-[var(--warning-foreground)]"
            : "text-[var(--foreground)]";

        return (
          <div
            data-slot="card"
            className="shadow-card overflow-hidden rounded-[8px] bg-[var(--card)]"
            data-testid="qa-assessment-status-banner"
          >
            <div className="flex flex-col gap-3 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <IconClipboardCheck size={15} stroke={1.75} className="shrink-0 text-[var(--muted)]" />
                  <h2 className="text-[13px] font-semibold text-[var(--foreground)]">
                    QA Assessment (Handover Dev → QA)
                  </h2>
                  {!qaAssessment ? (
                    <StatusChip tone="warning">Belum Diisi</StatusChip>
                  ) : wfStatus === "completed" ? (
                    <StatusChip tone="success">Signed-off</StatusChip>
                  ) : wfStatus === "pending" ? (
                    <StatusChip tone="info">Menunggu Tanda Tangan</StatusChip>
                  ) : wfStatus === "rejected" ? (
                    <StatusChip tone="error">Perlu Revisi</StatusChip>
                  ) : (
                    <StatusChip tone="neutral">Draft</StatusChip>
                  )}
                  {totalSigners > 0 && (
                    <span className="text-[11px] font-medium text-[var(--muted)] tabular-nums">
                      {signedCount}/{totalSigners} signed
                    </span>
                  )}
                </div>
                {!qaAssessment && (
                  <p className="text-[12px] text-[var(--muted)]">
                    Lengkapi observasi awal (PIC QA, Risk, Severity, Impact Area) lalu generate PDF untuk tim Dev sebagai penanda pengujian dimulai.
                  </p>
                )}
              </div>

              <div className="flex shrink-0 flex-wrap items-center gap-2">
                <Link
                  href={`/projects/${projectId}/document-checklist`}
                  className="inline-flex min-h-[36px] sm:min-h-8 items-center justify-center rounded-[6px] border border-[var(--border)] bg-[var(--surface-secondary)] px-2.5 py-1 text-xs font-medium text-[var(--foreground)] transition-[border-color,background-color,transform] duration-[var(--motion-fast)] ease-[var(--ease-out)] hover:border-[var(--border-strong)] active:scale-[0.98]"
                >
                  Doc Checklist
                </Link>
                <Link
                  href={`/projects/${projectId}/release-readiness`}
                  className="inline-flex min-h-[36px] sm:min-h-8 items-center justify-center rounded-[6px] border border-[var(--border)] bg-[var(--surface-secondary)] px-2.5 py-1 text-xs font-medium text-[var(--foreground)] transition-[border-color,background-color,transform] duration-[var(--motion-fast)] ease-[var(--ease-out)] hover:border-[var(--border-strong)] active:scale-[0.98]"
                >
                  Release Readiness
                </Link>
                <Link
                  href={`/projects/${projectId}/qa-assessment`}
                  className="inline-flex min-h-[36px] sm:min-h-8 items-center justify-center gap-1.5 rounded-[6px] bg-[var(--denim)] px-3 py-1 text-xs font-medium text-white shadow-sm transition-[background-color,transform] duration-[var(--motion-fast)] ease-[var(--ease-out)] hover:bg-[var(--denim-400)] active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-primary)]"
                >
                  {qaAssessment ? "Buka / Cetak PDF" : "Isi QA Assessment"}
                  <IconArrowRight size={13} stroke={2} />
                </Link>
              </div>
            </div>

            {qaAssessment && (
              <div className="grid grid-cols-2 divide-y divide-[var(--border-subtle)] border-t border-[var(--border-subtle)] bg-[var(--surface-secondary)]/35 sm:grid-cols-4 sm:divide-x sm:divide-y-0">
                <div className="px-4 py-2.5">
                  <div className="text-[10.5px] font-medium uppercase tracking-[0.05em] text-[var(--muted)]">
                    QA Lead / Reviewer
                  </div>
                  <div className="mt-0.5 truncate text-[12.5px] font-medium text-[var(--foreground)]">
                    {qaAssessment.qaLeadReviewer || "—"}
                  </div>
                </div>
                <div className="px-4 py-2.5">
                  <div className="text-[10.5px] font-medium uppercase tracking-[0.05em] text-[var(--muted)]">
                    PIC QA
                  </div>
                  <div className="mt-0.5 truncate text-[12.5px] font-medium text-[var(--foreground)]">
                    {qaAssessment.picQa || "—"}
                  </div>
                </div>
                <div className="px-4 py-2.5">
                  <div className="text-[10.5px] font-medium uppercase tracking-[0.05em] text-[var(--muted)]">
                    Risk Level
                  </div>
                  <div className={`mt-0.5 truncate text-[12.5px] font-semibold ${riskColor}`}>
                    {qaAssessment.finalRiskLevel || "—"}
                  </div>
                </div>
                <div className="px-4 py-2.5">
                  <div className="text-[10.5px] font-medium uppercase tracking-[0.05em] text-[var(--muted)]">
                    Impact Area
                  </div>
                  <div
                    className="mt-0.5 truncate text-[12.5px] font-medium text-[var(--foreground)]"
                    title={qaAssessment.impactAreas.join(", ")}
                  >
                    {qaAssessment.impactAreas.length > 0 ? qaAssessment.impactAreas.join(", ") : "—"}
                  </div>
                </div>
              </div>
            )}
          </div>
        );
      })()}

      {showGuideBanner && (
        <div
          data-slot="card"
          className="shadow-card rounded-[8px] bg-[var(--card)] px-4 py-3.5"
          data-testid="empty-project-guide-banner"
        >
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0 space-y-0.5">
              <div className="flex items-center gap-2">
                <IconBook size={15} stroke={1.75} className="text-[var(--muted)]" />
                <h2 className="text-[13px] font-semibold text-[var(--foreground)]">
                  Baru memulai project ini?
                </h2>
              </div>
              <p className="text-[12px] leading-relaxed text-[var(--ink-600)]">
                Siapkan Test Environment terlebih dahulu, lalu ikuti panduan langkah demi langkah untuk alur Manual Scenario, Automation Playwright, atau Performance k6.
              </p>
            </div>
            <div className="flex shrink-0 flex-wrap items-center gap-2">
              <Button
                size="sm"
                className="min-h-[44px] sm:min-h-8"
                onClick={() => router.push(`/guide?projectId=${encodeURIComponent(projectId)}`)}
              >
                Buka User Manual
              </Button>
              <Button
                variant="secondary"
                size="sm"
                className="min-h-[44px] sm:min-h-8"
                onClick={handleDismissGuideBanner}
              >
                Tutup
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Unified QA Health Strip */}
      <section data-slot="card" className="shadow-card overflow-hidden rounded-[8px] bg-[var(--card)]">
        <div className="grid grid-cols-2 divide-y divide-[var(--border-subtle)] lg:grid-cols-5 lg:divide-x lg:divide-y-0">
          <Link
            href={`/projects/${projectId}/testcases`}
            className="flex flex-col justify-between p-4 transition-colors hover:bg-[var(--surface-secondary)]/50"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-medium text-[var(--muted)]">Test cases</span>
              {summary.testCases.addedThisWeek > 0 && (
                <StatusChip tone="success">+{summary.testCases.addedThisWeek} wk</StatusChip>
              )}
            </div>
            <p className="mt-2 text-2xl font-semibold tracking-tight text-[var(--foreground)] tabular-nums">
              <AnimatedNumber value={summary.testCases.total} />
            </p>
          </Link>

          <Link
            href={`/projects/${projectId}/reports`}
            className="flex flex-col justify-between p-4 transition-colors hover:bg-[var(--surface-secondary)]/50"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-medium text-[var(--muted)]">Pass rate · all runs</span>
              {summary.passRate.deltaThisWeek !== null && (
                <StatusChip tone={summary.passRate.deltaThisWeek >= 0 ? "success" : "error"}>
                  <span className="inline-flex items-center gap-0.5">
                    {summary.passRate.deltaThisWeek >= 0 ? (
                      <IconTrendingUp size={11} stroke={1.75} />
                    ) : (
                      <IconTrendingDown size={11} stroke={1.75} />
                    )}
                    {summary.passRate.deltaThisWeek >= 0 ? "+" : ""}
                    {summary.passRate.deltaThisWeek}%
                  </span>
                </StatusChip>
              )}
            </div>
            <div>
              <p className="mt-2 text-2xl font-semibold tracking-tight text-[var(--foreground)] tabular-nums">
                {summary.passRate.value !== null ? (
                  <>
                    <AnimatedNumber value={summary.passRate.value} />
                    <span className="text-[15px] font-medium text-[var(--muted)]">%</span>
                  </>
                ) : (
                  "—"
                )}
              </p>
              {summary.passRate.value !== null && (
                <ThinBar mounted={barsMounted}>
                  <div className="h-full rounded-full" style={{ width: `${summary.passRate.value}%`, background: "var(--success)" }} />
                </ThinBar>
              )}
            </div>
          </Link>

          <Link
            href={`/projects/${projectId}/cycles`}
            className="flex flex-col justify-between p-4 transition-colors hover:bg-[var(--surface-secondary)]/50"
          >
            <span className="text-[11px] font-medium text-[var(--muted)]">Execution progress</span>
            <div>
              <p className="mt-2 text-2xl font-semibold tracking-tight text-[var(--foreground)] tabular-nums">
                <AnimatedNumber value={summary.executionProgress.value} />
                <span className="text-[15px] font-medium text-[var(--muted)]">%</span>
              </p>
              <ThinBar mounted={barsMounted}>
                <div className="h-full rounded-full" style={{ width: `${summary.executionProgress.value}%`, background: "var(--info)" }} />
              </ThinBar>
            </div>
          </Link>

          <Link
            href={`/projects/${projectId}/bugs`}
            className="flex flex-col justify-between p-4 transition-colors hover:bg-[var(--surface-secondary)]/50"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-medium text-[var(--muted)]">Open bugs</span>
              {topSeverityRow && (
                <StatusChip
                  tone={
                    topSeverityRow.label === "Critical" ? "error" : topSeverityRow.label === "High" ? "warning" : "neutral"
                  }
                >
                  {topSeverityRow.count} {topSeverityRow.label.toLowerCase()}
                </StatusChip>
              )}
            </div>
            <div>
              <p className="mt-2 text-2xl font-semibold tracking-tight text-[var(--foreground)] tabular-nums">
                <AnimatedNumber value={openBugsTotal} />
              </p>
              {openBugsTotal > 0 && (
                <ThinBar mounted={barsMounted}>
                  {BREAKDOWN_ROWS.filter((r) => r.count > 0).map((r) => (
                    <div
                      key={r.label}
                      className="h-full"
                      title={`${r.count} ${r.label}`}
                      style={{ width: `${severityPct(r.count)}%`, background: r.bar }}
                    />
                  ))}
                </ThinBar>
              )}
            </div>
          </Link>

          <Link
            href={`/projects/${projectId}/requirements`}
            className="col-span-2 flex flex-col justify-between p-4 transition-colors hover:bg-[var(--surface-secondary)]/50 lg:col-span-1"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-medium text-[var(--muted)]">Test coverage</span>
              {summary.coverage.totalRequirements > 0 && (
                <StatusChip tone="neutral">{summary.coverage.totalRequirements} reqs</StatusChip>
              )}
            </div>
            <div>
              <p className="mt-2 text-2xl font-semibold tracking-tight text-[var(--foreground)] tabular-nums">
                {summary.coverage.pct !== null ? (
                  <>
                    <AnimatedNumber value={summary.coverage.pct} />
                    <span className="text-[15px] font-medium text-[var(--muted)]">%</span>
                  </>
                ) : (
                  "—"
                )}
              </p>
              {summary.coverage.pct !== null && (
                <ThinBar mounted={barsMounted}>
                  <div className="h-full rounded-full" style={{ width: `${summary.coverage.pct}%`, background: "var(--info)" }} />
                </ThinBar>
              )}
            </div>
          </Link>
        </div>

        {/* Secondary Slim Strip */}
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2 border-t border-[var(--border-subtle)] bg-[var(--surface-secondary)]/60 px-4 py-2.5 text-xs">
          <Link href={`/projects/${projectId}/plans`} className="inline-flex items-center gap-1.5 text-[var(--muted)] hover:text-[var(--foreground)]">
            <span>Test plans:</span>
            <strong className="font-semibold text-[var(--foreground)] tabular-nums">{summary.plans}</strong>
          </Link>
          <Link href={`/projects/${projectId}/testcases`} className="inline-flex items-center gap-1.5 text-[var(--muted)] hover:text-[var(--foreground)]">
            <span>Suites:</span>
            <strong className="font-semibold text-[var(--foreground)] tabular-nums">{summary.suites}</strong>
          </Link>
          <Link href={`/projects/${projectId}/cycles`} className="inline-flex items-center gap-1.5 text-[var(--muted)] hover:text-[var(--foreground)]">
            <span>Active runs:</span>
            <strong className="font-semibold text-[var(--foreground)] tabular-nums">{summary.activeRuns}</strong>
            {summary.activeRuns > 0 && <StatusChip tone="warning">running</StatusChip>}
          </Link>
        </div>
      </section>

      {/* Two-column: runs+bugs | activity */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[1fr_356px]">
        {/* Left column */}
        <div className="flex flex-col gap-4">
          {/* Recent runs panel */}
          <Card className="overflow-hidden p-0">
            <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-4 py-3.5">
              <div className="flex items-center gap-2">
                <IconPlayerPlay size={15} stroke={1.75} className="text-[var(--muted)]" />
                <span className="text-[14px] font-medium text-[var(--foreground)]">Recent test runs</span>
              </div>
              <Link href={`/projects/${projectId}/cycles`} className="text-[12px] font-medium text-[var(--accent-light)] hover:underline">
                View all
              </Link>
            </div>
            {runs.length === 0 ? (
              <div className="px-4 py-10 text-center text-[13px] text-[var(--muted-soft)]">{panelsLoading ? "Loading runs…" : "No test runs yet."}</div>
            ) : (
              runs.map((run) => {
                // A cycle with zero cycle_items still yields one all-NULL row from the backend's
                // LEFT JOIN aggregation, so untested can read 1 even when totalCases is 0 — clamp
                // rather than show a negative "executed" count.
                const executed = Math.max(0, run.totalCases - run.untested);
                return (
                  <Link
                    key={run.id}
                    href={`/projects/${projectId}/cycles/${run.id}`}
                    className="block border-b border-[var(--border-subtle)] px-4 py-3.5 last:border-b-0 transition-colors hover:bg-[var(--surface-secondary)]/40"
                  >
                    <div className="mb-2 flex items-center justify-between gap-2">
                      <span className="text-[13px] font-medium text-[var(--foreground)]">{run.name}</span>
                      <div className="flex shrink-0 items-center gap-2">
                        <StatusChip tone={runStatusTone(run.status)}>{run.status}</StatusChip>
                        <span className="font-mono text-[11px] text-[var(--muted-soft)]">{formatRelative(run.createdAt)}</span>
                      </div>
                    </div>
                    <ThinBar mounted={barsMounted}>
                      {run.passed > 0 && (
                        <div className="h-full" style={{ width: `${(run.passed / run.totalCases) * 100}%`, background: "var(--status-pass-dot)" }} />
                      )}
                      {run.failed > 0 && (
                        <div className="h-full" style={{ width: `${(run.failed / run.totalCases) * 100}%`, background: "var(--status-fail-dot)" }} />
                      )}
                      {run.blocked > 0 && (
                        <div className="h-full" style={{ width: `${(run.blocked / run.totalCases) * 100}%`, background: "var(--status-blocked-dot)" }} />
                      )}
                    </ThinBar>
                    <div className="mt-2 flex items-center gap-3.5">
                      <span className="text-[11px] font-medium text-[var(--status-pass-text)]">{run.passed} passed</span>
                      <span className="text-[11px] font-medium text-[var(--status-fail-text)]">{run.failed} failed</span>
                      <span className="text-[11px] text-[var(--muted)]">{run.blocked} blocked</span>
                      <span className="ml-auto font-mono text-[11px] text-[var(--muted-soft)]">
                        {executed}/{run.totalCases} executed
                      </span>
                    </div>
                  </Link>
                );
              })
            )}
          </Card>

          {/* Bug severity breakdown panel */}
          <Card className="p-4">
            <div className="mb-4 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <IconBug size={15} stroke={1.75} className="text-[var(--muted)]" />
                <span className="text-[14px] font-medium text-[var(--foreground)]">Bug severity breakdown</span>
              </div>
              <span className="text-[12px] text-[var(--muted)]">{openBugsTotal} open</span>
            </div>
            {openBugsTotal === 0 ? (
              <p className="text-[13px] text-[var(--muted-soft)]">No open bugs right now.</p>
            ) : (
              <div className="space-y-2.5">
                {BREAKDOWN_ROWS.map((row) => (
                  <div key={row.label} className="flex items-center gap-3">
                    <span
                      className="w-[84px] shrink-0 whitespace-nowrap rounded-[4px] px-2 py-0.5 text-center text-[11px] font-medium"
                      style={{ background: row.bg, color: row.text }}
                    >
                      {row.label}
                    </span>
                    <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-[var(--surface-secondary)]">
                      <div
                        className="h-full origin-left rounded-full"
                        style={{
                          width: `${severityPct(row.count)}%`,
                          background: row.bar,
                          transform: barsMounted ? "scaleX(1)" : "scaleX(0)",
                          transition: "transform 500ms var(--ease-out)",
                        }}
                      />
                    </div>
                    <span className="w-[18px] shrink-0 text-right text-[12px] font-semibold text-[var(--foreground)]">{row.count}</span>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>

        {/* Right column: activity feed */}
        <Card className="flex max-h-[640px] flex-col overflow-hidden p-0">
          <div className="flex shrink-0 items-center justify-between border-b border-[var(--border-subtle)] px-4 py-3.5">
            <div className="flex items-center gap-2">
              <IconActivity size={15} stroke={1.75} className="text-[var(--muted)]" />
              <span className="text-[14px] font-medium text-[var(--foreground)]">Recent activity</span>
            </div>
            <StatusChip tone="neutral">{activities.length}</StatusChip>
          </div>
          <div className="flex-1 overflow-y-auto">
            {activities.length === 0 ? (
              <div className="px-4 py-10 text-center text-[13px] text-[var(--muted-soft)]">{panelsLoading ? "Loading activity…" : "No activity yet."}</div>
            ) : (
              activities.map((item) => (
                <div key={item.id} className="flex items-start gap-2.5 border-b border-[var(--border-subtle)] px-4 py-3 last:border-b-0">
                  <span
                    className="mt-1.5 h-2 w-2 shrink-0 rounded-full"
                    style={{ background: activityDotColor(item) }}
                  />
                  <div className="min-w-0 flex-1">
                    <p className="text-[12px] leading-[1.5] text-[var(--muted)]">{describeActivity(item)}</p>
                    <div className="mt-1 flex items-center gap-1.5">
                      <OwnerAvatar
                        name={item.actorKind === "agent" ? normalizeDashboardAgentName(item.actorName) : item.actorName || item.actorEmail || "System"}
                        seed={item.actorKind === "agent" ? undefined : item.actorId}
                      />
                      <span className="font-mono text-[11px] text-[var(--muted-soft)]">{formatRelative(item.createdAt)}</span>
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>
        </Card>
      </div>
    </StandardPageLayout>
  );
}
