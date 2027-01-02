import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { ScenarioConfiguration, TelemetrySample } from "./contract";
import { StateTimeline } from "./StateTimeline";
import { TelemetryChart } from "./TelemetryChart";
import { TelemetryTable } from "./TelemetryTable";

const configuration = {
  duration_s: 300, sample_period_s: 60, eclipse_start_s: 60, eclipse_end_s: 240, max_telemetry_age_s: 60,
} as ScenarioConfiguration;

function sample(t_s: number, sampled_at_s: number, mode: "NOMINAL" | "SAFE", payload_power_w: number): TelemetrySample {
  return { t_s, sampled_at_s, battery_energy_j: 108_000, solar_power_w: 0, base_load_w: 10, payload_power_w, mode };
}

// SAFE begins at 02:00. The 03:00 and 04:00 deliveries repeat the 02:00 measurement.
const samples = [
  sample(0, 0, "NOMINAL", 12), sample(60, 60, "NOMINAL", 12), sample(120, 120, "SAFE", 0),
  sample(180, 120, "SAFE", 0), sample(240, 120, "SAFE", 0), sample(300, 300, "SAFE", 0),
];

afterEach(cleanup);

describe("State timeline", () => {
  it("describes observed states and leaves intervals after repeated measurements unobserved", () => {
    render(<StateTimeline configuration={configuration} samples={samples} selectedTime={180} evidenceTimes={[]}
      onSeek={() => undefined} />);

    expect(screen.getByText(/^Illumination \(scenario\)/)).toHaveTextContent(
      "Illumination (scenario): Sunlight 00:00–01:00, Eclipse 01:00–04:00, Sunlight 04:00–05:00.",
    );
    expect(screen.getByText(/^Operating mode \(observed\)/)).toHaveTextContent(
      "Operating mode (observed): NOMINAL 00:00–02:00, SAFE 02:00–03:00, Not observed 03:00–05:00.",
    );
    expect(screen.getByText(/^Payload \(observed\)/)).toHaveTextContent(
      "Payload (observed): On (12 W) 00:00–02:00, Off 02:00–03:00, Not observed 03:00–05:00.",
    );
  });

  it("aligns both partial-shadow bands with the configured times despite stale and contradictory readings", () => {
    const partial = { ...configuration, umbra_start_s: 120, umbra_end_s: 180 };
    const props = { configuration: partial, selectedTime: 180, evidenceTimes: [], onSeek: () => undefined };
    render(<>
      <StateTimeline {...props} samples={samples} />
      <TelemetryChart {...props} title="Power" titleIcon="sun" unit="W" minimumCeiling={60}
        description="Reported power" series={[{
          kind: "line", label: "Solar", tone: "solar", samples, value: sample => sample.solar_power_w, stepped: true,
        }]} heldTimes={[180, 240]} modeTimes={[]} />
    </>);
    expect(screen.getByText(/^Illumination \(scenario\)/)).toHaveTextContent(
      "Sunlight 00:00–01:00, Partial shadow 01:00–02:00, Full shadow 02:00–03:00, Partial shadow 03:00–04:00, Sunlight 04:00–05:00.",
    );
    expect(screen.getByText(/^Operating mode \(observed\)/)).toHaveTextContent("Not observed 03:00–05:00");
    const plot = screen.getByRole("img", { name: /Power in W/ });
    const partialBands = plot.querySelectorAll(".lab-partial-band");
    expect(partialBands).toHaveLength(2);
    expect(partialBands[0]).toHaveAttribute("x", "120");
    expect(partialBands[1]).toHaveAttribute("x", "360");
    expect(plot.querySelector(".lab-eclipse-band")).toHaveAttribute("x", "240");
    expect(plot.querySelector(".lab-eclipse-band")).toHaveAttribute("width", "120");
  });

  it("keeps changes in non-zero payload power visible on the timeline", () => {
    const readings = [
      sample(0, 0, "NOMINAL", 12), sample(60, 60, "NOMINAL", 6), sample(120, 120, "NOMINAL", 6),
      sample(180, 180, "NOMINAL", 12), sample(240, 240, "SAFE", 0), sample(300, 300, "SAFE", 0),
    ];
    render(<StateTimeline configuration={configuration} samples={readings} selectedTime={60} evidenceTimes={[]}
      onSeek={() => undefined} />);

    expect(screen.getByText(/^Payload \(observed\)/)).toHaveTextContent(
      "Payload (observed): On (12 W) 00:00–01:00, On (6 W) 01:00–03:00, On (12 W) 03:00–04:00, Off 04:00–05:00.",
    );
    expect(screen.getByTitle("On (6 W), 01:00–03:00")).toBeVisible();
  });

  it("shows a negative payload reading separately from an off interval", () => {
    const readings = [
      sample(0, 0, "NOMINAL", 12), sample(60, 60, "SAFE", -6), sample(120, 120, "SAFE", -6),
      sample(180, 180, "SAFE", 0), sample(240, 120, "SAFE", -6), sample(300, 300, "SAFE", 0),
    ];
    render(<StateTimeline configuration={configuration} samples={readings} selectedTime={60} evidenceTimes={[]}
      onSeek={() => undefined} />);

    expect(screen.getByText(/^Payload \(observed\)/)).toHaveTextContent(
      "Payload (observed): On (12 W) 00:00–01:00, Reported −6 W 01:00–03:00, Off 03:00–04:00, Not observed 04:00–05:00.",
    );
    expect(screen.getByTitle("Reported −6 W, 01:00–03:00")).toHaveAttribute("data-state", "negative");
  });
});

