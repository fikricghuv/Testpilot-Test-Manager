"use client";

import { useRouter } from "next/navigation";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import {
  IconArrowRight,
  IconClipboardCheck,
  IconFolders,
  IconSearch,
  IconSignature,
} from "@tabler/icons-react";
import {
  getWorkspaceAnalytics,
  listMyPendingSignatures,
  listProjectsOverview,
  listWeeklyPodSummaries,
  type PendingSignatureItem,
  type ProjectOverview,
  type ProjectWorkflowStage,
  type WeeklyPodSummary,
  type WorkspaceAnalytics,
} from "@/lib/api";
import {
  PROJECT_WORKFLOW_STAGE_META,
  PROJECT_WORKFLOW_STAGE_ORDER,
  ProjectStageBadge,
} from "@/components/project/ProjectStageBadge";
import { formatNumber } from "@/lib/number";
import { PageHeader, StandardPageLayout, Breadcrumbs } from "@/components/workflows";
import { WorkspaceDashboardSkeleton } from "@/components/skeletons";
import { useAppData } from "@/components/app/AppDataProvider";

const STATUS_COLORS: Record<string, { badge: string; text: string; fill: string; label: string }> = {
  Passed: {
    badge: "bg-[var(--status-pass-fill)]",
    text: "text-[var(--status-pass-text)]",
    fill: "var(--status-pass-dot)",
    label: "Passed",
  },
  Failed: {
    badge: "bg-[var(--status-fail-fill)]",
    text: "text-[var(--status-fail-text)]",
    fill: "var(--status-fail-dot)",
    label: "Failed",
  },
  Blocked: {
    badge: "bg-[var(--status-blocked-fill)]",
    text: "text-[var(--status-blocked-text)]",
    fill: "var(--status-blocked-dot)",
    label: "Blocked",
  },
  Untested: {
    badge: "bg-[var(--status-notrun-fill)]",
    text: "text-[var(--status-notrun-text)]",
    fill: "var(--status-notrun-dot)",
    label: "Untested",
  },
  Skipped: {
    badge: "bg-[var(--status-skipped-fill)]",
    text: "text-[var(--status-skipped-text)]",
    fill: "var(--status-skipped-dot)",
    label: "Skipped",
  },
  Retest: {
    badge: "bg-[var(--status-retest-fill)]",
    text: "text-[var(--status-retest-text)]",
    fill: "var(--status-retest-dot)",
    label: "Retest",
  },
};

function statusStyle(status: string) {
  return (
    STATUS_COLORS[status] ?? {
      badge: "bg-[var(--surface-secondary)]",
      text: "text-[var(--muted)]",
      fill: "var(--muted)",
      label: status,
    }
  );
}

function getCurrentWeekStart(): string {
  const now = new Date();
  const day = now.getDay();
  const diffToFriday = (day + 2) % 7;
  const friday = new Date(now);
  friday.setDate(now.getDate() - diffToFriday);
  return friday.toISOString().slice(0, 10);
}

