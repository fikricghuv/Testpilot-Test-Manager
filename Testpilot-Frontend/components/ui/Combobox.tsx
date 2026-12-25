"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { IconCheck, IconChevronDown, IconSearch } from "@tabler/icons-react";
import { cx } from "@/components/ui/cx";
import { POPUP_ENTER, POPUP_EXIT } from "@/lib/motion";

export interface ComboboxOption {
  value: string;
  label: string;
  description?: string;
  disabled?: boolean;
}

export interface ComboboxProps {
  options: ComboboxOption[];
  value?: string;
  defaultValue?: string;
  onValueChange?: (value: string) => void;
  placeholder?: string;
  searchPlaceholder?: string;
  emptyText?: string;
  disabled?: boolean;
  className?: string;
  id?: string;
}

export default function Combobox({
  options,
  value,
  defaultValue = "",
  onValueChange,
  placeholder = "Select option…",
  searchPlaceholder = "Search…",
  emptyText = "No matching options",
  disabled = false,
  className,
  id,
}: ComboboxProps) {
  const [internal, setInternal] = useState(defaultValue);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const current = value !== undefined ? value : internal;
  const selectedOption = options.find((o) => o.value === current) ?? null;

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter(
      (o) =>
        o.label.toLowerCase().includes(q) ||
        (o.description && o.description.toLowerCase().includes(q)),
    );
  }, [options, query]);

  useEffect(() => {
    if (!open) return;
    inputRef.current?.focus();
    function onOutside(e: MouseEvent) {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
        setQuery("");
      }
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        setOpen(false);
        setQuery("");
      }
    }
    document.addEventListener("mousedown", onOutside);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onOutside);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  function selectOption(opt: ComboboxOption) {
    if (opt.disabled) return;
    if (value === undefined) setInternal(opt.value);
    onValueChange?.(opt.value);
    setOpen(false);
    setQuery("");
  }

  return (
    <div ref={rootRef} data-slot="combobox" className={cx("relative", className)}>
      <button
        id={id}
        type="button"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        data-open={open ? "" : undefined}
        onClick={() => {
          if (disabled) return;
          setOpen((v) => !v);
          setActiveIndex(0);
        }}
        className="field-surface flex h-8 w-full cursor-pointer items-center justify-between gap-2 rounded-[var(--radius-control)] pl-3 pr-2.5 text-left text-[13px] font-medium text-[var(--foreground)] focus:outline-none disabled:cursor-not-allowed disabled:opacity-60"
      >
        <span className={cx("min-w-0 flex-1 truncate", !selectedOption && "text-[var(--muted-foreground)]/75")}>
          {selectedOption ? selectedOption.label : placeholder}
        </span>
        <IconChevronDown
          size={14}
          stroke={1.75}
          className={cx(
            "shrink-0 text-[var(--muted-foreground)] transition-transform duration-150",
            open && "rotate-180",
          )}
        />
      </button>

      <AnimatePresence>
        {open && (
          <motion.div
            data-slot="popover-content"
            initial={{ opacity: 0, scale: 0.97, y: -4 }}
            animate={{ opacity: 1, scale: 1, y: 0, transition: POPUP_ENTER }}
            exit={{ opacity: 0, scale: 0.97, y: -4, transition: POPUP_EXIT }}
            style={{ transformOrigin: "top left" }}
            className="shadow-menu absolute left-0 right-0 top-[calc(100%+4px)] z-40 overflow-hidden rounded-[8px] bg-[var(--popover)] text-[var(--popover-foreground)]"
          >
            <div className="flex items-center gap-2 border-b-[0.5px] border-[var(--border)] px-2.5 py-2">
              <IconSearch size={13} stroke={1.8} className="shrink-0 text-[var(--muted-foreground)]" />
              <input
                ref={inputRef}
                type="text"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setActiveIndex(0);
                }}
                onKeyDown={(e) => {
                  if (e.key === "ArrowDown") {
                    e.preventDefault();
                    setActiveIndex((i) => Math.min(filtered.length - 1, i + 1));
                  } else if (e.key === "ArrowUp") {
                    e.preventDefault();
                    setActiveIndex((i) => Math.max(0, i - 1));
                  } else if (e.key === "Enter" && filtered[activeIndex]) {
                    e.preventDefault();
                    selectOption(filtered[activeIndex]);
                  }
                }}
                placeholder={searchPlaceholder}
                className="w-full bg-transparent text-[13px] font-medium text-[var(--foreground)] placeholder:text-[var(--muted-foreground)]/70 focus:outline-none"
              />
            </div>
            <ul role="listbox" className="max-h-56 overflow-y-auto p-1">
              {filtered.length === 0 ? (
                <li className="px-2.5 py-2 text-[12px] text-[var(--muted-foreground)]">{emptyText}</li>
              ) : (
                filtered.map((opt, idx) => {
                  const isSelected = opt.value === current;
                  const isHighlighted = idx === activeIndex;
                  return (
                    <li key={opt.value}>
                      <button
                        type="button"
                        role="option"
                        aria-selected={isSelected}
                        disabled={opt.disabled}
                        onMouseEnter={() => setActiveIndex(idx)}
                        onClick={() => selectOption(opt)}
                        className={cx(
                          "flex w-full cursor-pointer items-center justify-between gap-2 rounded-[4px] px-2.5 py-1.5 text-left text-[13px] font-medium transition-colors",
                          opt.disabled
                            ? "cursor-not-allowed opacity-45"
                            : isHighlighted
                              ? "bg-[var(--accent)]"
                              : "hover:bg-[var(--accent)]",
                        )}
                      >
                        <span className="min-w-0 flex-1">
                          <span className="block truncate">{opt.label}</span>
                          {opt.description && (
                            <span className="block truncate text-[11px] text-[var(--muted-foreground)]">
                              {opt.description}
                            </span>
                          )}
                        </span>
                        {isSelected && <IconCheck size={14} stroke={2} className="shrink-0 text-[var(--foreground)]" />}
                      </button>
                    </li>
                  );
                })
              )}
            </ul>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
