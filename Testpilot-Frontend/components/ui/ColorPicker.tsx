"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { AnimatePresence, motion } from "motion/react";
import { cx } from "@/components/ui/cx";
import { POPUP_ENTER, POPUP_EXIT } from "@/lib/motion";

const DEFAULT_SWATCHES = [
  "#202020", "#646464", "#16a34a", "#0284c7", "#4f46e5",
  "#9333ea", "#d97706", "#ea580c", "#dc2626", "#0d9488",
] as const;

export interface ColorPickerProps {
  id?: string;
  label?: ReactNode;
  hint?: ReactNode;
  value?: string;
  defaultValue?: string;
  onValueChange?: (hex: string) => void;
  swatches?: readonly string[];
  disabled?: boolean;
  className?: string;
}

export default function ColorPicker({
  id,
  label,
  hint,
  value,
  defaultValue = "#202020",
  onValueChange,
  swatches = DEFAULT_SWATCHES,
  disabled = false,
  className,
}: ColorPickerProps) {
  const autoId = useId();
  const fieldId = id ?? autoId;
  const [internal, setInternal] = useState(defaultValue);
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

  function commit(next: string) {
    if (value === undefined) setInternal(next);
    onValueChange?.(next);
  }

  return (
    <div ref={rootRef} data-slot="color-picker" className={cx("relative space-y-1.5", className)}>
      {label && (
        <label htmlFor={fieldId} className="block text-[13px] font-medium leading-5 text-[var(--foreground)]">
          {label}
        </label>
      )}

      <button
        id={fieldId}
        type="button"
        disabled={disabled}
        aria-expanded={open}
        data-open={open ? "" : undefined}
        onClick={() => !disabled && setOpen((v) => !v)}
        className="field-surface flex h-8 w-full cursor-pointer items-center gap-2 rounded-[var(--radius-control)] px-2.5 text-left text-[13px] font-medium text-[var(--foreground)] focus:outline-none disabled:cursor-not-allowed disabled:opacity-60"
      >
        <span
          aria-hidden="true"
          className="h-4 w-4 shrink-0 rounded-[4px] shadow-[inset_0_0_0_1px_rgb(0_0_0_/_0.12)]"
          style={{ backgroundColor: current }}
        />
        <span className="font-mono text-[12px] uppercase tabular-nums">{current}</span>
      </button>

      <AnimatePresence>
        {open && (
          <motion.div
            data-slot="popover-content"
            initial={{ opacity: 0, scale: 0.97, y: -4 }}
            animate={{ opacity: 1, scale: 1, y: 0, transition: POPUP_ENTER }}
            exit={{ opacity: 0, scale: 0.97, y: -4, transition: POPUP_EXIT }}
            style={{ transformOrigin: "top left" }}
            className="shadow-menu absolute left-0 top-[calc(100%+4px)] z-40 w-56 space-y-2.5 rounded-[8px] bg-[var(--popover)] p-3 text-[var(--popover-foreground)]"
          >
            <div className="grid grid-cols-5 gap-1.5">
              {swatches.map((swatch) => {
                const active = current.toLowerCase() === swatch.toLowerCase();
                return (
                  <button
                    key={swatch}
                    type="button"
                    aria-label={`Select color ${swatch}`}
                    onClick={() => commit(swatch)}
                    className={cx(
                      "h-7 w-full cursor-pointer rounded-[5px] transition-transform duration-100 hover:scale-105 active:scale-95",
                      active && "ring-2 ring-[var(--primary)] ring-offset-1 ring-offset-[var(--popover)]",
                    )}
                    style={{ backgroundColor: swatch }}
                  />
                );
              })}
            </div>
            <div className="flex items-center gap-2 border-t-[0.5px] border-[var(--border)] pt-2">
              <input
                type="color"
                aria-label="Custom color picker"
                value={/^#[0-9a-fA-F]{6}$/.test(current) ? current : "#202020"}
                onChange={(e) => commit(e.target.value)}
                className="h-7 w-8 shrink-0 cursor-pointer rounded-[4px] border-0 bg-transparent p-0"
              />
              <input
                type="text"
                aria-label="Hex color value"
                value={current}
                onChange={(e) => commit(e.target.value)}
                className="field-surface h-7 min-w-0 flex-1 rounded-[5px] px-2 font-mono text-[12px] uppercase text-[var(--foreground)] focus:outline-none"
              />
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {hint && (
        <p className="text-[11px] font-medium leading-4 tracking-[0.02em] text-pretty text-[var(--muted-foreground)]">
          {hint}
        </p>
      )}
    </div>
  );
}
