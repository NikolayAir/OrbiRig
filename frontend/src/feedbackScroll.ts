// Move keyboard focus to a finished result without an immediate browser scroll, then bring
// the result into view. The scroll is smooth unless the user prefers reduced motion.
export function focusAndScrollToResult(
  target: HTMLElement,
  focusable: HTMLElement | null = target,
  block: ScrollLogicalPosition = "start",
) {
  focusable?.focus({ preventScroll: true });
  const reducedMotion = typeof window.matchMedia === "function"
    && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  target.scrollIntoView({ behavior: reducedMotion ? "auto" : "smooth", block });
}
