# 001 — Choreograph crisp entrance animation on /login

- **Status**: TODO
- **Commit**: 592e441
- **Severity**: LOW (missed opportunity — rare/first-time entrance)
- **Category**: Missed opportunities / Cohesion & tokens / Accessibility
- **Estimated scope**: 3 files (`Testpilot-Frontend/app/globals.css`, `Testpilot-Frontend/components/auth/AuthSplitShell.tsx`, `Testpilot-Frontend/components/auth/AuthModeToggle.tsx`), ~60 lines

## Problem

`/login` is a rare/first-time screen where subtle entrance choreography is appropriate, yet currently only the form wrapper (`.auth-fade-slide`) and a short accent bar (`.auth-accent-line`) animate on load. The left showcase panel (headline, description, and 4 module rows) appears statically with no stagger, the submit button has no press feedback, and `prefers-reduced-motion: reduce` nukes `.auth-fade-slide` completely instead of keeping a gentle opacity fade.

Current code excerpts:

```css
/* Testpilot-Frontend/app/globals.css:753-774 — current */
/* ── Auth split-shell motion (Hallmark v2.0.0 · project motion tokens) ───── */
@keyframes testpilot-auth-fade-slide {
  from { opacity: 0; transform: translate3d(0, 12px, 0); }
  to { opacity: 1; transform: translate3d(0, 0, 0); }
}
.auth-fade-slide {
  animation: testpilot-auth-fade-slide 280ms var(--ease-out) both;
}
.auth-accent-line {
  background: var(--status-pass-dot);
  transform-origin: left center;
  animation: testpilot-auth-accent-draw 520ms var(--ease-out) 120ms both;
}
@keyframes testpilot-auth-accent-draw {
  from { transform: scaleX(0); opacity: 0.4; }
  to { transform: scaleX(1); opacity: 1; }
}

@media (prefers-reduced-motion: reduce) {
  .auth-fade-slide,
  .auth-accent-line {
    animation: none;
  }
}
```

```tsx
{/* Testpilot-Frontend/components/auth/AuthSplitShell.tsx:41-72 — current (left panel renders statically) */}
<div className="my-auto py-10">
  <div className="auth-accent-line mb-6 h-[2px] w-10 rounded-full" aria-hidden="true" />
  <h1 className="min-w-0 break-words text-[34px] font-semibold leading-[1.12] tracking-[-0.03em] text-[var(--foreground)] xl:text-[38px]">
    Rilis lebih terkendali.
  </h1>
  <p className="mt-4 max-w-[380px] text-[15px] leading-[1.6] text-[var(--muted)]">
    Ruang kerja manajemen pengujian agar tim QA dapat bekerja rapi dari rencana hingga siap rilis.
  </p>

  <ul className="mt-10 divide-y divide-[var(--border)] border-y border-[var(--border)]">
    {MODULES.map((item) => { ... })}
  </ul>
</div>
```

## Target

- One cohesive, crisp entrance sequence on `/login` using **only GPU-composited `transform` and `opacity`**, **no endless loops**, and **no `scale(0)`**.
- Reuses existing project easing token `--ease-out: cubic-bezier(0.23, 1, 0.32, 1)`.
- Staggered entrance at **50ms intervals** (within the 30–80ms guideline), never blocking form interaction.
- All durations under 300ms for UI elements (accent line draw capped at 360ms).
- Reduced motion keeps a gentle **200ms opacity-only fade** and drops all positional translation and scale.
- Interactive press feedback (`scale(0.97)` over `160ms var(--ease-out)`) on touch/pointer `:active`, hover motion gated with `@media (hover: hover) and (pointer: fine)`.

