import type { MouseEvent } from "react";

import { scrollDeltaToReveal } from "./helpSectionScroll";

export function revealOpenedDisclosure(event: MouseEvent<HTMLElement>) {
  const summary = event.currentTarget;
  const section = summary.parentElement;
  if (event.defaultPrevented || !(section instanceof HTMLDetailsElement) || section.open) return;

  // Measure after native activation lays out the open section. Find-in-page
  // can open it without a click and then scroll to its own destination.
  requestAnimationFrame(() => {
    if (!section.open || !summary.getClientRects().length) return;
    const height = document.documentElement.clientHeight;
    const bounds = section.getBoundingClientRect();
    const heading = summary.getBoundingClientRect();
    const style = getComputedStyle(summary);
    const outline = style.outlineStyle === "none"
      ? 0
      : Math.max(0, parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset));
    const top = Math.min(bounds.top, heading.top - outline);

    // A long section only needs enough movement to show its opening content.
    const first = summary.nextElementSibling?.getBoundingClientRect();
    const bottom = bounds.bottom - top <= height ? bounds.bottom : (first?.bottom ?? heading.bottom);
    if (top >= 0 && bottom <= height) return;

    const sectionHeight = bottom - top;
    // Keep room at the top even if the opening paragraph is too tall to fit.
    const margin = sectionHeight > height ? 4 : Math.min(4, (height - sectionHeight) / 2);
    const delta = scrollDeltaToReveal({
      areaTop: 0, areaHeight: height, sectionTop: top, sectionHeight, margin, preferBottomClearance: false,
    });
    // Correct the layout in one step so focus and the newly visible content
    // can be used immediately, including when reduced motion is requested.
    if (delta !== 0) window.scrollBy({ top: delta, behavior: "instant" });
  });
}
