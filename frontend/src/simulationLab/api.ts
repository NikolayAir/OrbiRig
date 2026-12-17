import {
  EPS_REQUIREMENTS_VERSION,
  EPS_SCENARIO_ID,
  FAULT_PROFILES,
  isSupportedEpsRequirementsVersion,
  type FaultProfile,
  type RequirementResult,
  type RunEvidence,
  type ScenarioConfiguration,
  type SimulationResponse,
  type TelemetrySample,
  type VerificationVerdict,
} from "./contract";

const EPS_CONFIGURATION = {
  duration_s: 3600,
  sample_period_s: 60,
  eclipse_start_s: 600,
  eclipse_end_s: 3000,
  battery_capacity_j: 360_000,
  initial_energy_j: 144_000,
  safe_threshold_j: 108_000,
  sunlight_solar_power_w: 60,
  nominal_base_load_w: 18,
  safe_base_load_w: 10,
  nominal_payload_power_w: 12,
  max_telemetry_age_s: 60,
} satisfies ScenarioConfiguration;
const EPS_TARGET_ID = "orbirig_eps";
const EPS_TELEMETRY_SCHEMA_VERSION = 1;
const EPS_REQUIREMENT_IDS = ["PWR-001", "PWR-002", "PWR-003", "PWR-004"] as const;
const COLLECTION_ERROR_CODES = new Set([
  "target_unavailable",
  "target_start_failed",
  "target_timed_out",
  "target_output_limit",
  "target_exit_failed",
  "target_io_failed",
]);

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isText(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function isUtcTimestamp(value: unknown): value is string {
  if (typeof value !== "string" || value.startsWith("0000-")
    || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?Z$/.test(value)) return false;

  const date = new Date(value);
  // Browsers can normalise impossible dates and times.
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 19) === value.slice(0, 19);
}

function isInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value);
}

function isPositiveInteger(value: unknown): value is number {
  return isInteger(value) && value > 0;
}

function isConfiguration(value: unknown): value is ScenarioConfiguration {
  // With equal key counts, finding every expected value also rules out unknown keys.
  return isObject(value)
    && Object.keys(value).length === Object.keys(EPS_CONFIGURATION).length
    && Object.entries(EPS_CONFIGURATION).every(([key, expected]) => value[key] === expected);
}

function isDeliveryTime(value: unknown, configuration: ScenarioConfiguration): value is number {
  return isInteger(value) && value >= 0 && value <= configuration.duration_s
    && value % configuration.sample_period_s === 0;
}

function isSample(value: unknown, index: number, configuration: ScenarioConfiguration): value is TelemetrySample {
  return isObject(value)
    && value.t_s === index * configuration.sample_period_s
    && isDeliveryTime(value.sampled_at_s, configuration)
    && value.sampled_at_s <= value.t_s
    && isInteger(value.battery_energy_j)
    && isInteger(value.solar_power_w)
    && isInteger(value.base_load_w)
    && isInteger(value.payload_power_w)
    && (value.mode === "NOMINAL" || value.mode === "SAFE");
}

function isCheck(value: unknown, configuration: ScenarioConfiguration): value is RequirementResult {
  return isObject(value)
    && isText(value.requirement_id) && isText(value.title)
    && (value.outcome === "PASS" || value.outcome === "FAIL" || value.outcome === "UNAVAILABLE")
    && isText(value.expected) && isText(value.actual)
    && Array.isArray(value.evidence_times_s)
    && value.evidence_times_s.every(time => isDeliveryTime(time, configuration))
    && new Set(value.evidence_times_s).size === value.evidence_times_s.length;
}

function hasConsistentVerdict(checks: readonly RequirementResult[], verdict: VerificationVerdict): boolean {
  if (checks.some(check => check.outcome === "FAIL")) return verdict === "FAIL";
  if (checks.some(check => check.outcome === "UNAVAILABLE")) return verdict === "INCONCLUSIVE";
  return verdict === "PASS";
}

