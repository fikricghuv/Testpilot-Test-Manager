import {
  Skeleton,
  SkeletonChartCard,
  SkeletonKpiStrip,
  SkeletonPageHeader,
  SkeletonScreen,
  SkeletonTableCard,
  SkeletonTabs,
  SkeletonToolbar,
} from "@/components/ui/Skeleton";

/** Mirrors (app)/dashboard: QA Health 4-KPI strip + bar, 5/7 Signatures & POD Pulse, 2-col Project Stages. */
export function WorkspaceDashboardSkeleton() {
  return (
    <SkeletonScreen label="Loading dashboard…">
      <SkeletonPageHeader actions={2} />
      <div className="space-y-5">
        <section className="space-y-4 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5">
          <div className="flex items-center justify-between">
            <Skeleton className="h-4 w-36" />
            <Skeleton className="h-3.5 w-24" rounded="sm" />
          </div>
          <SkeletonKpiStrip count={4} />
          <Skeleton className="h-2.5 w-full" rounded="full" />
        </section>
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          <div className="space-y-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5 lg:col-span-5">
            <Skeleton className="h-4 w-40" />
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="flex items-center justify-between rounded-lg border border-[var(--border)] p-3">
                <div className="space-y-1.5">
                  <Skeleton className="h-3.5 w-40" rounded="sm" />
                  <Skeleton className="h-3 w-24" rounded="sm" />
                </div>
                <Skeleton className="h-6 w-16" rounded="full" />
              </div>
            ))}
          </div>
          <SkeletonTableCard columns={6} rows={5} className="lg:col-span-7" />
        </div>
        <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5">
          <Skeleton className="mb-4 h-4 w-36" />
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {Array.from({ length: 4 }).map((_, i) => (
              <Skeleton key={i} className="h-16 w-full" rounded="lg" />
            ))}
          </div>
        </div>
      </div>
    </SkeletonScreen>
  );
}

/** Mirrors (app)/projects: ListWorkspaceLayout header + toolbar + 3-col project cards. */
export function ProjectsDirectorySkeleton() {
  return (
    <SkeletonScreen label="Loading projects…">
      <SkeletonPageHeader actions={1} />
      <SkeletonToolbar filters={2} rightControls={1} className="mb-5" />
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {Array.from({ length: 6 }).map((_, i) => (
          <div key={i} className="space-y-4 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <Skeleton className="h-9 w-9" rounded="lg" />
                <div className="space-y-1.5">
                  <Skeleton className="h-4 w-32" />
                  <Skeleton className="h-3 w-20" rounded="sm" />
                </div>
              </div>
              <Skeleton className="h-5 w-16" rounded="full" />
            </div>
            <div className="grid grid-cols-3 gap-2">
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
            </div>
            <Skeleton className="h-2 w-full" rounded="full" />
          </div>
        ))}
      </div>
    </SkeletonScreen>
  );
}

/** Inline feed-only skeleton for (app)/activity & projects/[id]/activity filter reloads. */
export function ActivityListOnlySkeleton({ rows = 6 }: { rows?: number }) {
  return (
    <div role="status" aria-busy="true" aria-label="Loading activity…" className="space-y-3">
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="flex items-start gap-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3.5">
          <Skeleton className="h-8 w-8 shrink-0" rounded="full" />
          <div className="min-w-0 flex-1 space-y-2">
            <Skeleton className="h-3.5 w-3/4" rounded="sm" />
            <Skeleton className="h-3 w-1/3" rounded="sm" />
          </div>
          <Skeleton className="h-3 w-14 shrink-0" rounded="sm" />
        </div>
      ))}
    </div>
  );
}

/** Full-page skeleton for (app)/activity checkingAccess state. */
export function ActivityFeedSkeleton() {
  return (
    <SkeletonScreen label="Loading activity…">
      <SkeletonPageHeader actions={0} />
      <div className="grid gap-5 lg:grid-cols-[1fr_280px]">
        <div className="space-y-4">
          <SkeletonToolbar filters={3} rightControls={1} />
          <ActivityListOnlySkeleton rows={6} />
        </div>
        <div className="space-y-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4">
          <Skeleton className="h-4 w-32" />
          <Skeleton className="h-16 w-full" />
          <Skeleton className="h-16 w-full" />
          <Skeleton className="h-16 w-full" />
        </div>
      </div>
    </SkeletonScreen>
  );
}

/** Inline table skeleton for (app)/weekly-report below KPIs & tabs. */
export function WeeklyReportTableSkeleton() {
  return <SkeletonTableCard columns={8} rows={7} />;
}

/** Mirrors (app)/guide: selector card + 4 track cards + 5 tabs + flow/steps. */
export function GuidePageSkeleton() {
  return (
    <SkeletonScreen label="Memuat panduan…">
      <SkeletonPageHeader actions={1} />
      <div className="space-y-5">
        <Skeleton className="h-16 w-full rounded-xl" />
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="space-y-2 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4">
              <Skeleton className="h-4 w-28" />
              <Skeleton className="h-3 w-full" rounded="sm" />
              <Skeleton className="h-3 w-2/3" rounded="sm" />
            </div>
          ))}
        </div>
        <SkeletonTabs count={5} />
        <div className="grid gap-4 lg:grid-cols-[1.4fr_1fr]">
          <Skeleton className="h-44 w-full rounded-xl" />
          <Skeleton className="h-44 w-full rounded-xl" />
        </div>
      </div>
    </SkeletonScreen>
  );
}

