import { describe, expect, it } from "vitest";

import type { Span } from "./api";
import { timeTickLabel, utcTicks } from "./timelineAxes";

const window: Span = [Date.parse("2009-04-15T00:32:57Z"), Date.parse("2009-04-15T01:33:01Z")];

describe("UTC plot ticks", () => {
  it("places round ticks inside the window even when neither endpoint is round", () => {
    expect(utcTicks(window, 0.07).map(timeTickLabel)).toEqual(["00:45", "01:00", "01:15", "01:30"]);
    expect(utcTicks(window, 0.6).map(timeTickLabel)).toEqual(["01:00"]);
  });

  it("continues at UTC midnight without shifting the tick interval", () => {
    const domain: Span = [Date.parse("2009-04-15T23:58:43Z"), Date.parse("2009-04-16T00:06:21Z")];
    const dates = utcTicks(domain, 0.06).map(time => new Date(time).toISOString());
    expect(dates).toEqual(["2009-04-16T00:00:00.000Z", "2009-04-16T00:02:00.000Z",
      "2009-04-16T00:04:00.000Z", "2009-04-16T00:06:00.000Z"]);
  });

  it("retains a precise tick when a narrow, short range fits no round label", () => {
    const start = Date.parse("2009-04-15T00:33:42.251Z");
    expect(utcTicks([start, start + 500], 0.8).map(timeTickLabel)).toEqual(["00:33:42.501"]);
  });
});
