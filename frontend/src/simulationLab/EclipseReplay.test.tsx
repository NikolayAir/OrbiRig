import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import type { ScenarioConfiguration, TelemetrySample } from "./contract";
import { nearestReportTime } from "./eclipsePath";
import { EclipseReplay } from "./EclipseReplay";

// A presentation fixture, independent of the bundled schedule accepted by the file reader.
const configuration: ScenarioConfiguration = {
  duration_s: 300, sample_period_s: 30, eclipse_start_s: 30, eclipse_end_s: 210,
  battery_capacity_j: 180_000, initial_energy_j: 90_000, safe_threshold_j: 72_000,
  sunlight_solar_power_w: 48, nominal_base_load_w: 16, safe_base_load_w: 8,
  nominal_payload_power_w: 9, max_telemetry_age_s: 90,
};

function show(time: number, readings: Partial<TelemetrySample> = {}, scenario = configuration) {
  const sample: TelemetrySample = {
    t_s: time, sampled_at_s: time, mode: "SAFE", battery_energy_j: 72_000,
    base_load_w: 8, solar_power_w: 0, payload_power_w: 9, ...readings,
  };
  render(<EclipseReplay configuration={scenario} sample={sample} />);
  return screen.getByRole("figure", { name: "Eclipse replay" });
}

function markerPosition(figure: HTMLElement) {
  const transform = figure.querySelector(".lab-spacecraft")!.getAttribute("transform")!;
  const [, x, y] = /^translate\(([\d.]+) ([-\d.]+)\)/.exec(transform)!;
  return { x: Number(x), y: Number(y) };
}

function endpoints(line: Element) {
  return [1, 2].map(i => [Number(line.getAttribute(`x${i}`)), Number(line.getAttribute(`y${i}`))]);
}

afterEach(cleanup);

describe("Eclipse replay", () => {
  // The three phases last 30, 180 and 90 seconds. Their drawn heights stay
  // fixed, so a single fraction of elapsed time would miss both boundaries.
  it.each([
    [0, "00:00", "In sunlight", -72],
    [30, "00:30", "In eclipse", -48],
    [60, "01:00", "In eclipse", -32],
    [90, "01:30", "In eclipse", -16],
    [120, "02:00", "In eclipse", 0],
    [150, "02:30", "In eclipse", 16],
    [180, "03:00", "In eclipse", 32],
    [210, "03:30", "In sunlight", 48],
    [240, "04:00", "In sunlight", 56],
    [270, "04:30", "In sunlight", 64],
    [300, "05:00", "In sunlight", 72],
  ] as const)("maps the record at %i s to the arc and back", (time, label, phase, y) => {
    const figure = show(time);
    expect(figure).toHaveTextContent(`Simulation time ${label} / 05:00 min:s`);
    expect(figure).toHaveTextContent("Idealised schematic, not to scale");
    expect(figure).toHaveTextContent("Sunlight comes from the left.");
    expect(figure).toHaveTextContent("Full shadow");
    expect(figure).toHaveTextContent("Partial shadow (penumbra) is not modelled.");
    expect(figure).toHaveTextContent(phase);
    expect(figure).toHaveTextContent("00:30–03:30");
    expect(figure.querySelector(".lab-scene")).toHaveAttribute("aria-hidden", "true");
    const shadow = figure.querySelector(".lab-shadow");
    expect(shadow).toHaveAttribute("y", "-48");
    expect(shadow).toHaveAttribute("height", "96");
    expect(markerPosition(figure).y).toBeCloseTo(y);
    expect(nearestReportTime(configuration, markerPosition(figure).y)).toBe(time);
  });

  it("chooses the nearest report time within each section and stops at both ends", () => {
    // At 30 s per record, adjacent positions are 24, 16 and 8 SVG units
    // apart. Select just above and below a midpoint in each section.
    for (const [y, time] of [[-90, 0], [-61, 0], [-59, 30], [-41, 30], [-39, 60],
      [51, 210], [53, 240], [90, 300]]) {
      expect(nearestReportTime(configuration, y)).toBe(time);
    }
  });

  it.each([
    [0, "In eclipse", -48],
    [300, "In sunlight", 48],
  ] as const)("places the centre on the shadow edge when a run starts or ends there at %i s", (time, phase, y) => {
    const figure = show(time, {}, { ...configuration, eclipse_start_s: 0, eclipse_end_s: 300 });
    expect(figure).toHaveTextContent(phase);
    expect(markerPosition(figure).y).toBeCloseTo(y);
  });

  it("keeps contradictory power readings separate from the prescribed phase and mode", () => {
    const figure = show(210);
    expect(figure).toHaveTextContent("In sunlight");
    expect(figure).toHaveTextContent("Solar 0 W");
    expect(figure).toHaveTextContent("SAFE");
    expect(figure).toHaveTextContent("Payload On (9 W)");
    expect(figure).toHaveTextContent("Net −17 W");
  });

  it.each([
    [-1, "-1 J"],
    [0, "0.0 Wh"],
    [180_000, "50.0 Wh"],
    [180_001, "180,001 J"],
  ] as const)("shows exact joules only outside the configured range at %i J", (energy, expected) => {
    expect(show(30, { battery_energy_j: energy })).toHaveTextContent(`Battery ${expected}`);
  });

  it("keeps negative payload power distinct from a shutdown", () => {
    const figure = show(30, { payload_power_w: -2 });
    expect(figure).toHaveTextContent("Payload Reported −2 W");
  });

  it.each([
    [210, "Within age limit"],
    [240, "Over age limit"],
    [300, "Over age limit"],
  ] as const)("shows sunlight without carrying a measurement across exit at %i s", (time, limit) => {
    const figure = show(time, { sampled_at_s: 120 });
    expect(figure).toHaveTextContent("In sunlight");
    expect(figure).toHaveTextContent("Measured 02:00");
    expect(figure).toHaveTextContent(limit);
    expect(figure).toHaveTextContent(time === 300 ? "No next interval" : "No fresh state");
    expect(figure).not.toHaveTextContent(/SAFE|NOMINAL|Payload|Solar|Battery|Net/);
  });

  it("shows a fresh final measurement without extending the power balance", () => {
    const figure = show(300, { payload_power_w: 0, solar_power_w: 48 });
    expect(figure).toHaveTextContent("Payload Off");
    expect(figure).toHaveTextContent("Solar 48 W");
    expect(figure).toHaveTextContent("Battery 20.0 Wh");
    expect(figure).toHaveTextContent("No next interval");
    expect(figure).not.toHaveTextContent("Net");
  });
});

