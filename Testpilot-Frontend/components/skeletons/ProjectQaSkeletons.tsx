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

/** Mirrors projects/[id]/agents: 2-col Active agents + 2-col Planned cards. */
export function AgentsHubSkeleton() {
  return (
    <SkeletonScreen label="Loading agents…">
      <SkeletonPageHeader actions={0} />
      <div className="space-y-6">
        <div className="grid gap-4 md:grid-cols-2">
          {Array.from({ length: 2 }).map((_, i) => (
            <div key={i} className="space-y-4 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5">
              <div className="flex items-center gap-3">
                <Skeleton className="h-10 w-10" rounded="lg" />
                <div className="space-y-1.5">
                  <Skeleton className="h-4 w-32" />
                  <Skeleton className="h-3 w-48" rounded="sm" />
                </div>
              </div>
              <Skeleton className="h-12 w-full" rounded="lg" />
              <div className="grid grid-cols-3 gap-2">
                <Skeleton className="h-10 w-full" />
                <Skeleton className="h-10 w-full" />
                <Skeleton className="h-10 w-full" />
              </div>
            </div>
          ))}
        </div>
        <div className="grid gap-4 md:grid-cols-2">
          <Skeleton className="h-24 w-full rounded-xl" />
          <Skeleton className="h-24 w-full rounded-xl" />
        </div>
      </div>
    </SkeletonScreen>
  );
}

/** Inline split-pane skeleton for projects/[id]/agents/asistenqa inside tc-fullbleed container. */
export function AsistenQaChatSkeleton() {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label="Loading Asisten QA…"
      className="flex min-h-0 flex-1 overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--surface)]"
    >
      <aside className="hidden w-[260px] shrink-0 flex-col border-r border-[var(--border)] p-3 md:flex">
        <Skeleton className="mb-3 h-8 w-full" />
        <div className="space-y-2">
          {Array.from({ length: 6 }).map((_, i) => (
            <Skeleton key={i} className="h-9 w-full" />
          ))}
        </div>
      </aside>
      <div className="flex min-w-0 flex-1 flex-col justify-between p-5">
        <div className="space-y-4">
          <Skeleton className="h-5 w-44" />
          <div className="space-y-3 pt-4">
            <Skeleton className="h-14 w-3/4 rounded-xl" />
            <Skeleton className="ml-auto h-12 w-1/2 rounded-xl" />
            <Skeleton className="h-20 w-4/5 rounded-xl" />
          </div>
        </div>
        <Skeleton className="h-20 w-full rounded-xl" />
      </div>
    </div>
  );
}

/** Mirrors projects/[id]/agents/asistenqa/settings: max-w-3xl stacked cards. */
export function AsistenQaSettingsSkeleton() {
  return (
    <SkeletonScreen label="Loading Asisten QA settings…">
      <div className="max-w-3xl space-y-6">
        <div className="space-y-4 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5">
          <Skeleton className="h-4 w-32" />
          <div className="grid gap-3 sm:grid-cols-2">
            <Skeleton className="h-16 w-full" />
            <Skeleton className="h-16 w-full" />
          </div>
        </div>
        <div className="space-y-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5">
          <Skeleton className="h-4 w-28" />
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-10 w-full" />
          ))}
        </div>
        <div className="grid gap-3 sm:grid-cols-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-16 w-full rounded-xl" />
          ))}
        </div>
      </div>
    </SkeletonScreen>
  );
}

/** Mirrors projects/[id]/agents/tasks: 3 tabs + filter bar + 5-col task list. */
export function AgentTasksListSkeleton() {
  return (
    <SkeletonScreen label="Loading tasks…">
      <SkeletonTabs count={3} className="mb-4" />
      <SkeletonToolbar filters={2} rightControls={1} className="mb-4" />
      <SkeletonTableCard columns={5} rows={6} />
    </SkeletonScreen>
  );
}