describe("Telemetry age plot", () => {
  it("draws bars for stale records and marks only ages above the limit", () => {
    const { container } = render(
      <TelemetryChart configuration={{ ...configuration, eclipse_start_s: 0, eclipse_end_s: 60 }}
        title="Telemetry age at delivery" titleIcon="clock" unit="s" description="Test." minimumCeiling={120}
        series={[{ kind: "bars", label: "Within the limit", tone: "age", samples,
          value: value => value.t_s - value.sampled_at_s }]}
        reference={{ value: 60, label: "60 s limit" }} selectedTime={0} heldTimes={[]} modeTimes={[]}
        evidenceTimes={[]} onSeek={() => undefined} />,
    );
    const bars = Array.from(container.querySelectorAll(".lab-series-bar"),
      bar => [bar.getAttribute("height"), bar.getAttribute("data-over-limit")]);
    // The 0 to 125 s axis uses 1.2 px per second on the 150 px plot.
    expect(bars).toEqual([["72", "false"], ["144", "true"]]);
    expect(screen.getByText("Above the limit")).toBeInTheDocument();
  });
});

describe("Telemetry table", () => {
  it("lists deliveries in order with their status and moves the replay to a chosen row", () => {
    const onSeek = vi.fn();
    render(<TelemetryTable configuration={configuration} samples={samples} selectedTime={180} evidenceTimes={[240]}
      onSeek={onSeek} />);

    expect(screen.getByText("Telemetry samples (6 records, 2 stale)")).toBeInTheDocument();
    const rows = screen.getAllByRole("row").slice(1);
    expect(rows.map(row => within(row).getAllByRole("cell")[2].textContent)).toEqual([
      "Fresh", "Fresh", "Fresh", "Stale, within age limit", "Stale, over age limit", "Fresh",
    ]);
    expect(rows[3]).toHaveAttribute("aria-current", "true");
    expect(rows[4]).toHaveAttribute("data-evidence", "true");
    // Net power is solar generation minus total load: 0 − (10 + 12) W.
    expect(within(rows[0]).getAllByRole("cell").at(-1)).toHaveTextContent("−22");

    fireEvent.click(screen.getByRole("button", { name: "Show 04:00 in the plots" }));
    expect(onSeek).toHaveBeenCalledWith(240);
  });

  it("keeps the derived power columns exact for large integer readings", () => {
    const reading = { ...samples[0], solar_power_w: Number.MAX_SAFE_INTEGER, base_load_w: Number.MAX_SAFE_INTEGER,
      payload_power_w: 2 };
    render(<TelemetryTable configuration={configuration} samples={[reading]} selectedTime={0}
      evidenceTimes={[]} onSeek={() => undefined} />);

    const cells = screen.getAllByRole("cell");
    expect(cells.at(-2)?.textContent).toBe("9007199254740993");
    expect(cells.at(-1)?.textContent).toBe("−2");
  });

  it("rounds a large battery reading to the correct tenth of a watt-hour", () => {
    const reading = { ...samples[0], battery_energy_j: 9_007_199_254_740_779 };
    render(<TelemetryTable configuration={configuration} samples={[reading]} selectedTime={0}
      evidenceTimes={[]} onSeek={() => undefined} />);

    fireEvent.click(screen.getByText(/^Telemetry samples/, { selector: "summary" }));

    expect(screen.getByRole("cell", { name: "2,501,999,792,983.5" })).toBeVisible();
    expect(screen.getByRole("cell", { name: "9,007,199,254,740,779" })).toBeVisible();
  });
});
