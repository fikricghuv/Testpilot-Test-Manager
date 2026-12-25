"use client";

import { Children, useRef, useState, type ReactNode } from "react";
import { IconChevronLeft, IconChevronRight } from "@tabler/icons-react";
import { cx } from "@/components/ui/cx";

export interface CarouselProps {
  children: ReactNode;
  showDots?: boolean;
  className?: string;
}

export function Carousel({ children, showDots = true, className }: CarouselProps) {
  const items = Children.toArray(children);
  const trackRef = useRef<HTMLDivElement>(null);
  const [index, setIndex] = useState(0);

  function goTo(next: number) {
    const clamped = Math.max(0, Math.min(items.length - 1, next));
    setIndex(clamped);
    const el = trackRef.current;
    if (el) {
      el.scrollTo({ left: clamped * el.clientWidth, behavior: "smooth" });
    }
  }

  return (
    <div data-slot="carousel" className={cx("relative", className)}>
      <div
        ref={trackRef}
        onScroll={(e) => {
          const el = e.currentTarget;
          if (el.clientWidth > 0) {
            setIndex(Math.round(el.scrollLeft / el.clientWidth));
          }
        }}
        className="no-scrollbar flex snap-x snap-mandatory overflow-x-auto scroll-smooth"
      >
        {items.map((child, i) => (
          <div key={i} className="w-full shrink-0 snap-center">
            {child}
          </div>
        ))}
      </div>

      {items.length > 1 && (
        <>
          <button
            type="button"
            aria-label="Previous slide"
            disabled={index <= 0}
            onClick={() => goTo(index - 1)}
            className="shadow-button hit-area absolute left-2 top-1/2 flex h-7 w-7 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full bg-[var(--card)]/95 text-[var(--foreground)] transition-[background-color,transform,opacity] duration-150 hover:bg-[var(--card)] active:scale-[0.94] disabled:pointer-events-none disabled:opacity-35"
          >
            <IconChevronLeft size={15} stroke={1.9} />
          </button>
          <button
            type="button"
            aria-label="Next slide"
            disabled={index >= items.length - 1}
            onClick={() => goTo(index + 1)}
            className="shadow-button hit-area absolute right-2 top-1/2 flex h-7 w-7 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full bg-[var(--card)]/95 text-[var(--foreground)] transition-[background-color,transform,opacity] duration-150 hover:bg-[var(--card)] active:scale-[0.94] disabled:pointer-events-none disabled:opacity-35"
          >
            <IconChevronRight size={15} stroke={1.9} />
          </button>
        </>
      )}

      {showDots && items.length > 1 && (
        <div className="mt-2.5 flex items-center justify-center gap-1.5">
          {items.map((_, i) => (
            <button
              key={i}
              type="button"
              aria-label={`Go to slide ${i + 1}`}
              aria-current={i === index ? "true" : undefined}
              onClick={() => goTo(i)}
              className={cx(
                "h-1.5 cursor-pointer rounded-full transition-[width,background-color] duration-200 ease-[var(--ease-out)]",
                i === index ? "w-4 bg-[var(--primary)]" : "w-1.5 bg-[var(--border-strong)] hover:bg-[var(--muted-foreground)]",
              )}
            />
          ))}
        </div>
      )}
    </div>
  );
}