describe("Partial shadow", () => {
  // Use different times from the bundled scenario to catch hard-coded boundaries.
  const partial = { ...configuration, umbra_start_s: 90, umbra_end_s: 150 };

  it.each([
    [0, "Sunlight", -72],
    [30, "Partial shadow", -48],
    [60, "Partial shadow", -40.5],
    [90, "Full shadow", -33],
    [120, "Full shadow", 0],
    [150, "Partial shadow", 33],
    [180, "Partial shadow", 40.5],
    [210, "Sunlight", 48],
    [300, "Sunlight", 72],
  ] as const)("maps delivery at %i s to the configured phase and back", (time, phase, y) => {
    const figure = show(time, { solar_power_w: 49 }, partial);
    expect(figure.querySelector(".lab-replay-phase")).toHaveTextContent(phase);
    expect(figure).toHaveTextContent("Solar 49 W");
    expect(figure).not.toHaveTextContent("not modelled");
    expect(figure).toHaveTextContent("01:30–02:30");
    expect(markerPosition(figure).y).toBeCloseTo(y);
    expect(nearestReportTime(partial, y)).toBe(time);
  });

  it("narrows full shadow and widens both partial regions from a common edge behind the planet", () => {
    const figure = show(120, {}, partial);
    function points(polygon: Element) {
      expect(polygon).toHaveAttribute("points");
      return polygon.getAttribute("points")!.trim().split(/\s+/).map(pair => pair.split(",").map(Number));
    }
    const wedges = Array.from(figure.querySelectorAll(".lab-partial-band"), points);
    const [upperLeft, upperRight, lowerRight, lowerLeft] = points(figure.querySelector(".lab-shadow")!);
    expect(upperRight[1]).toBeGreaterThan(upperLeft[1]);
    expect(lowerRight[1]).toBeLessThan(lowerLeft[1]);
    expect(upperRight[1]).toBeLessThan(lowerRight[1]);
    const [top, bottom] = Array.from(figure.querySelectorAll(".lab-shadow-edges"), endpoints);
    const inner = Array.from(figure.querySelectorAll(".lab-umbra-edge"), endpoints);
    expect(inner).toEqual([[upperLeft, upperRight], [lowerLeft, lowerRight]]);
    expect(top[0]).toEqual(upperLeft);
    expect(bottom[0]).toEqual(lowerLeft);
    expect(top[1][1]).toBeLessThan(upperLeft[1]);
    expect(bottom[1][1]).toBeGreaterThan(lowerLeft[1]);
    expect(wedges).toEqual([[...top, upperRight], [...bottom, lowerRight]]);
  });

  it.each([
    [30, ".lab-shadow-edges", 0],
    [90, ".lab-umbra-edge", 0],
    [150, ".lab-umbra-edge", 1],
    [210, ".lab-shadow-edges", 1],
  ] as const)("places the marker on the drawn boundary at %i s", (time, selector, index) => {
    const figure = show(time, {}, partial);
    const [[x1, y1], [x2, y2]] = endpoints(figure.querySelectorAll(selector)[index]);
    const { x, y } = markerPosition(figure);
    // Rounding a line endpoint can shift the crossing by less than a screen pixel.
    expect(x).toBeGreaterThan(x1);
    expect(x).toBeLessThan(x2);
    expect(y1 + (x - x1) * (y2 - y1) / (x2 - x1)).toBeCloseTo(y, 2);
  });

  it("shows the scheduled exit from full shadow even when the reading predates it", () => {
    const figure = show(150, { sampled_at_s: 120 }, partial);
    expect(figure.querySelector(".lab-replay-phase")).toHaveTextContent("Partial shadow");
    expect(figure).toHaveTextContent("Measured 02:00");
    expect(figure).toHaveTextContent("Age 30 s");
    expect(figure).toHaveTextContent("Within age limit");
    expect(figure).toHaveTextContent("No fresh state");
    expect(figure).not.toHaveTextContent(/Solar|SAFE|Payload/);
  });
});
