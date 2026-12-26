import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import type { ScenarioConfiguration, TelemetrySample } from "./contract";
import { EclipseReplay } from "./EclipseReplay";

// A presentation fixture, independent of the bundled schedule accepted by the file reader.
const configuration: ScenarioConfiguration = {
  duration_s: 300, sample_period_s: 30, eclipse_start_s: 30, eclipse_end_s: 210,
  battery_capacity_j: 180_000, initial_energy_j: 90_000, safe_threshold_j: 72_000,
  sunlight_solar_power_w: 48, nominal_base_load_w: 16, safe_base_load_w: 8,
  nominal_payload_power_w: 9, max_telemetry_age_s: 90,
};

function show(time: number, readings: Partial<TelemetrySample> = {}) {
  const sample: TelemetrySample = {
    t_s: time, sampled_at_s: time, mode: "SAFE", battery_energy_j: 72_000,
    base_load_w: 8, solar_power_w: 0, payload_power_w: 9, ...readings,
  };
  render(<EclipseReplay configuration={configuration} sample={sample} />);
  return screen.getByRole("figure", { name: "Eclipse replay" });
}

afterEach(cleanup);

describe("Eclipse replay", () => {
  it.each([
    [0, "00:00", "In sunlight", "0%"],
    [30, "00:30", "In eclipse", "10%"],
    [180, "03:00", "In eclipse", "60%"],
    [210, "03:30", "In sunlight", "70%"],
    [300, "05:00", "In sunlight", "100%"],
  ] as const)("marks delivery at %i s on the configured path", (time, label, phase, left) => {
    const figure = show(time);
    expect(figure).toHaveTextContent(`Simulation time ${label} / 05:00 min:s`);
    expect(figure).toHaveTextContent("Schematic · Not to scale");
    expect(figure).toHaveTextContent(phase);
    expect(figure).toHaveTextContent("00:30–03:30");
    expect(figure.querySelector(".lab-spacecraft")).toHaveStyle({ left });
    expect(figure.querySelector('[data-phase="eclipse"]')).toHaveStyle({ width: "60%" });
  });

  it("keeps contradictory power readings separate from the prescribed phase and mode", () => {
    const figure = show(210);
    expect(figure).toHaveTextContent("In sunlight");
    expect(figure).toHaveTextContent("Solar 0 W");
    expect(figure).toHaveTextContent("SAFE");
    expect(figure).toHaveTextContent("Payload On (9 W)");
    expect(figure).toHaveTextContent("Net −17 W");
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
