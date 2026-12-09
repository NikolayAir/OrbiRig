import { useId, useMemo, useRef, useState } from "react";

import { DocLink } from "../DocLink";
import type { Eclipse, Investigation, Phase, Span } from "./api";
import { numberText, utcTime } from "./format";
import { TelemetryPlots } from "./TelemetryPlots";

const PHASES: readonly [Phase, string][] = [
  ["before", "Before penumbra"], ["umbra", "Full shadow"], ["after", "After penumbra"],
];

function dateLabel(start: number) {
  return new Intl.DateTimeFormat("en-GB", { dateStyle: "long", timeZone: "UTC" }).format(start);
}

function Comparison({ eclipses, channel, select }: {
  eclipses: readonly Eclipse[]; channel: string; select: (index: number) => void;
}) {
  if (!eclipses.length) return <p className="mars-note">No complete eclipse interval is available for this window.</p>;
  return (
    <>
      <div className="mars-table-scroll" tabIndex={0} role="region" aria-label="Comparison across Mars eclipses">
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
      <p className="mars-note">Means use the recorded samples. The before and after windows are ten minutes each.</p>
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
            <h4 id={headingPrefix + phase}>{title}</h4>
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

const DURATION_LIST = new Intl.ListFormat("en-GB", { type: "conjunction" });

// LTDATA gives one eclipse duration per day, so compare it with single EVTF
// penumbrae rather than with their daily total.
function eclipseDurationNote(ltdataMinutes: number | null, eclipses: readonly Eclipse[]) {
  const ltdata = ltdataMinutes === null ? "No LTDATA eclipse duration is available for this day."
    : "LTDATA lists " + numberText(ltdataMinutes, 3) + " min for one eclipse.";
  const durations = eclipses.map(({ penumbra_ms: [start, end] }) => numberText((end - start) / 60_000, 3));
  return ltdata + (durations.length
    ? " The Mars penumbrae in EVTF last " + DURATION_LIST.format(durations) + " min."
    : " No complete Mars penumbra interval is available in EVTF for this day.");
}

function SourceDetails({ document }: { document: Investigation }) {
  const { snapshot, snapshot_sha256: checksum, matches_bundled_snapshot: matches } = document;
  const { source } = snapshot;
  const { daily_eclipse_context: daily, eclipses } = document.results;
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
      <p className="mars-note">{eclipseDurationNote(daily.ltdata_minutes, eclipses)}</p>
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

export function InvestigationResult({ document }: { document: Investigation }) {
  const { snapshot, results: { eclipses } } = document;
  const [eclipseIndex, setEclipseIndex] = useState<number | null>(null);
  const [channelIndex, setChannelIndex] = useState(0);
  const viewControls = useRef<HTMLDivElement>(null);
  const eclipse = eclipseIndex === null ? undefined : eclipses[eclipseIndex];
  const channel = snapshot.source.channels[channelIndex].id;
  const domain = useMemo(() => viewDomain(eclipse, document), [eclipse, document]);

  return (
    <div className="mars-case">
      <CaseHeader document={document} channelIndex={channelIndex} onChannelChange={setChannelIndex} />
      <div className="mars-view-controls" ref={viewControls} role="group" aria-label="Investigation view">
        <button type="button" className="secondary-action" aria-pressed={eclipseIndex === null}
          onClick={() => setEclipseIndex(null)}>Full day</button>
        {eclipses.map((item, index) => (
          <button type="button" className="secondary-action" key={item.penumbra_ms[0]}
            aria-pressed={index === eclipseIndex} onClick={() => setEclipseIndex(index)}>
            <span>Eclipse {index + 1}</span> <small>{utcTime(item.penumbra_ms[0], "minute")} UTC</small>
          </button>
        ))}
      </div>
      <section className="mars-section">
        <h4>{eclipse ? "Selected eclipse" : "Compare eclipses"} · {channel}</h4>
        {eclipse ? <PhaseDetails eclipse={eclipse} channel={channel} />
          : <Comparison eclipses={eclipses} channel={channel} select={index => {
            setEclipseIndex(index);
            // The comparison table goes away when a single eclipse is selected.
            viewControls.current?.querySelectorAll("button")[index + 1]?.focus();
          }} />}
      </section>
      <TelemetryPlots investigation={document} domain={domain} channelIndex={channelIndex} />
      <SourceDetails document={document} />
    </div>
  );
}
