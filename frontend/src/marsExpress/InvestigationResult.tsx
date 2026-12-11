import { type KeyboardEvent, useId, useLayoutEffect, useMemo, useRef, useState } from "react";

import { DocLink } from "../DocLink";
import { focusAndScrollToResult } from "../feedbackScroll";
import type { Eclipse, Investigation, Phase, Span } from "./api";
import { numberText, utcTime } from "./format";
import { DataCheckSummary, RecordedDataChecks } from "./RecordedDataChecks";
import { inView, SourceObservations, type SourceSelection } from "./SourceObservations";
import { TelemetryPlots, type TimelineTrack } from "./TelemetryPlots";

const PHASES: readonly [Phase, string][] = [
  ["before", "Before penumbra"], ["umbra", "Full shadow"], ["after", "After penumbra"],
];

function dateLabel(start: number) {
  return new Intl.DateTimeFormat("en-GB", { dateStyle: "long", timeZone: "UTC" }).format(start);
}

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

function Comparison({ eclipses, channel, select }: {
  eclipses: readonly Eclipse[]; channel: string; select: (index: number) => void;
}) {
  const hintId = useId();
  const scrollRegion = useRef<HTMLDivElement>(null);
  const [hasOverflow, setHasOverflow] = useState(false);
  const hasEclipses = eclipses.length > 0;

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
  }, [hasEclipses]);

  if (!hasEclipses) return <p className="mars-note">No complete eclipse interval is available for this window.</p>;
  return (
    <>
      {hasOverflow && <p id={hintId} className="mars-note mars-table-hint">Scroll sideways to see every column.</p>}
      <div ref={scrollRegion} className="mars-table-scroll" tabIndex={0} role="region"
        aria-label="Comparison across Mars eclipses" aria-describedby={hasOverflow ? hintId : undefined}
        onKeyDown={scrollComparison}>
        <table className="mars-table">
          <thead><tr><th scope="col">Penumbra entry, UTC</th>
            {PHASES.map(([phase, label]) => <th key={phase} scope="col">{label}</th>)}</tr></thead>
          <tbody>{eclipses.map((eclipse, index) => (
            <tr key={eclipse.penumbra_ms[0]}>
              <th scope="row"><button type="button" className="mars-text-button" onClick={() => select(index)}
                aria-label={"Investigate eclipse " + (index + 1) + " at " + utcTime(eclipse.penumbra_ms[0])}>
                {utcTime(eclipse.penumbra_ms[0])}</button></th>
              {PHASES.map(([phase]) => {
                const stats = eclipse[phase].channels[channel];
                return <td key={phase}>{stats.mean_a === null ? "Unavailable" : numberText(stats.mean_a) + " A"}
                  <small>{stats.count} samples{eclipse[phase].coverage === "partial" ? " · partial" : ""}</small></td>;
              })}
            </tr>
          ))}</tbody>
        </table>
      </div>
      <p className="mars-note">Means use the recorded samples. The before and after windows are ten minutes each.
        {" "}Coverage includes all three current channels.</p>
    </>
  );
}

function PhaseDetails({ eclipse, channel }: { eclipse: Eclipse; channel: string }) {
  const headingPrefix = useId();
  return (
    <div className="mars-phases">
      {PHASES.map(([phase, title]) => {
        const { coverage, channels, windows_ms: windows } = eclipse[phase];
        const stats = channels[channel];
        return (
          <section key={phase} className="mars-phase" aria-labelledby={headingPrefix + phase}>
            <h5 id={headingPrefix + phase}>{title}</h5>
            {windows.length > 0 && (
              <ul className="mars-phase-windows" role="list">
                {windows.map(([start, end]) => (
                  <li key={start}><small>{utcTime(start)}–{utcTime(end)} UTC</small></li>
                ))}
              </ul>
            )}
            <p><strong>{stats.count} samples</strong>{coverage === "partial" && " · partial coverage"}</p>
            {stats.count > 0 ? <dl className="mars-summary">
              <dt>Mean</dt><dd>{numberText(stats.mean_a)} A</dd>
              <dt>Median</dt><dd>{numberText(stats.median_a)} A</dd>
              <dt>Minimum</dt><dd>{numberText(stats.min_a)} A</dd>
              <dt>Maximum</dt><dd>{numberText(stats.max_a)} A</dd>
            </dl> : <p className="mars-note">Statistics unavailable</p>}
          </section>
        );
      })}
    </div>
  );
}

function durationText(minutes: number) {
  const milliseconds = Math.round(minutes * 60_000);
  if (!Number.isSafeInteger(milliseconds) || minutes < 0) return minutes + " min";
  return Math.floor(milliseconds / 60_000) + " min " + numberText(milliseconds % 60_000 / 1000, 3) + " s";
}

