import { forwardRef, type TextareaHTMLAttributes } from "react";
import { cx } from "@/components/ui/cx";

export type TextareaProps = TextareaHTMLAttributes<HTMLTextAreaElement>;

const Textarea = forwardRef<HTMLTextAreaElement, TextareaProps>(
  function Textarea({ className, ...props }, ref) {
    return (
      <textarea
        ref={ref}
        className={cx(
          "field-surface w-full rounded-[var(--radius-control)] px-3 py-2 text-[13px] font-medium leading-5 text-[var(--foreground)] placeholder:text-[var(--muted-foreground)]/70",
          "focus:outline-none",
          "disabled:cursor-not-allowed disabled:opacity-60",
          className,
        )}
        {...props}
      />
    );
  }
);

export default Textarea;
