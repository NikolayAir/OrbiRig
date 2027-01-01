import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { openInvestigation, type Pointing, type Sample } from "./api";
import { MarsInvestigation } from "./MarsInvestigation";
import { SourceObservations } from "./SourceObservations";

const DAY_MS = 1_239_753_600_000;
const MINUTE_MS = 60_000;
const CHANNELS = ["NPWD2372", "NPWD2721", "NPWD2771"];
const originalScrollIntoView = Object.getOwnPropertyDescriptor(Element.prototype, "scrollIntoView");

function phase(start: number, end: number) {
  const stats = { count: 1, mean_a: 0.2, median_a: 0.2, min_a: 0.2, max_a: 0.2 };
  return {
    windows_ms: [[start, end]], rows: 1, coverage: "observed",
    channels: Object.fromEntries(CHANNELS.map(channel => [channel, stats])),
  };
}

function eclipse(start: number, durationMs: number, firstMarker: number) {
  const end = start + durationMs;
  return {
    penumbra_ms: [start, end], penumbra_markers: [firstMarker, firstMarker + 3],
    umbra_ms: [[start + MINUTE_MS, end - MINUTE_MS]], umbra_markers: [[firstMarker + 1, firstMarker + 2]],
    pointing_at_entry: [],
    before: phase(start - 10 * MINUTE_MS, start),
    umbra: phase(start + MINUTE_MS, end - MINUTE_MS),
    after: phase(end, end + 10 * MINUTE_MS),
  };
}

// The component displays the returned statistics. The browser test checks
// the observations and results from FastAPI.
function investigation(matchesBundledSnapshot: boolean) {
  const first = DAY_MS + 42 * MINUTE_MS;
  const second = DAY_MS + 456 * MINUTE_MS;
  return {
    schema_version: 1, document_type: "mars_express_investigation", analysis_version: 1,
    matches_bundled_snapshot: matchesBundledSnapshot, snapshot_sha256: "a".repeat(64),
    configuration: { before_and_after_ms: 10 * MINUTE_MS, nearest_angle_ms: 30_000, display_gap_after_ms: 70_000 },
    snapshot: {
      window_ms: [DAY_MS, DAY_MS + 1440 * MINUTE_MS],
      source: {
        mission: "Mars Express", dataset: "Mars Express Power Challenge dataset", version: "1.0.0",
        doi: "10.5281/zenodo.6327379", attribution: "Marcus Märtens and Dario Izzo, European Space Agency (ESA)",
        licence: "https://creativecommons.org/licenses/by/4.0/", changes: "UTC window and channel selection.",
        channels: CHANNELS.map(id => ({ id, unit: "A", group: "AEXT" })),
        archive: { name: "mars-express-power-3years.zip", publisher_md5: "0".repeat(32), sha256: "1".repeat(64) },
        members: { power: "power.csv" },
      },
      currents: [[first, 0.1, 0.2, 0.3]],
      angles: [[first, 90, 0, 90, 90]],
      events: [first, second].flatMap(start => [
        "MAR_PENUMBRA_START", "MAR_UMBRA_START", "MAR_UMBRA_END", "MAR_PENUMBRA_END",
      ].map((label, index) => [start + index, label])),
      commands: [],
      pointings: [],
    },
    results: {
      eclipses: [eclipse(first, 2_404_000, 0), eclipse(second, 2_394_000, 4)],
      eclipse_check: { status: "consistent", paired_phases: 4, issues: [] },
      geometry: {
        status: "consistent", evaluated: 1, supported_at_ms: first, missing_ms: [], inconsistent_ms: [],
        out_of_range_ms: [], panel_missing_ms: [], panel_out_of_range_ms: [],
      },
      coverage: {
        day_current_rows: 1, day_angle_rows: 1, matched_current_rows: 1, largest_offset_ms: 0,
        alignment: [[first, first, 0]], current_gaps_ms: [], angle_gaps_ms: [],
      },
      daily_eclipse_context: { ltdata_minutes: 40.0666666666667, evtf_mars_penumbra_ms_in_day: 4_798_000 },
    },
  };
}

async function openCase(document: unknown = investigation(true)) {
  vi.stubGlobal("fetch", vi.fn<typeof fetch>(
    async () => new Response(JSON.stringify(document)),
  ));
  render(<MarsInvestigation active />);
  fireEvent.click(screen.getByRole("button", { name: "Open recorded case" }));
  await screen.findByRole("heading", { name: "15 April 2009 UTC" });
}

async function openDayTimeline() {
  fireEvent.click(screen.getByRole("button", { name: "Day timeline" }));
  await screen.findByRole("group", { name: "Synchronised timeline in UTC" });
}

beforeEach(() => {
  Object.defineProperty(Element.prototype, "scrollIntoView", { configurable: true, value: vi.fn() });
});

