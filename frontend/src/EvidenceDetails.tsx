import { type Dispatch, type ReactNode, type SetStateAction, useId, useLayoutEffect, useMemo, useRef } from "react";

import { StatusIcon } from "./OutlineIcon";
import { SUPPORTED_SCENARIOS } from "./workflowContent";

import type {
  ObservationPresentation,
  PresentationOutcome,
  VerifiedExecutionPresentation,
  VerifiedExecutionSequencePresentation,
} from "./apiResponses";

const INVARIANT_TITLES: Record<string, string> = {
  pre_state_matches_expected: "Starting mode matches the scenario",
  acknowledgement_is_accepted: "Command reported as accepted",
  acknowledgement_is_rejected: "Command reported as rejected",
  post_state_matches_requested_mode: "Ending mode matches the requested mode",
  post_state_matches_pre_state: "Ending mode matches the starting mode",
  telemetry_matches_post_state: "Telemetry matches the ending mode",
};

function ObservationFields({
  observation,
}: {
  observation: ObservationPresentation;
}) {
  return (
    <dl className="observation-fields">
      <dt>Command type</dt>
      <dd>{observation.command.command_type}</dd>
      <dt>Target mode</dt>
      <dd>{observation.command.target_mode}</dd>
      <dt>Starting mode</dt>
      <dd>{observation.pre_state.operating_mode}</dd>
      <dt>Acknowledgement</dt>
      <dd>{observation.acknowledgement.accepted ? "Accepted" : "Rejected"}</dd>
      <dt>Ending mode</dt>
      <dd>{observation.post_state.operating_mode}</dd>
      <dt>Mode reported by telemetry</dt>
      <dd>{observation.telemetry.operating_mode}</dd>
    </dl>
  );
}

export function ObservationDetails({
  observation, actions,
}: {
  observation: ObservationPresentation;
  actions?: ReactNode;
}) {
  return (
    <section className="observation-details" aria-labelledby="reconstructed-observation">
      <ResultOverview
        headingId="reconstructed-observation"
        context="Valid observation evidence"
        validEvidence
        title="Observation details"
        description={<>The observation format is valid. Use <strong>Verify observation</strong> to check these values against a scenario.</>}
        actions={actions}
      />
      <ObservationFields observation={observation} />
    </section>
  );
}

function VerifiedExecutionFields({
  record,
  nested = false,
}: {
  record: VerifiedExecutionPresentation;
  nested?: boolean;
}) {
  const Subheading = nested ? "h5" : "h3";
  const InvariantHeading = nested ? "h6" : "h4";

  return (
    <div className="verified-execution-fields">
      <div className="verified-execution-summary">
        <section className="execution-summary">
          <Subheading>Execution summary</Subheading>
          <dl className="execution-summary-fields">
            <dt>Execution ID</dt>
            <dd className="execution-id">{record.execution.execution_id}</dd>
            <dt>Execution time (UTC)</dt>
            <dd>{record.execution.executed_at}</dd>
            <dt>Scenario</dt>
            <dd>{record.execution.scenario_id}</dd>
          </dl>
        </section>

        <section className="result-observation">
          <Subheading>Observation details</Subheading>
          <ObservationFields observation={record.observation} />
        </section>
      </div>

      <Subheading className="invariant-results-heading">
        Verification checks
      </Subheading>
      <div className="invariant-results-wrapper">
        <ol className="invariant-results">
          {record.invariant_results.map((result, index) => (
            <li
              key={`${result.invariant_id}-${index}`}
              data-outcome={result.passed ? "PASS" : "FAIL"}
            >
              <div className="invariant-summary">
                <InvariantHeading className="invariant-title">
                  {Object.hasOwn(INVARIANT_TITLES, result.invariant_id)
                    ? INVARIANT_TITLES[result.invariant_id]
                    : "Verification check"}
                </InvariantHeading>
                <p className="invariant-id">
                  <code>{result.invariant_id}</code>
                </p>
              </div>
              <dl className="invariant-values">
                <div>
                  <dt>Expected</dt>
                  <dd>{formatInvariantValue(result.expected, result.invariant_id)}</dd>
                </div>
                <div>
                  <dt>Actual</dt>
                  <dd>{formatInvariantValue(result.actual, result.invariant_id)}</dd>
                </div>
                <div>
                  <dt>Result</dt>
                  <dd>
                    <OutcomeBadge
                      outcome={result.passed ? "PASS" : "FAIL"}
                      label="Verification check"
                    />
                  </dd>
                </div>
              </dl>
            </li>
          ))}
        </ol>
      </div>
    </div>
  );
}

