"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "motion/react";
import { IconSearch } from "@tabler/icons-react";
import { Kbd } from "@/components/ui/Kbd";
import { cx } from "@/components/ui/cx";
import { DIALOG_ENTER, DIALOG_EXIT, POPUP_EXIT } from "@/lib/motion";

export interface CommandItemConfig {
  id: string;
  label: string;
  group?: string;
  keywords?: string[];
  icon?: ReactNode;
  shortcut?: string;
  disabled?: boolean;
  onSelect: () => void;
}

export interface CommandProps {
  items: CommandItemConfig[];
  placeholder?: string;
  emptyText?: string;
  onSelectItem?: () => void;
  autoFocus?: boolean;
  className?: string;
}

export function Command({
  items,
  placeholder = "Type a command or search…",
  emptyText = "No matching commands.",
  onSelectItem,
  autoFocus = true,
  className,
}: CommandProps) {
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (autoFocus) inputRef.current?.focus();
  }, [autoFocus]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items;
    return items.filter((item) => {
      const hay = [item.label, item.group ?? "", ...(item.keywords ?? [])].join(" ").toLowerCase();
      return hay.includes(q);
    });
  }, [items, query]);

  const grouped = useMemo(() => {
    const map = new Map<string, CommandItemConfig[]>();
    for (const item of filtered) {
      const g = item.group ?? "";
      const list = map.get(g) ?? [];
      list.push(item);
      map.set(g, list);
    }
    return Array.from(map.entries());
  }, [filtered]);

  function runItem(item: CommandItemConfig) {
    if (item.disabled) return;
    item.onSelect();
    onSelectItem?.();
  }

  let flatIndex = -1;

  return (
    <div
      data-slot="command"
      className={cx("flex flex-col overflow-hidden rounded-[8px] bg-[var(--popover)] text-[var(--popover-foreground)]", className)}
    >
      <div className="flex items-center gap-2 border-b-[0.5px] border-[var(--border)] px-3 py-2.5">
        <IconSearch size={15} stroke={1.8} className="shrink-0 text-[var(--muted-foreground)]" />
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
              runItem(filtered[activeIndex]);
            }
          }}
          placeholder={placeholder}
          className="w-full bg-transparent text-[13px] font-medium text-[var(--foreground)] placeholder:text-[var(--muted-foreground)]/75 focus:outline-none"
        />
      </div>

      <div role="listbox" className="max-h-72 overflow-y-auto p-1.5">
        {filtered.length === 0 ? (
          <div className="px-3 py-6 text-center text-[13px] text-[var(--muted-foreground)]">{emptyText}</div>
        ) : (
          grouped.map(([groupName, groupItems]) => (
            <div key={groupName || "__default"} className="mb-1 last:mb-0">
              {groupName && (
                <div className="px-2.5 pb-1 pt-1.5 text-[11px] font-medium tracking-[0.02em] text-[var(--muted-foreground)]">
                  {groupName}
                </div>
              )}
              {groupItems.map((item) => {
                flatIndex += 1;
                const idx = flatIndex;
                const isActive = idx === activeIndex;
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="option"
                    aria-selected={isActive}
                    disabled={item.disabled}
                    onMouseEnter={() => setActiveIndex(idx)}
                    onClick={() => runItem(item)}
                    className={cx(
                      "flex w-full cursor-pointer items-center justify-between gap-2 rounded-[5px] px-2.5 py-2 text-left text-[13px] font-medium transition-colors duration-100 disabled:cursor-not-allowed disabled:opacity-45",
                      isActive ? "bg-[var(--accent)] text-[var(--foreground)]" : "text-[var(--popover-foreground)]",
                    )}
                  >
                    <span className="inline-flex min-w-0 flex-1 items-center gap-2 truncate">
                      {item.icon && <span className="shrink-0 text-[var(--muted-foreground)]">{item.icon}</span>}
                      <span className="truncate">{item.label}</span>
                    </span>
                    {item.shortcut && <Kbd>{item.shortcut}</Kbd>}
                  </button>
                );
              })}
            </div>
          ))
        )}
      </div>
    </div>
  );
}

export interface CommandDialogProps extends Omit<CommandProps, "onSelectItem"> {
  open: boolean;
  onClose: () => void;
}

export function CommandDialog({ open, onClose, ...commandProps }: CommandDialogProps) {
  useEffect(() => {
    if (!open) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (typeof document === "undefined") return null;

  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div
          role="presentation"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1, transition: DIALOG_ENTER }}
          exit={{ opacity: 0, transition: POPUP_EXIT }}
          className="fixed inset-0 z-50 flex items-start justify-center bg-[var(--overlay-backdrop)] px-4 pt-[15vh] backdrop-blur-[2px]"
          onClick={onClose}
        >
          <motion.div
            role="dialog"
            aria-modal="true"
            data-slot="dialog-content"
            initial={{ opacity: 0, y: 10, scale: 0.97, filter: "blur(4px)" }}
            animate={{ opacity: 1, y: 0, scale: 1, filter: "blur(0px)", transition: DIALOG_ENTER }}
            exit={{ opacity: 0, y: 6, scale: 0.98, filter: "blur(2px)", transition: DIALOG_EXIT }}
            onClick={(e) => e.stopPropagation()}
            className="shadow-modal w-full max-w-[520px] overflow-hidden rounded-[8px] bg-[var(--popover)]"
          >
            <Command {...commandProps} onSelectItem={onClose} />
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}
