const bottomClearance = 24;
const minimumBottomClearance = 20;

function scrollWithBottomClearance(overflow: number, maximum: number): number {
  const desired = overflow <= -minimumBottomClearance ? 0 : Math.ceil(overflow + bottomClearance);
  return Math.min(desired, maximum);
}

// Calculate the scroll needed to reveal a section from its heading on opening
// or after a change of scroll mode. Use CSS pixels in one coordinate space
// so the content panel and the whole dialog share the calculation.
export function scrollDeltaToReveal({
  areaTop, areaHeight, sectionTop, sectionHeight, margin, followingHeading, preferBottomClearance = true,
}: {
  areaTop: number;
  areaHeight: number;
  sectionTop: number;
  sectionHeight: number;
  margin: number;
  followingHeading?: { bottom: number; openHeadingOutline: number };
  preferBottomClearance?: boolean;
}): number {
  const areaBottom = areaTop + areaHeight;
  if (followingHeading !== undefined) {
    // Leave space below the next heading when both headings fit. Give the open
    // heading and its focus outline priority when there is only room for the headings.
    const overflow = followingHeading.bottom - areaBottom;
    const maximum = Math.floor(sectionTop - areaTop - followingHeading.openHeadingOutline);
    if (Math.ceil(overflow) <= maximum) return scrollWithBottomClearance(overflow, maximum);
  }

  // In a very small area the margins must not use up more than the area itself.
  const edge = Math.min(margin, areaHeight / 2);
  // A section that fits in the visible area is shown whole. A longer one is shown
  // from its heading, so opening it never jumps to its end.
  const shown = Math.min(sectionHeight, areaHeight - 2 * edge);
  const above = sectionTop - (areaTop + edge);
  // Some browsers scroll only by whole pixels. Round outwards so the heading and
  // its focus outline are never cut off.
  if (above < 0) return Math.floor(above);
  const overflow = sectionTop + shown - areaBottom;
  const minimum = Math.max(0, Math.ceil(overflow + edge));
  if (!preferBottomClearance || shown < sectionHeight) return minimum;
  return Math.max(minimum, scrollWithBottomClearance(overflow, Math.floor(above)));
}

export function focusOutlineOutset(style: CSSStyleDeclaration) {
  if (style.outlineStyle === "none") return 0;
  return Math.max(0, (parseFloat(style.outlineWidth) || 0) + (parseFloat(style.outlineOffset) || 0));
}

export function scrollFocusedControlIntoView(scroller: HTMLElement, element: HTMLElement) {
  const focused = element.getBoundingClientRect();
  const outline = focusOutlineOutset(getComputedStyle(element));
  const area = scroller.getBoundingClientRect();
  const viewportTop = area.top + scroller.clientTop;
  const top = viewportTop + outline;
  // clientHeight can round up past a fractional rendered edge, as on the content panel.
  const bottom = Math.min(viewportTop + scroller.clientHeight, area.bottom) - outline;
  // A control taller than the available space cannot show both edges.
  // Keep the start of its label visible on repeated measurements.
  if (focused.height > bottom - top) {
    scroller.scrollTop += Math.floor(focused.top - top);
    return;
  }
  // Some browsers scroll only by whole pixels.
  // Round the distance outwards so the entire focus outline stays visible.
  if (focused.top < top) {
    scroller.scrollTop += Math.floor(focused.top - top);
  } else if (focused.bottom > bottom) {
    scroller.scrollTop += Math.ceil(focused.bottom - bottom);
  }
}
