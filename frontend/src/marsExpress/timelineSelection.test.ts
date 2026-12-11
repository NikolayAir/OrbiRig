import { describe, expect, it } from "vitest";

import type { RecordedEvent, Sample, Span } from "./api";
import { pickPlotTime, type TimelineTrack } from "./timelineSelection";

const domain: Span = [0, 300_000];
const snapshot = {
  currents: [
    [10_000, 0.1, 0.2, 0.3], [110_000, 0.11, 0.21, 0.31],
    [142_000, null, 0.22, 0.32], [174_000, 0.13, 0.23, 0.33],
  ] satisfies Sample[],
  angles: [
    [10_000, 90, 0, 90, 90], [110_000, 90, null, 90, 90],
    [142_000, null, null, null, null], [174_000, 90, 0, 90, 90],
  ] satisfies Sample[],
  commands: [
    [20_000, "FIRST"], [20_000, "COINCIDENT"], [40_000, "LATER"], [300_000, "OUTSIDE"],
  ] satisfies RecordedEvent[],
  events: [[30_000, "FLIGHT_EVENT"]] satisfies RecordedEvent[],
};
const coverage = {
  current_gaps_ms: [[10_000, 110_000]] satisfies Span[],
  angle_gaps_ms: [[10_000, 110_000]] satisfies Span[],
};

function pick(track: TimelineTrack, time: number, toleranceMs = 60_000, channelIndex = 0) {
  return pickPlotTime(snapshot, coverage, { time, track, domain, toleranceMs, channelIndex });
}

describe("plot time selection", () => {
  it("uses the tolerance inclusively and keeps empty time outside it", () => {
    expect(pick("command", 50_000, 10_000)).toEqual({ kind: "command", time: 40_000, label: "LATER" });
    expect(pick("command", 50_001, 10_000)).toEqual({ kind: "time", track: "command", time: 50_001 });
    expect(pick("event", 80_000, 40_000)).toEqual({ kind: "time", track: "event", time: 80_000 });
    expect(pick("command", 299_999)).toEqual({ kind: "time", track: "command", time: 299_999 });
  });

  it("prefers the earlier event and keeps source order when marks coincide", () => {
    const first = { kind: "command", time: 20_000, label: "FIRST" };
    expect(pick("command", 20_000)).toEqual(first);
    expect(pick("command", 30_000)).toEqual(first);
  });

  for (const track of ["current", "angle"] as const) {
    it(`keeps time inside the ${track} gap and allows each measured boundary`, () => {
      expect(pick(track, 10_001)).toEqual({ kind: "time", track, time: 10_001, inGap: true });
      expect(pick(track, 109_999)).toEqual({ kind: "time", track, time: 109_999, inGap: true });
      expect(pick(track, 10_000)).toEqual({ kind: track, time: 10_000 });
      expect(pick(track, 110_000)).toEqual({ kind: track, time: 110_000 });
    });

    it(`leaves the selected time at a missing ${track} row`, () => {
      expect(pick(track, 144_000)).toEqual({ kind: "time", track, time: 144_000 });
    });
  }

  it("chooses a reading when that channel is populated and keeps pointing time exact", () => {
    expect(pick("current", 144_000, 5_000, 1)).toEqual({ kind: "current", time: 142_000 });
    expect(pick("pointing", 140_000)).toEqual({ kind: "pointing", time: 140_000 });
  });
});
