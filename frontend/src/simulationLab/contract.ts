export const EPS_SCENARIO_ID = "eps_eclipse";

export const FAULT_PROFILES = {
  none: { label: "No fault", description: "Record a baseline for comparison." },
  payload_stuck_on: {
    label: "Payload stuck on",
    description: "Keep the payload drawing power after entering SAFE.",
  },
  stale_telemetry: {
    label: "Stale telemetry",
    description: "Repeat an earlier measurement after entering SAFE.",
  },
} as const;

export type FaultProfile = keyof typeof FAULT_PROFILES;
export type VerificationVerdict = "PASS" | "FAIL" | "INCONCLUSIVE";

export interface ScenarioConfiguration {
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
}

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
  requirements_version: number;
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
