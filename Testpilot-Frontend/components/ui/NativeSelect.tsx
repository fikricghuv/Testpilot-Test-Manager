import { forwardRef, type SelectHTMLAttributes } from "react";
import { cx } from "@/components/ui/cx";

export interface NativeSelectProps extends Omit<SelectHTMLAttributes<HTMLSelectElement>, "size"> {
  size?: "sm" | "md" | "lg";
}

const SIZE_CLASSES = {
  sm: "h-7 text-[12px]",
  md: "h-8 text-[13px]",
  lg: "h-9 text-[13px]",
} as const;

const NativeSelect = forwardRef<HTMLSelectElement, NativeSelectProps>(function NativeSelect(
  { size = "md", className, ...props },
  ref,
) {
  return (
    <select
      ref={ref}
      data-slot="native-select"
      className={cx(
        "field-surface w-full cursor-pointer rounded-[var(--radius-control)] pl-3 pr-8 font-medium text-[var(--foreground)] focus:outline-none disabled:cursor-not-allowed disabled:opacity-60",
        SIZE_CLASSES[size],
        className,
      )}
      {...props}
    />
  );
});

export default NativeSelect;
