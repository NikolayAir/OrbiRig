import { Fragment, type MouseEvent, useId } from "react";
import { OutlineIcon, type OutlineIconName } from "../OutlineIcon";
import { PartialShadowPattern } from "./PartialShadowPattern";
import { shadowSegments } from "./spacecraftState";
import type { ScenarioConfiguration, TelemetrySample } from "./contract";
import { isFresh } from "./format";

export type SeriesTone = "current" | "baseline" | "solar" | "load" | "baseline-load" | "base" | "payload" | "age";

interface SeriesValues {
  label: string;
  tone: SeriesTone;
  samples: readonly TelemetrySample[];
  value: (sample: TelemetrySample) => number;
}

type LineSeries = SeriesValues & { kind: "line"; stepped?: boolean };
type BandSeries = SeriesValues & { kind: "band"; lowerValue: SeriesValues["value"] };
type BarSeries = SeriesValues & { kind: "bars" };
export type ChartSeries = LineSeries | BandSeries | BarSeries;

interface ChartProps {
  configuration: ScenarioConfiguration;
  title: string;
  titleIcon: OutlineIconName;
  unit: "Wh" | "W" | "s";
  description: string;
  minimumCeiling: number;
  series: readonly ChartSeries[];
  selectedTime: number;
  heldTimes: readonly number[];
  modeTimes: readonly number[];
  evidenceTimes: readonly number[];
  reference?: { value: number; label: string };
  onSeek: (time: number) => void;
}

const WIDTH = 600;
const HEIGHT = 150;

function yTicks(series: ChartProps["series"], minimumCeiling: number) {
  // Age bars include stale deliveries.
  const values = series.flatMap(trace => trace.samples.filter(sample => trace.kind === "bars" || isFresh(sample))
    .map(trace.value));
  const low = Math.min(0, ...values);
  const high = Math.max(minimumCeiling, ...values);
  const roughStep = (high - low) / 5;
  const magnitude = 10 ** Math.floor(Math.log10(roughStep));
  const step = ([1, 2, 2.5, 5].find(value => value * magnitude >= roughStep) ?? 10) * magnitude;
  const first = Math.floor(low / step);
  const last = Math.ceil(high / step);
  return Array.from({ length: last - first + 1 }, (_, index) => (first + index) * step);
}

// A fresh sample's power applies until the next delivery. Intervals that start
// with a stale delivery have no fresh power reading to plot.
function freshSegments(samples: readonly TelemetrySample[]) {
  const segments: { sample: TelemetrySample; end: number }[][] = [];
  let current: { sample: TelemetrySample; end: number }[] | null = null;
  samples.forEach((sample, index) => {
    if (!isFresh(sample)) {
      current = null;
      return;
    }
    const end = samples[index + 1]?.t_s ?? sample.t_s;
    if (!current) segments.push(current = []);
    current.push({ sample, end });
  });
  return segments;
}

function linePath(series: LineSeries, x: (time: number) => number, y: (value: number) => number) {
  if (series.stepped) {
    return freshSegments(series.samples).map(segment => segment.map(({ sample, end }, index) => {
      const level = y(series.value(sample));
      return `${index === 0 ? "M" : "V"} ${index === 0 ? `${x(sample.t_s)} ${level}` : level} H ${x(end)}`;
    }).join(" ")).join(" ");
  }

  let path = "";
  let previousWasFresh = false;
  for (const sample of series.samples) {
    if (isFresh(sample)) {
      path += `${previousWasFresh ? "L" : "M"} ${x(sample.t_s)} ${y(series.value(sample))} `;
    }
    // Do not connect an energy curve across a stale delivery.
    previousWasFresh = isFresh(sample);
  }
  return path;
}

function bandPath(series: BandSeries, x: (time: number) => number, y: (value: number) => number) {
  return freshSegments(series.samples).map(segment => {
    const top = segment.flatMap(({ sample, end }) => [
      `${x(sample.t_s)} ${y(series.value(sample))}`, `${x(end)} ${y(series.value(sample))}`,
    ]);
    const bottom = [...segment].reverse().flatMap(({ sample, end }) => [
      `${x(end)} ${y(series.lowerValue(sample))}`, `${x(sample.t_s)} ${y(series.lowerValue(sample))}`,
    ]);
    return `M ${[...top, ...bottom].join(" L ")} Z`;
  }).join(" ");
}

function axisValue(value: number) {
  return Math.abs(value) >= 10_000 ? value.toExponential(1) : String(value);
}

