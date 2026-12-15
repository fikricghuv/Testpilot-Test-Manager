"use client";

import { useEffect, useState } from "react";
import { Card } from "@/components/ui";

export function useCountUp(value: number, duration = 480): number {
  const [display, setDisplay] = useState<number>(() =>
    typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches ? value : 0
  );

  useEffect(() => {
    if (typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setDisplay(value);
      return;
    }
    let rafId = 0;
    const start = performance.now();
    const tick = (now: number) => {
      const elapsed = now - start;
      const progress = Math.min(1, elapsed / duration);
      const eased = 1 - Math.pow(1 - progress, 3);
      setDisplay(value * eased);
      if (progress < 1) {
        rafId = requestAnimationFrame(tick);
      }
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [value, duration]);

  return display;
}

export function AnimatedNumber({
  value,
  decimals = 0,
  duration = 480,
}: {
  value: number;
  decimals?: number;
  duration?: number;
}) {
  const raw = useCountUp(value, duration);
  if (decimals > 0) {
    return <>{raw.toFixed(decimals)}</>;
  }
  return <>{new Intl.NumberFormat().format(Math.round(raw))}</>;
}

export function useBarMounted(): boolean {
  const [mounted, setMounted] = useState(() =>
    typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
  useEffect(() => {
    if (mounted) return;
    const id = requestAnimationFrame(() => setMounted(true));
    return () => cancelAnimationFrame(id);
  }, [mounted]);
  return mounted;
}

export function statusTone(
  s: string | null,
): "neutral" | "brand" | "ai" | "success" | "warning" | "error" | "info" | "blocked" | "skipped" | "retest" | "notRun" {
  if (!s) return "neutral";
  const map: Record<string, "success" | "error" | "warning" | "info" | "neutral" | "blocked" | "skipped" | "retest" | "notRun"> = {
    Passed: "success", Failed: "error", Skipped: "skipped", Blocked: "blocked", Retest: "retest",
    Untested: "notRun", Open: "error", Closed: "success", "In Progress": "info", Planning: "warning",
    Completed: "success", Draft: "neutral", Approved: "success", "In Review": "info", Deprecated: "neutral",
  };
  return map[s] ?? "neutral";
}

export function MetricCard({ label, value, sub, color }: { label: string; value: number | string; sub?: string; color?: string }) {
  return (
    <Card className="p-4 text-center">
      <p className="text-[20px] font-bold leading-none tabular-nums" style={{ color: color ?? "var(--foreground)" }}>
        {typeof value === "number" ? <AnimatedNumber value={value} /> : value}
      </p>
      <p className="mt-2 text-[10px] font-medium uppercase tracking-wide text-[var(--muted-soft)]">{label}</p>
      {sub && <p className="mt-1 text-[11px] text-[var(--muted-soft)]">{sub}</p>}
    </Card>
  );
}

export function SectionCard({ title, action, children }: { title: string; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5">
      <div className="mb-4 flex items-center justify-between">
        <h3 className="text-[13px] font-semibold text-[var(--foreground)]">{title}</h3>
        {action}
      </div>
      {children}
    </div>
  );
}

export function LoadingBlock({ label }: { label: string }) {
  return (
    <div className="flex items-center justify-center py-16">
      <p className="text-[13px] text-[var(--muted-soft)]">{label}</p>
    </div>
  );
}
