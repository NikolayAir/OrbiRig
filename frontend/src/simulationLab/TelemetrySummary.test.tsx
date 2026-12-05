import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import type { ScenarioConfiguration, TelemetrySample } from "./contract";
import { ScenarioParameters } from "./ScenarioParameters";
import { TelemetrySummary } from "./TelemetrySummary";

const configuration: ScenarioConfiguration = {
  duration_s: 3_600, sample_period_s: 60, eclipse_start_s: 600, eclipse_end_s: 3_000,
  battery_capacity_j: 360_000, initial_energy_j: 144_000, safe_threshold_j: 108_000,
  sunlight_solar_power_w: 60, nominal_base_load_w: 18, safe_base_load_w: 10,
  nominal_payload_power_w: 12, max_telemetry_age_s: 60,
};

// Values at 50:00 in the payload-stuck-on and No fault runs.
const stuck: TelemetrySample = {
  t_s: 3_000, sampled_at_s: 3_000, battery_energy_j: 94_800, solar_power_w: 60, base_load_w: 10,
  payload_power_w: 12, mode: "SAFE",
};
const nominal: TelemetrySample = { ...stuck, battery_energy_j: 102_000, payload_power_w: 0 };

function metric(label: string) {
  return within(screen.getByText(label, { selector: "dt" }).parentElement!);
}

afterEach(cleanup);

describe("Telemetry summary", () => {
  it("shows energy in Wh with the complete power balance and baseline differences", () => {
    render(<TelemetrySummary sample={stuck} baselineSample={nominal} configuration={configuration} />);

    expect(screen.getByText("Measured and delivered at 50:00. Net power applies until the next sample.")).toBeVisible();
    expect(screen.getByLabelText("Telemetry measured at 50:00")).toBeVisible();
    expect(metric("Battery energy").getByText("26.3 Wh")).toBeVisible();
    expect(metric("Battery energy").getByText("94,800 J · 26.3% of capacity")).toBeVisible();
    expect(metric("Battery energy").getByText("Baseline 28.3 Wh · Δ −2.0 Wh")).toBeVisible();
    expect(metric("Total load").getByText("22 W")).toBeVisible();
    expect(metric("Total load").getByText("Base 10 W + payload 12 W")).toBeVisible();
    expect(metric("Total load").getByText("Baseline 10 W (payload 0 W) · Δ +12 W")).toBeVisible();
    expect(metric("Total load").getByText(/Δ \+12 W/).textContent).toContain("+12\u00a0W");
    expect(metric("Net power").getByText("+38 W")).toBeVisible();
    expect(metric("Net power").getByText("Charging")).toBeVisible();
    expect(metric("Net power").getByText("Baseline +50 W · Δ −12 W")).toBeVisible();
    expect(metric("Solar generation").getByText("Baseline 60 W · no difference")).toBeVisible();
    expect(screen.queryByText("Repeated")).toBeNull();
    for (const label of ["Battery energy", "Operating mode", "Solar generation", "Total load", "Net power"]) {
      const icon = screen.getByText(label, { selector: "dt" }).querySelector("svg");
      expect(icon).toHaveAttribute("aria-hidden", "true");
      expect(icon).toHaveAttribute("focusable", "false");
    }
  });

  it("identifies a fresh delivery at the end of the run as the final sample", () => {
    const time = configuration.duration_s;
    const last = { ...nominal, t_s: time, sampled_at_s: time };
    render(<TelemetrySummary sample={last} baselineSample={undefined} configuration={configuration} />);

    expect(screen.getByText("Measured and delivered at 60:00. Final sample of this run.")).toBeVisible();
  });

  it.each([
    [-1, "−1 J"],
    [1, "+1 J"],
    [179, "+179 J"],
    [180, "+0.1 Wh"],
    [-180, "−0.1 Wh"],
  ])("shows an energy difference of %i J as %s", (difference, display) => {
    const sample = { ...nominal, battery_energy_j: nominal.battery_energy_j + difference };
    render(<TelemetrySummary sample={sample} baselineSample={nominal} configuration={configuration} />);

    expect(metric("Battery energy").getByText(`Baseline 28.3 Wh · Δ ${display}`, { exact: true })).toBeVisible();
  });

  it("rounds a large battery difference to the correct tenth of a watt-hour", () => {
    const sample = { ...nominal, battery_energy_j: -9_007_199_254_740_659 };
    render(<TelemetrySummary sample={sample} baselineSample={nominal} configuration={configuration} />);

    // The exact difference is one joule below the boundary for rounding up in magnitude.
    expect(metric("Battery energy").getByText("Baseline 28.3 Wh · Δ −2,501,999,793,011.8 Wh")).toBeVisible();
  });

  it.each([
    [9_007_199_254_740_779, ""],
    [-9_007_199_254_740_779, "-"],
  ])("rounds the stored energy and capacity percentage for %i J", (energyJ, sign) => {
    const sample = { ...nominal, battery_energy_j: energyJ };
    render(<TelemetrySummary sample={sample} baselineSample={undefined} configuration={configuration} />);

    expect(metric("Battery energy").getByText(`${sign}2,501,999,792,983.5 Wh`)).toBeVisible();
    expect(metric("Battery energy").getByText(
      `${sign}9,007,199,254,740,779 J · ${sign}2,501,999,792,983.5% of capacity`,
    )).toBeVisible();
  });

  it("keeps total load, net power and their baseline differences exact for large integer readings", () => {
    const sample = { ...nominal, solar_power_w: Number.MAX_SAFE_INTEGER, base_load_w: Number.MAX_SAFE_INTEGER,
      payload_power_w: 2 };
    render(<TelemetrySummary sample={sample} baselineSample={nominal} configuration={configuration} />);

    expect(metric("Total load").getByText("9007199254740993 W", { exact: true })).toBeVisible();
    expect(metric("Total load").getByText("Baseline 10 W (payload 0 W) · Δ +9,007,199,254,740,983 W")).toBeVisible();
    expect(metric("Net power").getByText("−2 W", { exact: true })).toBeVisible();
    expect(metric("Net power").getByText("Baseline +50 W · Δ −52 W")).toBeVisible();
  });

  it("marks a repeated measurement and withholds differences from a later baseline", () => {
    const repeated = { ...stuck, t_s: 2_520, sampled_at_s: 2_400, battery_energy_j: 108_000, solar_power_w: 0,
      payload_power_w: 0 };
    const baseline = { ...nominal, t_s: 2_520, sampled_at_s: 2_520, battery_energy_j: 106_800, solar_power_w: 0 };
    render(<TelemetrySummary sample={repeated} baselineSample={baseline} configuration={configuration} />);

    expect(screen.getByText(/repeats the measurement taken at/)).toHaveTextContent(
      "Stale delivery. The delivery at 42:00 repeats the measurement taken at 40:00. "
      + "Age 120 s at delivery, above the 60 s limit. No new values were observed at 42:00.",
    );
    const values = screen.getByLabelText("Repeated telemetry from 40:00, delivered at 42:00");
    expect(within(values).getAllByText("Repeated")).toHaveLength(5);
    expect(metric("Battery energy").getByText("Baseline 29.7 Wh · difference unavailable")).toBeVisible();
    expect(screen.queryByText(/Δ/)).toBeNull();
  });

  it("states whether a repeated measurement is still within the age limit", () => {
    const repeated = { ...stuck, t_s: 2_460, sampled_at_s: 2_400 };
    render(<TelemetrySummary sample={repeated} baselineSample={undefined} configuration={configuration} />);
    expect(screen.getByText(/repeats the measurement/)).toHaveTextContent("Age 60 s at delivery, within the 60 s limit.");
    expect(screen.queryByText(/Baseline/)).toBeNull();
  });
});

