import type { HTMLAttributes, ReactNode } from "react";
import { IconAlertCircle, IconX } from "@tabler/icons-react";
import { cx } from "@/components/ui/cx";

export interface ErrorBannerProps extends HTMLAttributes<HTMLDivElement> {
  title?: string;
  message?: string | null;
  onDismiss?: () => void;
  compact?: boolean;
  action?: ReactNode;
}

/**
 * Flat, signal-focused error banner following the app-screen house style:
 * 1px border, subtle tinted ground, crisp alert icon, and clear contextual copy.
 */
export function ErrorBanner({
  title,
  message,
  children,
  onDismiss,
  compact = false,
  action,
  className,
  ...props
}: ErrorBannerProps) {
  const content = children ?? message;
  if (!content) return null;

  return (
    <div
      role="alert"
      aria-live="polite"
      className={cx(
        "flex items-start gap-2.5 border border-[var(--error-border)] bg-[var(--error-soft)] text-left text-[var(--error-foreground)]",
        compact ? "rounded-[6px] px-2.5 py-1.5 text-[12px]" : "rounded-[8px] px-3.5 py-2.5 text-[13px]",
        className
      )}
      {...props}
    >
      <IconAlertCircle
        size={compact ? 14 : 15}
        stroke={1.8}
        className="mt-[2px] shrink-0 text-[var(--error-foreground)]"
        aria-hidden="true"
      />
      <div className="min-w-0 flex-1 leading-[1.45]">
        {title && <div className="font-semibold">{title}</div>}
        <div>{content}</div>
        {action && <div className="mt-1.5">{action}</div>}
      </div>
      {onDismiss && (
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss error"
          className="shrink-0 rounded p-0.5 text-[var(--error-foreground)] opacity-75 transition-opacity hover:opacity-100"
        >
          <IconX size={14} stroke={1.8} />
        </button>
      )}
    </div>
  );
}
