"use client";

import { useMemo, useState } from "react";
import { IconChevronLeft, IconChevronRight } from "@tabler/icons-react";
import { cx } from "@/components/ui/cx";

const WEEKDAYS = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"] as const;
const MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
] as const;

export interface CalendarProps {
  selected?: Date | null;
  onSelect?: (date: Date) => void;
  minDate?: Date;
  maxDate?: Date;
  className?: string;
}

function isSameDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

function stripTime(d: Date): number {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

export default function Calendar({
  selected,
  onSelect,
  minDate,
  maxDate,
  className,
}: CalendarProps) {
  const initial = selected ?? new Date();
  const [viewYear, setViewYear] = useState(initial.getFullYear());
  const [viewMonth, setViewMonth] = useState(initial.getMonth());
  const today = useMemo(() => new Date(), []);

  const days = useMemo(() => {
    const firstDay = new Date(viewYear, viewMonth, 1).getDay();
    const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
    const cells: Array<Date | null> = [];
    for (let i = 0; i < firstDay; i++) cells.push(null);
    for (let day = 1; day <= daysInMonth; day++) {
      cells.push(new Date(viewYear, viewMonth, day));
    }
    return cells;
  }, [viewYear, viewMonth]);

  function prevMonth() {
    if (viewMonth === 0) {
      setViewMonth(11);
      setViewYear((y) => y - 1);
    } else {
      setViewMonth((m) => m - 1);
    }
  }

  function nextMonth() {
    if (viewMonth === 11) {
      setViewMonth(0);
      setViewYear((y) => y + 1);
    } else {
      setViewMonth((m) => m + 1);
    }
  }

  const minMs = minDate ? stripTime(minDate) : null;
  const maxMs = maxDate ? stripTime(maxDate) : null;

  return (
    <div
      data-slot="calendar"
      className={cx("w-[252px] select-none p-2.5 text-[var(--foreground)]", className)}
    >
      <div className="mb-2 flex items-center justify-between gap-1">
        <button
          type="button"
          onClick={prevMonth}
          aria-label="Previous month"
          className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-[6px] text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)] active:scale-[0.94]"
        >
          <IconChevronLeft size={15} stroke={1.8} />
        </button>
        <span className="text-[13px] font-medium tabular-nums">
          {MONTH_NAMES[viewMonth]} {viewYear}
        </span>
        <button
          type="button"
          onClick={nextMonth}
          aria-label="Next month"
          className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-[6px] text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)] active:scale-[0.94]"
        >
          <IconChevronRight size={15} stroke={1.8} />
        </button>
      </div>

      <div className="mb-1 grid grid-cols-7 text-center">
        {WEEKDAYS.map((day) => (
          <span
            key={day}
            className="py-1 text-[11px] font-medium uppercase tracking-[0.04em] text-[var(--muted-foreground)]"
          >
            {day}
          </span>
        ))}
      </div>

      <div className="grid grid-cols-7 gap-0.5 text-center">
        {days.map((date, idx) => {
          if (!date) return <span key={`empty-${idx}`} className="h-8 w-8" />;
          const ms = stripTime(date);
          const disabled = (minMs !== null && ms < minMs) || (maxMs !== null && ms > maxMs);
          const isSelected = Boolean(selected && isSameDay(date, selected));
          const isToday = isSameDay(date, today);

          return (
            <button
              key={date.toISOString()}
              type="button"
              disabled={disabled}
              aria-pressed={isSelected}
              onClick={() => !disabled && onSelect?.(date)}
              className={cx(
                "flex h-8 w-8 cursor-pointer items-center justify-center rounded-[6px] text-[12px] font-medium tabular-nums transition-[background-color,color,transform] duration-100 ease-[var(--ease-out)] active:scale-[0.93]",
                "disabled:cursor-not-allowed disabled:opacity-35",
                isSelected
                  ? "bg-[var(--primary)] text-[var(--primary-foreground)] shadow-primary"
                  : isToday
                    ? "bg-[var(--muted-surface)] text-[var(--foreground)] hover:bg-[var(--accent)]"
                    : "text-[var(--foreground)] hover:bg-[var(--accent)]",
              )}
            >
              {date.getDate()}
            </button>
          );
        })}
      </div>
    </div>
  );
}
