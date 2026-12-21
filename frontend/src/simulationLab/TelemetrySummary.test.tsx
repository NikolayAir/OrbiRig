import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import type { ScenarioConfiguration, TelemetrySample } from "./contract";
import { ScenarioParameters } from "./ScenarioParameters";
import { TelemetrySummary } from "./TelemetrySummary";
import { setupAppTests } from "../test/appTestSupport";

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

function expectDelta(label: string, baseline: string, delta: string) {
  const comparison = metric(label).getByText(baseline);
  expect(comparison).toBeVisible();
  expect(within(comparison).getByText(`Δ ${delta}`)).toBeVisible();
}

afterEach(cleanup);

describe("Telemetry summary", () => {
  it("shows energy in Wh with the complete power balance and baseline differences", () => {
    render(<TelemetrySummary sample={stuck} baselineSample={nominal} configuration={configuration} />);

    expect(screen.getByText("Measured and reported at 50:00. Net power applies until 51:00.")).toBeVisible();
    expect(screen.getByLabelText("Telemetry measured at 50:00")).toBeVisible();
    expect(metric("Battery energy").getByText("Simulation time 50:00")).toBeInTheDocument();
    expect(metric("Battery energy").getByText("26.3 Wh")).toBeVisible();
    expect(metric("Battery energy").getByText("94,800 J · 26.3% of capacity")).toBeVisible();
    expectDelta("Battery energy", "Baseline 28.3 Wh", "−2.0 Wh");
    expect(metric("Total load").getByText("22 W")).toBeVisible();
    expect(metric("Total load").getByText("Base 10 W + payload 12 W")).toBeVisible();
    expectDelta("Total load", "Baseline 10 W (payload 0 W)", "+12 W");
    expect(metric("Total load").getByText(/Δ \+12 W/).textContent).toContain("+12\u00a0W");
    expect(metric("Net power").getByText("+38 W")).toBeVisible();
    expect(metric("Net power").getByText("Power surplus")).toBeVisible();
    expectDelta("Net power", "Baseline +50 W", "−12 W");
    const solar = metric("Solar generation").getByText(/^Baseline/);
    expect(solar).toHaveTextContent("Baseline 60 W, no difference");
    expect(within(solar).getByText("no difference")).toBeVisible();
    expect(screen.queryByText("Stale", { exact: true })).toBeNull();
    for (const label of ["Battery energy", "Operating mode", "Solar generation", "Total load", "Net power"]) {
      const icon = screen.getByText(label, { selector: "dt" }).querySelector("svg");
      expect(icon).toHaveAttribute("aria-hidden", "true");
      expect(icon).toHaveAttribute("focusable", "false");
    }
  });

  it.each([
    { energyJ: 360_000, solarW: 60, energy: "100.0 Wh", power: "+30 W", balance: "Power surplus" },
    { energyJ: 0, solarW: 0, energy: "0.0 Wh", power: "−30 W", balance: "Power deficit" },
    { energyJ: 144_000, solarW: 30, energy: "40.0 Wh", power: "0 W", balance: "Balanced" },
  ])("reports $balance at $energy independently of the stored energy", ({ energyJ, solarW, energy, power, balance }) => {
    const sample: TelemetrySample = {
      t_s: 120, sampled_at_s: 120, battery_energy_j: energyJ, solar_power_w: solarW,
      base_load_w: 18, payload_power_w: 12, mode: "NOMINAL",
    };
    render(<TelemetrySummary sample={sample} baselineSample={undefined} configuration={configuration} />);

    expect(metric("Battery energy").getByText(energy, { exact: true })).toBeVisible();
    expect(metric("Net power").getByText(power, { exact: true })).toBeVisible();
    expect(metric("Net power").getByText(balance, { exact: true })).toBeVisible();
  });

  it("reports net power and stored energy at the final sample", () => {
    const time = configuration.duration_s;
    const last = { ...nominal, t_s: time, sampled_at_s: time, battery_energy_j: 132_000 };
    render(<TelemetrySummary sample={last} baselineSample={undefined} configuration={configuration} />);

    expect(screen.getByText("Measured and reported at 60:00. Final record of this run.")).toBeVisible();
    expect(metric("Battery energy").getByText("36.7 Wh", { exact: true })).toBeVisible();
    expect(metric("Net power").getByText("+50 W", { exact: true })).toBeVisible();
    expect(metric("Net power").getByText("Power surplus", { exact: true })).toBeVisible();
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

    expectDelta("Battery energy", "Baseline 28.3 Wh", display);
  });

  it("rounds a large battery difference to the correct tenth of a watt-hour", () => {
    const sample = { ...nominal, battery_energy_j: -9_007_199_254_740_659 };
    render(<TelemetrySummary sample={sample} baselineSample={nominal} configuration={configuration} />);

    // The exact difference is one joule below the boundary for rounding up in magnitude.
    expectDelta("Battery energy", "Baseline 28.3 Wh", "−2,501,999,793,011.8 Wh");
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
    expectDelta("Total load", "Baseline 10 W (payload 0 W)", "+9,007,199,254,740,983 W");
    expect(metric("Net power").getByText("−2 W", { exact: true })).toBeVisible();
    expectDelta("Net power", "Baseline +50 W", "−52 W");
  });

  it("marks an earlier measurement as stale and withholds differences from a later baseline", () => {
    const stale = { ...stuck, t_s: 2_520, sampled_at_s: 2_400, battery_energy_j: 108_000, solar_power_w: 0,
      payload_power_w: 0 };
    const baseline = { ...nominal, t_s: 2_520, sampled_at_s: 2_520, battery_energy_j: 106_800, solar_power_w: 0 };
    render(<TelemetrySummary sample={stale} baselineSample={baseline} configuration={configuration} />);

    expect(screen.getByText(/Report and baseline at 42:00/)).toHaveTextContent(
      "Stale reading from 40:00. Report and baseline at 42:00. Age 120 s, above the 60 s limit.",
    );
    const values = screen.getByLabelText("Stale telemetry measured at 40:00, delivered at 42:00");
    expect(within(values).getAllByText("Stale", { exact: true })).toHaveLength(5);
    const energy = metric("Battery energy").getByText(/^Baseline/);
    expect(energy).toHaveTextContent("Baseline 29.7 Wh, difference unavailable");
    expect(within(energy).getByText("difference unavailable")).toBeVisible();
    expect(screen.queryByText(/Δ/)).toBeNull();
  });

  it("states whether a stale delivery is still within the age limit", () => {
    const stale = { ...stuck, t_s: 2_460, sampled_at_s: 2_400 };
    render(<TelemetrySummary sample={stale} baselineSample={undefined} configuration={configuration} />);
    expect(screen.getByText(/reported at 41:00/)).toHaveTextContent("Age 60 s, within the 60 s limit.");
    expect(screen.queryByText(/Baseline/)).toBeNull();
  });
});

