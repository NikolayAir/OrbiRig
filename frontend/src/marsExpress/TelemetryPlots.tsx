import { type MouseEvent, useMemo } from "react";

import type { Eclipse, Investigation, Sample, Span } from "./api";
import { numberText, utcTime } from "./format";
import type { TimelineTrack } from "./timelineSelection";

const WIDTH = 800;
const HEIGHT = 110;
const OPERATIONS_HEIGHT = 42;
const SNAP_RADIUS_PX = 6;
const MAX_SNAP_MS = 60_000;
const BANDS = [["mars-penumbra", "Penumbra"], ["mars-umbra", "Umbra"], ["mars-gap", "Data gap"]] as const;
const ANGLES = ["Panel normal", "Body X", "Body Y", "Body Z"];
const OPERATIONS = ["pointing", "command", "event"] as const;
function pathFor(
  rows: readonly Sample[], column: number, domain: Span, bounds: Span, gaps: ReadonlySet<number>,
) {
  const [start, end] = domain;
  const [min, max] = bounds;
  // Halving the bounds keeps the span finite even at both numeric extremes.
  const valueScale = Number.isFinite(max - min) ? 1 : 0.5;
  const scaledMin = min * valueScale;
  const span = max * valueScale - scaledMin;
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
    const x = (row[0] - start) / (end - start) * WIDTH;
    const fraction = (value * valueScale - scaledMin) / span;
    const y = HEIGHT - 3 - fraction * (HEIGHT - 6);
    const point = x.toFixed(2) + " " + y.toFixed(2);
    // A round cap shows a lone measurement even when neither neighbour is observed.
    path.push(previous && !gaps.has(row[0]) ? "L" + point : "M" + point + "h0");
    previous = true;
  }
  return path.join(" ");
}

interface Props {
  investigation: Investigation;
  domain: Span;
  channelIndex: number;
  cursorTime: number | null;
  onSeek: (time: number, track: TimelineTrack, toleranceMs: number) => void;
}

