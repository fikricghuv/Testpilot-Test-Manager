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

/** Mirrors projects/[id]/dashboard: stage stepper + 5-KPI QA Health strip + 1fr/356px runs & activity. */
export function ProjectDashboardSkeleton() {
  return (
    <SkeletonScreen label="Loading project…">
      <SkeletonPageHeader actions={2} />
      <div className="space-y-4">
        <Skeleton className="h-14 w-full rounded-xl" />
        <div className="space-y-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4">
          <SkeletonKpiStrip count={5} />
          <Skeleton className="h-2 w-full" rounded="full" />
        </div>
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-[1fr_356px]">
          <div className="space-y-4">
            <SkeletonTableCard columns={4} rows={4} />
            <SkeletonChartCard heightClass="h-36" />
          </div>
          <div className="space-y-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4">
            <Skeleton className="h-4 w-32" />
            {Array.from({ length: 6 }).map((_, i) => (
              <div key={i} className="flex items-start gap-2.5 py-1.5">
                <Skeleton className="h-7 w-7 shrink-0" rounded="full" />
                <div className="flex-1 space-y-1.5">
                  <Skeleton className="h-3.5 w-full" rounded="sm" />
                  <Skeleton className="h-3 w-1/2" rounded="sm" />
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </SkeletonScreen>
  );
}

/** Inline split-pane skeleton for projects/[id]/testcases (header & 5 KPI chips already visible above). */
export function TestCasesRepositorySkeleton() {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label="Loading test cases…"
      className="flex min-h-0 flex-1 overflow-hidden rounded-r-xl border border-l-0 border-[var(--border)] bg-[var(--surface)]"
    >
      <aside className="hidden w-[260px] shrink-0 flex-col border-r border-[var(--border)] p-3 md:flex">
        <div className="mb-3 flex items-center justify-between">
          <Skeleton className="h-4 w-20" />
          <Skeleton className="h-6 w-6" />
        </div>
        <div className="space-y-2">
          {Array.from({ length: 8 }).map((_, i) => (
            <Skeleton key={i} className="h-8 w-full" />
          ))}
        </div>
      </aside>
      <div className="flex min-w-0 flex-1 flex-col p-4">
        <SkeletonToolbar filters={2} rightControls={2} className="mb-4" />
        <SkeletonTableCard columns={6} rows={8} className="flex-1" />
      </div>
    </div>
  );
}

/** Mirrors projects/[id]/requirements: source select + 4 KPI tiles + toolbar + 9-col table. */
export function RequirementsPageSkeleton() {
  return (
    <SkeletonScreen label="Loading requirements…">
      <SkeletonPageHeader actions={2} />
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-3">
          <Skeleton className="h-9 w-48" />
          <SkeletonKpiStrip count={4} compact className="flex-1" />
        </div>
        <SkeletonToolbar filters={3} rightControls={1} />
        <SkeletonTableCard columns={7} rows={7} />
      </div>
    </SkeletonScreen>
  );
}

/** Mirrors projects/[id]/plans: 4 stat chips + toolbar + 2-col plan cards. */
export function PlansListSkeleton() {
  return (
    <SkeletonScreen label="Loading plans…">
      <SkeletonPageHeader actions={1} />
      <SkeletonKpiStrip count={4} compact className="mb-4" />
      <SkeletonToolbar filters={2} rightControls={1} className="mb-4" />
      <div className="grid gap-4 lg:grid-cols-2">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="space-y-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5">
            <div className="flex items-start justify-between">
              <div className="space-y-1.5">
                <Skeleton className="h-4 w-44" />
                <Skeleton className="h-3 w-28" rounded="sm" />
              </div>
              <Skeleton className="h-5 w-16" rounded="full" />
            </div>
            <Skeleton className="h-2 w-full" rounded="full" />
            <div className="flex justify-between">
              <Skeleton className="h-3 w-24" rounded="sm" />
              <Skeleton className="h-3 w-20" rounded="sm" />
            </div>
          </div>
        ))}
      </div>
    </SkeletonScreen>
  );
}

