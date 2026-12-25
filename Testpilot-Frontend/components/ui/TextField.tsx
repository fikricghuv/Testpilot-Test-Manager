"use client";

import { forwardRef, useId, type InputHTMLAttributes, type ReactNode } from "react";
import { cx } from "@/components/ui/cx";

export interface TextFieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "size" | "prefix"> {
  label?: ReactNode;
  hint?: ReactNode;
  error?: ReactNode;
  optional?: boolean;
  size?: "sm" | "md" | "lg";
  prefix?: ReactNode;
  suffix?: ReactNode;
  containerClassName?: string;
}

const SIZE_CLASSES = {
  sm: "h-7 text-[12px]",
  md: "h-8 text-[13px]",
  lg: "h-9 text-[13px]",
} as const;

/**
 * Vega TextField: draws its own label, optional marker, hint, and error.
 * Do not wrap in <Field>.
 */
const TextField = forwardRef<HTMLInputElement, TextFieldProps>(function TextField(
  {
    id,
    label,
    hint,
    error,
    optional = false,
    size = "md",
    prefix,
    suffix,
    disabled,
    className,
    containerClassName,
    "aria-invalid": ariaInvalid,
    ...props
  },
  ref,
) {
  const autoId = useId();
  const inputId = id ?? autoId;
  const messageId = `${inputId}-msg`;
  const isInvalid = Boolean(error) || ariaInvalid === true || ariaInvalid === "true";

  return (
    <div data-slot="text-field" className={cx("space-y-1.5", containerClassName)}>
      {label && (
        <div className="flex items-baseline justify-between gap-2">
          <label
            htmlFor={inputId}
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
      <div
        aria-invalid={isInvalid ? "true" : undefined}
        data-disabled={disabled ? "" : undefined}
        className={cx(
          "field-surface flex w-full items-center gap-1.5 rounded-[var(--radius-control)] px-2.5",
          SIZE_CLASSES[size],
          disabled && "cursor-not-allowed opacity-60",
        )}
      >
        {prefix && (
          <span className="inline-flex shrink-0 items-center text-[var(--muted-foreground)]">
            {prefix}
          </span>
        )}
        <input
          ref={ref}
          id={inputId}
          disabled={disabled}
          aria-invalid={isInvalid ? "true" : undefined}
          aria-describedby={error || hint ? messageId : undefined}
          className={cx(
            "h-full min-w-0 flex-1 bg-transparent font-medium text-[var(--foreground)] placeholder:text-[var(--muted-foreground)]/70 focus:outline-none disabled:cursor-not-allowed",
            className,
          )}
          {...props}
        />
        {suffix && (
          <span className="inline-flex shrink-0 items-center text-[var(--muted-foreground)]">
            {suffix}
          </span>
        )}
      </div>
      {error ? (
        <p id={messageId} role="alert" className="text-[11px] font-medium leading-4 tracking-[0.02em] text-[var(--destructive)]">
          {error}
        </p>
      ) : hint ? (
        <p id={messageId} className="text-[11px] font-medium leading-4 tracking-[0.02em] text-pretty text-[var(--muted-foreground)]">
          {hint}
        </p>
      ) : null}
    </div>
  );
});

export default TextField;
