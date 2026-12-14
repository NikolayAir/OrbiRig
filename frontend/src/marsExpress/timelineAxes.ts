import type { Sample, Span } from "./api";
import { numberText, utcTime } from "./format";

const UTC_TICK_STEPS_SECONDS = [1, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200, 10_800, 21_600, 43_200, 86_400];

export function timeTickLabel(time: number) {
  return utcTime(time, time % 1000 ? "millisecond" : time % 60_000 ? "second" : "minute");
}

export function utcTicks([start, end]: Span, labelFraction: number) {
  const duration = end - start;
  const minimumStep = duration * Math.max(0.18, labelFraction);
  const step = (UTC_TICK_STEPS_SECONDS.find(seconds => seconds * 1000 >= minimumStep) ?? 86_400) * 1000;
  const inset = duration * labelFraction / 2;
  const ticks = [];
  for (let time = Math.ceil((start + inset) / step) * step; time <= end - inset; time += step) {
    ticks.push(time);
  }
  if (ticks.length) return ticks;
  // A short or narrow view can have no round tick with room for its label.
  const midpoint = start + Math.floor(duration / 2);
  const nearestMinute = Math.round(midpoint / 60_000) * 60_000;
  return [nearestMinute >= start + inset && nearestMinute <= end - inset ? nearestMinute : midpoint];
}

export function sampleBounds(rows: readonly Sample[], [min, max]: Span, firstColumn: number, lastColumn = firstColumn): Span {
  for (const row of rows) {
    for (let column = firstColumn; column <= lastColumn; column++) {
      const value = row[column];
      if (value != null) {
        min = Math.min(min, value);
        max = Math.max(max, value);
      }
    }
  }
  return [min, max];
}

export function currentAxisBounds(rows: readonly Sample[], channelIndex: number): Span {
  // A common scale across all views needs zero and a non-zero span even for a flat trace.
  const bounds = sampleBounds(rows, [0, 0.1], channelIndex + 1);
  const [min, max] = bounds;
  const halfSpan = (max - min) / 2;
  if (!Number.isFinite(halfSpan)) return bounds;
  const magnitude = 10 ** Math.floor(Math.log10(halfSpan));
  const multiple = [1, 2, 5, 10].find(candidate => candidate * magnitude >= halfSpan) ?? 10;
  const step = multiple * magnitude;
  const lower = Math.min(min, Math.floor(min / step) * step);
  const upper = Math.max(max, Math.ceil(max / step) * step);
  return Number.isFinite(lower) && Number.isFinite(upper) ? [lower, upper] : bounds;
}

export function valueFraction([min, max]: Span) {
  // Halving both bounds keeps the span finite even at both numeric extremes.
  const factor = Number.isFinite(max - min) ? 1 : 0.5;
  const scaledMin = min * factor;
  const span = max * factor - scaledMin;
  return (value: number) => (value * factor - scaledMin) / span;
}

export function valueAxis([min, max]: Span, height: number) {
  const fraction = valueFraction([min, max]);
  const padding = 3;
  const y = (value: number) => height - padding - fraction(value) * (height - 2 * padding);
  const magnitude = Math.max(Math.abs(min), Math.abs(max));
  // A shared multiplier in the units keeps very large tick labels short.
  const exponent = magnitude >= 10_000 ? Math.floor(Math.log10(magnitude)) : 0;
  const ticks = [max, min / 2 + max / 2, min].map(value => ({
    value, y: y(value), label: numberText(value / 10 ** exponent, 3),
  }));
  return { y, ticks, exponent };
}
