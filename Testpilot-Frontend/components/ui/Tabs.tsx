"use client";

import { createContext, useContext, useId, type ButtonHTMLAttributes, type HTMLAttributes } from "react";
import { motion } from "motion/react";
import { cx } from "@/components/ui/cx";
import { SPRING_PILL } from "@/lib/motion";

const TabsLayoutContext = createContext<string>("tabs-pill");

export function TabsList({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  const layoutId = useId();
  return (
    <TabsLayoutContext.Provider value={`tabs-pill-${layoutId}`}>
      <div
        role="tablist"
        data-slot="tabs-list"
        className={cx(
          "inline-flex items-center gap-0.5 rounded-[8px] bg-[var(--muted-surface)] p-0.5 text-[var(--muted-foreground)]",
          className,
        )}
        {...props}
      />
    </TabsLayoutContext.Provider>
  );
}

export interface TabsTriggerProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  active?: boolean;
}

export function TabsTrigger({
  active = false,
  className,
  type = "button",
  children,
  ...props
}: TabsTriggerProps) {
  const pillLayoutId = useContext(TabsLayoutContext);

  return (
    <button
      type={type}
      role="tab"
      aria-selected={active}
      data-state={active ? "active" : "inactive"}
      className={cx(
        "relative inline-flex h-7 cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-[6px] px-2.5 text-[13px] font-medium",
        "transition-colors duration-150 ease-[var(--ease-out)] active:scale-[0.98]",
        "focus-visible:outline-2 focus-visible:outline-[var(--ring)] focus-visible:outline-offset-2",
        "disabled:cursor-not-allowed disabled:opacity-45",
        active ? "text-[var(--foreground)]" : "text-[var(--muted-foreground)] hover:text-[var(--foreground)]",
        className,
      )}
      {...props}
    >
      {active && (
        <motion.span
          layoutId={pillLayoutId}
          transition={SPRING_PILL}
          aria-hidden="true"
          className="shadow-button pointer-events-none absolute inset-0 rounded-[6px] bg-[var(--card)] dark:bg-[var(--secondary)]"
        />
      )}
      <span className="relative z-10 inline-flex items-center gap-1.5">{children}</span>
    </button>
  );
}
