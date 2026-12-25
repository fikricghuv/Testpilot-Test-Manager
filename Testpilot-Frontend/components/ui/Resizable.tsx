"use client";

import { useRef, useState, type ReactNode } from "react";
import { IconGripVertical } from "@tabler/icons-react";
import { cx } from "@/components/ui/cx";

export interface ResizableSplitProps {
  left: ReactNode;
  right: ReactNode;
  defaultRatio?: number;
  minRatio?: number;
  maxRatio?: number;
  withHandle?: boolean;
  className?: string;
}

/**
 * Tactile horizontal split panel with pointer-drag resizing and hairline divider.
 */
export function ResizableSplit({
  left,
  right,
  defaultRatio = 50,
  minRatio = 20,
  maxRatio = 80,
  withHandle = true,
  className,
}: ResizableSplitProps) {
  const [ratio, setRatio] = useState(defaultRatio);
  const [dragging, setDragging] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  function startDrag(e: React.PointerEvent<HTMLDivElement>) {
    const container = containerRef.current;
    if (!container) return;
    e.preventDefault();
    setDragging(true);
    const rect = container.getBoundingClientRect();

    const onMove = (ev: PointerEvent) => {
      const next = ((ev.clientX - rect.left) / rect.width) * 100;
      setRatio(Math.min(maxRatio, Math.max(minRatio, next)));
    };
    const onUp = () => {
      setDragging(false);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  }

  return (
    <div
      ref={containerRef}
      data-slot="resizable-panel-group"
      className={cx("flex h-full w-full min-w-0 overflow-hidden", dragging && "select-none", className)}
    >
      <div data-slot="resizable-panel" className="min-w-0 overflow-auto" style={{ width: `${ratio}%` }}>
        {left}
      </div>
      <div
        role="separator"
        aria-orientation="vertical"
        aria-valuenow={Math.round(ratio)}
        aria-valuemin={minRatio}
        aria-valuemax={maxRatio}
        tabIndex={0}
        onPointerDown={startDrag}
        onKeyDown={(e) => {
          if (e.key === "ArrowLeft") setRatio((r) => Math.max(minRatio, r - 2));
          if (e.key === "ArrowRight") setRatio((r) => Math.min(maxRatio, r + 2));
        }}
        data-slot="resizable-handle"
        className={cx(
          "group relative flex w-2 shrink-0 cursor-col-resize items-center justify-center focus-visible:outline-none",
          "before:absolute before:inset-y-0 before:left-1/2 before:w-[0.5px] before:-translate-x-1/2 before:bg-[var(--border)] before:transition-colors hover:before:w-[2px] hover:before:bg-[var(--ring)]",
          dragging && "before:w-[2px] before:bg-[var(--primary)]",
        )}
      >
        {withHandle && (
          <span className="shadow-button relative z-10 flex h-6 w-3.5 items-center justify-center rounded-[4px] bg-[var(--card)] text-[var(--muted-foreground)] transition-colors group-hover:text-[var(--foreground)]">
            <IconGripVertical size={11} stroke={1.8} />
          </span>
        )}
      </div>
      <div data-slot="resizable-panel" className="min-w-0 flex-1 overflow-auto">
        {right}
      </div>
    </div>
  );
}
