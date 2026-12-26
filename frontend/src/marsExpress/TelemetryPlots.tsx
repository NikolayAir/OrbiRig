import { Fragment, type MouseEvent, type ReactNode, useId, useLayoutEffect, useMemo, useRef, useState } from "react";

import { revealOpenedDisclosure } from "../disclosureScroll";
import type { Eclipse, Investigation, Pointing, Sample, Span } from "./api";
import { utcTimeForDay, utcTimestamp } from "./format";
import { sampleBounds, timeTickLabel, utcTicks, valueAxis } from "./timelineAxes";
import { inView, type TimelineTrack } from "./timelineSelection";

const WIDTH = 800;
const HEIGHT = 110;
const OPERATION_HEIGHT = 18;
const VISIBLE_POINTING_LANES = 8;
const SNAP_RADIUS_PX = 6;
const MAX_SNAP_MS = 60_000;
const BANDS = [
  ["mars-penumbra", "Penumbra"], ["mars-umbra", "Umbra"], ["mars-gap", "Data gap"],
] as const;
const ANGLES = ["Panel normal", "Body X", "Body Y", "Body Z"];
type OperationTrack = "pointing" | "command" | "event";

function pointingLanes(intervals: readonly Pointing[], [start, end]: Span) {
  const byType = new Map<string, Pointing[][]>();
  for (const interval of intervals) {
    const [begin, finish, label] = interval;
    if (begin >= end || finish <= start) continue;
    const lanes = byType.get(label) ?? [];
    // End times are exclusive. Adjacent intervals can share a lane.
    const available = lanes.find(lane => lane[lane.length - 1][1] <= begin);
    if (available) available.push(interval);
    else lanes.push([interval]);
    byType.set(label, lanes);
  }
  return [...byType.values()].flat();
}

function pathFor(
  rows: readonly Sample[], column: number, [start, end]: Span,
  x: (time: number) => number, y: (value: number) => number, gaps: ReadonlySet<number>,
) {
  let previous = false;
  const path = [];
  for (const row of rows) {
    const value = row[column];
    if (row[0] < start) continue;
    if (row[0] >= end) break;
    if (value === null || value === undefined) {
      previous = false;
      continue;
    }
    const point = x(row[0]).toFixed(2) + " " + y(value).toFixed(2);
    // A round cap shows a lone measurement even when neither neighbour is observed.
    path.push(previous && !gaps.has(row[0]) ? "L" + point : "M" + point + "h0");
    previous = true;
  }
  return path.join(" ");
}

interface Props {
  viewTitle: string;
  investigation: Investigation;
  domain: Span;
  channelIndex: number;
  currentBounds: Span;
  cursorTime: number | null;
  onSeek: (time: number, track: TimelineTrack, toleranceMs: number) => void;
}

