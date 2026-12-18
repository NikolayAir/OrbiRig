import { OutlineIcon } from "../OutlineIcon";
import type { Consistency, Investigation } from "./api";
import { numberText, utcTimeForDay } from "./format";
import type { SourceSelection } from "./timelineSelection";

const CHECK_LABELS: Record<Consistency, string> = {
  consistent: "Consistent",
  inconsistent: "Inconsistent",
  insufficient: "Insufficient context",
};

const ISSUE_LABELS: Record<string, string> = {
  repeated_start: "Repeated start",
  unexpected_end: "Unexpected end",
  nonpositive_duration: "Phase duration is zero or negative",
  starting_boundary_missing: "Missing start marker",
  ending_boundary_missing: "Missing end marker",
  enclosing_penumbra_missing: "Incomplete penumbra context",
  umbra_outside_penumbra: "Umbra lies outside its penumbra",
};

export function DataCheckSummary({ results, headingId }: {
  results: Investigation["results"]; headingId: string;
}) {
  return (
    <div className="mars-check-summary">
      <nav aria-label="Recorded data check summary">
        <a href={"#" + headingId + "-eclipse"}>
          <span>Eclipse records <strong className="mars-status" data-status={results.eclipse_check.status}>
            {CHECK_LABELS[results.eclipse_check.status]}
          </strong></span>
        </a>
        <a href={"#" + headingId + "-angles"}>
          <span>Axis angles <strong className="mars-status" data-status={results.geometry.status}>
            {CHECK_LABELS[results.geometry.status]}
          </strong></span>
        </a>
      </nav>
      <p className="mars-note">Angle checks cover the UTC day. Eclipse checks use all retained event records.</p>
    </div>
  );
}

export function RecordedDataChecks({ document, headingId, onShowSource, onInspectEvent }: {
  document: Investigation;
  headingId: string;
  onShowSource: (target: SourceSelection, reveal: boolean) => void;
  onInspectEvent: (index: number) => void;
}) {
  const { snapshot, configuration, results: { geometry, coverage, eclipse_check: eclipseCheck } } = document;
  const supportingAngleTime = geometry.supported_at_ms;
  const axesOutOfRange = geometry.out_of_range_ms.length;
  const axesInconsistent = geometry.inconsistent_ms.length;
  const { panel_missing_ms: missingPanel, panel_out_of_range_ms: outOfRangePanel } = geometry;
  const dayGaps = coverage.current_gaps_ms.filter(
    ([start, end]) => start < snapshot.window_ms[1] && end > snapshot.window_ms[0],
  );
  const firstGap = dayGaps[0];
  return (
    <section className="mars-section" aria-labelledby={headingId}>
      <h4 id={headingId} className="mars-icon-heading"><OutlineIcon name="list-checks" /> Recorded data checks</h4>
      <div className="mars-checks">
        <div className="mars-phase">
          <h5 id={headingId + "-eclipse"} tabIndex={-1}>Eclipse event sequence</h5>
          <p className="mars-status" data-status={eclipseCheck.status}>{CHECK_LABELS[eclipseCheck.status]}</p>
          <p>{numberText(eclipseCheck.paired_phases)} paired phases in the retained event records.</p>
          {eclipseCheck.issues.length > 0 && <ul className="mars-check-issues">{eclipseCheck.issues.map((issue, index) => (
            <li key={index}>
              {ISSUE_LABELS[issue.code] ?? issue.code}
              <div className="mars-marker-links">{issue.marker_indices.map(marker => {
                const [time, label] = snapshot.events[marker];
                return (
                  <button type="button" className="mars-text-button" key={marker} onClick={() => onInspectEvent(marker)}>
                    Show <code>{label}</code> at {utcTimeForDay(time, snapshot.window_ms, "millisecond")} UTC
                  </button>
                );
              })}</div>
            </li>
          ))}</ul>}
        </div>
        <div className="mars-phase">
          <h5 id={headingId + "-angles"} tabIndex={-1}>Spacecraft-axis angles</h5>
          <p className="mars-status" data-status={geometry.status}>{CHECK_LABELS[geometry.status]}</p>
          <p>Observations checked for a geometrically consistent Sun direction · {numberText(geometry.evaluated)}</p>
          {geometry.missing_ms.length > 0 &&
            <p>Incomplete axis observations · {numberText(geometry.missing_ms.length)}</p>}
          {axesOutOfRange > 0 && <p>Axis observations with an angle outside 0–180° · {numberText(axesOutOfRange)}</p>}
          {axesInconsistent > 0 && <p>Axis observations that fail the geometry check · {numberText(axesInconsistent)}</p>}
          {supportingAngleTime !== null && <button type="button" className="mars-text-button"
            onClick={() => onShowSource({ kind: "angle", time: supportingAngleTime }, true)}>
            Show supporting axis angles
          </button>}
          {missingPanel.length > 0 && <p>
            Missing panel angles · {numberText(missingPanel.length)}{" "}
            <button type="button" className="mars-text-button"
              onClick={() => onShowSource({ kind: "angle", time: missingPanel[0] }, true)}>
              Show first missing panel angle
            </button>
          </p>}
          {outOfRangePanel.length > 0 && <p>
            Panel angles outside 0–180° · {numberText(outOfRangePanel.length)}{" "}
            <button type="button" className="mars-text-button"
              onClick={() => onShowSource({ kind: "angle", time: outOfRangePanel[0] }, true)}>
              Show first out-of-range panel angle
            </button>
          </p>}
        </div>
      </div>
      <p className="mars-note">{numberText(coverage.matched_current_rows)} of{" "}
        {numberText(coverage.day_current_rows)} current timestamps have an angle match within{" "}
        {configuration.nearest_angle_ms / 1000} s. {dayGaps.length} current {dayGaps.length === 1 ? "gap" : "gaps"} over{" "}
        {configuration.display_gap_after_ms / 1000} s in the day.</p>
      {firstGap && <button type="button" className="mars-text-button"
        onClick={() => onShowSource({ kind: "current", time: firstGap[1] }, true)}>
        Show the first current sample after the gap
      </button>}
    </section>
  );
}
