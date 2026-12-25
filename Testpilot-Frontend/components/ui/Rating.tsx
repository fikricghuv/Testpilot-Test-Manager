"use client";

import { useState, type ReactNode } from "react";
import { IconStar, IconStarFilled } from "@tabler/icons-react";
import { cx } from "@/components/ui/cx";

export interface RatingProps {
  label?: ReactNode;
  hint?: ReactNode;
  value?: number;
  defaultValue?: number;
  max?: number;
  onValueChange?: (value: number) => void;
  readOnly?: boolean;
  disabled?: boolean;
  size?: "sm" | "md" | "lg";
  className?: string;
}

const ICON_SIZES = {
  sm: 15,
  md: 18,
  lg: 22,
} as const;

export default function Rating({
  label,
  hint,
  value,
  defaultValue = 0,
  max = 5,
  onValueChange,
  readOnly = false,
  disabled = false,
  size = "md",
  className,
}: RatingProps) {
  const [internal, setInternal] = useState(defaultValue);
  const [hovered, setHovered] = useState<number | null>(null);
  const current = value !== undefined ? value : internal;
  const activeScore = hovered ?? current;
  const interactive = !readOnly && !disabled;

  return (
    <div data-slot="rating" className={cx("space-y-1.5", className)}>
      {label && <div className="text-[13px] font-medium leading-5 text-[var(--foreground)]">{label}</div>}
      <div
        role="radiogroup"
        aria-label={typeof label === "string" ? label : "Rating"}
        onMouseLeave={() => setHovered(null)}
        className="inline-flex items-center gap-1"
      >
        {Array.from({ length: max }).map((_, idx) => {
          const starValue = idx + 1;
          const filled = starValue <= activeScore;
          return (
            <button
              key={starValue}
              type="button"
              role="radio"
              aria-checked={current === starValue}
              aria-label={`${starValue} of ${max}`}
              disabled={!interactive}
              onMouseEnter={() => interactive && setHovered(starValue)}
              onClick={() => {
                if (!interactive) return;
                if (value === undefined) setInternal(starValue);
                onValueChange?.(starValue);
              }}
              className={cx(
                "hit-area inline-flex items-center justify-center rounded-[4px] p-0.5 transition-[color,transform] duration-150 ease-[var(--ease-out)] focus-visible:outline-2 focus-visible:outline-[var(--ring)] focus-visible:outline-offset-2",
                interactive ? "cursor-pointer hover:scale-110 active:scale-95" : "cursor-default",
                disabled && "opacity-45",
                filled ? "text-amber-500 dark:text-amber-400" : "text-[var(--border-strong)]",
              )}
            >
              {filled ? (
                <IconStarFilled size={ICON_SIZES[size]} />
              ) : (
                <IconStar size={ICON_SIZES[size]} stroke={1.75} />
              )}
            </button>
          );
        })}
      </div>
      {hint && (
        <p className="text-[11px] font-medium leading-4 tracking-[0.02em] text-[var(--muted-foreground)]">
          {hint}
        </p>
      )}
    </div>
  );
}
