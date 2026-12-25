import { forwardRef, type InputHTMLAttributes } from "react";
import { cx } from "@/components/ui/cx";

export type InputProps = InputHTMLAttributes<HTMLInputElement>;

const Input = forwardRef<HTMLInputElement, InputProps>(function Input({ className, ...props }, ref) {
  return (
    <input
      ref={ref}
      className={cx(
        "field-surface h-8 w-full rounded-[var(--radius-control)] px-3 text-[13px] font-medium text-[var(--foreground)] placeholder:text-[var(--muted-foreground)]/70",
        "focus:outline-none",
        "disabled:cursor-not-allowed disabled:opacity-60",
        className,
      )}
      {...props}
    />
  );
});

export default Input;