/** Mirrors projects/[id]/plans/[planId]: tc-fullbleed header + tabs + progress + 6 StatTiles + run cards. */
export function PlanDetailSkeleton() {
  return (
    <SkeletonScreen variant="fullbleed" label="Loading plan…">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-2">
          <Skeleton className="h-6 w-64" />
          <Skeleton className="h-3.5 w-80" rounded="sm" />
        </div>
        <div className="flex gap-2">
          <Skeleton className="h-8 w-24" />
          <Skeleton className="h-8 w-28" />
        </div>
      </div>
      <div className="flex-1 space-y-4 overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5">
        <SkeletonTabs count={2} />
        <SkeletonKpiStrip count={6} compact />
        <Skeleton className="h-3 w-full" rounded="full" />
        <div className="space-y-3 pt-2">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-20 w-full rounded-xl" />
          ))}
        </div>
      </div>
    </SkeletonScreen>
  );
}

/** Mirrors projects/[id]/cycles: 4 KPI StatTiles + filter pills + run card list. */
export function CyclesListSkeleton() {
  return (
    <SkeletonScreen label="Loading runs…">
      <SkeletonPageHeader actions={1} />
      <SkeletonKpiStrip count={4} className="mb-4" />
      <SkeletonToolbar filters={2} rightControls={0} className="mb-4" />
      <div className="grid gap-3">
        {Array.from({ length: 5 }).map((_, i) => (
          <div key={i} className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4">
            <div className="space-y-2">
              <div className="flex items-center gap-2">
                <Skeleton className="h-4 w-48" />
                <Skeleton className="h-5 w-20" rounded="full" />
              </div>
              <Skeleton className="h-3 w-64" rounded="sm" />
            </div>
            <Skeleton className="h-2.5 w-44" rounded="full" />
          </div>
        ))}
      </div>
    </SkeletonScreen>
  );
}

/** Inline table skeleton for projects/[id]/cycles/schedule Existing Schedules card. */
export function CycleScheduleSkeleton() {
  return <SkeletonTableCard columns={6} rows={4} />;
}

/** Mirrors projects/[id]/cycles/[cycleId]: tc-fullbleed run header + 6 StatPills + 7-col execution table. */
export function CycleDetailSkeleton() {
  return (
    <SkeletonScreen variant="fullbleed" label="Loading test run…">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-2">
          <div className="flex items-center gap-2">
            <Skeleton className="h-6 w-60" />
            <Skeleton className="h-5 w-20" rounded="full" />
          </div>
          <Skeleton className="h-3.5 w-72" rounded="sm" />
        </div>
        <div className="flex gap-2">
          <Skeleton className="h-8 w-28" />
          <Skeleton className="h-8 w-28" />
        </div>
      </div>
      <div className="flex min-h-0 flex-1 flex-col space-y-4 overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4">
        <SkeletonKpiStrip count={6} compact />
        <SkeletonToolbar filters={3} rightControls={2} />
        <SkeletonTableCard columns={7} rows={7} className="flex-1" />
      </div>
    </SkeletonScreen>
  );
}

/** Mirrors projects/[id]/cycles/[cycleId]/execute/[executionId]: breadcrumb header + details card + form. */
export function CycleExecuteSkeleton() {
  return (
    <SkeletonScreen variant="screen" label="Loading execution…">
      <header className="border-b border-[var(--border)] bg-[var(--surface)] px-6 py-3">
        <Skeleton className="h-4 w-56" />
      </header>
      <main className="w-full space-y-5 px-6 py-8">
        <div className="flex items-center gap-3">
          <Skeleton className="h-6 w-72" />
          <Skeleton className="h-5 w-20" rounded="full" />
        </div>
        <div className="space-y-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5">
          <Skeleton className="h-4 w-36" />
          <Skeleton className="h-4 w-full" rounded="sm" />
          <Skeleton className="h-4 w-5/6" rounded="sm" />
          <Skeleton className="h-24 w-full" />
        </div>
        <div className="space-y-4 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5">
          <Skeleton className="h-9 w-80" />
          <Skeleton className="h-24 w-full" />
          <div className="flex gap-2">
            <Skeleton className="h-9 w-28" />
            <Skeleton className="h-9 w-24" />
          </div>
        </div>
      </main>
    </SkeletonScreen>
  );
}