function OutcomeBadge({
  outcome,
  label = "Verification outcome",
}: {
  outcome: PresentationOutcome;
  label?: string;
}) {
  return (
    <span
      className="outcome-badge"
      data-outcome={outcome}
    >
      <span className="visually-hidden">{label}: {outcome}</span>
      <StatusIcon status={outcome} />
      <span aria-hidden="true">{outcome}</span>
    </span>
  );
}

function ResultOverview({
  headingId, context, title, description, outcome, outcomeLabel, actions, validEvidence = false,
}: {
  headingId: string;
  context: string;
  title: string;
  description: ReactNode;
  outcome?: PresentationOutcome;
  outcomeLabel?: string;
  actions?: ReactNode;
  validEvidence?: boolean;
}) {
  return (
    <div className="result-overview">
      <div className="result-heading">
        <p className="result-context">{validEvidence && <StatusIcon status="VALID" />}{context}</p>
        <div className="result-title">
          <h2 id={headingId} tabIndex={-1}>{title}</h2>
          {outcome && <OutcomeBadge outcome={outcome} label={outcomeLabel} />}
        </div>
      </div>
      <p className="result-description">{description}</p>
      {actions && <div className="result-actions">{actions}</div>}
    </div>
  );
}

export function VerifiedExecutionDetails({
  record,
  headingId = "verified-execution",
  inspected = false,
  actions,
}: {
  record: VerifiedExecutionPresentation;
  headingId?: string;
  inspected?: boolean;
  actions?: ReactNode;
}) {
  return (
    <section className={inspected ? "inspected-execution-result" : undefined} aria-labelledby={headingId}>
      <ResultOverview
        headingId={headingId}
        context={inspected ? "Valid saved evidence" : "Verification result"}
        validEvidence={inspected}
        title="Verified execution"
        outcome={record.outcome}
        description={record.outcome === "PASS"
          ? "The recorded behaviour matches this execution's scenario."
          : "One or more checks failed. Compare the expected and actual values in those checks."}
        actions={actions}
      />
      <VerifiedExecutionFields record={record} />
    </section>
  );
}

export type SequenceView = {
  page: number;
  failuresOnly: boolean;
  expandedMembers: number[];
  expandedContinuity: number[];
};

