import type { HTMLAttributes } from "react";
import { cx } from "@/components/ui/cx";

// Generic UI tones (for non-test-execution use)
type StatusTone =
  | "neutral"
  | "brand"
  | "ai"
  | "success"
  | "warning"
  | "error"
  | "info"
  | "confidenceHigh"
  | "confidenceMedium"
  | "confidenceLow"
  // Test execution states (maps to the 8 semantic status tokens)
  | "pass"
  | "fail"
  | "blocked"
  | "skipped"
  | "inReview"
  | "draft"
  | "running"
  | "notRun"
  | "retest";

const toneMap: Record<StatusTone, { chip: string; dot: string }> = {
  neutral: {
    chip: "bg-[var(--muted-surface)] text-[var(--muted-foreground)]",
    dot: "bg-[var(--muted-foreground)]",
  },
  brand: {
    chip: "bg-[var(--brand-soft)] text-[var(--foreground)]",
    dot: "bg-[var(--primary)]",
  },
  ai: {
    chip: "bg-[var(--ai-soft)] text-[var(--foreground)]",
    dot: "bg-[var(--ai-primary)]",
  },
  success: {
    chip: "bg-[var(--success-soft)] text-[var(--success-foreground)]",
    dot: "bg-[var(--success)]",
  },
  warning: {
    chip: "bg-[var(--warning-soft)] text-[var(--warning-foreground)]",
    dot: "bg-[var(--warning)]",
  },
  error: {
    chip: "bg-[var(--error-soft)] text-[var(--error-foreground)]",
    dot: "bg-[var(--error)]",
  },
  info: {
    chip: "bg-[var(--info-soft)] text-[var(--info-foreground)]",
    dot: "bg-[var(--info)]",
  },
  confidenceHigh: {
    chip: "bg-[var(--confidence-high-soft)] text-[var(--confidence-high-foreground)]",
    dot: "bg-[var(--confidence-high)]",
  },
  confidenceMedium: {
    chip: "bg-[var(--confidence-medium-soft)] text-[var(--confidence-medium-foreground)]",
    dot: "bg-[var(--confidence-medium)]",
  },
  confidenceLow: {
    chip: "bg-[var(--confidence-low-soft)] text-[var(--confidence-low-foreground)]",
    dot: "bg-[var(--confidence-low)]",
  },
  // ── Test execution states ──────────────────────────────────────────
  pass: {
    chip: "bg-[var(--status-pass-fill)] text-[var(--status-pass-text)]",
    dot: "bg-[var(--status-pass-dot)]",
  },
  fail: {
    chip: "bg-[var(--status-fail-fill)] text-[var(--status-fail-text)]",
    dot: "bg-[var(--status-fail-dot)]",
  },
  blocked: {
    chip: "bg-[var(--status-blocked-fill)] text-[var(--status-blocked-text)]",
    dot: "bg-[var(--status-blocked-dot)]",
  },
  skipped: {
    chip: "bg-[var(--status-skipped-fill)] text-[var(--status-skipped-text)]",
    dot: "bg-[var(--status-skipped-dot)]",
  },
  inReview: {
    chip: "bg-[var(--status-inreview-fill)] text-[var(--status-inreview-text)]",
    dot: "bg-[var(--status-inreview-dot)]",
  },
  draft: {
    chip: "bg-[var(--status-draft-fill)] text-[var(--status-draft-text)]",
    dot: "bg-[var(--status-draft-dot)]",
  },
  running: {
    chip: "bg-[var(--status-running-fill)] text-[var(--status-running-text)]",
    dot: "bg-[var(--status-running-dot)]",
  },
  notRun: {
    chip: "bg-[var(--status-notrun-fill)] text-[var(--status-notrun-text)]",
    dot: "bg-[var(--status-notrun-dot)]",
  },
  retest: {
    chip: "bg-[var(--status-retest-fill)] text-[var(--status-retest-text)]",
    dot: "bg-[var(--status-retest-dot)]",
  },
};

export type StatusChipProps = HTMLAttributes<HTMLSpanElement> & {
  tone?: StatusTone;
  /** Show animated pulse dot (for live/running states) */
  live?: boolean;
  /** Always show the status dot */
  dot?: boolean;
};

export default function StatusChip({
  className,
  tone = "neutral",
  live = false,
  dot = false,
  children,
  ...props
}: StatusChipProps) {
  const { chip, dot: dotColor } = toneMap[tone];
  const showDot = live || dot;

  return (
    <span
      data-slot="badge"
      className={cx(
        "shadow-badge inline-flex min-h-5 max-w-full items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-medium leading-4 tracking-[0.02em] whitespace-nowrap",
        chip,
        className,
      )}
      {...props}
    >
      {showDot ? (
        <span
          className={cx(
            "h-1.5 w-1.5 shrink-0 rounded-full",
            dotColor,
            live && "animate-pulse",
          )}
          aria-hidden
        />
      ) : null}
      {children}
    </span>
  );
}
