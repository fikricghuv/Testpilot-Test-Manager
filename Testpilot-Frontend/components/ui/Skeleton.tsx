import type { HTMLAttributes, ReactNode } from "react";
import { cx } from "@/components/ui/cx";

export interface SkeletonProps extends HTMLAttributes<HTMLDivElement> {
  rounded?: "sm" | "md" | "lg" | "full";
}

const ROUNDED_MAP = {
  sm: "rounded-[4px]",
  md: "rounded-[6px]",
  lg: "rounded-[10px]",
  full: "rounded-full",
} as const;

/**
 * Quiet, flat skeleton block using the app's surface/border tokens and `animate-tp-pulse`
 * (automatically disabled under `prefers-reduced-motion`).
 */
export function Skeleton({ className, rounded = "md", ...props }: SkeletonProps) {
  return (
    <div
      aria-hidden="true"
      className={cx(
        "animate-tp-pulse bg-[var(--surface-secondary)]",
        ROUNDED_MAP[rounded],
        className
      )}
      {...props}
    />
  );
}

export function SkeletonScreen({
  label = "Loading…",
  variant = "content",
  className,
  children,
}: {
  label?: string;
  variant?: "content" | "screen" | "inline" | "fullbleed";
  className?: string;
  children: ReactNode;
}) {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label={label}
      className={cx(
        "animate-skeleton-enter",
        variant === "screen" && "min-h-screen w-full",
        variant === "content" && "w-full",
        variant === "fullbleed" && "tc-fullbleed flex flex-col pb-4 pr-4 pt-4",
        className
      )}
      style={variant === "fullbleed" ? { height: "calc(100vh - 4rem)" } : undefined}
    >
      <span className="sr-only">{label}</span>
      {children}
    </div>
  );
}

export function SkeletonPageHeader({
  breadcrumbs = false,
  subtitle = true,
  actions = 1,
  className,
}: {
  breadcrumbs?: boolean;
  subtitle?: boolean;
  actions?: number;
  className?: string;
}) {
  return (
    <div className={cx("mb-6 flex flex-wrap items-start justify-between gap-4", className)}>
      <div className="space-y-2">
        {breadcrumbs && (
          <div className="flex items-center gap-1.5">
            <Skeleton className="h-3 w-16" rounded="sm" />
            <Skeleton className="h-3 w-2" rounded="sm" />
            <Skeleton className="h-3 w-24" rounded="sm" />
          </div>
        )}
        <Skeleton className="h-6 w-52" />
        {subtitle && <Skeleton className="h-3.5 w-72 max-w-full" rounded="sm" />}
      </div>
      {actions > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          {Array.from({ length: actions }).map((_, i) => (
            <Skeleton key={i} className="h-8 w-28" />
          ))}
        </div>
      )}
    </div>
  );
}

export function SkeletonKpiStrip({
  count = 4,
  colsClass,
  compact = false,
  className,
}: {
  count?: number;
  colsClass?: string;
  compact?: boolean;
  className?: string;
}) {
  const defaultCols =
    count === 2
      ? "grid-cols-1 sm:grid-cols-2"
      : count === 3
        ? "grid-cols-1 sm:grid-cols-3"
        : count === 5
          ? "grid-cols-2 sm:grid-cols-3 lg:grid-cols-5"
          : count === 6
            ? "grid-cols-2 sm:grid-cols-3 lg:grid-cols-6"
            : "grid-cols-2 sm:grid-cols-4";

  return (
    <div className={cx("grid gap-3", colsClass ?? defaultCols, className)}>
      {Array.from({ length: count }).map((_, i) => (
        <div
          key={i}
          className={cx(
            "rounded-xl border border-[var(--border)] bg-[var(--surface)]",
            compact ? "px-3.5 py-2.5" : "px-4 py-3.5"
          )}
        >
          <Skeleton className="h-3 w-20" rounded="sm" />
          <Skeleton className={cx("mt-2", compact ? "h-5 w-14" : "h-6 w-16")} />
        </div>
      ))}
    </div>
  );
}

export function SkeletonTabs({ count = 3, className }: { count?: number; className?: string }) {
  return (
    <div className={cx("flex items-center gap-2 border-b border-[var(--border)] pb-2.5", className)}>
      {Array.from({ length: count }).map((_, i) => (
        <Skeleton key={i} className={cx("h-7", i === 0 ? "w-28" : "w-24")} />
      ))}
    </div>
  );
}

export function SkeletonToolbar({
  filters = 2,
  rightControls = 1,
  className,
}: {
  filters?: number;
  rightControls?: number;
  className?: string;
}) {
  return (
    <div className={cx("flex flex-wrap items-center justify-between gap-2", className)}>
      <div className="flex flex-wrap items-center gap-2">
        <Skeleton className="h-8 w-56" />
        {Array.from({ length: filters }).map((_, i) => (
          <Skeleton key={i} className="h-8 w-28" />
        ))}
      </div>
      {rightControls > 0 && (
        <div className="flex items-center gap-2">
          {Array.from({ length: rightControls }).map((_, i) => (
            <Skeleton key={i} className="h-8 w-24" />
          ))}
        </div>
      )}
    </div>
  );
}

export function SkeletonTableCard({
  columns = 6,
  rows = 6,
  className,
}: {
  columns?: number;
  rows?: number;
  className?: string;
}) {
  const widths = ["w-2/5", "w-3/5", "w-1/2", "w-4/5", "w-1/3", "w-2/3"];
  return (
    <div className={cx("overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--surface)]", className)}>
      <div
        className="grid gap-3 border-b border-[var(--border)] bg-[var(--surface-secondary)]/50 px-4 py-2.5"
        style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}
      >
        {Array.from({ length: columns }).map((_, c) => (
          <Skeleton key={c} className="h-3 w-16" rounded="sm" />
        ))}
      </div>
      <div className="divide-y divide-[var(--border)]">
        {Array.from({ length: rows }).map((_, r) => (
          <div
            key={r}
            className="grid items-center gap-3 px-4 py-3"
            style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}
          >
            {Array.from({ length: columns }).map((_, c) => (
              <Skeleton
                key={c}
                className={cx("h-3.5", widths[(r + c) % widths.length])}
                rounded="sm"
              />
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

export function SkeletonChartCard({
  heightClass = "h-48",
  className,
}: {
  heightClass?: string;
  className?: string;
}) {
  return (
    <div className={cx("rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4", className)}>
      <div className="mb-4 flex items-center justify-between gap-2">
        <Skeleton className="h-4 w-36" />
        <Skeleton className="h-3 w-20" rounded="sm" />
      </div>
      <Skeleton className={cx("w-full", heightClass)} rounded="lg" />
    </div>
  );
}
