import type { ScenarioConfiguration } from "./contract";
import { illuminationSegments } from "./spacecraftState";

export const PLANET_X = 170;
export const PLANET_RADIUS = 48;
export const ORBIT_RADIUS = 2 * PLANET_RADIUS;
export const SCENE_WIDTH = 360;
// Leave room for the spacecraft symbol at both ends of the arc.
export const ARC_HALF_HEIGHT = 72;

function shadowEdge(guideY: number) {
  // Choose the width of the dotted regions on a guide circle just beyond
  // the arc. Subtract the angle from its radius to the planet tangent.
  // These drawing angles have no role in the prescribed illumination.
  const guideRadius = 108;
  const angle = Math.asin(guideY / guideRadius) - Math.asin(PLANET_RADIUS / guideRadius);
  const x = PLANET_X - PLANET_RADIUS * Math.sin(angle);
  const y = PLANET_RADIUS * Math.cos(angle);

  // The radius and the tangent form a right triangle with the arc radius
  // as hypotenuse. Use the same crossing for drawing and selecting reports.
  const toArc = Math.sqrt(ORBIT_RADIUS ** 2 - PLANET_RADIUS ** 2);
  return {
    x, y,
    arcY: y + toArc * Math.sin(angle),
    endY: y + (SCENE_WIDTH - x) * Math.tan(angle),
  };
}

export const PENUMBRA_EDGE = shadowEdge(56);
export const UMBRA_EDGE = shadowEdge(40);

function arcSections(configuration: ScenarioConfiguration) {
  const edges = configuration.umbra_start_s === undefined
    ? [-ARC_HALF_HEIGHT, -PLANET_RADIUS, PLANET_RADIUS, ARC_HALF_HEIGHT]
    : [-ARC_HALF_HEIGHT, -PENUMBRA_EDGE.arcY, -UMBRA_EDGE.arcY, UMBRA_EDGE.arcY, PENUMBRA_EDGE.arcY, ARC_HALF_HEIGHT];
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
