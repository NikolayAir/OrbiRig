import type { ScenarioConfiguration } from "./contract";

// The planet casts a band one diameter high. Leave space above and below
// the arc for the whole spacecraft symbol at the first and last records.
export const PLANET_RADIUS = 48;
export const ARC_HALF_HEIGHT = 72;

// SVG y increases downwards from the planet's centre. Each height on
// the arc identifies one point. Use the same sections for drawing and
// seeking so the shadow edges always match the recorded crossing times.
function arcSections({ duration_s, eclipse_start_s, eclipse_end_s }: ScenarioConfiguration) {
  return [
    { top: -ARC_HALF_HEIGHT, bottom: -PLANET_RADIUS, start: 0, end: eclipse_start_s },
    { top: -PLANET_RADIUS, bottom: PLANET_RADIUS, start: eclipse_start_s, end: eclipse_end_s },
    { top: PLANET_RADIUS, bottom: ARC_HALF_HEIGHT, start: eclipse_end_s, end: duration_s },
  ];
}

export function replayPosition(configuration: ScenarioConfiguration, time: number) {
  const [before, shadow, after] = arcSections(configuration);
  const section = time < before.end ? before : time < shadow.end ? shadow : after;
  const { top, bottom, start, end } = section;
  // If sunlight returns at the final record, the symbol stops at the edge.
  const fraction = end === start ? 0 : (time - start) / (end - start);
  return { y: top + fraction * (bottom - top), inEclipse: section === shadow };
}

export function nearestReportTime(configuration: ScenarioConfiguration, y: number) {
  const [before, shadow, after] = arcSections(configuration);
  const { top, bottom, start, end } = y < before.bottom ? before : y < shadow.bottom ? shadow : after;
  const fraction = Math.max(0, Math.min(1, (y - top) / (bottom - top)));
  const time = start + fraction * (end - start);
  // Snap to the nearest report time (t_s). Several reports can share
  // the same measurement time (sampled_at_s) when a reading repeats.
  const stepSeconds = configuration.sample_period_s;
  return Math.round(time / stepSeconds) * stepSeconds;
}
