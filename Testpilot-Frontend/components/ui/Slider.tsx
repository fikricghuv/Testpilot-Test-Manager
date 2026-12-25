"use client";

import { useState, type InputHTMLAttributes } from "react";
import { cx } from "@/components/ui/cx";

export interface SliderProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "type" | "value" | "defaultValue" | "onChange"> {
  value?: number;
  defaultValue?: number;
  min?: number;
  max?: number;
  step?: number;
  onValueChange?: (value: number) => void;
  showValue?: boolean;
}

export default function Slider({
  value,
  defaultValue = 50,
  min = 0,
  max = 100,
  step = 1,
  onValueChange,
  disabled,
  showValue = false,
  className,
  ...props
}: SliderProps) {
  const [internal, setInternal] = useState(defaultValue);
  const current = value !== undefined ? value : internal;
  const pct = max > min ? Math.min(100, Math.max(0, ((current - min) / (max - min)) * 100)) : 0;

  return (
    <div data-slot="slider" className={cx("flex items-center gap-3", className)}>
      <div className="relative flex h-5 flex-1 items-center">
        <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--muted-surface)] shadow-[inset_0_0_0_0.5px_rgb(0_0_0_/_0.06)] dark:shadow-[inset_0_0_0_0.5px_rgb(255_255_255_/_0.08)]">
          <div
            className="h-full rounded-full bg-[var(--primary)] transition-[width] duration-75"
            style={{ width: `${pct}%` }}
          />
        </div>
        <div
          aria-hidden="true"
          className="shadow-button pointer-events-none absolute top-1/2 h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[var(--card)] transition-[left,transform] duration-75 dark:bg-[#fcfcfc]"
          style={{ left: `${pct}%` }}
        />
        <input
          type="range"
          min={min}
          max={max}
          step={step}
          value={current}
          disabled={disabled}
          onChange={(e) => {
            const next = Number(e.target.value);
            if (value === undefined) setInternal(next);
            onValueChange?.(next);
          }}
          className="hit-area absolute inset-0 h-full w-full cursor-pointer opacity-0 disabled:cursor-not-allowed"
          {...props}
        />
      </div>
      {showValue && (
        <span className="min-w-[2.5rem] text-right font-mono text-[12px] font-medium tabular-nums text-[var(--muted-foreground)]">
          {current}
        </span>
      )}
    </div>
  );
}
