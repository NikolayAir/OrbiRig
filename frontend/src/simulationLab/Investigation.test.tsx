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

// Exercise the configured step through the controls. This synthetic schedule
// is a component fixture, not a document supported by the evidence reader.
const shortRun: CompletedRun = {
  ...run,
  configuration: {
    ...run.configuration, duration_s: 120, sample_period_s: 30, eclipse_start_s: 30, eclipse_end_s: 90,
  },
  samples: [0, 30, 60, 90, 120].map(time => ({
    ...run.samples[0], t_s: time, sampled_at_s: time === 90 ? 60 : time,
    mode: time < 60 ? "NOMINAL" : "SAFE",
  })),
  checks: [{
    requirement_id: "PWR-002", title: "SAFE entry and latch", outcome: "FAIL",
    expected: "Enter SAFE at or below 108000 J or by the next sample.",
    actual: "SAFE began at 60 s with energy still above the threshold.", evidence_times_s: [30, 60],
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

  it("keeps the last manual selection when replay is interrupted between deliveries", () => {
    render(<Investigation run={shortRun} baseline={null} baselineHint={null} source="simulation" active />);
    expect(slider()).toHaveAttribute("step", "30");
    fireEvent.click(screen.getByRole("button", { name: "Play replay" }));
    waitSteps(1);
    expect(slider()).toHaveValue("30");
    expect(replay()).toHaveTextContent("00:30 / 02:00");
    expect(replay()).toHaveTextContent("In eclipse");

    act(() => { vi.advanceTimersByTime(199); });
    for (const value of ["120", "0", "90"]) fireEvent.change(slider(), { target: { value } });
    waitSteps(2);
    expect(slider()).toHaveValue("90");
    expect(replay()).toHaveTextContent("01:30 / 02:00");
    expect(replay()).toHaveTextContent("In sunlight");
    expect(replay()).toHaveTextContent("Measured 01:00");
    expect(replay()).toHaveTextContent("Age 30 s");
    expect(replay()).not.toHaveTextContent(/NOMINAL|SAFE|Payload|Solar|Battery|Net/);
    expect(screen.getByRole("button", { name: "Play replay" })).toBeDefined();
  });

  it("ends a drag when the Lab is hidden and ignores extra pointers", () => {
    const view = (active: boolean) => <Investigation run={shortRun} baseline={null} baselineHint={null}
      source="simulation" active={active} />;
    const { rerender } = render(view(true));
    const controls = replay().querySelector(".lab-path-controls")!;
    // With the planet centred at 200 px, each SVG unit spans 2 px.
    // Drag from the last record (344 px) to eclipse exit (296 px).
    // The report at 01:30 repeats the measurement taken at 01:00.
    const getScreenCTM = () => ({ f: 200, d: 2 });
    Object.assign(controls, { getScreenCTM, setPointerCapture: vi.fn() });
    const symbol = controls.querySelector(".lab-spacecraft")!;
    const press = { pointerId: 1, isPrimary: true, clientY: 344, button: 0 };
    fireEvent.pointerDown(symbol, { ...press, button: 2 });
    fireEvent.pointerDown(symbol, { ...press, isPrimary: false });
    expect(controls.setPointerCapture).not.toHaveBeenCalled();

    fireEvent.pointerDown(symbol, press);
    expect(controls.setPointerCapture).toHaveBeenCalledWith(1);
    fireEvent.pointerDown(controls, { ...press, pointerId: 2, clientY: 56 });
    fireEvent.pointerMove(controls, { pointerId: 2, clientY: 56 });
    expect(slider()).toHaveValue("120");
    fireEvent.pointerMove(controls, { pointerId: 1, clientY: 296 });
    expect(slider()).toHaveValue("90");
    expect(replay()).toHaveTextContent("In sunlight");
    expect(replay()).toHaveTextContent("Measured 01:00");

    rerender(view(false));
    rerender(view(true));
    const restored = replay().querySelector(".lab-path-controls")!;
    Object.assign(restored, { getScreenCTM });
    fireEvent.pointerMove(restored, { pointerId: 1, clientY: 56 });
    expect(slider()).toHaveValue("90");
  });

  it.each(["pointercancel", "lostpointercapture"])("ignores later moves after %s", eventType => {
    render(<Investigation run={shortRun} baseline={null} baselineHint={null} source="simulation" active />);
    const controls = replay().querySelector(".lab-path-controls")!;
    Object.assign(controls, { getScreenCTM: () => ({ f: 100, d: 1 }), setPointerCapture: vi.fn() });
    const touch = { pointerId: 7, isPrimary: true, pointerType: "touch", button: 0 };
    fireEvent.pointerDown(controls.querySelector(".lab-spacecraft")!, { ...touch, clientY: 172 });
    fireEvent.pointerMove(controls, { ...touch, clientY: 100 });
    expect(slider()).toHaveValue("60");
    fireEvent(controls, new PointerEvent(eventType, { ...touch, bubbles: true }));
    fireEvent.pointerMove(controls, { ...touch, clientY: 52 });
    expect(slider()).toHaveValue("60");
  });

  it("steps and follows supporting records on a 30-second schedule", () => {
    render(<Investigation run={shortRun} baseline={null} baselineHint={null} source="simulation" active />);
    fireEvent.click(screen.getByRole("button", { name: /PWR-002/ }));
    expect(slider()).toHaveValue("30");
    expect(replay()).toHaveTextContent("00:30 / 02:00");
    expect(replay()).toHaveTextContent("NOMINAL");

    fireEvent.click(screen.getByRole("button", { name: "Next sample" }));
    expect(slider()).toHaveValue("60");
    expect(replay()).toHaveTextContent("01:00 / 02:00");
    expect(replay()).toHaveTextContent("SAFE");
    fireEvent.click(screen.getByRole("button", { name: "Previous sample" }));
    expect(slider()).toHaveValue("30");
    expect(replay()).toHaveTextContent("00:30 / 02:00");

    fireEvent.click(screen.getByRole("button", { name: /Go to 01:00/ }));
    expect(slider()).toHaveFocus();
    expect(replay()).toHaveTextContent("01:00 / 02:00");
    fireEvent.click(screen.getByRole("button", { name: /Go to 00:30/ }));
    expect(slider()).toHaveValue("30");
    expect(replay()).toHaveTextContent("00:30 / 02:00");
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
