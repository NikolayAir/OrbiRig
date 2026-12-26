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
