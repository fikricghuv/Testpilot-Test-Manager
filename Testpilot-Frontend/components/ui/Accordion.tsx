"use client";

import {
  createContext,
  useContext,
  useState,
  type ButtonHTMLAttributes,
  type HTMLAttributes,
  type ReactNode,
} from "react";
import { AnimatePresence, motion } from "motion/react";
import { IconChevronDown } from "@tabler/icons-react";
import { cx } from "@/components/ui/cx";
import { EASE_OUT } from "@/lib/motion";

type AccordionContextValue = {
  openValues: string[];
  toggle: (value: string) => void;
};

const AccordionContext = createContext<AccordionContextValue | null>(null);
const AccordionItemContext = createContext<string>("");

export interface AccordionProps extends HTMLAttributes<HTMLDivElement> {
  type?: "single" | "multiple";
  defaultValue?: string | string[];
  value?: string | string[];
  onValueChange?: (value: string | string[]) => void;
}

export function Accordion({
  type = "single",
  defaultValue,
  value,
  onValueChange,
  className,
  children,
  ...props
}: AccordionProps) {
  const normalize = (v?: string | string[]): string[] =>
    v === undefined ? [] : Array.isArray(v) ? v : v ? [v] : [];

  const [internal, setInternal] = useState<string[]>(() => normalize(defaultValue));
  const openValues = value !== undefined ? normalize(value) : internal;

  function toggle(itemValue: string) {
    const isOpen = openValues.includes(itemValue);
    let next: string[];
    if (type === "multiple") {
      next = isOpen ? openValues.filter((v) => v !== itemValue) : [...openValues, itemValue];
    } else {
      next = isOpen ? [] : [itemValue];
    }
    if (value === undefined) setInternal(next);
    onValueChange?.(type === "multiple" ? next : (next[0] ?? ""));
  }

  return (
    <AccordionContext.Provider value={{ openValues, toggle }}>
      <div
        data-slot="accordion"
        className={cx("divide-y-[0.5px] divide-[var(--border)]", className)}
        {...props}
      >
        {children}
      </div>
    </AccordionContext.Provider>
  );
}

export function AccordionItem({
  value,
  className,
  children,
  ...props
}: HTMLAttributes<HTMLDivElement> & { value: string }) {
  return (
    <AccordionItemContext.Provider value={value}>
      <div data-slot="accordion-item" className={cx("py-0.5", className)} {...props}>
        {children}
      </div>
    </AccordionItemContext.Provider>
  );
}

export function AccordionTrigger({
  className,
  children,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement>) {
  const ctx = useContext(AccordionContext);
  const itemValue = useContext(AccordionItemContext);
  if (!ctx) throw new Error("AccordionTrigger must be used within Accordion");
  const isOpen = ctx.openValues.includes(itemValue);

  return (
    <button
      type="button"
      aria-expanded={isOpen}
      data-state={isOpen ? "open" : "closed"}
      onClick={() => ctx.toggle(itemValue)}
      className={cx(
        "flex w-full cursor-pointer items-center justify-between gap-3 py-3 text-left text-[13px] font-medium text-[var(--foreground)] transition-colors hover:text-[var(--foreground)]/80 focus-visible:outline-2 focus-visible:outline-[var(--ring)] focus-visible:outline-offset-2",
        className,
      )}
      {...props}
    >
      <span className="min-w-0 flex-1">{children}</span>
      <IconChevronDown
        size={15}
        stroke={1.8}
        aria-hidden="true"
        className={cx(
          "shrink-0 text-[var(--muted-foreground)] transition-transform duration-200 ease-[var(--ease-out)]",
          isOpen && "rotate-180",
        )}
      />
    </button>
  );
}

export function AccordionContent({
  className,
  children,
}: {
  className?: string;
  children: ReactNode;
}) {
  const ctx = useContext(AccordionContext);
  const itemValue = useContext(AccordionItemContext);
  if (!ctx) throw new Error("AccordionContent must be used within Accordion");
  const isOpen = ctx.openValues.includes(itemValue);

  return (
    <AnimatePresence initial={false}>
      {isOpen && (
        <motion.div
          data-slot="accordion-content"
          initial={{ height: 0, opacity: 0 }}
          animate={{ height: "auto", opacity: 1 }}
          exit={{ height: 0, opacity: 0 }}
          transition={{ duration: 0.2, ease: EASE_OUT }}
          className="overflow-hidden"
        >
          <div className={cx("pb-3 text-[13px] leading-5 text-pretty text-[var(--muted-foreground)]", className)}>
            {children}
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
