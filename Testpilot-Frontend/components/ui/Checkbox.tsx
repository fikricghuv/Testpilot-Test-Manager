"use client";

import { forwardRef, type InputHTMLAttributes } from "react";
import { IconMinus } from "@tabler/icons-react";
import { cx } from "@/components/ui/cx";

export interface CheckboxProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "type"> {
  indeterminate?: boolean;
}

const Checkbox = forwardRef<HTMLInputElement, CheckboxProps>(function Checkbox(
  { className, indeterminate = false, checked, disabled, ...props },
  ref,
) {
  return (
    <span className={cx("relative inline-flex shrink-0 items-center justify-center align-middle", className)}>
      <input
        ref={(el) => {
          if (el) el.indeterminate = indeterminate;
          if (typeof ref === "function") ref(el);
          else if (ref) ref.current = el;
        }}
        type="checkbox"
        checked={checked}
        disabled={disabled}
        className={cx(
          "peer hit-area h-4 w-4 shrink-0 cursor-pointer appearance-none rounded-[4px] bg-[var(--card)]",
          "shadow-[0_0_0_0.5px_rgb(0_0_0_/_0.18),0_1px_1px_0_rgb(0_0_0_/_0.06)]",
          "dark:shadow-[0_0_0_0.5px_rgb(255_255_255_/_0.22),0_1px_2px_0_rgb(0_0_0_/_0.4)]",
          "transition-[background-color,box-shadow,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.9]",
          "checked:bg-[var(--primary)] checked:shadow-primary",
          "indeterminate:bg-[var(--primary)] indeterminate:shadow-primary",
          "focus-visible:outline-2 focus-visible:outline-[var(--ring)] focus-visible:outline-offset-2",
          "disabled:cursor-not-allowed disabled:opacity-45",
        )}
        {...props}
      />
      <svg
        viewBox="0 0 12 12"
        fill="none"
        aria-hidden="true"
        className="pointer-events-none absolute h-3 w-3 text-[var(--primary-foreground)] opacity-0 transition-opacity duration-100 peer-checked:opacity-100 [&>path]:[stroke-dasharray:18] [&>path]:[stroke-dashoffset:18] peer-checked:[&>path]:[stroke-dashoffset:0]"
      >
        <path
          d="M2.5 6.3L4.9 8.7L9.5 3.5"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          className="transition-[stroke-dashoffset] duration-150 ease-[var(--ease-out)]"
        />
      </svg>
      {indeterminate && (
        <IconMinus
          size={11}
          stroke={2.8}
          aria-hidden="true"
          className="pointer-events-none absolute text-[var(--primary-foreground)]"
        />
      )}
    </span>
  );
});

export default Checkbox;
