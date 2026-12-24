import type { RefObject, SubmitEvent } from "react";
import { EvidenceFilePicker, useEvidenceFilePicker } from "./EvidenceFilePicker";
import { ExamplePicker, type ExampleOption } from "./ExamplePicker";
import { EvidenceRequestSizeError, RequestError } from "./RequestFeedback";
import { StatusIcon } from "./OutlineIcon";
import { downloadEvidence } from "./downloadEvidence";
import { describedBy, preventRepeatedRequestAction } from "./formHelpers";
import type { FeedbackTargets } from "./useWorkflowFeedback";

import { FieldHelp } from "./FieldHelp";
import { VerifiedExecutionDetails } from "./EvidenceDetails";
import type { ExampleVariant } from "./examples";
import {
  FILE_REJECTION_INPUT_CONTEXT,
  SUPPORTED_SCENARIOS,
  VERIFICATION_CANCELLED,
  VERIFICATION_ERROR_GUIDANCE,
  VERIFICATION_ERROR_MESSAGES,
  VERIFICATION_INPUTS_CHANGED,
} from "./workflowContent";
import type {
  ScenarioId,
  VerificationInputs,
  VerificationRequiredErrors,
  VerificationState,
} from "./workflowTypes";
import type { useVerificationFieldHelp } from "./useVerificationFieldHelp";

const verificationExamples: ExampleOption<ExampleVariant>[] = [
  {
    variant: "passing",
    label: "Standard example",
    description: "An observation that passes verification.",
  },
  {
    variant: "failing",
    label: "Failing example",
    description: "The reported mode differs from the recorded ending mode.",
    tone: "negative",
  },
];

type Props = {
  input: VerificationInputs;
  state: VerificationState;
  errors: VerificationRequiredErrors;
  inputRefs: {
    executionId: RefObject<HTMLInputElement | null>;
    executedAt: RefObject<HTMLInputElement | null>;
    scenarioId: RefObject<HTMLSelectElement | null>;
    observationEvidence: RefObject<HTMLTextAreaElement | null>;
  };
  feedback: FeedbackTargets;
  fieldHelp: ReturnType<typeof useVerificationFieldHelp>;
  requiresConfirmation: (variant: ExampleVariant) => boolean;
  requiresFileConfirmation: (text: string) => boolean;
  onOpenFile: (text: string) => void;
  onFileReject: () => void;
  onInputChange: <Key extends keyof VerificationInputs>(field: Key, value: VerificationInputs[Key]) => void;
  onLoadExample: (variant: ExampleVariant) => void;
  onSubmit: (event: SubmitEvent<HTMLFormElement>) => Promise<void>;
  onCancel: () => void;
};

