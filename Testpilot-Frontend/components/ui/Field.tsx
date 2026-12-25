import type { HTMLAttributes, LabelHTMLAttributes } from "react";
import { cx } from "@/components/ui/cx";

export function Field({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div data-slot="field" className={cx("space-y-1.5", className)} {...props} />;
}

export function FieldLabel({ className, ...props }: LabelHTMLAttributes<HTMLLabelElement>) {
  return <label data-slot="field-label" className={cx("block text-[13px] font-medium leading-5 text-[var(--foreground)]", className)} {...props} />;
}

export function FieldHint({ className, ...props }: HTMLAttributes<HTMLParagraphElement>) {
  return <p data-slot="field-description" className={cx("text-[11px] font-medium leading-4 tracking-[0.02em] text-pretty text-[var(--muted-foreground)]", className)} {...props} />;
}

export function FieldError({ className, ...props }: HTMLAttributes<HTMLParagraphElement>) {
  return <p data-slot="field-error" className={cx("text-[11px] font-medium leading-4 tracking-[0.02em] text-[var(--destructive)]", className)} role="alert" {...props} />;
}