/** Mirrors (app)/account: max-w-2xl profile card + digital signature card. */
export function AccountPageSkeleton() {
  return (
    <SkeletonScreen label="Loading account…">
      <div className="mx-auto max-w-2xl space-y-5 p-6">
        <div className="space-y-2">
          <Skeleton className="h-6 w-32" />
          <Skeleton className="h-3.5 w-60" rounded="sm" />
        </div>
        <div className="space-y-4 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-6">
          <Skeleton className="h-4 w-28" />
          <div className="grid gap-4 sm:grid-cols-2">
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
          </div>
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-full" />
        </div>
        <div className="space-y-4 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-6">
          <Skeleton className="h-4 w-36" />
          <Skeleton className="h-36 w-full" rounded="lg" />
        </div>
      </div>
    </SkeletonScreen>
  );
}

/** Mirrors (app)/settings: tc-fullbleed 200px left nav rail + max-w-3xl right form pane. */
export function WorkspaceSettingsSkeleton() {
  return (
    <SkeletonScreen variant="fullbleed" label="Loading workspace settings…">
      <SkeletonPageHeader breadcrumbs={false} actions={0} className="mb-4" />
      <div className="flex min-h-0 flex-1 overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--surface)]">
        <aside className="hidden w-[200px] shrink-0 space-y-2 border-r border-[var(--border)] p-3 md:block">
          {Array.from({ length: 7 }).map((_, i) => (
            <Skeleton key={i} className="h-8 w-full" />
          ))}
        </aside>
        <div className="flex-1 space-y-5 p-6">
          <div className="max-w-3xl space-y-4">
            <Skeleton className="h-5 w-44" />
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-24 w-full" />
          </div>
        </div>
      </div>
    </SkeletonScreen>
  );
}

/** Mirrors (app)/settings/ai-providers/details: 2-col provider cards. */
export function AiProvidersDetailsSkeleton() {
  return (
    <SkeletonScreen label="Loading providers…">
      <div className="grid gap-4 lg:grid-cols-2">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="space-y-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5">
            <div className="flex items-center justify-between">
              <Skeleton className="h-5 w-32" />
              <Skeleton className="h-5 w-20" rounded="full" />
            </div>
            <Skeleton className="h-3.5 w-3/4" rounded="sm" />
            <Skeleton className="h-3.5 w-1/2" rounded="sm" />
            <Skeleton className="h-12 w-full" rounded="lg" />
          </div>
        ))}
      </div>
    </SkeletonScreen>
  );
}

/** Mirrors (app)/admin/ai-eval: 2 tabs + 7-col runs table. */
export function AdminAiEvalListSkeleton() {
  return (
    <SkeletonScreen label="Loading AI evaluation workspace…">
      <SkeletonPageHeader actions={2} />
      <SkeletonTabs count={2} className="mb-4" />
      <SkeletonTableCard columns={7} rows={6} />
    </SkeletonScreen>
  );
}

/** Mirrors (app)/admin/ai-eval/[runId]: 5-KPI strip + 3 tabs + report cards. */
export function AdminAiEvalRunSkeleton() {
  return (
    <SkeletonScreen label="Loading evaluation report…">
      <SkeletonPageHeader actions={3} />
      <SkeletonKpiStrip count={5} className="mb-5" />
      <SkeletonTabs count={3} className="mb-4" />
      <div className="grid gap-4 lg:grid-cols-2">
        <SkeletonChartCard />
        <SkeletonTableCard columns={4} rows={5} />
      </div>
    </SkeletonScreen>
  );
}

/** Mirrors (app)/trace/[cycleId]/[executionId]/[attachmentId]: h-screen 3-pane IDE. */
export function TraceInspectorSkeleton() {
  return (
    <SkeletonScreen variant="screen" label="Loading RuangQA Trace Inspector…" className="flex h-screen flex-col overflow-hidden">
      <div className="flex h-12 shrink-0 items-center justify-between border-b border-[var(--border)] bg-[var(--surface)] px-4">
        <Skeleton className="h-5 w-52" />
        <Skeleton className="h-7 w-28" />
      </div>
      <div className="h-14 shrink-0 border-b border-[var(--border)] bg-[var(--surface-secondary)]/40 px-4 py-2">
        <Skeleton className="h-full w-full" />
      </div>
      <div className="grid min-h-0 flex-1 lg:grid-cols-12">
        <div className="space-y-2 border-r border-[var(--border)] p-3 lg:col-span-3">
          {Array.from({ length: 8 }).map((_, i) => (
            <Skeleton key={i} className="h-9 w-full" />
          ))}
        </div>
        <div className="border-r border-[var(--border)] p-4 lg:col-span-5">
          <Skeleton className="h-full w-full" rounded="lg" />
        </div>
        <div className="space-y-3 p-3 lg:col-span-4">
          <SkeletonTabs count={4} />
          <Skeleton className="h-64 w-full" />
        </div>
      </div>
    </SkeletonScreen>
  );
}
