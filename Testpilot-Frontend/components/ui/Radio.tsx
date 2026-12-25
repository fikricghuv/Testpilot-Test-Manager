"use client";

import {
  createContext,
  forwardRef,
  useContext,
  useId,
  useState,
  type HTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
} from "react";
import { cx } from "@/components/ui/cx";

export type RadioProps = Omit<InputHTMLAttributes<HTMLInputElement>, "type">;

const Radio = forwardRef<HTMLInputElement, RadioProps>(function Radio(
  { className, ...props },
  ref,
) {
  return (
    <span className={cx("relative inline-flex shrink-0 items-center justify-center align-middle", className)}>
      <input
        ref={ref}
        type="radio"
        className={cx(
          "peer hit-area h-4 w-4 shrink-0 cursor-pointer appearance-none rounded-full bg-[var(--card)]",
          "shadow-[0_0_0_0.5px_rgb(0_0_0_/_0.18),0_1px_1px_0_rgb(0_0_0_/_0.06)]",
          "dark:shadow-[0_0_0_0.5px_rgb(255_255_255_/_0.22),0_1px_2px_0_rgb(0_0_0_/_0.4)]",
          "transition-[background-color,box-shadow,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.9]",
          "checked:bg-[var(--primary)] checked:shadow-primary",
          "focus-visible:outline-2 focus-visible:outline-[var(--ring)] focus-visible:outline-offset-2",
          "disabled:cursor-not-allowed disabled:opacity-45",
        )}
        {...props}
      />
      <span
        aria-hidden="true"
        className="pointer-events-none absolute h-1.5 w-1.5 scale-50 rounded-full bg-[var(--primary-foreground)] opacity-0 transition-[transform,opacity] duration-150 ease-[cubic-bezier(0.34,1.56,0.64,1)] peer-checked:scale-100 peer-checked:opacity-100"
      />
    </span>
  );
});

type RadioGroupContextValue = {
  name: string;
  value: string;
  onValueChange: (val: string) => void;
  disabled?: boolean;
};

const RadioGroupContext = createContext<RadioGroupContextValue | null>(null);

export interface RadioGroupProps extends Omit<HTMLAttributes<HTMLDivElement>, "onChange"> {
  name?: string;
  value?: string;
  defaultValue?: string;
  onValueChange?: (value: string) => void;
  disabled?: boolean;
}

export function RadioGroup({
  name,
  value,
  defaultValue = "",
  onValueChange,
  disabled,
  className,
  children,
  ...props
}: RadioGroupProps) {
  const autoName = useId();
  const [internal, setInternal] = useState(defaultValue);
  const current = value !== undefined ? value : internal;

  function handleChange(next: string) {
    if (value === undefined) setInternal(next);
    onValueChange?.(next);
  }

  return (
    <RadioGroupContext.Provider
      value={{ name: name ?? autoName, value: current, onValueChange: handleChange, disabled }}
    >
      <div role="radiogroup" data-slot="radio-group" className={cx("grid gap-2", className)} {...props}>
        {children}
      </div>
    </RadioGroupContext.Provider>
  );
}

export interface RadioGroupItemProps {
  value: string;
  label: ReactNode;
  description?: ReactNode;
  disabled?: boolean;
  className?: string;
}

export function RadioGroupItem({
  value,
  label,
  description,
  disabled,
  className,
}: RadioGroupItemProps) {
  const ctx = useContext(RadioGroupContext);
  if (!ctx) throw new Error("RadioGroupItem must be used within a RadioGroup");
  const isDisabled = disabled || ctx.disabled;

  return (
    <label
      className={cx(
        "flex items-start gap-2.5 text-[13px] font-medium leading-5 text-[var(--foreground)]",
        isDisabled ? "cursor-not-allowed opacity-55" : "cursor-pointer",
        className,
      )}
    >
      <Radio
        name={ctx.name}
        value={value}
        checked={ctx.value === value}
        disabled={isDisabled}
        onChange={() => ctx.onValueChange(value)}
        className="mt-0.5"
      />
      <span className="min-w-0 flex-1">
        <span className="block">{label}</span>
        {description && (
          <span className="mt-0.5 block text-[11px] font-medium leading-4 tracking-[0.02em] text-[var(--muted-foreground)]">
            {description}
          </span>
        )}
      </span>
    </label>
  );
}

export default Radio;
