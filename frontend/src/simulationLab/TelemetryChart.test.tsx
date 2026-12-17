import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import type { TelemetrySample } from "./contract";
import { TelemetryChart } from "./TelemetryChart";

const heldTimes = [2460, 2520, 2580];
const samples: TelemetrySample[] = Array.from({ length: 61 }, (_, index) => {
  const time = index * 60;
  const safe = time >= 2400;
  return {
    t_s: time,
    sampled_at_s: heldTimes.includes(time) ? 2400 : time,
    battery_energy_j: time < 2640 ? 108_000 : 105_600,
    solar_power_w: 0,
    base_load_w: safe ? 10 : 18,
    payload_power_w: safe ? 0 : 12,
    mode: safe ? "SAFE" : "NOMINAL",
  };
});

const chartProps = {
  titleIcon: "chart-combined" as const,
  configuration: {
    duration_s: 3600, sample_period_s: 60, eclipse_start_s: 600, eclipse_end_s: 3000,
    battery_capacity_j: 360_000, initial_energy_j: 144_000, safe_threshold_j: 108_000,
    sunlight_solar_power_w: 60, nominal_base_load_w: 18, safe_base_load_w: 10,
    nominal_payload_power_w: 12, max_telemetry_age_s: 60,
  },
  heldTimes,
  modeTimes: [2400],
  evidenceTimes: [],
  onSeek: () => undefined,
};

function pathSegments(plot: HTMLElement) {
  const path = plot.querySelector("path.lab-series-line")?.getAttribute("d") ?? "";
  return path.trim().split(/\s+(?=M )/).map(segment => segment.split(/\s+/));
}

afterEach(cleanup);

