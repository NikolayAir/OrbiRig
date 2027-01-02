export const EPS_SCENARIO_ID = "eps_eclipse";
const SUPPORTED_EPS_REQUIREMENTS_VERSIONS = [1, 2] as const;
type EpsRequirementsVersion = typeof SUPPORTED_EPS_REQUIREMENTS_VERSIONS[number];
export const EPS_REQUIREMENTS_VERSION = 2 satisfies EpsRequirementsVersion;

export function isSupportedEpsRequirementsVersion(value: unknown): value is EpsRequirementsVersion {
  return SUPPORTED_EPS_REQUIREMENTS_VERSIONS.some(version => version === value);
}

export const FAULT_PROFILES = {
  none: { label: "No fault", description: "A passing run becomes the comparison baseline." },
  payload_stuck_on: {
    label: "Payload stuck on",
    description: "Payload draws power after SAFE entry.",
  },
  stale_telemetry: {
    label: "Stale telemetry",
    description: "Report the first SAFE measurement three more times.",
  },
} as const;

export type FaultProfile = keyof typeof FAULT_PROFILES;
export type VerificationVerdict = "PASS" | "FAIL" | "INCONCLUSIVE";

// The binary eclipse has no separate full-shadow boundaries.
export type ScenarioConfiguration = (
  | { umbra_start_s?: never; umbra_end_s?: never }
  | { umbra_start_s: number; umbra_end_s: number }
) & {
  duration_s: number;
  sample_period_s: number;
  eclipse_start_s: number;
  eclipse_end_s: number;
  battery_capacity_j: number;
  initial_energy_j: number;
  safe_threshold_j: number;
  sunlight_solar_power_w: number;
  nominal_base_load_w: number;
  safe_base_load_w: number;
  nominal_payload_power_w: number;
  max_telemetry_age_s: number;
};

export interface TelemetrySample {
  t_s: number;
  sampled_at_s: number;
  battery_energy_j: number;
  solar_power_w: number;
  base_load_w: number;
  payload_power_w: number;
  mode: "NOMINAL" | "SAFE";
}

export interface RequirementResult {
  requirement_id: string;
  title: string;
  outcome: "PASS" | "FAIL" | "UNAVAILABLE";
  expected: string;
  actual: string;
  evidence_times_s: readonly number[];
}

interface RunMetadata {
  document_type: "simulation_run";
  schema_version: 1;
  run_id: string;
  executed_at: string;
  scenario_id: typeof EPS_SCENARIO_ID;
  fault_profile: FaultProfile;
  configuration: ScenarioConfiguration;
  target: { id: string; model_version: number; telemetry_schema_version: number };
  requirements_version: EpsRequirementsVersion;
}

export interface CompletedRun extends RunMetadata {
  status: "completed";
  verdict: VerificationVerdict;
  samples: readonly TelemetrySample[];
  checks: readonly RequirementResult[];
  diagnostic: null;
}

interface UnsuccessfulRun extends RunMetadata {
  status: "collection_error" | "invalid_telemetry";
  verdict: null;
  samples: readonly [];
  checks: readonly [];
  diagnostic: { code: string; message: string };
}

export type RunEvidence = CompletedRun | UnsuccessfulRun;

export type SimulationResponse =
  | { kind: "evidence"; evidence: RunEvidence; evidenceJson: string }
  | { kind: "error"; message: string };
