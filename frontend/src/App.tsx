import { type SubmitEvent, useLayoutEffect, useRef, useState } from "react";
import { AppearanceSettings } from "./AppearanceSettings";
import { DocLink } from "./DocLink";
import { WorkflowHelp } from "./WorkflowHelp";
import { VerificationPanel } from "./VerificationPanel";
import { InspectionPanel } from "./InspectionPanel";
import { OrbitalDiagram } from "./OrbitalDiagram";
import { OutlineIcon } from "./OutlineIcon";
import { MarsInvestigation } from "./marsExpress/MarsInvestigation";
import { SimulationLab } from "./simulationLab/SimulationLab";
import type { SequenceView } from "./EvidenceDetails";
import { type ExampleVariant, type InspectionExampleVariant, inspectionExample, verificationExample } from "./examples";
import { wouldReplaceEditedValue } from "./formHelpers";
import { inspectEvidenceRequest, verifyObservationRequest } from "./apiClient";
import { useCancellableRequest } from "./useCancellableRequest";
import { useVerificationFieldHelp } from "./useVerificationFieldHelp";
import { useWorkflowFeedback } from "./useWorkflowFeedback";
import { useResultReveal } from "./useResultReveal";
import { focusAndScrollToResult } from "./feedbackScroll";
import { DEFAULT_VERIFICATION_SCENARIO, LINKS, REQUIRED_VERIFICATION_MESSAGES, isInspectionComplete } from "./workflowContent";
import type {
  EvidenceType,
  InspectionState,
  VerificationInputs,
  VerificationRequiredErrors,
  VerificationRequiredField,
  VerificationState,
  Workflow,
} from "./workflowTypes";

const WORKFLOW_HEADINGS: Record<Workflow, string> = {
  verification: "Verify recorded command results",
  inspection: "Inspect saved evidence",
  simulation: "Simulate power during an eclipse",
  telemetry: "Investigate Mars Express telemetry",
};

type Step = { label: string; shortLabel?: string; description: string };

const WORKFLOW_STEPS: Record<Workflow, Step[]> = {
  verification: [
    { label: "Expected behaviour", shortLabel: "Expected", description: "Choose a scenario to set expectations." },
    { label: "Observation", description: "Supply the recorded command and its result." },
    { label: "Verification checks", shortLabel: "Checks", description: "Check modes, acknowledgement and telemetry consistency." },
    { label: "Outcome", description: "PASS or FAIL. An expected command rejection can pass." },
  ],
  inspection: [
    { label: "Evidence type", shortLabel: "Type", description: "Choose an observation or verified evidence." },
    { label: "Document", description: "Open a file or paste the saved JSON." },
    { label: "Checks", description: "Validate fields and values, then recheck saved results." },
    { label: "Inspection", description: "A saved FAIL can be valid if checks and outcome match recalculation." },
  ],
  simulation: [
    { label: "Fault profile", shortLabel: "Profile", description: "Run the scenario with or without a fault." },
    { label: "Telemetry", description: "Follow power, battery energy and mode." },
    { label: "Requirements", shortLabel: "Checks", description: "Trace checks to supporting readings." },
    { label: "Verdict", description: "PASS, FAIL or INCONCLUSIVE. Collection errors or invalid telemetry give no verdict." },
  ],
  telemetry: [
    { label: "Recorded case", shortLabel: "Case", description: "Open the ESA case or a saved investigation." },
    { label: "Channel", description: "Compare current by thermal power line." },
    { label: "Timeline", description: "Inspect an eclipse or the whole UTC day." },
    { label: "Source records", shortLabel: "Records", description: "Trace data checks to supporting records." },
  ],
};

