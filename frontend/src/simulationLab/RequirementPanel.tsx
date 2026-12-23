import { OutlineIcon, StatusIcon } from "../OutlineIcon";
import type { CompletedRun, RequirementResult, TelemetrySample } from "./contract";
import { ageS, formatRequirementText, formatS, formatW, formatWh, isFresh, timeLabel, totalLoadW } from "./format";

interface RequirementPanelProps {
  run: Pick<CompletedRun, "verdict" | "samples" | "checks">;
  headingId: string;
  selected: RequirementResult | null;
  onSelect: (check: RequirementResult) => void;
  onShowDelivery: (time: number) => void;
}

// Python decides every outcome; these sentences only explain what each outcome means.
const OUTCOME_MEANING: Record<RequirementResult["outcome"], string> = {
  PASS: "The telemetry meets this criterion.",
  FAIL: "The telemetry contradicts this criterion.",
  UNAVAILABLE: "Under the recorded rules, these readings neither confirm nor rule out a violation.",
};

const VERDICT_MEANING: Record<CompletedRun["verdict"], string> = {
  PASS: "Every requirement passed.",
  FAIL: "One failed requirement is enough for the run to fail.",
  INCONCLUSIVE: "No requirement failed, but at least one could not be decided from the telemetry.",
};

function describeDelivery(sample: TelemetrySample) {
  if (!isFresh(sample)) {
    return `Measured at ${timeLabel(sample.sampled_at_s)} · reported ${formatS(ageS(sample))} later`;
  }
  return (
    <>
      {sample.mode} · {formatWh(sample.battery_energy_j)} · solar {formatW(sample.solar_power_w)} ·{" "}
      load {formatW(totalLoadW(sample))}{" "}
      <span className="lab-reading-part">{`(payload ${formatW(sample.payload_power_w)})`}</span>
    </>
  );
}

export function RequirementPanel({ run, headingId, selected, onSelect, onShowDelivery }: RequirementPanelProps) {
  const supporting = (selected?.evidence_times_s ?? [])
    .map(time => run.samples.find(sample => sample.t_s === time))
    .filter(sample => sample !== undefined)
    .sort((first, second) => first.t_s - second.t_s);

  return (
    <section className="lab-requirements" aria-labelledby={headingId}>
      <h4 id={headingId} tabIndex={-1}>
        <OutlineIcon name="list-checks" className="lab-section-icon" />Verification requirements
      </h4>
      <p className="lab-muted lab-check-hint lab-verdict-summary">
        <strong className="lab-status" data-status={run.verdict}>
          <StatusIcon status={run.verdict} />{run.verdict}
        </strong>{" "}<span>{VERDICT_MEANING[run.verdict]}</span>
      </p>
      <ul className="lab-checks">
        {run.checks.map(check => (
          <li key={check.requirement_id}>
            <button type="button" className="lab-check" aria-pressed={selected === check} onClick={() => onSelect(check)}>
              <span><small>{check.requirement_id}</small><strong>{check.title}</strong></span>
              <span className="lab-status" data-status={check.outcome}>
                <StatusIcon status={check.outcome} />{check.outcome}
              </span>
            </button>
          </li>
        ))}
      </ul>
      {selected ? (
        <div className="lab-check-details" role="group" aria-label={`${selected.requirement_id} evidence`}>
          <h5 className="lab-check-heading">
            <strong>{selected.requirement_id} {selected.title}</strong>
            <span className="lab-status" data-status={selected.outcome}>
              <StatusIcon status={selected.outcome} />{selected.outcome}
            </span>
          </h5>
          <dl>
            <div><dt>Acceptance criterion</dt><dd>{formatRequirementText(selected.expected)}</dd></div>
            <div><dt>Observed</dt><dd>{formatRequirementText(selected.actual)}</dd></div>
            <div><dt>Outcome</dt><dd>{OUTCOME_MEANING[selected.outcome]}</dd></div>
          </dl>
          {supporting.length > 0 ? (
            <>
              <p className="lab-muted lab-check-hint">
                Selecting this check highlights its supporting records and moves replay to the earliest
                report time ({timeLabel(supporting[0].t_s)}).
              </p>
              <ul className="lab-sample-links" aria-label="Supporting telemetry records">
                {supporting.map(sample => (
                  <li key={sample.t_s}>
                    <button type="button" className="lab-marker-button" onClick={() => onShowDelivery(sample.t_s)}>
                      <OutlineIcon name="crosshair" className="lab-delivery-icon" />
                      Go to {timeLabel(sample.t_s)} ({formatS(sample.t_s)})
                    </button>
                    <span className="lab-muted">{describeDelivery(sample)}</span>
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <p className="lab-muted lab-check-hint">This check cites no individual telemetry records.</p>
          )}
        </div>
      ) : (
        <p className="lab-muted lab-check-hint">
          Select a requirement to see its criterion, observations and supporting records.
        </p>
      )}
    </section>
  );
}
