import { type Ref, useId, useState } from "react";

import { OutlineIcon } from "../OutlineIcon";
import type { Investigation, RecordedEvent, Sample, Span } from "./api";
import { numberText, utcTimeForDay } from "./format";
import { SampleControl } from "./SampleControl";
import { inView, type MeasurementTrack, type SourceSelection } from "./timelineSelection";

const EMPTY_SELECTION = {
  current: "No current reading selected.",
  angle: "No solar-angle reading selected.",
  command: "No command entry near this time.",
  event: "No flight event near this time.",
};

const MEASUREMENT_GAP = {
  current: "This time is in a gap in the current readings.",
  angle: "This time is in a gap in the solar-angle readings.",
};

const RECORD_LABELS: Record<SourceSelection["kind"], string> = {
  time: "Selected time",
  current: "Current sample",
  angle: "Solar-angle sample",
  pointing: "Selected time",
  command: "Command entry",
  event: "Flight event",
};

const BROWSING_CONTEXT = {
  current: "Solar-angle sample selected. Previous and Next browse current samples.",
  angle: "Current sample selected. Previous and Next browse solar-angle samples.",
};

function RecordedTimestamp({ time }: { time: number }) {
  const iso = new Date(time).toISOString();
  return (
    <time dateTime={iso}>
      <span className="mars-time-part">{iso.slice(0, 10)}</span>{" "}
      <span className="mars-time-part">{iso.slice(11, 19)}<wbr />{iso.slice(19, 23)}</span>{" UTC"}
    </time>
  );
}

function matchedAngleReading(
  alignment: Investigation["results"]["coverage"]["alignment"][number] | undefined,
  limitMs: number,
) {
  if (!alignment) return "This current sample is outside the UTC day used for matching.";
  const [, angleTime, offset] = alignment;
  if (angleTime === null || offset === null) return "No solar-angle measurement within " + numberText(limitMs / 1000) + " s.";
  const signedOffset = (offset > 0 ? "+" : "") + numberText(offset / 1000, 3);
  const relation = offset === 0 ? "same time" : offset > 0 ? "after current sample" : "before current sample";
  return <><RecordedTimestamp time={angleTime} />{" · "}{signedOffset}&nbsp;s ({relation})</>;
}

function Readings({ document, selection, channelIndex }: {
  document: Investigation; selection: SourceSelection; channelIndex: number;
}) {
  const { snapshot, results: { coverage } } = document;
  const { time } = selection;
  const channel = snapshot.source.channels[channelIndex].id;
  const current = selection.kind === "current" ? snapshot.currents.find(([at]) => at === time) : undefined;
  const alignment = current && coverage.alignment.find(([at]) => at === time);
  const angleTime = selection.kind === "angle" ? time : alignment?.[1];
  const angle = angleTime == null ? undefined : snapshot.angles.find(([at]) => at === angleTime);
  const eclipse = document.results.eclipses.findIndex(item => inView(time, item.penumbra_ms));
  const inShadow = eclipse >= 0 && document.results.eclipses[eclipse].umbra_ms.some(span => inView(time, span));
  const pointing = snapshot.pointings.filter(([start, end]) => start <= time && time < end);
  return (
    <dl className="mars-summary">
      {current && <>
        <dt>{channel} measured current</dt>
        <dd className="mars-current-value">{current[channelIndex + 1] == null ? "Unavailable" : numberText(current[channelIndex + 1], 8) + " A"}</dd>
        <dt>Matched solar-angle sample</dt><dd>{matchedAngleReading(alignment, document.configuration.nearest_angle_ms)}</dd>
      </>}
      {angle && <>
        <dt>Solar aspect angles</dt>
        <dd>{["Panel", "X", "Y", "Z"].map((axis, index) => (
          <span className="mars-angle-value" key={axis}>{axis} {angle[index + 1] == null
            ? "unavailable" : numberText(angle[index + 1], 4) + "°"}</span>
        ))}</dd>
      </>}
      {eclipse >= 0 && <>
        <dt>Recorded eclipse interval</dt>
        <dd>Eclipse {eclipse + 1} · {inShadow ? "Full shadow" : "Penumbra interval"}</dd>
      </>}
      <dt>Pointing at selected time</dt>
      <dd>{pointing.length ? <ul>
        {pointing.map(([start, end, label, comms], index) => (
          <li key={index}>{label}{comms && " · communications flagged"} ·{" "}
            <RecordedTimestamp time={start} /> to <RecordedTimestamp time={end} />
          </li>
        ))}
      </ul> : "No covering interval"}</dd>
    </dl>
  );
}

function EventEntries({ heading, kind, rows, day, onSelect }: {
  heading: string; kind: "command" | "event"; rows: readonly RecordedEvent[]; day: Span;
  onSelect: (selection: SourceSelection) => void;
}) {
  return (
    <section>
      <h5>{heading}</h5>
      {rows.length ? <ul>{rows.map(([time, label], index) => (
        <li key={index}>
          <button type="button" className="mars-text-button" onClick={() => onSelect({ kind, time, label })}>
            {utcTimeForDay(time, day, "millisecond")} UTC · {label}
          </button>
        </li>
      ))}</ul> : <p>No entries in this view.</p>}
    </section>
  );
}

