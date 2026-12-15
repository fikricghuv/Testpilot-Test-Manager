"use client";

import Link from "next/link";
import { IconBrain, IconTrendingUp, IconTrendingDown, IconFlame, IconEyeOff, IconAlertCircle, IconBolt, IconShieldCheck } from "@tabler/icons-react";
import type { PerformanceProjectReport, ProjectGovernanceReport, ReportsOverview } from "@/lib/api";
import { TrendLineChart } from "./charts";
import { AnimatedNumber, LoadingBlock, useBarMounted } from "./shared";

function SuiteHealthBars({ rows }: { rows: ReportsOverview["suiteHealth"] }) {
  const barMounted = useBarMounted();
  return (
    <div className="space-y-3">
      {rows.map((s) => (
        <div key={s.suiteName}>
          <div className="mb-1 flex items-center justify-between">
            <span className="text-[12px] text-[var(--muted)]">{s.suiteName}</span>
            <span
              className="font-mono text-[11px] font-medium tabular-nums"
              style={{ color: s.executed === 0 ? "var(--muted-soft)" : s.passedPct >= 70 ? "var(--status-pass-text)" : "var(--status-blocked-text)" }}
            >
              {s.executed === 0 ? "Not run" : <><AnimatedNumber value={s.passedPct} />% pass</>}
            </span>
          </div>
          <div className="flex h-1.5 overflow-hidden rounded-full bg-[var(--surface-secondary)]">
            {s.executed > 0 && (
              <>
                <div className="h-full origin-left transition-[width] duration-[var(--motion-base)] ease-[var(--ease-out)]" style={{ width: barMounted ? `${s.passedPct}%` : "0%", background: "var(--status-pass-dot)" }} />
                <div className="h-full origin-left transition-[width] duration-[var(--motion-base)] ease-[var(--ease-out)]" style={{ width: barMounted ? `${s.failedPct}%` : "0%", background: "var(--status-fail-dot)" }} />
                <div className="h-full origin-left transition-[width] duration-[var(--motion-base)] ease-[var(--ease-out)]" style={{ width: barMounted ? `${s.blockedPct}%` : "0%", background: "var(--status-blocked-dot)" }} />
              </>
            )}
          </div>
        </div>
      ))}
      {rows.length === 0 && <p className="py-4 text-center text-[13px] text-[var(--muted-soft)]">No suites yet</p>}
    </div>
  );
}