export function VerificationPanel({
  input,
  state: verification, errors,
  inputRefs,
  feedback,
  fieldHelp, requiresConfirmation: verificationNeedsConfirmation, requiresFileConfirmation, onOpenFile, onFileReject, onInputChange,
  onLoadExample: loadVerificationExample, onSubmit: verifyObservation, onCancel: cancelVerification,
}: Props) {
  const { executionId, executedAt, scenarioId, observationEvidence } = input;
  const scenarioPlaceholder = "Select a supported scenario";
  const scenarioLabel = SUPPORTED_SCENARIOS.find(scenario => scenario.value === scenarioId)?.label
    ?? scenarioPlaceholder;
  const {
    executionId: executionIdInputRef,
    executedAt: executedAtInputRef,
    scenarioId: scenarioInputRef,
    observationEvidence: observationEvidenceInputRef,
  } = inputRefs;
  const {
    containerRef: verificationFeedbackRef,
    submitRef: verificationSubmitRef,
    cancelRef: verificationCancelRef,
  } = feedback;
  const filePicker = useEvidenceFilePicker(requiresFileConfirmation, onOpenFile, { onReject: onFileReject });
  const verifying = verification.kind === "loading";
  const inputsLocked = verifying || filePicker.state.kind === "reading";
  const verificationRequiredErrors = { ...errors };
  const metadataError = verification.kind === "validation-failure" && verification.code === "invalid_execution_metadata"
    ? verification
    : undefined;
  if (metadataError?.field === "execution_id") verificationRequiredErrors.executionId = metadataError.message ?? "Execution ID must be non-blank text without surrogate code points.";
  if (metadataError?.field === "executed_at") verificationRequiredErrors.executedAt = metadataError.message ?? "Enter a valid UTC date and time.";
  // A completed result already belongs to these inputs: the same check would repeat it exactly.
  const completed = verification.kind === "completed";
  const actionStatus = completed ? "Verification completed."
    : verification.kind === "dirty" ? VERIFICATION_INPUTS_CHANGED : undefined;

  return (<section
    className="workflow-panel"
    id="verification-workflow"
    aria-labelledby="observation-verification"
  >
    <div className="workflow-heading">
      <h2 id="observation-verification">Verify observation</h2>
      <EvidenceFilePicker picker={filePicker} fieldLabel="Observation evidence JSON" disabled={verifying}
        actionClassName="workflow-input-actions" rejectionContext={FILE_REJECTION_INPUT_CONTEXT}>
        <ExamplePicker
          options={verificationExamples}
          disabled={inputsLocked}
          requiresConfirmation={verificationNeedsConfirmation}
          onLoad={variant => {
            if (filePicker.clearFeedback()) loadVerificationExample(variant);
          }}
        />
      </EvidenceFilePicker>
    </div>

    <form
      className="verification-form"
      noValidate
      onKeyDown={preventRepeatedRequestAction}
      onSubmit={event => {
        if (filePicker.clearFeedback()) void verifyObservation(event);
        else event.preventDefault();
      }}
    >
      <fieldset
        className="verification-inputs"
        disabled={inputsLocked}
      >
        <legend className="visually-hidden">Verification input</legend>

        <div className="metadata-fields">
          <div className="form-field">
            <div className="field-label">
              <label htmlFor="verification-execution-id">
                Execution ID
              </label>
              <FieldHelp control={fieldHelp.executionId} label="Execution ID" helpId="execution-id-help-description">
                An identifier you choose for the recorded command execution, such as <code>run-001</code>.
                It is saved with the result.
              </FieldHelp>
            </div>
            <input
              id="verification-execution-id"
              ref={executionIdInputRef}
              aria-describedby={describedBy(
                "execution-id-help-description",
                verificationRequiredErrors.executionId
                  ? "verification-execution-id-error"
                  : undefined,
              )}
              aria-invalid={
                verificationRequiredErrors.executionId ? true : undefined
              }
              placeholder="e.g. run-001"
              value={executionId}
              onChange={(event) => onInputChange("executionId", event.target.value)}
              required
            />
            {verificationRequiredErrors.executionId && (
              <p
                className="field-error"
                id="verification-execution-id-error"
                role={verification.kind === "validation-failure" ? undefined : "alert"}
              >
                {verificationRequiredErrors.executionId}
              </p>
            )}
          </div>

          <div className="form-field">
            <div className="field-label">
              <label htmlFor="verification-executed-at">Execution time (UTC)</label>
              <FieldHelp control={fieldHelp.executedAt} label="Execution time (UTC)" helpId="execution-time-help-description">
                Enter the time of command execution in UTC, for example <code>2026-10-21T10:00:00Z</code>.
              </FieldHelp>
            </div>
            <input
              id="verification-executed-at"
              ref={executedAtInputRef}
              aria-describedby={describedBy(
                "execution-time-help-description",
                verificationRequiredErrors.executedAt ? "verification-executed-at-error" : undefined,
              )}
              aria-invalid={
                verificationRequiredErrors.executedAt ? true : undefined
              }
              placeholder="YYYY-MM-DDTHH:mm:ssZ"
              value={executedAt}
              onChange={(event) => onInputChange("executedAt", event.target.value)}
              required
            />
            {verificationRequiredErrors.executedAt && (
              <p
                className="field-error"
                id="verification-executed-at-error"
                role={verification.kind === "validation-failure" ? undefined : "alert"}
              >
                {verificationRequiredErrors.executedAt}
              </p>
            )}
          </div>

          <div className="form-field">
            <div className="field-label">
              <label htmlFor="verification-scenario">Scenario</label>
              <FieldHelp control={fieldHelp.scenario} label="Scenario" helpId="scenario-help-description">
                Choose the scenario that defines the expected command behaviour. The NOMINAL to NOMINAL rejection
                scenario expects a request for NOMINAL to be rejected when the system is already in NOMINAL.
              </FieldHelp>
            </div>
            <div className="scenario-select">
              <select
                id="verification-scenario"
                ref={scenarioInputRef}
                aria-describedby={describedBy(
                  "scenario-help-description",
                  verificationRequiredErrors.scenarioId
                    ? "verification-scenario-error"
                    : undefined,
                )}
                aria-invalid={
                  verificationRequiredErrors.scenarioId ? true : undefined
                }
                value={scenarioId}
                onChange={(event) => onInputChange("scenarioId", event.target.value as ScenarioId | "")}
                required
              >
                <option value="">{scenarioPlaceholder}</option>
                {SUPPORTED_SCENARIOS.map((scenario) => (
                  <option key={scenario.value} value={scenario.value}>
                    {scenario.label}
                  </option>
                ))}
              </select>
              <span className="scenario-select-label" aria-hidden="true">{scenarioLabel}</span>
            </div>
            {verificationRequiredErrors.scenarioId && (
              <p
                className="field-error"
                id="verification-scenario-error"
                role="alert"
              >
                {verificationRequiredErrors.scenarioId}
              </p>
            )}
          </div>
        </div>
      </fieldset>

      <div className="verification-evidence">
        <div className="form-field evidence-input">
          <div className="evidence-editor-heading">
            <label htmlFor="verification-observation-evidence">Observation evidence JSON</label>
            <FieldHelp control={fieldHelp.observationEvidence} label="Observation evidence JSON" helpId="verification-observation-hint">
              Include the command, its acknowledgement (accepted or rejected), the operating mode before and after
              execution, and the separately reported mode (telemetry).
            </FieldHelp>
          </div>
          <textarea
            id="verification-observation-evidence"
            ref={observationEvidenceInputRef}
            aria-describedby={describedBy(
              "verification-observation-hint",
              verificationRequiredErrors.observationEvidence
                ? "verification-observation-evidence-error"
                : undefined,
            )}
            aria-invalid={
              verificationRequiredErrors.observationEvidence
                ? true
                : undefined
            }
            placeholder="Paste observation JSON here…"
            value={observationEvidence}
            onChange={event => {
              if (filePicker.clearFeedback()) onInputChange("observationEvidence", event.target.value);
            }}
            disabled={inputsLocked}
            spellCheck={false}
            rows={7}
            required
          />
          {verificationRequiredErrors.observationEvidence && (
            <p
              className="field-error"
              id="verification-observation-evidence-error"
              role="alert"
            >
              {verificationRequiredErrors.observationEvidence}
            </p>
          )}
        </div>

        <div className="form-actions">
          <button
            ref={verificationSubmitRef}
            type="submit"
            className="primary-action"
            disabled={inputsLocked || completed}
            data-completed={completed || undefined}
            aria-describedby={actionStatus ? "verification-action-status" : undefined}
          >
            {verifying ? "Verifying…" : "Verify observation"}
          </button>
          {verifying && (
            <button ref={verificationCancelRef} type="button" name="cancel-request" className="secondary-action" onClick={cancelVerification}>
              Cancel request
            </button>
          )}
          {actionStatus && (
            <p className="action-status" id="verification-action-status">
              {completed && <StatusIcon status="INFO" />}{actionStatus}
            </p>
          )}
        </div>
      </div>
    </form>

    <div className="workflow-feedback" ref={verificationFeedbackRef}>
      {verification.kind === "cancelled" && (
        <p className="feedback-progress">{VERIFICATION_CANCELLED}</p>
      )}

      {verification.kind === "request-too-large" && <EvidenceRequestSizeError />}

      {verification.kind === "validation-failure" && (
        <RequestError
          title="Input error"
          status="INVALID"
          guidance={metadataError?.field && metadataError.message ? undefined : VERIFICATION_ERROR_GUIDANCE[verification.code]}
        >
          {verification.message ?? VERIFICATION_ERROR_MESSAGES[verification.code]}
        </RequestError>
      )}

      {verification.kind === "network-failure" && (
        <RequestError title="Verification unavailable">The verification request could not reach the server. Try again.</RequestError>
      )}

      {verification.kind === "server-failure" && (
        <RequestError title="Verification unavailable">The server could not complete verification. Try again.</RequestError>
      )}

      {verification.kind === "completed" && (
        <VerifiedExecutionDetails
          record={verification.record}
          headingId="verified-observation-result"
          // Editing an input clears the completed result and its download action.
          actions={
            <button
              type="button"
              className="secondary-action"
              onClick={() => downloadEvidence(verification.evidenceJson, "verified-execution")}
            >
              Download result JSON
            </button>
          }
        />
      )}
    </div>
  </section>);
}
