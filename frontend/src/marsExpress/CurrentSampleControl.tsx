import { useId } from "react";

import type { Sample } from "./api";
import { numberText, utcTimestamp } from "./format";

export function CurrentSampleControl({ currents, time, currentSelected, onSelect }: {
  currents: readonly Sample[];
  time: number;
  currentSelected: boolean;
  onSelect: (time: number) => void;
}) {
  const sliderId = useId();
  const atOrAfter = currents.findIndex(([recordedAt]) => recordedAt >= time);
  const position = atOrAfter === -1 ? currents.length : atOrAfter;
  const atCurrent = currents[position]?.[0] === time;
  const isSelectedSample = currentSelected && atCurrent;
  const previous = position - 1;
  const next = atCurrent ? position + 1 : position;

  function select(index: number) {
    const sample = currents[index];
    if (sample) onSelect(sample[0]);
  }

  return (
    <div className="mars-scrubber" role="group" aria-label="Current sample controls">
      <div className="mars-scrubber-range">
        <label htmlFor={sliderId}>Current sample</label>
        <input id={sliderId} type="range" min={0} max={currents.length - (atCurrent ? 1 : 0)} value={position}
          aria-valuetext={isSelectedSample ? utcTimestamp(time) : "Selected time " + utcTimestamp(time)}
          onChange={event => {
            const index = event.currentTarget.valueAsNumber;
            // A time between readings occupies its own slot so an arrow key
            // can select the closest reading on either side in one step.
            if (atCurrent || index < position) select(index);
            else if (index > position) select(index - 1);
          }} />
      </div>
      <div className="mars-sample-steps">
        <button type="button" className="secondary-action" aria-label="Previous current sample"
          aria-disabled={previous < 0} onClick={() => select(previous)}>
          <span aria-hidden="true">←</span> Previous
        </button>
        <button type="button" className="secondary-action" aria-label="Next current sample"
          aria-disabled={next >= currents.length} onClick={() => select(next)}>
          Next <span aria-hidden="true">→</span>
        </button>
      </div>
      <p className="mars-sample-position">{isSelectedSample ? numberText(position + 1) + " of " + numberText(currents.length)
        : numberText(currents.length) + " samples in this view"}</p>
    </div>
  );
}
