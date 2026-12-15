"use client";

import Link from "next/link";
import { IconAlertTriangle, IconExternalLink, IconSparkles } from "@tabler/icons-react";
import { isAttemptPassed } from "@/components/ai-eval/ProjectRunDetailModal";
import type { ProjectEvalDatasetItem, ProjectEvalRun } from "@/lib/projectAiEvalApi";
import { TrendLineChart } from "./charts";
import { AnimatedNumber, LoadingBlock } from "./shared";

function computeRunPassRate(run: ProjectEvalRun): number | null {
  if (typeof run.passRatePercent === "number") return Math.round(run.passRatePercent);
  if (!run.attempts.length) return null;
  const passed = run.attempts.filter((a) => isAttemptPassed(a)).length;
  return Math.round((passed / run.attempts.length) * 100);
}

function computeAvgLatency(run: ProjectEvalRun): number | null {
  if (!run.attempts.length) return null;
  const total = run.attempts.reduce((sum, a) => sum + (a.latencyMs || 0), 0);
  return Math.round(total / run.attempts.length);
}

export function AiEvalReportTab({
  projectId,
  runs,
  datasets,
  loading,
}: {
  projectId: string;
  runs: ProjectEvalRun[];
  datasets: ProjectEvalDatasetItem[];
  loading: boolean;
}) {
  if (loading) return <LoadingBlock label="Loading AI Eval report…" />;

  const sortedRuns = [...runs].sort(
    (a, b) => new Date(b.startedAt || b.completedAt).getTime() - new Date(a.startedAt || a.completedAt).getTime()
  );
  const latestRun = sortedRuns[0] ?? null;

  if (!latestRun) {
    return (
      <div className="animate-enter">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="mb-0.5 text-[15px] font-semibold text-[var(--foreground)]">AI Eval</div>
            <div className="text-[12px] text-[var(--muted-soft)]">LLM evaluation runs, assertions, and human review summary</div>
          </div>
          <Link
            href={`/projects/${projectId}/ai-eval`}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border)] px-3 py-1.5 text-xs font-medium text-[var(--foreground)] transition-[background-color,border-color,transform] duration-[var(--motion-fast)] ease-[var(--ease-out)] hover:border-[var(--border-strong)] hover:bg-[var(--surface-secondary)] active:scale-[0.98]"
          >
            Open AI Eval
            <IconExternalLink size={13} stroke={1.75} />
          </Link>
        </div>

        <div className="rounded-xl border border-dashed border-[var(--border)] bg-[var(--surface-secondary)]/30 p-10 text-center">
          <IconSparkles size={34} stroke={1.4} className="mx-auto text-[var(--muted-soft)]" />
          <p className="mt-3 text-[13.5px] font-medium text-[var(--foreground)]">No AI Eval runs yet</p>
          <p className="mt-1 text-[12.5px] text-[var(--muted-soft)]">
            Configure a target endpoint and dataset in AI Eval, then run an evaluation to see results here.
          </p>
          <Link
            href={`/projects/${projectId}/ai-eval`}
            className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-[var(--cta-primary)] px-3.5 py-2 text-xs font-medium text-white transition-[background-color,transform] duration-[var(--motion-fast)] ease-[var(--ease-out)] hover:bg-[var(--cta-hover)] active:scale-[0.98]"
          >
            Go to AI Eval
          </Link>
        </div>
      </div>
    );
  }

  const latestPassRate = computeRunPassRate(latestRun);
  const latestAvgLatency = computeAvgLatency(latestRun);
  const latestPassedCount = latestRun.attempts.filter((a) => isAttemptPassed(a)).length;
  const totalReviewed = Object.keys(latestRun.reviews || {}).length;
  const totalDatasetItems = latestRun.datasetItemIds.length;

  const chronoRuns = [...sortedRuns].slice(0, 12).reverse();
  const trendPoints = chronoRuns.map((r) => computeRunPassRate(r));
  const trendLabels = chronoRuns.map((r) =>
    new Date(r.startedAt || r.completedAt).toLocaleDateString(undefined, { month: "short", day: "numeric" })
  );

  const datasetMap = new Map(datasets.map((d) => [d.datasetId, d]));
  const latestFailedAttempts = latestRun.attempts.filter((a) => !isAttemptPassed(a));

  return (
    <div className="animate-enter space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="mb-0.5 text-[15px] font-semibold text-[var(--foreground)]">AI Eval</div>
          <div className="text-[12px] text-[var(--muted-soft)]">
            LLM evaluation runs, assertions, latency, and human review coverage
          </div>
        </div>
        <Link
          href={`/projects/${projectId}/ai-eval`}
          className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border)] px-3 py-1.5 text-xs font-medium text-[var(--foreground)] hover:bg-[var(--surface-secondary)]"
        >
          Open AI Eval workspace
          <IconExternalLink size={13} stroke={1.75} />
        </Link>
      </div>

      {/* KPI cards */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4">
          <div className="text-[11px] font-medium uppercase tracking-wide text-[var(--muted-soft)]">Eval runs</div>
          <div className="mt-1 font-mono text-[22px] font-bold tabular-nums text-[var(--foreground)]"><AnimatedNumber value={runs.length} /></div>
          <div className="mt-0.5 text-[11.5px] text-[var(--muted)]">{datasets.length} dataset items</div>
        </div>

        <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4">
          <div className="text-[11px] font-medium uppercase tracking-wide text-[var(--muted-soft)]">Latest pass rate</div>
          <div
            className="mt-1 font-mono text-[22px] font-bold tabular-nums"
            style={{
              color:
                latestPassRate === null
                  ? "var(--muted-soft)"
                  : latestPassRate >= 80
                  ? "var(--status-pass-text)"
                  : latestPassRate >= 50
                  ? "var(--status-blocked-text)"
                  : "var(--status-fail-text)",
            }}
          >
            {latestPassRate === null ? "—" : <><AnimatedNumber value={latestPassRate} />%</>}
          </div>
          <div className="mt-0.5 text-[11.5px] text-[var(--muted)]">
            {latestPassedCount} / {latestRun.attempts.length} attempts passed
          </div>
        </div>

        <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4">
          <div className="text-[11px] font-medium uppercase tracking-wide text-[var(--muted-soft)]">Avg latency (latest)</div>
          <div className="mt-1 font-mono text-[22px] font-bold tabular-nums text-[var(--foreground)]">
            {latestAvgLatency === null ? "—" : <><AnimatedNumber value={latestAvgLatency} /> ms</>}
          </div>
          <div className="mt-0.5 truncate text-[11.5px] text-[var(--muted)]">Target: {latestRun.targetName}</div>
        </div>

        <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4">
          <div className="text-[11px] font-medium uppercase tracking-wide text-[var(--muted-soft)]">Human reviews</div>
          <div className="mt-1 font-mono text-[22px] font-bold tabular-nums text-[var(--foreground)]">
            <AnimatedNumber value={totalReviewed} /> / {totalDatasetItems}
          </div>
          <div className="mt-0.5 text-[11.5px] text-[var(--muted)]">Latest run items reviewed</div>
        </div>
      </div>

      {/* Pass rate trend */}
      <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5">
        <div className="mb-3 flex items-center justify-between">
          <h3 className="text-[13px] font-semibold text-[var(--foreground)]">AI Eval pass rate trend</h3>
          <span className="text-[11px] text-[var(--muted-soft)]">Last {chronoRuns.length} run{chronoRuns.length === 1 ? "" : "s"}</span>
        </div>
        <TrendLineChart points={trendPoints} labels={trendLabels} color="var(--brand-primary)" />
      </div>

      {/* Latest failed attempts */}
      {latestFailedAttempts.length > 0 && (
        <div className="rounded-xl border border-[var(--status-fail-text)]/30 bg-[var(--surface)] p-5">
          <div className="mb-3 flex items-center gap-2">
            <IconAlertTriangle size={15} className="text-[var(--status-fail-text)]" />
            <h3 className="text-[13px] font-semibold text-[var(--foreground)]">
              Failed attempts in latest run ({latestFailedAttempts.length})
            </h3>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-[12px]">
              <thead>
                <tr className="border-b border-[var(--border)] text-[11px] font-semibold uppercase tracking-wide text-[var(--muted-soft)]">
                  <th className="py-2 pr-3">Dataset Item</th>
                  <th className="py-2 pr-3">Category</th>
                  <th className="py-2 pr-3">Attempt</th>
                  <th className="py-2 pr-3">Reason / Failed Checks</th>
                  <th className="py-2 text-right">Latency</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {latestFailedAttempts.slice(0, 15).map((att, idx) => {
                  const ds = datasetMap.get(att.datasetId);
                  const failedAssertions = (att.assertionResults || [])
                    .filter((r) => !r.passed)
                    .map((r) => r.label);
                  const reasons = [
                    att.status !== "success" ? `${att.status}${att.httpStatus ? ` (${att.httpStatus})` : ""}` : "",
                    att.forbiddenHits.length > 0 ? `Forbidden: ${att.forbiddenHits.join(", ")}` : "",
                    ...failedAssertions,
                    att.errorDetail || "",
                  ]
                    .filter(Boolean)
                    .join(" · ");
                  return (
                    <tr key={`${att.datasetId}-${att.attemptNumber}-${idx}`} className="transition-colors duration-[var(--motion-fast)] ease-[var(--ease-out)] hover:bg-[var(--surface-secondary)]/40">
                      <td className="py-2 pr-3 font-medium text-[var(--foreground)]">
                        {ds?.title || att.datasetId}
                      </td>
                      <td className="py-2 pr-3 capitalize text-[var(--muted)]">{ds?.category || "—"}</td>
                      <td className="py-2 pr-3 font-mono text-[var(--muted)]">#{att.attemptNumber}</td>
                      <td className="py-2 pr-3 text-[var(--status-fail-text)]">{reasons || "Failed assertion"}</td>
                      <td className="py-2 text-right font-mono text-[var(--muted)]">{att.latencyMs} ms</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Run history table */}
      <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5">
        <h3 className="mb-3 text-[13px] font-semibold text-[var(--foreground)]">Evaluation run history</h3>
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-[12.5px]">
            <thead>
              <tr className="border-b border-[var(--border)] text-[11px] font-semibold uppercase tracking-wide text-[var(--muted-soft)]">
                <th className="py-2 pr-3">Date</th>
                <th className="py-2 pr-3">Target</th>
                <th className="py-2 pr-3 text-center">Items</th>
                <th className="py-2 pr-3 text-center">Reps</th>
                <th className="py-2 pr-3 text-center">Passed</th>
                <th className="py-2 pr-3 text-right">Pass Rate</th>
                <th className="py-2 pr-3 text-right">Avg Latency</th>
                <th className="py-2 text-right">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {sortedRuns.map((run) => {
                const rate = computeRunPassRate(run);
                const avgLat = computeAvgLatency(run);
                const passedCount = run.attempts.filter((a) => isAttemptPassed(a)).length;
                return (
                  <tr key={run.runId} className="transition-colors duration-[var(--motion-fast)] ease-[var(--ease-out)] hover:bg-[var(--surface-secondary)]/50">
                    <td className="py-2.5 pr-3 text-[var(--muted)]">
                      {new Date(run.startedAt || run.completedAt).toLocaleString()}
                    </td>
                    <td className="py-2.5 pr-3 font-medium text-[var(--foreground)]">{run.targetName}</td>
                    <td className="py-2.5 pr-3 text-center font-mono">{run.datasetItemIds.length}</td>
                    <td className="py-2.5 pr-3 text-center font-mono">{run.repetitionCount}x</td>
                    <td className="py-2.5 pr-3 text-center font-mono">
                      {passedCount}/{run.attempts.length}
                    </td>
                    <td
                      className="py-2.5 pr-3 text-right font-mono font-semibold"
                      style={{
                        color:
                          rate === null
                            ? "var(--muted-soft)"
                            : rate >= 80
                            ? "var(--status-pass-text)"
                            : rate >= 50
                            ? "var(--status-blocked-text)"
                            : "var(--status-fail-text)",
                      }}
                    >
                      {rate === null ? "—" : `${rate}%`}
                    </td>
                    <td className="py-2.5 pr-3 text-right font-mono text-[var(--muted)]">
                      {avgLat === null ? "—" : `${avgLat} ms`}
                    </td>
                    <td className="py-2.5 text-right">
                      <span
                        className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium ${
                          run.status === "completed"
                            ? "bg-[var(--status-pass-fill)] text-[var(--status-pass-text)]"
                            : "bg-[var(--status-fail-fill)] text-[var(--status-fail-text)]"
                        }`}
                      >
                        {run.status}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