afterEach(() => {
  cleanup();
  if (originalScrollIntoView) {
    Object.defineProperty(Element.prototype, "scrollIntoView", originalScrollIntoView);
  } else {
    Reflect.deleteProperty(Element.prototype, "scrollIntoView");
  }
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("MarsInvestigation", () => {
  it("keeps the panel's visible heading and accessible name through opening a recorded case", async () => {
    let respond!: (response: Response) => void;
    vi.stubGlobal("fetch", vi.fn<typeof fetch>(() => new Promise(resolve => { respond = resolve; })));
    render(<MarsInvestigation active />);
    const panel = screen.getByRole("region", { name: "Mars Express" });
    const expectHeading = () => {
      const heading = within(panel).getByRole("heading", { name: "Mars Express", level: 2 });
      expect(heading).toHaveAttribute("id", panel.getAttribute("aria-labelledby"));
      expect(panel).toHaveAccessibleName("Mars Express");
    };
    expectHeading();
    fireEvent.click(within(panel).getByRole("button", { name: "Open recorded case" }));
    expect(within(panel).getByText("Opening recorded case…")).toBeVisible();
    expectHeading();
    await act(async () => respond(new Response(JSON.stringify(investigation(true)))));
    expect(await within(panel).findByRole("heading", { name: "15 April 2009 UTC" })).toBeVisible();
    expectHeading();
  });

  it.each([
    ["current", "This time is in a gap in the current readings."],
    ["angle", "This time is in a gap in the solar-angle readings."],
  ] as const)("names the %s series when the selected time is in a gap", async (track, message) => {
    vi.stubGlobal("fetch", vi.fn<typeof fetch>(
      async () => new Response(JSON.stringify(investigation(true))),
    ));
    const { document } = await openInvestigation(new AbortController().signal);
    render(<SourceObservations document={document} domain={document.snapshot.window_ms}
      selection={{ kind: "time", track, time: DAY_MS + 120_000, inGap: true }}
      channelIndex={0} currents={[]} angles={[]} preferredTrack="current" onTrackChange={vi.fn()}
      headingId="records" headingRef={null} onSelect={vi.fn()} />);

    const source = screen.getByRole("region", { name: "Source records" });
    expect(within(source).getByText(message, { exact: true })).toBeVisible();
    expect(within(source).getByText("00:02:00", { exact: false })).toBeVisible();
  });

  it("keeps the first available angle when returning from an eclipse without current samples", async () => {
    const example = investigation(false);
    const angle = DAY_MS + 33 * MINUTE_MS + 11_000;
    const current = DAY_MS + 8_454;
    await openCase({
      ...example,
      snapshot: {
        ...example.snapshot,
        currents: [[current, 0.1, 0.2, 0.3]],
        angles: [[angle, 90, 0, 90, 90], [angle + MINUTE_MS, 91, 0, 90, 90]],
      },
      results: {
        ...example.results,
        geometry: { ...example.results.geometry, evaluated: 2, supported_at_ms: angle },
        coverage: {
          ...example.results.coverage, day_angle_rows: 2, matched_current_rows: 0,
          largest_offset_ms: null, alignment: [[current, null, null]],
        },
      },
    });

    fireEvent.click(screen.getByRole("button", { name: /^Investigate eclipse 1 / }));
    const sourceTime = () => within(screen.getByRole("region", { name: "Source records" })).getByRole("time");
    expect(sourceTime()).toHaveAttribute("datetime", "2009-04-15T00:33:11.000Z");

    fireEvent.click(screen.getByRole("button", { name: "Back to comparison" }));
    await openDayTimeline();
    expect(sourceTime()).toHaveAttribute("datetime", "2009-04-15T00:33:11.000Z");
    expect(screen.getByText("Solar-angle sample", { exact: true })).toBeVisible();
    expect(screen.getByRole("combobox", { name: "Browse samples" })).toHaveValue("current");
  });

  it("keeps the eclipse view when supporting angles fall at the start of its ten-minute margin", async () => {
    const example = investigation(false);
    const angle = DAY_MS + 32 * MINUTE_MS;
    await openCase({
      ...example,
      snapshot: { ...example.snapshot, angles: [[angle, 90, 0, 90, 90]] },
      results: {
        ...example.results,
        geometry: { ...example.results.geometry, supported_at_ms: angle },
        coverage: {
          ...example.results.coverage, matched_current_rows: 0, largest_offset_ms: null,
          alignment: [[DAY_MS + 42 * MINUTE_MS, null, null]],
        },
      },
    });

    fireEvent.click(screen.getByRole("button", { name: /^Investigate eclipse 1 / }));
    fireEvent.click(screen.getByRole("button", { name: "Show supporting axis angles" }));
    expect(screen.getByRole("button", { name: /^Eclipse 1 / })).toHaveAttribute("aria-pressed", "true");
    const source = within(screen.getByRole("region", { name: "Source records" }));
    expect(source.getByRole("time")).toHaveAttribute("datetime", "2009-04-15T00:32:00.000Z");
  });

  it("opens the first current sample after a gap with an unavailable reading", async () => {
    const example = investigation(false);
    const gapStart = DAY_MS + MINUTE_MS;
    const gapEnd = DAY_MS + 3 * MINUTE_MS;
    const following = gapEnd + 30_000;
    await openCase({
      ...example,
      snapshot: {
        ...example.snapshot,
        currents: [[gapStart, 0.1, 0.2, 0.3], [gapEnd, null, 0.2, 0.3], [following, 0.4, 0.2, 0.3]],
      },
      results: {
        ...example.results,
        coverage: {
          ...example.results.coverage,
          day_current_rows: 3, matched_current_rows: 0, largest_offset_ms: null,
          alignment: [gapStart, gapEnd, following].map(time => [time, null, null]),
          current_gaps_ms: [[gapStart, gapEnd]],
        },
      },
    });

    await openDayTimeline();
    const controls = screen.getByRole("group", { name: "Current sample controls" });
    Object.defineProperty(controls.parentElement!, "scrollIntoView", { value: vi.fn() });
    fireEvent.click(screen.getByRole("button", { name: "Show the first current sample after the gap" }));
    const source = within(screen.getByRole("region", { name: "Source records" }));
    expect(source.getByRole("heading")).toHaveFocus();
    expect(source.getByRole("time")).toHaveAttribute("datetime", "2009-04-15T00:03:00.000Z");
    expect(source.getByText("Unavailable", { exact: true })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Next current sample" }));
    expect(source.getByRole("time")).toHaveAttribute("datetime", "2009-04-15T00:03:30.000Z");
    expect(source.getByText("0.4 A", { exact: true })).toBeVisible();
  });

  it("reports the two daily durations using the EVTF total clipped by Python", async () => {
    const example = investigation(true);
    // Two minutes of the first penumbra fall before the UTC day.
    example.results.eclipses[0].penumbra_ms = [DAY_MS - 120_000, DAY_MS + 2_284_000];
    example.results.daily_eclipse_context.evtf_mars_penumbra_ms_in_day = 4_678_000;
    await openCase(example);
    const provenance = screen.getByText("Source and licence", { exact: true });
    fireEvent.click(provenance);
    const details = within(provenance.closest("details")!);
    expect(details.getByText("LTDATA daily eclipse duration").nextElementSibling).toHaveTextContent("40 min 4 s");
    expect(details.getByText("EVTF Mars penumbra total").nextElementSibling).toHaveTextContent("77 min 58 s");
    expect(details.getByText(/The reason the two values differ is unknown/)).toBeVisible();
    expect(screen.queryByText(/differ from the bundled ESA excerpt/)).toBeNull();
  });

  it("states visibly when the observations differ from the bundled excerpt", async () => {
    await openCase(investigation(false));
    expect(screen.getByText(/These observations differ from the bundled ESA excerpt/)).toBeTruthy();
    expect(screen.getByText("Differs from the bundled snapshot")).toBeTruthy();
  });

  it("dates a penumbra that crosses midnight and distinguishes missing full-shadow markers", async () => {
    const example = investigation(false);
    const start = DAY_MS - 200_000;
    const end = DAY_MS + 10 * MINUTE_MS;
    const unavailable = { count: 0, mean_a: null, median_a: null, min_a: null, max_a: null };
    const noCoverage = { rows: 0, coverage: "unavailable", channels: Object.fromEntries(CHANNELS.map(id => [id, unavailable])) };
    await openCase({
      ...example,
      snapshot: {
        ...example.snapshot,
        currents: [], angles: [],
        events: [[start, "MAR_PENUMBRA_START"], [DAY_MS + MINUTE_MS, "MAR_UMBRA_START"], [end, "MAR_PENUMBRA_END"]],
      },
      results: {
        ...example.results,
        eclipses: [{
          ...eclipse(start, end - start, 0), penumbra_markers: [0, 2], umbra_ms: [], umbra_markers: [],
          before: { ...noCoverage, windows_ms: [[start - 10 * MINUTE_MS, start]] },
          umbra: { ...noCoverage, windows_ms: [] },
          after: { ...noCoverage, windows_ms: [[end, end + 10 * MINUTE_MS]] },
        }],
        eclipse_check: {
          status: "insufficient", paired_phases: 1,
          issues: [{ status: "insufficient", code: "ending_boundary_missing", marker_indices: [1] }],
        },
        daily_eclipse_context: { ltdata_minutes: null, evtf_mars_penumbra_ms_in_day: end - DAY_MS },
      },
    });

    expect(screen.getByText("1 complete Mars penumbra interval")).toBeVisible();
    const firstEclipse = within(screen.getByRole("table")).getAllByRole("row")[1];
    expect(within(firstEclipse).getByRole("cell", { name: /No paired interval/ })).toHaveTextContent("0 samples");
    fireEvent.click(within(firstEclipse).getByRole("button", { name: "Investigate eclipse 1 at 14 Apr 23:56:40.000 UTC" }));
    expect(screen.getByRole("button", { name: "Eclipse 1 14 Apr 23:56:40 UTC" })).toHaveFocus();
    expect(screen.getByRole("button", { name: "Penumbra entry 14 Apr 23:56:40 UTC" })).toBeVisible();
    expect(screen.getByText("14 Apr 23:46:40–00:20:00 UTC")).toBeVisible();
    expect(screen.getByText("14 Apr 23:46:40–14 Apr 23:56:40 UTC")).toBeVisible();
    expect(within(screen.getByRole("region", { name: "Full shadow" }))
      .getByText("No paired full-shadow interval is available.")).toBeVisible();
  });

  it("distinguishes channel statistics from window coverage in the comparison table", async () => {
    const example = investigation(false);
    const [first, second] = example.results.eclipses;
    const unavailable = { count: 0, mean_a: null, median_a: null, min_a: null, max_a: null };
    await openCase({
      ...example,
      results: {
        ...example.results,
        eclipses: [{
          ...first,
          before: {
            ...first.before,
            coverage: "partial",
            channels: {
              ...first.before.channels,
              NPWD2372: { ...first.before.channels.NPWD2372, mean_a: 0.2123456789 },
              NPWD2721: unavailable,
            },
          },
          umbra: {
            ...first.umbra,
            channels: {
              ...first.umbra.channels,
              NPWD2372: { count: 1, mean_a: 0, median_a: 0, min_a: 0, max_a: 0 },
            },
          },
          after: {
            ...first.after, rows: 0, coverage: "unavailable",
            channels: { NPWD2372: unavailable, NPWD2721: unavailable, NPWD2771: unavailable },
          },
        }, second],
      },
    });

    const table = screen.getByRole("table", { name: /Mean current · NPWD2372/ });
    const [, row] = within(table).getAllByRole("row");
    const [before, umbra, after] = within(row).getAllByRole("cell");
    expect(screen.getByRole("region", { name: "Comparison across Mars eclipses" })).toHaveAccessibleDescription(
      /Means and counts use the selected channel\. Coverage spans all three channels in each window\./,
    );
    expect(table).toHaveAccessibleName("Mean current · NPWD2372 Entry and exit refer to penumbra.");
    expect(before).toHaveTextContent("0.2123 A");
    expect(within(before).getByText("1 sample", { exact: true })).toBeVisible();
    expect(within(before).getByText("Partial coverage")).toBeVisible();
    expect(within(umbra).getByText("0 A", { exact: true })).toBeVisible();
    expect(umbra.querySelector(".mars-mean-scale > span")).toHaveStyle({ width: "0%" });
    expect(after.querySelector(".mars-mean-scale")).toBeNull();
    expect(within(umbra).getByText("1 sample", { exact: true })).toBeVisible();
    expect(after).toHaveTextContent("Unavailable");
    expect(within(after).getByText("0 samples")).toBeVisible();
    expect(within(after).getByText("No coverage")).toBeVisible();
    const digits = screen.getByRole("checkbox", { name: "Show more digits" });
    const accuracyNote = "Extra digits show the calculated mean. Measurement accuracy depends on the source readings.";
    expect(screen.queryByText(accuracyNote)).not.toBeInTheDocument();
    fireEvent.click(digits);
    expect(digits).toHaveAccessibleDescription(accuracyNote);
    expect(before).toHaveTextContent("0.2123456789 A");
    fireEvent.click(screen.getByRole("button", { name: /^Investigate eclipse 1/ }));
    fireEvent.click(screen.getByRole("button", { name: "Comparison" }));
    expect(screen.getByRole("checkbox", { name: "Show more digits" })).toBeChecked();
    expect(screen.getByText("0.2123456789 A", { exact: true })).toBeVisible();
    fireEvent.change(screen.getByRole("combobox", { name: "Thermal current channel" }), { target: { value: "1" } });
    expect(screen.getByRole("table", { name: /Mean current · NPWD2721/ })).toBeVisible();
    const [, nextRow] = within(screen.getByRole("table")).getAllByRole("row");
    const newBefore = within(nextRow).getAllByRole("cell")[0];
    expect(newBefore).toHaveTextContent("Unavailable");
    expect(newBefore).toHaveTextContent("Partial coverage");
  });

  it("shows negative and positive means on opposite sides of zero even at the finite limits", async () => {
    const example = investigation(false);
    const [first] = example.snapshot.currents[0];
    const limit = Number.MAX_VALUE;
    example.snapshot.currents = [[first, -limit, 0, 0], [first + 1000, limit, 0, 0]];
    const { before, umbra } = example.results.eclipses[0];
    before.channels.NPWD2372.mean_a = -limit;
    umbra.channels.NPWD2372.mean_a = limit;
    await openCase(example);

    const cells = screen.getAllByRole("cell");
    expect(cells[0].querySelector(".mars-mean-scale > span")).toHaveStyle({ left: "0%", width: "50%" });
    expect(cells[1].querySelector(".mars-mean-scale > span")).toHaveStyle({ left: "50%", width: "50%" });
    expect(cells[0].querySelector(".mars-mean-zero")).toHaveStyle({ left: "50%" });
  });

  it("plots extreme finite currents at the top and bottom with zero between them", async () => {
    const example = investigation(false);
    const [first] = example.snapshot.currents[0];
    example.snapshot.currents = [
      [first, Number.MAX_VALUE, 0.2, 0.3],
      [first + 15_000, 0, 0.2, 0.3],
      [first + 30_000, -Number.MAX_VALUE, 0.2, 0.3],
    ];
    await openCase(example);
    await openDayTimeline();

    const chart = screen.getByRole("img", { name: "NPWD2372 current chart in amperes" });
    expect(chart.querySelector(".mars-trace")).toHaveAttribute("d", "M23.33 3.00h0 L23.47 55.00 L23.61 107.00");
    const figure = chart.closest("figure")!;
    expect(figure.querySelector("sup")).toHaveTextContent("308");
    expect([...figure.querySelectorAll(".mars-y-ticks > span")].map(label => label.textContent))
      .toEqual(["1.798", "0", "-1.798"]);
  });

  it("positions measurements against labelled value ticks, including recorded angles above 180 degrees", async () => {
    const example = investigation(false);
    const [first] = example.snapshot.currents[0];
    example.snapshot.currents = [[first, 0.2, 0.2, 0.3], [first + 32_000, 0.379161, 0.2, 0.3]];
    example.snapshot.angles = [[first, 90, 105, 210, 0]];
    await openCase(example);
    await openDayTimeline();

    const current = screen.getByRole("img", { name: "NPWD2372 current chart in amperes" });
    const angles = screen.getByRole("img", { name: "Solar panel and spacecraft-axis angles in degrees" });
    for (const [chart, labels, units] of [
      [current, ["0.4", "0.2", "0"], "Amperes (A)"],
      [angles, ["210", "105", "0"], "Degrees (°)"],
    ] as const) {
      expect(chart.closest("figure")!.querySelector("figcaption")).toHaveTextContent(units);
      expect([...chart.parentElement!.querySelectorAll(".mars-y-ticks > span")].map(label => label.textContent))
        .toEqual(labels);
      expect([...chart.querySelectorAll(".mars-value-grid")].map(line => line.getAttribute("y1")))
        .toEqual(["3", "55", "107"]);
    }
    expect(current.querySelector(".mars-trace")?.getAttribute("d")).toMatch(/^M23\.33 55\.00h0/);
    expect(angles.querySelector(".mars-angle-1")).toHaveAttribute("d", "M23.33 55.00h0");
    expect(angles.querySelector(".mars-angle-2")).toHaveAttribute("d", "M23.33 3.00h0");
  });

  it("breaks the current trace at a reported gap and a null reading", async () => {
    const example = investigation(false);
    const [first] = example.snapshot.currents[0];
    const currents: Sample[] = [
      [first, 0.1, 0.2, 0.3],
      [first + 32_000, 0.2, 0.2, 0.3],
      [first + 128_000, 0.3, 0.2, 0.3],
      [first + 160_000, 0.2, 0.2, 0.3],
      [first + 192_000, null, 0.2, 0.3],
      [first + 224_000, 0.1, 0.2, 0.3],
    ];
    await openCase({
      ...example,
      snapshot: { ...example.snapshot, currents },
      results: {
        ...example.results,
        coverage: { ...example.results.coverage, current_gaps_ms: [[first + 32_000, first + 128_000]] },
      },
    });
    await openDayTimeline();

    const chart = screen.getByRole("img", { name: "NPWD2372 current chart in amperes" });
    const path = chart.querySelector(".mars-trace")?.getAttribute("d");
    expect(path?.match(/[ML]/g)).toEqual(["M", "L", "M", "L", "M"]);
    expect(chart.querySelector(".mars-gap")).toBeInTheDocument();
  });

  it("uses separate pointing tracks for overlaps and marks only shared boundaries", async () => {
    const example = investigation(false);
    const start = DAY_MS + 45 * MINUTE_MS;
    const pointings: Pointing[] = [
      [start, start + 3000, "SLEW", false],
      [start, start + 1000, "SLEW", true],
      [start + 1000, start + 2000, "SLEW", false],
      [start + 4000, start + 5000, "SLEW", false],
    ];
    await openCase({ ...example, snapshot: { ...example.snapshot, pointings } });
    await openDayTimeline();

    const lanes = screen.getAllByRole("img", { name: "SLEW pointing intervals" });
    expect(lanes).toHaveLength(2);
    expect(lanes[0].querySelectorAll(".mars-pointing")).toHaveLength(2);
    expect(lanes[0].querySelector(".mars-pointing-divider")).not.toBeInTheDocument();
    const bars = lanes[1].querySelectorAll(".mars-pointing");
    expect(bars).toHaveLength(2);
    expect(lanes[1].querySelector(".mars-pointing title")).toHaveTextContent(
      "SLEW · 2009-04-15 00:45:00.000 UTC to 2009-04-15 00:45:01.000 UTC",
    );
    const dividers = lanes[1].querySelectorAll(".mars-pointing-divider");
    expect(dividers).toHaveLength(1);
    const [divider] = dividers;
    expect(divider).toHaveAttribute("x1", bars[1].getAttribute("x"));
    expect(divider).toHaveAttribute("x2", bars[1].getAttribute("x"));
    const width = Number(divider.getAttribute("stroke-width"));
    const narrower = Math.min(...Array.from(bars, bar => Number(bar.getAttribute("width"))));
    expect(width).toBeGreaterThan(0);
    expect(width).toBeLessThanOrEqual(narrower / 2);
  });

  it("offers a disclosure for extra tracks in a reopened investigation", async () => {
    const example = investigation(false);
    const start = DAY_MS + 45 * MINUTE_MS;
    const pointings: Pointing[] = Array.from({ length: 10 }, (_, index) =>
      [start, start + 1000 * (index + 1), "SLEW", false]);
    await openCase({ ...example, snapshot: { ...example.snapshot, pointings } });
    await openDayTimeline();

    const summary = screen.getByText("Show 2 more pointing tracks", { exact: true });
    const details = summary.closest("details")!;
    expect(details).not.toHaveAttribute("open");
    expect(details.querySelectorAll(".mars-pointing")).toHaveLength(2);
  });

  it("reports an incomplete penumbra interval when reopening an investigation", async () => {
    const example = investigation(false);
    const incomplete = {
      ...example,
      snapshot: { ...example.snapshot, events: [[DAY_MS + 42 * MINUTE_MS, "MAR_PENUMBRA_START"]] },
      results: {
        ...example.results,
        eclipses: [],
        eclipse_check: {
          status: "insufficient", paired_phases: 0,
          issues: [{ status: "insufficient", code: "ending_boundary_missing", marker_indices: [0] }],
        },
        daily_eclipse_context: { ltdata_minutes: null, evtf_mars_penumbra_ms_in_day: 0 },
      },
    };
    vi.stubGlobal("fetch", vi.fn<typeof fetch>().mockResolvedValueOnce(new Response(JSON.stringify(incomplete))));
    render(<MarsInvestigation active />);
    fireEvent.change(screen.getByLabelText("Investigation file"), {
      target: { files: [new File([JSON.stringify(incomplete)], "incomplete.json")] },
    });

    await screen.findByText("Investigation evidence rechecked.");
    expect(screen.getByText("No complete Mars penumbra interval is available for this window.")).toBeVisible();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    expect(screen.getByRole("group", { name: "Synchronised timeline in UTC" })).toBeVisible();
    const provenance = screen.getByText("Source and licence", { exact: true });
    fireEvent.click(provenance);
    const details = within(provenance.closest("details")!);
    expect(details.getByText("LTDATA daily eclipse duration").nextElementSibling).toHaveTextContent("Unavailable");
    expect(details.getByText("EVTF Mars penumbra total").nextElementSibling).toHaveTextContent("No complete interval in this day");
    expect(details.queryByText(/reason the two values differ/)).not.toBeInTheDocument();
  });

  it("lists each full-shadow interval separately", async () => {
    const example = investigation(false);
    const first = example.results.eclipses[0];
    const windows = [
      [DAY_MS + 43 * MINUTE_MS, DAY_MS + 50 * MINUTE_MS],
      [DAY_MS + 51 * MINUTE_MS, DAY_MS + 61 * MINUTE_MS],
    ];
    first.umbra_ms = windows;
    first.umbra.windows_ms = windows;
    await openCase(example);
    fireEvent.click(screen.getByRole("button", { name: /^Investigate eclipse 1/ }));

    const shadow = within(screen.getByRole("region", { name: "Full shadow" }));
    expect(shadow.getAllByRole("listitem").map(item => item.textContent)).toEqual([
      "00:43:00–00:50:00 UTC", "00:51:00–01:01:00 UTC",
    ]);
  });

  it("keeps milliseconds in eclipse markers and statistics intervals", async () => {
    const example = investigation(false);
    const second = DAY_MS + 60 * MINUTE_MS;
    const penumbraStart = second - 2 * MINUTE_MS + 123;
    const penumbraEnd = second + 2 * MINUTE_MS;
    const shadowStart = second + 200;
    const shadowEnd = second + 800;
    example.snapshot.events = [
      [penumbraStart, "MAR_PENUMBRA_START"], [shadowStart, "MAR_UMBRA_START"],
      [shadowEnd, "MAR_UMBRA_END"], [penumbraEnd, "MAR_PENUMBRA_END"],
    ];
    example.snapshot.currents = [[second + 500, 0.2, 0.2, 0.2]];
    example.results.eclipses = [{
      ...eclipse(penumbraStart, penumbraEnd - penumbraStart, 0),
      umbra_ms: [[shadowStart, shadowEnd]],
      umbra: phase(shadowStart, shadowEnd),
    }];
    await openCase(example);
    fireEvent.click(screen.getByRole("button", { name: "Investigate eclipse 1 at 00:58:00.123 UTC" }));
    expect(screen.getByRole("button", { name: "Eclipse 1 00:58:00.123 UTC" })).toHaveFocus();

    const markers = within(screen.getByRole("group", { name: "Recorded eclipse markers" }));
    expect(markers.getAllByRole("button").map(button => button.textContent)).toEqual([
      "Penumbra entry 00:58:00.123 UTC", "Umbra entry 01:00:00.200 UTC",
      "Umbra exit 01:00:00.800 UTC", "Penumbra exit 01:02:00 UTC",
    ]);
    const shadow = within(screen.getByRole("region", { name: "Full shadow" }));
    expect(shadow.getByRole("listitem")).toHaveTextContent("01:00:00.200–01:00:00.800 UTC");
    expect(shadow.getByText("1 sample", { exact: true })).toBeVisible();
    const before = within(screen.getByRole("region", { name: "Before penumbra" }));
    expect(before.getByRole("listitem")).toHaveTextContent("00:48:00.123–00:58:00.123 UTC");

    const record = within(screen.getByRole("region", { name: "Source records" }));
    expect(record.getByText("Eclipse 1 · Full shadow")).toBeVisible();
    fireEvent.click(markers.getByRole("button", { name: /Umbra entry/ }));
    expect(record.getByText("Eclipse 1 · Full shadow")).toBeVisible();
    fireEvent.click(markers.getByRole("button", { name: /Umbra exit/ }));
    expect(record.getByText("Eclipse 1 · Penumbra interval")).toBeVisible();
    fireEvent.click(markers.getByRole("button", { name: /Penumbra exit/ }));
    expect(record.queryByText("Recorded eclipse interval")).toBeNull();
  });

  it("distinguishes conflicting eclipse markers recorded at the same time", async () => {
    const example = investigation(false);
    const [time] = example.snapshot.events[0];
    await openCase({
      ...example,
      snapshot: { ...example.snapshot, events: [[time, "MAR_PENUMBRA_START"], [time, "MAR_PENUMBRA_END"]] },
      results: {
        ...example.results,
        eclipses: [],
        eclipse_check: {
          status: "inconsistent",
          paired_phases: 0,
          issues: [{ status: "inconsistent", code: "nonpositive_duration", marker_indices: [0, 1] }],
        },
        daily_eclipse_context: { ...example.results.daily_eclipse_context, evtf_mars_penumbra_ms_in_day: 0 },
      },
    });

    const records = within(screen.getByRole("region", { name: "Source records" }));
    const heading = records.getByRole("heading", { name: "Source records" });
    const controls = screen.getByRole("group", { name: "Current sample controls" });
    const scroll = vi.fn();
    Object.defineProperty(controls.parentElement!, "scrollIntoView", { value: scroll });
    for (const label of ["MAR_PENUMBRA_START", "MAR_PENUMBRA_END"]) {
      fireEvent.click(screen.getByRole("button", { name: "Show " + label + " at 00:42:00.000 UTC" }));
      expect(records.getByText(label, { exact: true })).toBeVisible();
      expect(heading).toHaveFocus();
    }
    expect(scroll).toHaveBeenCalledTimes(2);
  });

  it("focuses the source heading when there are no measurement samples", async () => {
    const example = investigation(false);
    example.snapshot.currents = [];
    example.snapshot.angles = [];
    await openCase(example);
    fireEvent.click(screen.getByRole("button", { name: /^Investigate eclipse 1/ }));

    const records = within(screen.getByRole("region", { name: "Source records" }));
    const heading = records.getByRole("heading", { name: "Source records" });
    const scroll = vi.fn();
    Object.defineProperty(heading, "scrollIntoView", { value: scroll });
    fireEvent.click(screen.getByRole("button", { name: "Umbra entry 00:42:00.001 UTC" }));

    expect(screen.queryByRole("group", { name: "Current sample controls" })).not.toBeInTheDocument();
    expect(heading).toHaveFocus();
    expect(records.getByRole("time")).toHaveTextContent("2009-04-15 00:42:00.001 UTC");
    expect(scroll).toHaveBeenCalledOnce();
  });

  it("can step through solar-angle rows containing no measurements and return to missing current readings", async () => {
    const example = investigation(false);
    const [start] = example.snapshot.currents[0];
    await openCase({
      ...example,
      snapshot: {
        ...example.snapshot,
        currents: [[start, 0.1, 0.2, 0.3], [start + 32_000, null, 0.2, 0.3]],
        angles: [[start, 90, 0, 90, 90], [start + 15_000, null, null, null, null]],
      },
      results: {
        ...example.results,
        coverage: { ...example.results.coverage, alignment: [[start, start, 0], [start + 32_000, null, null]] },
      },
    });
    await openDayTimeline();
    const records = within(screen.getByRole("region", { name: "Source records" }));
    const relation = records.getByText("(same time)");
    expect(relation).toBeVisible();
    expect(relation.closest("dd")).toHaveTextContent("0 s (same time)");
    const series = screen.getByRole("combobox", { name: "Browse samples" });

    fireEvent.change(series, { target: { value: "angle" } });
    expect(records.getByText("Solar-angle sample", { exact: true })).toBeVisible();
    expect(screen.getByRole("slider", { name: "Solar-angle sample" })).toHaveAttribute(
      "aria-valuetext", "2009-04-15 00:42:00.000 UTC",
    );
    fireEvent.click(screen.getByRole("button", { name: "Next solar-angle sample" }));
    expect(records.getByText("Panel unavailable", { exact: true })).toBeVisible();
    expect(records.getByText("X unavailable", { exact: true })).toBeVisible();

    fireEvent.change(series, { target: { value: "current" } });
    expect(screen.getByRole("slider", { name: "Current sample" })).toHaveAttribute(
      "aria-valuetext", "Selected time 2009-04-15 00:42:15.000 UTC",
    );
    fireEvent.click(screen.getByRole("button", { name: "Next current sample" }));
    expect(records.getByText("Unavailable", { exact: true })).toBeVisible();
    expect(records.getByText("No solar-angle measurement within 30 s.")).toBeVisible();
  });

  it("keeps the first displayed solar angle when opening an eclipse without current samples", async () => {
    const example = investigation(false);
    example.snapshot.currents = [];
    // The retained context includes an angle from the previous UTC day.
    example.snapshot.angles.unshift([DAY_MS - 10_000, 89, 0, 90, 90]);
    await openCase(example);
    await openDayTimeline();
    expect(screen.queryByRole("slider", { name: "Current sample" })).not.toBeInTheDocument();
    expect(screen.getByRole("slider", { name: "Solar-angle sample" })).toHaveAttribute(
      "aria-valuetext", "2009-04-15 00:42:00.000 UTC",
    );
    fireEvent.click(screen.getByRole("button", { name: /^Eclipse 1 / }));
    const source = screen.getByRole("region", { name: "Source records" });
    expect(within(source).getByRole("time")).toHaveAttribute("datetime", "2009-04-15T00:42:00.000Z");
  });

  it("draws penumbra entry and exit at the two ends of a current gap", async () => {
    const example = investigation(false);
    const [start, end] = example.results.eclipses[0].penumbra_ms;
    example.snapshot.currents.push([end, 0.2, 0.3, 0.4]);
    await openCase({
      ...example,
      results: {
        ...example.results,
        coverage: { ...example.results.coverage, current_gaps_ms: [[start, end]] },
      },
    });
    await openDayTimeline();
    const plot = screen.getByRole("img", { name: /current chart in amperes/ });
    const gap = plot.querySelector("rect.mars-gap")!;
    const left = Number(gap.getAttribute("x"));
    const right = left + Number(gap.getAttribute("width"));
    const edges = plot.querySelectorAll("rect.mars-gap ~ line.mars-penumbra");
    expect(edges).toHaveLength(2);
    expect(Number(edges[0].getAttribute("x1"))).toBe(left);
    // Reconstructing the right edge from the gap width can introduce rounding error.
    expect(Number(edges[1].getAttribute("x1"))).toBeCloseTo(right, 8);
  });

  it("can inspect the only angle sample when it shares the selected event time", async () => {
    const example = investigation(false);
    const [time] = example.snapshot.angles[0];
    await openCase({
      ...example,
      snapshot: { ...example.snapshot, currents: [], events: [[time, "MAR_PENUMBRA_START"]] },
      results: {
        ...example.results,
        eclipses: [],
        eclipse_check: {
          status: "insufficient", paired_phases: 0,
          issues: [{ status: "insufficient", code: "ending_boundary_missing", marker_indices: [0] }],
        },
        daily_eclipse_context: { ltdata_minutes: null, evtf_mars_penumbra_ms_in_day: 0 },
      },
    });
    const controls = screen.getByRole("group", { name: "Solar-angle sample controls" });
    const scroll = vi.fn();
    Object.defineProperty(controls.parentElement!, "scrollIntoView", { value: scroll });
    fireEvent.click(screen.getByRole("button", { name: "Show MAR_PENUMBRA_START at 00:42:00.000 UTC" }));
    const slider = screen.getByRole("slider", { name: "Solar-angle sample" });
    expect(slider).toHaveAttribute("aria-valuetext", "Selected time 2009-04-15 00:42:00.000 UTC");
    for (const step of ["Previous", "Next"]) {
      expect(screen.getByRole("button", { name: step + " solar-angle sample" })).toHaveAttribute("aria-disabled", "true");
    }

    const records = within(screen.getByRole("region", { name: "Source records" }));
    fireEvent.click(records.getByRole("button", { name: "Inspect solar-angle sample at this time" }));
    expect(records.getByText("Panel 90°")).toBeVisible();
    expect(records.getByRole("heading", { name: "Source records" })).toHaveFocus();
    expect(slider).toHaveAttribute("aria-valuetext", "2009-04-15 00:42:00.000 UTC");
    expect(scroll).toHaveBeenCalledTimes(2);
  });

  it("steps past a sample at the marker time and stays inside the eclipse view", async () => {
    const example = investigation(false);
    const [entry, exit] = example.results.eclipses[0].penumbra_ms;
    const { before_and_after_ms: margin } = example.configuration;
    const start = entry - margin;
    const end = exit + margin;
    example.snapshot.currents = [start - 1, start, entry + 1, end - 1, end]
      .map(time => [time, 0.1, 0.2, 0.3]);
    await openCase(example);
    fireEvent.click(screen.getByRole("button", { name: /^Investigate eclipse 1/ }));

    const controls = screen.getByRole("group", { name: "Current sample controls" });
    const previous = within(controls).getByRole("button", { name: "Previous current sample" });
    const next = within(controls).getByRole("button", { name: "Next current sample" });
    const marker = screen.getByRole("button", { name: "Umbra entry 00:42:00.001 UTC" });
    const scroll = vi.fn();
    Object.defineProperty(controls.parentElement!, "scrollIntoView", { value: scroll });

    fireEvent.click(marker);
    expect(within(controls).getByText("3 samples in this view")).toBeVisible();
    fireEvent.click(previous);
    expect(within(controls).getByText("1 of 3")).toBeVisible();
    expect(previous).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(marker);
    fireEvent.click(next);
    expect(within(controls).getByText("3 of 3")).toBeVisible();
    expect(next).toHaveAttribute("aria-disabled", "true");
    expect(scroll).toHaveBeenCalledTimes(2);
  });

  it("only identifies a retained download after an investigation has opened", async () => {
    vi.stubGlobal("fetch", vi.fn<typeof fetch>()
      .mockRejectedValueOnce(new TypeError())
      .mockResolvedValueOnce(new Response(JSON.stringify(investigation(true))))
      .mockRejectedValueOnce(new TypeError()));
    render(<MarsInvestigation active />);
    const open = screen.getByRole("button", { name: "Open recorded case" });
    const error = "The investigation service is unreachable. Try again.";

    fireEvent.click(open);
    expect((await screen.findByRole("alert")).textContent).toBe(error);
    expect(screen.queryByRole("button", { name: "Download JSON" })).toBeNull();

    fireEvent.click(open);
    const download = await screen.findByRole("button", { name: "Download JSON" });
    expect(screen.queryByRole("alert")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Reload recorded case" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      error + " Showing the previous investigation. Download JSON saves its observations and results.",
    );
    expect(download).toBeEnabled();
  });

  it.each([
    ["a missing eclipse record", [null]],
    ["a marker reference outside the event list", [eclipse(DAY_MS, 2_404_000, 99)]],
  ])("rejects %s and keeps the open investigation", async (_, eclipses) => {
    const valid = investigation(true);
    const incompatible = { ...valid, results: { ...valid.results, eclipses } };
    vi.stubGlobal("fetch", vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(JSON.stringify(valid)))
      .mockResolvedValueOnce(new Response(JSON.stringify(incompatible))));
    render(<MarsInvestigation active />);
    const open = screen.getByRole("button", { name: "Open recorded case" });
    fireEvent.click(open);
    await screen.findByRole("heading", { name: "15 April 2009 UTC" });

    fireEvent.click(open);

    expect(await screen.findByRole("alert")).toHaveTextContent("The investigation uses an unsupported format.");
    expect(screen.getByRole("heading", { name: "15 April 2009 UTC" })).toBeVisible();
  });

  it("keeps the operation page only when reopening the same snapshot", async () => {
    const example = investigation(true);
    const start = DAY_MS + 42 * MINUTE_MS;
    const pointings: Pointing[] = Array.from({ length: 8 }, (_, i) =>
      [start + i * 1000, start + (i + 1) * 1000, "EARTH", false]);
    const original = { ...example, snapshot: { ...example.snapshot, pointings } };
    const shorter = {
      ...original, matches_bundled_snapshot: false, snapshot_sha256: "b".repeat(64),
      snapshot: { ...original.snapshot, pointings: pointings.slice(0, 2) },
    };
    await openCase(original);
    await openDayTimeline();
    fireEvent.click(screen.getByRole("button", { name: "Last" }));
    const range = () => screen.getByRole("status", { name: "Operation records" });
    expect(range()).toHaveTextContent("Pointing 7–8 of 8");

    const openFile = async (document: typeof original) => {
      const json = JSON.stringify(document);
      vi.mocked(fetch).mockResolvedValueOnce(new Response(json));
      fireEvent.change(screen.getByLabelText("Investigation file"), {
        target: { files: [new File([json], "case.json")] },
      });
      await screen.findByText("Investigation evidence rechecked.");
    };
    await openFile(original);
    expect(range()).toHaveTextContent("Pointing 7–8 of 8");

    await openFile(shorter);
    expect(screen.getByRole("button", { name: /^Investigate eclipse 1/ })).toBeVisible();
    await openDayTimeline();
    expect(range()).toHaveTextContent("Pointing 1–2 of 2");
  });

  it("keeps the previous investigation when a reply arrives after switching workflows", async () => {
    const original = investigation(true);
    const replacement = investigation(false);
    let reply: (response: Response) => void = () => { throw new Error("Request not started"); };
    const fetch = vi.fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(new Response(JSON.stringify(original)))
      .mockImplementationOnce(() => new Promise(resolve => { reply = resolve; }));
    vi.stubGlobal("fetch", fetch);
    const { rerender } = render(<MarsInvestigation active />);
    fireEvent.click(screen.getByRole("button", { name: "Open recorded case" }));
    await screen.findByRole("heading", { name: "15 April 2009 UTC" });

    fireEvent.click(screen.getByRole("button", { name: "Reload recorded case" }));
    expect(screen.getByRole("button", { name: "Cancel request" })).toBeVisible();
    const signal = fetch.mock.calls[1][1]?.signal;
    expect(signal?.aborted).toBe(false);
    rerender(<MarsInvestigation active={false} />);
    expect(signal?.aborted).toBe(true);

    await act(async () => { reply(new Response(JSON.stringify(replacement))); });
    rerender(<MarsInvestigation active />);
    expect(screen.getByRole("status", { name: "Investigation status" }))
      .toHaveTextContent("Opening cancelled. The previous investigation is still available.");
    expect(screen.getByRole("heading", { name: "15 April 2009 UTC" })).toBeVisible();
    expect(screen.queryByText(/differ from the bundled ESA excerpt/)).not.toBeInTheDocument();
  });

  it("discards a file read that finishes after switching workflows", async () => {
    const saved = JSON.stringify(investigation(true));
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValueOnce(new Response(saved));
    vi.stubGlobal("fetch", fetch);
    let finishRead: () => void = () => { throw new Error("File not read"); };
    vi.spyOn(FileReader.prototype, "readAsArrayBuffer").mockImplementationOnce(function (this: FileReader) {
      finishRead = () => {
        Object.defineProperty(this, "result", { value: new TextEncoder().encode(saved).buffer });
        this.dispatchEvent(new Event("load"));
      };
    });
    const abort = vi.spyOn(FileReader.prototype, "abort");
    const { rerender } = render(<MarsInvestigation active />);
    fireEvent.click(screen.getByRole("button", { name: "Open recorded case" }));
    await screen.findByRole("heading", { name: "15 April 2009 UTC" });

    fireEvent.change(screen.getByLabelText("Investigation file"), { target: { files: [new File([saved], "case.json")] } });
    expect(screen.getByRole("button", { name: "Opening file…" })).toHaveAttribute("aria-disabled", "true");
    rerender(<MarsInvestigation active={false} />);
    await act(async () => { finishRead(); });
    rerender(<MarsInvestigation active />);

    expect(abort).toHaveBeenCalledOnce();
    expect(fetch).toHaveBeenCalledOnce();
    expect(screen.getByRole("status", { name: "Investigation status" }))
      .toHaveTextContent("Opening cancelled. The previous investigation is still available.");
    expect(screen.getByRole("button", { name: "Open JSON" })).toBeEnabled();
  });

  it("displays returned findings and unavailable statistics as part of the investigation", async () => {
    const example = investigation(false);
    const [first, ...others] = example.results.eclipses;
    const [angleTime] = example.snapshot.angles[0];
    const laterAngleTimes = [angleTime + MINUTE_MS, angleTime + 2 * MINUTE_MS];
    const unavailable = { count: 0, mean_a: null, median_a: null, min_a: null, max_a: null };
    const reopened = {
      ...example,
      snapshot: {
        ...example.snapshot,
        angles: [[angleTime, 90, 0, 0, 0], ...laterAngleTimes.map(time => [time, 90, -1, 90, 90])],
      },
      results: {
        ...example.results,
        eclipses: [{ ...first, umbra: {
          ...first.umbra, coverage: "partial", channels: { ...first.umbra.channels, NPWD2372: unavailable },
        } }, ...others],
        eclipse_check: {
          ...example.results.eclipse_check, status: "insufficient",
          issues: [{ status: "insufficient", code: "ending_boundary_missing", marker_indices: [0] }],
        },
        geometry: {
          ...example.results.geometry, status: "inconsistent",
          inconsistent_ms: [angleTime], out_of_range_ms: laterAngleTimes,
        },
        coverage: { ...example.results.coverage, day_angle_rows: 3 },
      },
    };
    vi.stubGlobal("fetch", vi.fn<typeof globalThis.fetch>().mockResolvedValueOnce(new Response(JSON.stringify(reopened))));
    render(<MarsInvestigation active />);
    fireEvent.change(screen.getByLabelText("Investigation file"), {
      target: { files: [new File(["{}"], "review.json")] },
    });
    await screen.findByRole("heading", { name: "15 April 2009 UTC" });

    expect(screen.getByRole("status", { name: "Investigation status" }))
      .toHaveTextContent("Investigation evidence rechecked.");
    const checks = within(screen.getByRole("region", { name: "Recorded data checks" }));
    expect(checks.getByText("Insufficient context")).toBeVisible();
    expect(checks.getByText("Inconsistent", { exact: true })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: /^Investigate eclipse 1/ }));
    const summary = within(screen.getByRole("navigation", { name: "Recorded data check summary" }));
    expect(summary.getByRole("link", { name: "Eclipse records Insufficient context" })).toBeVisible();
    expect(summary.getByRole("link", { name: "Axis angles Inconsistent" })).toBeVisible();
    expect(screen.getByText("Angle checks cover the UTC day. Eclipse checks use all retained event records."))
      .toBeVisible();
    expect(screen.getByText(/partial coverage/)).toBeVisible();
    expect(screen.getByText("Statistics unavailable")).toBeVisible();
    expect(screen.getByText("Observations checked for a geometrically consistent Sun direction · 1")).toBeVisible();
    expect(screen.getByText("Axis observations with an angle outside 0–180° · 2")).toBeVisible();
    expect(screen.getByText("Axis observations that fail the geometry check · 1")).toBeVisible();
  });
});
