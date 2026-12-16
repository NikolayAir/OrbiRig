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
    // Pinch zoom changes the visible part of the layout viewport.
    const viewport = window.visualViewport;
    const areaTop = viewport?.offsetTop ?? 0;
    const areaHeight = viewport?.height ?? document.documentElement.clientHeight;
    const bounds = section.getBoundingClientRect();
    const heading = summary.getBoundingClientRect();
    const style = getComputedStyle(summary);
    const outline = style.outlineStyle === "none"
      ? 0
      : Math.max(0, parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset));
    const top = Math.min(bounds.top, heading.top - outline);

    // A long section only needs enough movement to show its opening content.
    const sectionFits = bounds.height <= areaHeight;
    const bottom = sectionFits
      ? bounds.bottom
      : summary.nextElementSibling?.getBoundingClientRect().bottom ?? heading.bottom;
    if (top >= areaTop && bottom <= areaTop + areaHeight) return;

    const revealHeight = bottom - top;
    const spare = areaHeight - revealHeight;
    // Keep room at the top even if the opening paragraph is too tall to fit.
    const margin = !sectionFits && spare < 0 ? 4 : Math.min(4, Math.max(0, spare / 2));
    const reveal = scrollDeltaToReveal({
      areaTop, areaHeight, sectionTop: top, sectionHeight: revealHeight, margin, preferBottomClearance: false,
    });
    // When the section just fits, its outline can extend above it. Rounding
    // the scroll up to reveal the bottom must not clip the focused summary.
    const delta = Math.min(reveal, Math.floor(top - areaTop));
    // Correct the layout in one step so focus and the newly visible content
    // can be used immediately, including when reduced motion is requested.
    if (delta !== 0) window.scrollBy({ top: delta, behavior: "instant" });
  });
}
