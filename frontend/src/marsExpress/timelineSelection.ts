import type { Investigation, Span } from "./api";

export type MeasurementTrack = "current" | "angle";
type EventTrack = "command" | "event";
export type TimelineTrack = MeasurementTrack | EventTrack | "pointing";
export type SourceSelection =
  | { kind: MeasurementTrack; time: number }
  | { kind: "pointing"; time: number; sourceIndex?: number }
  | { kind: EventTrack; time: number; label: string; sourceIndex?: number }
  | { kind: "time"; time: number; track: MeasurementTrack; inGap: true }
  | { kind: "time"; time: number; track: MeasurementTrack | EventTrack; inGap?: false };

export function inView(time: number, [start, end]: Span) {
  return start <= time && time < end;
}

export function nearestRow<Row extends readonly [number, ...unknown[]]>(
  rows: readonly Row[], time: number, domain: Span, limit = Infinity,
) {
  let nearest: Row | undefined;
  for (const row of rows) {
    if (!inView(row[0], domain)) continue;
    const distance = Math.abs(row[0] - time);
    // At equal distances the first record in source order keeps priority.
    if (distance <= limit && (!nearest || distance < Math.abs(nearest[0] - time))) nearest = row;
  }
  return nearest;
}

export function pickPlotTime(
  snapshot: Pick<Investigation["snapshot"], "currents" | "angles" | "commands" | "events">,
  coverage: Pick<Investigation["results"]["coverage"], "current_gaps_ms" | "angle_gaps_ms">,
  { time, track, domain, toleranceMs, channelIndex }: {
    time: number; track: TimelineTrack; domain: Span; toleranceMs: number; channelIndex: number;
  },
): SourceSelection {
  if (track === "pointing") return { kind: track, time };
  const selectedTime = { kind: "time" as const, track, time };
  if (track === "command" || track === "event") {
    const entry = nearestRow(track === "command" ? snapshot.commands : snapshot.events, time, domain, toleranceMs);
    return entry ? { kind: track, time: entry[0], label: entry[1] } : selectedTime;
  }

  const gaps = track === "current" ? coverage.current_gaps_ms : coverage.angle_gaps_ms;
  // The two samples bounding a reported gap are outside its open interior.
  if (gaps.some(([start, end]) => start < time && time < end)) return { kind: "time", track, time, inGap: true };
  const row = nearestRow(track === "current" ? snapshot.currents : snapshot.angles, time, domain, toleranceMs);
  // A row with a missing value still owns its time. Skipping it here could
  // select a reading on the other side of the break in the plotted trace.
  const measured = row && (track === "current" ? row[channelIndex + 1] != null : row.slice(1).some(value => value != null));
  return measured ? { kind: track, time: row[0] } : selectedTime;
}