describe("Telemetry chart gaps", () => {
  it("breaks the battery line and only marks a fresh measurement at the selected time", () => {
    const energyChart = (selectedTime: number) => (
      <TelemetryChart {...chartProps} title="Battery energy" unit="Wh" description="Test." minimumCeiling={50}
        series={[{ kind: "line", label: "Selected run", tone: "current", samples,
          value: sample => sample.battery_energy_j / 3600 }]}
        selectedTime={selectedTime} />
    );
    const { rerender } = render(energyChart(2520));
    const plot = screen.getByRole("img", { name: /Battery energy/ });
    const segments = pathSegments(plot);

    // At 10 plot units per minute, the last fresh point is at x=400 and the next is at x=440.
    expect(segments).toHaveLength(2);
    const [beforeGap, afterGap] = segments;
    expect(beforeGap.slice(-3)).toEqual(["L", "400", "60"]);
    expect(afterGap.slice(2, 5)).toEqual(["62", "L", "450"]);
    expect(Number(afterGap[1])).toBeCloseTo(440);
    expect(plot.querySelector(".lab-sample-dot")).toBeNull();

    rerender(energyChart(2640));
    const dot = plot.querySelector(".lab-sample-dot");
    expect(dot).toBeInTheDocument();
    expect(Number(dot?.getAttribute("cx"))).toBeCloseTo(440);
  });

  it("shows isolated energy readings for each series, including at the timeline ends", () => {
    const readings = samples.slice(0, 9);
    const withGaps = (gaps: number[], time: number, energy: number) => readings.map(sample => ({
      ...sample,
      sampled_at_s: gaps.includes(sample.t_s) ? sample.t_s - 60 : sample.t_s,
      battery_energy_j: sample.t_s === time ? energy : sample.battery_energy_j,
    }));
    const current = withGaps([60, 180, 420], 120, 142_200);
    const baseline = withGaps([120, 240], 180, 72_000);
    const energyChart = (selectedTime: number) => (
      <TelemetryChart {...chartProps} configuration={{ ...chartProps.configuration, duration_s: 480,
        eclipse_start_s: 60, eclipse_end_s: 360 }} heldTimes={[60, 180, 420]} modeTimes={[]}
        title="Battery energy" unit="Wh" description="Test." minimumCeiling={50} selectedTime={selectedTime}
        series={[
          { kind: "line", label: "Baseline", tone: "baseline", samples: baseline,
            value: sample => sample.battery_energy_j / 3600 },
          { kind: "line", label: "Selected run", tone: "current", samples: current,
            value: sample => sample.battery_energy_j / 3600 },
        ]} />
    );
    const { rerender } = render(energyChart(240));
    const plot = screen.getByRole("img", { name: /Battery energy/ });
    const points = (tone: string) => Array.from(plot.querySelectorAll(`.lab-isolated-dot[data-series="${tone}"]`),
      dot => [Number(dot.getAttribute("cx")), Number(dot.getAttribute("cy"))]);

    expect(points("current")).toEqual([[0, 60], [150, 31.5], [600, 60]]);
    expect(points("baseline")).toEqual([[225, 90]]);
    // The energy path cannot bridge from the isolated reading to a later fresh segment.
    const incidentLine = plot.querySelector('path[data-series="current"]')?.getAttribute("d");
    expect(incidentLine?.trim()).toMatch(/M 150 31\.5 M 300 60 L 375 60 L 450 60 M 600 60$/);

    rerender(energyChart(120));
    expect(points("current")).toEqual([[0, 60], [600, 60]]);
    const selected = plot.querySelectorAll('circle[data-series="current"][cx="150"]');
    expect(selected).toHaveLength(1);
    expect(selected[0]).toHaveClass("lab-sample-dot");
    expect(points("baseline")).toEqual([[225, 90]]);
  });

  it("plots the last fresh power through its interval before leaving a gap", () => {
    render(
      <TelemetryChart {...chartProps} title="Power" unit="W" description="Test." minimumCeiling={60}
        series={[{ kind: "line", label: "Total load", tone: "load", samples,
          value: sample => sample.base_load_w + sample.payload_power_w, stepped: true }]}
        selectedTime={2400} />,
    );
    const segments = pathSegments(screen.getByRole("img", { name: /Power in W/ }));

    // The 10 W step from 2400 s reaches the boundary at 2460 s, where the gap starts.
    expect(segments).toHaveLength(2);
    const [beforeGap, afterGap] = segments;
    expect(beforeGap.slice(-6)).toEqual(["H", "400", "V", "125", "H", "410"]);
    expect(afterGap.slice(2, 5)).toEqual(["125", "H", "450"]);
    expect(Number(afterGap[1])).toBeCloseTo(440);
  });

  it("stacks a band between its lower and upper values without filling the gap", () => {
    const bandSamples = [
      { ...samples[0], base_load_w: 18 },
      { ...samples[1], base_load_w: 10 },
      { ...samples[2], sampled_at_s: 60, base_load_w: 10 },
      { ...samples[3], base_load_w: 10 },
      { ...samples[4], base_load_w: 10 },
    ];
    render(
      <TelemetryChart {...chartProps} configuration={{ ...chartProps.configuration, duration_s: 240,
        eclipse_start_s: 0, eclipse_end_s: 60 }} title="Power" unit="W" description="Test." minimumCeiling={20}
        series={[{ kind: "band", label: "Base load", tone: "base", samples: bandSamples,
          value: sample => sample.base_load_w, lowerValue: () => 0 }]}
        heldTimes={[120]} modeTimes={[]} selectedTime={0} />,
    );
    const powerPlot = screen.getByRole("img", { name: /Power in W/ });
    expect(powerPlot.querySelector("path.lab-series-area")?.getAttribute("d")).toBe(
      "M 0 15 L 150 15 L 150 75 L 300 75 L 300 150 L 150 150 L 150 150 L 0 150 Z "
      + "M 450 75 L 600 75 L 600 75 L 600 75 L 600 150 L 600 150 L 600 150 L 450 150 Z",
    );
  });
});
