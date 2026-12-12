import { type KeyboardEvent, useId, useLayoutEffect, useRef, useState } from "react";

import type { Eclipse, Phase, Span } from "./api";
import { numberText, utcTimeForDay } from "./format";

export const ECLIPSE_PHASES: readonly [Phase, string][] = [
  ["before", "Before penumbra"], ["umbra", "Full shadow"], ["after", "After penumbra"],
];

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

export function EclipseComparison({ eclipses, day, channel, marginMs, showMoreDigits, onDigitsChange, onSelect }: {
  eclipses: readonly Eclipse[];
  day: Span;
  channel: string;
  marginMs: number;
  showMoreDigits: boolean;
  onDigitsChange: (enabled: boolean) => void;
  onSelect: (index: number) => void;
}) {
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

  if (!eclipses.length) return <p className="mars-note">No complete Mars penumbra interval is available for this window.</p>;
  return (
    <>
      <p className="mars-note mars-comparison-description" id={descriptionId}>
        Mean currents (A) and sample counts use the selected current channel.
        {" "}Coverage describes each window across all three channels.
        {" "}The before and after windows are {numberText(marginMs / 60_000)} minutes each.</p>
      {hasOverflow && <p id={hintId} className="mars-note mars-table-hint">Scroll sideways to see every column.</p>}
      <div ref={scrollRegion} className="mars-table-scroll" tabIndex={0} role="region"
        aria-label="Comparison across Mars eclipses"
        aria-describedby={descriptionId + (hasOverflow ? " " + hintId : "")} onKeyDown={scrollComparison}>
        <table className="mars-table">
          <thead><tr><th scope="col">Eclipse <small>Penumbra entry, UTC</small></th>
            {ECLIPSE_PHASES.map(([phase, label]) => <th key={phase} scope="col" data-phase={phase}>{label}</th>)}</tr></thead>
          <tbody>{eclipses.map((eclipse, index) => {
            const entry = utcTimeForDay(eclipse.penumbra_ms[0], day, "millisecond");
            return (
              <tr key={eclipse.penumbra_ms[0]}>
                <th scope="row"><button type="button" className="mars-text-button" onClick={() => onSelect(index)}
                  aria-label={"Investigate eclipse " + (index + 1) + " at " + entry + " UTC"}>
                  Eclipse {index + 1}<small>{entry.endsWith(".000") ? entry.slice(0, -4) : entry}</small>
                </button></th>
                {ECLIPSE_PHASES.map(([phase]) => {
                  const { channels, coverage, windows_ms: windows } = eclipse[phase];
                  const stats = channels[channel];
                  const mean = stats.mean_a;
                  const coverageLabel = windows.length ? COVERAGE_LABELS[coverage] : "No paired interval";
                  return (
                    <td key={phase} data-phase={phase}>
                      <strong>{mean === null ? "Unavailable" : (showMoreDigits ? String(mean) : numberText(mean)) + " A"}</strong>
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