/** Mirrors projects/[id]/agents/tasks/[taskId]: summary card + 4 tabs + 9-col draft table. */
export function AgentTaskDetailSkeleton() {
  return (
    <SkeletonScreen label="Loading task…">
      <div className="space-y-5">
        <div className="space-y-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5">
          <div className="flex items-center gap-2">
            <Skeleton className="h-5 w-20" rounded="full" />
            <Skeleton className="h-5 w-64" />
          </div>
          <Skeleton className="h-4 w-full" rounded="sm" />
          <Skeleton className="h-4 w-2/3" rounded="sm" />
        </div>
        <SkeletonTabs count={4} />
        <SkeletonTableCard columns={6} rows={5} />
      </div>
    </SkeletonScreen>
  );
}

/** Mirrors projects/[id]/ai-eval: header + 3 tabs + 7-col runs table. */
export function ProjectAiEvalSkeleton() {
  return (
    <SkeletonScreen label="Loading AI evaluation workspace…">
      <SkeletonPageHeader actions={3} />
      <SkeletonTabs count={3} className="mb-4" />
      <SkeletonTableCard columns={7} rows={6} />
    </SkeletonScreen>
  );
}

/** Mirrors projects/[id]/data-validation: header + search/mode pills + 7-col suites table. */
export function DataValidationListSkeleton() {
  return (
    <SkeletonScreen label="Loading Data Validation suites…">
      <SkeletonPageHeader actions={1} />
      <SkeletonToolbar filters={2} rightControls={0} className="mb-4" />
      <SkeletonTableCard columns={7} rows={6} />
    </SkeletonScreen>
  );
}

/** Mirrors projects/[id]/data-validation/[suiteId]: header + 2 tabs + selector bar + diff result. */
export function DataValidationSuiteSkeleton() {
  return (
    <SkeletonScreen label="Loading Validation Suite…">
      <SkeletonPageHeader actions={2} />
      <SkeletonTabs count={2} className="mb-4" />
      <Skeleton className="mb-4 h-14 w-full rounded-xl" />
      <SkeletonTableCard columns={6} rows={6} />
    </SkeletonScreen>
  );
}

/** Mirrors projects/[id]/document-checklist: header + readiness banner + 4 KPI tiles + 9-col table. */
export function DocumentChecklistSkeleton() {
  return (
    <SkeletonScreen label="Loading document checklist…">
      <SkeletonPageHeader actions={3} />
      <div className="space-y-4">
        <Skeleton className="h-14 w-full rounded-xl" />
        <SkeletonKpiStrip count={4} />
        <SkeletonToolbar filters={2} rightControls={0} />
        <SkeletonTableCard columns={7} rows={6} />
      </div>
    </SkeletonScreen>
  );
}

/** Mirrors projects/[id]/knowledge-base: tc-fullbleed 4 KPI tiles + w-[260px] folder tree + items table. */
export function KnowledgeBaseSkeleton() {
  return (
    <SkeletonScreen variant="fullbleed" label="Loading knowledge base…">
      <SkeletonKpiStrip count={4} compact className="mb-4" />
      <div className="flex min-h-0 flex-1 overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--surface)]">
        <aside className="hidden w-[260px] shrink-0 space-y-2 border-r border-[var(--border)] p-3 md:block">
          {Array.from({ length: 7 }).map((_, i) => (
            <Skeleton key={i} className="h-8 w-full" />
          ))}
        </aside>
        <div className="flex-1 space-y-4 p-4">
          <SkeletonToolbar filters={2} rightControls={1} />
          <SkeletonTableCard columns={6} rows={7} />
        </div>
      </div>
    </SkeletonScreen>
  );
}

/** Mirrors projects/[id]/knowledge-base/documents/[documentId]: max-w-4xl editor + comments. */
export function KnowledgeDocumentSkeleton() {
  return (
    <SkeletonScreen variant="screen" label="Loading document…">
      <div className="mx-auto max-w-4xl space-y-5 px-6 py-8">
        <Skeleton className="h-4 w-48" />
        <div className="flex items-center justify-between gap-4">
          <Skeleton className="h-8 w-80" />
          <Skeleton className="h-8 w-28" />
        </div>
        <div className="space-y-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-6">
          <Skeleton className="h-4 w-full" rounded="sm" />
          <Skeleton className="h-4 w-5/6" rounded="sm" />
          <Skeleton className="h-4 w-4/5" rounded="sm" />
          <Skeleton className="h-48 w-full" />
        </div>
        <Skeleton className="h-28 w-full rounded-xl" />
      </div>
    </SkeletonScreen>
  );
}

