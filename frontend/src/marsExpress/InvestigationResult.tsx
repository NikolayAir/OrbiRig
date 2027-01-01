import { type Ref, useId, useLayoutEffect, useMemo, useRef, useState } from "react";

import { DocLink } from "../DocLink";
import { revealOpenedDisclosure } from "../disclosureScroll";
import { focusAndScrollToResult } from "../feedbackScroll";
import { OutlineIcon } from "../OutlineIcon";
import { useResultReveal } from "../useResultReveal";
import type { Eclipse, Investigation, Span } from "./api";
import { ECLIPSE_PHASES, EclipseComparison } from "./EclipseComparison";
import { numberText, utcTimeForDay } from "./format";
import type { GuideCategory } from "./ObservationGuide";
import { OperationRecords } from "./OperationRecords";
import { DataCheckSummary, RecordedDataChecks } from "./RecordedDataChecks";
import { SourceObservations } from "./SourceObservations";
import { TelemetryPlots } from "./TelemetryPlots";
import { currentAxisBounds } from "./timelineAxes";
import { inView, nearestRow, pickPlotTime, type MeasurementTrack, type SourceSelection, type TimelineTrack } from "./timelineSelection";

function dateLabel(start: number) {
  return new Intl.DateTimeFormat("en-GB", { dateStyle: "long", timeZone: "UTC" }).format(start);
}