function getNextFridayLabel(weekStart: string): string {
  const d = new Date(`${weekStart}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return "Jumat";
  const day = d.getUTCDay();
  const addDays = (5 - day + 7) % 7 || 7;
  d.setUTCDate(d.getUTCDate() + addDays);
  return d.toLocaleDateString("id-ID", {
    weekday: "long",
    day: "2-digit",
    month: "short",
    timeZone: "UTC",
  });
}

function docTypeLabel(docType: string): string {
  switch (docType) {
    case "test_suite_cases":
      return "Test Suite";
    case "qa_test_plan":
      return "QA Test Plan";
    case "qa_assessment":
      return "QA Assessment";
    case "release_readiness":
      return "Release Readiness";
    default:
      return docType;
  }
}

function RagBadge({ status }: { status: string }) {
  const cls =
    status === "Merah"
      ? "bg-rose-500/15 text-rose-700 dark:text-rose-300"
      : status === "Kuning"
      ? "bg-amber-500/15 text-amber-700 dark:text-amber-300"
      : "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300";
  return (
    <span className={`inline-flex items-center rounded px-2 py-0.5 text-[11px] font-semibold ${cls}`}>
      {status}
    </span>
  );
}

function AnimatedNumber({
  value,
  duration = 480,
}: {
  value: number;
  duration?: number;
}) {
  const [display, setDisplay] = useState<number>(() =>
    typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches ? value : 0
  );

  useEffect(() => {
    if (typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setDisplay(value);
      return;
    }
    let rafId = 0;
    const start = performance.now();
    const from = 0;
    const tick = (now: number) => {
      const elapsed = now - start;
      const progress = Math.min(1, elapsed / duration);
      // ease-out cubic
      const eased = 1 - Math.pow(1 - progress, 3);
      setDisplay(Math.round(from + (value - from) * eased));
      if (progress < 1) {
        rafId = requestAnimationFrame(tick);
      }
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [value, duration]);

  return <>{formatNumber(display)}</>;
}

export default function DashboardPage() {
  const router = useRouter();
  const { currentUser, workspace } = useAppData();
  const [analytics, setAnalytics] = useState<WorkspaceAnalytics | null>(null);
  const [projectOverviews, setProjectOverviews] = useState<ProjectOverview[]>([]);
  const [pendingSignatures, setPendingSignatures] = useState<PendingSignatureItem[]>([]);
  const [podSummaries, setPodSummaries] = useState<WeeklyPodSummary[]>([]);
  const [stageFilter, setStageFilter] = useState<"all" | ProjectWorkflowStage>("all");
  const [stageSearch, setStageSearch] = useState("");
  const [barMounted, setBarMounted] = useState(() =>
    typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const currentWeekStart = useMemo(() => getCurrentWeekStart(), []);
  const cutOffLabel = useMemo(() => getNextFridayLabel(currentWeekStart), [currentWeekStart]);

  const stageCounts = useMemo(() => {
    const counts = new Map<ProjectWorkflowStage, number>();
    for (const proj of projectOverviews) {
      const stage = proj.workflowStage ?? "requirements";
      counts.set(stage, (counts.get(stage) ?? 0) + 1);
    }
    return counts;
  }, [projectOverviews]);

  const filteredProjectOverviews = useMemo(() => {
    const q = stageSearch.trim().toLowerCase();
    return projectOverviews.filter((proj) => {
      const stage = proj.workflowStage ?? "requirements";
      if (stageFilter !== "all" && stage !== stageFilter) return false;
      if (!q) return true;
      return [proj.name, proj.key, proj.workflowStageNote ?? ""].some((v) => v.toLowerCase().includes(q));
    });
  }, [projectOverviews, stageFilter, stageSearch]);

  useEffect(() => {
    if (!currentUser) {
      router.replace("/login");
      return;
    }
    Promise.all([
      getWorkspaceAnalytics(),
      listProjectsOverview().catch(() => []),
      listMyPendingSignatures().catch(() => []),
      listWeeklyPodSummaries(currentWeekStart).then((r) => r.summaries).catch(() => []),
    ])
      .then(([data, overview, pendingSigs, pods]) => {
        setAnalytics(data);
        setProjectOverviews(overview);
        setPendingSignatures(pendingSigs);
        setPodSummaries(pods);
      })
      .catch((err) => setError(err instanceof Error ? err.message : "Failed to load dashboard"))
      .finally(() => setLoading(false));
  }, [router, currentUser, currentWeekStart]);

  useEffect(() => {
    if (loading || !analytics || barMounted) return;
    const id = requestAnimationFrame(() => setBarMounted(true));
    return () => cancelAnimationFrame(id);
  }, [loading, analytics, barMounted]);

  if (loading) {
    return <WorkspaceDashboardSkeleton />;
  }

  if (error || !analytics) {
    return (
      <main className="mx-auto max-w-5xl p-8">
        <p className="mt-2 text-red-600">{error ?? "Unable to load analytics."}</p>
      </main>
    );
  }

  const statusEntries = Object.entries(analytics.executionStatus);
  const totalExec = analytics.executionTotal;
  const passedCount = Number(analytics.executionStatus.Passed ?? 0);
  const failedCount = Number(analytics.executionStatus.Failed ?? 0);
  const blockedCount = Number(analytics.executionStatus.Blocked ?? 0);
  const passRate = totalExec > 0 ? Math.round((passedCount / totalExec) * 100) : 0;
  const issueCount = failedCount + blockedCount;
  const displayName = currentUser?.name?.trim() || currentUser?.email || "QA";

  return (
    <StandardPageLayout
      header={(
        <PageHeader
          title={`Halo, ${displayName}`}
          subtitle={`${workspace?.name || "Workspace"} · Cut-off Weekly Report: ${cutOffLabel}`}
          breadcrumb={(
            <Breadcrumbs
              items={[
                { label: workspace?.name || "Workspace", href: "/dashboard" },
                { label: "Dashboard" },
              ]}
            />
          )}
          actions={(
            <div className="flex flex-wrap items-center gap-2">
              <Link
                href="/weekly-report"
                className="inline-flex h-9 items-center gap-1.5 rounded-[var(--radius-control)] border border-[var(--border-strong)] bg-[var(--surface)] px-3 text-xs font-medium text-[var(--foreground)] transition-[background-color,border-color,transform] duration-[var(--motion-fast)] ease-[var(--ease-out)] hover:bg-[var(--surface-secondary)] active:scale-[0.98]"
              >
                <IconClipboardCheck size={15} stroke={1.75} />
                Weekly Report
              </Link>
              <Link
                href="/projects"
                className="inline-flex h-9 items-center gap-1.5 rounded-[var(--radius-control)] bg-[var(--cta-primary)] px-3.5 text-xs font-medium text-white transition-[background-color,transform] duration-[var(--motion-fast)] ease-[var(--ease-out)] hover:bg-[var(--cta-hover)] active:scale-[0.98]"
              >
                <IconFolders size={15} stroke={1.75} />
                Buka Projects
              </Link>
            </div>
          )}
        />
      )}
    >
      {/* 1. QA Health & Execution Strip */}
      <section className="animate-enter rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5 space-y-5">
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-4 sm:divide-x sm:divide-[var(--border-subtle)]">
          <div className="sm:pr-4">
            <div className="text-[11px] font-medium text-[var(--muted)]">Pass Rate Eksekusi</div>
            <div className="mt-1 text-2xl font-semibold tracking-tight text-[var(--foreground)] tabular-nums">
              {totalExec > 0 ? (
                <>
                  <AnimatedNumber value={passRate} />%
                </>
              ) : (
                "—"
              )}
            </div>
            <div className="mt-0.5 text-[11px] text-[var(--muted)] tabular-nums">
              {formatNumber(passedCount)} dari {formatNumber(totalExec)} eksekusi
            </div>
          </div>

          <div className="sm:px-4">
            <div className="text-[11px] font-medium text-[var(--muted)]">Aset Pengujian</div>
            <div className="mt-1 text-2xl font-semibold tracking-tight text-[var(--foreground)] tabular-nums">
              <AnimatedNumber value={analytics.testCaseCount} />
            </div>
            <div className="mt-0.5 text-[11px] text-[var(--muted)] tabular-nums">
              {formatNumber(analytics.projectCount)} project · {formatNumber(analytics.suiteCount)} suite
            </div>
          </div>

          <div className="sm:px-4">
            <div className="text-[11px] font-medium text-[var(--muted)]">Test Plan &amp; Runs</div>
            <div className="mt-1 text-2xl font-semibold tracking-tight text-[var(--foreground)] tabular-nums">
              <AnimatedNumber value={analytics.cycleCount} />
            </div>
            <div className="mt-0.5 text-[11px] text-[var(--muted)] tabular-nums">
              test runs · {formatNumber(analytics.planCount)} test plans
            </div>
          </div>

          <div className="sm:pl-4">
            <div className="text-[11px] font-medium text-[var(--muted)]">Failed &amp; Blocked</div>
            <div className="mt-1 text-2xl font-semibold tracking-tight tabular-nums">
              <span className={issueCount > 0 ? "text-rose-600 dark:text-rose-400" : "text-[var(--foreground)]"}>
                <AnimatedNumber value={issueCount} />
              </span>
            </div>
            <div className="mt-0.5 text-[11px] text-[var(--muted)] tabular-nums">
              {formatNumber(failedCount)} failed · {formatNumber(blockedCount)} blocked
            </div>
          </div>
        </div>

        {/* Stacked Multi-Segment Execution Health Bar */}
        <div className="space-y-2.5 border-t border-[var(--border-subtle)] pt-4">
          <div className="flex items-center justify-between text-xs">
            <span className="font-medium text-[var(--foreground)]">Distribusi Status Eksekusi</span>
            <span className="text-[var(--muted)] tabular-nums">{formatNumber(totalExec)} total eksekusi</span>
          </div>
          <div className="h-2.5 w-full overflow-hidden rounded-full bg-[var(--surface-tertiary)]">
            {totalExec > 0 && (
              <div
                className="flex h-full w-full origin-left"
                style={{
                  transform: barMounted ? "scaleX(1)" : "scaleX(0)",
                  transition: "transform 520ms var(--ease-out)",
                }}
              >
                {statusEntries.map(([status, count]) => {
                  const pct = (count / totalExec) * 100;
                  if (pct <= 0) return null;
                  const style = statusStyle(status);
                  return (
                    <div
                      key={status}
                      style={{
                        width: `${pct}%`,
                        backgroundColor: style.fill,
                        transition: "width var(--motion-base) var(--ease-out)",
                      }}
                      title={`${style.label}: ${formatNumber(count)} (${Math.round(pct)}%)`}
                      className="h-full"
                    />
                  );
                })}
              </div>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 text-xs">
            {statusEntries.map(([status, count]) => {
              const pct = totalExec > 0 ? Math.round((count / totalExec) * 100) : 0;
              const style = statusStyle(status);
              return (
                <div key={status} className="inline-flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-full" style={{ backgroundColor: style.fill }} />
                  <span className="text-[var(--muted)]">{style.label}</span>
                  <span className="font-semibold text-[var(--foreground)] tabular-nums">{formatNumber(count)}</span>
                  <span className="text-[11px] text-[var(--muted)] tabular-nums">({pct}%)</span>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* 2. Operational Row: Pending Signatures + POD Weekly Pulse */}
      <section
        className="animate-enter grid grid-cols-1 gap-5 lg:grid-cols-12"
        style={{ animationDelay: "50ms" }}
      >
        {/* Pending Signatures Queue */}
        <div className="flex flex-col rounded-xl border border-[var(--border)] bg-[var(--surface)] lg:col-span-5">
          <div className="flex items-center justify-between border-b border-[var(--border)] px-4 py-3">
            <div className="flex items-center gap-2">
              <IconSignature size={16} stroke={1.75} className="text-[var(--muted)]" />
              <h2 className="text-sm font-semibold text-[var(--foreground)]">Menunggu TTD Anda</h2>
            </div>
            <span className="rounded-full bg-[var(--surface-secondary)] px-2 py-0.5 text-[11px] font-semibold text-[var(--foreground)] tabular-nums">
              {pendingSignatures.length}
            </span>
          </div>
          <div className="flex-1 divide-y divide-[var(--border-subtle)]">
            {pendingSignatures.length === 0 ? (
              <div className="px-4 py-8 text-center text-xs text-[var(--muted)]">
                Tidak ada dokumen atau test suite yang menunggu tanda tangan Anda saat ini.
              </div>
            ) : (
              pendingSignatures.map((item) => (
                <Link
                  key={item.stepId}
                  href={item.href}
                  className="group flex items-center justify-between gap-3 px-4 py-3 transition-colors duration-[var(--motion-fast)] ease-[var(--ease-out)] hover:bg-[var(--surface-secondary)]/60"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="rounded border border-[var(--border)] bg-[var(--surface-secondary)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--foreground)]">
                        {docTypeLabel(item.docType)}
                      </span>
                      <span className="truncate text-xs font-semibold text-[var(--foreground)]">
                        {item.docTitle}
                      </span>
                    </div>
                    <div className="mt-1 truncate text-[11px] text-[var(--muted)]">
                      {item.projectName}
                      {item.requestedByName ? ` · Diajukan oleh ${item.requestedByName}` : ""}
                    </div>
                  </div>
                  <span className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-[var(--accent-light)]">
                    TTD
                    <IconArrowRight size={13} className="transition-transform duration-[var(--motion-fast)] ease-[var(--ease-out)] group-hover:translate-x-0.5" />
                  </span>
                </Link>
              ))
            )}
          </div>
        </div>

        {/* Weekly POD Pulse */}
        <div className="flex flex-col rounded-xl border border-[var(--border)] bg-[var(--surface)] lg:col-span-7">
          <div className="flex items-center justify-between border-b border-[var(--border)] px-4 py-3">
            <div>
              <h2 className="text-sm font-semibold text-[var(--foreground)]">Pulse Mingguan per POD</h2>
              <p className="text-[11px] text-[var(--muted)]">Ringkasan minggu berjalan (4 POD)</p>
            </div>
            <Link href="/weekly-report" className="text-xs font-medium text-[var(--accent-light)] hover:underline">
              Buka Weekly Report →
            </Link>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-[var(--border)] bg-[var(--surface-secondary)] text-[11px] font-semibold uppercase tracking-wide text-[var(--muted-soft)]">
                  <th className="px-4 py-2.5">POD</th>
                  <th className="px-4 py-2.5">PIC</th>
                  <th className="px-4 py-2.5">Status</th>
                  <th className="px-4 py-2.5 text-right">Total TC</th>
                  <th className="px-4 py-2.5 text-right">Defect (C/M/m)</th>
                  <th className="px-4 py-2.5 text-right">Laporan</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {podSummaries.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-xs text-[var(--muted)]">
                      Data ringkasan POD belum tersedia.
                    </td>
                  </tr>
                ) : (
                  podSummaries.map((s) => (
                    <tr key={s.pod} className="transition-colors hover:bg-[var(--surface-secondary)]/40">
                      <td className="px-4 py-2.5 font-semibold text-[var(--foreground)]">{s.pod}</td>
                      <td className="px-4 py-2.5 text-[var(--muted)]">{s.picName || "—"}</td>
                      <td className="px-4 py-2.5">
                        <RagBadge status={s.ragStatus} />
                      </td>
                      <td className="px-4 py-2.5 text-right font-medium text-[var(--foreground)] tabular-nums">
                        {formatNumber(s.totalTestCases)}
                      </td>
                      <td className="px-4 py-2.5 text-right tabular-nums text-[var(--muted)]">
                        <span className={s.defectCritical > 0 ? "font-semibold text-rose-600 dark:text-rose-400" : ""}>
                          {s.defectCritical}
                        </span>
                        {" / "}
                        <span className={s.defectMajor > 0 ? "font-semibold text-amber-600 dark:text-amber-400" : ""}>
                          {s.defectMajor}
                        </span>
                        {" / "}
                        <span>{s.defectMinor}</span>
                      </td>
                      <td className="px-4 py-2.5 text-right text-[var(--muted)] tabular-nums">
                        {s.liveEntryCount} item
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      {/* 3. Project Release Pipeline */}
      {projectOverviews.length > 0 && (
        <section
          className="animate-enter rounded-xl border border-[var(--border)] bg-[var(--surface)] overflow-hidden"
          style={{ animationDelay: "100ms" }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] bg-[var(--surface-secondary)] px-4 py-3">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="mr-1.5 text-xs font-semibold text-[var(--foreground)]">Project Stages</span>
              <button
                type="button"
                onClick={() => setStageFilter("all")}
                className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition-[background-color,border-color,color,transform] duration-[var(--motion-fast)] ease-[var(--ease-out)] active:scale-[0.97] ${
                  stageFilter === "all"
                    ? "border-[var(--brand-primary)] bg-[var(--brand-soft)] text-[var(--brand-primary)]"
                    : "border-[var(--border)] bg-[var(--surface)] text-[var(--muted)] hover:text-[var(--foreground)]"
                }`}
              >
                All ({projectOverviews.length})
              </button>
              {PROJECT_WORKFLOW_STAGE_ORDER.map((stage) => {
                const count = stageCounts.get(stage) ?? 0;
                if (count === 0) return null;
                const active = stageFilter === stage;
                return (
                  <button
                    key={stage}
                    type="button"
                    onClick={() => setStageFilter(active ? "all" : stage)}
                    className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition-[background-color,border-color,color,transform] duration-[var(--motion-fast)] ease-[var(--ease-out)] active:scale-[0.97] ${
                      active
                        ? "border-[var(--brand-primary)] bg-[var(--brand-soft)] text-[var(--brand-primary)]"
                        : "border-[var(--border)] bg-[var(--surface)] text-[var(--muted)] hover:text-[var(--foreground)]"
                    }`}
                  >
                    <span>{PROJECT_WORKFLOW_STAGE_META[stage].label}</span>
                    <span className="font-mono text-[10px] opacity-80">({count})</span>
                  </button>
                );
              })}
            </div>
            <label className="flex h-8 w-52 items-center gap-1.5 rounded-[var(--radius-control)] border border-[var(--border)] bg-[var(--surface)] px-2.5 text-xs text-[var(--muted-soft)] focus-within:border-[var(--brand-primary)]">
              <IconSearch size={13} stroke={1.75} className="shrink-0" />
              <input
                type="text"
                value={stageSearch}
                onChange={(e) => setStageSearch(e.target.value)}
                placeholder="Filter project…"
                aria-label="Filter projects by name or note"
                className="min-w-0 flex-1 bg-transparent text-[var(--foreground)] outline-none placeholder:text-[var(--muted-soft)]"
              />
            </label>
          </div>
          {filteredProjectOverviews.length === 0 ? (
            <div className="px-4 py-8 text-center text-xs text-[var(--muted)]">
              Tidak ada project yang cocok dengan filter stage atau pencarian.
            </div>
          ) : (
            <div className="max-h-[340px] overflow-y-auto grid grid-cols-1 divide-y divide-[var(--border-subtle)] md:grid-cols-2 md:divide-x">
              {filteredProjectOverviews.map((proj) => (
                <Link
                  key={proj.id}
                  href={`/projects/${proj.id}/dashboard`}
                  className="flex items-center justify-between gap-3 px-4 py-3 transition-colors hover:bg-[var(--surface-secondary)]/60"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="truncate text-sm font-medium text-[var(--foreground)]">{proj.name}</span>
                      <span className="shrink-0 font-mono text-[11px] text-[var(--muted-soft)]">{proj.key}</span>
                    </div>
                    {proj.workflowStageNote && (
                      <p className="mt-0.5 truncate text-xs text-[var(--muted)]">{proj.workflowStageNote}</p>
                    )}
                  </div>
                  <ProjectStageBadge stage={proj.workflowStage} note={proj.workflowStageNote} />
                </Link>
              ))}
            </div>
          )}
        </section>
      )}
    </StandardPageLayout>
  );
}
