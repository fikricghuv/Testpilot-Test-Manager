"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { AnimatePresence, motion } from "motion/react";
import { IconCalendar, IconX } from "@tabler/icons-react";
import Calendar from "@/components/ui/Calendar";
import { cx } from "@/components/ui/cx";
import { POPUP_ENTER, POPUP_EXIT } from "@/lib/motion";

export interface DatePickerProps {
  id?: string;
  label?: ReactNode;
  hint?: ReactNode;
  error?: ReactNode;
  optional?: boolean;
  value?: Date | null;
  defaultValue?: Date | null;
  onValueChange?: (date: Date | null) => void;
  minDate?: Date;
  maxDate?: Date;
  placeholder?: string;
  clearable?: boolean;
  disabled?: boolean;
  className?: string;
}

function formatDateLabel(date: Date): string {
  return date.toLocaleDateString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

export default function DatePicker({
  id,
  label,
  hint,
  error,
  optional = false,
  value,
  defaultValue = null,
  onValueChange,
  minDate,
  maxDate,
  placeholder = "Pick a date…",
  clearable = true,
  disabled = false,
  className,
}: DatePickerProps) {
  const autoId = useId();
  const fieldId = id ?? autoId;
  const [internal, setInternal] = useState<Date | null>(defaultValue);
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  const current = value !== undefined ? value : internal;

  useEffect(() => {
    if (!open) return;
    function onOutside(e: MouseEvent) {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", onOutside);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onOutside);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  function commit(next: Date | null) {
    if (value === undefined) setInternal(next);
    onValueChange?.(next);
  }

  return (
    <div ref={rootRef} data-slot="date-picker" className={cx("relative space-y-1.5", className)}>
      {label && (
        <div className="flex items-baseline justify-between gap-2">
          <label htmlFor={fieldId} className="text-[13px] font-medium leading-5 text-[var(--foreground)]">
            {label}
          </label>
          {optional && (
            <span className="text-[11px] font-medium leading-4 tracking-[0.02em] text-[var(--muted-foreground)]">
              Optional
            </span>
          )}
        </div>
      )}

      <div className="relative flex items-center">
        <button
          id={fieldId}
          type="button"
          disabled={disabled}
          aria-expanded={open}
          aria-invalid={error ? "true" : undefined}
          data-open={open ? "" : undefined}
          onClick={() => !disabled && setOpen((v) => !v)}
          className="field-surface flex h-8 w-full cursor-pointer items-center gap-2 rounded-[var(--radius-control)] px-2.5 text-left text-[13px] font-medium text-[var(--foreground)] focus:outline-none disabled:cursor-not-allowed disabled:opacity-60"
        >
          <IconCalendar size={14} stroke={1.75} className="shrink-0 text-[var(--muted-foreground)]" />
          <span className={cx("min-w-0 flex-1 truncate tabular-nums", !current && "text-[var(--muted-foreground)]/75")}>
            {current ? formatDateLabel(current) : placeholder}
          </span>
        </button>
        {clearable && current && !disabled && (
          <button
            type="button"
            aria-label="Clear date"
            onClick={() => commit(null)}
            className="absolute right-2 flex h-5 w-5 cursor-pointer items-center justify-center rounded-[4px] text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)]"
          >
            <IconX size={12} stroke={2} />
          </button>
        )}
      </div>

      <AnimatePresence>
        {open && (
          <motion.div
            data-slot="popover-content"
            initial={{ opacity: 0, scale: 0.97, y: -4 }}
            animate={{ opacity: 1, scale: 1, y: 0, transition: POPUP_ENTER }}
            exit={{ opacity: 0, scale: 0.97, y: -4, transition: POPUP_EXIT }}
            style={{ transformOrigin: "top left" }}
            className="shadow-menu absolute left-0 top-[calc(100%+4px)] z-40 rounded-[8px] bg-[var(--popover)] text-[var(--popover-foreground)]"
          >
            <Calendar
              selected={current}
              minDate={minDate}
              maxDate={maxDate}
              onSelect={(date) => {
                commit(date);
                setOpen(false);
              }}
            />
          </motion.div>
        )}
      </AnimatePresence>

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