/** Mirrors projects/[id]/performance: header + 8-col scenarios table. */
export function PerformanceListSkeleton() {
  return (
    <SkeletonScreen label="Loading performance tests…">
      <SkeletonPageHeader actions={2} />
      <SkeletonTableCard columns={8} rows={6} />
    </SkeletonScreen>
  );
}

/** Mirrors projects/[id]/performance/[testId]: header + 2 tabs + 6 KPI strip + 2 charts + 3 cards. */
export function PerformanceDetailSkeleton() {
  return (
    <SkeletonScreen label="Loading performance scenario…">
      <SkeletonPageHeader actions={3} />
      <SkeletonTabs count={2} className="mb-4" />
      <SkeletonKpiStrip count={6} compact className="mb-4" />
      <div className="mb-4 grid gap-4 lg:grid-cols-2">
        <SkeletonChartCard />
        <SkeletonChartCard />
      </div>
      <div className="grid gap-4 lg:grid-cols-12">
        <Skeleton className="h-40 rounded-xl lg:col-span-5" />
        <Skeleton className="h-40 rounded-xl lg:col-span-4" />
        <Skeleton className="h-40 rounded-xl lg:col-span-3" />
      </div>
    </SkeletonScreen>
  );
}

/** Mirrors projects/[id]/qa-assessment: multi-section md:grid-cols-2 form + signature panel. */
export function QaAssessmentSkeleton() {
  return (
    <SkeletonScreen label="Memuat form QA Assessment…">
      <SkeletonPageHeader actions={2} />
      <div className="space-y-5">
        <div className="space-y-4 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-6">
          <div className="grid gap-4 md:grid-cols-2">
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
          </div>
          <Skeleton className="h-12 w-full" />
          <Skeleton className="h-24 w-full" />
        </div>
        <Skeleton className="h-36 w-full rounded-xl" />
      </div>
    </SkeletonScreen>
  );
}

/** Mirrors projects/[id]/release-readiness: progress strip + 3-col info + checklist table + 2-col notes. */
export function ReleaseReadinessSkeleton() {
  return (
    <SkeletonScreen label="Loading release readiness…">
      <SkeletonPageHeader actions={2} />
      <div className="space-y-5">
        <Skeleton className="h-16 w-full rounded-xl" />
        <div className="grid gap-4 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5 lg:grid-cols-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <Skeleton key={i} className="h-10 w-full" />
          ))}
        </div>
        <SkeletonTableCard columns={7} rows={5} />
        <div className="grid gap-4 lg:grid-cols-2">
          <Skeleton className="h-32 w-full rounded-xl" />
          <Skeleton className="h-32 w-full rounded-xl" />
        </div>
      </div>
    </SkeletonScreen>
  );
}

/** Mirrors projects/[id]/settings/integrations/telegram: max-w-3xl connection card. */
export function TelegramSettingsSkeleton() {
  return (
    <SkeletonScreen label="Loading Telegram settings…">
      <div className="mx-auto max-w-3xl space-y-6">
        <SkeletonPageHeader actions={1} />
        <div className="space-y-4 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-6">
          <Skeleton className="h-5 w-44" />
          <Skeleton className="h-10 w-full" />
          <div className="grid gap-3 sm:grid-cols-3">
            <Skeleton className="h-10 w-full sm:col-span-2" />
            <Skeleton className="h-10 w-full" />
          </div>
          <div className="space-y-2 pt-2">
            {Array.from({ length: 4 }).map((_, i) => (
              <Skeleton key={i} className="h-6 w-64" />
            ))}
          </div>
        </div>
      </div>
    </SkeletonScreen>
  );
}
