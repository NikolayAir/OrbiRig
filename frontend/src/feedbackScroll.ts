// Move keyboard focus to a finished result, then bring it into view.
export function focusAndScrollToResult(
  target: HTMLElement,
  focusable: HTMLElement | null = target,
  { smooth = true, ...position }: Pick<ScrollIntoViewOptions, "block" | "inline"> & { smooth?: boolean } = {},
) {
  focusable?.focus({ preventScroll: true });
  const reducedMotion = typeof window.matchMedia === "function"
    && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  target.scrollIntoView({ behavior: smooth && !reducedMotion ? "smooth" : "auto", block: "start", ...position });
}
