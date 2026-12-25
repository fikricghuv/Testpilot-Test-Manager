"use client";

import type { HTMLAttributes, ReactNode } from "react";
import { motion } from "motion/react";
import { cx } from "@/components/ui/cx";
import { EASE_OUT } from "@/lib/motion";

export interface ProgressProps extends HTMLAttributes<HTMLDivElement> {
  value: number;
  max?: number;
  label?: ReactNode;
  showValue?: boolean;
  size?: "sm" | "md";
  variant?: "default" | "success" | "warning" | "destructive";
}

const BAR_COLORS = {
  default: "bg-[var(--primary)]",
  success: "bg-[var(--status-pass-dot)]",
  warning: "bg-[var(--status-blocked-dot)]",
  destructive: "bg-[var(--status-fail-dot)]",
} as const;

export function Progress({
  value,
  max = 100,
  label,
  showValue = false,
  size = "sm",
  variant = "default",
  className,
  ...props
}: ProgressProps) {
  const pct = max > 0 ? Math.min(100, Math.max(0, (value / max) * 100)) : 0;

  return (
    <div data-slot="progress" className={cx("space-y-1.5", className)} {...props}>
      {(label || showValue) && (
        <div className="flex items-baseline justify-between gap-2 text-[12px] font-medium">
          {label ? <span className="text-[var(--foreground)]">{label}</span> : <span />}
          {showValue && (
            <span className="font-mono text-[11px] tabular-nums text-[var(--muted-foreground)]">
              {Math.round(pct)}%
            </span>
          )}
        </div>
      )}
      <div
        role="progressbar"
        aria-valuenow={Math.round(pct)}
        aria-valuemin={0}
        aria-valuemax={100}
        className={cx(
          "w-full overflow-hidden rounded-full bg-[var(--muted-surface)]",
          size === "sm" ? "h-1.5" : "h-2.5",
        )}
      >
        <motion.div
          initial={false}
          animate={{ width: `${pct}%` }}
          transition={{ duration: 0.32, ease: EASE_OUT }}
          className={cx("h-full rounded-full", BAR_COLORS[variant])}
        />
      </div>
    </div>
  );
}
