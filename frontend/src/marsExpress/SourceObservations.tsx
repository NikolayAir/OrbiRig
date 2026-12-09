import { type Ref, useId, useState } from "react";

import type { Investigation, RecordedEvent, Sample, Span } from "./api";
import { numberText, utcTimestamp, utcTime } from "./format";

export type SourceSelection =
  | { kind: "current" | "angle" | "pointing" | "time"; time: number }
  | { kind: "command" | "event"; time: number; label: string };

export function inView(time: number, [start, end]: Span) {
  return start <= time && time < end;
}

function RecordedTimestamp({ time }: { time: number }) {
  const iso = new Date(time).toISOString();
  return (
    <time dateTime={iso}>
      <span className="mars-time-part">{iso.slice(0, 10)}</span>{" "}
      <span className="mars-time-part">{iso.slice(11, 19)}<wbr />{iso.slice(19, 23)}</span>{" UTC"}
    </time>
  );
}

function nearestAngleReading(alignment: Investigation["results"]["coverage"]["alignment"][number] | undefined) {
  if (!alignment) return "Outside the UTC day used for alignment";
  const [, angleTime, offset] = alignment;
  if (angleTime === null || offset === null) return "No match in the retained alignment window";
  const signedOffset = (offset >= 0 ? "+" : "") + numberText(offset / 1000, 3);
  return <><RecordedTimestamp time={angleTime} />{" (" + signedOffset + " s relative to current)"}</>;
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
  const pointing = snapshot.pointings.filter(([start, end]) => start <= time && time < end);
  return (
    <dl className="mars-summary">
      {current && <>
        <dt>{channel} measured current</dt>
        <dd>{current[channelIndex + 1] == null ? "Unavailable" : numberText(current[channelIndex + 1], 8) + " A"}</dd>
        <dt>Nearest angle sample</dt><dd>{nearestAngleReading(alignment)}</dd>
      </>}
      {angle && <>
        <dt>Solar aspect angles</dt>
        <dd>{["Panel", "X", "Y", "Z"].map((axis, index) => (
          <span className="mars-angle-value" key={axis}>{axis} {angle[index + 1] == null
            ? "unavailable" : numberText(angle[index + 1], 4) + "°"}</span>
        ))}</dd>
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

function EventEntries({ heading, kind, rows, onSelect }: {
  heading: string; kind: "command" | "event"; rows: readonly RecordedEvent[];
  onSelect: (selection: SourceSelection) => void;
}) {
  return (
    <section>
      <h5>{heading}</h5>
      {rows.length ? <ul>{rows.map(([time, label], index) => (
        <li key={index}>
          <button type="button" className="mars-text-button" onClick={() => onSelect({ kind, time, label })}>
            {utcTime(time, "millisecond")} UTC · {label}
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
        <EventEntries heading="Command entries" kind="command" rows={snapshot.commands.filter(([time]) => inView(time, domain))}
          onSelect={onSelect} />
        <EventEntries heading="Flight events" kind="event" rows={snapshot.events.filter(([time]) => inView(time, domain))}
          onSelect={onSelect} />
      </div>}
    </details>
  );
}

export function SourceObservations({ document, domain, selection, channelIndex, currents, headingRef, onSelect }: {
  document: Investigation;
  domain: Span;
  selection: SourceSelection | undefined;
  channelIndex: number;
  currents: readonly Sample[];
  headingRef: Ref<HTMLHeadingElement>;
  onSelect: (selection: SourceSelection, reveal?: boolean) => void;
}) {
  const headingId = useId();
  const currentIndex = selection?.kind === "current" ? currents.findIndex(([time]) => time === selection.time) : -1;
  return (
    <>
      {currents.length > 0 && (
        <label className="mars-scrubber">Current sample
          <input type="range" min={currentIndex < 0 ? -1 : 0} max={currents.length - 1} value={currentIndex}
            aria-valuetext={currentIndex >= 0 ? utcTimestamp(currents[currentIndex][0]) : "Select a current observation"}
            onChange={event => onSelect({ kind: "current", time: currents[Number(event.currentTarget.value)][0] })} />
        </label>
      )}
      <section className="mars-observations" aria-labelledby={headingId}>
        <h4 id={headingId} ref={headingRef} tabIndex={-1}>Source records</h4>
        {!selection && <p className="mars-note">No current samples in this view. The timeline and the operations list can show other records.</p>}
        {selection && <>
          <p className="mars-cursor-time">
            <RecordedTimestamp time={selection.time} />
            {"label" in selection && <> · <code>{selection.label}</code></>}
          </p>
          {!inView(selection.time, domain) && <p className="mars-note">This source record is outside the visible time range.</p>}
          <Readings document={document} selection={selection} channelIndex={channelIndex} />
        </>}
        <OperationsList snapshot={document.snapshot} domain={domain}
          onSelect={next => onSelect(next, true)} />
      </section>
    </>
  );
}
