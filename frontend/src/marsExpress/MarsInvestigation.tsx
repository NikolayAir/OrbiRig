import { useCallback, useLayoutEffect, useRef, useState } from "react";

import { downloadEvidence } from "../downloadEvidence";
import { EvidenceFilePicker, useEvidenceFilePicker } from "../EvidenceFilePicker";
import { focusAndScrollToResult } from "../feedbackScroll";
import { restoreButtonFocus } from "../formHelpers";
import { OutlineIcon } from "../OutlineIcon";
import { useAbandonResultFocus } from "../useAbandonResultFocus";
import { useCancellableRequest } from "../useCancellableRequest";
import {
  type OpenInvestigation,
  INVESTIGATION_FILE_LIMIT,
  openInvestigation,
} from "./api";
import { InvestigationResult } from "./InvestigationResult";
import { type GuideCategory, ObservationGuide } from "./ObservationGuide";
import "./marsExpress.css";

type LoadState =
  | { kind: "idle"; current: OpenInvestigation | null }
  | { kind: "pending"; current: OpenInvestigation | null; fromFile: boolean }
  | { kind: "ready"; current: OpenInvestigation }
  | { kind: "cancelled"; current: OpenInvestigation | null }
  | { kind: "error"; current: OpenInvestigation | null; message: string };

function offscreenComparison(toolbar: HTMLElement) {
  const comparison = toolbar.closest(".mars-investigation")?.querySelector<HTMLElement>(".mars-table-scroll");
  const firstRow = comparison?.querySelector("tbody tr");
  if (!firstRow) return null;

  // The column headings may fit below the controls while the first eclipse is still off screen.
  const margin = parseFloat(getComputedStyle(toolbar).scrollMarginBlockStart);
  const bottom = firstRow.getBoundingClientRect().bottom - toolbar.getBoundingClientRect().top + margin;
  return bottom > window.innerHeight ? comparison : null;
}

