"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "motion/react";
import { cx } from "@/components/ui/cx";
import { POPUP_ENTER, POPUP_EXIT } from "@/lib/motion";

export interface ContextMenuItemConfig {
  id: string;
  label: ReactNode;
  shortcut?: ReactNode;
  destructive?: boolean;
  disabled?: boolean;
  separatorBefore?: boolean;
  onSelect: () => void;
}

export interface ContextMenuProps {
  items: ContextMenuItemConfig[];
  children: ReactNode;
  className?: string;
}

export function ContextMenu({ items, children, className }: ContextMenuProps) {
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!pos) return;
    function onOutside(e: MouseEvent) {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setPos(null);
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setPos(null);
    }
    function onScroll() {
      setPos(null);
    }
    document.addEventListener("mousedown", onOutside);
    document.addEventListener("keydown", onKey);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      document.removeEventListener("mousedown", onOutside);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [pos]);

  function handleContextMenu(e: React.MouseEvent<HTMLDivElement>) {
    e.preventDefault();
    const menuWidth = 200;
    const menuHeight = items.length * 34 + 12;
    const x = Math.min(e.clientX, window.innerWidth - menuWidth - 8);
    const y = Math.min(e.clientY, window.innerHeight - menuHeight - 8);
    setPos({ x: Math.max(8, x), y: Math.max(8, y) });
  }

  return (
    <div data-slot="context-menu" onContextMenu={handleContextMenu} className={className}>
      {children}
      {typeof document !== "undefined" &&
        createPortal(
          <AnimatePresence>
            {pos && (
              <motion.div
                ref={menuRef}
                role="menu"
                data-slot="context-menu-content"
                initial={{ opacity: 0, scale: 0.96 }}
                animate={{ opacity: 1, scale: 1, transition: POPUP_ENTER }}
                exit={{ opacity: 0, scale: 0.96, transition: POPUP_EXIT }}
                style={{
                  position: "fixed",
                  left: pos.x,
                  top: pos.y,
                  transformOrigin: "top left",
                }}
                className="shadow-menu z-[130] min-w-[190px] rounded-[8px] bg-[var(--popover)] p-1 text-[var(--popover-foreground)]"
              >
                {items.map((item) => (
                  <div key={item.id}>
                    {item.separatorBefore && (
                      <div role="separator" className="my-1 h-[0.5px] bg-[var(--border)]" />
                    )}
                    <button
                      type="button"
                      role="menuitem"
                      disabled={item.disabled}
                      onClick={() => {
                        setPos(null);
                        item.onSelect();
                      }}
                      className={cx(
                        "flex w-full cursor-pointer items-center justify-between gap-2 rounded-[4px] px-2.5 py-1.5 text-left text-[13px] font-medium transition-colors duration-100 disabled:cursor-not-allowed disabled:opacity-45",
                        item.destructive
                          ? "text-[var(--destructive)] hover:bg-[var(--error-soft)]"
                          : "text-[var(--popover-foreground)] hover:bg-[var(--accent)]",
                      )}
                    >
                      <span className="inline-flex min-w-0 flex-1 items-center gap-2 truncate">{item.label}</span>
                      {item.shortcut && (
                        <span className="shrink-0 font-mono text-[11px] text-[var(--muted-foreground)]">
                          {item.shortcut}
                        </span>
                      )}
                    </button>
                  </div>
                ))}
              </motion.div>
            )}
          </AnimatePresence>,
          document.body,
        )}
    </div>
  );
}
