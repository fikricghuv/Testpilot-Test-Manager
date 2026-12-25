import type { Transition } from "motion/react";

/**
 * Vega / Emil Kowalski motion presets for Testpilot (RuangQA).
 * Every user-triggered transition uses ease-out; springs are tuned for crisp,
 * interruptible UI feedback without rubbery bounce.
 */
export const EASE_OUT: [number, number, number, number] = [0.23, 1, 0.32, 1];
export const EASE_DRAWER: [number, number, number, number] = [0.32, 0.72, 0, 1];

/** Sliding pill in Tabs, Sidebar active indicator, and ToggleGroup (Vega standard). */
export const SPRING_PILL: Transition = {
  type: "spring",
  bounce: 0.12,
  duration: 0.4,
};

/** Switch knob and theme toggle thumb (Vega standard). */
export const SPRING_KNOB: Transition = {
  type: "spring",
  bounce: 0.2,
  duration: 0.45,
};

/** Crisp micro-pop for radio dot, copy icon morph, badge appear. */
export const SPRING_SNAPPY: Transition = {
  type: "spring",
  bounce: 0.15,
  duration: 0.28,
};

export const POPUP_ENTER: Transition = {
  duration: 0.15,
  ease: EASE_OUT,
};

export const POPUP_EXIT: Transition = {
  duration: 0.12,
  ease: EASE_OUT,
};

export const DIALOG_ENTER: Transition = {
  duration: 0.24,
  ease: EASE_OUT,
};

export const DIALOG_EXIT: Transition = {
  duration: 0.18,
  ease: EASE_OUT,
};

export const DRAWER_TRANSITION: Transition = {
  duration: 0.26,
  ease: EASE_DRAWER,
};