export function MarsInvestigation({ active }: { active: boolean }) {
  const actions = useRef<HTMLDivElement>(null);
  const openCase = useRef<HTMLButtonElement>(null);
  const cancelButton = useRef<HTMLButtonElement>(null);
  const guideTrigger = useRef<HTMLButtonElement>(null);
  const [initialGuideCategory, setInitialGuideCategory] = useState<GuideCategory | null>(null);
  const [downloadFailed, setDownloadFailed] = useState(false);
  const { state, run, cancel, setState } = useCancellableRequest<LoadState>({ kind: "idle", current: null });
  const busy = state.kind === "pending";
  const { current } = state;
  const picker = useEvidenceFilePicker(
    () => false,
    start,
    { limit: INVESTIGATION_FILE_LIMIT, active },
  );
  const reading = picker.state.kind === "reading";
  // Even an oversized file takes over feedback before any read or request begins.
  const showRequestFeedback = !reading && picker.state.kind !== "error";
  const reveal = useRef<"open" | "reload" | "file" | null>(null);

  const previousResultHadFocus = useRef(false);
  const resultFocusRef = useCallback((result: HTMLDivElement | null) => {
    if (!result) return;
    // Strict Mode can reattach the same result while the comparison still has focus.
    const lostFocus = previousResultHadFocus.current && document.activeElement === document.body;
    previousResultHadFocus.current = false;
    if (lostFocus) {
      // The channel selector is available even when the new snapshot has no eclipses.
      const channel = result.querySelector<HTMLSelectElement>(".mars-channel select");
      if (channel) focusAndScrollToResult(channel, channel, { block: "nearest", smooth: false });
    }
    return () => {
      // Read focus just before React removes the keyed results. The reader may
      // have moved to the toolbar or the guide while the request was pending.
      previousResultHadFocus.current = result.contains(document.activeElement);
    };
  }, []);

  useAbandonResultFocus(
    target => openCase.current?.contains(target) === true || cancelButton.current?.contains(target) === true,
    () => { reveal.current = null; },
  );

  useLayoutEffect(() => {
    if (active && busy) return;
    const intent = reveal.current;
    reveal.current = null;
    const toolbar = actions.current;
    if (!active || !intent || state.kind !== "ready" || !toolbar?.contains(document.activeElement)) return;
    const comparison = intent === "open" && offscreenComparison(toolbar);
    if (comparison) {
      focusAndScrollToResult(comparison);
      return;
    }
    // Keep focus on the initiating button, including Open JSON after a file check.
    focusAndScrollToResult(toolbar, null, {
      block: intent === "reload" ? "nearest" : "start",
      smooth: intent !== "file",
    });
  }, [active, busy, state]);

  useLayoutEffect(() => {
    if (active) return;
    // Invalidate the request on departure, before an already queued reply can
    // replace the displayed result. The picker separately owns the file read.
    if (busy) cancel({ kind: "cancelled", current });
    else if (reading) setState({ kind: "cancelled", current });
  }, [active, busy, reading, cancel, current, setState]);

  function start(saved?: string) {
    if (saved !== undefined) reveal.current = current ? null : "file";
    else reveal.current = current && !current.fromFile ? "reload" : "open";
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
      aria-labelledby="mars-express-heading" hidden={!active}>
      {active && <>
        <div className="form-actions mars-open-controls" ref={actions}>
          <h2 id="mars-express-heading">Mars Express</h2>
          {!current && <p className="mars-intro">
            Explore and compare electrical current readings from three thermal power lines around eclipses.
          </p>}
          <button type="button" className={current ? "mars-text-button" : "primary-action"} ref={openCase}
            aria-disabled={busy || reading || undefined} onClick={event => {
              if (busy || !picker.clearFeedback()) return;
              event.currentTarget.focus({ preventScroll: true });
              start();
            }}>{current && !current.fromFile ? "Reload recorded case" : "Open recorded case"}</button>
          <div className="mars-json-actions" role="group" aria-label="Investigation JSON">
            <EvidenceFilePicker picker={picker} fieldLabel="Investigation evidence" disabled={busy} keepFocusWhileDisabled
              openLabel="Open JSON" fileLabel="Investigation file" openedMessage=""
              rejectionContext={`The file was not sent for checking.${current ? " Showing the previous investigation." : ""}`} />
            {current && <button type="button" className="secondary-action" onClick={download}>
              <OutlineIcon name="download" /> <span>Download JSON</span></button>}
          </div>
          {busy && <button type="button" className="secondary-action" ref={cancelButton} onClick={() => {
            if (cancel({ kind: "cancelled", current })) restoreButtonFocus(openCase.current);
          }}>Cancel request</button>}
        </div>
        <div role="status" aria-label="Investigation status" aria-atomic="true">
          {showRequestFeedback && state.kind === "pending" && (
            <p className="mars-note">{state.fromFile ? "Checking investigation evidence…" : "Opening recorded case…"}</p>
          )}
          {showRequestFeedback && state.kind === "ready" && (state.current.fromFile
            ? <p className="mars-note">Investigation evidence rechecked.</p>
            : <span className="visually-hidden">Recorded case opened.</span>)}
          {showRequestFeedback && state.kind === "cancelled" && <p className="mars-note">{current
            ? "Opening cancelled. The previous investigation is still available." : "Opening cancelled."}</p>}
        </div>
        {showRequestFeedback && state.kind === "error" && <p role="alert" className="mars-error">
          {state.message}
          {current && <>
            <br /> Showing the previous investigation. <strong>Download JSON</strong> saves its observations and results.
          </>}
        </p>}
        {downloadFailed && <p role="alert" className="mars-error">The investigation could not be downloaded. Try again.</p>}
      </>}
      {current && <InvestigationResult key={current.document.snapshot_sha256} ref={resultFocusRef} document={current.document}
        guideTrigger={guideTrigger} onOpenGuide={setInitialGuideCategory} />}
      {/* A new snapshot resets the result, but the reader may still be using the guide. */}
      {initialGuideCategory && <ObservationGuide initialCategory={initialGuideCategory} onClose={() => {
        setInitialGuideCategory(null);
        restoreButtonFocus(guideTrigger.current);
      }} />}
    </section>
  );
}
