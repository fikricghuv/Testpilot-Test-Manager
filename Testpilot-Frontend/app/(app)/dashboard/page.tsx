"use client";

import { useRouter } from "next/navigation";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { IconSearch } from "@tabler/icons-react";
import {
  getWorkspaceAnalytics,
  listProjectsOverview,
  type ProjectOverview,
  type ProjectWorkflowStage,
  type WorkspaceAnalytics,
} from "@/lib/api";
import {
  PROJECT_WORKFLOW_STAGE_META,
  PROJECT_WORKFLOW_STAGE_ORDER,
  ProjectStageBadge,
} from "@/components/project/ProjectStageBadge";
import { formatNumber } from "@/lib/number";
import { Card, PageLoader } from "@/components/ui";
import { PageHeader, StandardPageLayout, Breadcrumbs } from "@/components/workflows";
import { useAppData } from "@/components/app/AppDataProvider";

/*
 * Basecamp 10221720616 ("[Dashboard] Execution progress bar colours are not visible").
 *
 * Two problems in one table. The badge tints were hardcoded Tailwind palette values
 * (bg-emerald-100 / text-emerald-800) rather than theme tokens, so they stayed pale-on-pale in dark
 * mode; and the same tint class was reused as the FILL of the progress bar underneath, which put a
 * 100-level pastel on a --surface-tertiary track — the bar was there, it just could not be seen.
 *
 * Split into two: `badge` keeps the soft tint (it sits behind text and has to stay readable), `fill`
 * is the solid dot colour the rest of the app paints statuses with, so the bar reads at a glance.
 */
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