function CheckFlow({ workflow }: { workflow: Workflow }) {
  const steps = WORKFLOW_STEPS[workflow];
  const flowRef = useRef<HTMLOListElement>(null);
  const fullFlowRef = useRef<HTMLOListElement>(null);
  const [compact, setCompact] = useState(false);

  useLayoutEffect(() => {
    const flow = flowRef.current;
    const fullFlow = fullFlowRef.current;
    if (!flow || !fullFlow) return;

    const updateLabels = () => {
      // The hidden full row keeps the fit check independent of the visible abbreviations.
      setCompact(fullFlow.getBoundingClientRect().width > flow.getBoundingClientRect().width);
    };

    updateLabels();
    const observer = new ResizeObserver(updateLabels);
    observer.observe(flow);
    observer.observe(fullFlow);
    return () => observer.disconnect();
  }, [steps]);

  const renderSteps = ({ measuring = false }: { measuring?: boolean } = {}) => steps.map(({ label, shortLabel, description }, index) => (
    <li key={label}>
      {index > 0 && <span className="check-flow-arrow" aria-hidden="true">→</span>}
      <strong>{compact && !measuring ? shortLabel ?? label : label}</strong>
      {!measuring && <span className="check-flow-description">{description}</span>}
    </li>
  ));

  return (
    <>
      <ol ref={flowRef} className="check-flow"
        aria-label={workflow === "telemetry" ? "How an investigation works" : "How a check works"}>
        {renderSteps()}
      </ol>
      <div className="check-flow-measure" aria-hidden="true">
        <ol ref={fullFlowRef} className="check-flow">
          {renderSteps({ measuring: true })}
        </ol>
      </div>
    </>
  );
}