function eclipseDurationNote(daily: Investigation["results"]["daily_eclipse_context"]) {
  const { ltdata_minutes: minutes, evtf_mars_penumbra_ms_in_day: penumbra } = daily;
  const ltdata = minutes === null ? "No LTDATA eclipse duration is available for this day."
    : "LTDATA reports a daily eclipse duration of " + durationText(minutes) + ".";
  const evtf = penumbra === 0 ? "No complete Mars penumbra interval is available in EVTF for this day."
    : "Complete Mars penumbra intervals in EVTF total " + durationText(penumbra / 60_000) + " within the UTC day.";
  return ltdata + " " + evtf;
}

function SourceDetails({ document }: { document: Investigation }) {
  const { snapshot, snapshot_sha256: checksum, matches_bundled_snapshot: matches } = document;
  const { source } = snapshot;
  const { daily_eclipse_context: daily } = document.results;
  return (
    <details className="mars-provenance">
      <summary>Source and licence</summary>
      <p>{source.attribution}. {source.changes}</p>
      <dl className="mars-summary">
        <dt>Snapshot SHA-256</dt><dd><code>{checksum}</code></dd>
        <dt>Snapshot identity</dt><dd>{matches ? "Matches the bundled snapshot" : "Differs from the bundled snapshot"}</dd>
        <dt>Archive</dt><dd>{source.archive.name}</dd>
        <dt>Publisher MD5</dt><dd><code>{source.archive.publisher_md5}</code></dd>
        <dt>Archive SHA-256</dt><dd><code>{source.archive.sha256}</code></dd>
      </dl>
      <ul className="mars-files">{Object.values(source.members).map(file => <li key={file}><code>{file}</code></li>)}</ul>
      <p className="mars-note">{eclipseDurationNote(daily)}</p>
    </details>
  );
}

function CaseHeader({ document, channelIndex, onChannelChange }: {
  document: Investigation; channelIndex: number; onChannelChange: (index: number) => void;
}) {
  const { snapshot } = document;
  const channelId = useId();
  return (
    <>
      <div className="mars-case-header">
        <div>
          <h3>{dateLabel(snapshot.window_ms[0])} UTC</h3>
          <p><DocLink href={"https://doi.org/" + snapshot.source.doi}>{snapshot.source.dataset}</DocLink>
            {" · Version " + snapshot.source.version} · <DocLink href={snapshot.source.licence}>CC BY 4.0</DocLink></p>
        </div>
        <div className="mars-channel">
          <label htmlFor={channelId}>Thermal current channel</label>
          <select id={channelId} aria-describedby={channelId + "-unit"} value={channelIndex}
            onChange={event => onChannelChange(Number(event.currentTarget.value))}>
            {snapshot.source.channels.map(({ id }, index) => (
              <option key={id} value={index}>{id}</option>
            ))}
          </select>
          <small id={channelId + "-unit"}>{snapshot.source.channels[channelIndex].group} · amperes (A)</small>
        </div>
      </div>
      {!document.matches_bundled_snapshot && <p className="mars-snapshot-notice">
        These observations differ from the bundled ESA excerpt. OrbiRig recalculated the results from them
        but cannot confirm where they came from.</p>}
    </>
  );
}

function viewDomain(eclipse: Eclipse | undefined, document: Investigation): Span {
  if (!eclipse) return document.snapshot.window_ms;
  const margin = document.configuration.before_and_after_ms;
  return [eclipse.penumbra_ms[0] - margin, eclipse.penumbra_ms[1] + margin];
}

function nearestRow<Row extends readonly [number, ...unknown[]]>(rows: readonly Row[], time: number, domain: Span) {
  let nearest: Row | undefined;
  for (const row of rows) {
    if (!inView(row[0], domain)) continue;
    if (!nearest || Math.abs(row[0] - time) < Math.abs(nearest[0] - time)) nearest = row;
  }
  return nearest;
}

