import type { HTMLAttributes } from "react";
import { cx } from "@/components/ui/cx";

export interface ScrollAreaProps extends HTMLAttributes<HTMLDivElement> {
  orientation?: "vertical" | "horizontal" | "both";
  hideScrollbar?: boolean;
}

export function ScrollArea({
  orientation = "vertical",
  hideScrollbar = false,
  className,
  ...props
}: ScrollAreaProps) {
  return (
    <div
      data-slot="scroll-area"
      className={cx(
        "overscroll-contain",
        orientation === "vertical" && "overflow-y-auto overflow-x-hidden",
        orientation === "horizontal" && "overflow-x-auto overflow-y-hidden",
        orientation === "both" && "overflow-auto",
        hideScrollbar && "no-scrollbar",
        className,
      )}
      {...props}
    />
  );
}