```css
/* Testpilot-Frontend/app/globals.css — target */
/* ── Auth split-shell motion (Hallmark v2.0.0 · project motion tokens) ───── */
@keyframes testpilot-auth-fade-slide {
  from {
    opacity: 0;
    transform: translate3d(0, 12px, 0);
  }
  to {
    opacity: 1;
    transform: translate3d(0, 0, 0);
  }
}

@keyframes testpilot-auth-fade-only {
  from { opacity: 0; }
  to { opacity: 1; }
}

@keyframes testpilot-auth-accent-draw {
  from {
    transform: scaleX(0);
    opacity: 0.4;
  }
  to {
    transform: scaleX(1);
    opacity: 1;
  }
}

.auth-fade-slide {
  animation: testpilot-auth-fade-slide 280ms var(--ease-out) both;
}

.auth-stagger {
  animation: testpilot-auth-fade-slide 260ms var(--ease-out) both;
  animation-delay: calc(var(--auth-i, 0) * 50ms);
}

.auth-accent-line {
  background: var(--status-pass-dot);
  transform-origin: left center;
  animation: testpilot-auth-accent-draw 360ms var(--ease-out) 60ms both;
}

.auth-submit-press {
  transition:
    background-color 150ms ease,
    color 150ms ease,
    transform 160ms var(--ease-out);
}

.auth-submit-press:active {
  transform: scale(0.97);
}

@media (prefers-reduced-motion: reduce) {
  .auth-fade-slide,
  .auth-stagger {
    animation: testpilot-auth-fade-only 200ms ease both;
    animation-delay: 0ms;
  }

  .auth-accent-line {
    animation: none;
    transform: scaleX(1);
    opacity: 1;
  }

  .auth-submit-press:active {
    transform: none;
  }
}
```

## Repo conventions to follow

- Existing motion tokens in `Testpilot-Frontend/app/globals.css:167-174`:
  - `--ease-out: cubic-bezier(0.23, 1, 0.32, 1);`
  - `--motion-fast: 150ms;`
  - `--motion-base: 200ms;`
- Auth keyframes live in `Testpilot-Frontend/app/globals.css` starting at line 753.
- Do not introduce Framer Motion or any new dependency for a simple CSS entrance sequence.

## Steps

1. In `Testpilot-Frontend/app/globals.css`, replace the auth motion block (lines 753–774) with the target CSS above (`testpilot-auth-fade-only`, `.auth-stagger`, shortened `.auth-accent-line`, `.auth-submit-press`, and gentler `prefers-reduced-motion`).
2. In `Testpilot-Frontend/components/auth/AuthSplitShell.tsx`:
   - Add `className="auth-stagger"` with `style={{ "--auth-i": 0 } as CSSProperties}` on the `<h1>` headline.
   - Add `className="auth-stagger"` with `style={{ "--auth-i": 1 } as CSSProperties}` on the `<p>` subtitle.
   - Inside `MODULES.map((item, idx) => ...)`, add `auth-stagger` and `style={{ "--auth-i": idx + 2 } as CSSProperties}` on each `<li>`.
   - Note: avoid CSS variable propagation onto animating children beyond `--auth-i` used purely for static `animation-delay` (not driving live child transforms).
3. In `Testpilot-Frontend/app/login/page.tsx`:
   - Add `auth-submit-press` to the submit `<Button>` className (keep `h-10 font-semibold`).
4. Leave `AuthModeToggle.tsx` untouched — its `transform` transition (`duration-200 ease-[var(--ease-out)]`) is already interruptible and follows every guideline.

## Boundaries

- Do NOT modify any auth logic, routing, validation, copy, or theme switching.
- Do NOT add new dependencies (`framer-motion`, `gsap`, etc.).
- Do NOT add endless loops (floating, pulsing, aurora orbs, shimmer beams).
- Do NOT animate `width`, `height`, `top`, `left`, or use `transition: all`.
- If lines in `globals.css` or `AuthSplitShell.tsx` have drifted since commit `592e441`, stop and re-check before applying.

## Verification

- **Mechanical**:
  - `cd Testpilot-Frontend && npx tsc --noEmit` → exit 0
  - `cd Testpilot-Frontend && npx eslint components/auth/AuthSplitShell.tsx components/auth/AuthModeToggle.tsx app/login/page.tsx` → exit 0, 0 errors, 0 warnings
- **Feel check**:
  - Open `/login` (hard reload) in both **Light** and **Dark** themes.
  - Confirm the accent line draws cleanly left-to-right, then headline, subtitle, and 4 module rows stagger in swiftly (`~50ms` apart) with the right-side form arriving in sync.
  - Confirm the email input and submit button are immediately clickable (no blocking overlay or sluggish delay).
  - Press and hold the **Masuk** button to feel the subtle `scale(0.97)` response.
  - In DevTools → Rendering, toggle `prefers-reduced-motion: reduce` and reload: confirm movement is gone while a gentle 200ms opacity fade remains.
  - In DevTools → Animations, set playback speed to `10%` and confirm every element settles cleanly with zero overshoot/jitter.
- **Done when**: Mechanical checks pass with 0 errors/warnings and every feel-check item passes in both themes.
