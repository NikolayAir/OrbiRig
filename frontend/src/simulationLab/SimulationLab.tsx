import { type SubmitEvent, useId, useRef, useState } from "react";

import { downloadEvidence } from "../downloadEvidence";
import { preventRepeatedRequestAction } from "../formHelpers";
import { useCancellableRequest } from "../useCancellableRequest";
import { runEpsSimulation } from "./api";
import { FAULT_PROFILES, type CompletedRun, type FaultProfile, type SimulationResponse } from "./contract";
import { Investigation } from "./Investigation";
import "./simulationLab.css";

type DisplayedRun = Extract<SimulationResponse, { kind: "evidence" }> & {
  view: number;
};

type LabState = { run: DisplayedRun | null; baseline: CompletedRun | null } & (
  | { kind: "ready" | "cancelled" }
  | { kind: "loading" }
  | { kind: "error"; message: string }
);

export function SimulationLab({ active }: { active: boolean }) {
  const titleId = useId();
  const faultHintId = useId();
  const [profile, setProfile] = useState<FaultProfile>("none");
  const [exportFailed, setExportFailed] = useState(false);
  const runButton = useRef<HTMLButtonElement>(null);
  const cancelButton = useRef<HTMLButtonElement>(null);
  const request = useCancellableRequest<LabState>({ kind: "ready", run: null, baseline: null });
  const { state } = request;
  const { run, baseline } = state;
  const loading = state.kind === "loading";
  const resultProfileDiffers = run !== null && run.evidence.fault_profile !== profile;

  function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (loading) return;
    setExportFailed(false);

    void request.run({ kind: "loading", run, baseline }, async signal => {
      const result = await runEpsSimulation(profile, signal);
      if (!signal.aborted && document.activeElement === cancelButton.current) runButton.current?.focus();
      if (result.kind === "error") return { ...result, run, baseline };

      const { evidence } = result;
      return {
        kind: "ready",
        run: { ...result, view: (run?.view ?? 0) + 1 },
        baseline: evidence.fault_profile === "none" && evidence.status === "completed" && evidence.verdict === "PASS"
          ? evidence : baseline,
      };
    });
  }

  function cancel() {
    if (request.cancel({ kind: "cancelled", run, baseline })) runButton.current?.focus();
  }

  function exportRun() {
    if (!run) return;
    setExportFailed(false);
    try {
      downloadEvidence(run.evidenceJson, "simulation-run");
    } catch {
      setExportFailed(true);
    }
  }

  let announcement = "";
  if (state.kind === "loading") {
    announcement = "Running simulation.";
  } else if (state.kind === "cancelled") {
    announcement = "Request cancelled.";
  } else if (state.kind === "ready" && run?.evidence.status === "completed") {
    announcement = `Simulation completed. Verification ${run.evidence.verdict}.`;
  }

  return (
    <section className="simulation-lab" aria-labelledby={titleId}>
      {active && (
        <>
          <header className="lab-intro">
            <h2 id={titleId}>Simulation Lab</h2>
            <p>Run a simplified spacecraft power scenario and trace verification results to the telemetry.</p>
          </header>
          <form className="lab-run-controls" onKeyDown={preventRepeatedRequestAction} onSubmit={submit}>
            <p className="lab-field">
              <strong>Scenario</strong>
              <span>Eclipse and SAFE mode</span>
            </p>
            <label className="lab-field">
              <strong>Fault profile</strong>
              <select name="fault_profile" value={profile} aria-describedby={faultHintId} disabled={loading}
                onChange={event => setProfile(event.currentTarget.value as FaultProfile)}>
                {Object.entries(FAULT_PROFILES).map(([value, fault]) => (
                  <option key={value} value={value}>{fault.label}</option>
                ))}
              </select>
            </label>
            <div className="form-actions lab-run-actions">
              <button ref={runButton} className="primary-action" type="submit" aria-disabled={loading}>
                {loading ? "Running…" : "Run simulation"}
              </button>
              {loading && (
                <button ref={cancelButton} className="secondary-action" type="button" onClick={cancel}>
                  Cancel request
                </button>
              )}
            </div>
            <p className="lab-muted lab-fault-hint" id={faultHintId}>{FAULT_PROFILES[profile].description}</p>
          </form>
          <p className={state.kind === "cancelled" || loading ? "lab-muted lab-message" : "visually-hidden"}
            role="status" aria-atomic="true">{announcement}</p>
          {state.kind === "error" && <p className="lab-error lab-message" role="alert">{state.message}</p>}
          {state.kind === "ready" && resultProfileDiffers && (
            <p className="lab-muted lab-message">Run simulation to apply the selected profile.</p>
          )}
          {exportFailed && <p role="alert" className="lab-error lab-message">Could not prepare the JSON download.</p>}
        </>
      )}
      {run?.evidence.status === "completed" && (
        <>
          {state.kind !== "ready" && <p className="lab-muted lab-message">Showing the previous run.</p>}
          <Investigation key={run.view} run={run.evidence} baseline={baseline} active={active && !loading}
            onExport={exportRun} />
        </>
      )}
      {active && run && run.evidence.status !== "completed" && (
        <div className="lab-message">
          {(state.kind !== "ready" || resultProfileDiffers) && (
            <p className="lab-muted lab-message">
              Showing the previous attempt for {FAULT_PROFILES[run.evidence.fault_profile].label}.
            </p>
          )}
          <p className="lab-error lab-message" role="alert">
            <strong>{run.evidence.status === "invalid_telemetry" ? "Invalid telemetry." : "Collection error."}</strong>
            {" "}{run.evidence.diagnostic.message}
          </p>
          <button type="button" className="secondary-action" onClick={exportRun}>Export evidence</button>
        </div>
      )}
    </section>
  );
}
