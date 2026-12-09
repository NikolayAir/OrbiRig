import { useId, useLayoutEffect, useRef } from "react";

import { restoreButtonFocus } from "../formHelpers";
import { useCancellableRequest } from "../useCancellableRequest";
import {
  type OpenInvestigation,
  openInvestigation,
} from "./api";
import { InvestigationResult } from "./InvestigationResult";
import "./marsExpress.css";

type LoadState =
  | { kind: "idle"; current: OpenInvestigation | null }
  | { kind: "pending"; current: OpenInvestigation | null }
  | { kind: "ready"; current: OpenInvestigation }
  | { kind: "cancelled"; current: OpenInvestigation | null }
  | { kind: "error"; current: OpenInvestigation | null; message: string };

export function MarsInvestigation({ active }: { active: boolean }) {
  const titleId = useId();
  const openCase = useRef<HTMLButtonElement>(null);
  const cancelButton = useRef<HTMLButtonElement>(null);
  const { state, run, cancel } = useCancellableRequest<LoadState>({ kind: "idle", current: null });
  const busy = state.kind === "pending";
  const { current } = state;
  useLayoutEffect(() => {
    if (active) return;
    // Invalidate the request on departure, before an already queued reply can
    // replace the displayed result. The previous case stays available.
    if (busy) cancel({ kind: "cancelled", current });
  }, [active, busy, cancel, current]);

  function start() {
    void run({ kind: "pending", current }, async signal => {
      try {
        return { kind: "ready", current: await openInvestigation(signal) };
      } catch (error) {
        const message = error instanceof TypeError ? "The investigation service is unreachable. Try again."
          : error instanceof Error ? error.message : "The investigation could not be opened.";
        return { kind: "error", current, message };
      } finally {
        if (!signal.aborted && document.activeElement === cancelButton.current) restoreButtonFocus(openCase.current);
      }
    });
  }

  return (
    <section className="workflow-panel mars-investigation" id="telemetry-workflow"
      aria-labelledby={titleId} hidden={!active}>
      {active && <>
        <div className="workflow-heading"><h2 id={titleId}>Telemetry investigation</h2></div>
        <p className="mars-intro">Compare measured thermal currents around four recorded Mars Express eclipses.</p>
        <div className="form-actions mars-open-controls">
          <button type="button" className="primary-action" ref={openCase} aria-disabled={busy || undefined}
            onClick={() => { if (!busy) start(); }}>{current ? "Reload recorded case" : "Open recorded case"}</button>
          {busy && <button type="button" className="secondary-action" ref={cancelButton} onClick={() => {
            if (cancel({ kind: "cancelled", current })) restoreButtonFocus(openCase.current);
          }}>Cancel request</button>}
        </div>
        <div role="status" aria-atomic="true">
          {state.kind === "pending" && <p className="mars-note">Opening recorded case…</p>}
          {state.kind === "ready" && <p className="mars-note">Recorded case opened.</p>}
          {state.kind === "cancelled" && <p className="mars-note">{current
            ? "Opening cancelled. The previous investigation is still available." : "Opening cancelled."}</p>}
        </div>
        {state.kind === "error" && <p role="alert" className="mars-error">{state.message}</p>}
      </>}
      {current && <InvestigationResult key={current.document.snapshot_sha256} document={current.document} />}
    </section>
  );
}
