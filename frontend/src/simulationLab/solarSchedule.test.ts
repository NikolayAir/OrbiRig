import { describe, expect, it } from "vitest";

import { prescribedSolarW } from "./solarSchedule";

const partial = {
  scenario_id: "eps_eclipse_partial_shadow",
  requirements_version: 3,
  configuration: {
    duration_s: 3600, sample_period_s: 60, eclipse_start_s: 600, eclipse_end_s: 3000,
    umbra_start_s: 780, umbra_end_s: 2820, sunlight_solar_power_w: 60,
    battery_capacity_j: 360_000, initial_energy_j: 144_000, safe_threshold_j: 108_000,
    nominal_base_load_w: 18, safe_base_load_w: 10, nominal_payload_power_w: 12, max_telemetry_age_s: 60,
  },
} as const;

describe("Prescribed solar power", () => {
  it.each([
    [0, 60], [540, 60], [600, 50], [660, 30], [720, 10], [780, 0],
    [2760, 0], [2820, 10], [2880, 30], [2940, 50], [3000, 60], [3600, 60],
  ])("at report time %i s is %i W", (time, watts) => {
    expect(prescribedSolarW(partial, time)).toBe(watts);
  });

  it("limits the schedule to Partial shadow under requirements v3", () => {
    expect(prescribedSolarW({ ...partial, scenario_id: "eps_eclipse" }, 600)).toBeUndefined();
    expect(prescribedSolarW({ ...partial, requirements_version: 2 }, 600)).toBeUndefined();
  });
});
