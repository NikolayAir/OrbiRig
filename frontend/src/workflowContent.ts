import type { VerificationErrorCode } from "./apiResponses";

import type {
  CompletedInspection,
  EvidenceType,
  InspectionState,
  ScenarioId,
  VerificationRequiredField,
} from "./workflowTypes";

export const SUPPORTED_SCENARIOS: Array<{ value: ScenarioId; label: string }> = [
  {
    value: "nominal_to_safe_mode",
    label: "NOMINAL to SAFE",
  },
  {
    value: "nominal_to_nominal_rejection",
    label: "NOMINAL to NOMINAL rejection",
  },
  {
    value: "safe_to_nominal_mode",
    label: "SAFE to NOMINAL",
  },
];

export const VERIFICATION_ERROR_MESSAGES: Record<VerificationErrorCode, string> = {
  invalid_request: "The verification request is invalid.",
  invalid_scenario: "Select a supported scenario.",
  invalid_observation_evidence: "The observation evidence is invalid.",
  invalid_execution_metadata: "The execution ID or UTC execution time is invalid.",
  scenario_command_mismatch:
    "The observation command does not match the selected scenario.",
};

// Say what to check next. The server decides validity; this text only guides correction.
export const VERIFICATION_ERROR_GUIDANCE: Partial<Record<VerificationErrorCode, string>> = {
  invalid_observation_evidence: "Check the document's required fields, value types and supported values. JSON field names must not repeat.",
  invalid_execution_metadata: "Use a non-blank ID and a UTC time such as 2026-08-26T08:30:00Z.",
  scenario_command_mismatch: "Check that the requested mode matches the command for the scenario you intended to test.",
};

export const REQUIRED_VERIFICATION_MESSAGES: Record<
  VerificationRequiredField,
  string
> = {
  executionId: "Execution ID is required.",
  executedAt: "Execution time (UTC) is required.",
  scenarioId: "Select a supported scenario.",
  observationEvidence: "Observation evidence is required.",
};

const REPOSITORY_URL = "https://github.com/NikolayAir/OrbiRig";
const DOCS_URL = `${REPOSITORY_URL}/blob/main/docs`;

export const LINKS = {
  simulation: `${DOCS_URL}/simulation-verification.md`,
  epsModel: `${DOCS_URL}/eps-simulator.md`,
  simulationQuickStart: `${REPOSITORY_URL}/blob/main/README.md#run-an-eclipse-simulation`,
  eclipseReplay: `${DOCS_URL}/web-interface.md#follow-the-eclipse-replay`,
  simulationCommands: `${DOCS_URL}/simulation-verification.md#run-and-replay`,
  marsExpress: `${DOCS_URL}/mars-express.md`,
  source: REPOSITORY_URL,
  documentation: `${REPOSITORY_URL}#documentation`,
  cli: `${DOCS_URL}/cli.md`,
  scenarios: `${DOCS_URL}/verification.md#supported-scenarios`,
  savedEvidence: `${DOCS_URL}/verification.md#loading-saved-evidence`,
  evidenceFormats: `${DOCS_URL}/evidence-formats.md`,
  executionMetadata: `${DOCS_URL}/evidence-formats.md#execution-ids`,
  validationLimits: `${DOCS_URL}/evidence-formats.md#what-validation-establishes`,
  statefulTarget: `${DOCS_URL}/stateful-target.md#simulate-a-response-failure-after-state-commit`,
  dotnetTarget: `${DOCS_URL}/dotnet-stateful-target.md`,
};

export const DEFAULT_VERIFICATION_SCENARIO: ScenarioId = "nominal_to_safe_mode";

export const VERIFICATION_CANCELLED = "Verification request cancelled. Your inputs are kept.";

export const INSPECTION_CANCELLED = "Inspection request cancelled. Your inputs are kept.";

export const VERIFICATION_INPUTS_CHANGED = "Inputs changed. Verify to check the current values.";

export const INSPECTION_INPUTS_CHANGED = "Inputs changed. Inspect to check the current evidence.";

export const FILE_REJECTION_INPUT_CONTEXT =
  "The editor kept its previous contents. Any result or request error shown is for the current form inputs.";

export function isInspectionComplete(inspection: InspectionState): inspection is CompletedInspection {
  return inspection.kind === "valid-observation"
    || inspection.kind === "valid-verified-execution"
    || inspection.kind === "valid-verified-execution-sequence";
}

// "Valid" describes the document, so show the saved outcome beside it: a valid record can still be FAIL.
export function inspectionCompletedStatus(inspection: InspectionState): string {
  const completed = "Inspection completed. Evidence is valid.";
  if (inspection.kind === "valid-verified-execution") return `${completed} Saved outcome: ${inspection.record.outcome}.`;
  if (inspection.kind === "valid-verified-execution-sequence") return `${completed} Saved outcome: ${inspection.sequence.outcome}.`;
  return completed;
}

export function evidenceTypeName(evidenceType: EvidenceType): string {
  if (evidenceType === "observation") {
    return "observation evidence";
  }
  if (evidenceType === "verified-execution") {
    return "verified-execution evidence";
  }
  return "verified-execution-sequence evidence";
}

export function invalidEvidenceMessage(evidenceType: EvidenceType): string {
  return `The ${evidenceTypeName(evidenceType)} is invalid.`;
}

export function invalidEvidenceGuidance(evidenceType: EvidenceType): string {
  const structure = "Check the selected evidence type, required fields, value types and supported values. JSON field names must not repeat.";
  return evidenceType === "observation"
    ? structure
    : `${structure} Saved results must also match the checks OrbiRig recomputes.`;
}

export function inspectionAnnouncement(inspection: InspectionState): string {
  switch (inspection.kind) {
    case "valid-observation":
      return "Inspection completed. Valid observation evidence. No scenario verification was performed.";
    case "valid-verified-execution":
      return `Inspection completed. Valid verified execution evidence. Verification outcome: ${inspection.record.outcome}.`;
    case "valid-verified-execution-sequence":
      return `Inspection completed. Valid verified execution sequence evidence. Sequence outcome: ${inspection.sequence.outcome}.`;
    default:
      // Request errors already have their own alert.
      return "";
  }
}
