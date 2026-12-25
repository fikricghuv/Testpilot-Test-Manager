import type { HTMLAttributes, ReactNode } from "react";
import { cx } from "@/components/ui/cx";

export interface MarkerProps extends HTMLAttributes<HTMLSpanElement> {
  icon?: ReactNode;
  tone?: "default" | "success" | "warning" | "info" | "destructive";
}

const TONE_CLASSES = {
  default: "text-[var(--muted-foreground)]",
  success: "text-[var(--status-pass-text)]",
  warning: "text-[var(--status-blocked-text)]",
  info: "text-[var(--status-notrun-text)]",
  destructive: "text-[var(--status-fail-text)]",
} as const;

export function Marker({
  icon,
  tone = "default",
  className,
  children,
  ...props
}: MarkerProps) {
  return (
    <span
      data-slot="marker"
      className={cx(
        "inline-flex items-center gap-1.5 text-[11px] font-medium leading-4 tracking-[0.02em]",
        TONE_CLASSES[tone],
        className,
      )}
      {...props}
    >
      {icon ? (
        <span className="inline-flex shrink-0 items-center" aria-hidden="true">
          {icon}
        </span>
      ) : (
        <span aria-hidden="true" className="h-1.5 w-1.5 shrink-0 rounded-full bg-current" />
      )}
      <span>{children}</span>
    </span>
  );
}
