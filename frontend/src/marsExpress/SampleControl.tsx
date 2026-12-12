import { useId } from "react";

import type { Sample } from "./api";
import { numberText, utcTimestamp } from "./format";
import type { MeasurementTrack } from "./timelineSelection";

export function SampleControl({ samples, track, time, selected, descriptionId, onSelect }: {
  samples: readonly Sample[];
  track: MeasurementTrack;
  time: number;
  selected: boolean;
  descriptionId?: string;
  onSelect: (time: number) => void;
}) {
  const sliderId = useId();
  const series = track === "current" ? "current" : "solar-angle";
  const label = track === "current" ? "Current sample" : "Solar-angle sample";
  const atOrAfter = samples.findIndex(([recordedAt]) => recordedAt >= time);
  const position = atOrAfter === -1 ? samples.length : atOrAfter;
  const atSample = samples[position]?.[0] === time;
  const isSelectedSample = selected && atSample;
  const previous = position - 1;
  const next = atSample ? position + 1 : position;

  function select(index: number) {
    const sample = samples[index];
    if (sample) onSelect(sample[0]);
  }

  return (
    <div className="mars-scrubber" role="group" aria-label={label + " controls"}>
      <div className="mars-scrubber-range">
        <label htmlFor={sliderId}>{label}</label>
        <input id={sliderId} type="range" min={0} max={samples.length - (atSample ? 1 : 0)} value={position}
          aria-describedby={descriptionId}
          aria-valuetext={isSelectedSample ? utcTimestamp(time) : "Selected time " + utcTimestamp(time)}
          onChange={event => {
            const index = event.currentTarget.valueAsNumber;
            // A time between readings occupies its own slot so an arrow key
            // can select the closest reading on either side in one step.
            if (atSample || index < position) select(index);
            else if (index > position) select(index - 1);
          }} />
      </div>
      <div className="mars-sample-steps">
        <button type="button" className="secondary-action" aria-label={"Previous " + series + " sample"}
          aria-disabled={previous < 0} onClick={() => select(previous)}>
          <span aria-hidden="true">←</span> Previous
        </button>
        <button type="button" className="secondary-action" aria-label={"Next " + series + " sample"}
          aria-disabled={next >= samples.length} onClick={() => select(next)}>
          Next <span aria-hidden="true">→</span>
        </button>
      </div>
      <p className="mars-sample-position">{isSelectedSample ? numberText(position + 1) + " of " + numberText(samples.length)
        : numberText(samples.length) + (samples.length === 1 ? " sample in this view" : " samples in this view")}</p>
    </div>
  );
}
