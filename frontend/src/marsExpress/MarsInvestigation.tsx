import { useLayoutEffect, useRef, useState } from "react";

import { downloadEvidence } from "../downloadEvidence";
import { EvidenceFilePicker, useEvidenceFilePicker } from "../EvidenceFilePicker";
import { restoreButtonFocus } from "../formHelpers";
import { OutlineIcon } from "../OutlineIcon";
import { useCancellableRequest } from "../useCancellableRequest";
import {
  type OpenInvestigation,
  INVESTIGATION_FILE_LIMIT,
  openInvestigation,
} from "./api";
import { InvestigationResult } from "./InvestigationResult";
import "./marsExpress.css";

type LoadState =
  | { kind: "idle"; current: OpenInvestigation | null }
  | { kind: "pending"; current: OpenInvestigation | null; fromFile: boolean }
  | { kind: "ready"; current: OpenInvestigation }
  | { kind: "cancelled"; current: OpenInvestigation | null }
  | { kind: "error"; current: OpenInvestigation | null; message: string };

export function MarsInvestigation({ active }: { active: boolean }) {
  const actions = useRef<HTMLDivElement>(null);
  const openCase = useRef<HTMLButtonElement>(null);
  const cancelButton = useRef<HTMLButtonElement>(null);
  const [downloadFailed, setDownloadFailed] = useState(false);
  const { state, run, cancel, setState } = useCancellableRequest<LoadState>({ kind: "idle", current: null });
  const busy = state.kind === "pending";
  const { current } = state;
  const picker = useEvidenceFilePicker(
    () => false,
    start,
    { limit: INVESTIGATION_FILE_LIMIT, active, onReadStart: () => { setState({ kind: "idle", current }); } },
  );
  const reading = picker.state.kind === "reading";
  const hadCase = useRef(false);

  useLayoutEffect(() => {
    // Reveal the first comparison without taking focus back from another control.
    const toolbar = actions.current;
    if (current && !hadCase.current && toolbar?.contains(document.activeElement)) {
      toolbar.scrollIntoView({ block: "start" });
    }
    hadCase.current = !!current;
  }, [current]);

  useLayoutEffect(() => {
    if (active) return;
    // Invalidate the request on departure, before an already queued reply can
    // replace the displayed result. The picker separately owns the file read.
    if (busy) cancel({ kind: "cancelled", current });
    else if (reading) setState({ kind: "cancelled", current });
  }, [active, busy, reading, cancel, current, setState]);

  function start(saved?: string) {
    setDownloadFailed(false);
    void run({ kind: "pending", current, fromFile: saved !== undefined }, async signal => {
      try {
        return { kind: "ready", current: await openInvestigation(signal, saved) };
      } catch (error) {
        const message = error instanceof TypeError ? "The investigation service is unreachable. Try again."
          : error instanceof Error ? error.message : "The investigation could not be opened.";
        return { kind: "error", current, message };
      } finally {
        if (!signal.aborted && document.activeElement === cancelButton.current) restoreButtonFocus(openCase.current);
      }
    });
  }

  function download() {
    if (!current) return;
    setDownloadFailed(false);
    try {
      downloadEvidence(current.json, "mars-express-investigation", "2009-04-15");
    } catch {
      setDownloadFailed(true);
    }
  }

  return (
    <section className="workflow-panel mars-investigation" id="telemetry-workflow"
      aria-label="Telemetry investigation" hidden={!active}>
      {active && <>
        {!current && <>
          <div className="workflow-heading"><h2>Telemetry investigation</h2></div>
          <p className="mars-intro">Compare archived Mars Express current readings around eclipses and inspect the records behind the data checks.</p>
        </>}
        <div className="form-actions mars-open-controls" ref={actions}>
          {current && <h2>Mars Express</h2>}
          <button type="button" className={current ? "mars-text-button" : "primary-action"} ref={openCase}
            aria-disabled={busy || reading || undefined} onClick={event => {
              if (busy || !picker.clearFeedback()) return;
              event.currentTarget.focus({ preventScroll: true });
              start();
            }}>{current && !current.fromFile ? "Reload recorded case" : "Open recorded case"}</button>
          <div className="mars-json-actions" role="group" aria-label="Investigation JSON">
            <EvidenceFilePicker picker={picker} fieldLabel="Investigation evidence" disabled={busy} keepFocusWhileDisabled
              openLabel="Open JSON" fileLabel="Investigation file" openedMessage="" />
            {current && <button type="button" className="secondary-action" onClick={download}>
              <OutlineIcon name="download" /> <span>Download JSON</span></button>}
          </div>
          {busy && <button type="button" className="secondary-action" ref={cancelButton} onClick={() => {
            if (cancel({ kind: "cancelled", current })) restoreButtonFocus(openCase.current);
          }}>Cancel request</button>}
        </div>
        <div role="status" aria-atomic="true">
          {state.kind === "pending" && <p className="mars-note">{state.fromFile ? "Checking investigation evidence…" : "Opening recorded case…"}</p>}
          {state.kind === "ready" && (state.current.fromFile
            ? <p className="mars-note">Investigation evidence rechecked.</p>
            : <span className="visually-hidden">Recorded case opened.</span>)}
          {state.kind === "cancelled" && <p className="mars-note">{current
            ? "Opening cancelled. The previous investigation is still available." : "Opening cancelled."}</p>}
        </div>
        {state.kind === "error" && <p role="alert" className="mars-error">{state.message}</p>}
        {downloadFailed && <p role="alert" className="mars-error">The investigation could not be downloaded. Try again.</p>}
      </>}
      {current && <InvestigationResult key={current.document.snapshot_sha256} document={current.document} />}
    </section>
  );
}
