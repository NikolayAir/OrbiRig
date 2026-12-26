import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { CompletedRun } from "./contract";
import { Investigation } from "./Investigation";

// Five deliveries, one per minute, so each replay step moves the slider by 60 s.
const run: CompletedRun = {
  document_type: "simulation_run",
  schema_version: 1,
  run_id: "5f0a6c1e-8a43-4f53-9d55-0c6c1ad3e2b4",
  executed_at: "2026-11-27T10:00:00Z",
  scenario_id: "eps_eclipse",
  fault_profile: "payload_stuck_on",
  configuration: {
    duration_s: 240, sample_period_s: 60, eclipse_start_s: 60, eclipse_end_s: 180,
    battery_capacity_j: 360_000, initial_energy_j: 144_000, safe_threshold_j: 108_000,
    sunlight_solar_power_w: 60, nominal_base_load_w: 18, safe_base_load_w: 10,
    nominal_payload_power_w: 12, max_telemetry_age_s: 60,
  },
  target: { id: "orbirig_eps", model_version: 1, telemetry_schema_version: 1 },
  requirements_version: 2,
  status: "completed",
  verdict: "FAIL",
  diagnostic: null,
  samples: Array.from({ length: 5 }, (_, index) => ({
    t_s: index * 60, sampled_at_s: index * 60, battery_energy_j: 144_000,
    solar_power_w: 0, base_load_w: 18, payload_power_w: 12, mode: "NOMINAL",
  })),
  checks: [{
    requirement_id: "PWR-004", title: "Payload shutdown in SAFE", outcome: "FAIL",
    expected: "No payload consumption in SAFE.", actual: "Payload consumed 12 W in SAFE.",
    evidence_times_s: [180, 120],
  }],
};

const replay = () => screen.getByRole("figure", { name: "Eclipse replay" });
const slider = () => screen.getByRole("slider", { name: "Simulation time" });

// React schedules the next replay step after rendering the previous one.
function waitSteps(count: number) {
  for (let step = 0; step < count; step += 1) {
    act(() => {
      vi.advanceTimersByTime(200);
    });
  }
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("Simulation Lab replay", () => {
  it("waits while the Lab is hidden or busy and stops at the final delivery", () => {
    const { rerender } = render(<Investigation run={run} baseline={null} baselineHint={null} source="simulation" active />);
    expect(slider()).toHaveProperty("value", "240");

    fireEvent.click(screen.getByRole("button", { name: "Play replay" }));
    expect(slider()).toHaveProperty("value", "0");
    expect(replay()).toHaveTextContent("00:00 / 04:00");
    waitSteps(1);
    expect(slider()).toHaveProperty("value", "60");

    rerender(<Investigation run={run} baseline={null} baselineHint={null} source="simulation" active={false} />);
    waitSteps(5);
    expect(slider()).toHaveProperty("value", "60");
    expect(replay()).toHaveTextContent("01:00 / 04:00");
    expect(screen.getByRole("button", { name: "Pause replay" })).toBeDefined();

    rerender(<Investigation run={run} baseline={null} baselineHint={null} source="simulation" active />);
    waitSteps(1);
    expect(slider()).toHaveProperty("value", "120");
    waitSteps(5);
    expect(slider()).toHaveProperty("value", "240");
    expect(replay()).toHaveTextContent("04:00 / 04:00");
    expect(screen.getByRole("button", { name: "Play replay" })).toBeDefined();
  });

  it("stops replay at the earliest delivery cited by a selected requirement", () => {
    render(<Investigation run={run} baseline={null} baselineHint={null} source="simulation" active />);
    fireEvent.click(screen.getByRole("button", { name: "Play replay" }));
    waitSteps(1);

    fireEvent.click(screen.getByRole("button", { name: /PWR-004/ }));
    expect(slider()).toHaveProperty("value", "120");
    waitSteps(5);
    expect(slider()).toHaveProperty("value", "120");
    expect(replay()).toHaveTextContent("02:00 / 04:00");
    expect(screen.getByRole("button", { name: "Play replay" })).toBeDefined();
  });
});