/** Mirrors projects/[id]/bugs: header + filterBar + 4-col Kanban board. */
export function BugsListSkeleton() {
  return (
    <SkeletonScreen label="Loading bugs…">
      <SkeletonPageHeader actions={2} />
      <SkeletonToolbar filters={4} rightControls={1} className="mb-5" />
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {Array.from({ length: 4 }).map((_, col) => (
          <div key={col} className="space-y-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3">
            <div className="flex items-center justify-between px-1">
              <Skeleton className="h-4 w-24" />
              <Skeleton className="h-5 w-7" rounded="full" />
            </div>
            {Array.from({ length: 3 }).map((_, card) => (
              <div key={card} className="space-y-2 rounded-lg border border-[var(--border)] bg-[var(--background)] p-3">
                <Skeleton className="h-3 w-16" rounded="sm" />
                <Skeleton className="h-4 w-full" rounded="sm" />
                <div className="flex gap-1.5 pt-1">
                  <Skeleton className="h-5 w-14" rounded="full" />
                  <Skeleton className="h-5 w-12" rounded="full" />
                </div>
              </div>
            ))}
          </div>
        ))}
      </div>
    </SkeletonScreen>
  );
}

/** Mirrors projects/[id]/bugs/[bugId]: breadcrumb header + title/badge + details card + discussion. */
export function BugDetailSkeleton() {
  return (
    <SkeletonScreen variant="screen" label="Loading bug…">
      <header className="border-b border-[var(--border)] bg-[var(--surface)] px-6 py-3">
        <Skeleton className="h-4 w-48" />
      </header>
      <main className="w-full space-y-5 px-6 py-8">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-2">
            <Skeleton className="h-3.5 w-20" rounded="sm" />
            <div className="flex items-center gap-3">
              <Skeleton className="h-6 w-80" />
              <Skeleton className="h-5 w-20" rounded="full" />
            </div>
          </div>
          <div className="flex gap-2">
            <Skeleton className="h-8 w-20" />
            <Skeleton className="h-8 w-20" />
          </div>
        </div>
        <div className="space-y-4 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-6">
          <Skeleton className="h-4 w-full" rounded="sm" />
          <Skeleton className="h-4 w-5/6" rounded="sm" />
          <Skeleton className="h-32 w-full" />
        </div>
        <div className="space-y-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5">
          <SkeletonTabs count={2} />
          <Skeleton className="h-20 w-full" />
        </div>
      </main>
    </SkeletonScreen>
  );
}

/** Mirrors projects/[id]/reports: tc-fullbleed + 4 KPI chips + left ReportsNav + right charts/tables. */
export function ReportsPageSkeleton() {
  return (
    <SkeletonScreen variant="fullbleed" label="Loading reports…">
      <SkeletonPageHeader breadcrumbs={false} actions={1} className="mb-3" />
      <SkeletonKpiStrip count={4} compact className="mb-4" />
      <div className="flex min-h-0 flex-1 overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--surface)]">
        <aside className="hidden w-[220px] shrink-0 space-y-2 border-r border-[var(--border)] p-3 md:block">
          {Array.from({ length: 8 }).map((_, i) => (
            <Skeleton key={i} className="h-8 w-full" />
          ))}
        </aside>
        <div className="flex-1 space-y-4 p-5">
          <div className="grid gap-4 lg:grid-cols-2">
            <SkeletonChartCard />
            <SkeletonChartCard />
          </div>
          <SkeletonTableCard columns={5} rows={4} />
        </div>
      </div>
    </SkeletonScreen>
  );
}
