import { useId, useState } from "react";

import {
  FAULT_PROFILES,
  type CompletedRun,
  type RequirementResult,
} from "./contract";

interface InvestigationProps {
  run: CompletedRun;
}

const UTC_TIME = new Intl.DateTimeFormat("en-GB", {
  dateStyle: "medium",
  timeStyle: "medium",
  timeZone: "UTC",
});
export function Investigation({ run }: InvestigationProps) {
  const headingId = useId();
  const requirementsId = useId();
  const [selectedCheck, setSelectedCheck] = useState<RequirementResult | null>(null);
  return (
    <section className="lab-investigation" aria-labelledby={headingId}>
      <header className="lab-result-header">
        <div>
          <div className="lab-result-title">
            <h3 id={headingId}>Run result</h3>
            <a className="lab-status lab-outcome-link" data-status={run.verdict} href={`#${requirementsId}`}>
              Verification {run.verdict}
            </a>
          </div>
          <p className="lab-muted lab-run-meta">
            {FAULT_PROFILES[run.fault_profile].label} ·{" "}
            <time dateTime={run.executed_at}>{UTC_TIME.format(new Date(run.executed_at))} UTC</time>
          </p>
        </div>
      </header>
      <section className="lab-requirements" aria-labelledby={requirementsId}>
        <h4 id={requirementsId} tabIndex={-1}>Verification requirements</h4>
        <ul className="lab-checks">
          {run.checks.map(check => (
            <li key={check.requirement_id}>
              <button type="button" className="lab-check" aria-pressed={selectedCheck === check}
                onClick={() => setSelectedCheck(selectedCheck === check ? null : check)}>
                <span><small>{check.requirement_id}</small><strong>{check.title}</strong></span>
                <span className="lab-status" data-status={check.outcome}>{check.outcome}</span>
              </button>
            </li>
          ))}
        </ul>
        {selectedCheck ? (
          <div className="lab-check-details" aria-label="Selected requirement evidence">
            <dl>
              <div><dt>Expected</dt><dd>{selectedCheck.expected}</dd></div>
              <div><dt>Observed</dt><dd>{selectedCheck.actual}</dd></div>
            </dl>
          </div>
        ) : (
          <p className="lab-muted lab-check-hint">Select a requirement to see its expected and observed values.</p>
        )}
      </section>
    </section>
  );
}