function OperationsList({ snapshot, domain, onSelect }: {
  snapshot: Investigation["snapshot"]; domain: Span; onSelect: (selection: SourceSelection) => void;
}) {
  const [open, setOpen] = useState(false);
  // Keep the full-day event buttons out of the DOM until the list is opened.
  const pointings = open ? snapshot.pointings.filter(([start, end]) => start < domain[1] && end > domain[0]) : [];
  return (
    <details onToggle={event => setOpen(event.currentTarget.open)}>
      <summary>Pointing, commands and flight events</summary>
      {open && <div className="mars-event-list">
        <section>
          <h5>Pointing intervals</h5>
          {pointings.length ? <ul>{pointings.map(([start, end, label], index) => (
              <li key={index}>
                <button type="button" className="mars-text-button" onClick={() => {
                  onSelect({ kind: "pointing", time: Math.max(start, domain[0]) });
                }}>
                  {label} · <RecordedTimestamp time={start} /> to <RecordedTimestamp time={end} />
                </button>
              </li>
          ))}</ul> : <p>No intervals in this view.</p>}
        </section>
        <EventEntries heading="Command entries" kind="command" day={snapshot.window_ms}
          rows={snapshot.commands.filter(([time]) => inView(time, domain))}
          onSelect={onSelect} />
        <EventEntries heading="Flight events" kind="event" day={snapshot.window_ms}
          rows={snapshot.events.filter(([time]) => inView(time, domain))}
          onSelect={onSelect} />
      </div>}
    </details>
  );
}

export function SourceObservations({
  document, domain, selection, channelIndex, currents, angles, preferredTrack, onTrackChange, headingId, headingRef, onSelect,
}: {
  document: Investigation;
  domain: Span;
  selection: SourceSelection | undefined;
  channelIndex: number;
  currents: readonly Sample[];
  angles: readonly Sample[];
  preferredTrack: MeasurementTrack;
  onTrackChange: (track: MeasurementTrack) => void;
  headingId: string;
  headingRef: Ref<HTMLHeadingElement>;
  onSelect: (selection: SourceSelection, reveal?: boolean) => void;
}) {
  const contextId = useId();
  const track = !currents.length ? "angle" : !angles.length ? "current" : preferredTrack;
  const samples = track === "current" ? currents : angles;
  const selectedKind = selection?.kind;
  const differentSample = (selectedKind === "current" || selectedKind === "angle") && selectedKind !== track;
  const descriptionId = samples.length > 0 && differentSample ? contextId : undefined;
  const sampleAtSelectedTime = selection && selection.kind !== track
    && samples.some(([time]) => time === selection.time);

  function chooseTrack(next: MeasurementTrack) {
    onTrackChange(next);
    const rows = next === "current" ? currents : angles;
    // Keep the cursor at the same time. Only select a sample if one exists there.
    if (selection && rows.some(([time]) => time === selection.time)) onSelect({ kind: next, time: selection.time });
  }

  return (
    <>
      {currents.length > 0 && angles.length > 0 && (
        <label className="mars-sample-series">Browse samples
          <select value={track} aria-describedby={descriptionId}
            onChange={event => chooseTrack(event.currentTarget.value === "angle" ? "angle" : "current")}>
            <option value="current">Current readings</option>
            <option value="angle">Solar angles</option>
          </select>
        </label>
      )}
      {samples.length > 0 && selection && <SampleControl samples={samples} track={track} time={selection.time}
        selected={selection.kind === track} descriptionId={descriptionId}
        onSelect={time => onSelect({ kind: track, time })} />}
      <section className="mars-observations" aria-labelledby={headingId}>
        <h4 id={headingId} ref={headingRef} tabIndex={-1} className="mars-icon-heading">
          <OutlineIcon name="crosshair" /> Source records
        </h4>
        {!selection && <p className="mars-note">No measurement samples in this view. The timeline and the operations list can show other records.</p>}
        {selection && <>
          <p className="mars-cursor-time" aria-live="polite" aria-atomic="true">
            <span className="mars-record-label">{RECORD_LABELS[selection.kind]}</span>
            <RecordedTimestamp time={selection.time} />
            {"label" in selection && <> · <code>{selection.label}</code></>}
            {selection.kind === "time" && <span className="mars-selection-note">
              {selection.inGap ? MEASUREMENT_GAP[selection.track] : EMPTY_SELECTION[selection.track]}
            </span>}
          </p>
          {descriptionId && <p className="mars-note" id={descriptionId}>{BROWSING_CONTEXT[track]}</p>}
          {!inView(selection.time, domain) && <p className="mars-note">This source record is outside the visible time range.</p>}
          {sampleAtSelectedTime && (
            <button type="button" className="mars-text-button" onClick={() => onSelect({ kind: track, time: selection.time }, true)}>
              Inspect {track === "current" ? "current" : "solar-angle"} sample at this time
            </button>
          )}
          <Readings document={document} selection={selection} channelIndex={channelIndex} />
        </>}
        <OperationsList snapshot={document.snapshot} domain={domain}
          onSelect={next => onSelect(next, true)} />
      </section>
    </>
  );
}
