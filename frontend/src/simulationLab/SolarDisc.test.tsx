import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { SolarDisc } from "./SolarDisc";

afterEach(cleanup);

describe("Prescribed solar power", () => {
  it.each([
    [0, "0%"], [10, "about 17%"], [30, "50%"], [50, "about 83%"], [60, "100%"],
  ] as const)("lights the correct fraction of the disc area at %i W", (watts, label) => {
    const { container } = render(<SolarDisc watts={watts} fullSunW={60} />);
    expect(screen.getByText("Prescribed solar power")).toBeVisible();
    expect(container).toHaveTextContent(`${watts} W of 60 W (${label})`);
    const disc = container.querySelector("svg")!;
    expect(disc).toHaveAttribute("aria-hidden", "true");
    const circle = disc.querySelector("clipPath circle")!;
    const lit = disc.querySelector("rect")!;
    const radius = Number(circle.getAttribute("r"));
    const width = Number(lit.getAttribute("width"));
    expect(Number.isFinite(radius)).toBe(true);
    expect(radius).toBeGreaterThan(0);
    expect(lit).toHaveAttribute("x", String(Number(circle.getAttribute("cx")) - radius));
    expect(lit).toHaveAttribute("y", String(Number(circle.getAttribute("cy")) - radius));
    expect(lit).toHaveAttribute("height", String(2 * radius));
    expect(lit).toHaveAttribute("width");
    expect(width).toBeGreaterThanOrEqual(0);
    expect(width).toBeLessThanOrEqual(2 * radius);

    // Integrate vertical slices independently of the drawing's chord offsets.
    let area = 0;
    const slices = 1000;
    const dx = width / slices;
    for (let i = 0; i < slices; i++) {
      const x = -radius + (i + 0.5) * dx;
      area += 2 * Math.sqrt(radius ** 2 - x ** 2) * dx;
    }
    expect(area / (Math.PI * radius ** 2)).toBeCloseTo(watts / 60, 3);
  });
});
