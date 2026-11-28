import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import type { ScenarioConfiguration, TelemetrySample } from "./contract";
import { StateTimeline } from "./StateTimeline";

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
});