export function TelemetryPlots({ investigation, domain, channelIndex, cursorTime, onSeek }: Props) {
  const { snapshot, results } = investigation;
  const { coverage, eclipses } = results;
  const [start, end] = domain;
  const channel = snapshot.source.channels[channelIndex].id;
  const scale = (time: number) => (time - start) / (end - start) * WIDTH;

  const currentPlot = useMemo(() => {
    let min = 0;
    let max = 0.1;
    for (const row of snapshot.currents) {
      const value = row[channelIndex + 1];
      if (value != null) {
        min = Math.min(min, value);
        max = Math.max(max, value);
      }
    }
    const bounds: Span = [min, max];
    return {
      bounds,
      path: pathFor(snapshot.currents, channelIndex + 1, domain, bounds,
        new Set(coverage.current_gaps_ms.map(gap => gap[1]))),
    };
  }, [channelIndex, coverage.current_gaps_ms, domain, snapshot.currents]);

  const anglePaths = useMemo(() => {
    const gaps = new Set(coverage.angle_gaps_ms.map(gap => gap[1]));
    return ANGLES.map((_, index) => pathFor(snapshot.angles, index + 1, domain, [0, 180], gaps));
  }, [coverage.angle_gaps_ms, domain, snapshot.angles]);

  function spanRect(span: Span, className: string, key: string, height = HEIGHT, y = 0) {
    const left = Math.max(start, span[0]);
    const right = Math.min(end, span[1]);
    return left < right ? <rect key={key} className={className} x={scale(left)} y={y}
      width={scale(right) - scale(left)} height={height} /> : null;
  }

  function eclipseBands(eclipse: Eclipse, height = HEIGHT) {
    return [
      spanRect(eclipse.penumbra_ms, "mars-penumbra", "p" + eclipse.penumbra_ms[0], height),
      ...eclipse.umbra_ms.map(span => spanRect(span, "mars-umbra", "u" + span[0], height)),
    ];
  }

  function seek(event: MouseEvent<SVGSVGElement>, track?: TimelineTrack) {
    const transform = event.currentTarget.getScreenCTM();
    if (!transform) return;
    const widthPx = Math.hypot(transform.a, transform.b) * WIDTH;
    if (widthPx === 0) return;
    // Work in the shared SVG coordinates after CSS scales each plot.
    const { x, y } = new DOMPoint(event.clientX, event.clientY).matrixTransform(transform.inverse());
    const fraction = Math.min(1, Math.max(0, x / WIDTH));
    const time = Math.min(end - 1, start + Math.round(fraction * (end - start)));
    // A zoomed-out track can fit minutes of source time into a few pixels.
    const toleranceMs = Math.min(MAX_SNAP_MS, SNAP_RADIUS_PX / widthPx * (end - start));
    const lane = Math.floor(y / OPERATIONS_HEIGHT * OPERATIONS.length);
    onSeek(time, track ?? OPERATIONS[Math.max(0, Math.min(OPERATIONS.length - 1, lane))], toleranceMs);
  }

  function cursor(height = HEIGHT) {
    if (cursorTime === null || cursorTime < start || cursorTime >= end) return null;
    return <line className="mars-cursor" x1={scale(cursorTime)} x2={scale(cursorTime)} y1="0" y2={height} />;
  }

  function eventMarks(events: Investigation["snapshot"]["events"], y: number) {
    return events.filter(([time]) => start <= time && time < end)
      .map(([time]) => "M" + scale(time).toFixed(2) + " " + y + "v8").join("");
  }

  function times() {
    return [start, (start + end) / 2, end].map(time => (
      <span key={time}>{time === snapshot.window_ms[1] && start === snapshot.window_ms[0] ? "24:00" : utcTime(time, "minute")}</span>
    ));
  }

  return (
    <div className="mars-plots" role="group" aria-label="Synchronised timeline in UTC">
      <p className="mars-note mars-plot-hint">Select a time in a plot to inspect source records.</p>
      <div className="mars-legend">
        {BANDS.map(([className, label]) => (
          <span key={className}>
            <svg viewBox="0 0 16 8" aria-hidden="true" focusable="false">
              <rect className={className} x="0.5" y="0.5" width="15" height="7" />
            </svg>
            {label}
          </span>
        ))}
      </div>
      <figure className="mars-panel">
        <figcaption><strong>{channel} current</strong>
          <small>{numberText(currentPlot.bounds[0], 3)} to {numberText(currentPlot.bounds[1], 3)} A</small>
        </figcaption>
        <svg viewBox={"0 0 " + WIDTH + " " + HEIGHT} preserveAspectRatio="none"
          role="img" aria-label={channel + " current chart in amperes"} onClick={event => seek(event, "current")}>
          {eclipses.flatMap(eclipse => eclipseBands(eclipse))}
          {coverage.current_gaps_ms.map(gap => spanRect(gap, "mars-gap", "c" + gap[0]))}
          <path className="mars-grid" d="M0 27.5h800M0 55h800M0 82.5h800" />
          <path className="mars-trace" d={currentPlot.path} />
          {cursor()}
        </svg>
      </figure>
      <figure className="mars-panel">
        <figcaption><strong>Solar aspect angles</strong><small>0 to 180°</small></figcaption>
        <svg viewBox={"0 0 " + WIDTH + " " + HEIGHT} preserveAspectRatio="none"
          role="img" aria-label="Solar panel and spacecraft-axis angles in degrees" onClick={event => seek(event, "angle")}>
          {eclipses.flatMap(eclipse => eclipseBands(eclipse))}
          {coverage.angle_gaps_ms.map(gap => spanRect(gap, "mars-gap", "a" + gap[0]))}
          <path className="mars-grid" d="M0 27.5h800M0 55h800M0 82.5h800" />
          {anglePaths.map((path, index) => <path key={ANGLES[index]} className={"mars-trace mars-angle-" + index} d={path} />)}
          {cursor()}
        </svg>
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
        <figcaption><strong>Operations and events</strong><small>Shared time axis · UTC</small></figcaption>
        <div className="mars-operations-tracks">
          <div className="mars-track-labels" aria-hidden="true"><span>Pointing</span><span>Commands</span><span>Events</span></div>
          <div>
            <svg viewBox={"0 0 " + WIDTH + " " + OPERATIONS_HEIGHT} preserveAspectRatio="none" role="img"
              aria-label="Pointing intervals, command entries and flight events" onClick={event => seek(event)}>
              {eclipses.flatMap(eclipse => eclipseBands(eclipse, OPERATIONS_HEIGHT))}
              {snapshot.pointings.map(([a, b, label], index) => (
                spanRect([a, b], "mars-pointing mars-pointing-" + (label === "EARTH" ? "earth" : "other"), "ftl" + index, 7, 4)
              ))}
              <path className="mars-commands" d={eventMarks(snapshot.commands, 17)} />
              <path className="mars-events" d={eventMarks(snapshot.events, 30)} />
              {cursor(OPERATIONS_HEIGHT)}
            </svg>
            <div className="mars-x-ticks">{times()}</div>
          </div>
        </div>
      </figure>
    </div>
  );
}