function PayloadHatching({ id }: { id: string }) {
  return (
    <pattern id={id} width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
      <line className="lab-hatch-line" x1="0" x2="0" y1="0" y2="6" />
    </pattern>
  );
}

export function TelemetryChart({
  configuration, title, titleIcon, unit, description, minimumCeiling, series, selectedTime, heldTimes, modeTimes, evidenceTimes,
  reference, onSeek,
}: ChartProps) {
  const titleId = useId();
  const hatchId = useId();
  const hatchKeyId = hatchId + "-key";
  const ticks = yTicks(series, minimumCeiling);
  const low = ticks[0];
  const high = ticks[ticks.length - 1];
  const y = (value: number) => (high - value) / (high - low) * HEIGHT;
  const { duration_s: durationS, sample_period_s: intervalS } = configuration;
  const partialId = useId();
  const timeTicks = [0, 0.25, 0.5, 0.75, 1].map(fraction => fraction * durationS);
  const x = (time: number) => time / durationS * WIDTH;
  const selectedIndex = selectedTime / intervalS;
  const bands = series.filter(trace => trace.kind === "band");
  const bars = series.filter(trace => trace.kind === "bars");
  const lines = series.filter(trace => trace.kind === "line");
  const isolatedReadings = lines.filter(line => !line.stepped).flatMap(line =>
    freshSegments(line.samples).filter(segment => segment.length === 1)
      .map(([{ sample }]) => ({ line, sample })));
  const barWidth = x(intervalS) * 0.45;

  function slot(time: number) {
    const halfStep = intervalS / 2;
    const left = x(Math.max(0, time - halfStep));
    const right = x(Math.min(durationS, time + halfStep));
    return { x: left, width: right - left, height: HEIGHT };
  }

  function seekFromPoint(event: MouseEvent<SVGCircleElement>, time: number) {
    // On a narrow plot the rounded pointer coordinate can fall in an adjacent slot.
    event.stopPropagation();
    onSeek(time);
  }

  function seekFromPlot(event: MouseEvent<SVGSVGElement>) {
    // Map the click to the SVG time axis, excluding the padding around edge markers.
    const transform = event.currentTarget.getScreenCTM();
    if (!transform?.a) return;
    const position = (event.clientX - transform.e) / transform.a;
    const fraction = Math.max(0, Math.min(1, position / WIDTH));
    const index = Math.round(fraction * durationS / intervalS);
    onSeek(index * intervalS);
  }

  return (
    <figure className="lab-chart" aria-labelledby={titleId}>
      <figcaption className="lab-chart-caption">
        <h4 id={titleId}>
          <OutlineIcon name={titleIcon} className="lab-section-icon" />{`${title} (${unit})`}
        </h4>
        <ul className="lab-legend" aria-label={`${title} series`}>
          {series.map(trace => (
            <li key={trace.tone}>
              <span className={trace.kind === "line" ? "lab-legend-line" : "lab-legend-swatch"}
                data-series={trace.tone}
                aria-hidden="true">
                {trace.tone === "payload" && (
                  <svg className="lab-legend-pattern" viewBox="0 0 20 12" preserveAspectRatio="none" focusable="false">
                    <defs><PayloadHatching id={hatchKeyId} /></defs>
                    <rect width="20" height="12" fill={`url(#${hatchKeyId})`} />
                  </svg>
                )}
                {(trace.tone === "solar" || trace.tone === "baseline-load") && (
                  <svg className="lab-legend-pattern" viewBox="0 0 28 8" preserveAspectRatio="none" focusable="false">
                    <line className="lab-series-line" x1="2" x2="26" y1="4" y2="4" />
                  </svg>
                )}
              </span>
              {trace.label}
            </li>
          ))}
          {reference && bars.length > 0 && (
            <li><span className="lab-legend-swatch" data-series="over-limit" aria-hidden="true" />Above the limit</li>
          )}
          {reference && (
            <li><span className="lab-legend-line lab-reference-key" aria-hidden="true" />{reference.label}</li>
          )}
        </ul>
      </figcaption>
      <div className="lab-chart-grid">
        <div className="lab-y-ticks" aria-hidden="true">
          {[...ticks].reverse().map(value => <span key={value}>{axisValue(value)}</span>)}
        </div>
        <svg
          className="lab-plot"
          role="img"
          aria-label={`${title} in ${unit} over 0 to ${durationS / 60} minutes. ${description}`}
          viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
          preserveAspectRatio="none"
          onClick={seekFromPlot}
        >
          <defs>
            <PayloadHatching id={hatchId} />
            {configuration.umbra_start_s !== undefined && <PartialShadowPattern id={partialId} />}
          </defs>
          {shadowSegments(configuration).map(({ start, end, state }) => (
            <rect key={start} className={state === "partial" ? "lab-partial-band" : "lab-eclipse-band"}
              x={x(start)} width={x(end - start)} height={HEIGHT}
              fill={state === "partial" ? `url(#${partialId})` : undefined} />
          ))}
          {heldTimes.map(time => <rect key={time} className="lab-held-band" {...slot(time)} />)}
          {evidenceTimes.map(time => (
            <rect key={time} className="lab-evidence-band" data-evidence-time={time} {...slot(time)} />
          ))}
          {ticks.map(value => (
            <line key={value} className="lab-grid-line" x1={0} x2={WIDTH} y1={y(value)} y2={y(value)} />
          ))}
          {timeTicks.map(time => (
            <line key={time} className="lab-grid-line" x1={x(time)}
              x2={x(time)} y1={0} y2={HEIGHT} />
          ))}
          {/* Mark the stale span above both fills without adding vertical
              marks that could be mistaken for an event or the cursor. */}
          {heldTimes.map(time => {
            const { x: left, width } = slot(time);
            return <line key={time} className="lab-held-edge" x1={left} x2={left + width} y1={0} y2={0} />;
          })}
          {bands.map(band => (
            <path key={band.tone} className="lab-series-area" data-series={band.tone}
              fill={band.tone === "payload" ? `url(#${hatchId})` : undefined} d={bandPath(band, x, y)} />
          ))}
          {bars.flatMap(bar => bar.samples.map(sample => {
            const value = bar.value(sample);
            if (value <= 0) return null;
            const overLimit = reference !== undefined && value > reference.value;
            const cx = x(sample.t_s);
            const top = y(value);
            return (
              <Fragment key={`${bar.tone}-${sample.t_s}`}>
                <rect className="lab-series-bar" data-series={bar.tone} data-over-limit={overLimit}
                  x={cx - barWidth / 2} width={barWidth} y={top} height={y(0) - top} />
                {overLimit && <circle className="lab-age-limit-marker" cx={cx} cy={top} r="1" aria-hidden="true" />}
              </Fragment>
            );
          }))}
          {reference && (
            <line className="lab-reference-line" x1={0} x2={WIDTH}
              y1={y(reference.value)} y2={y(reference.value)} />
          )}
          {modeTimes.map(time => (
            <line key={time} className="lab-mode-line" data-at-cursor={time === selectedTime || undefined}
              x1={x(time)} x2={x(time)} y1={0} y2={HEIGHT} />
          ))}
          {lines.map(line => (
            <path key={line.tone} className="lab-series-line" data-series={line.tone}
              fill="none" d={linePath(line, x, y)} />
          ))}
          <line className="lab-cursor-line"
            x1={x(selectedTime)} x2={x(selectedTime)} y1={0} y2={HEIGHT} />
          {/* Isolated readings remain explicit click targets after selection.
              Other selected markers use the plot's time axis for neighbouring times. */}
          {lines.map(line => {
            const sample = line.samples[selectedIndex];
            const isolated = isolatedReadings.some(reading =>
              reading.line === line && reading.sample.t_s === selectedTime);
            return isFresh(sample) && (
              <circle key={line.tone} data-series={line.tone} className="lab-sample-dot"
                cx={x(selectedTime)} cy={y(line.value(sample))} r={4}
                onClick={isolated ? event => seekFromPoint(event, selectedTime) : undefined} />
            );
          })}
          {/* A single reading has no line segment. Draw its point last so a nearby
              baseline marker cannot intercept the click on a narrow plot. */}
          {isolatedReadings.map(({ line, sample }) => sample.t_s !== selectedTime && (
            <circle key={`${line.tone}-${sample.t_s}`} data-series={line.tone} className="lab-isolated-dot"
              cx={x(sample.t_s)} cy={y(line.value(sample))} r={3}
              onClick={event => seekFromPoint(event, sample.t_s)} />
          ))}
        </svg>
        <div className="lab-x-ticks" aria-hidden="true">
          {timeTicks.map(time => <span key={time}>{time / 60}</span>)}
        </div>
        <div className="lab-x-label">Simulation time (min)</div>
      </div>
    </figure>
  );
}
