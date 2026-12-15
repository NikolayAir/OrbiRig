import { type KeyboardEvent, useId, useLayoutEffect, useRef, useState } from "react";

import type { Eclipse, Phase, Span } from "./api";
import { numberText, utcTimeForDay } from "./format";
import { valueFraction } from "./timelineAxes";

export const ECLIPSE_PHASES: readonly [Phase, string][] = [
  ["before", "Before penumbra"], ["umbra", "Full shadow"], ["after", "After penumbra"],
];

function currentText(value: number) {
  return Math.abs(value) >= 10_000 ? value.toExponential(3) : numberText(value);
}

const COVERAGE_LABELS = { observed: null, partial: "Partial coverage", unavailable: "No coverage" };

function scrollComparison(event: KeyboardEvent<HTMLDivElement>) {
  const { currentTarget, target, key } = event;
  if (target !== currentTarget || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  if (key !== "ArrowLeft" && key !== "ArrowRight") return;
  if (currentTarget.scrollWidth <= currentTarget.clientWidth) return;

  // Some browsers leave a focused scroll region in place on an arrow press.
  event.preventDefault();
  const direction = key === "ArrowLeft" ? -1 : 1;
  currentTarget.scrollLeft += direction * currentTarget.clientWidth / 3;
}

export function EclipseComparison({ eclipses, day, channel, marginMs, currentBounds, showMoreDigits, onDigitsChange, onSelect }: {
  eclipses: readonly Eclipse[];
  day: Span;
  channel: string;
  marginMs: number;
  currentBounds: Span;
  showMoreDigits: boolean;
  onDigitsChange: (enabled: boolean) => void;
  onSelect: (index: number) => void;
}) {
  const duration = numberText(marginMs / 60_000) + " min";
  const labels = { before: ["Before entry", duration], umbra: ["Full shadow", "Umbra"], after: ["After exit", duration] };
  const fraction = valueFraction(currentBounds);
  const zero = fraction(0);
  const descriptionId = useId();
  const hintId = useId();
  const digitsNoteId = useId();
  const scrollRegion = useRef<HTMLDivElement>(null);
  const [hasOverflow, setHasOverflow] = useState(false);

  useLayoutEffect(() => {
    const region = scrollRegion.current;
    const table = region?.firstElementChild;
    if (!region || !table) return;
    const updateHint = () => setHasOverflow(region.scrollWidth > region.clientWidth);
    updateHint();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(updateHint);
    observer.observe(region);
    observer.observe(table);
    return () => observer.disconnect();
  }, []);

  return (
    <>
      <p className="mars-note mars-comparison-description">
        Select an eclipse to inspect its measurements and recorded operations.
      </p>
      {hasOverflow && <p id={hintId} className="mars-note mars-table-hint">Scroll sideways to read all values.</p>}
      <div ref={scrollRegion} className="mars-table-scroll" tabIndex={0} role="region"
        aria-label="Comparison across Mars eclipses"
        aria-describedby={descriptionId + (hasOverflow ? " " + hintId : "")} onKeyDown={scrollComparison}>
        {/* Explicit table roles preserve the header associations when narrow rows stack. */}
        <table className="mars-table" role="table">
          <caption className="mars-table-caption">
            <strong>Mean current · {channel}</strong>{" "}
            <small>Entry and exit refer to penumbra.</small>
          </caption>
          <thead role="rowgroup"><tr role="row">
            <th role="columnheader" scope="col">Eclipse <small>Entry, UTC</small></th>
            {ECLIPSE_PHASES.map(([phase]) => (
              <th role="columnheader" scope="col" data-phase={phase} key={phase}>
                {labels[phase][0]} <small>{labels[phase][1]}</small>
              </th>
            ))}
          </tr></thead>
          <tbody role="rowgroup">{eclipses.map((eclipse, index) => {
            const entry = utcTimeForDay(eclipse.penumbra_ms[0], day, "millisecond");
            return (
              <tr key={eclipse.penumbra_ms[0]} role="row">
                <th role="rowheader" scope="row"><button type="button" className="mars-text-button" onClick={() => onSelect(index)}
                  aria-label={"Investigate eclipse " + (index + 1) + " at " + entry + " UTC"}>
                  Eclipse {index + 1}
                  <small>{entry.endsWith(".000") ? entry.slice(0, -4) : entry}<span className="mars-row-label"> UTC</span></small>
                </button></th>
                {ECLIPSE_PHASES.map(([phase]) => {
                  const [label, detail] = labels[phase];
                  const { channels, coverage, windows_ms: windows } = eclipse[phase];
                  const stats = channels[channel];
                  const mean = stats.mean_a;
                  const position = mean === null ? null : fraction(mean);
                  const coverageLabel = windows.length ? COVERAGE_LABELS[coverage] : "No paired interval";
                  return (
                    <td key={phase} role="cell" data-phase={phase}>
                      <span className="mars-row-label" aria-hidden="true">
                        {label} <span>{detail}</span>
                      </span>
                      <strong>{mean === null ? "Unavailable" : (showMoreDigits ? String(mean) : currentText(mean)) + " A"}</strong>
                      {position !== null && <span className="mars-mean-scale" aria-hidden="true">
                        <span style={{ left: Math.min(zero, position) * 100 + "%", width: Math.abs(position - zero) * 100 + "%" }} />
                        {zero > 0 && <span className="mars-mean-zero" style={{ left: zero * 100 + "%" }} />}
                      </span>}
                      <small>{numberText(stats.count)} {stats.count === 1 ? "sample" : "samples"}</small>
                      {coverageLabel && <small className="mars-coverage-label">{coverageLabel}</small>}
                    </td>
                  );
                })}
              </tr>
            );
          })}</tbody>
        </table>
      </div>
      <p className="mars-note mars-comparison-key" id={descriptionId}>
        Bars share the current plot’s scale ({currentText(currentBounds[0])} to {currentText(currentBounds[1])} A).
        {" "}Means and counts use the selected channel.
        {" "}Coverage spans all three channels in each window.
      </p>
      <label className="mars-digits-control">
        <input type="checkbox" checked={showMoreDigits} aria-describedby={showMoreDigits ? digitsNoteId : undefined}
          onChange={event => onDigitsChange(event.currentTarget.checked)} />
        Show more digits
      </label>
      {showMoreDigits && <p className="mars-note" id={digitsNoteId}>
        Extra digits show the calculated mean. Measurement accuracy depends on the source readings.
      </p>}
    </>
  );
}