// Check the response contract and consistency of the reported results.
// Python evaluates the observations and supplies the checks and verdict.
function isRunEvidence(value: unknown): value is RunEvidence {
  if (!isObject(value) || !Array.isArray(value.samples) || !Array.isArray(value.checks)) return false;
  const samples: unknown[] = value.samples;
  const checks: unknown[] = value.checks;
  const configuration = value.configuration;
  const target = value.target;
  if (!(value.document_type === "simulation_run" && value.schema_version === 1
    && value.scenario_id === EPS_SCENARIO_ID
    && typeof value.fault_profile === "string" && Object.hasOwn(FAULT_PROFILES, value.fault_profile)
    && isText(value.run_id) && isUtcTimestamp(value.executed_at)
    && isConfiguration(configuration) && isObject(target) && target.id === EPS_TARGET_ID
    && isPositiveInteger(target.model_version) && target.telemetry_schema_version === EPS_TELEMETRY_SCHEMA_VERSION
    && isSupportedEpsRequirementsVersion(value.requirements_version))) return false;

  if (value.status === "completed") {
    return value.diagnostic === null
      && (value.verdict === "PASS" || value.verdict === "FAIL" || value.verdict === "INCONCLUSIVE")
      && samples.length === configuration.duration_s / configuration.sample_period_s + 1
      && samples.every((sample, index) => isSample(sample, index, configuration))
      && checks.length === EPS_REQUIREMENT_IDS.length
      && checks.every(check => isCheck(check, configuration))
      && checks.every((check, index) => check.requirement_id === EPS_REQUIREMENT_IDS[index])
      && hasConsistentVerdict(checks, value.verdict);
  }

  return (value.status === "collection_error" || value.status === "invalid_telemetry")
    && value.verdict === null && samples.length === 0 && checks.length === 0
    && isObject(value.diagnostic) && isText(value.diagnostic.message)
    && (value.status === "invalid_telemetry"
      ? value.diagnostic.code === "invalid_telemetry"
      : typeof value.diagnostic.code === "string" && COLLECTION_ERROR_CODES.has(value.diagnostic.code));
}

const UNREACHABLE = "The simulation service could not be reached. Check that the server is running and try again.";
// A proxy or gateway answers with one of these when the Python service does not respond.
const GATEWAY_STATUSES = [502, 503, 504];

async function requestSimulation(
  operation: "run" | "inspect", body: string, signal: AbortSignal, profile?: FaultProfile,
): Promise<SimulationResponse> {
  const inspecting = operation === "inspect";
  try {
    const response = await fetch(`/api/simulation/eps/${operation}`, {
      method: "POST",
      signal,
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body,
    });
    const evidenceJson = await response.text();
    if (response.status === 200 || (response.status === 502 && !inspecting)) {
      let evidence: unknown;
      let isJson = true;
      try { evidence = JSON.parse(evidenceJson); } catch { isJson = false; }
      if (isRunEvidence(evidence)
        && (inspecting || (evidence.requirements_version === EPS_REQUIREMENTS_VERSION
          && evidence.fault_profile === profile
          && (response.status === 200) === (evidence.status === "completed")))) {
        return { kind: "evidence", evidence, evidenceJson };
      }
      // The API reports a failed collection as JSON evidence. A text or HTML 502 comes from a proxy.
      if (response.status === 502 && !isJson) return { kind: "error", message: UNREACHABLE };
      return { kind: "error", message: "The server did not return compatible run evidence." };
    }
    if (GATEWAY_STATUSES.includes(response.status)) return { kind: "error", message: UNREACHABLE };
    if (response.status === 429 && !inspecting) {
      return { kind: "error", message: "A simulation is already running. Try again shortly." };
    }
    if (response.status === 422 && inspecting) {
      return {
        kind: "error",
        message: "The server could not validate this run evidence. Choose a JSON file containing a valid OrbiRig simulation run.",
      };
    }
    return {
      kind: "error",
      message: inspecting
        ? "The server could not check the saved run. Try opening it again."
        : "The server could not complete the simulation request. Try running it again.",
    };
  } catch {
    return { kind: "error", message: UNREACHABLE };
  }
}

export function runEpsSimulation(profile: FaultProfile, signal: AbortSignal) {
  const body = JSON.stringify({ scenario_id: EPS_SCENARIO_ID, fault_profile: profile });
  return requestSimulation("run", body, signal, profile);
}

export function inspectEpsRun(evidenceJson: string, signal: AbortSignal) {
  return requestSimulation("inspect", evidenceJson, signal);
}
