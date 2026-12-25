"use client";

import { useId, useState, type ReactNode } from "react";
import { IconMinus, IconPlus } from "@tabler/icons-react";
import { cx } from "@/components/ui/cx";

export interface NumberInputProps {
  id?: string;
  label?: ReactNode;
  hint?: ReactNode;
  error?: ReactNode;
  optional?: boolean;
  value?: number;
  defaultValue?: number;
  onValueChange?: (value: number) => void;
  min?: number;
  max?: number;
  step?: number;
  disabled?: boolean;
  size?: "sm" | "md" | "lg";
  className?: string;
}

const SIZE_CLASSES = {
  sm: "h-7 text-[12px]",
  md: "h-8 text-[13px]",
  lg: "h-9 text-[13px]",
} as const;

export default function NumberInput({
  id,
  label,
  hint,
  error,
  optional = false,
  value,
  defaultValue = 0,
  onValueChange,
  min,
  max,
  step = 1,
  disabled = false,
  size = "md",
  className,
}: NumberInputProps) {
  const autoId = useId();
  const inputId = id ?? autoId;
  const [internalValue, setInternalValue] = useState(defaultValue);
  const isControlled = value !== undefined;
  const current = isControlled ? value : internalValue;

  function clamp(next: number): number {
    let n = next;
    if (min !== undefined) n = Math.max(min, n);
    if (max !== undefined) n = Math.min(max, n);
    return Number(n.toFixed(6));
  }

  function commit(next: number) {
    if (Number.isNaN(next)) return;
    const clamped = clamp(next);
    if (!isControlled) setInternalValue(clamped);
    onValueChange?.(clamped);
  }

  const canDecrement = !disabled && (min === undefined || current > min);
  const canIncrement = !disabled && (max === undefined || current < max);

  return (
    <div data-slot="number-input" className={cx("space-y-1.5", className)}>
      {label && (
        <div className="flex items-baseline justify-between gap-2">
          <label htmlFor={inputId} className="text-[13px] font-medium leading-5 text-[var(--foreground)]">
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
        aria-invalid={error ? "true" : undefined}
        data-disabled={disabled ? "" : undefined}
        className={cx(
          "field-surface inline-flex w-full items-center overflow-hidden rounded-[var(--radius-control)]",
          SIZE_CLASSES[size],
          disabled && "cursor-not-allowed opacity-60",
        )}
      >
        <button
          type="button"
          aria-label="Decrease value"
          disabled={!canDecrement}
          onClick={() => commit(current - step)}
          className="flex h-full w-8 shrink-0 cursor-pointer items-center justify-center border-r-[0.5px] border-[var(--border)] text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)] active:scale-[0.94] disabled:cursor-not-allowed disabled:opacity-40"
        >
          <IconMinus size={13} stroke={2} />
        </button>
        <input
          id={inputId}
          type="number"
          inputMode="decimal"
          value={current}
          min={min}
          max={max}
          step={step}
          disabled={disabled}
          onChange={(e) => {
            const parsed = Number(e.target.value);
            if (!Number.isNaN(parsed)) commit(parsed);
          }}
          className="h-full min-w-0 flex-1 bg-transparent px-2 text-center font-medium tabular-nums text-[var(--foreground)] focus:outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
        />
        <button
          type="button"
          aria-label="Increase value"
          disabled={!canIncrement}
          onClick={() => commit(current + step)}
          className="flex h-full w-8 shrink-0 cursor-pointer items-center justify-center border-l-[0.5px] border-[var(--border)] text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)] active:scale-[0.94] disabled:cursor-not-allowed disabled:opacity-40"
        >
          <IconPlus size={13} stroke={2} />
        </button>
      </div>
      {error ? (
        <p role="alert" className="text-[11px] font-medium leading-4 tracking-[0.02em] text-[var(--destructive)]">
          {error}
        </p>
      ) : hint ? (
        <p className="text-[11px] font-medium leading-4 tracking-[0.02em] text-pretty text-[var(--muted-foreground)]">
          {hint}
        </p>
      ) : null}
    </div>
  );
}
