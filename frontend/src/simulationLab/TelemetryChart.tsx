import { type MouseEvent, useId } from "react";
import type { ScenarioConfiguration, TelemetrySample } from "./contract";

export interface ChartSeries {
  label: string;
  tone: "current" | "baseline" | "solar" | "load" | "payload";
  samples: readonly TelemetrySample[];
  value: (sample: TelemetrySample) => number;
  stepped?: boolean;
}

interface ChartProps {
  configuration: ScenarioConfiguration;
  title: string;
  unit: "Wh" | "W";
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
const isCurrent = (sample: TelemetrySample) => sample.sampled_at_s === sample.t_s;

function yTicks(series: ChartProps["series"], minimumCeiling: number) {
  const values = series.flatMap(line => line.samples.filter(isCurrent).map(line.value));
  const low = Math.min(0, ...values);
  const high = Math.max(minimumCeiling, ...values);
  const roughStep = (high - low) / 5;
  const magnitude = 10 ** Math.floor(Math.log10(roughStep));
  const step = ([1, 2, 2.5, 5].find(value => value * magnitude >= roughStep) ?? 10) * magnitude;
  const first = Math.floor(low / step);
  const last = Math.ceil(high / step);
  return Array.from({ length: last - first + 1 }, (_, index) => (first + index) * step);
}

function seriesPath(series: ChartSeries, x: (time: number) => number, y: (value: number) => number) {
  let path = "";
  let previousWasCurrent = false;
  for (const sample of series.samples) {
    const position = x(sample.t_s);
    if (!isCurrent(sample)) {
      // The preceding fresh power measurement applies up to this delivery.
      if (series.stepped && previousWasCurrent) path += `H ${position} `;
      previousWasCurrent = false;
      continue;
    }
    const height = y(series.value(sample));
    if (!previousWasCurrent) path += `M ${position} ${height} `;
    else if (series.stepped) path += `H ${position} V ${height} `;
    else path += `L ${position} ${height} `;
    previousWasCurrent = true;
  }
  return path;
}

function axisValue(value: number) {
  return Math.abs(value) >= 10_000 ? value.toExponential(1) : String(value);
}

export function TelemetryChart({
  configuration, title, unit, minimumCeiling, series, selectedTime, heldTimes, modeTimes, evidenceTimes, reference, onSeek,
}: ChartProps) {
  const titleId = useId();
  const ticks = yTicks(series, minimumCeiling);
  const low = ticks[0];
  const high = ticks[ticks.length - 1];
  const y = (value: number) => (high - value) / (high - low) * HEIGHT;
  const { duration_s: durationS, sample_period_s: intervalS, eclipse_start_s: eclipseStartS,
    eclipse_end_s: eclipseEndS } = configuration;
  const timeTicks = [0, 0.25, 0.5, 0.75, 1].map(fraction => fraction * durationS);
  const x = (time: number) => time / durationS * WIDTH;
  const selectedIndex = selectedTime / intervalS;

  function slot(time: number) {
    const halfStep = intervalS / 2;
    const left = x(Math.max(0, time - halfStep));
    const right = x(Math.min(durationS, time + halfStep));
    return { x: left, width: right - left, height: HEIGHT };
  }

  function seekFromPlot(event: MouseEvent<SVGSVGElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    if (!rect.width) return;
    const fraction = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
    const index = Math.round(fraction * durationS / intervalS);
    onSeek(index * intervalS);
  }

  return (
    <figure className="lab-chart" aria-labelledby={titleId}>
      <figcaption className="lab-chart-caption">
        <h4 id={titleId}>{title} ({unit})</h4>
        <ul className="lab-legend" aria-label={`${title} series`}>
          {series.map(line => (
            <li key={line.tone}>
              <span className="lab-legend-line" data-series={line.tone} aria-hidden="true" />
              {line.label}
            </li>
          ))}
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
          aria-label={`${title} in ${unit} over 0 to ${durationS / 60} minutes. Use the simulation time slider for exact values.`}
          viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
          preserveAspectRatio="none"
          onClick={seekFromPlot}
        >
          <rect className="lab-eclipse-band" x={x(eclipseStartS)}
            width={x(eclipseEndS - eclipseStartS)} height={HEIGHT} />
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
          {reference && (
            <line className="lab-reference-line" x1={0} x2={WIDTH}
              y1={y(reference.value)} y2={y(reference.value)} />
          )}
          {modeTimes.map(time => (
            <line key={time} className="lab-mode-line" x1={x(time)} x2={x(time)} y1={0} y2={HEIGHT} />
          ))}
          {series.map(line => (
            <path key={line.tone} className="lab-series-line" data-series={line.tone}
              fill="none" d={seriesPath(line, x, y)} />
          ))}
          <line className="lab-cursor-line"
            x1={x(selectedTime)} x2={x(selectedTime)} y1={0} y2={HEIGHT} />
          {series.map(line => {
            const sample = line.samples[selectedIndex];
            return isCurrent(sample) && (
              <circle key={line.tone} data-series={line.tone} className="lab-sample-dot"
                cx={x(selectedTime)} cy={y(line.value(sample))} r={4} />
            );
          })}
        </svg>
        <div className="lab-x-ticks" aria-hidden="true">
          {timeTicks.map(time => <span key={time}>{time / 60}</span>)}
        </div>
        <div className="lab-x-label">Simulation time (min)</div>
      </div>
    </figure>
  );
}
