import { type MouseEvent, useId } from "react";

import { OutlineIcon } from "../OutlineIcon";
import type { ScenarioConfiguration, TelemetrySample } from "./contract";
import { NUMBER, formatSigned, isFresh, timeLabel } from "./format";

interface Segment {
  start: number;
  end: number;
  state: string;
  label: string;
}

interface StateTimelineProps {
  configuration: ScenarioConfiguration;
  samples: readonly TelemetrySample[];
  selectedTime: number;
  evidenceTimes: readonly number[];
  onSeek: (time: number) => void;
}

const NOT_OBSERVED = { state: "unobserved", label: "Not observed" };

// Each measured state applies until the next delivery. An interval that begins with a
// repeated measurement is not observed, so it is never filled with the earlier state.
function observedSegments(
  samples: readonly TelemetrySample[],
  classify: (sample: TelemetrySample) => { state: string; label: string },
) {
  const segments: Segment[] = [];
  samples.forEach((sample, index) => {
    const end = samples[index + 1]?.t_s ?? sample.t_s;
    if (end === sample.t_s) return;
    const { state, label } = isFresh(sample) ? classify(sample) : NOT_OBSERVED;
    const previous = segments[segments.length - 1];
    if (previous?.state === state && previous.label === label && previous.end === sample.t_s) previous.end = end;
    else segments.push({ start: sample.t_s, end, state, label });
  });
  return segments;
}

function illuminationSegments({ duration_s: durationS, eclipse_start_s: start, eclipse_end_s: end }: ScenarioConfiguration) {
  return [
    { start: 0, end: start, state: "sunlight", label: "Sunlight" },
    { start, end, state: "eclipse", label: "Eclipse" },
    { start: end, end: durationS, state: "sunlight", label: "Sunlight" },
  ].filter(segment => segment.end > segment.start);
}

function payloadState(watts: number) {
  if (watts === 0) return { state: "off", label: "Off" };
  if (watts < 0) return { state: "negative", label: `Reported ${formatSigned(watts, "W")}` };
  return { state: "on", label: `On (${NUMBER.format(watts)} W)` };
}

export function StateTimeline({ configuration, samples, selectedTime, evidenceTimes, onSeek }: StateTimelineProps) {
  const titleId = useId();
  const { duration_s: durationS, sample_period_s: intervalS } = configuration;
  const percent = (time: number) => `${time / durationS * 100}%`;
  const intervalPosition = (start: number, end: number) => ({ left: percent(start), width: percent(end - start) });
  const halfStep = intervalS / 2;
  const rows = [
    { name: "Illumination", icon: "sun", source: "scenario", segments: illuminationSegments(configuration) },
    {
      name: "Operating mode", icon: "shield", source: "observed",
      segments: observedSegments(samples, sample => ({ state: sample.mode.toLowerCase(), label: sample.mode })),
    },
    {
      name: "Payload", icon: "cpu", source: "observed",
      segments: observedSegments(samples, sample => payloadState(sample.payload_power_w)),
    },
  ] as const;

  function seekFromTrack(event: MouseEvent<HTMLDivElement>) {
    const track = event.currentTarget;
    if (!track.clientWidth) return;
    const x = event.clientX - track.getBoundingClientRect().left - track.clientLeft;
    const fraction = Math.max(0, Math.min(1, x / track.clientWidth));
    onSeek(Math.round(fraction * durationS / intervalS) * intervalS);
  }

  return (
    <figure className="lab-chart lab-state-timeline" aria-labelledby={titleId}>
      <figcaption className="lab-chart-caption">
        <h4 id={titleId}><OutlineIcon name="layers" className="lab-section-icon" />State timeline</h4>
        <p className="lab-muted">
          Illumination follows the scenario. Mode and payload come from fresh measurements, and each applies until
          the next delivery.
        </p>
      </figcaption>
      <div className="lab-state-rows">
        {rows.map(row => (
          <div className="lab-state-row" key={row.name}>
            <span className="lab-state-label">
              <OutlineIcon name={row.icon} className="lab-state-icon" />{row.name}
            </span>
            <p className="visually-hidden">
              {row.name} ({row.source}):{" "}
              {row.segments.map(segment => `${segment.label} ${timeLabel(segment.start)}–${timeLabel(segment.end)}`)
                .join(", ")}.
            </p>
            <div className="lab-state-track" aria-hidden="true" onClick={seekFromTrack}>
              {row.segments.map(segment => (
                <span key={segment.start} className="lab-state-segment" data-state={segment.state}
                  title={`${segment.label}, ${timeLabel(segment.start)}–${timeLabel(segment.end)}`}
                  style={intervalPosition(segment.start, segment.end)}>
                  {(segment.end - segment.start) / durationS >= 0.08 && <span>{segment.label}</span>}
                </span>
              ))}
              {evidenceTimes.map(time => (
                <span key={time} className="lab-state-evidence"
                  style={intervalPosition(Math.max(0, time - halfStep), Math.min(durationS, time + halfStep))} />
              ))}
              <span className="lab-state-cursor" style={{ left: percent(selectedTime) }} />
            </div>
          </div>
        ))}
        <div className="lab-state-axis" aria-hidden="true">
          {[0, durationS / 2, durationS].map(time => <span key={time}>{timeLabel(time)}</span>)}
        </div>
      </div>
    </figure>
  );
}