export function App() {
  const [activeWorkflow, setActiveWorkflow] = useState<Workflow>("verification");
  // Keep inputs and requests above the conditional panels. Switching tasks must
  // retain drafts, completed results and requests that are still running.
  const [verificationInputs, setVerificationInputs] = useState<VerificationInputs>({
    executionId: "",
    executedAt: "",
    scenarioId: "",
    observationEvidence: "",
  });
  const { executionId, executedAt, scenarioId, observationEvidence } = verificationInputs;
  const [verificationRequiredErrors, setVerificationRequiredErrors] = useState<VerificationRequiredErrors>({});
  const [evidenceType, setEvidenceType] = useState<EvidenceType>("observation");
  const [evidence, setEvidence] = useState("");
  const [inspectionRequiredError, setInspectionRequiredError] = useState(false);
  // The panel is removed when verification is selected; keep its page and open details here.
  const [sequenceView, setSequenceView] = useState<SequenceView>({
    page: 0, failuresOnly: false, expandedMembers: [], expandedContinuity: [],
  });
  const verification = useCancellableRequest<VerificationState>({ kind: "idle" });
  const inspection = useCancellableRequest<InspectionState>({ kind: "idle" });
  const fieldHelp = useVerificationFieldHelp();
  const feedback = useWorkflowFeedback(activeWorkflow, verification.state, inspection.state);
  const feedbackAnnouncement = feedback.announcement;
  const executionIdInputRef = useRef<HTMLInputElement>(null);
  const executedAtInputRef = useRef<HTMLInputElement>(null);
  const scenarioInputRef = useRef<HTMLSelectElement>(null);
  const observationEvidenceInputRef = useRef<HTMLTextAreaElement>(null);
  const inspectionEvidenceInputRef = useRef<HTMLTextAreaElement>(null);
  const verificationInputBaselineRef = useRef({ executionId: "", executedAt: "", observationEvidence: "" });
  const inspectionEvidenceBaselineRef = useRef("");
  // A new request replaces the completed or edited state. Keep that history so
  // edits after a cancelled or failed retry still prompt for a new check.
  const verificationHadResultRef = useRef(false);
  const inspectionHadResultRef = useRef(false);

  const switcher = useRef<HTMLDivElement>(null);
  function firstAction() {
    // Follow the panel's control order. During a request, Cancel can be the
    // first available action even when the running button still accepts focus.
    const panel = document.getElementById(activeWorkflow + "-workflow");
    return panel?.querySelector<HTMLElement>(
      ':is(.workflow-input-actions > button, .example-picker-trigger, .lab-run-controls select, .form-actions button):enabled:not([aria-disabled="true"])',
    );
  }
  const navigation = useResultReveal(() => {
    const action = firstAction();
    // A wrapped heading or input action group can extend below the first
    // action. At pinch zoom the button remains the horizontal target.
    const row = action?.closest(".workflow-heading");
    const heading = row?.querySelector("h2");
    const actions = row?.querySelector(".workflow-input-actions");
    const last = actions && actions.getBoundingClientRect().bottom > (heading?.getBoundingClientRect().bottom ?? 0)
      ? actions : heading;
    const showHeading = action && last && (window.visualViewport?.scale ?? 1) === 1
      && last.getBoundingClientRect().bottom > action.getBoundingClientRect().bottom;
    return {
      control: switcher.current?.querySelector<HTMLButtonElement>('[aria-pressed="true"]'),
      result: showHeading ? last : action,
    };
  }, "Go to controls", () => {
    const action = firstAction();
    if (!action) return;
    const heading = action.closest(".workflow-panel")?.querySelector("h2");
    const viewport = window.visualViewport;
    // At pinch zoom the heading and control can be in different horizontal slices.
    const height = viewport?.height ?? window.innerHeight;
    if (heading && (!viewport || viewport.scale === 1)
      && action.getBoundingClientRect().bottom - heading.getBoundingClientRect().top + 8 <= height) {
      focusAndScrollToResult(heading, action, { smooth: false });
    } else {
      focusAndScrollToResult(action, action, { block: "center", smooth: false });
    }
  });

  function selectWorkflow(workflow: Workflow) {
    if (activeWorkflow === workflow) return;
    fieldHelp.closePinned();
    navigation.requestReveal();
    setActiveWorkflow(workflow);
  }

  function clearSubmissionAnnouncement() {
    // The form still owns the previous inputs and their result. The picker
    // announces its own error for the file that could not replace them.
    feedback.setAnnouncement("");
  }

  function verificationNeedsConfirmation(variant: ExampleVariant) {
    const example = verificationExample(scenarioId || DEFAULT_VERIFICATION_SCENARIO, variant);
    return (["executionId", "executedAt", "observationEvidence"] as const).some(field => wouldReplaceEditedValue(
      verificationInputs[field],
      verificationInputBaselineRef.current[field],
      example[field],
    ));
  }

  function observationNeedsConfirmation(next: string) {
    return wouldReplaceEditedValue(observationEvidence, verificationInputBaselineRef.current.observationEvidence, next);
  }

  function inspectionNeedsConfirmation(next: string) {
    return wouldReplaceEditedValue(evidence, inspectionEvidenceBaselineRef.current, next);
  }

  function clearVerificationRequiredError(field: VerificationRequiredField) {
    setVerificationRequiredErrors((errors) => {
      if (errors[field] === undefined) {
        return errors;
      }

      const remainingErrors = { ...errors };
      delete remainingErrors[field];
      return remainingErrors;
    });
  }

  function changeVerificationInput<Key extends keyof VerificationInputs>(field: Key, value: VerificationInputs[Key]) {
    setVerificationInputs(current => ({ ...current, [field]: value }));
    clearVerificationRequiredError(field);
    clearVerificationResult();
  }

  function clearVerificationResult(inputsChanged = true) {
    const staleHistory = inputsChanged && verificationHadResultRef.current;
    verification.setState(current => current.kind === "dirty" ? current
      : { kind: current.kind === "completed" || staleHistory ? "dirty" : "idle" });
  }

  function clearInspectionResult(inputsChanged = true) {
    const staleHistory = inputsChanged && inspectionHadResultRef.current;
    inspection.setState(current => current.kind === "dirty" ? current
      : { kind: isInspectionComplete(current) || staleHistory ? "dirty" : "idle" });
  }

  function selectEvidenceType(type: EvidenceType) {
    setEvidenceType(type);
    clearInspectionResult();
  }

  function changeInspectionEvidence(value: string) {
    setEvidence(value);
    setInspectionRequiredError(false);
    clearInspectionResult();
  }

  function loadVerificationExample(variant: ExampleVariant) {
    const selectedScenario = scenarioId === "" ? DEFAULT_VERIFICATION_SCENARIO : scenarioId;
    const example = verificationExample(selectedScenario, variant);
    const inputsChanged = executionId !== example.executionId
      || executedAt !== example.executedAt
      || scenarioId !== selectedScenario
      || observationEvidence !== example.observationEvidence;
    verificationInputBaselineRef.current = example;
    setVerificationInputs({ ...example, scenarioId: selectedScenario });
    setVerificationRequiredErrors({});
    if (inputsChanged || verification.state.kind !== "completed") {
      clearVerificationResult(inputsChanged);
    }
  }

  function replaceObservationEvidence(value: string) {
    const inputsChanged = observationEvidence !== value;
    verificationInputBaselineRef.current = { ...verificationInputBaselineRef.current, observationEvidence: value };
    setVerificationInputs(current => ({ ...current, observationEvidence: value }));
    clearVerificationRequiredError("observationEvidence");
    if (inputsChanged || verification.state.kind !== "completed") {
      clearVerificationResult(inputsChanged);
    }
  }

  function replaceInspectionEvidence(value: string) {
    const inputsChanged = evidence !== value;
    inspectionEvidenceBaselineRef.current = value;
    setEvidence(value);
    setInspectionRequiredError(false);
    if (inputsChanged || !isInspectionComplete(inspection.state)) {
      clearInspectionResult(inputsChanged);
    }
  }

  function loadInspectionExample(variant: InspectionExampleVariant) {
    const example = inspectionExample(evidenceType, variant);
    if (example !== undefined) replaceInspectionEvidence(example);
  }

  function cancelVerification() {
    if (verification.cancel({ kind: "cancelled" })) feedback.verificationTargets.pendingRef.current = true;
  }

  function cancelInspection() {
    if (inspection.cancel({ kind: "cancelled" })) feedback.inspectionTargets.pendingRef.current = true;
  }

  async function verifyObservation(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (verification.state.kind === "loading" || verification.state.kind === "completed") return;

    const requiredErrors: VerificationRequiredErrors = {};

    if (!executionId.trim()) {
      requiredErrors.executionId = REQUIRED_VERIFICATION_MESSAGES.executionId;
    }
    if (!executedAt.trim()) {
      requiredErrors.executedAt = REQUIRED_VERIFICATION_MESSAGES.executedAt;
    }
    if (!scenarioId) {
      requiredErrors.scenarioId = REQUIRED_VERIFICATION_MESSAGES.scenarioId;
    }
    if (!observationEvidence.trim()) {
      requiredErrors.observationEvidence =
        REQUIRED_VERIFICATION_MESSAGES.observationEvidence;
    }

    const firstMissingField = (
      [
        "executionId",
        "executedAt",
        "scenarioId",
        "observationEvidence",
      ] as const
    ).find((field) => requiredErrors[field] !== undefined);

    if (firstMissingField !== undefined) {
      setVerificationRequiredErrors(requiredErrors);
      const fields = {
        executionId: executionIdInputRef.current,
        executedAt: executedAtInputRef.current,
        scenarioId: scenarioInputRef.current,
        observationEvidence: observationEvidenceInputRef.current,
      };
      fields[firstMissingField]?.focus();
      return;
    }


    setVerificationRequiredErrors({});
    if (verification.state.kind === "dirty") verificationHadResultRef.current = true;
    feedback.verificationTargets.pendingRef.current = true;
    feedback.setAnnouncement("Verifying observation…");
    await verification.run({ kind: "loading" }, signal => verifyObservationRequest(verificationInputs, signal));
  }

  async function inspectEvidence(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inspection.state.kind === "loading" || isInspectionComplete(inspection.state)) return;
    if (!evidence.trim()) {
      setInspectionRequiredError(true);
      inspectionEvidenceInputRef.current?.focus();
      return;
    }
    setInspectionRequiredError(false);
    if (inspection.state.kind === "dirty") inspectionHadResultRef.current = true;
    setSequenceView({ page: 0, failuresOnly: false, expandedMembers: [], expandedContinuity: [] });
    feedback.inspectionTargets.pendingRef.current = true;
    feedback.setAnnouncement("Inspecting evidence…");
    await inspection.run({ kind: "loading" }, signal => inspectEvidenceRequest(evidenceType, evidence, signal));
  }

  return (
    <main>
      <header id="page-top" tabIndex={-1} className="page-header">
        <div className="header-layout">
          <div className="header-toolbar">
            <p className="brand">
              <img src="/assets/orbirig-mark.svg#header" width="40" height="40" alt="" />
              <span className="brand-label">
                <span className="brand-name">OrbiRig</span>{" "}
                <span className="brand-version">v{__ORBIRIG_VERSION__}</span>
              </span>
            </p>
            <AppearanceSettings />
          </div>
          <div className="header-intro">
            <div>
              <h1>{WORKFLOW_HEADINGS[activeWorkflow]}</h1>
              {activeWorkflow === "verification" && (
                <p>
                  <span>
                    Check a recorded command result against a chosen scenario. NOMINAL (normal), SAFE (protective).
                  </span>
                </p>
              )}
              {activeWorkflow === "inspection" && (
                <p>Validate a JSON observation or recheck saved verification results.
                  Invalid evidence produces an input error.</p>
              )}
              {activeWorkflow === "simulation" && (
                <p>Run a simplified scenario. All checks must pass for PASS. A failed check gives FAIL.
                  Otherwise, unavailable checks give INCONCLUSIVE.</p>
              )}
              {activeWorkflow === "telemetry" && (
                <p>Compare archived current readings around eclipses on ESA’s Mars Express orbiter.
                  Data checks assess only record consistency.</p>
              )}
              <p className="field-hint">
                <span className="guidance-detail">
                  The browser sends submitted JSON and simulation requests to the server for checking.
                  On the public site, use only non-sensitive example data.
                </span>
                <span className="guidance-compact">
                  The server checks submitted JSON and simulation requests. On the public site, use only non-sensitive example data.
                </span>
              </p>
            </div>
            <OrbitalDiagram />
          </div>
          <CheckFlow workflow={activeWorkflow} />
          <WorkflowHelp activeWorkflow={activeWorkflow} />
        </div>
      </header>

      {(activeWorkflow === "verification" || activeWorkflow === "inspection") && (
        <p className="visually-hidden" role="status" aria-atomic="true">{feedbackAnnouncement}</p>
      )}

      <div className="workflow-layout">
        <p className="workflow-selector-label" id="workflow-selector-label">
          Choose what to do
        </p>

        <div
          className="workflow-switcher"
          ref={switcher}
          role="group"
          aria-labelledby="workflow-selector-label"
        >
          <div className="workflow-option">
            <button
              type="button"
              className="workflow-choice"
              aria-label="Show Verify observation"
              aria-describedby="verification-workflow-description"
              aria-pressed={activeWorkflow === "verification"}
              onClick={() => selectWorkflow("verification")}
            >
              <span>
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                  strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
                  <path d="m3 5 2 2 4-4m-6 9 2 2 4-4m-6 9 2 2 4-4M12 5h9m-9 7h9m-9 7h9" />
                </svg>
                Verify observation
              </span>
              <small id="verification-workflow-description">Check a command result against a scenario.</small>
            </button>
            {activeWorkflow === "verification" && navigation.shortcut}
          </div>
          <div className="workflow-option">
            <button
              type="button"
              className="workflow-choice"
              aria-label="Show Inspect evidence"
              aria-describedby="inspection-workflow-description"
              aria-pressed={activeWorkflow === "inspection"}
              onClick={() => selectWorkflow("inspection")}
            >
              <span>
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                  strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
                  <path d="M13 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V10Zm0 0v7h7" />
                  <circle cx="10.5" cy="13.5" r="2.5" />
                  <path d="m12.25 15.25 2.25 2.25" />
                </svg>
                Inspect evidence
              </span>
              <small id="inspection-workflow-description">
                <span className="guidance-detail">Validate JSON and recheck saved results.</span>
                <span className="guidance-compact">Check JSON and any saved results.</span>
              </small>
            </button>
            {activeWorkflow === "inspection" && navigation.shortcut}
          </div>
          <div className="workflow-option">
            <button
              type="button"
              className="workflow-choice"
              aria-label="Show Simulation Lab"
              aria-describedby="simulation-workflow-description"
              aria-pressed={activeWorkflow === "simulation"}
              onClick={() => selectWorkflow("simulation")}
            >
              <span>
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                  strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
                  <path d="M3 4v16h18M6 14l4-5 4 4 6-7" />
                </svg>
                Simulation Lab
              </span>
              <small id="simulation-workflow-description">
                <span className="simulation-choice-detail">Run and replay an eclipse power simulation.</span>
                <span className="simulation-choice-compact">Run an eclipse power simulation.</span>
              </small>
            </button>
            {activeWorkflow === "simulation" && navigation.shortcut}
          </div>
          <div className="workflow-option">
            <button
              type="button"
              className="workflow-choice"
              aria-label="Show Telemetry investigation"
              aria-describedby="telemetry-workflow-description"
              aria-pressed={activeWorkflow === "telemetry"}
              onClick={() => selectWorkflow("telemetry")}
            >
              <span><OutlineIcon name="activity" /> Telemetry investigation</span>
              <small id="telemetry-workflow-description">Compare archived Mars Express currents.</small>
            </button>
            {activeWorkflow === "telemetry" && navigation.shortcut}
          </div>
        </div>

        {activeWorkflow === "verification" && (
          <VerificationPanel
            input={verificationInputs}
            state={verification.state}
            errors={verificationRequiredErrors}
            inputRefs={{
              executionId: executionIdInputRef,
              executedAt: executedAtInputRef,
              scenarioId: scenarioInputRef,
              observationEvidence: observationEvidenceInputRef,
            }}
            feedback={feedback.verificationTargets}
            fieldHelp={fieldHelp}
            requiresConfirmation={verificationNeedsConfirmation}
            requiresFileConfirmation={observationNeedsConfirmation}
            onOpenFile={replaceObservationEvidence}
            onFileReject={clearSubmissionAnnouncement}
            onInputChange={changeVerificationInput}
            onLoadExample={loadVerificationExample}
            onSubmit={verifyObservation}
            onCancel={cancelVerification}
          />
        )}

        {activeWorkflow === "inspection" && (
          <InspectionPanel
            evidenceHelp={fieldHelp.inspectionEvidence}
            evidenceType={evidenceType}
            evidence={evidence}
            state={inspection.state}
            requiredError={inspectionRequiredError}
            evidenceInputRef={inspectionEvidenceInputRef}
            sequenceView={sequenceView}
            onSequenceViewChange={setSequenceView}
            feedback={feedback.inspectionTargets}
            requiresConfirmation={variant => inspectionNeedsConfirmation(inspectionExample(evidenceType, variant) ?? "")}
            requiresFileConfirmation={inspectionNeedsConfirmation}
            onOpenFile={replaceInspectionEvidence}
            onFileReject={clearSubmissionAnnouncement}
            onEvidenceTypeChange={selectEvidenceType}
            onEvidenceChange={changeInspectionEvidence}
            onLoadExample={loadInspectionExample}
            onSubmit={inspectEvidence}
            onCancel={cancelInspection}
          />
        )}

        <div hidden={activeWorkflow !== "simulation"}>
          <SimulationLab active={activeWorkflow === "simulation"} />
        </div>
        <MarsInvestigation active={activeWorkflow === "telemetry"} />
      </div>

      <footer className="page-footer">
        <div>
          <p>Python verification core · FastAPI · React · TypeScript</p>
        </div>
        <p>
          <DocLink href={LINKS.source}>
            <svg className="doc-link-icon" width="15" height="15" viewBox="0 0 24 24"
              fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"
              strokeLinejoin="round" aria-hidden="true" focusable="false">
              <path d="m7 7-5 5 5 5m10-10 5 5-5 5M14 4l-4 16" />
            </svg>
            Source code
          </DocLink>
          <a href="#page-top" onClick={event => {
            if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
            event.preventDefault();
            document.getElementById("page-top")?.focus({ preventScroll: true });
            const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
            // Reveal the actual page start, including the visual viewport at pinch zoom.
            event.currentTarget.closest("main")?.scrollIntoView({
              block: "start", inline: "start", behavior: reduced ? "instant" : "smooth",
            });
          }}>
            <OutlineIcon name="arrow-up" className="doc-link-icon" />
            Back to top
          </a>
        </p>
      </footer>
    </main>
  );
}
