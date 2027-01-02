import { describe, expect, it } from "vitest";

import { prescribedSolarW } from "./solarSchedule";

const binary = {
  scenario_id: "eps_eclipse",
  requirements_version: 2,
  configuration: {
    duration_s: 3600, sample_period_s: 60, eclipse_start_s: 600, eclipse_end_s: 3000,
    sunlight_solar_power_w: 60,
    battery_capacity_j: 360_000, initial_energy_j: 144_000, safe_threshold_j: 108_000,
    nominal_base_load_w: 18, safe_base_load_w: 10, nominal_payload_power_w: 12, max_telemetry_age_s: 60,
  },
} as const;

const partial = {
  scenario_id: "eps_eclipse_partial_shadow",
  requirements_version: 3,
  configuration: { ...binary.configuration, umbra_start_s: 780, umbra_end_s: 2820 },
} as const;

describe("Prescribed solar power", () => {
  it.each([1, 2] as const)("switches directly at both Binary eclipse boundaries under v%i", version => {
    const run = { ...binary, requirements_version: version };
    for (const [time, watts] of [[0, 60], [540, 60], [600, 0], [2940, 0], [3000, 60], [3600, 60]]) {
      expect(prescribedSolarW(run, time), `report at ${time} s`).toBe(watts);
    }
  });

  it("uses the supplied Binary eclipse boundaries and full-sun power", () => {
    const configuration = { ...binary.configuration, eclipse_start_s: 120, eclipse_end_s: 420, sunlight_solar_power_w: 48 };
    const run = { ...binary, configuration };
    expect(prescribedSolarW(run, 60)).toBe(48);
    expect(prescribedSolarW(run, 120)).toBe(0);
    expect(prescribedSolarW(run, 420)).toBe(48);
  });

  it.each([
    [0, 60], [540, 60], [600, 50], [660, 30], [720, 10], [780, 0],
    [2760, 0], [2820, 10], [2880, 30], [2940, 50], [3000, 60], [3600, 60],
  ])("in Partial-shadow eclipse at report time %i s is %i W", (time, watts) => {
    expect(prescribedSolarW(partial, time)).toBe(watts);
  });

  it.each([0, 600])("excludes incompatible rules and configurations at %i s", time => {
    expect(prescribedSolarW({ ...binary, requirements_version: 3 }, time)).toBeUndefined();
    expect(prescribedSolarW({ ...binary, configuration: partial.configuration }, time)).toBeUndefined();
    expect(prescribedSolarW({ ...partial, requirements_version: 2 }, time)).toBeUndefined();
    expect(prescribedSolarW({ ...partial, configuration: binary.configuration }, time)).toBeUndefined();
  });
});
