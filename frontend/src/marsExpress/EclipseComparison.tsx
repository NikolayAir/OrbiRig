import { type KeyboardEvent, useId, useLayoutEffect, useRef, useState } from "react";

import type { Eclipse, Phase } from "./api";
import { numberText, utcTime } from "./format";

export const ECLIPSE_PHASES: readonly [Phase, string][] = [
  ["before", "Before penumbra"], ["umbra", "Full shadow"], ["after", "After penumbra"],
];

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

export function EclipseComparison({ eclipses, channel, marginMs, fullPrecision, onPrecisionChange, onSelect }: {
  eclipses: readonly Eclipse[];
  channel: string;
  marginMs: number;
  fullPrecision: boolean;
  onPrecisionChange: (enabled: boolean) => void;
  onSelect: (index: number) => void;
}) {
  const descriptionId = useId();
  const hintId = useId();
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

  if (!eclipses.length) return <p className="mars-note">No complete eclipse interval is available for this window.</p>;
  return (
    <>
      <p className="mars-note mars-comparison-description" id={descriptionId}>Mean current in amperes (A).
        {" "}The before and after windows are {numberText(marginMs / 60_000)} minutes each.
        {" "}Coverage describes all three channels.</p>
      {hasOverflow && <p id={hintId} className="mars-note mars-table-hint">Scroll sideways to see every column.</p>}
      <div ref={scrollRegion} className="mars-table-scroll" tabIndex={0} role="region"
        aria-label="Comparison across Mars eclipses"
        aria-describedby={descriptionId + (hasOverflow ? " " + hintId : "")} onKeyDown={scrollComparison}>
        <table className="mars-table">
          <thead><tr><th scope="col">Eclipse <small>Penumbra entry, UTC</small></th>
            {ECLIPSE_PHASES.map(([phase, label]) => <th key={phase} scope="col" data-phase={phase}>{label}</th>)}</tr></thead>
          <tbody>{eclipses.map((eclipse, index) => {
            const entry = utcTime(eclipse.penumbra_ms[0], "millisecond");
            return (
              <tr key={eclipse.penumbra_ms[0]}>
                <th scope="row"><button type="button" className="mars-text-button" onClick={() => onSelect(index)}
                  aria-label={"Investigate eclipse " + (index + 1) + " at " + entry + " UTC"}>
                  Eclipse {index + 1}<small>{entry.endsWith(".000") ? entry.slice(0, -4) : entry}</small>
                </button></th>
                {ECLIPSE_PHASES.map(([phase]) => {
                  const { channels, coverage } = eclipse[phase];
                  const stats = channels[channel];
                  const mean = stats.mean_a;
                  return (
                    <td key={phase} data-phase={phase}>
                      <strong>{mean === null ? "Unavailable" : (fullPrecision ? String(mean) : numberText(mean)) + " A"}</strong>
                      <small>{numberText(stats.count)} {stats.count === 1 ? "sample" : "samples"}</small>
                      {coverage !== "observed" && <small className="mars-coverage-label">
                        {coverage === "partial" ? "Partial coverage" : "No coverage"}
                      </small>}
                    </td>
                  );
                })}
              </tr>
            );
          })}</tbody>
        </table>
      </div>
      <label className="mars-precision-control">
        <input type="checkbox" checked={fullPrecision} onChange={event => onPrecisionChange(event.currentTarget.checked)} />
        Show full precision
      </label>
    </>
  );
}