function PhaseDetails({ eclipse, day, channel }: { eclipse: Eclipse; day: Span; channel: string }) {
  const headingPrefix = useId();
  return (
    <div className="mars-phases">
      {ECLIPSE_PHASES.map(([phase, title]) => {
        const { coverage, channels, windows_ms: windows } = eclipse[phase];
        const stats = channels[channel];
        return (
          <section key={phase} className="mars-phase" aria-labelledby={headingPrefix + phase}>
            <h5 id={headingPrefix + phase}>{title}</h5>
            {windows.length > 0 && (
              <ul className="mars-phase-windows" role="list">
                {windows.map(([start, end]) => (
                  <li key={start}><small>{utcTimeForDay(start, day)}–{utcTimeForDay(end, day)} UTC</small></li>
                ))}
              </ul>
            )}
            <p><strong>{numberText(stats.count)} {stats.count === 1 ? "sample" : "samples"}</strong>
              {coverage === "partial" && " · partial coverage"}
              {windows.length > 0 && coverage === "unavailable" && " · no coverage"}</p>
            {stats.count > 0 ? <dl className="mars-summary">
              <dt>Mean</dt><dd>{numberText(stats.mean_a)} A</dd>
              <dt>Median</dt><dd>{numberText(stats.median_a)} A</dd>
              <dt>Minimum</dt><dd>{numberText(stats.min_a)} A</dd>
              <dt>Maximum</dt><dd>{numberText(stats.max_a)} A</dd>
            </dl> : <p className="mars-note">{windows.length
              ? "Statistics unavailable" : "No paired full-shadow interval is available."}</p>}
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

function DailyEclipseDurations({ daily }: { daily: Investigation["results"]["daily_eclipse_context"] }) {
  const { ltdata_minutes: minutes, evtf_mars_penumbra_ms_in_day: penumbra } = daily;
  const differs = minutes !== null && penumbra > 0 && Math.round(minutes * 60_000) !== penumbra;
  return (
    <>
      <dl className="mars-duration-values">
        <div><dt>LTDATA daily eclipse duration</dt><dd>{minutes === null ? "Unavailable" : durationText(minutes)}</dd></div>
        <div><dt>EVTF Mars penumbra total</dt><dd>{penumbra === 0 ? "No complete interval in this day"
          : durationText(penumbra / 60_000)}</dd></div>
      </dl>
      <p className="mars-note">LTDATA gives the archive's daily figure. The EVTF total sums the portions of complete Mars
        {" "}penumbra intervals within the UTC day.
        {differs && " The reason the two values differ is unknown."}</p>
    </>
  );
}

function SourceDetails({ document }: { document: Investigation }) {
  const { snapshot, snapshot_sha256: checksum, matches_bundled_snapshot: matches } = document;
  const { source } = snapshot;
  const { daily_eclipse_context: daily } = document.results;
  return (
    <details className="mars-provenance">
      <summary onClick={event => revealOpenedDisclosure(event, true)}>Source and licence</summary>
      <p className="mars-source-links">
        <DocLink href={"https://doi.org/" + source.doi}>{source.dataset}</DocLink>
        <span>Version {source.version}</span>
        <DocLink href={source.licence}>CC BY 4.0</DocLink>
      </p>
      <DailyEclipseDurations daily={daily} />
      <p>{source.attribution}. {source.changes}</p>
      <dl className="mars-summary">
        <dt>Snapshot SHA-256</dt><dd><code>{checksum}</code></dd>
        <dt>Snapshot identity</dt><dd>{matches ? "Matches the bundled snapshot" : "Differs from the bundled snapshot"}</dd>
        <dt>Archive</dt><dd>{source.archive.name}</dd>
        <dt>Publisher MD5</dt><dd><code>{source.archive.publisher_md5}</code></dd>
        <dt>Archive SHA-256</dt><dd><code>{source.archive.sha256}</code></dd>
      </dl>
      <ul className="mars-files">{Object.values(source.members).map(file => <li key={file}><code>{file}</code></li>)}</ul>
    </details>
  );
}

function CaseHeader({ document, channelIndex, onChannelChange }: {
  document: Investigation; channelIndex: number; onChannelChange: (index: number) => void;
}) {
  const { snapshot } = document;
  const eclipseCount = document.results.eclipses.length;
  const channelId = useId();
  return (
    <>
      <div className="mars-case-header">
        <div>
          <h3>{dateLabel(snapshot.window_ms[0])} UTC</h3>
          {eclipseCount > 0 && <p className="mars-eclipse-count">
            {numberText(eclipseCount)} complete Mars penumbra {eclipseCount === 1 ? "interval" : "intervals"}</p>}
        </div>
        <div className="mars-channel">
          <div>
            <label htmlFor={channelId}>Thermal current channel</label>
            <small id={channelId + "-unit"}>{snapshot.source.channels[channelIndex].group} · amperes (A)</small>
          </div>
          <select id={channelId} aria-describedby={channelId + "-unit"} value={channelIndex}
            onChange={event => onChannelChange(Number(event.currentTarget.value))}>
            {snapshot.source.channels.map(({ id }, index) => (
              <option key={id} value={index}>{id}</option>
            ))}
          </select>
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

function firstDayReading(snapshot: Investigation["snapshot"]): SourceSelection | undefined {
  const current = snapshot.currents.find(([time]) => inView(time, snapshot.window_ms));
  if (current) return { kind: "current", time: current[0] };
  const angle = snapshot.angles.find(([time]) => inView(time, snapshot.window_ms));
  return angle && { kind: "angle", time: angle[0] };
}

export function InvestigationResult({ document, ref, guideTrigger, onOpenGuide }: {
  document: Investigation;
  ref: Ref<HTMLDivElement>;
  guideTrigger: Ref<HTMLButtonElement>;
  onOpenGuide: (category: GuideCategory) => void;
}) {
  const { snapshot, results: { eclipses } } = document;
  const [view, setView] = useState<"comparison" | "day" | number>(eclipses.length ? "comparison" : "day");
  const [channelIndex, setChannelIndex] = useState(0);
  const [preferredTrack, setPreferredTrack] = useState<MeasurementTrack>("current");
  // Comparison has no initial reading. Opening an eclipse there uses its midpoint,
  // while a reading already shown on the day timeline remains selected.
  const [selection, setSelection] = useState(() => eclipses.length ? undefined : firstDayReading(snapshot));
  const [showMoreDigits, setShowMoreDigits] = useState(false);
  const checksHeadingId = useId();
  const plotsHeadingId = useId();
  const observationsHeadingId = useId();
  const statisticsHeadingId = useId();
  const operationsHeadingId = useId();
  const observationsStart = useRef<HTMLDivElement>(null);
  const observationsHeading = useRef<HTMLHeadingElement>(null);
  const revealNextRecord = useRef(false);
  const controls = useRef<HTMLDivElement>(null);
  const workspace = useRef<HTMLElement>(null);
  const restoreViewFocus = useRef(false);
  const eclipse = typeof view === "number" ? eclipses[view] : undefined;
  const title = view === "comparison" ? "Compare eclipses" : view === "day" ? "Day timeline" : "Eclipse " + (view + 1);
  const channel = snapshot.source.channels[channelIndex].id;
  const currentBounds = useMemo(() => currentAxisBounds(snapshot.currents, channelIndex), [snapshot.currents, channelIndex]);
  const domain = useMemo(() => viewDomain(eclipse, document), [eclipse, document]);
  const currents = useMemo(() => snapshot.currents.filter(([time]) => inView(time, domain)), [domain, snapshot.currents]);
  const angles = useMemo(() => snapshot.angles.filter(([time]) => inView(time, domain)), [domain, snapshot.angles]);

  // Table rows and Back to comparison disappear on activation. Move focus
  // before measuring the selected button so its outline stays in view.
  function selectedButton() {
    return controls.current?.querySelector<HTMLButtonElement>('button[aria-pressed="true"]');
  }
  useLayoutEffect(() => {
    if (restoreViewFocus.current) selectedButton()?.focus({ preventScroll: true });
    restoreViewFocus.current = false;
  }, [view]);

  const comparing = view === "comparison";
  const navigation = useResultReveal(() => {
    // The first row or current plot is essential. Other rows, the angle plot
    // and the selected reading are useful when they fit beside the controls.
    const results = workspace.current?.querySelectorAll(
      comparing ? ".mars-table tbody tr" : ".mars-value-plot svg, .mars-cursor-time",
    );
    return {
      control: selectedButton(),
      result: results?.[0],
      context: results && {
        start: controls.current, results,
        complete: comparing ? undefined : workspace.current?.querySelector(".mars-exploration"),
      },
    };
  }, comparing ? "Go to table" : "Go to plot", () => {
    const target = workspace.current?.querySelector<HTMLElement>(comparing ? ".mars-table-scroll" : ".mars-panel");
    if (!target) return;
    const heading = workspace.current?.querySelector<HTMLElement>(".mars-workspace-heading");
    const plot = target.querySelector(".mars-value-plot svg");
    const height = window.visualViewport?.height ?? window.innerHeight;
    const margin = heading ? parseFloat(getComputedStyle(heading).scrollMarginBlockStart) || 0 : 0;
    const fits = heading && plot
      && Math.ceil(plot.getBoundingClientRect().bottom - heading.getBoundingClientRect().top + margin) < height;
    // A magnified result can span both viewport edges. Only an explicit
    // shortcut should undo a horizontal pan to reveal the caption.
    const inline = target.getBoundingClientRect().left < (window.visualViewport?.offsetLeft ?? 0) ? "start" : "nearest";
    focusAndScrollToResult(fits ? heading : target, target, { inline, smooth: false });
  });

  useLayoutEffect(() => {
    if (!revealNextRecord.current) return;
    revealNextRecord.current = false;
    const heading = observationsHeading.current;
    if (!heading) return;
    const viewport = window.visualViewport;
    const start = observationsStart.current;
    const recordBottom = start?.querySelector(".mars-cursor-time")?.getBoundingClientRect().bottom;
    let target: HTMLElement = heading;
    if (start && recordBottom !== undefined) {
      // Prioritise the step buttons when the full controls and record exceed the available height.
      const availableHeight = viewport?.height ?? window.innerHeight;
      const steps = start.querySelector<HTMLElement>(".mars-sample-steps");
      target = [start, steps].find(candidate => {
        if (!candidate) return false;
        const margin = parseFloat(getComputedStyle(candidate).scrollMarginBlockStart) || 0;
        const height = recordBottom - candidate.getBoundingClientRect().top + margin;
        // Leave a pixel for browsers that round the scroll position.
        return Math.ceil(height) < availableHeight;
      }) ?? heading;
    }
    // At pinch zoom, nearest alignment can leave the heading text and time off screen.
    const inline = viewport && heading.getBoundingClientRect().width > viewport.width ? "start" : "nearest";
    focusAndScrollToResult(target, heading, { inline, smooth: false });
  }, [selection]);

  function showDay() {
    if (view === "day") return;
    navigation.requestReveal();
    if (!selection) setSelection(firstDayReading(snapshot));
    setView("day");
  }

  function showEclipse(index: number) {
    if (view === index) return;
    restoreViewFocus.current = comparing;
    navigation.requestReveal();
    setView(index);
    const selected = eclipses[index];
    const range = viewDomain(selected, document);
    if (selection && inView(selection.time, range)) return;
    const interval = selected.umbra_ms[0] ?? selected.penumbra_ms;
    const samples = preferredTrack === "current" ? snapshot.currents : snapshot.angles;
    const sample = nearestRow(samples, (interval[0] + interval[1]) / 2, range);
    if (sample) {
      setSelection({ kind: preferredTrack, time: sample[0] });
      return;
    }

    // Select the first sample of the other series in this eclipse view
    // so it stays selected when the reader returns to Day timeline.
    const kind = preferredTrack === "current" ? "angle" : "current";
    const rows = kind === "angle" ? snapshot.angles : snapshot.currents;
    const fallback = rows.find(([time]) => inView(time, range));
    setSelection(fallback ? { kind, time: fallback[0] } : undefined);
  }

  function showComparison(restoreFocus: boolean) {
    if (comparing) return;
    restoreViewFocus.current = restoreFocus;
    navigation.requestReveal();
    setView("comparison");
  }

  function showSource(target: SourceSelection, reveal = false) {
    revealNextRecord.current = reveal;
    if (view === "comparison" || !inView(target.time, domain)) setView("day");
    setSelection(target);
  }

  function inspectEvent(index: number) {
    const [time, label] = snapshot.events[index];
    showSource({ kind: "event", time, label, sourceIndex: index }, true);
  }

  function seek(time: number, track: TimelineTrack, toleranceMs: number) {
    showSource(pickPlotTime(snapshot, document.results.coverage, { time, track, domain, toleranceMs, channelIndex }));
  }

  return (
    <div className="mars-case" ref={ref}>
      <CaseHeader document={document} channelIndex={channelIndex} onChannelChange={setChannelIndex} />
      {eclipses.length > 0 ? <div ref={controls} className="mars-view-controls" role="group" aria-label="Investigation view">
        <div className="mars-day-choices">
          <button type="button" className="secondary-action" aria-pressed={comparing}
            onClick={() => showComparison(false)}><OutlineIcon name="table" /> Comparison</button>
          <button type="button" className="secondary-action" aria-pressed={view === "day"}
            onClick={showDay}><OutlineIcon name="clock" /> Day timeline</button>
          {!eclipse && navigation.shortcut}
        </div>
        {view !== "comparison" && <div className="mars-eclipse-choices">
          {eclipses.map((item, index) => (
            <div key={item.penumbra_ms[0]}>
              <button type="button" className="secondary-action" aria-pressed={index === view}
                onClick={() => showEclipse(index)}>
                <span>Eclipse {index + 1}</span> <small>{utcTimeForDay(item.penumbra_ms[0], snapshot.window_ms)} UTC</small>
              </button>
              {index === view && navigation.shortcut}
            </div>
          ))}
        </div>}
      </div> : <p className="mars-note">No complete Mars penumbra interval is available for this window.</p>}
      <DataCheckSummary results={document.results} headingId={checksHeadingId} />
      <section ref={workspace} className="mars-section mars-workspace">
        <div className="mars-workspace-heading">
          <h4 className="mars-icon-heading">
            <OutlineIcon name={view === "comparison" ? "comparison" : view === "day" ? "clock" : "eclipse"} />
            <span>{title}{view !== "comparison" && " · " + channel}</span>
          </h4>
          <button ref={guideTrigger} type="button" className="mars-text-button mars-guide-trigger"
            aria-haspopup="dialog" onClick={() => onOpenGuide(view === "day" ? "measurements" : "eclipses")}>
            <OutlineIcon name="info" /> How to read this
          </button>
        </div>
        {view === "comparison" ? (
          <EclipseComparison eclipses={eclipses} day={snapshot.window_ms} channel={channel}
            marginMs={document.configuration.before_and_after_ms} currentBounds={currentBounds}
            showMoreDigits={showMoreDigits} onDigitsChange={setShowMoreDigits} onSelect={showEclipse} />
        ) : (<>
          {eclipse && (
            <>
              <div className="mars-eclipse-markers" role="group" aria-label="Recorded eclipse markers">
                <div className="mars-eclipse-marker-grid">
                  {[...eclipse.penumbra_markers, ...eclipse.umbra_markers.flat()].sort((a, b) => a - b).map(index => {
                    const [time, label] = snapshot.events[index];
                    const penumbra = label.includes("PENUMBRA");
                    return <button type="button" key={index} className="mars-text-button"
                      data-phase={penumbra ? "penumbra" : "umbra"} onClick={() => inspectEvent(index)}>
                      <span>{penumbra ? "Penumbra" : "Umbra"}{label.endsWith("START") ? " entry" : " exit"}</span>{" "}
                      <time dateTime={new Date(time).toISOString()}>{utcTimeForDay(time, snapshot.window_ms)} UTC</time>
                    </button>;
                  })}
                </div>
              </div>
              <nav className="mars-eclipse-links mars-eclipse-section-links" aria-label="Explore the selected eclipse">
                <a href={"#" + plotsHeadingId}><OutlineIcon name="activity" /> Plots</a>
                <a href={"#" + observationsHeadingId}><OutlineIcon name="table" /> Source records</a>
                <a href={"#" + statisticsHeadingId}><OutlineIcon name="chart-combined" /> Current statistics</a>
              </nav>
            </>
          )}
          {eclipse && <h4 className="mars-jump-target" id={plotsHeadingId} tabIndex={-1}>Measurements and operations</h4>}
          <div className="mars-exploration">
            <TelemetryPlots investigation={document} domain={domain} channelIndex={channelIndex}
              viewTitle={title}
              currentBounds={currentBounds} cursorTime={selection?.time ?? null} onSeek={seek} />
            <div className="mars-source-records" ref={currents.length || angles.length ? observationsStart : undefined}>
              <SourceObservations document={document} domain={domain} selection={selection} channelIndex={channelIndex}
                currents={currents} angles={angles} preferredTrack={preferredTrack} onTrackChange={setPreferredTrack}
                headingId={observationsHeadingId} headingRef={observationsHeading} onSelect={showSource} />
              <nav className="mars-eclipse-links" aria-label="From the selected record">
                <a href={"#" + operationsHeadingId}><OutlineIcon name="layers" /> Recorded operations</a>
                {eclipses.length > 0 && (
                  <button type="button" className="mars-text-button" onClick={() => showComparison(true)}>
                    <span aria-hidden="true">←</span> Back to comparison
                  </button>
                )}
              </nav>
            </div>
          </div>
        </>)}
      </section>
      {eclipse && (
        <section className="mars-section" aria-labelledby={statisticsHeadingId}>
          <h4 className="mars-jump-target" id={statisticsHeadingId} tabIndex={-1}>Current statistics for {channel}</h4>
          <p className="mars-note">Sample counts and statistics use the selected current channel.
            {" "}Coverage describes each window across all three channels.</p>
          <PhaseDetails eclipse={eclipse} day={snapshot.window_ms} channel={channel} />
        </section>
      )}
      {view !== "comparison" && <OperationRecords snapshot={snapshot} domain={domain} selection={selection}
        headingId={operationsHeadingId} onSelect={target => showSource(target, true)} />}
      <RecordedDataChecks document={document} headingId={checksHeadingId} onShowSource={showSource}
        onInspectEvent={inspectEvent} />
      <SourceDetails document={document} />
    </div>
  );
}
