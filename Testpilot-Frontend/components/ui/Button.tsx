import type { ButtonHTMLAttributes } from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cx } from "@/components/ui/cx";

const buttonVariants = cva(
  [
    "inline-flex items-center justify-center gap-1.5 whitespace-nowrap font-medium",
    "transition-[background-color,box-shadow,color,opacity,transform] duration-150 ease-[var(--ease-out)]",
    "focus:outline-none focus-visible:outline-2 focus-visible:outline-[var(--ring)] focus-visible:outline-offset-2",
    "cursor-pointer disabled:cursor-not-allowed disabled:opacity-50",
    "active:scale-[0.97]",
  ],
  {
    variants: {
      variant: {
        // Vega single primary action per surface
        primary:
          "bg-[var(--primary)] text-[var(--primary-foreground)] shadow-primary hover:opacity-92",
        default:
          "bg-[var(--primary)] text-[var(--primary-foreground)] shadow-primary hover:opacity-92",
        // Vega raised white secondary/outline button (never grey fill in light mode)
        secondary:
          "bg-[var(--secondary)] text-[var(--secondary-foreground)] shadow-button hover:bg-[var(--accent)]",
        outline:
          "bg-[var(--secondary)] text-[var(--secondary-foreground)] shadow-button hover:bg-[var(--accent)]",
        // Quiet toolbar / icon button
        ghost:
          "bg-transparent text-[var(--muted-foreground)] hover:bg-[var(--accent)] hover:text-[var(--foreground)]",
        // Vega destructive trigger: white raised with red text
        danger:
          "bg-[var(--secondary)] text-[var(--destructive)] shadow-button hover:bg-[var(--error-soft)]",
        destructive:
          "bg-[var(--secondary)] text-[var(--destructive)] shadow-button hover:bg-[var(--error-soft)]",
        // Solid red reserved ONLY for final destructive confirmation (ConfirmModal / AlertDialogAction)
        destructiveSolid:
          "bg-[#ce2c31] text-white shadow-primary hover:bg-[#b8252a] dark:bg-[#e5484d] dark:text-white dark:hover:bg-[#ec5d5e]",
        // AI & telemetry actions: quiet raised surface
        ai: "bg-[var(--secondary)] text-[var(--foreground)] shadow-button hover:bg-[var(--accent)]",
        confidence:
          "bg-[var(--secondary)] text-[var(--foreground)] shadow-button hover:bg-[var(--accent)]",
      },
      size: {
        xs: "h-6 rounded-[6px] px-2 text-[11px] tracking-[0.01em]",
        sm: "h-8 rounded-[6px] px-3 text-[13px]",
        md: "h-9 rounded-[6px] px-3.5 text-[13px]",
        lg: "h-10 rounded-[6px] px-4 text-[14px]",
        icon: "h-8 w-8 rounded-[6px]",
        "icon-sm": "h-7 w-7 rounded-[6px]",
      },
      fullWidth: {
        true: "w-full",
      },
    },
    defaultVariants: {
      variant: "primary",
      size: "md",
    },
  },
);

type ButtonVariant = NonNullable<VariantProps<typeof buttonVariants>["variant"]>;
type ButtonSize = NonNullable<VariantProps<typeof buttonVariants>["size"]>;

export type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant;
  size?: ButtonSize;
  fullWidth?: boolean;
};

export { buttonVariants };

export default function Button({
  className,
  variant = "primary",
  size = "md",
  fullWidth = false,
  type = "button",
  ...props
}: ButtonProps) {
  return (
    <button
      type={type}
      className={cx(buttonVariants({ variant, size, fullWidth }), className)}
      {...props}
    />
  );
}
