import { useLayoutEffect, useRef, useState } from "react";

type Destination = {
  control: HTMLElement | null | undefined;
  result: Element | null | undefined;
};

// Only an explicit action requests a reveal. Finish it during layout so no
// queued scroll can override the next keystroke or a manual scroll.
export function useResultReveal(measure: () => Destination, label: string, goToResult: () => void) {
  const pending = useRef(false);
  const shortcut = useRef<HTMLButtonElement>(null);
  const [needsShortcut, setNeedsShortcut] = useState(false);

  function requestReveal() {
    pending.current = true;
    setNeedsShortcut(false);
  }

  useLayoutEffect(() => {
    if (!pending.current) return;
    pending.current = false;
    const { control, result } = measure();
    if (!control || !result || !control.getClientRects().length) return;

    const viewport = window.visualViewport;
    const top = viewport?.offsetTop ?? 0;
    const height = viewport?.height ?? document.documentElement.clientHeight;
    const style = getComputedStyle(control);
    const outline = style.outlineStyle === "none" ? 0
      : Math.max(0, parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset));
    const clearance = Math.max(1, Math.ceil(outline));
    const bounds = result.getBoundingClientRect();
    const left = viewport?.offsetLeft ?? 0;
    const right = left + (viewport?.width ?? document.documentElement.clientWidth);
    const zoomed = viewport && viewport.scale > 1;
    const outside = zoomed && (bounds.left < left || bounds.right > right);
    const button = shortcut.current;
    if (button && zoomed) {
      // Pinch zoom can leave the start of the row off screen. Move the
      // shortcut towards its trigger without changing the horizontal pan.
      const row = button.parentElement!.getBoundingClientRect();
      const from = Math.max(row.left, left + clearance);
      const to = Math.min(row.right, right - clearance);
      if (to > from) button.style.maxInlineSize = `min(100%, ${Math.floor(to - from)}px)`;
      const box = button.getBoundingClientRect();
      if (box.left < from) {
        const x = Math.max(from, Math.min(control.getBoundingClientRect().left, to - box.width));
        button.style.marginInlineStart = `clamp(0px, ${x - box.left}px, 100% - ${box.width}px)`;
      }
    }
    const start = control.getBoundingClientRect().top - outline;
    const destination = button?.getBoundingClientRect() ?? bounds;
    // Round towards the inside of the viewport, including the focus outline.
    const maximum = Math.floor(start - top);
    const minimum = Math.ceil(destination.bottom - (top + height));
    if ((outside || minimum > maximum) && !needsShortcut) {
      pending.current = true;
      setNeedsShortcut(true);
      return;
    }

    // Leave room for keyboard focus on the next action. Even a fractional
    // scroll position can otherwise clip its bottom edge after rounding.
    const delta = Math.min(maximum, minimum > 0 ? minimum + clearance : 0);
    if (button && zoomed && delta > 0 && destination.left >= left && destination.right <= right) {
      // The layout viewport may already be at its limit after switching
      // workflows. Let the browser move the visual viewport instead.
      button.style.scrollMarginBlockEnd = `${delta - minimum}px`;
      button.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
    } else if (delta) {
      window.scrollBy({ top: delta, behavior: "instant" });
    }
  });

  return {
    requestReveal,
    shortcut: needsShortcut && (
      <button ref={shortcut} className="result-jump" type="button" onClick={goToResult}>{label}</button>
    ),
  };
}
