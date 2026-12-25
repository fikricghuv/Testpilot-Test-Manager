import { forwardRef, type HTMLAttributes, type InputHTMLAttributes } from "react";
import { cx } from "@/components/ui/cx";

export function InputGroup({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      data-slot="input-group"
      className={cx(
        "field-surface flex h-8 w-full items-center overflow-hidden rounded-[var(--radius-control)] text-[13px] font-medium text-[var(--foreground)]",
        className,
      )}
      {...props}
    />
  );
}

export function InputGroupAddon({
  align = "inline-start",
  className,
  ...props
}: HTMLAttributes<HTMLSpanElement> & { align?: "inline-start" | "inline-end" }) {
  return (
    <span
      data-slot="input-group-addon"
      data-align={align}
      className={cx(
        "inline-flex h-full shrink-0 items-center gap-1 bg-[var(--muted-surface)]/55 px-2.5 text-[12px] font-medium text-[var(--muted-foreground)] select-none",
        align === "inline-start" ? "border-r-[0.5px] border-[var(--border)]" : "border-l-[0.5px] border-[var(--border)]",
        className,
      )}
      {...props}
    />
  );
}

export const InputGroupInput = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(
  function InputGroupInput({ className, ...props }, ref) {
    return (
      <input
        ref={ref}
        data-slot="input-group-input"
        className={cx(
          "h-full min-w-0 flex-1 bg-transparent px-2.5 text-[13px] font-medium text-[var(--foreground)] placeholder:text-[var(--muted-foreground)]/70 focus:outline-none disabled:cursor-not-allowed disabled:opacity-60",
          className,
        )}
        {...props}
      />
    );
  },
);