describe("Scenario parameters", () => {
  setupAppTests();

  it("shows the values, units and assumptions from the recorded configuration", () => {
    render(<ScenarioParameters configuration={{
      duration_s: 2400, sample_period_s: 30, eclipse_start_s: 600, eclipse_end_s: 1800,
      battery_capacity_j: 180_000, initial_energy_j: 90_000, safe_threshold_j: 72_000,
      sunlight_solar_power_w: 48, nominal_base_load_w: 16, safe_base_load_w: 8,
      nominal_payload_power_w: 9, max_telemetry_age_s: 95,
    }} />);
    const parameter = (label: string) => screen.getByText(label, { selector: "dt" }).nextElementSibling;

    expect(parameter("Duration")).toHaveTextContent("40 min 2,400 s · 81 telemetry records, one every 30 s");
    expect(parameter("Eclipse")).toHaveTextContent("10:00–30:00 600–1,800 s · 0 W solar generation");
    expect(parameter("Solar generation in sunlight")).toHaveTextContent("48 W");
    expect(parameter("Battery capacity")).toHaveTextContent("50.0 Wh 180,000 J");
    expect(parameter("Initial energy")).toHaveTextContent("25.0 Wh 90,000 J · 50.0% of capacity");
    expect(parameter("SAFE threshold")).toHaveTextContent(
      "20.0 Wh 72,000 J · 40.0% of capacity. Once energy falls to this level or below, "
      + "SAFE must start within 30 s and remain active.",
    );
    expect(parameter("NOMINAL load")).toHaveTextContent("25 W Base 16 W and payload 9 W");
    expect(parameter("SAFE load")).toHaveTextContent(
      "8 W Base 8 W with the payload off. In a no-fault run, entering SAFE sheds the 9 W payload and 8 W of base load.",
    );
    expect(parameter("Telemetry age limit")).toHaveTextContent("95 s Time between measurement and report");

    const trigger = screen.getByRole("button", { name: "Model guidance" });
    const disclosure = screen.getByText("Scenario parameters", { selector: "summary" }).parentElement!;
    expect(disclosure).not.toHaveAttribute("open");
    expect(trigger).toHaveAccessibleDescription("Simplified power model. Not for flight use.");
    fireEvent.click(trigger);
    const guide = within(screen.getByRole("dialog", { name: "Model assumptions and limitations" }));
    expect(disclosure).not.toHaveAttribute("open");
    const eclipses = guide.getByRole("tabpanel", { name: "Eclipses" });
    expect(eclipses).toHaveTextContent("Solar generation switches instantly between the configured sunlight power and zero at the fixed eclipse boundaries");
    const phases = within(eclipses).getAllByRole("listitem");
    expect(phases).toHaveLength(3);
    for (const [phase, power, timing] of [
      [phases[0], "48 W", "Before 10:00"],
      [phases[1], "0 W", "10:00–30:00"],
      [phases[2], "48 W", "From 30:00"],
    ] as const) {
      expect(within(phase).getByText(power, { exact: true })).toBeVisible();
      expect(within(phase).getByText(timing, { exact: true })).toBeVisible();
    }
    expect(eclipses).toHaveTextContent("omits partial shadow and orbital geometry");
    expect(eclipses).toHaveTextContent(
      "Power is constant within each interval. Operating mode and payload power change only at sample times.",
    );
    fireEvent.click(guide.getByRole("tab", { name: "Power & energy" }));
    expect(guide.getByRole("tabpanel", { name: "Power & energy" })).toHaveTextContent(
      "Battery energy in watt\u2011hours (Wh) and joules (J) reflects the initial stored energy "
      + "and the energy balance over preceding intervals.",
    );
    fireEvent.click(guide.getByRole("tab", { name: "Timing" }));
    const timing = guide.getByRole("tabpanel", { name: "Timing" });
    expect(timing).toHaveTextContent("Net power at measurement time determines the change over the next 30 s");
    expect(timing).toHaveTextContent("No interval follows the final simulation time");
    expect(timing).toHaveTextContent("A stale record reports an earlier measurement");
    fireEvent.click(guide.getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
    expect(disclosure).not.toHaveAttribute("open");
  });

  it("explains how the power balance affects stored energy at the battery limits", () => {
    render(<ScenarioParameters configuration={configuration} />);
    const disclosure = screen.getByText("Scenario parameters", { selector: "summary" }).parentElement!;
    disclosure.setAttribute("open", "");
    fireEvent.click(screen.getByRole("button", { name: "Model guidance" }));
    const guide = within(screen.getByRole("dialog", { name: "Model assumptions and limitations" }));
    fireEvent.click(guide.getByRole("tab", { name: "Power & energy" }));
    const notes = guide.getByRole("tabpanel", { name: "Power & energy" });
    expect(notes).toHaveTextContent("Net power in watts (W) is solar generation minus total load");
    expect(notes).toHaveTextContent("Power surplus, Power deficit and Balanced labels describe generation relative to consumption");
    expect(notes).toHaveTextContent("A surplus (positive net power) adds energy up to battery capacity");
    expect(notes).toHaveTextContent("A deficit (negative net power) reduces energy to a minimum of zero");
    expect(notes).toHaveTextContent(
      "Stored energy stays unchanged at full capacity during a surplus, at zero during a deficit, "
      + "or when generation matches the load (zero net power).",
    );
    fireEvent.click(guide.getByRole("tab", { name: "Model limits" }));
    const limits = guide.getByRole("tabpanel", { name: "Model limits" });
    expect(limits).toHaveTextContent("The battery is ideal and lossless and has fixed capacity");
    expect(limits).toHaveTextContent("At zero stored energy, the model still applies the selected loads");
    expect(limits).toHaveTextContent("without simulating the effects of insufficient power");
    expect(limits).toHaveTextContent("not for flight use");
    fireEvent.click(guide.getByRole("button", { name: "Close" }));
    expect(disclosure).toHaveAttribute("open");
  });
});
