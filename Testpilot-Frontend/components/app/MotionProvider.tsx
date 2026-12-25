"use client";

import type { ReactNode } from "react";
import { MotionConfig } from "motion/react";

/**
 * Global MotionConfig wrapper honoring the OS `prefers-reduced-motion` setting
 * for every `motion.*` transition across RuangQA.
 */
export function MotionProvider({ children }: { children: ReactNode }) {
  return <MotionConfig reducedMotion="user">{children}</MotionConfig>;
}
