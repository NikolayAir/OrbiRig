import { type SubmitEvent, useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";

import { downloadEvidence } from "../downloadEvidence";
import { EvidenceFilePicker, useEvidenceFilePicker } from "../EvidenceFilePicker";
import { focusAndScrollToResult } from "../feedbackScroll";
import { preventRepeatedRequestAction } from "../formHelpers";
import { OutlineIcon, StatusIcon } from "../OutlineIcon";
import { useAbandonResultFocus } from "../useAbandonResultFocus";
import { useCancellableRequest } from "../useCancellableRequest";
import { useResultReveal } from "../useResultReveal";
import { inspectEpsRun, runEpsSimulation } from "./api";
import {
  EPS_SCENARIOS, FAULT_PROFILES, type CompletedRun, type FaultProfile, type RunSelection, type SimulationResponse,
} from "./contract";
import { Investigation, type RunSource } from "./Investigation";
import { RunDetails } from "./RunDetails";
import { useDelayedFlag } from "./useDelayedFlag";
import "./simulationLab.css";

type DisplayedRun = Extract<SimulationResponse, { kind: "evidence" }> & {
  source: RunSource;
  // The selection when this run appeared, so a later change can be reported as pending.
  selection: RunSelection;
  view: number;
};

export type Baseline = { evidence: CompletedRun; source: RunSource };

type LabState = { run: DisplayedRun | null; baseline: Baseline | null } & (
  | { kind: "ready" | "cancelled" }
  | { kind: "loading"; operation: RunSource }
  | { kind: "error"; message: string }
);

const RUN_FILE_LIMIT = { bytes: 128 * 1024, label: "128 KiB" };
// Most runs finish sooner, so progress controls appear only for slower requests.
const BUSY_INDICATOR_DELAY_MS = 500;

function sameSelection(a: RunSelection, b: RunSelection) {
  return a.scenario_id === b.scenario_id && a.fault_profile === b.fault_profile;
}

function compatibleRuns(baseline: CompletedRun, run: CompletedRun) {
  const settings = Object.entries(run.configuration);
  return baseline.scenario_id === run.scenario_id
    && baseline.schema_version === run.schema_version
    && baseline.target.id === run.target.id
    && baseline.target.model_version === run.target.model_version
    && baseline.target.telemetry_schema_version === run.target.telemetry_schema_version
    && baseline.requirements_version === run.requirements_version
    && settings.length === Object.keys(baseline.configuration).length
    && settings.every(([key, value]) => Object.hasOwn(baseline.configuration, key)
      && baseline.configuration[key as keyof CompletedRun["configuration"]] === value);
}

function comparisonUnavailableHint(run: DisplayedRun, baseline: Baseline | null) {
  const version = run.evidence.requirements_version;
  const baselineVersion = baseline?.evidence.requirements_version;
  if (baselineVersion === version) {
    return "The passing baseline has a different scenario configuration, target or run format.";
  }
  const scenario = EPS_SCENARIOS[run.evidence.scenario_id];
  const baselineAction = version === 1 ? "open" : "run with No fault or open";
  const returnStep = run.source === "saved"
    ? "Then reopen this file."
    : `Then run the ${FAULT_PROFILES[run.evidence.fault_profile].label} profile again.`;
  const steps = `To compare, ${baselineAction} a passing No fault run for ${scenario} checked under requirements v${version}. ${returnStep}`;
  if (!baseline) return steps;
  if (baseline.evidence.scenario_id !== run.evidence.scenario_id) {
    return `This run uses ${scenario} and the baseline uses ${EPS_SCENARIOS[baseline.evidence.scenario_id]}. ${steps}`;
  }
  return `This run uses requirements v${version} and the baseline uses v${baselineVersion}. ${steps}`;
}

export function SimulationLab({ active }: { active: boolean }) {
  const titleId = useId();
  const scenarioId = useId();
  const profileId = useId();
  const faultHintId = useId();
  const attemptHeadingId = useId();
  const runStatusId = useId();
  const [selection, setSelection] = useState<RunSelection>({
    scenario_id: "eps_eclipse_partial_shadow", fault_profile: "none",
  });
  const { scenario_id: scenario, fault_profile: profile } = selection;
  const [focusedField, setFocusedField] = useState<keyof RunSelection | null>(null);
  const [showBaseline, setShowBaseline] = useState(true);
  const [exportFailed, setExportFailed] = useState(false);
  const runButton = useRef<HTMLButtonElement>(null);
  const cancelButton = useRef<HTMLButtonElement>(null);
  const runActions = useRef<HTMLDivElement>(null);
  const openActions = useRef<HTMLDivElement>(null);
  const evidenceActions = useRef<HTMLDivElement>(null);
  const visibleAction = useRef<HTMLElement | null>(null);
  const resultArea = useRef<HTMLDivElement>(null);
  const baselineSelector = "[data-comparison-target] .lab-metric-baseline";
  const comparison = useResultReveal(() => ({
    control: evidenceActions.current?.querySelector<HTMLElement>(".lab-compare-toggle"),
    result: resultArea.current?.querySelector(baselineSelector),
  }), "Go to readings", () => {
    const section = resultArea.current?.querySelector<HTMLElement>(".lab-telemetry-section");
    const readings = section?.querySelector<HTMLElement>(".lab-metrics");
    const value = readings?.querySelector<HTMLElement>(baselineSelector);
    if (!section || !readings || !value) return;
    // Keep measurement and delivery times with the difference when they fit.
    const viewport = window.visualViewport;
    const height = viewport?.height ?? document.documentElement.clientHeight;
    const { bottom, left } = value.getBoundingClientRect();
    const timing = section.querySelector<HTMLElement>(".lab-sample-status, .lab-held-note");
    const target = [section, timing, readings].find(node => {
      if (!node) return false;
      const margin = parseFloat(getComputedStyle(node).scrollMarginBlockStart) || 0;
      return Math.ceil(bottom - node.getBoundingClientRect().top + margin) < height;
    });
    // Align the comparison with the bottom edge if the card is taller than the viewport.
    readings.focus({ preventScroll: true });
    (target ?? value).scrollIntoView({
      block: target ? "start" : "end",
      inline: viewport && left < viewport.offsetLeft ? "start" : "nearest",
      behavior: "instant",
    });
  });
  const previousResultHadFocus = useRef(false);
  const errorAlert = useRef<HTMLParagraphElement>(null);
  // A run or file check that should bring its result into view when it finishes.
  const pendingScroll = useRef(false);
  const request = useCancellableRequest<LabState>({ kind: "ready", run: null, baseline: null });
  const { state } = request;
  const { run, baseline } = state;
  const loading = state.kind === "loading";
  const picker = useEvidenceFilePicker(
    () => false,
    text => start("saved", signal => inspectEpsRun(text, signal)),
    { limit: RUN_FILE_LIMIT, active, onReadStart: () => { pendingScroll.current = true; } },
  );
  const readingFile = picker.state.kind === "reading";
  const fileRejected = picker.state.kind === "error";
  const showRequestFeedback = !readingFile && !fileRejected;
  const controlsLocked = loading || readingFile;
  // Prevent a second operation immediately. Progress feedback can wait.
  const busy = useDelayedFlag(controlsLocked, BUSY_INDICATOR_DELAY_MS);
  // Disabling a focused select drops focus to the page body. The pending
  // request already has its own selection, so edits apply to the next run.
  const slowRequest = loading && busy;
  const showingPrevious = showRequestFeedback && (slowRequest || state.kind === "error" || state.kind === "cancelled");
  const displayed = run?.evidence;
  const completed = displayed?.status === "completed" ? displayed : null;
  const fileRejectionContext = "The file was not sent for checking."
    + (run ? ` Showing the previous ${completed ? "run" : "attempt"}.` : "");
  const faultRun = completed !== null && completed.fault_profile !== "none";
  const comparable = faultRun && baseline !== null && compatibleRuns(baseline.evidence, completed);
  const pendingSelection = run && !sameSelection(selection, run.evidence) && !sameSelection(selection, run.selection);
  // The bundled target is deterministic: repeating both choices would repeat this result.
  const runCompleted = state.kind === "ready" && run?.source === "simulation"
    && completed !== null && sameSelection(selection, completed);

  // The comparison toggle belongs to the displayed run but sits outside the
  // result area. Either can be removed first when a new run replaces both.
  const trackComparison = useCallback((toggle: HTMLInputElement | null) => {
    if (!toggle) return;
    return () => {
      previousResultHadFocus.current ||= toggle === document.activeElement;
    };
  }, []);

  const trackResultArea = useCallback((area: HTMLDivElement | null) => {
    if (!area) return;
    resultArea.current = area;
    return () => {
      // Check just before replacement. The reader can move during the request.
      previousResultHadFocus.current ||= area.contains(document.activeElement);
      resultArea.current = null;
    };
  }, []);

  useLayoutEffect(() => {
    const action = visibleAction.current;
    visibleAction.current = null;
    // The old control may survive a Strict Mode ref reattachment.
    const lostFocus = previousResultHadFocus.current && document.activeElement === document.body;
    previousResultHadFocus.current = false;
    if (active && action?.contains(document.activeElement)) {
      // Removing progress messages can move the focused action above the viewport.
      action.scrollIntoView({ block: "nearest", behavior: "instant" });
    }
    if (!active || !lostFocus) return;
    const heading = resultArea.current?.querySelector<HTMLElement>("h3");
    if (heading) {
      pendingScroll.current = false;
      focusAndScrollToResult(heading, heading, { block: "nearest", smooth: false });
    }
  }, [active, run?.view, state.kind]);

  useEffect(() => {
    if (!active) setFocusedField(null);
  }, [active]);

  useEffect(() => {
    if (!active || fileRejected) {
      pendingScroll.current = false;
      return;
    }
    // A retry starts reading before it replaces the previous request state.
    // Wait for that file's check so focus does not move to the old result.
    if (!pendingScroll.current || readingFile || state.kind === "loading") return;
    pendingScroll.current = false;
    if (state.kind === "cancelled") return;
    if (state.kind === "error") {
      // The message sits beside the controls, so scroll only if it is out of view.
      if (errorAlert.current) focusAndScrollToResult(errorAlert.current, errorAlert.current, { block: "nearest" });
    } else if (resultArea.current) {
      // Finish the scroll before the user can tab back to the file controls.
      focusAndScrollToResult(resultArea.current, resultArea.current.querySelector<HTMLElement>("h3"), {
        smooth: state.run?.source !== "saved",
      });
    }
  }, [active, fileRejected, readingFile, state]);

  useAbandonResultFocus(
    target => runActions.current?.contains(target) === true || openActions.current?.contains(target) === true,
    () => { pendingScroll.current = false; },
  );

  function start(source: RunSource, execute: (signal: AbortSignal) => Promise<SimulationResponse>) {
    setExportFailed(false);
    void request.run({ kind: "loading", operation: source, run, baseline }, async signal => {
      const result = await execute(signal);
      if (signal.aborted) return null;
      if (document.activeElement === cancelButton.current) runButton.current?.focus();
      // The checkbox outline surrounds its label. Leave the page alone if
      // the reader has already scrolled away from the focused control.
      const action = evidenceActions.current?.querySelector<HTMLElement>(
        ":scope > button:focus, .lab-compare-toggle:focus-within",
      );
      if (action) {
        const { top, bottom, left, right } = action.getBoundingClientRect();
        // Pinch zoom and panning can hide part of the layout viewport.
        const viewport = window.visualViewport;
        const areaTop = viewport?.offsetTop ?? 0;
        const areaLeft = viewport?.offsetLeft ?? 0;
        const areaBottom = areaTop + (viewport?.height ?? window.innerHeight);
        const areaRight = areaLeft + (viewport?.width ?? window.innerWidth);
        if (bottom > areaTop && top < areaBottom && right > areaLeft && left < areaRight) {
          visibleAction.current = action;
        }
      }

      if (result.kind === "error") return { ...result, run, baseline };

      const { evidence } = result;
      return {
        kind: "ready",
        run: { ...result, source, selection, view: (run?.view ?? 0) + 1 },
        baseline: evidence.fault_profile === "none" && evidence.status === "completed" && evidence.verdict === "PASS"
          ? { evidence, source } : baseline,
      };
    });
  }

  function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (controlsLocked || runCompleted || !picker.clearFeedback()) return;
    pendingScroll.current = true;
    start("simulation", signal => runEpsSimulation(selection, signal));
  }

  function cancel() {
    if (request.cancel({ kind: "cancelled", run, baseline })) runButton.current?.focus();
  }

  function exportRun() {
    if (!run) return;
    setExportFailed(false);
    try {
      const { fault_profile: faultProfile, run_id: runId } = run.evidence;
      const runPrefix = /^[0-9a-f]{8}-/.test(runId) ? `-${runId.slice(0, 8)}` : "";
      downloadEvidence(run.evidenceJson, "simulation-run", `${faultProfile.replaceAll("_", "-")}${runPrefix}`);
    } catch {
      setExportFailed(true);
    }
  }

  let announcement = "";
  if (state.kind === "loading") {
    announcement = state.operation === "saved" ? "Checking saved run evidence." : "Running simulation.";
  } else if (state.kind === "cancelled") {
    announcement = "Request cancelled.";
  } else if (state.kind === "ready" && completed) {
    announcement = `${run?.source === "saved" ? "Run evidence checked." : "Simulation completed."} Verification ${completed.verdict}.`;
  }

  const evidenceControls = (
    <div ref={evidenceActions} className="lab-evidence-actions" role="group" aria-label="Run evidence">
      <EvidenceFilePicker picker={picker} fieldLabel="run evidence" disabled={loading} actionRef={openActions}
        openLabel="Open evidence" fileLabel="Run evidence file" openedMessage=""
        rejectionContext={fileRejectionContext} />
      {run && (
        <button type="button" className="secondary-action" onClick={exportRun} onFocus={({ currentTarget }) => {
          // Keyboard navigation can leave part of the button below the viewport.
          if (currentTarget.matches(":focus-visible")) {
            currentTarget.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
          }
        }}>
          <OutlineIcon name="download" />
          <span>Export evidence</span>
        </button>
      )}
      {comparable && (
        <label className="lab-compare-toggle">
          <input ref={trackComparison} type="checkbox" checked={showBaseline}
            onChange={event => {
              if (event.currentTarget.checked) comparison.requestReveal();
              setShowBaseline(event.currentTarget.checked);
            }} />
          <span>Compare with baseline</span>
        </label>
      )}
    </div>
  );

  return (
    <section className="workflow-panel simulation-lab" id="simulation-workflow" aria-labelledby={titleId}>
      {active && (
        <>
          <div className="workflow-heading">
            <h2 id={titleId}>Simulation Lab</h2>
          </div>
          <p className="lab-description">
            <span className="lab-description-detail">
              Examine the telemetry behind each requirement check and compare compatible simulation runs with a passing baseline.
            </span>
            <span className="lab-description-compact">Trace checks to simulated readings.</span>
          </p>
          <form className="lab-run-controls" onKeyDown={preventRepeatedRequestAction} onSubmit={submit}>
            <div className="lab-field">
              <label htmlFor={scenarioId}>Scenario</label>
              <div className="scenario-select">
                <select id={scenarioId} name="scenario_id" value={scenario}
                  disabled={busy && focusedField !== "scenario_id"}
                  onFocus={() => setFocusedField("scenario_id")} onBlur={() => setFocusedField(null)}
                  onChange={event => setSelection({
                    ...selection, scenario_id: event.currentTarget.value as RunSelection["scenario_id"],
                  })}>
                  {Object.entries(EPS_SCENARIOS).map(([value, name]) => (
                    <option key={value} value={value}>{name}</option>
                  ))}
                </select>
                <span className="scenario-select-label" aria-hidden="true">{EPS_SCENARIOS[scenario]}</span>
              </div>
            </div>
            <div className="lab-field">
              <label htmlFor={profileId}>Fault profile</label>
              <div className="scenario-select">
                <select id={profileId} name="fault_profile" value={profile} aria-describedby={faultHintId}
                  disabled={busy && focusedField !== "fault_profile"}
                  onFocus={() => setFocusedField("fault_profile")} onBlur={() => setFocusedField(null)}
                  onChange={event => setSelection({ ...selection, fault_profile: event.currentTarget.value as FaultProfile })}>
                  {Object.entries(FAULT_PROFILES).map(([value, fault]) => (
                    <option key={value} value={value}>{fault.label}</option>
                  ))}
                </select>
                <span className="scenario-select-label" aria-hidden="true">{FAULT_PROFILES[profile].label}</span>
              </div>
            </div>
            <div className="form-actions lab-run-actions" ref={runActions}>
              <button ref={runButton} className="primary-action" type="submit"
                aria-disabled={busy || runCompleted} data-completed={runCompleted || undefined}
                aria-describedby={runCompleted ? runStatusId : undefined}>
                {slowRequest && state.operation === "simulation" ? "Running…" : "Run simulation"}
              </button>
              {slowRequest && (
                <button ref={cancelButton} className="secondary-action" type="button" onClick={cancel}>
                  Cancel request
                </button>
              )}
              {!run && evidenceControls}
            </div>
            <p className="lab-muted lab-fault-hint" id={faultHintId}>{FAULT_PROFILES[profile].description}</p>
            {runCompleted && (
              <p className="action-status lab-run-status" id={runStatusId}>
                Repeating this run produces identical telemetry. Change the scenario or fault profile to run again.
              </p>
            )}
          </form>
          {pendingSelection && (
            <p className="lab-pending-note">
              {scenario === run.evidence.scenario_id ? (
                <>Showing <strong>{FAULT_PROFILES[run.evidence.fault_profile].label}</strong>. Run{" "}
                  <strong>{FAULT_PROFILES[profile].label}</strong> to update the result.</>
              ) : (
                <>Showing <strong>{EPS_SCENARIOS[run.evidence.scenario_id]}</strong> with {FAULT_PROFILES[run.evidence.fault_profile].label}.
                  Run <strong>{EPS_SCENARIOS[scenario]}</strong> with {FAULT_PROFILES[profile].label} to update the result.</>
              )}
            </p>
          )}
          {run && evidenceControls}
          <p className={showRequestFeedback && (state.kind === "cancelled" || slowRequest) ? "lab-muted lab-message" : "visually-hidden"}
            role="status" aria-atomic="true">{showRequestFeedback ? announcement : ""}</p>
          {showRequestFeedback && state.kind === "error" && (
            <p ref={errorAlert} tabIndex={-1} className="lab-error lab-message" role="alert">
              <StatusIcon status="WARNING" />{state.message}
            </p>
          )}
          {exportFailed && <p role="alert" className="lab-error lab-message">Could not prepare the JSON download.</p>}
        </>
      )}
      {displayed && run && (
        <div key={run.view} ref={trackResultArea} className="lab-result-area">
          {active && comparable && showBaseline && comparison.shortcut}
          {completed && (
            <>
              {showingPrevious && (
                <p className="lab-muted lab-message">Showing the previous run.</p>
              )}
              <Investigation run={completed} source={run.source}
                baseline={comparable && showBaseline ? baseline : null}
                baselineHint={faultRun && !comparable
                  ? comparisonUnavailableHint(run, baseline)
                  : null}
                active={active && !loading} />
            </>
          )}
          {active && displayed.status !== "completed" && (
            <section className="lab-attempt" aria-labelledby={attemptHeadingId}>
              {showingPrevious && (
                <p className="lab-muted lab-message">Showing the previous attempt.</p>
              )}
              <div className="lab-result-title">
                <h3 id={attemptHeadingId} tabIndex={-1}>{run.source === "saved" ? "Reopened run" : "Run attempt"}</h3>
                <span className="lab-status"><StatusIcon status="INFO" />No verification result</span>
              </div>
              <RunDetails run={displayed} />
              <p className="lab-error lab-message" role="alert">
                <strong>
                  <StatusIcon status={displayed.status === "invalid_telemetry" ? "INVALID" : "WARNING"} />
                  {displayed.status === "invalid_telemetry" ? "Invalid telemetry." : "Collection error."}
                </strong>
                {" "}{displayed.diagnostic.message}
              </p>
              <p className="lab-muted">
                No telemetry was accepted, so no requirement was checked.
              </p>
            </section>
          )}
        </div>
      )}
    </section>
  );
}
