"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { AnimatePresence, motion } from "motion/react";
import { IconClock } from "@tabler/icons-react";
import { cx } from "@/components/ui/cx";
import { POPUP_ENTER, POPUP_EXIT } from "@/lib/motion";

export interface TimePickerProps {
  id?: string;
  label?: ReactNode;
  hint?: ReactNode;
  error?: ReactNode;
  optional?: boolean;
  /** 24-hour "HH:MM" string, e.g. "09:30" */
  value?: string;
  defaultValue?: string;
  onValueChange?: (value: string) => void;
  minuteStep?: number;
  placeholder?: string;
  disabled?: boolean;
  className?: string;
}

const HOURS = Array.from({ length: 24 }, (_, i) => String(i).padStart(2, "0"));

export default function TimePicker({
  id,
  label,
  hint,
  error,
  optional = false,
  value,
  defaultValue = "",
  onValueChange,
  minuteStep = 5,
  placeholder = "Select time…",
  disabled = false,
  className,
}: TimePickerProps) {
  const autoId = useId();
  const fieldId = id ?? autoId;
  const [internal, setInternal] = useState(defaultValue);
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  const current = value !== undefined ? value : internal;
  const [selectedHour, selectedMinute] = current ? current.split(":") : ["09", "00"];
  const minutes = Array.from(
    { length: Math.floor(60 / Math.max(1, minuteStep)) },
    (_, i) => String(i * Math.max(1, minuteStep)).padStart(2, "0"),
  );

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

  function commit(h: string, m: string) {
    const next = `${h}:${m}`;
    if (value === undefined) setInternal(next);
    onValueChange?.(next);
  }

  return (
    <div ref={rootRef} data-slot="time-picker" className={cx("relative space-y-1.5", className)}>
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
        <IconClock size={14} stroke={1.75} className="shrink-0 text-[var(--muted-foreground)]" />
        <span className={cx("min-w-0 flex-1 truncate font-mono tabular-nums", !current && "font-sans text-[var(--muted-foreground)]/75")}>
          {current || placeholder}
        </span>
      </button>

      <AnimatePresence>
        {open && (
          <motion.div
            data-slot="popover-content"
            initial={{ opacity: 0, scale: 0.97, y: -4 }}
            animate={{ opacity: 1, scale: 1, y: 0, transition: POPUP_ENTER }}
            exit={{ opacity: 0, scale: 0.97, y: -4, transition: POPUP_EXIT }}
            style={{ transformOrigin: "top left" }}
            className="shadow-menu absolute left-0 top-[calc(100%+4px)] z-40 grid w-44 grid-cols-2 divide-x-[0.5px] divide-[var(--border)] overflow-hidden rounded-[8px] bg-[var(--popover)] text-[var(--popover-foreground)]"
          >
            <div className="max-h-52 overflow-y-auto p-1">
              <div className="px-2 py-1 text-[10px] font-medium uppercase tracking-[0.06em] text-[var(--muted-foreground)]">
                Hour
              </div>
              {HOURS.map((h) => (
                <button
                  key={h}
                  type="button"
                  onClick={() => commit(h, selectedMinute || "00")}
                  className={cx(
                    "block w-full cursor-pointer rounded-[4px] px-2 py-1 text-center font-mono text-[12px] font-medium tabular-nums transition-colors",
                    current && selectedHour === h
                      ? "bg-[var(--primary)] text-[var(--primary-foreground)]"
                      : "hover:bg-[var(--accent)]",
                  )}
                >
                  {h}
                </button>
              ))}
            </div>
            <div className="max-h-52 overflow-y-auto p-1">
              <div className="px-2 py-1 text-[10px] font-medium uppercase tracking-[0.06em] text-[var(--muted-foreground)]">
                Min
              </div>
              {minutes.map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => {
                    commit(selectedHour || "09", m);
                    setOpen(false);
                  }}
                  className={cx(
                    "block w-full cursor-pointer rounded-[4px] px-2 py-1 text-center font-mono text-[12px] font-medium tabular-nums transition-colors",
                    current && selectedMinute === m
                      ? "bg-[var(--primary)] text-[var(--primary-foreground)]"
                      : "hover:bg-[var(--accent)]",
                  )}
                >
                  {m}
                </button>
              ))}
            </div>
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
