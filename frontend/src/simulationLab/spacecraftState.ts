import type { ScenarioConfiguration } from "./contract";
import { NUMBER, formatSigned } from "./format";

export function shadowSegments(configuration: ScenarioConfiguration) {
  const { eclipse_start_s: start, eclipse_end_s: end, umbra_start_s: entry, umbra_end_s: exit } = configuration;
  if (entry === undefined) return [{ start, end, state: "eclipse", label: "Eclipse" }];
  return [
    { start, end: entry, state: "partial", label: "Partial shadow" },
    { start: entry, end: exit, state: "eclipse", label: "Full shadow" },
    { start: exit, end, state: "partial", label: "Partial shadow" },
  ];
}

export function illuminationSegments(configuration: ScenarioConfiguration) {
  return [
    { start: 0, end: configuration.eclipse_start_s, state: "sunlight", label: "Sunlight" },
    ...shadowSegments(configuration),
    { start: configuration.eclipse_end_s, end: configuration.duration_s, state: "sunlight", label: "Sunlight" },
  ];
}

export function payloadState(watts: number) {
  if (watts === 0) return { state: "off", label: "Off" };
  if (watts < 0) return { state: "negative", label: `Reported ${formatSigned(watts, "W")}` };
  return { state: "on", label: `On (${NUMBER.format(watts)}\u00a0W)` };
}
