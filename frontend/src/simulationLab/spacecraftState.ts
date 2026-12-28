import type { ScenarioConfiguration } from "./contract";
import { NUMBER, formatSigned } from "./format";

export function illuminationSegments({ duration_s: durationS, eclipse_start_s: start, eclipse_end_s: end }: ScenarioConfiguration) {
  return [
    { start: 0, end: start, state: "sunlight", label: "Sunlight" },
    { start, end, state: "eclipse", label: "Eclipse" },
    { start: end, end: durationS, state: "sunlight", label: "Sunlight" },
  ].filter(segment => segment.end > segment.start);
}

export function payloadState(watts: number) {
  if (watts === 0) return { state: "off", label: "Off" };
  if (watts < 0) return { state: "negative", label: `Reported ${formatSigned(watts, "W")}` };
  return { state: "on", label: `On (${NUMBER.format(watts)}\u00a0W)` };
}

export interface PhaseProgress {
  phase: "before" | "eclipse" | "after";
  fraction: number;
}

// Eclipse starts at the entry time and sunlight resumes at the exit time.
// A boundary at the start or end of the run leaves no time to traverse
// the corresponding sunlit section in the drawing.
export function replayPhase(configuration: ScenarioConfiguration, time: number): PhaseProgress {
  const { duration_s: duration, eclipse_start_s: start, eclipse_end_s: end } = configuration;
  if (time < start) return { phase: "before", fraction: time / start };
  if (time < end) return { phase: "eclipse", fraction: (time - start) / (end - start) };
  return { phase: "after", fraction: end === duration ? 0 : (time - end) / (duration - end) };
}
