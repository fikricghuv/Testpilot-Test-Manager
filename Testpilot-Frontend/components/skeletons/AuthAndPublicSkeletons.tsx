import {
  Skeleton,
  SkeletonChartCard,
  SkeletonKpiStrip,
  SkeletonScreen,
  SkeletonTableCard,
} from "@/components/ui/Skeleton";

/** Mirrors AuthSplitShell centered auth forms (login, complete-profile, reset-password). */
export function AuthFormSkeleton({
  fields = 2,
  showModeToggle = false,
  label = "Loading…",
}: {
  fields?: number;
  showModeToggle?: boolean;
  label?: string;
}) {
  return (
    <SkeletonScreen variant="screen" label={label} className="grid min-h-screen lg:grid-cols-2">
      <div className="hidden border-r border-[var(--border)] bg-[var(--surface)] p-10 lg:flex lg:flex-col lg:justify-between">
        <Skeleton className="h-7 w-32" />
        <div className="space-y-3">
          <Skeleton className="h-7 w-72" />
          <Skeleton className="h-4 w-80" rounded="sm" />
        </div>
        <Skeleton className="h-3 w-48" rounded="sm" />
      </div>
      <div className="flex items-center justify-center p-6 sm:p-10">
        <div className="w-full max-w-[380px] space-y-5">
          <div className="space-y-2">
            <Skeleton className="h-6 w-44" />
            <Skeleton className="h-3.5 w-64" rounded="sm" />
          </div>
          {showModeToggle && <Skeleton className="h-9 w-full" />}
          <div className="space-y-4">
            {Array.from({ length: fields }).map((_, i) => (
              <div key={i} className="space-y-2">
                <Skeleton className="h-3.5 w-24" rounded="sm" />
                <Skeleton className="h-10 w-full" />
              </div>
            ))}
          </div>
          <Skeleton className="h-10 w-full" />
        </div>
      </div>
    </SkeletonScreen>
  );
}

/** Mirrors verify-otp centered OTP boxes inside AuthSplitShell. */
export function AuthOtpSkeleton({ label = "Loading verification…" }: { label?: string }) {
  return (
    <SkeletonScreen variant="screen" label={label} className="grid min-h-screen lg:grid-cols-2">
      <div className="hidden border-r border-[var(--border)] bg-[var(--surface)] p-10 lg:flex lg:flex-col lg:justify-between">
        <Skeleton className="h-7 w-32" />
        <Skeleton className="h-6 w-64" />
        <Skeleton className="h-3 w-40" rounded="sm" />
      </div>
      <div className="flex items-center justify-center p-6 sm:p-10">
        <div className="flex w-full max-w-[380px] flex-col items-center space-y-5 text-center">
          <Skeleton className="h-14 w-14" rounded="full" />
          <Skeleton className="h-5 w-36" />
          <Skeleton className="h-4 w-52" rounded="sm" />
          <div className="flex gap-2">
            {Array.from({ length: 6 }).map((_, i) => (
              <Skeleton key={i} className="h-12 w-10" />
            ))}
          </div>
          <Skeleton className="h-10 w-full" />
        </div>
      </div>
    </SkeletonScreen>
  );
}

/** Mirrors centered max-w-md wizards (onboarding, setup). */
export function WizardSkeleton({ steps = 3, label = "Loading…" }: { steps?: number; label?: string }) {
  return (
    <SkeletonScreen variant="screen" label={label} className="flex min-h-screen items-center justify-center p-6">
      <div className="w-full max-w-md space-y-6">
        <Skeleton className="mx-auto h-7 w-32" />
        <div className="grid gap-2" style={{ gridTemplateColumns: `repeat(${steps}, minmax(0, 1fr))` }}>
          {Array.from({ length: steps }).map((_, i) => (
            <Skeleton key={i} className="h-1.5 w-full" rounded="full" />
          ))}
        </div>
        <div className="space-y-4 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-6">
          <Skeleton className="h-5 w-44" />
          <Skeleton className="h-3.5 w-64" rounded="sm" />
          <div className="space-y-3 pt-2">
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
          </div>
          <Skeleton className="h-10 w-full" />
        </div>
      </div>
    </SkeletonScreen>
  );
}

/** Mirrors invite/[token] centered invitation card. */
export function InviteCardSkeleton({ label = "Loading invitation…" }: { label?: string }) {
  return (
    <SkeletonScreen variant="screen" label={label} className="flex min-h-screen flex-col items-center justify-center gap-6 p-6">
      <Skeleton className="h-7 w-32" />
      <div className="w-full max-w-md space-y-4 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-8">
        <Skeleton className="h-5 w-48" />
        <Skeleton className="h-4 w-full" rounded="sm" />
        <div className="space-y-2 rounded-lg border border-[var(--border)] bg-[var(--surface-secondary)]/40 p-4">
          <Skeleton className="h-3.5 w-40" rounded="sm" />
          <Skeleton className="h-3.5 w-52" rounded="sm" />
        </div>
        <div className="flex gap-2 pt-2">
          <Skeleton className="h-9 flex-1" />
          <Skeleton className="h-9 flex-1" />
        </div>
      </div>
    </SkeletonScreen>
  );
}

/** Mirrors integrations/callback OAuth landing. */
export function OAuthCallbackSkeleton({ label = "Completing connection…" }: { label?: string }) {
  return (
    <SkeletonScreen variant="screen" label={label} className="flex min-h-screen items-center justify-center p-6">
      <div className="flex w-full max-w-sm flex-col items-center space-y-4 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-6 text-center">
        <Skeleton className="h-10 w-10" rounded="full" />
        <Skeleton className="h-5 w-44" />
        <Skeleton className="h-3.5 w-56" rounded="sm" />
      </div>
    </SkeletonScreen>
  );
}

/** Mirrors share/[token] standalone public test run report. */
export function SharedRunSkeleton({ label = "Loading shared test run…" }: { label?: string }) {
  return (
    <SkeletonScreen variant="screen" label={label} className="min-h-screen">
      <header className="border-b border-[var(--border)] bg-[var(--surface)] px-6 py-3.5">
        <div className="mx-auto flex max-w-7xl items-center justify-between">
          <Skeleton className="h-6 w-32" />
          <Skeleton className="h-6 w-24" rounded="full" />
        </div>
      </header>
      <main className="mx-auto max-w-7xl space-y-6 px-6 py-8">
        <div className="space-y-2">
          <div className="flex items-center gap-3">
            <Skeleton className="h-7 w-72" />
            <Skeleton className="h-6 w-20" rounded="full" />
          </div>
          <Skeleton className="h-3.5 w-80" rounded="sm" />
        </div>
        <div className="grid gap-4 lg:grid-cols-3">
          <SkeletonKpiStrip count={6} colsClass="grid-cols-2 sm:grid-cols-3 lg:col-span-2" />
          <SkeletonChartCard heightClass="h-44" />
        </div>
        <SkeletonTableCard columns={5} rows={6} />
      </main>
    </SkeletonScreen>
  );
}