export function VerifiedExecutionSequenceDetails({
  sequence, view, onViewChange, actions,
}: {
  sequence: VerifiedExecutionSequencePresentation;
  view: SequenceView;
  onViewChange: Dispatch<SetStateAction<SequenceView>>;
  actions?: ReactNode;
}) {
  const pageHeading = useRef<HTMLHeadingElement>(null);
  const focusRequested = useRef(false);

  const summary = useMemo(() => {
    const allMembers = sequence.records.map((_, index) => index);
    return {
      allMembers,
      failedMembers: sequence.records.filter(record => record.outcome === "FAIL").length,
      failedContinuity: sequence.continuity_results.filter(result => !result.passed).length,
      // Include both endpoints of a failed link, using positions rather than IDs.
      // IDs can repeat, and filtering must never create new continuity links.
      relevantMembers: allMembers.filter(index =>
        sequence.records[index].outcome === "FAIL" ||
        sequence.continuity_results[index]?.passed === false ||
        sequence.continuity_results[index - 1]?.passed === false),
    };
  }, [sequence]);
  const members = view.failuresOnly ? summary.relevantMembers : summary.allMembers;
  const pageCount = Math.max(1, Math.ceil(members.length / SEQUENCE_PAGE_SIZE));
  const page = Math.min(view.page, pageCount - 1);
  const start = page * SEQUENCE_PAGE_SIZE;
  const visibleMembers = members.slice(start, start + SEQUENCE_PAGE_SIZE);

  useLayoutEffect(() => {
    if (!focusRequested.current) return;
    focusRequested.current = false;
    const heading = pageHeading.current;
    heading?.focus({ preventScroll: true });
    // Let the browser finish the submit event and lay out the replacement page.
    // Scrolling sooner can leave the focused heading above the viewport.
    const frame = requestAnimationFrame(() => {
      if (document.activeElement === heading && document.hasFocus()) {
        heading?.scrollIntoView({ block: "start", behavior: "instant" });
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [view]);

  function changePage(nextPage: number) {
    focusRequested.current = true;
    onViewChange(current => ({ ...current, page: nextPage, expandedMembers: [], expandedContinuity: [] }));
  }

  function toggleDetails(kind: "expandedMembers" | "expandedContinuity", index: number) {
    // Use positions in the original sequence: IDs may repeat, and filtering
    // changes which records are visible without changing their identities.
    onViewChange(current => ({
      ...current,
      [kind]: current[kind].includes(index)
        ? current[kind].filter(position => position !== index)
        : [...current[kind], index],
    }));
  }

  return (
    <section className="sequence-result" aria-labelledby="verified-execution-sequence">
      <ResultOverview
        headingId="verified-execution-sequence"
        context="Valid saved evidence"
        validEvidence
        title="Verified execution sequence"
        outcome={sequence.outcome}
        outcomeLabel="Sequence outcome"
        description={<>
          {sequence.outcome === "PASS"
            ? "All execution and continuity checks passed."
            : "At least one record or continuity check failed."}{" "}
          Records stay in their original order.
        </>}
        actions={actions}
      />

      <h3 className="sequence-flow-heading" tabIndex={-1} ref={pageHeading}>
        Member records and continuity
      </h3>
      <p>
        Sequence totals: {sequence.records.length.toLocaleString("en-GB")} members. Failed members:{" "}
        {summary.failedMembers.toLocaleString("en-GB")}. Failed continuity checks:{" "}
        {summary.failedContinuity.toLocaleString("en-GB")}.
      </p>
      <label className="sequence-failure-filter">
        <input
          type="checkbox"
          checked={view.failuresOnly}
          onChange={event => {
            // Filtering updates the list without taking focus from the checkbox.
            focusRequested.current = false;
            onViewChange({ page: 0, failuresOnly: event.currentTarget.checked, expandedMembers: [], expandedContinuity: [] });
          }}
        />
        Show failures and related records
      </label>
      <p className="sequence-page-description">
        This filter shows failed records and both records in each failed continuity check.
        The record numbers and the links between them stay the same.
      </p>
      <p aria-live="polite" aria-atomic="true" className="sequence-page-status">
        {members.length === 0
          ? "No failed members or continuity checks."
          : `Showing ${view.failuresOnly ? "matching members" : "members"} ${start + 1}–${start + visibleMembers.length} of ${members.length.toLocaleString("en-GB")}.`}
      </p>
      {pageCount > 1 && <SequencePagination page={page} pageCount={pageCount} onChange={changePage} />}
      <ol
        className="sequence-flow"
        aria-label="Sequence member records and continuity checks"
        role="list"
      >
        {visibleMembers.map(index => {
          const record = sequence.records[index];
          const headingId = `sequence-member-${index}`;
          const continuityResult = sequence.continuity_results[index];
          const expanded = view.expandedMembers.includes(index);
          const detailsId = `sequence-member-details-${index}`;
          const scenarioLabel = SUPPORTED_SCENARIOS.find(
            scenario => scenario.value === record.execution.scenario_id,
          )?.label ?? record.execution.scenario_id;

          return (
            <li key={index}>
              <article
                className={`sequence-member${continuityResult ? " sequence-member-with-continuity" : ""}`}
                aria-labelledby={headingId}
                data-outcome={record.outcome}
              >
                <div className="sequence-member-heading">
                  <h4 id={headingId}>Member {index + 1}</h4>
                  <div className="sequence-summary-actions">
                    <OutcomeBadge outcome={record.outcome} />
                    <button type="button" className="secondary-action sequence-details-toggle"
                      aria-expanded={expanded} aria-controls={detailsId}
                      aria-label={`${expanded ? "Hide" : "Show"} details for member ${index + 1}`}
                      onClick={() => toggleDetails("expandedMembers", index)}>
                      {expanded ? "Hide" : "Show"} details
                    </button>
                  </div>
                </div>
                {!expanded && (
                  <dl className="sequence-member-identity">
                    <div><dt>Execution ID</dt><dd className="execution-id">{record.execution.execution_id}</dd></div>
                    <div><dt>Scenario</dt><dd>{scenarioLabel}</dd></div>
                  </dl>
                )}
                {/* Keep the container so aria-controls still identifies it while closed.
                    Create full details only when open, rather than hiding a large detail tree. */}
                <div id={detailsId} hidden={!expanded} className="sequence-member-details">
                  {expanded && <VerifiedExecutionFields record={record} nested />}
                </div>
              </article>
              {continuityResult !== undefined && (
                <ContinuityBoundaryDetails
                  result={continuityResult}
                  ordinal={index + 1}
                  expanded={view.expandedContinuity.includes(index)}
                  onToggle={() => toggleDetails("expandedContinuity", index)}
                />
              )}
            </li>
          );
        })}
      </ol>
      {pageCount > 1 && <SequencePagination page={page} pageCount={pageCount} onChange={changePage} />}
    </section>
  );
}

const SEQUENCE_PAGE_SIZE = 25;

function SequencePagination({ page, pageCount, onChange }: {
  page: number;
  pageCount: number;
  onChange: (page: number) => void;
}) {
  const pageId = useId();
  return (
    <nav className="sequence-pagination" aria-label="Sequence pages">
      <button type="button" className="secondary-action" disabled={page === 0} onClick={() => onChange(page - 1)}>
        Previous page
      </button>
      <form key={`${page}-${pageCount}`} onSubmit={event => {
        event.preventDefault();
        const nextPage = Number(new FormData(event.currentTarget).get("page")) - 1;
        if (Number.isInteger(nextPage) && nextPage >= 0 && nextPage < pageCount) onChange(nextPage);
      }}>
        <label htmlFor={pageId}>Page</label>
        <input id={pageId} name="page" type="number" min={1} max={pageCount} required defaultValue={page + 1} />
        <span>of {pageCount}</span>
        <button type="submit" className="secondary-action">Go to page</button>
      </form>
      <button type="button" className="secondary-action" disabled={page === pageCount - 1} onClick={() => onChange(page + 1)}>
        Next page
      </button>
    </nav>
  );
}

function ContinuityBoundaryDetails({
  result,
  ordinal,
  expanded,
  onToggle,
}: {
  result: VerifiedExecutionSequencePresentation["continuity_results"][number];
  ordinal: number;
  expanded: boolean;
  onToggle: () => void;
}) {
  const headingId = `continuity-boundary-${ordinal - 1}`;
  const detailsId = `continuity-details-${ordinal - 1}`;

  return (
    <article
      className="continuity-boundary"
      aria-labelledby={headingId}
      data-outcome={result.passed ? "PASS" : "FAIL"}
    >
      <div className="continuity-boundary-heading">
        <div>
          <h4 id={headingId}>Continuity check {ordinal}</h4>
          <p>Members {ordinal} → {ordinal + 1}</p>
        </div>
        <div className="sequence-summary-actions">
          <OutcomeBadge outcome={result.passed ? "PASS" : "FAIL"} label="Continuity outcome" />
          <button type="button" className="secondary-action sequence-details-toggle"
            aria-expanded={expanded} aria-controls={detailsId}
            aria-label={`${expanded ? "Hide" : "Show"} details for continuity check ${ordinal}, members ${ordinal} to ${ordinal + 1}`}
            onClick={onToggle}>
            {expanded ? "Hide" : "Show"} details
          </button>
        </div>
      </div>
      <div id={detailsId} hidden={!expanded}>
        {expanded && (
          <dl className="continuity-boundary-fields">
            <div>
              <dt>Connected executions</dt>
              <dd>
                <span className="visually-hidden">Previous execution ID: </span>
                <span className="execution-id">{result.previous_execution_id}</span>
                <span aria-hidden="true"> → </span>
                <span className="visually-hidden">Next execution ID: </span>
                <span className="execution-id">{result.next_execution_id}</span>
              </dd>
            </div>
            <div>
              <dt>Previous ending mode (expected)</dt>
              <dd>{result.expected_operating_mode}</dd>
            </div>
            <div>
              <dt>Next starting mode (observed)</dt>
              <dd>{result.observed_operating_mode}</dd>
            </div>
          </dl>
        )}
      </div>
    </article>
  );
}

function formatInvariantValue(value: boolean | string, invariantId: string): string {
  if (typeof value === "boolean") {
    if (invariantId === "acknowledgement_is_accepted" || invariantId === "acknowledgement_is_rejected") {
      return value ? "Accepted" : "Rejected";
    }
    return value ? "true" : "false";
  }
  return value;
}
