import type { ScenarioConfiguration } from "./contract";
import { illuminationSegments } from "./spacecraftState";

// The planet casts a band one diameter high. Leave space above and below
// the arc for the whole spacecraft symbol at the first and last records.
export const PLANET_RADIUS = 48;
export const ARC_HALF_HEIGHT = 72;

// Reserve enough space to distinguish both short transitions on a small
// screen. The bands are illustrative. Their durations come from the run.
export const UMBRA_HALF_HEIGHT = 33;

function arcSections(configuration: ScenarioConfiguration) {
  const edges = [
    -ARC_HALF_HEIGHT, -PLANET_RADIUS,
    ...(configuration.umbra_start_s === undefined ? [] : [-UMBRA_HALF_HEIGHT, UMBRA_HALF_HEIGHT]),
    PLANET_RADIUS, ARC_HALF_HEIGHT,
  ];
  return illuminationSegments(configuration).map((phase, index) => ({
    ...phase, top: edges[index], bottom: edges[index + 1],
  }));
}

export function replayPosition(configuration: ScenarioConfiguration, time: number) {
  const sections = arcSections(configuration);
  // Each transition belongs to the new phase, including a return to
  // sunlight exactly at the final delivery.
  const section = sections.find(phase => time < phase.end) ?? sections[sections.length - 1];
  const { top, bottom, start, end } = section;
  const fraction = end === start ? 0 : (time - start) / (end - start);
  return { y: top + fraction * (bottom - top), phase: section };
}

export function nearestReportTime(configuration: ScenarioConfiguration, y: number) {
  const sections = arcSections(configuration);
  const { top, bottom, start, end } = sections.find(phase => y < phase.bottom) ?? sections[sections.length - 1];
  const fraction = Math.max(0, Math.min(1, (y - top) / (bottom - top)));
  const time = start + fraction * (end - start);
  // Snap to the nearest report time (t_s). Several reports can share
  // the same measurement time (sampled_at_s) when a reading repeats.
  const stepSeconds = configuration.sample_period_s;
  return Math.round(time / stepSeconds) * stepSeconds;
}