function sigLabel(status: string): { text: string; cls: string } {
  switch (status) {
    case "completed":
      return { text: "Signed-off", cls: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300" };
    case "pending":
      return { text: "Pending TTD", cls: "bg-amber-500/15 text-amber-700 dark:text-amber-300" };
    case "rejected":
      return { text: "Rejected", cls: "bg-rose-500/15 text-rose-700 dark:text-rose-300" };
    default:
      return { text: "Draft", cls: "bg-[var(--surface-secondary)] text-[var(--muted)]" };
  }
}

export function OverviewTab({
  projectId,
  overview,
  governance,
  loading,
  performanceReport,
  onOpenPerformance,
  scope = "latest",
  onScopeChange,
}: {
  projectId?: string;
  overview: ReportsOverview | null;
  governance?: ProjectGovernanceReport | null;
  loading: boolean;
  performanceReport?: PerformanceProjectReport | null;
  onOpenPerformance?: () => void;
  scope?: "latest" | "all";
  onScopeChange?: (next: "latest" | "all") => void;
}) {
  if (loading) return <LoadingBlock label="Loading overview…" />;
  if (!overview) return <LoadingBlock label="No data available." />;

  const trendPositive = overview.trendDelta >= 0;
  const points = overview.passRateTrend.map((p) => p.passRate);
  const labels = overview.passRateTrend.map((p) => new Date(p.createdAt).toLocaleDateString(undefined, { month: "short", day: "numeric" }));
  const activeSuiteHealth =
    scope === "latest" && overview.latestSuiteHealth ? overview.latestSuiteHealth : overview.suiteHealth;

  return (
    <div className="animate-enter">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="mb-0.5 text-[15px] font-semibold text-[var(--foreground)]">Overview</div>
          <div className="text-[12px] text-[var(--muted-soft)]">
            {scope === "latest"
              ? "Latest execution status per test case (current readiness)"
              : "Cumulative across all suites and runs"}
          </div>
        </div>
        {onScopeChange && (
          <div className="inline-flex items-center rounded-lg border border-[var(--border)] bg-[var(--surface-secondary)] p-0.5 text-[11.5px]">
            <button
              type="button"
              onClick={() => onScopeChange("latest")}
              className={`cursor-pointer rounded-md px-2.5 py-1 font-medium transition-[background-color,color,box-shadow,transform] duration-[var(--motion-fast)] ease-[var(--ease-out)] active:scale-[0.97] ${
                scope === "latest"
                  ? "bg-[var(--surface)] text-[var(--foreground)] shadow-sm"
                  : "text-[var(--muted)] hover:text-[var(--foreground)]"
              }`}
            >
              Latest status
            </button>
            <button
              type="button"
              onClick={() => onScopeChange("all")}
              className={`cursor-pointer rounded-md px-2.5 py-1 font-medium transition-[background-color,color,box-shadow,transform] duration-[var(--motion-fast)] ease-[var(--ease-out)] active:scale-[0.97] ${
                scope === "all"
                  ? "bg-[var(--surface)] text-[var(--foreground)] shadow-sm"
                  : "text-[var(--muted)] hover:text-[var(--foreground)]"
              }`}
            >
              All runs
            </button>
          </div>
        )}
      </div>

      <div className="mb-3 grid grid-cols-1 gap-3 lg:grid-cols-2">
        <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5">
          <div className="mb-3.5 flex items-center justify-between">
            <h3 className="text-[13px] font-semibold text-[var(--foreground)]">Pass rate trend</h3>
            {overview.passRateTrend.filter((p) => p.passRate !== null).length >= 2 && (
              <span
                className="flex items-center gap-1 text-[12px] font-medium"
                style={{ color: trendPositive ? "var(--status-pass-text)" : "var(--status-fail-text)" }}
              >
                {trendPositive ? <IconTrendingUp size={14} stroke={1.75} /> : <IconTrendingDown size={14} stroke={1.75} />}
                {trendPositive ? "+" : ""}{overview.trendDelta}%
              </span>
            )}
          </div>
          <TrendLineChart points={points} labels={labels} color="var(--status-pass-dot)" />
        </div>
        <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5">
          <div className="mb-3.5 flex items-center justify-between gap-2">
            <h3 className="text-[13px] font-semibold text-[var(--foreground)]">Suite health</h3>
            <span className="text-[11px] text-[var(--muted-soft)]">
              {scope === "latest" ? "Latest result per case" : "All runs combined"}
            </span>
          </div>
          <SuiteHealthBars rows={activeSuiteHealth} />
        </div>
      </div>

      {/* QA Lead Monitoring: Governance & Release Blockers */}
      {governance && projectId && (
        <div className="mb-3 overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--surface)]">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] bg-[var(--surface-secondary)] px-5 py-3">
            <div className="flex items-center gap-2">
              <IconShieldCheck size={15} stroke={1.75} className="text-[var(--muted)]" />
              <h3 className="text-[13px] font-semibold text-[var(--foreground)]">
                Governance, Sign-off &amp; Release Blockers
              </h3>
            </div>
            <div className="flex flex-wrap items-center gap-4 text-xs">
              <Link href={`/projects/${projectId}/bugs`} className="inline-flex items-center gap-1.5 hover:underline">
                <span className="text-[var(--muted)]">Critical Bugs:</span>
                <strong
                  className={`tabular-nums ${
                    governance.releaseBlockers.openCriticalBugs > 0
                      ? "text-rose-600 dark:text-rose-400"
                      : "text-[var(--foreground)]"
                  }`}
                >
                  <AnimatedNumber value={governance.releaseBlockers.openCriticalBugs} />
                </strong>
              </Link>
              <Link href={`/projects/${projectId}/bugs`} className="inline-flex items-center gap-1.5 hover:underline">
                <span className="text-[var(--muted)]">High Bugs:</span>
                <strong
                  className={`tabular-nums ${
                    governance.releaseBlockers.openHighBugs > 0
                      ? "text-amber-600 dark:text-amber-400"
                      : "text-[var(--foreground)]"
                  }`}
                >
                  <AnimatedNumber value={governance.releaseBlockers.openHighBugs} />
                </strong>
              </Link>
              <Link href={`/projects/${projectId}/requirements`} className="inline-flex items-center gap-1.5 hover:underline">
                <span className="text-[var(--muted)]">Uncovered Reqs:</span>
                <strong
                  className={`tabular-nums ${
                    governance.releaseBlockers.uncoveredRequirements > 0
                      ? "text-amber-600 dark:text-amber-400"
                      : "text-[var(--foreground)]"
                  }`}
                >
                  <AnimatedNumber value={governance.releaseBlockers.uncoveredRequirements} />
                </strong>
              </Link>
            </div>
          </div>

          <div className="grid grid-cols-2 divide-y divide-[var(--border-subtle)] sm:grid-cols-5 sm:divide-x sm:divide-y-0">
            <Link
              href={`/projects/${projectId}/qa-assessment`}
              className="flex flex-col justify-between p-4 transition-colors duration-[var(--motion-fast)] ease-[var(--ease-out)] hover:bg-[var(--surface-secondary)]/50"
            >
              <span className="text-[11px] font-medium text-[var(--muted)]">QA Assessment</span>
              <div className="mt-2">
                {governance.qaAssessment.exists ? (
                  <span className={`inline-flex rounded px-2 py-0.5 text-[11px] font-semibold ${sigLabel(governance.qaAssessment.signatureStatus).cls}`}>
                    {sigLabel(governance.qaAssessment.signatureStatus).text}
                  </span>
                ) : (
                  <span className="inline-flex rounded bg-amber-500/15 px-2 py-0.5 text-[11px] font-semibold text-amber-700 dark:text-amber-300">
                    Belum Diisi
                  </span>
                )}
              </div>
            </Link>

            <Link
              href={`/projects/${projectId}/plans`}
              className="flex flex-col justify-between p-4 transition-colors duration-[var(--motion-fast)] ease-[var(--ease-out)] hover:bg-[var(--surface-secondary)]/50"
            >
              <span className="text-[11px] font-medium text-[var(--muted)]">QA Test Plan</span>
              <div className="mt-2 flex items-baseline gap-1.5">
                <span className="text-base font-semibold text-[var(--foreground)] tabular-nums">
                  {governance.qaTestPlans.approved}/{governance.qaTestPlans.total}
                </span>
                <span className="text-[11px] text-[var(--muted)]">signed-off</span>
              </div>
            </Link>

            <Link
              href={`/projects/${projectId}/testcases`}
              className="flex flex-col justify-between p-4 transition-colors duration-[var(--motion-fast)] ease-[var(--ease-out)] hover:bg-[var(--surface-secondary)]/50"
            >
              <span className="text-[11px] font-medium text-[var(--muted)]">Test Suite TTD</span>
              <div className="mt-2 flex items-baseline gap-1.5">
                <span className="text-base font-semibold text-[var(--foreground)] tabular-nums">
                  {governance.testSuites.approved}/{governance.testSuites.total}
                </span>
                <span className="text-[11px] text-[var(--muted)]">approved</span>
              </div>
            </Link>

            <Link
              href={`/projects/${projectId}/document-checklist`}
              className="flex flex-col justify-between p-4 transition-colors duration-[var(--motion-fast)] ease-[var(--ease-out)] hover:bg-[var(--surface-secondary)]/50"
            >
              <span className="text-[11px] font-medium text-[var(--muted)]">Doc Checklist</span>
              <div className="mt-2 flex items-baseline gap-1.5">
                <span className="text-base font-semibold text-[var(--foreground)] tabular-nums">
                  {governance.documentChecklist.mandatoryReady}/{governance.documentChecklist.mandatoryTotal}
                </span>
                <span className="text-[11px] text-[var(--muted)]">mandatory</span>
              </div>
            </Link>

            <Link
              href={`/projects/${projectId}/release-readiness`}
              className="col-span-2 flex flex-col justify-between p-4 transition-colors duration-[var(--motion-fast)] ease-[var(--ease-out)] hover:bg-[var(--surface-secondary)]/50 sm:col-span-1"
            >
              <span className="text-[11px] font-medium text-[var(--muted)]">Release Readiness</span>
              <div className="mt-2 flex flex-wrap items-center gap-1.5">
                <span className="text-xs font-semibold text-[var(--foreground)]">
                  {governance.releaseReadiness.decision || "Belum Diisi"}
                </span>
                {governance.releaseReadiness.exists && (
                  <span className={`inline-flex rounded px-1.5 py-0.5 text-[10px] font-semibold ${sigLabel(governance.releaseReadiness.signatureStatus).cls}`}>
                    {sigLabel(governance.releaseReadiness.signatureStatus).text}
                  </span>
                )}
              </div>
            </Link>
          </div>
        </div>
      )}

      {/* AI summary */}
      <div className="flex items-start gap-3.5 rounded-xl border border-[var(--ai-border)] bg-[var(--ai-soft)] p-5">
        <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--ai-surface)]">
          <IconBrain size={18} stroke={1.75} className="text-[var(--ai-primary)]" />
        </div>
        <div className="flex-1">
          <div className="mb-1.5 flex items-center gap-2">
            <span className="text-[13px] font-semibold text-[var(--foreground)]">AI summary</span>
            <span className="rounded-full bg-[var(--ai-soft)] px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-[var(--ai-primary)]">AI</span>
          </div>
          <p className="text-[12.5px] leading-relaxed text-[var(--muted)]">{overview.aiSummary}</p>
          <div className="mt-2.5 flex flex-wrap gap-2">
            {overview.flakyCount > 0 && (
              <span className="flex items-center gap-1 rounded-full border border-[var(--status-fail-text)]/40 bg-[var(--status-fail-fill)] px-3 py-1 text-[11px] text-[var(--status-fail-text)]">
                <IconFlame size={12} stroke={1.75} /> {overview.flakyCount} flaky test{overview.flakyCount === 1 ? "" : "s"}
              </span>
            )}
            {overview.coverageGapCount > 0 && (
              <span className="flex items-center gap-1 rounded-full border border-[var(--status-blocked-text)]/40 bg-[var(--status-blocked-fill)] px-3 py-1 text-[11px] text-[var(--status-blocked-text)]">
                <IconEyeOff size={12} stroke={1.75} /> {overview.coverageGapCount} coverage gap{overview.coverageGapCount === 1 ? "" : "s"}
              </span>
            )}
            {overview.untestedP1Count > 0 && (
              <span className="flex items-center gap-1 rounded-full border border-[var(--info)]/40 bg-[var(--info-soft)] px-3 py-1 text-[11px] text-[var(--info-foreground)]">
                <IconAlertCircle size={12} stroke={1.75} /> {overview.untestedP1Count} untested P1{overview.untestedP1Count === 1 ? "" : "s"}
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Performance Testing Summary Card */}
      <div className="mt-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <IconBolt size={16} stroke={1.75} className="text-[var(--brand-primary)]" />
            <h3 className="text-[13px] font-semibold text-[var(--foreground)]">Performance Testing (k6 · 30d)</h3>
          </div>
          <div className="flex items-center gap-3">
            {onOpenPerformance ? (
              <button
                type="button"
                onClick={onOpenPerformance}
                className="text-xs font-medium text-[var(--brand-primary)] transition-[opacity,transform] duration-[var(--motion-fast)] ease-[var(--ease-out)] hover:underline active:scale-[0.98]"
              >
                View full report
              </button>
            ) : null}
            {projectId ? (
              <Link
                href={`/projects/${projectId}/performance`}
                className="text-xs text-[var(--muted)] transition-colors duration-[var(--motion-fast)] ease-[var(--ease-out)] hover:text-[var(--foreground)] hover:underline"
              >
                Manage scenarios
              </Link>
            ) : null}
          </div>
        </div>
        {performanceReport ? (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
            <div className="rounded-lg bg-[var(--surface-secondary)]/50 px-3 py-2">
              <div className="text-[11px] text-[var(--muted-soft)]">Scenarios</div>
              <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-[var(--foreground)]">
                <AnimatedNumber value={performanceReport.kpis.totalScenarios} />
              </div>
            </div>
            <div className="rounded-lg bg-[var(--surface-secondary)]/50 px-3 py-2">
              <div className="text-[11px] text-[var(--muted-soft)]">Total Runs</div>
              <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-[var(--foreground)]">
                <AnimatedNumber value={performanceReport.kpis.totalRuns} />
              </div>
            </div>
            <div className="rounded-lg bg-[var(--surface-secondary)]/50 px-3 py-2">
              <div className="text-[11px] text-[var(--muted-soft)]">Threshold Pass</div>
              <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-[var(--foreground)]">
                {performanceReport.kpis.passRatePct !== null ? <><AnimatedNumber value={performanceReport.kpis.passRatePct} />%</> : "—"}
              </div>
            </div>
            <div className="rounded-lg bg-[var(--surface-secondary)]/50 px-3 py-2">
              <div className="text-[11px] text-[var(--muted-soft)]">Avg p95</div>
              <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-[var(--foreground)]">
                {performanceReport.kpis.avgP95Ms !== null ? <><AnimatedNumber value={performanceReport.kpis.avgP95Ms} decimals={1} /> ms</> : "—"}
              </div>
            </div>
            <div className="rounded-lg bg-[var(--surface-secondary)]/50 px-3 py-2">
              <div className="text-[11px] text-[var(--muted-soft)]">Avg Error Rate</div>
              <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-[var(--foreground)]">
                {performanceReport.kpis.avgErrorRate !== null
                  ? <><AnimatedNumber value={performanceReport.kpis.avgErrorRate * 100} decimals={2} />%</>
                  : "—"}
              </div>
            </div>
          </div>
        ) : (
          <p className="text-[12px] text-[var(--muted-soft)]">No performance runs recorded in the last 30 days.</p>
        )}
      </div>
    </div>
  );
}
