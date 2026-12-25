"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { AnimatePresence, motion } from "motion/react";
import { cx } from "@/components/ui/cx";
import { POPUP_ENTER, POPUP_EXIT } from "@/lib/motion";

export interface MenubarItemConfig {
  id: string;
  label: ReactNode;
  shortcut?: ReactNode;
  destructive?: boolean;
  disabled?: boolean;
  separatorBefore?: boolean;
  onSelect: () => void;
}

export interface MenubarMenuConfig {
  id: string;
  label: string;
  items: MenubarItemConfig[];
}

export interface MenubarProps {
  menus: MenubarMenuConfig[];
  className?: string;
}

export function Menubar({ menus, className }: MenubarProps) {
  const [openId, setOpenId] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!openId) return;
    function onOutside(e: MouseEvent) {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpenId(null);
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setOpenId(null);
    }
    document.addEventListener("mousedown", onOutside);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onOutside);
      document.removeEventListener("keydown", onKey);
    };
  }, [openId]);

  return (
    <div
      ref={rootRef}
      role="menubar"
      data-slot="menubar"
      className={cx(
        "shadow-button inline-flex items-center gap-0.5 rounded-[8px] bg-[var(--card)] p-1",
        className,
      )}
    >
      {menus.map((menu) => {
        const isOpen = openId === menu.id;
        return (
          <div key={menu.id} className="relative">
            <button
              type="button"
              role="menuitem"
              aria-haspopup="menu"
              aria-expanded={isOpen}
              onClick={() => setOpenId(isOpen ? null : menu.id)}
              onMouseEnter={() => {
                if (openId !== null) setOpenId(menu.id);
              }}
              className={cx(
                "flex h-7 cursor-pointer items-center rounded-[5px] px-2.5 text-[13px] font-medium transition-colors duration-100",
                isOpen
                  ? "bg-[var(--accent)] text-[var(--foreground)]"
                  : "text-[var(--foreground)] hover:bg-[var(--accent)]",
              )}
            >
              {menu.label}
            </button>

            <AnimatePresence>
              {isOpen && (
                <motion.div
                  role="menu"
                  data-slot="menubar-content"
                  initial={{ opacity: 0, scale: 0.97, y: -4 }}
                  animate={{ opacity: 1, scale: 1, y: 0, transition: POPUP_ENTER }}
                  exit={{ opacity: 0, scale: 0.97, y: -4, transition: POPUP_EXIT }}
                  style={{ transformOrigin: "top left" }}
                  className="shadow-menu absolute left-0 top-[calc(100%+6px)] z-40 min-w-[180px] rounded-[8px] bg-[var(--popover)] p-1 text-[var(--popover-foreground)]"
                >
                  {menu.items.map((item) => (
                    <div key={item.id}>
                      {item.separatorBefore && (
                        <div role="separator" className="my-1 h-[0.5px] bg-[var(--border)]" />
                      )}
                      <button
                        type="button"
                        role="menuitem"
                        disabled={item.disabled}
                        onClick={() => {
                          setOpenId(null);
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
            </AnimatePresence>
          </div>
        );
      })}
    </div>
  );
}