export default function DashboardPage() {
  const router = useRouter();
  const { currentUser, workspace } = useAppData();
  const [analytics, setAnalytics] = useState<WorkspaceAnalytics | null>(null);
  const [projectOverviews, setProjectOverviews] = useState<ProjectOverview[]>([]);
  const [stageFilter, setStageFilter] = useState<"all" | ProjectWorkflowStage>("all");
  const [stageSearch, setStageSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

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
    Promise.all([getWorkspaceAnalytics(), listProjectsOverview().catch(() => [])])
      .then(([data, overview]) => {
        setAnalytics(data);
        setProjectOverviews(overview);
      })
      .catch((e) => setError(e instanceof Error ? e.message : "Failed to load analytics"))
      .finally(() => setLoading(false));
  }, [router, currentUser]);

  if (!currentUser) {
    return <PageLoader variant="screen" />;
  }

  if (loading) {
    return <PageLoader variant="screen" label="Loading analytics…" />;
  }

  if (error || !analytics) {
    return (
      <main>
        <h1 className="text-xl font-semibold text-[var(--foreground)]">Dashboard</h1>
        <p className="mt-2 text-red-600">{error ?? "Unable to load analytics."}</p>
      </main>
    );
  }

  // The API's order is the canonical status order — not re-sorted by count, so each status keeps its
  // place whatever the data is, and a status at 0 still shows rather than vanishing.
  const statusEntries = Object.entries(analytics.executionStatus);
  const totalExec = analytics.executionTotal;

  return (
    <StandardPageLayout
      header={(
        <PageHeader
          title="Dashboard"
          subtitle="Workspace-level analytics across all projects"
          breadcrumb={(
            <Breadcrumbs
              items={[
                { label: workspace?.name || "Workspace", href: "/dashboard" },
                { label: "Dashboard" },
              ]}
            />
          )}
        />
      )}
    >
      <section className="testpilot-section">
        <h2 className="mb-3 text-sm font-medium text-[var(--muted)]">Overview</h2>
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-5">
          <Link href="/projects" className="block">
            <Card className="p-4 transition hover:border-[var(--border-strong)]">
              <p className="text-2xl font-semibold text-[var(--foreground)]">{formatNumber(analytics.projectCount)}</p>
              <p className="text-sm text-[var(--muted)]">Projects</p>
            </Card>
          </Link>
          <Card className="p-4">
            <p className="text-2xl font-semibold text-[var(--foreground)]">{formatNumber(analytics.testCaseCount)}</p>
            <p className="text-sm text-[var(--muted)]">Test cases</p>
          </Card>
          <Card className="p-4">
            <p className="text-2xl font-semibold text-[var(--foreground)]">{formatNumber(analytics.suiteCount)}</p>
            <p className="text-sm text-[var(--muted)]">Total Suites</p>
          </Card>
          <Card className="p-4">
            <p className="text-2xl font-semibold text-[var(--foreground)]">{formatNumber(analytics.planCount)}</p>
            <p className="text-sm text-[var(--muted)]">Test plans</p>
          </Card>
          <Card className="p-4">
            <p className="text-2xl font-semibold text-[var(--foreground)]">{formatNumber(analytics.cycleCount)}</p>
            <p className="text-sm text-[var(--muted)]">Test runs</p>
          </Card>
        </div>
      </section>

      {projectOverviews.length > 0 && (
        <section className="testpilot-section">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-sm font-medium text-[var(--muted)]">Project Stages</h2>
            <Link href="/projects" className="text-xs font-medium text-[var(--accent-light)] hover:underline">
              View all projects →
            </Link>
          </div>
          <Card className="overflow-hidden p-0">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--surface-secondary)]/50 px-4 py-2.5">
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setStageFilter("all")}
                  className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition-colors ${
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
                      className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition-colors ${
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
              <label className="flex h-7 w-48 items-center gap-1.5 rounded-[6px] border border-[var(--border)] bg-[var(--surface)] px-2 text-xs text-[var(--muted-soft)] focus-within:border-[var(--brand-primary)]">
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
              <div className="px-4 py-6 text-center text-xs text-[var(--muted)]">
                No projects match the selected stage or search filter.
              </div>
            ) : (
              <div className="max-h-[320px] overflow-y-auto grid grid-cols-1 divide-y divide-[var(--border-subtle)] md:grid-cols-2 md:divide-x">
                {filteredProjectOverviews.map((proj) => (
                  <Link
                    key={proj.id}
                    href={`/projects/${proj.id}/dashboard`}
                    className="flex items-center justify-between gap-3 px-4 py-2.5 transition-colors hover:bg-[var(--surface-secondary)]"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate text-[13px] font-medium text-[var(--foreground)]">{proj.name}</span>
                        <span className="shrink-0 font-mono text-[10px] uppercase text-[var(--muted-soft)]">{proj.key}</span>
                      </div>
                      {proj.workflowStageNote ? (
                        <p className="mt-0.5 truncate text-[11px] text-[var(--muted)]" title={proj.workflowStageNote}>
                          {proj.workflowStageNote}
                        </p>
                      ) : null}
                    </div>
                    <div className="flex shrink-0 items-center gap-2.5">
                      <span className="font-mono text-[11px] text-[var(--muted)]">
                        {proj.currentPassRate !== null ? `${proj.currentPassRate}%` : `${proj.testCaseCount} tc`}
                      </span>
                      <ProjectStageBadge stage={proj.workflowStage} mode={proj.workflowStageMode} note={proj.workflowStageNote} />
                    </div>
                  </Link>
                ))}
              </div>
            )}
          </Card>
        </section>
      )}

      <section>
        <h2 className="mb-3 text-sm font-medium text-[var(--muted)]">Execution status</h2>
        <Card className="overflow-hidden">
          {totalExec === 0 ? (
            <div className="px-4 py-8 text-center text-[var(--muted)]">
              No executions yet. Run a test cycle in any project to see status breakdown.
            </div>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-3 border-b border-[var(--border-subtle)] p-4 sm:grid-cols-4">
                {statusEntries.map(([status, count]) => {
                  const style = statusStyle(status);
                  // Rounded server-side so the buckets sum to exactly 100% (per-bucket Math.round did not).
                  const pct = analytics.executionStatusPercent[status] ?? 0;
                  return (
                    <div key={status} className="flex flex-col gap-1">
                      <div className="flex items-center justify-between">
                        <span className={`text-sm font-medium rounded-full px-2 py-0.5 ${style.badge} ${style.text}`}>
                          {style.label}
                        </span>
                        <span className="text-sm text-[var(--muted)]">{pct}%</span>
                      </div>
                      <div className="h-2 overflow-hidden rounded-full bg-[var(--surface-tertiary)]">
                        <div className="h-full rounded-full" style={{ width: `${pct}%`, background: style.fill }} />
                      </div>
                      <p className="text-xs text-[var(--muted)]">{formatNumber(count)} of {formatNumber(totalExec)}</p>
                    </div>
                  );
                })}
              </div>
              <div className="border-t border-[var(--border-subtle)] bg-[var(--surface-secondary)] px-4 py-3">
                <p className="text-sm text-[var(--muted)]">
                  Total executions across all projects: <strong>{formatNumber(totalExec)}</strong>
                </p>
                <Link href="/projects" className="mt-1 inline-block text-sm text-[var(--accent-light)] hover:underline">
                  View projects →
                </Link>
              </div>
            </>
          )}
        </Card>
      </section>
    </StandardPageLayout>
  );
}
