import type { CompletedRun } from "./contract";

// Requirements v3 prescribe one report interval per partial-shadow step.
// These values describe the scenario. Python checks the measured powers.
export const PARTIAL_SHADOW_V3 = {
  entryW: [50, 30, 10],
  fullShadowW: 0,
  exitW: [10, 30, 50],
} as const;

export function prescribedSolarW(
  run: Pick<CompletedRun, "scenario_id" | "requirements_version" | "configuration">,
  reportTimeS: number,
) {
  const { configuration } = run;
  if (run.scenario_id !== "eps_eclipse_partial_shadow" || run.requirements_version !== 3
    || configuration.umbra_start_s === undefined) return undefined;

  const { eclipse_start_s, eclipse_end_s, umbra_start_s, umbra_end_s, sample_period_s } = configuration;
  if (reportTimeS < eclipse_start_s || reportTimeS >= eclipse_end_s) return configuration.sunlight_solar_power_w;
  if (reportTimeS < umbra_start_s) {
    return PARTIAL_SHADOW_V3.entryW[Math.floor((reportTimeS - eclipse_start_s) / sample_period_s)];
  }
  if (reportTimeS < umbra_end_s) return PARTIAL_SHADOW_V3.fullShadowW;
  return PARTIAL_SHADOW_V3.exitW[Math.floor((reportTimeS - umbra_end_s) / sample_period_s)];
}
