import { useLayoutEffect, useRef, useState } from "react";

type Destination = {
  control: HTMLElement | null | undefined;
  result: Element | null | undefined;
  context?: { start: HTMLElement | null; results: NodeListOf<Element>; complete?: Element | null };
};

// Pinch zoom can leave the start of the row off screen. Fit the shortcut
// beside its trigger without changing the horizontal pan.
function fitShortcutToRow(button: HTMLButtonElement, control: HTMLElement, viewport: VisualViewport, clearance: number) {
  button.dataset.zoomed = "";
  // Some controls reserve a separate row only in the magnified layout.
  const wrapper = button.parentElement;
  const parent = wrapper && getComputedStyle(wrapper).display === "contents" ? wrapper.parentElement : wrapper;
  if (!parent) return;

  const row = parent.getBoundingClientRect();
  const visibleLeft = Math.max(row.left, viewport.offsetLeft + clearance);
  const visibleRight = Math.min(row.right, viewport.offsetLeft + viewport.width - clearance);
  const availableWidth = Math.floor(visibleRight - visibleLeft);
  if (availableWidth <= 0) return;

  button.style.maxInlineSize = `min(100%, ${availableWidth}px)`;
  let bounds = button.getBoundingClientRect();
  // A wrapping flex row can place the shortcut beyond the right edge of
  // the visual viewport. Give it another line when its width fits there.
  if (bounds.left >= visibleLeft && bounds.right > visibleRight && getComputedStyle(parent).flexWrap === "wrap") {
    button.dataset.ownRow = "";
    bounds = button.getBoundingClientRect();
  }
  if (bounds.left >= visibleLeft) return;
  const left = Math.max(visibleLeft, Math.min(control.getBoundingClientRect().left, visibleRight - bounds.width));
  button.style.marginInlineStart = `clamp(0px, ${left - bounds.left}px, 100% - ${bounds.width}px)`;
}

// Only an explicit action requests a reveal. Finish it during layout so no
// queued scroll can override the next keystroke or a manual scroll.
export function useResultReveal(measure: () => Destination, label: string, goToResult: () => void) {
  const pending = useRef(false);
  const shortcut = useRef<HTMLButtonElement>(null);
  const [needsShortcut, setNeedsShortcut] = useState(false);

  // A new context can discard the old shortcut while a reveal is pending.
  function clearShortcut() {
    setNeedsShortcut(false);
  }

  function requestReveal() {
    pending.current = true;
    clearShortcut();
  }

  useLayoutEffect(() => {
    const viewport = window.visualViewport;
    if (!needsShortcut || !viewport || viewport.scale <= 1) return;

    // A shortcut can outlive the pinch gesture. Restore normal wrapping
    // at the original scale without repeating the scroll or moving focus.
    const reset = () => {
      if (viewport.scale > 1) return;
      viewport.removeEventListener("resize", reset);
      const button = shortcut.current;
      if (!button) return;
      button.style.maxInlineSize = "";
      delete button.dataset.zoomed;
      delete button.dataset.ownRow;
      button.style.marginInlineStart = "";
      button.style.scrollMarginBlockEnd = "";
    };
    viewport.addEventListener("resize", reset);
    return () => viewport.removeEventListener("resize", reset);
  }, [needsShortcut]);

  useLayoutEffect(() => {
    if (!pending.current) return;
    pending.current = false;
    const { control, result, context } = measure();
    if (!control || !result || !control.getClientRects().length) return;

    const viewport = window.visualViewport;
    const top = viewport?.offsetTop ?? 0;
    const height = viewport?.height ?? document.documentElement.clientHeight;
    const style = getComputedStyle(control);
    const outline = style.outlineStyle === "none" ? 0
      : Math.max(0, parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset));
    const zoomed = viewport && viewport.scale > 1;
    const button = shortcut.current;
    // A pointer click can leave the trigger without a visible outline.
    // Reserve room for the shortcut's own outline before the next Tab.
    const shortcutMargin = button ? parseFloat(getComputedStyle(button).scrollMarginBlockEnd) || 0 : 0;
    const clearance = Math.ceil(Math.max(1, outline, shortcutMargin));
    if (button && zoomed) fitShortcutToRow(button, control, viewport, clearance);

    // Adding the shortcut can move the control. Measure both again after layout.
    const controlTop = control.getBoundingClientRect().top - outline;
    const destination = (button ?? result).getBoundingClientRect();
    const fitsInWidth = (bounds: DOMRect) => !zoomed || (bounds.left >= viewport.offsetLeft
      && bounds.right <= viewport.offsetLeft + viewport.width);
    const fitsHorizontally = fitsInWidth(destination);
    // Round towards the inside of the viewport, including the focus outline.
    const maxScrollDelta = Math.floor(controlTop - top);
    const minScrollDelta = Math.ceil(destination.bottom - (top + height));
    if (!needsShortcut && (!fitsHorizontally || minScrollDelta > maxScrollDelta)) {
      pending.current = true;
      setNeedsShortcut(true);
      return;
    }

    const bottomGap = button || minScrollDelta > 0 ? clearance : 0;
    let delta = Math.min(maxScrollDelta, Math.max(0, minScrollDelta + bottomGap));

    // Keep the whole selector above the results if it fits across the visible
    // width and the first row or plot still fits below it.
    if (!button && context?.start && fitsInWidth(context.start.getBoundingClientRect())) {
      const start = context.start.getBoundingClientRect().top - top;
      const margin = Math.max(clearance, parseFloat(style.scrollMarginBlockStart) || 0);
      const limit = Math.min(Math.floor(start), maxScrollDelta);
      let offset = Math.min(Math.floor(start - margin), limit);
      let revealsMore = false;
      // In a stacked layout a later result can be several screens away.
      // Reduce the preferred top margin when another result fits without it.
      for (const item of context.results) {
        const bounds = item.getBoundingClientRect();
        const overflow = Math.ceil(bounds.bottom - (top + height));
        if (!fitsInWidth(bounds) || overflow > limit) continue;
        offset = Math.max(offset, overflow);
        revealsMore ||= overflow > 0;
      }
      if (offset >= minScrollDelta && (start < 0 || revealsMore)) {
        delta = offset;
      }

      // A complete result is optional context. Reveal its remaining height
      // only when it fits below the selector, without scrolling to the top
      // of the selector merely because the last part is just out of view.
      const complete = context.complete?.getBoundingClientRect();
      if (complete && fitsInWidth(complete)) {
        const overflow = Math.ceil(complete.bottom - (top + height));
        if (overflow > 0 && overflow <= limit) delta = Math.max(delta, Math.min(limit, overflow + clearance));
      }
    }

    if (button && zoomed && delta > 0 && fitsHorizontally) {
      // The layout viewport may already be at its limit after switching
      // workflows. Let the browser move the visual viewport instead.
      button.style.scrollMarginBlockEnd = `${delta - minScrollDelta}px`;
      button.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
    } else if (delta) {
      window.scrollBy({ top: delta, behavior: "instant" });
    }
  });

  return {
    requestReveal,
    clearShortcut,
    shortcut: needsShortcut && (
      <button ref={shortcut} className="result-jump" type="button" onClick={goToResult}>{label}</button>
    ),
  };
}