export function TelemetryPlots({
  investigation, viewTitle, domain, channelIndex, currentBounds, cursorTime, onSeek,
}: Props) {
  const { snapshot, results } = investigation;
  const { coverage, eclipses, eclipse_check: eclipseCheck } = results;
  // A consistent sequence may still omit every marker for an eclipse.
  // Reserve the Sunlight key for the verified bundled snapshot.
  const showSunlight = investigation.matches_bundled_snapshot && eclipseCheck.status === "consistent" && eclipses.length > 0;
  const bands = [["mars-phase-background", showSunlight ? "Sunlight" : "Unknown phase"], ...BANDS];
  const [start, end] = domain;
  const duration = end - start;
  const channel = snapshot.source.channels[channelIndex].id;
  const x = useMemo(() => (time: number) => (time - start) / duration * WIDTH, [start, duration]);
  const pointingId = useId();
  const pointings = useMemo(() => pointingLanes(snapshot.pointings, domain), [snapshot.pointings, domain]);
  const timeAxis = useRef<HTMLDivElement>(null);
  const [labelFraction, setLabelFraction] = useState(0.18);
  const ticks = utcTicks(domain, labelFraction);

  useLayoutEffect(() => {
    const axis = timeAxis.current;
    if (!axis) return;
    function measure() {
      if (!axis || axis.clientWidth === 0) return;
      const fontSize = parseFloat(getComputedStyle(axis).fontSize);
      // Allow extra space for seconds in short views.
      const labelEm = duration < 1000 ? 7 : duration < 600_000 ? 5 : 3.4;
      setLabelFraction(Math.min(1, fontSize * labelEm / axis.clientWidth));
    }
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(axis);
    return () => observer.disconnect();
  }, [duration]);

  const currentPlot = useMemo(() => {
    const axis = valueAxis(currentBounds, HEIGHT);
    return {
      axis,
      path: pathFor(snapshot.currents, channelIndex + 1, domain, x, axis.y,
        new Set(coverage.current_gaps_ms.map(gap => gap[1]))),
    };
  }, [channelIndex, coverage.current_gaps_ms, currentBounds, domain, snapshot.currents, x]);

  const anglePlot = useMemo(() => {
    const [min, max] = sampleBounds(snapshot.angles, [0, 180], 1, ANGLES.length);
    const axis = valueAxis([Math.floor(min), Math.ceil(max)], HEIGHT);
    const gaps = new Set(coverage.angle_gaps_ms.map(gap => gap[1]));
    return {
      axis,
      paths: ANGLES.map((_, index) => pathFor(snapshot.angles, index + 1, domain, x, axis.y, gaps)),
    };
  }, [coverage.angle_gaps_ms, domain, snapshot.angles, x]);

  function spanRect(span: Span, className: string, key: string, { height = HEIGHT, y = 0, title }: {
    height?: number; y?: number; title?: string;
  } = {}) {
    const left = Math.max(start, span[0]);
    const right = Math.min(end, span[1]);
    return left < right ? <rect key={key} className={className} x={x(left)} y={y}
      width={x(right) - x(left)} height={height}>{title && <title>{title}</title>}</rect> : null;
  }

  function eclipseBands(eclipse: Eclipse, height = HEIGHT) {
    return [
      spanRect(eclipse.penumbra_ms, "mars-penumbra", "p" + eclipse.penumbra_ms[0], { height }),
      ...eclipse.umbra_ms.map(span => spanRect(span, "mars-umbra", "u" + span[0], { height })),
    ];
  }

  function boundariesInGaps(gaps: readonly Span[]) {
    // Gap fills obscure the phase bands. Restore only recorded edges, never
    // the clipped ends of a band at the limits of the visible time range.
    // The gap outline covers both endpoints even though those samples are selectable.
    function edges(span: Span, phase: string) {
      return span.map(time => {
        if (!inView(time, domain) || !gaps.some(([a, b]) => a <= time && time <= b)) return null;
        return <line key={phase + time} className={phase} x1={x(time)} x2={x(time)} y1={0} y2={HEIGHT} />;
      });
    }
    return eclipses.map(eclipse => [
      edges(eclipse.penumbra_ms, "mars-penumbra"),
      eclipse.umbra_ms.map(span => edges(span, "mars-umbra")),
    ]);
  }

  function seek(event: MouseEvent<SVGSVGElement>, track: TimelineTrack) {
    const transform = event.currentTarget.getScreenCTM();
    if (!transform) return;
    const widthPx = Math.hypot(transform.a, transform.b) * WIDTH;
    if (widthPx === 0) return;
    // Work in the shared SVG coordinates after CSS scales each plot.
    const position = new DOMPoint(event.clientX, event.clientY).matrixTransform(transform.inverse()).x;
    const fraction = Math.min(1, Math.max(0, position / WIDTH));
    const time = Math.min(end - 1, start + Math.round(fraction * duration));
    const millisecondsPerPixel = duration / widthPx;
    const nearbyMs = Math.min(MAX_SNAP_MS, SNAP_RADIUS_PX * millisecondsPerPixel);
    // Click coordinates can round to a CSS pixel. On compressed operation
    // tracks the rendered mark must remain selectable at that precision.
    const toleranceMs = track === "command" || track === "event"
      ? Math.max(nearbyMs, millisecondsPerPixel)
      : nearbyMs;
    onSeek(time, track, toleranceMs);
  }

  function cursor(height = HEIGHT) {
    if (cursorTime === null || !inView(cursorTime, domain)) return null;
    return <line className="mars-cursor" x1={x(cursorTime)} x2={x(cursorTime)} y1="0" y2={height} />;
  }

  function eventMarks(events: Investigation["snapshot"]["events"]) {
    return events.filter(([time]) => inView(time, domain))
      .map(([time]) => "M" + x(time).toFixed(2) + " 3v12").join("");
  }

  function timeGrid(height: number) {
    return ticks.map(time => <line key={time} className="mars-grid mars-time-grid"
      x1={x(time)} x2={x(time)} y1="0" y2={height} />);
  }

  function valueGrid(axis: ReturnType<typeof valueAxis>) {
    return axis.ticks.map(tick => <line key={tick.value} className="mars-grid mars-value-grid"
      x1="0" x2={WIDTH} y1={tick.y} y2={tick.y} />);
  }

  function valueLabels(axis: ReturnType<typeof valueAxis>) {
    return (
      <div className="mars-y-ticks">
        {axis.ticks.map(tick => <span key={tick.value} style={{ top: `${100 * tick.y / HEIGHT}%` }}>{tick.label}</span>)}
      </div>
    );
  }

  function operationRow({ track, label, name, marks, key = track }: {
    track: OperationTrack; label: string; name: string; marks: ReactNode; key?: string;
  }) {
    const [firstPart, ...nameParts] = label.split("_");
    return (
      <div className="mars-operation-row" key={key}>
        <span className="mars-track-label" aria-hidden="true">
          {firstPart}
          {nameParts.map((part, index) => <Fragment key={index}>_<wbr />{part}</Fragment>)}
        </span>
        <svg viewBox={`0 0 ${WIDTH} ${OPERATION_HEIGHT}`} preserveAspectRatio="none"
          role="img" aria-label={name} onClick={event => seek(event, track)}>
          {eclipses.flatMap(eclipse => eclipseBands(eclipse, OPERATION_HEIGHT))}
          {timeGrid(OPERATION_HEIGHT)}
          {marks}
          {cursor(OPERATION_HEIGHT)}
        </svg>
      </div>
    );
  }

  function pointingRow(lane: readonly Pointing[], index: number) {
    const label = lane[0][2];
    const top = 5;
    const height = 8;
    return operationRow({
      key: label + ":" + index,
      track: "pointing", label, name: label + " pointing intervals",
      marks: lane.map(([a, b, type], index) => {
        const bar = spanRect([a, b], "mars-pointing", "ftl" + index, {
          height, y: top, title: `${type} · ${utcTimestamp(a)} to ${utcTimestamp(b)}`,
        });
        const previous = lane[index - 1];
        if (previous?.[1] !== a) return bar;
        const boundary = x(a);
        const leftWidth = boundary - x(Math.max(start, previous[0]));
        const rightWidth = x(Math.min(end, b)) - boundary;
        // A shared divider scales with the plot and leaves fill on both sides.
        const dividerWidth = Math.min(2, leftWidth / 2, rightWidth / 2);
        return <Fragment key={"ftl" + index}>
          {bar}
          <line className="mars-pointing-divider" x1={boundary} x2={boundary}
            y1={top} y2={top + height} strokeWidth={dividerWidth} />
        </Fragment>;
      }),
    });
  }

  const fullDay = start === snapshot.window_ms[0] && end === snapshot.window_ms[1];
  const timeRange = fullDay ? "00:00–24:00"
    : domain.map(time => utcTimeForDay(time, snapshot.window_ms)).join("–");

  return (
    <div className="mars-plots" data-show-sunlight={showSunlight || undefined}
      role="group" aria-label="Synchronised timeline in UTC">
      <p className="mars-note mars-plot-hint">Select a time in a plot to inspect source records.</p>
      {!showSunlight && <p className="mars-note mars-plot-hint">
        Shading follows complete recorded eclipse intervals. The background marks times of unknown illumination.
      </p>}
      <div className="mars-legend">
        {bands.map(([className, label]) => (
          <span key={className}>
            <svg className="mars-phase-swatch" viewBox="0 0 24 14" aria-hidden="true" focusable="false">
              <rect className={className} x="1" y="1" width="22" height="12" />
            </svg>
            {label}
          </span>
        ))}
      </div>
      <figure className="mars-panel" tabIndex={-1}>
        <figcaption>
          <small>{viewTitle}</small>
          <strong>{channel} current</strong>
          <small>{currentPlot.axis.exponent ? <>× 10<sup>{currentPlot.axis.exponent}</sup> A</> : "Amperes (A)"}</small>
          <small className="mars-plot-range">Plot range {timeRange} UTC</small>
        </figcaption>
        <div className="mars-value-plot">
          {valueLabels(currentPlot.axis)}
          <svg viewBox={"0 0 " + WIDTH + " " + HEIGHT} preserveAspectRatio="none"
            role="img" aria-label={channel + " current chart in amperes"} onClick={event => seek(event, "current")}>
            {eclipses.flatMap(eclipse => eclipseBands(eclipse))}
            {coverage.current_gaps_ms.map(gap => spanRect(gap, "mars-gap", "c" + gap[0]))}
            {boundariesInGaps(coverage.current_gaps_ms)}
            {timeGrid(HEIGHT)}
            {valueGrid(currentPlot.axis)}
            <path className="mars-trace" d={currentPlot.path} />
            {cursor()}
          </svg>
        </div>
      </figure>
      <figure className="mars-panel">
        <figcaption><strong>Solar aspect angles</strong>
          <small>{anglePlot.axis.exponent ? <>× 10<sup>{anglePlot.axis.exponent}</sup> °</> : "Degrees (°)"}</small>
        </figcaption>
        <div className="mars-value-plot">
          {valueLabels(anglePlot.axis)}
          <svg viewBox={"0 0 " + WIDTH + " " + HEIGHT} preserveAspectRatio="none"
            role="img" aria-label="Solar panel and spacecraft-axis angles in degrees" onClick={event => seek(event, "angle")}>
            {eclipses.flatMap(eclipse => eclipseBands(eclipse))}
            {coverage.angle_gaps_ms.map(gap => spanRect(gap, "mars-gap", "a" + gap[0]))}
            {boundariesInGaps(coverage.angle_gaps_ms)}
            {timeGrid(HEIGHT)}
            {valueGrid(anglePlot.axis)}
            {anglePlot.paths.map((path, index) => <path key={ANGLES[index]} className={"mars-trace mars-angle-" + index} d={path} />)}
            {cursor()}
          </svg>
        </div>
        <div className="mars-legend" aria-label="Angle legend">
          {ANGLES.map((angle, index) => (
            <span key={angle}>
              <svg className="mars-angle-swatch" viewBox="0 0 24 8" aria-hidden="true" focusable="false">
                <line className={"mars-trace mars-angle-" + index} x1="1" x2="23" y1="4" y2="4" />
              </svg>
              {angle}
            </span>
          ))}
        </div>
      </figure>
      <figure className="mars-panel mars-operations-plot">
        <figcaption><strong>Operations and events</strong><small>{timeRange} UTC</small></figcaption>
        <div role="group" aria-labelledby={pointingId}>
          <h5 className="mars-pointing-heading" id={pointingId}>Pointing</h5>
          {pointings.length === 0 && <p className="mars-note">No pointing intervals in this view.</p>}
          {pointings.slice(0, VISIBLE_POINTING_LANES).map(pointingRow)}
          {pointings.length > VISIBLE_POINTING_LANES && (
            <details className="mars-extra-pointing">
              <summary onClick={revealOpenedDisclosure}>Show {pointings.length - VISIBLE_POINTING_LANES} more pointing tracks</summary>
              {pointings.slice(VISIBLE_POINTING_LANES).map(pointingRow)}
            </details>
          )}
        </div>
        {operationRow({
          track: "command", label: "Commands", name: "Command entries",
          marks: <path className="mars-commands" d={eventMarks(snapshot.commands)} />,
        })}
        {operationRow({
          track: "event", label: "Events", name: "Flight events",
          marks: <path className="mars-events" d={eventMarks(snapshot.events)} />,
        })}
        <div className="mars-x-ticks" ref={timeAxis}>
          {ticks.map(time => <time key={time} dateTime={new Date(time).toISOString()}
            style={{ left: `${100 * x(time) / WIDTH}%` }}>{timeTickLabel(time)}</time>)}
        </div>
      </figure>
    </div>
  );
}
