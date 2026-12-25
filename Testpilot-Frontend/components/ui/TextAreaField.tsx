"use client";

import { forwardRef, useId, type ReactNode, type TextareaHTMLAttributes } from "react";
import { cx } from "@/components/ui/cx";

export interface TextAreaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  label?: ReactNode;
  hint?: ReactNode;
  error?: ReactNode;
  optional?: boolean;
  showCount?: boolean;
  containerClassName?: string;
}

/**
 * Vega TextArea: draws its own label, optional marker, hint, error, and optional character count.
 * Do not wrap in <Field>.
 */
const TextArea = forwardRef<HTMLTextAreaElement, TextAreaProps>(function TextArea(
  {
    id,
    label,
    hint,
    error,
    optional = false,
    showCount = false,
    maxLength,
    value,
    defaultValue,
    disabled,
    className,
    containerClassName,
    "aria-invalid": ariaInvalid,
    ...props
  },
  ref,
) {
  const autoId = useId();
  const textareaId = id ?? autoId;
  const messageId = `${textareaId}-msg`;
  const isInvalid = Boolean(error) || ariaInvalid === true || ariaInvalid === "true";
  const currentLength =
    typeof value === "string"
      ? value.length
      : typeof defaultValue === "string"
        ? defaultValue.length
        : 0;

  return (
    <div data-slot="text-area" className={cx("space-y-1.5", containerClassName)}>
      {label && (
        <div className="flex items-baseline justify-between gap-2">
          <label
            htmlFor={textareaId}
            className="text-[13px] font-medium leading-5 text-[var(--foreground)]"
          >
            {label}
          </label>
          {optional && (
            <span className="text-[11px] font-medium leading-4 tracking-[0.02em] text-[var(--muted-foreground)]">
              Optional
            </span>
          )}
        </div>
      )}
      <textarea
        ref={ref}
        id={textareaId}
        disabled={disabled}
        maxLength={maxLength}
        value={value}
        defaultValue={defaultValue}
        aria-invalid={isInvalid ? "true" : undefined}
        aria-describedby={error || hint ? messageId : undefined}
        className={cx(
          "field-surface min-h-[80px] w-full rounded-[var(--radius-control)] px-3 py-2 text-[13px] font-medium leading-5 text-[var(--foreground)] placeholder:text-[var(--muted-foreground)]/70",
          "focus:outline-none disabled:cursor-not-allowed disabled:opacity-60",
          className,
        )}
        {...props}
      />
      {(error || hint || (showCount && maxLength !== undefined)) && (
        <div className="flex items-baseline justify-between gap-2">
          {error ? (
            <p id={messageId} role="alert" className="text-[11px] font-medium leading-4 tracking-[0.02em] text-[var(--destructive)]">
              {error}
            </p>
          ) : hint ? (
            <p id={messageId} className="text-[11px] font-medium leading-4 tracking-[0.02em] text-pretty text-[var(--muted-foreground)]">
              {hint}
            </p>
          ) : (
            <span />
          )}
          {showCount && maxLength !== undefined && (
            <span className="shrink-0 text-[11px] font-medium tabular-nums tracking-[0.02em] text-[var(--muted-foreground)]">
              {currentLength}/{maxLength}
            </span>
          )}
        </div>
      )}
    </div>
  );
});

export default TextArea;