describe("Scenario parameters", () => {
  it("shows the values, units and assumptions from the recorded configuration", () => {
    render(<ScenarioParameters configuration={{
      duration_s: 2400, sample_period_s: 30, eclipse_start_s: 600, eclipse_end_s: 1800,
      battery_capacity_j: 180_000, initial_energy_j: 90_000, safe_threshold_j: 72_000,
      sunlight_solar_power_w: 48, nominal_base_load_w: 16, safe_base_load_w: 8,
      nominal_payload_power_w: 9, max_telemetry_age_s: 95,
    }} />);
    const parameter = (label: string) => screen.getByText(label, { selector: "dt" }).nextElementSibling;

    expect(parameter("Duration")).toHaveTextContent("40 min 2,400 s · one delivery every 30 s (81 deliveries)");
    expect(parameter("Eclipse")).toHaveTextContent("10:00–30:00 600–1,800 s · 0 W solar generation");
    expect(parameter("Solar generation in sunlight")).toHaveTextContent("48 W");
    expect(parameter("Battery capacity")).toHaveTextContent("50.0 Wh 180,000 J");
    expect(parameter("Initial energy")).toHaveTextContent("25.0 Wh 90,000 J · 50.0% of capacity");
    expect(parameter("SAFE threshold")).toHaveTextContent(
      "20.0 Wh 72,000 J · 40.0% of capacity. Once a sample shows energy at or below this threshold, "
      + "SAFE must begin by the next sample and remain latched.",
    );
    expect(parameter("NOMINAL load")).toHaveTextContent("25 W Base 16 W and payload 9 W");
    expect(parameter("SAFE load")).toHaveTextContent(
      "8 W Base 8 W with the payload off. In a no-fault run, entering SAFE sheds the 9 W payload and 8 W of base load.",
    );
    expect(parameter("Telemetry age limit")).toHaveTextContent("95 s From measurement to delivery");
    expect(screen.getByText("Model assumptions and limitations", { selector: "h4" })).toBeInTheDocument();
    expect(screen.getByText(/The battery has no losses/)).toHaveTextContent(
      "The battery has no losses, power stays constant within each 30 s interval and modes change only at sample times. "
      + "It is not a high-fidelity or flight power model.",
    );
  });
});
