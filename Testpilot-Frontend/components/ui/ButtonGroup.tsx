import type { HTMLAttributes } from "react";
import { cx } from "@/components/ui/cx";

export interface ButtonGroupProps extends HTMLAttributes<HTMLDivElement> {
  orientation?: "horizontal" | "vertical";
}

/**
 * Joins related buttons or fields into one continuous tactile control (Vega ButtonGroup).
 */
export function ButtonGroup({
  orientation = "horizontal",
  className,
  ...props
}: ButtonGroupProps) {
  return (
    <div
      role="group"
      data-slot="button-group"
      data-orientation={orientation}
      className={cx(
        "shadow-button inline-flex overflow-hidden rounded-[6px] bg-[var(--secondary)]",
        orientation === "horizontal"
          ? "flex-row divide-x-[0.5px] divide-[var(--border)] [&>*]:rounded-none [&>*]:shadow-none"
          : "flex-col divide-y-[0.5px] divide-[var(--border)] [&>*]:rounded-none [&>*]:shadow-none",
        className,
      )}
      {...props}
    />
  );
}

export function ButtonGroupSeparator({
  orientation = "vertical",
  className,
  ...props
}: HTMLAttributes<HTMLDivElement> & { orientation?: "horizontal" | "vertical" }) {
  return (
    <div
      role="separator"
      aria-orientation={orientation}
      data-slot="button-group-separator"
      className={cx(
        "shrink-0 bg-[var(--border)]",
        orientation === "vertical" ? "w-[0.5px] self-stretch" : "h-[0.5px] w-full",
        className,
      )}
      {...props}
    />
  );
}

export function ButtonGroupText({ className, ...props }: HTMLAttributes<HTMLSpanElement>) {
  return (
    <span
      data-slot="button-group-text"
      className={cx(
        "inline-flex items-center gap-1.5 bg-[var(--muted-surface)] px-2.5 text-[12px] font-medium text-[var(--muted-foreground)]",
        className,
      )}
      {...props}
    />
  );
}
