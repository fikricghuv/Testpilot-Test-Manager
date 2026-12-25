"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { AnimatePresence, motion } from "motion/react";
import { IconChevronDown } from "@tabler/icons-react";
import { cx } from "@/components/ui/cx";
import { POPUP_ENTER, POPUP_EXIT } from "@/lib/motion";

export interface NavigationMenuLinkItem {
  title: string;
  href: string;
  description?: string;
  icon?: ReactNode;
}

export interface NavigationMenuItemConfig {
  id: string;
  label: string;
  href?: string;
  links?: NavigationMenuLinkItem[];
}

export interface NavigationMenuProps {
  items: NavigationMenuItemConfig[];
  className?: string;
}

export function NavigationMenu({ items, className }: NavigationMenuProps) {
  const [openId, setOpenId] = useState<string | null>(null);
  const closeTimerRef = useRef<number | null>(null);
  const rootRef = useRef<HTMLElement>(null);

  function cancelClose() {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  }

  function scheduleClose() {
    cancelClose();
    closeTimerRef.current = window.setTimeout(() => setOpenId(null), 130);
  }

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setOpenId(null);
    }
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      cancelClose();
    };
  }, []);

  return (
    <nav
      ref={rootRef}
      aria-label="Main navigation"
      data-slot="navigation-menu"
      className={cx("relative inline-flex items-center gap-1", className)}
    >
      {items.map((item) => {
        const hasPanel = Boolean(item.links && item.links.length > 0);
        const isOpen = openId === item.id;

        if (!hasPanel && item.href) {
          return (
            <Link
              key={item.id}
              href={item.href}
              className="inline-flex h-8 items-center rounded-[6px] px-3 text-[13px] font-medium text-[var(--muted-foreground)] transition-colors duration-150 hover:bg-[var(--accent)] hover:text-[var(--foreground)]"
            >
              {item.label}
            </Link>
          );
        }

        return (
          <div
            key={item.id}
            className="relative"
            onMouseEnter={() => {
              cancelClose();
              setOpenId(item.id);
            }}
            onMouseLeave={scheduleClose}
          >
            <button
              type="button"
              aria-expanded={isOpen}
              onClick={() => setOpenId(isOpen ? null : item.id)}
              className={cx(
                "inline-flex h-8 cursor-pointer items-center gap-1 rounded-[6px] px-3 text-[13px] font-medium transition-colors duration-150",
                isOpen
                  ? "bg-[var(--accent)] text-[var(--foreground)]"
                  : "text-[var(--muted-foreground)] hover:bg-[var(--accent)] hover:text-[var(--foreground)]",
              )}
            >
              <span>{item.label}</span>
              <IconChevronDown
                size={13}
                stroke={1.8}
                className={cx(
                  "transition-transform duration-150 ease-[var(--ease-out)]",
                  isOpen && "rotate-180",
                )}
              />
            </button>

            <AnimatePresence>
              {isOpen && item.links && (
                <motion.div
                  data-slot="navigation-menu-content"
                  initial={{ opacity: 0, scale: 0.97, y: -4 }}
                  animate={{ opacity: 1, scale: 1, y: 0, transition: POPUP_ENTER }}
                  exit={{ opacity: 0, scale: 0.97, y: -4, transition: POPUP_EXIT }}
                  style={{ transformOrigin: "top left" }}
                  onMouseEnter={cancelClose}
                  onMouseLeave={scheduleClose}
                  className="shadow-menu absolute left-0 top-[calc(100%+6px)] z-40 w-[300px] rounded-[8px] bg-[var(--popover)] p-1.5 text-[var(--popover-foreground)]"
                >
                  <div className="grid gap-0.5">
                    {item.links.map((link) => (
                      <Link
                        key={link.href}
                        href={link.href}
                        onClick={() => setOpenId(null)}
                        className="flex items-start gap-2.5 rounded-[6px] px-2.5 py-2 transition-colors duration-100 hover:bg-[var(--accent)]"
                      >
                        {link.icon && (
                          <span className="mt-0.5 shrink-0 text-[var(--muted-foreground)]">
                            {link.icon}
                          </span>
                        )}
                        <span className="min-w-0 flex-1">
                          <span className="block text-[13px] font-medium leading-5 text-[var(--foreground)]">
                            {link.title}
                          </span>
                          {link.description && (
                            <span className="block text-[11.5px] leading-4 text-pretty text-[var(--muted-foreground)]">
                              {link.description}
                            </span>
                          )}
                        </span>
                      </Link>
                    ))}
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        );
      })}
    </nav>
  );
}
