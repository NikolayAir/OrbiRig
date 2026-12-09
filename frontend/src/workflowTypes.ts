import type {
  ObservationPresentation,
  VerifiedExecutionPresentation,
  VerifiedExecutionSequencePresentation,
  VerificationErrorCode,
} from "./apiResponses";

export type EvidenceType =
  | "observation"
  | "verified-execution"
  | "verified-execution-sequence";

export type Workflow = "verification" | "inspection" | "simulation" | "telemetry";

export type ScenarioId =
  | "nominal_to_safe_mode"
  | "nominal_to_nominal_rejection"
  | "safe_to_nominal_mode";

export type VerificationRequiredField =
  | "executionId"
  | "executedAt"
  | "scenarioId"
  | "observationEvidence";

export type VerificationRequiredErrors = Partial<
  Record<VerificationRequiredField, string>
>;

export type CompletedInspection = (
  | { kind: "valid-observation"; observation: ObservationPresentation }
  | {
    kind: "valid-verified-execution";
    record: VerifiedExecutionPresentation;
  }
  | {
    kind: "valid-verified-execution-sequence";
    sequence: VerifiedExecutionSequencePresentation;
  }
) & {
  evidenceType: EvidenceType;
  // A download uses this request's source text, including its line endings.
  submittedEvidence: string;
};

export type InspectionState =
  | { kind: "idle" }
  | { kind: "dirty" }
  | { kind: "loading" }
  | { kind: "cancelled" }
  | CompletedInspection
  | { kind: "invalid"; evidenceType: EvidenceType; message?: string }
  | { kind: "request-too-large" }
  | { kind: "transport-failure" };

export type VerificationState =
  | { kind: "idle" }
  | { kind: "dirty" }
  | { kind: "loading" }
  | { kind: "cancelled" }
  // evidenceJson is the saved form of this record. It is kept as text so a
  // download is exactly what Python produced for the result on screen.
  | { kind: "completed"; record: VerifiedExecutionPresentation; evidenceJson: string }
  | { kind: "validation-failure"; code: VerificationErrorCode; message?: string; field?: "execution_id" | "executed_at" }
  | { kind: "request-too-large" }
  | { kind: "network-failure" }
  | { kind: "server-failure" };

export type VerificationInputs = {
  executionId: string;
  executedAt: string;
  scenarioId: ScenarioId | "";
  observationEvidence: string;
};
