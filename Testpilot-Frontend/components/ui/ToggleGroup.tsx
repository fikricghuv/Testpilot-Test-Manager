"use client";

import {
  createContext,
  useContext,
  useId,
  useState,
  type ButtonHTMLAttributes,
  type HTMLAttributes,
} from "react";
import { motion } from "motion/react";
import { cx } from "@/components/ui/cx";
import { SPRING_PILL } from "@/lib/motion";

type ToggleGroupContextValue = {
  type: "single" | "multiple";
  values: string[];
  toggle: (val: string) => void;
  size: "xs" | "sm" | "md";
  layoutId: string;
  disabled?: boolean;
};

const ToggleGroupContext = createContext<ToggleGroupContextValue | null>(null);

export interface ToggleGroupSingleProps extends Omit<HTMLAttributes<HTMLDivElement>, "onChange"> {
  type?: "single";
  value?: string;
  defaultValue?: string;
  onValueChange?: (value: string) => void;
  size?: "xs" | "sm" | "md";
  disabled?: boolean;
}

export interface ToggleGroupMultipleProps extends Omit<HTMLAttributes<HTMLDivElement>, "onChange"> {
  type: "multiple";
  value?: string[];
  defaultValue?: string[];
  onValueChange?: (value: string[]) => void;
  size?: "xs" | "sm" | "md";
  disabled?: boolean;
}

export type ToggleGroupProps = ToggleGroupSingleProps | ToggleGroupMultipleProps;

export function ToggleGroup(props: ToggleGroupProps) {
  const layoutId = useId();
  const {
    type = "single",
    size = "sm",
    disabled,
    className,
    children,
  } = props;

  const [internalSingle, setInternalSingle] = useState<string>(
    props.type === "multiple" ? "" : (props.defaultValue ?? ""),
  );
  const [internalMulti, setInternalMulti] = useState<string[]>(
    props.type === "multiple" ? (props.defaultValue ?? []) : [],
  );

  const values =
    props.type === "multiple"
      ? props.value !== undefined
        ? props.value
        : internalMulti
      : [props.value !== undefined ? props.value : internalSingle].filter(Boolean);

  function toggle(itemValue: string) {
    if (disabled) return;
    if (props.type === "multiple") {
      const current = props.value !== undefined ? props.value : internalMulti;
      const next = current.includes(itemValue)
        ? current.filter((v) => v !== itemValue)
        : [...current, itemValue];
      if (props.value === undefined) setInternalMulti(next);
      props.onValueChange?.(next);
    } else {
      const current = props.value !== undefined ? props.value : internalSingle;
      if (current === itemValue) return;
      if (props.value === undefined) setInternalSingle(itemValue);
      props.onValueChange?.(itemValue);
    }
  }

  return (
    <ToggleGroupContext.Provider
      value={{
        type,
        values,
        toggle,
        size,
        layoutId: `toggle-group-pill-${layoutId}`,
        disabled,
      }}
    >
      <div
        role="group"
        data-slot="toggle-group"
        className={cx(
          "inline-flex items-center gap-0.5 rounded-[8px] bg-[var(--muted-surface)] p-0.5",
          className,
        )}
      >
        {children}
      </div>
    </ToggleGroupContext.Provider>
  );
}

const ITEM_SIZES = {
  xs: "h-6 px-2 text-[11px]",
  sm: "h-7 px-2.5 text-[12px]",
  md: "h-8 px-3 text-[13px]",
} as const;

export interface ToggleGroupItemProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  value: string;
}

export function ToggleGroupItem({
  value,
  disabled,
  className,
  children,
  onClick,
  ...props
}: ToggleGroupItemProps) {
  const ctx = useContext(ToggleGroupContext);
  if (!ctx) {
    throw new Error("ToggleGroupItem must be used within a ToggleGroup");
  }

  const isOn = ctx.values.includes(value);
  const isDisabled = disabled || ctx.disabled;

  return (
    <button
      type="button"
      aria-pressed={isOn}
      disabled={isDisabled}
      data-slot="toggle-group-item"
      data-state={isOn ? "on" : "off"}
      onClick={(e) => {
        ctx.toggle(value);
        onClick?.(e);
      }}
      className={cx(
        "relative inline-flex cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-[6px] font-medium",
        "transition-colors duration-150 ease-[var(--ease-out)] active:scale-[0.97]",
        "focus-visible:outline-2 focus-visible:outline-[var(--ring)] focus-visible:outline-offset-2",
        "disabled:cursor-not-allowed disabled:opacity-45",
        ITEM_SIZES[ctx.size],
        isOn ? "text-[var(--foreground)]" : "text-[var(--muted-foreground)] hover:text-[var(--foreground)]",
        className,
      )}
      {...props}
    >
      {isOn &&
        (ctx.type === "single" ? (
          <motion.span
            layoutId={ctx.layoutId}
            transition={SPRING_PILL}
            aria-hidden="true"
            className="shadow-button pointer-events-none absolute inset-0 rounded-[6px] bg-[var(--card)] dark:bg-[var(--secondary)]"
          />
        ) : (
          <span
            aria-hidden="true"
            className="shadow-button pointer-events-none absolute inset-0 rounded-[6px] bg-[var(--card)] dark:bg-[var(--secondary)]"
          />
        ))}
      <span className="relative z-10 inline-flex items-center gap-1.5">{children}</span>
    </button>
  );
}
