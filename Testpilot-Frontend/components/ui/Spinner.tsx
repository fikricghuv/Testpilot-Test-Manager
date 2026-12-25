import type { HTMLAttributes } from "react";
import { cx } from "@/components/ui/cx";

export interface SpinnerProps extends HTMLAttributes<HTMLSpanElement> {
  size?: "xs" | "sm" | "md" | "lg";
  label?: string;
}

const SIZE_CLASSES = {
  xs: "h-3 w-3 border-[1.5px]",
  sm: "h-4 w-4 border-[1.75px]",
  md: "h-5 w-5 border-2",
  lg: "h-6 w-6 border-2",
} as const;

export function Spinner({
  size = "sm",
  label = "Loading…",
  className,
  ...props
}: SpinnerProps) {
  return (
    <span
      role="status"
      aria-label={label}
      data-slot="spinner"
      className={cx("inline-flex items-center justify-center", className)}
      {...props}
    >
      <span
        aria-hidden="true"
        className={cx(
          "animate-spin rounded-full border-[var(--border)] border-t-current",
          SIZE_CLASSES[size],
        )}
      />
      <span className="sr-only">{label}</span>
    </span>
  );
}
