import type { HTMLAttributes, ReactNode } from "react";
import { cx } from "@/components/ui/cx";

export interface ChartSeriesItem {
  key: string;
  label: string;
  color?: string;
}

const DEFAULT_CHART_VARS = [
  "var(--chart-1)",
  "var(--chart-2)",
  "var(--chart-3)",
  "var(--chart-4)",
  "var(--chart-5)",
] as const;

export interface ChartContainerProps extends Omit<HTMLAttributes<HTMLDivElement>, "title"> {
  title?: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
}

export function ChartContainer({
  title,
  description,
  action,
  className,
  children,
  ...props
}: ChartContainerProps) {
  return (
    <div
      data-slot="chart"
      className={cx("shadow-card rounded-[8px] bg-[var(--card)] p-4 text-[var(--card-foreground)]", className)}
      {...props}
    >
      {(title || description || action) && (
        <div className="mb-3.5 flex items-start justify-between gap-3">
          <div className="min-w-0 space-y-0.5">
            {title && <h3 className="text-[14px] font-medium leading-5 text-[var(--foreground)]">{title}</h3>}
            {description && (
              <p className="text-[12px] leading-4 text-pretty text-[var(--muted-foreground)]">{description}</p>
            )}
          </div>
          {action && <div className="shrink-0">{action}</div>}
        </div>
      )}
      {children}
    </div>
  );
}

export function ChartLegend({
  items,
  className,
}: {
  items: ChartSeriesItem[];
  className?: string;
}) {
  return (
    <div data-slot="chart-legend" className={cx("flex flex-wrap items-center gap-3 text-[11px] font-medium text-[var(--muted-foreground)]", className)}>
      {items.map((item, idx) => (
        <span key={item.key} className="inline-flex items-center gap-1.5">
          <span
            aria-hidden="true"
            className="h-2 w-2 shrink-0 rounded-[2px]"
            style={{ backgroundColor: item.color ?? DEFAULT_CHART_VARS[idx % DEFAULT_CHART_VARS.length] }}
          />
          <span>{item.label}</span>
        </span>
      ))}
    </div>
  );
}