export function InvestigationResult({ document }: { document: Investigation }) {
  const { snapshot, results: { eclipses } } = document;
  const [eclipseIndex, setEclipseIndex] = useState<number | null>(null);
  const [channelIndex, setChannelIndex] = useState(0);
  const [picked, setPicked] = useState<SourceSelection | null>(null);
  const checksHeadingId = useId();
  const statisticsHeadingId = useId();
  const observationsStart = useRef<HTMLDivElement>(null);
  const observationsHeading = useRef<HTMLHeadingElement>(null);
  const revealNextRecord = useRef(false);
  const viewControls = useRef<HTMLDivElement>(null);
  const eclipse = eclipseIndex === null ? undefined : eclipses[eclipseIndex];
  const channel = snapshot.source.channels[channelIndex].id;
  const domain = useMemo(() => viewDomain(eclipse, document), [eclipse, document]);
  const currents = useMemo(() => snapshot.currents.filter(([time]) => inView(time, domain)), [domain, snapshot.currents]);
  const selection = picked ?? (currents[0] && { kind: "current" as const, time: currents[0][0] });

  useLayoutEffect(() => {
    if (!revealNextRecord.current) return;
    revealNextRecord.current = false;
    const heading = observationsHeading.current;
    if (!heading) return;
    const start = observationsStart.current;
    const recordBottom = start?.querySelector(".mars-cursor-time")?.getBoundingClientRect().bottom;
    let target: HTMLElement = heading;
    if (start && recordBottom !== undefined) {
      // Prioritise the step buttons when the full controls and record exceed the available height.
      const steps = start.querySelector<HTMLElement>(".mars-sample-steps");
      target = [start, steps].find(candidate => {
        if (!candidate) return false;
        const margin = parseFloat(getComputedStyle(candidate).scrollMarginBlockStart) || 0;
        const height = recordBottom - candidate.getBoundingClientRect().top + margin;
        // Leave a pixel for browsers that round the scroll position.
        return Math.ceil(height) < window.innerHeight;
      }) ?? heading;
    }
    focusAndScrollToResult(target, heading, { smooth: false });
  }, [picked]);

  function showEclipse(index: number | null) {
    setEclipseIndex(index);
    const selected = index === null ? undefined : eclipses[index];
    const range = viewDomain(selected, document);
    const interval = selected?.umbra_ms[0] ?? selected?.penumbra_ms;
    const current = nearestRow(snapshot.currents, interval ? (interval[0] + interval[1]) / 2 : range[0], range);
    setPicked(current ? { kind: "current", time: current[0] } : null);
  }

  function showSource(target: SourceSelection, reveal = false) {
    revealNextRecord.current = reveal;
    if (!inView(target.time, domain)) setEclipseIndex(null);
    setPicked(target);
  }

  function inspectEvent(index: number) {
    const [time, label] = snapshot.events[index];
    showSource({ kind: "event", time, label }, true);
  }

  function seek(time: number, track: TimelineTrack) {
    if (track === "pointing") {
      showSource({ kind: track, time });
    } else if (track === "current" || track === "angle") {
      const sample = nearestRow(track === "current" ? currents : snapshot.angles, time, domain);
      showSource(sample ? { kind: track, time: sample[0] } : { kind: "time", time });
    } else {
      const entry = nearestRow(track === "command" ? snapshot.commands : snapshot.events, time, domain);
      showSource(entry ? { kind: track, time: entry[0], label: entry[1] } : { kind: "time", time });
    }
  }

  return (
    <div className="mars-case">
      <CaseHeader document={document} channelIndex={channelIndex} onChannelChange={setChannelIndex} />
      <div className="mars-view-controls" ref={viewControls} role="group" aria-label="Investigation view">
        <button type="button" className="secondary-action" aria-pressed={eclipseIndex === null}
          onClick={() => showEclipse(null)}>Full day</button>
        {eclipses.map((item, index) => (
          <button type="button" className="secondary-action" key={item.penumbra_ms[0]}
            aria-pressed={index === eclipseIndex} onClick={() => showEclipse(index)}>
            <span>Eclipse {index + 1}</span> <small>{utcTime(item.penumbra_ms[0], "minute")} UTC</small>
          </button>
        ))}
      </div>
      <DataCheckSummary results={document.results} headingId={checksHeadingId} />
      <section className="mars-section">
        <h4>{eclipse ? "Selected eclipse" : "Compare eclipses"} · {channel}</h4>
        {eclipse ? (
          <div className="mars-marker-links" role="group" aria-label="Recorded eclipse markers">
            {[...eclipse.penumbra_markers, ...eclipse.umbra_markers.flat()].sort((a, b) => a - b).map(index => {
              const [time, label] = snapshot.events[index];
              return <button type="button" key={index} className="mars-text-button" onClick={() => inspectEvent(index)}>
                {label.includes("PENUMBRA") ? "Penumbra" : "Umbra"}
                {label.endsWith("START") ? " entry " : " exit "}
                {utcTime(time)} UTC
              </button>;
            })}
          </div>
        ) : (
          <Comparison eclipses={eclipses} channel={channel} select={index => {
            showEclipse(index);
            // The comparison table goes away when a single eclipse is selected.
            viewControls.current?.querySelectorAll("button")[index + 1]?.focus();
          }} />
        )}
      </section>
      <TelemetryPlots investigation={document} domain={domain} channelIndex={channelIndex}
        cursorTime={selection?.time ?? null} onSeek={seek} />
      <div className="mars-source-records" ref={currents.length > 0 ? observationsStart : undefined}>
        <SourceObservations document={document} domain={domain} selection={selection} channelIndex={channelIndex}
          currents={currents} headingRef={observationsHeading} onSelect={showSource} />
      </div>
      {eclipse && (
        <section className="mars-section" aria-labelledby={statisticsHeadingId}>
          <h4 id={statisticsHeadingId}>Current statistics for {channel}</h4>
          <p className="mars-note">Coverage includes all three current channels.</p>
          <PhaseDetails eclipse={eclipse} channel={channel} />
        </section>
      )}
      <RecordedDataChecks document={document} headingId={checksHeadingId} onShowSource={showSource}
        onInspectEvent={inspectEvent} />
      <SourceDetails document={document} />
    </div>
  );
}
