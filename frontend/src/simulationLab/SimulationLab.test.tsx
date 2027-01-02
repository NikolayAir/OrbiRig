import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import * as downloads from "../downloadEvidence";
import type { CompletedRun } from "./contract";
import { SimulationLab } from "./SimulationLab";

const scenario = {
  document_type: "simulation_run",
  schema_version: 1,
  run_id: "d3fbf72a-9a08-41f8-8230-137c391a041a",
  executed_at: "2026-11-27T10:00:00Z",
  scenario_id: "eps_eclipse",
  configuration: {
    duration_s: 3600, sample_period_s: 60, eclipse_start_s: 600, eclipse_end_s: 3000,
    battery_capacity_j: 360_000, initial_energy_j: 144_000, safe_threshold_j: 108_000,
    sunlight_solar_power_w: 60, nominal_base_load_w: 18, safe_base_load_w: 10,
    nominal_payload_power_w: 12, max_telemetry_age_s: 60,
  },
  target: { id: "orbirig_eps", model_version: 1, telemetry_schema_version: 1 },
  requirements_version: 2,
} as const;

const measured = {
  battery_energy_j: 144_000, solar_power_w: 0, base_load_w: 18, payload_power_w: 12, mode: "NOMINAL",
} as const;

const baseline: CompletedRun = {
  ...scenario,
  fault_profile: "none",
  status: "completed",
  verdict: "PASS",
  diagnostic: null,
  samples: Array.from({ length: 61 }, (_, index) => ({
    ...measured, t_s: index * 60, sampled_at_s: index * 60,
  })),
  checks: [
    ["PWR-001", "Eclipse power and energy balance"],
    ["PWR-002", "SAFE entry and latch"],
    ["PWR-003", "Telemetry age"],
    ["PWR-004", "Payload shutdown in SAFE"],
  ].map(([requirement_id, title]) => ({
    requirement_id, title, outcome: "PASS" as const,
    expected: "Fixed expectations.", actual: "Recorded observations.", evidence_times_s: [],
  })),
};

const faultRun: CompletedRun = {
  ...baseline,
  fault_profile: "payload_stuck_on",
  verdict: "FAIL",
  checks: baseline.checks.map(check =>
    check.requirement_id === "PWR-004" ? { ...check, outcome: "FAIL" } : check),
};

const partialRun = {
  ...baseline,
  scenario_id: "eps_eclipse_partial_shadow",
  schema_version: 2,
  requirements_version: 3,
  target: { ...scenario.target, model_version: 2 },
  configuration: { ...scenario.configuration, umbra_start_s: 780, umbra_end_s: 2820 },
} as const;

function response(document: unknown, status = 200) {
  return new Response(JSON.stringify(document), { status });
}

function selectBinary() {
  fireEvent.change(screen.getByLabelText("Scenario"), { target: { value: "eps_eclipse" } });
}

function showLab() {
  const fetchMock = vi.fn<typeof fetch>();
  vi.stubGlobal("fetch", fetchMock);
  render(<SimulationLab active />);
  // The baseline and fault fixtures above are Binary eclipse records.
  selectBinary();
  return fetchMock;
}

function run() {
  fireEvent.click(screen.getByRole("button", { name: "Run simulation" }));
}

function openSavedRun(text: string) {
  fireEvent.change(screen.getByLabelText("Run evidence file", { selector: "input" }), {
    target: { files: [new File([text], "orbirig-simulation-run.json")] },
  });
}

function deferFileRead(text: string) {
  let finishRead!: () => void;
  vi.spyOn(FileReader.prototype, "readAsArrayBuffer").mockImplementationOnce(function (this: FileReader) {
    finishRead = () => {
      Object.defineProperty(this, "result", { value: new TextEncoder().encode(text).buffer });
      this.dispatchEvent(new Event("load"));
    };
  });
  return () => finishRead();
}

const scrollIntoView = vi.fn();
const matchMedia = vi.fn();

beforeEach(() => {
  // jsdom has no layout; Playwright checks the real scrolling.
  scrollIntoView.mockReset();
  Object.defineProperty(Element.prototype, "scrollIntoView", { configurable: true, value: scrollIntoView });
  matchMedia.mockReset();
  matchMedia.mockReturnValue({ matches: false });
  vi.stubGlobal("matchMedia", matchMedia);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("Simulation Lab response handling", () => {
  it.each([
    ["collection_error", "target_unavailable", "Collection error.", "The bundled EPS target is unavailable."],
    ["collection_error", "target_start_failed", "Collection error.", "The target could not be started."],
    ["collection_error", "target_timed_out", "Collection error.", "The target exceeded its deadline."],
    ["collection_error", "target_output_limit", "Collection error.", "The target exceeded its output limit."],
    ["collection_error", "target_exit_failed", "Collection error.", "The target exited unsuccessfully."],
    ["collection_error", "target_io_failed", "Collection error.", "Communication with the target failed."],
    ["invalid_telemetry", "invalid_telemetry", "Invalid telemetry.", "The target returned invalid telemetry."],
  ])("shows %s with %s as a diagnostic attempt without verification", async (status, code, label, message) => {
    showLab().mockResolvedValueOnce(response({
      ...scenario, fault_profile: "none", status, verdict: null, samples: [], checks: [],
      diagnostic: { code, message },
    }, 502));

    run();
    expect(await screen.findByRole("alert")).toHaveTextContent(label + " " + message);
    expect(screen.getByText("No verification result")).toBeVisible();
    expect(screen.getByRole("button", { name: "Export evidence" })).toBeVisible();
    expect(screen.queryByText("Verification requirements")).toBeNull();
    expect(screen.queryByRole("figure", { name: "Eclipse replay" })).toBeNull();
    expect(screen.queryByRole("link", { name: /^Verification/ })).toBeNull();
  });

  it.each([
    ["invalid_telemetry", "target_timed_out"],
    ["collection_error", "invalid_telemetry"],
    ["collection_error", "unknown_code"],
  ])("rejects %s with diagnostic code %s", async (status, code) => {
    showLab().mockResolvedValueOnce(response({
      ...scenario, fault_profile: "none", status, verdict: null, samples: [], checks: [],
      diagnostic: { code, message: "A diagnostic from the server." },
    }, 502));

    run();
    expect(await screen.findByRole("alert")).toHaveTextContent("did not return compatible run evidence");
  });

  it("identifies the profile of a previous diagnostic after the selection changes", async () => {
    const fetchMock = showLab().mockResolvedValueOnce(response({
      ...scenario, fault_profile: "none", status: "collection_error", verdict: null,
      samples: [], checks: [],
      diagnostic: { code: "target_timed_out", message: "The target exceeded its deadline." },
    }, 502));

    run();
    expect(await screen.findByRole("alert")).toHaveTextContent("Collection error.");
    fireEvent.change(screen.getByRole("combobox", { name: "Fault profile" }), {
      target: { value: "stale_telemetry" },
    });

    const attempt = within(screen.getByRole("region", { name: "Run attempt" }));
    expect(attempt.getByText(/^No fault/)).toBeVisible();
    expect(attempt.getByText("27 Nov 2026, 10:00:00 UTC")).toHaveAttribute("datetime", scenario.executed_at);
    expect(screen.getByText(/to update the result\./)).toHaveTextContent(
      "Showing No fault. Run Stale telemetry to update the result.",
    );
    expect(screen.getByRole("alert")).toHaveTextContent("The target exceeded its deadline.");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("keeps a diagnostic attempt available when the browser rejects a file", async () => {
    const fetchMock = showLab().mockResolvedValueOnce(response({
      ...scenario, fault_profile: "none", status: "collection_error", verdict: null,
      samples: [], checks: [],
      diagnostic: { code: "target_timed_out", message: "The target exceeded its deadline." },
    }, 502));

    run();
    const attempt = within(await screen.findByRole("region", { name: "Run attempt" }));
    await waitFor(() => expect(attempt.getByRole("heading", { name: "Run attempt" })).toHaveFocus());
    const open = screen.getByRole("button", { name: "Open evidence" });
    open.focus();
    openSavedRun(" ".repeat(128 * 1024 + 1));

    expect(open).toHaveAccessibleDescription(/exceeds 128 KiB.*Showing the previous attempt\./);
    expect(open).toHaveFocus();
    expect(attempt.getByRole("alert")).toHaveTextContent("The target exceeded its deadline.");
    expect(attempt.getByText("No verification result")).toBeVisible();
    expect(screen.getByRole("button", { name: "Export evidence" })).toBeEnabled();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("shows a verdict with the four requirement checks", async () => {
    showLab().mockResolvedValueOnce(response(baseline));

    run();
    expect(await screen.findByRole("link", { name: "Verification PASS" })).toBeVisible();
    expect(screen.getAllByRole("button", { name: /^PWR-/ })).toHaveLength(4);
  });

  it("shows a valid leap-day run with fractional seconds", async () => {
    const executedAt = "2028-02-29T12:00:00.123456Z";
    showLab().mockResolvedValueOnce(response({ ...baseline, executed_at: executedAt }));

    run();
    expect(await screen.findByRole("link", { name: "Verification PASS" })).toBeVisible();
    expect(screen.getByText("29 Feb 2028, 12:00:00 UTC")).toHaveAttribute("datetime", executedAt);
  });

  const [firstCheck, ...remainingChecks] = baseline.checks;
  const { nominal_base_load_w: _omitted, ...withoutNominalBaseLoad } = scenario.configuration;
  const unavailableChecks = [{ ...firstCheck, outcome: "UNAVAILABLE" }, ...remainingChecks];

  it("shows a consistent INCONCLUSIVE verdict for a supported model", async () => {
    showLab().mockResolvedValueOnce(response({
      ...baseline,
      verdict: "INCONCLUSIVE",
      checks: unavailableChecks,
    }));

    run();
    expect(await screen.findByRole("link", { name: "Verification INCONCLUSIVE" })).toBeVisible();
    expect(screen.getByRole("button", { name: /PWR-001.*UNAVAILABLE/ })).toBeVisible();
  });

  it.each([
    {
      problem: "the simulator is busy",
      status: 429,
      document: { detail: { code: "simulation_busy", message: "A simulation is already running." } },
      message: "A simulation is already running. Try again shortly.",
    },
    {
      problem: "the reply has an impossible timestamp",
      status: 200,
      document: { ...baseline, executed_at: "2026-02-31T12:00:00Z" },
      message: "The server did not return compatible run evidence.",
    },
  ])("keeps the previous run visible when $problem", async ({ status, document, message }) => {
    showLab()
      .mockResolvedValueOnce(response(baseline))
      .mockResolvedValueOnce(response(document, status));

    openSavedRun(JSON.stringify(baseline));
    const previousVerdict = await screen.findByRole("link", { name: "Verification PASS" });
    const previousTimestamp = screen.getByText("27 Nov 2026, 10:00:00 UTC");
    run();

    expect(await screen.findByRole("alert")).toHaveTextContent(message);
    expect(screen.getByText("Showing the previous run.")).toBeVisible();
    expect(previousVerdict).toBeVisible();
    expect(previousTimestamp).toBeVisible();
    expect(previousTimestamp).toHaveAttribute("datetime", baseline.executed_at);
  });

  it.each([
    { problem: "31 February as the execution date", changes: { executed_at: "2026-02-31T12:00:00Z" } },
    { problem: "29 February in a non-leap year", changes: { executed_at: "2026-02-29T12:00:00Z" } },
    { problem: "a year of zero", changes: { executed_at: "0000-01-01T00:00:00Z" } },
    {
      problem: "seven digits in fractional seconds",
      changes: { executed_at: "2026-11-27T12:00:00.1234567Z" },
    },
    { problem: "a clock time rolled into the next day", changes: { executed_at: "2026-11-27T24:00:00Z" } },
    {
      problem: "a shortened eclipse scenario",
      changes: {
        configuration: { ...scenario.configuration, duration_s: 60, eclipse_start_s: 0, eclipse_end_s: 60 },
        samples: baseline.samples.slice(0, 2),
      },
    },
    {
      problem: "a different SAFE threshold",
      changes: { configuration: { ...scenario.configuration, safe_threshold_j: 100_000 } },
    },
    {
      problem: "a missing scenario power parameter",
      changes: { configuration: withoutNominalBaseLoad },
    },
    {
      problem: "a different telemetry age limit",
      changes: { configuration: { ...scenario.configuration, max_telemetry_age_s: 120 } },
    },
    {
      problem: "an unknown scenario parameter",
      changes: { configuration: { ...scenario.configuration, extra_setting: 1 } },
    },
    {
      problem: "a delivery outside the run",
      changes: { checks: [{ ...firstCheck, evidence_times_s: [3660] }, ...remainingChecks] },
    },
    { problem: "a missing requirement", changes: { checks: baseline.checks.slice(0, -1) } },
    {
      problem: "an unknown requirement",
      changes: { checks: [{ ...firstCheck, requirement_id: "PWR-005" }, ...remainingChecks] },
    },
    { problem: "checks in the wrong order", changes: { checks: [...baseline.checks].reverse() } },
    { problem: "an unsupported requirements version", changes: { requirements_version: 3 } },
    { problem: "historical requirements for a new run", changes: { requirements_version: 1 } },
    {
      problem: "a PASS verdict with a failed check",
      changes: { checks: [{ ...firstCheck, outcome: "FAIL" }, ...remainingChecks] },
    },
    { problem: "a PASS verdict with an unavailable check", changes: { checks: unavailableChecks } },
    { problem: "a FAIL verdict when every check passed", changes: { verdict: "FAIL" } },
    {
      problem: "an INCONCLUSIVE verdict with both a failure and an unavailable check",
      changes: {
        verdict: "INCONCLUSIVE",
        checks: [
          { ...firstCheck, outcome: "UNAVAILABLE" },
          { ...remainingChecks[0], outcome: "FAIL" },
          ...remainingChecks.slice(1),
        ],
      },
    },
    {
      problem: "an unsupported telemetry schema version",
      changes: { target: { ...baseline.target, telemetry_schema_version: 99 } },
    },
    { problem: "a different target ID", changes: { target: { ...baseline.target, id: "another_target" } } },
    { problem: "a different fault profile", changes: { fault_profile: "payload_stuck_on" } },
  ])("rejects a completed reply with $problem", async ({ changes }) => {
    showLab().mockResolvedValueOnce(response({ ...baseline, ...changes }));

    run();
    expect(await screen.findByRole("alert")).toHaveTextContent("did not return compatible run evidence");
    expect(screen.queryByRole("link", { name: /^Verification / })).toBeNull();
  });

  it("rejects an unknown requirements version on inspection", async () => {
    const saved = { ...baseline, requirements_version: 3 };
    showLab().mockResolvedValueOnce(response(saved));
    openSavedRun(JSON.stringify(saved));
    expect(await screen.findByRole("alert")).toHaveTextContent("did not return compatible run evidence");
  });

  it("only compares a reopened v1 baseline with a run checked under v1", async () => {
    const saved = { ...baseline, requirements_version: 1 };
    const previousFault = { ...faultRun, requirements_version: 1 };
    showLab()
      .mockResolvedValueOnce(response(saved))
      .mockResolvedValueOnce(response(faultRun))
      .mockResolvedValueOnce(response(previousFault));

    openSavedRun(JSON.stringify(saved));
    await screen.findByRole("link", { name: "Verification PASS" });
    expect(screen.getByLabelText("Displayed run")).toHaveTextContent("Requirements v1");
    fireEvent.change(screen.getByLabelText("Fault profile"), { target: { value: "payload_stuck_on" } });
    run();
    await screen.findByRole("link", { name: "Verification FAIL" });
    expect(screen.getByLabelText("Displayed run")).toHaveTextContent("Requirements v2");
    expect(screen.queryByRole("checkbox", { name: "Compare with baseline" })).toBeNull();
    const hint = screen.getByText(/This run uses requirements v2 and the baseline uses v1\./);
    expect(hint).toBeVisible();
    expect(hint).toHaveTextContent("Then run the Payload stuck on profile again.");

    openSavedRun(JSON.stringify(previousFault));
    expect(await screen.findByRole("checkbox", { name: "Compare with baseline" })).toBeChecked();
    expect(screen.getByLabelText("Displayed run")).toHaveTextContent("Requirements v1");
  });

  it("directs a reopened v1 fault run to a saved v1 baseline", async () => {
    const savedFault = { ...faultRun, requirements_version: 1 };
    showLab().mockResolvedValueOnce(response(savedFault));

    openSavedRun(JSON.stringify(savedFault));
    await screen.findByRole("link", { name: "Verification FAIL" });
    expect(screen.queryByRole("checkbox", { name: "Compare with baseline" })).toBeNull();
    expect(screen.getByText("To compare, open a passing No fault run for Binary eclipse checked under requirements v1. Then reopen this file."))
      .toBeVisible();
  });

  it("explains how to compare the original v2 file after running a baseline", async () => {
    showLab()
      .mockResolvedValueOnce(response(faultRun))
      .mockResolvedValueOnce(response(baseline))
      .mockResolvedValueOnce(response(faultRun));

    openSavedRun(JSON.stringify(faultRun));
    const hint = await screen.findByText(/To compare, run with No fault/);
    expect(hint).toHaveTextContent("Then reopen this file.");
    run();
    await screen.findByRole("link", { name: "Verification PASS" });
    expect(screen.queryByRole("checkbox", { name: "Compare with baseline" })).toBeNull();
    openSavedRun(JSON.stringify(faultRun));
    expect(await screen.findByRole("checkbox", { name: "Compare with baseline" })).toBeChecked();
  });

  it("rejects a future model paired with the old schema and retains the passing baseline", async () => {
    showLab()
      .mockResolvedValueOnce(response(baseline))
      .mockResolvedValueOnce(response({ ...faultRun, target: { ...faultRun.target, model_version: 2 } }))
      .mockResolvedValueOnce(response(faultRun));

    run();
    await screen.findByRole("link", { name: "Verification PASS" });
    fireEvent.change(screen.getByLabelText("Fault profile"), { target: { value: "payload_stuck_on" } });
    run();

    expect(await screen.findByRole("alert")).toHaveTextContent("did not return compatible run evidence");
    expect(screen.getByRole("link", { name: "Verification PASS" })).toBeVisible();
    expect(screen.queryByRole("checkbox", { name: "Compare with baseline" })).toBeNull();
    run();
    expect(await screen.findByRole("checkbox", { name: "Compare with baseline" })).toBeChecked();
  });

  it("keeps the passing baseline after an inconclusive no-fault run", async () => {
    showLab()
      .mockResolvedValueOnce(response(baseline))
      .mockResolvedValueOnce(response({
        ...baseline, verdict: "INCONCLUSIVE", checks: unavailableChecks,
      }))
      .mockResolvedValueOnce(response(faultRun));

    openSavedRun(JSON.stringify(baseline));
    await screen.findByRole("link", { name: "Verification PASS" });
    run();
    await screen.findByRole("link", { name: "Verification INCONCLUSIVE" });

    fireEvent.change(screen.getByLabelText("Fault profile"), { target: { value: "payload_stuck_on" } });
    run();
    await screen.findByRole("link", { name: "Verification FAIL" });
    expect(screen.getByRole("checkbox", { name: "Compare with baseline" })).toBeChecked();
    expect(within(screen.getByText(/^Baseline 40\.0 Wh/).closest("dd")!).getByText("no difference")).toBeVisible();
  });

  it("uses a newer passing no-fault simulation in place of a reopened baseline", async () => {
    const laterBaseline: CompletedRun = {
      ...baseline,
      run_id: "8a63b6fb-f8b9-40ea-8203-3ce2cb95cc38",
      executed_at: "2026-11-27T11:00:00Z",
      samples: baseline.samples.map(sample =>
        sample.t_s === 3600 ? { ...sample, battery_energy_j: 142_000 } : sample),
    };
    showLab()
      .mockResolvedValueOnce(response(baseline))
      .mockResolvedValueOnce(response(laterBaseline))
      .mockResolvedValueOnce(response(faultRun));

    openSavedRun(JSON.stringify(baseline));
    await screen.findByRole("link", { name: "Verification PASS" });
    run();
    await screen.findByText("27 Nov 2026, 11:00:00 UTC");

    fireEvent.change(screen.getByLabelText("Fault profile"), { target: { value: "payload_stuck_on" } });
    run();
    await screen.findByRole("link", { name: "Verification FAIL" });
    expect(within(screen.getByText("Baseline 39.4 Wh").closest("dd")!).getByText("Δ +0.6 Wh")).toBeVisible();
    expect(screen.queryByText(/^Baseline 40\.0 Wh/)).toBeNull();
  });

  it("reopens saved evidence from another profile without asking for a new run", async () => {
    const savedJson = JSON.stringify(faultRun);
    const fetchMock = showLab().mockResolvedValueOnce(response(faultRun));

    openSavedRun(savedJson);
    expect(await screen.findByRole("heading", { name: "Reopened run" })).toBeVisible();
    expect(screen.getByRole("link", { name: "Verification FAIL" })).toBeVisible();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/simulation/eps/inspect");
    expect(init?.body).toBe(savedJson);
    expect(screen.getByRole("combobox", { name: "Fault profile" })).toHaveValue("none");
    expect(screen.queryByText(/to update the result\./)).toBeNull();
  });

  it("uses a reopened passing no-fault run as the baseline for a new fault run", async () => {
    const savedBaseline: CompletedRun = {
      ...baseline,
      samples: baseline.samples.map(sample =>
        sample.t_s === 3600 ? { ...sample, battery_energy_j: 132_000 } : sample),
    };
    const fetchMock = showLab()
      .mockResolvedValueOnce(response(savedBaseline))
      .mockResolvedValueOnce(response(faultRun));

    openSavedRun(JSON.stringify(savedBaseline));
    const reopened = await screen.findByRole("region", { name: "Reopened run" });
    expect(within(reopened).getByRole("link", { name: "Verification PASS" })).toBeVisible();
    expect(fetchMock).toHaveBeenNthCalledWith(1, "/api/simulation/eps/inspect", expect.anything());

    fireEvent.change(screen.getByLabelText("Fault profile"), { target: { value: "payload_stuck_on" } });
    run();
    await screen.findByRole("link", { name: "Verification FAIL" });
    expect(screen.getByRole("checkbox", { name: "Compare with baseline" })).toBeChecked();
    expect(within(screen.getByText("Baseline 36.7 Wh").closest("dd")!).getByText("Δ +3.3 Wh")).toBeVisible();
    const reference = screen.getByText(/^Baseline: No fault/);
    expect(reference).toHaveTextContent(
      "Baseline: No fault · 27 Nov 2026, 10:00:00 UTC · run d3fbf72a · saved file, rechecked. "
      + "Differences require fresh readings from both runs at the selected time.",
    );
    expect(within(reference).getByText("27 Nov 2026, 10:00:00 UTC"))
      .toHaveAttribute("datetime", savedBaseline.executed_at);
  });

  it("keeps the previous run when the server rejects a saved file", async () => {
    showLab()
      .mockResolvedValueOnce(response(baseline))
      .mockResolvedValueOnce(response({ detail: { code: "invalid_evidence", message: "Inconsistent." } }, 422));

    run();
    const previousVerdict = await screen.findByRole("link", { name: "Verification PASS" });
    openSavedRun(JSON.stringify({ ...faultRun, verdict: "PASS" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("could not validate this run evidence");
    expect(previousVerdict).toBeVisible();
    expect(screen.getByRole("heading", { name: "Run result" })).toBeVisible();
  });

  it("blocks file reads immediately during a run and keeps the new result after a rejected import", async () => {
    let respond!: (reply: Response) => void;
    const fetchMock = showLab()
      .mockResolvedValueOnce(response(baseline))
      .mockReturnValueOnce(new Promise<Response>(resolve => { respond = resolve; }))
      .mockResolvedValueOnce(response({ detail: { code: "invalid_evidence", message: "Inconsistent." } }, 422));
    const readFile = vi.spyOn(FileReader.prototype, "readAsArrayBuffer");
    const editedEvidence = JSON.stringify({ ...faultRun, verdict: "PASS" });

    run();
    await screen.findByRole("link", { name: "Verification PASS" });
    fireEvent.change(screen.getByLabelText("Fault profile"), { target: { value: "payload_stuck_on" } });
    vi.useFakeTimers();
    try {
      run();
      expect(screen.queryByRole("button", { name: "Cancel request" })).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Open evidence" })).toBeDisabled();
      openSavedRun(editedEvidence);
      expect(readFile).not.toHaveBeenCalled();
      expect(fetchMock).toHaveBeenCalledTimes(2);

      await act(async () => respond(response(faultRun)));
    } finally {
      vi.useRealTimers();
    }
    const newVerdict = screen.getByRole("link", { name: "Verification FAIL" });
    expect(screen.getByRole("button", { name: "Open evidence" })).toBeEnabled();

    openSavedRun(editedEvidence);
    expect(await screen.findByRole("alert")).toHaveTextContent("could not validate this run evidence");
    expect(fetchMock).toHaveBeenNthCalledWith(3, "/api/simulation/eps/inspect", expect.anything());
    expect(newVerdict).toBeVisible();
  });

  it("abandons a pending file read when leaving Simulation Lab", async () => {
    const savedJson = JSON.stringify(faultRun);
    const finishRead = deferFileRead(savedJson);
    const abort = vi.spyOn(FileReader.prototype, "abort");
    const fetchMock = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(response(baseline))
      .mockResolvedValueOnce(response(faultRun));
    vi.stubGlobal("fetch", fetchMock);
    const { rerender } = render(<SimulationLab active />);
    selectBinary();

    run();
    const previousVerdict = await screen.findByRole("link", { name: "Verification PASS" });
    openSavedRun(savedJson);
    expect(screen.getByRole("button", { name: "Opening file…" })).toHaveAttribute("aria-disabled", "true");

    rerender(<SimulationLab active={false} />);
    await act(async () => finishRead());
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(abort).toHaveBeenCalledTimes(1);

    rerender(<SimulationLab active />);
    expect(previousVerdict).toBeVisible();
    expect(screen.getByRole("button", { name: "Open evidence" })).toBeEnabled();

    openSavedRun(savedJson);
    const reopened = await screen.findByRole("region", { name: "Reopened run" });
    expect(within(reopened).getByRole("link", { name: "Verification FAIL" })).toBeVisible();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("keeps the previous run when a cancelled evidence check returns late", async () => {
    const savedJson = JSON.stringify(faultRun);
    const finishRead = deferFileRead(savedJson);
    let respond!: (reply: Response) => void;
    const delayed = new Promise<Response>(resolve => { respond = resolve; });
    const fetchMock = showLab()
      .mockResolvedValueOnce(response(baseline))
      .mockReturnValueOnce(delayed);

    run();
    const previousVerdict = await screen.findByRole("link", { name: "Verification PASS" });
    vi.useFakeTimers();
    try {
      openSavedRun(savedJson);
      await act(async () => finishRead());
      expect(screen.getByRole("status")).toHaveTextContent("Checking saved run evidence.");
      expect(fetchMock).toHaveBeenNthCalledWith(2, "/api/simulation/eps/inspect", expect.anything());

      act(() => vi.advanceTimersByTime(500));
      fireEvent.click(screen.getByRole("button", { name: "Cancel request" }));
      expect(fetchMock.mock.calls[1][1]?.signal?.aborted).toBe(true);
      await act(async () => respond(response(faultRun)));

      expect(screen.getByRole("status")).toHaveTextContent("Request cancelled.");
      expect(previousVerdict).toBeVisible();
      expect(screen.queryByRole("heading", { name: "Reopened run" })).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("Simulation Lab unavailable service", () => {
  const unreachable = "The simulation service could not be reached. Check that the server is running and try again.";

  it.each([
    ["a text 502 from a proxy", "Bad Gateway", 502, "text/plain"],
    ["an HTML 502 from a gateway", "<html><body>502</body></html>", 502, "text/html"],
    ["an empty 502", "", 502, "text/plain"],
    ["a 503", "Service Unavailable", 503, "text/plain"],
    ["a 504", "", 504, "text/plain"],
  ])("explains %s as an unreachable service", async (_name, body, status, type) => {
    const fetchMock = showLab();
    fetchMock.mockResolvedValueOnce(new Response(body, { status, headers: { "Content-Type": type } }));
    run();

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(unreachable);
    expect(alert).not.toHaveTextContent("compatible run evidence");
    // Nothing was run, so the same request can be tried again.
    expect(screen.getByRole("button", { name: "Run simulation" })).toHaveAttribute("aria-disabled", "false");
  });

  it("still reports a JSON 502 that is not run evidence as incompatible", async () => {
    showLab().mockResolvedValueOnce(response({ detail: "unexpected" }, 502));
    run();
    expect(await screen.findByRole("alert")).toHaveTextContent("The server did not return compatible run evidence.");
  });

  it("explains an unreachable service when opening a saved run", async () => {
    showLab().mockResolvedValueOnce(new Response("Bad Gateway", { status: 502, headers: { "Content-Type": "text/plain" } }));
    const file = new File(["{}"], "saved.json", { type: "application/json" });
    fireEvent.change(screen.getByLabelText("Run evidence file"), { target: { files: [file] } });
    expect(await screen.findByRole("alert")).toHaveTextContent(unreachable);
  });

  it("keeps the displayed result when the service becomes unreachable", async () => {
    const fetchMock = showLab();
    fetchMock.mockResolvedValueOnce(response(baseline));
    run();
    await screen.findByRole("link", { name: "Verification PASS" });

    fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    fireEvent.change(screen.getByLabelText("Fault profile"), { target: { value: "payload_stuck_on" } });
    run();
    expect(await screen.findByRole("alert")).toHaveTextContent(unreachable);
    expect(screen.getByRole("link", { name: "Verification PASS" })).toBeVisible();
    expect(screen.getByText("Showing the previous run.")).toBeVisible();
  });
});

describe("Simulation Lab run state", () => {
  const stuck: CompletedRun = {
    ...faultRun,
    run_id: "4c0d9f3e-1111-4a2b-8c3d-000000000002",
    executed_at: "2026-11-27T10:05:00Z",
  };

  function identity() {
    return within(screen.getByLabelText("Displayed run"));
  }

  it("keeps the displayed run separate from a newly selected profile", async () => {
    const fetchMock = showLab();
    fetchMock.mockResolvedValueOnce(response(baseline));
    run();
    await screen.findByRole("link", { name: "Verification PASS" });
    expect(identity().getByText("No fault")).toBeVisible();
    expect(screen.queryByText(/to update the result\./)).toBeNull();

    fireEvent.change(screen.getByLabelText("Fault profile"), { target: { value: "payload_stuck_on" } });
    expect(screen.getByText(/to update the result\./)).toHaveTextContent(
      "Showing No fault. Run Payload stuck on to update the result.",
    );
    expect(identity().getByText("No fault")).toBeVisible();

    fetchMock.mockResolvedValueOnce(response(stuck));
    run();
    await screen.findByRole("link", { name: "Verification FAIL" });
    expect(screen.queryByText(/to update the result\./)).toBeNull();
    expect(identity().getByText("Payload stuck on")).toBeVisible();
  });

  it("states the active baseline and lets the comparison be switched off", async () => {
    const fetchMock = showLab();
    fetchMock.mockResolvedValueOnce(response(baseline));
    run();
    await screen.findByRole("link", { name: "Verification PASS" });
    expect(screen.queryByRole("checkbox", { name: "Compare with baseline" })).toBeNull();

    fetchMock.mockResolvedValueOnce(response(stuck));
    fireEvent.change(screen.getByLabelText("Fault profile"), { target: { value: "payload_stuck_on" } });
    run();
    await screen.findByRole("link", { name: "Verification FAIL" });

    const compare = screen.getByRole("checkbox", { name: "Compare with baseline" });
    expect(compare).toBeChecked();
    expect(screen.getByText(/^Baseline: No fault/)).toHaveTextContent("· run d3fbf72a · this session.");
    expect(screen.getByRole("group", { name: "Run evidence" })).toContainElement(compare);

    fireEvent.click(compare);
    expect(compare).not.toBeChecked();
    expect(screen.queryByText(/^Baseline: No fault/)).toBeNull();
  });

  it("blocks repeating a completed simulation until another profile is selected", async () => {
    const fetchMock = showLab();
    fetchMock.mockResolvedValueOnce(response(baseline));
    const runButton = screen.getByRole("button", { name: "Run simulation" });
    expect(runButton).toHaveAttribute("aria-disabled", "false");
    run();
    await screen.findByRole("link", { name: "Verification PASS" });

    expect(runButton).toHaveAttribute("aria-disabled", "true");
    expect(runButton).toHaveAttribute("data-completed", "true");
    expect(runButton).toHaveAccessibleDescription(
      "Repeating this run produces identical telemetry. Change the scenario or fault profile to run again.",
    );
    run();
    fireEvent.submit(runButton.closest("form")!);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    fireEvent.change(screen.getByLabelText("Fault profile"), { target: { value: "payload_stuck_on" } });
    expect(runButton).toHaveAttribute("aria-disabled", "false");
    expect(runButton).not.toHaveAttribute("data-completed");
    fireEvent.change(screen.getByLabelText("Fault profile"), { target: { value: "none" } });
    expect(runButton).toHaveAttribute("aria-disabled", "true");

    fetchMock.mockResolvedValueOnce(response(stuck));
    fireEvent.change(screen.getByLabelText("Fault profile"), { target: { value: "payload_stuck_on" } });
    run();
    await screen.findByRole("link", { name: "Verification FAIL" });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(runButton).toHaveAttribute("aria-disabled", "true");
  });

  it("allows a fresh run beside an opened run or after an unsuccessful attempt", async () => {
    const fetchMock = showLab();
    const runButton = screen.getByRole("button", { name: "Run simulation" });
    fetchMock.mockResolvedValueOnce(response(baseline));
    const file = new File([JSON.stringify(baseline)], "saved.json", { type: "application/json" });
    fireEvent.change(screen.getByLabelText("Run evidence file"), { target: { files: [file] } });
    await screen.findByRole("heading", { name: "Reopened run" });
    expect(runButton).toHaveAttribute("aria-disabled", "false");

    fetchMock.mockResolvedValueOnce(response({
      ...scenario, fault_profile: "none", status: "collection_error", verdict: null, samples: [], checks: [],
      diagnostic: { code: "target_timed_out", message: "The target exceeded its deadline." },
    }, 502));
    run();
    await screen.findByText("No verification result");
    expect(runButton).toHaveAttribute("aria-disabled", "false");
  });

  it("identifies an opened run without a pending profile change", async () => {
    const fetchMock = showLab();
    fetchMock.mockResolvedValueOnce(response(stuck));
    const file = new File([JSON.stringify(stuck)], "saved.json", { type: "application/json" });
    fireEvent.change(screen.getByLabelText("Run evidence file"), { target: { files: [file] } });

    expect(await screen.findByRole("heading", { name: "Reopened run" })).toBeVisible();
    expect(identity().getByText("Opened from a file and rechecked")).toBeVisible();
    expect(identity().getByText("Payload stuck on")).toBeVisible();
    expect(screen.getByLabelText("Fault profile")).toHaveValue("none");
    expect(screen.queryByText(/to update the result\./)).toBeNull();
    expect(fetchMock).toHaveBeenCalledWith("/api/simulation/eps/inspect", expect.anything());
  });
});

describe("Simulation Lab progress", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("shows Cancel request only while a run is still pending after half a second", async () => {
    vi.useFakeTimers();
    const fetchMock = showLab();
    fetchMock.mockReturnValueOnce(new Promise<Response>(() => undefined));
    const runButton = screen.getByRole("button", { name: "Run simulation" });
    run();

    // A short request keeps the form unchanged instead of flashing progress controls.
    expect(screen.queryByRole("button", { name: "Cancel request" })).toBeNull();
    expect(screen.getByLabelText("Fault profile")).toBeEnabled();
    expect(runButton).toHaveAttribute("aria-disabled", "false");
    expect(screen.getByRole("status")).toHaveClass("visually-hidden");
    act(() => vi.advanceTimersByTime(499));
    expect(screen.queryByRole("button", { name: "Cancel request" })).toBeNull();

    act(() => vi.advanceTimersByTime(1));
    const cancel = screen.getByRole("button", { name: "Cancel request" });
    expect(runButton).toHaveTextContent("Running…");
    expect(runButton).toHaveAttribute("aria-disabled", "true");
    expect(screen.getByLabelText("Fault profile")).toBeDisabled();
    expect(screen.getByLabelText("Scenario")).toBeDisabled();
    expect(screen.getByRole("status")).toHaveTextContent("Running simulation.");
    expect(screen.getByRole("status")).not.toHaveClass("visually-hidden");

    fireEvent.click(runButton);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    fireEvent.click(cancel);
    expect(screen.queryByRole("button", { name: "Cancel request" })).toBeNull();
    expect(screen.getByRole("status")).toHaveTextContent("Request cancelled.");
    expect(runButton).toHaveFocus();
  });

  it("ignores another submission during the short wait without showing progress", async () => {
    vi.useFakeTimers();
    const fetchMock = showLab();
    let respond!: (reply: Response) => void;
    fetchMock.mockReturnValueOnce(new Promise<Response>(resolve => { respond = resolve; }));
    run();
    run();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    await act(async () => respond(response(baseline)));
    expect(screen.getByRole("link", { name: "Verification PASS" })).toBeVisible();
    act(() => vi.advanceTimersByTime(1_000));
    expect(screen.queryByRole("button", { name: "Cancel request" })).toBeNull();
    expect(screen.queryByText("Showing the previous run.")).toBeNull();
  });
});

describe("Simulation Lab result navigation", () => {
  function pendingResponse() {
    const fetchMock = showLab();
    let respond!: (reply: Response) => void;
    fetchMock.mockReturnValueOnce(new Promise<Response>(resolve => { respond = resolve; }));
    return { fetchMock, respond: (document: unknown, status = 200) => respond(response(document, status)) };
  }

  it("moves focus to the result heading and scrolls to it after a run", async () => {
    showLab().mockResolvedValueOnce(response(baseline));
    run();

    const heading = await screen.findByRole("heading", { name: "Run result" });
    await waitFor(() => expect(heading).toHaveFocus());
    expect(scrollIntoView).toHaveBeenCalledTimes(1);
    expect(scrollIntoView).toHaveBeenCalledWith({ behavior: "smooth", block: "start" });
    expect(scrollIntoView.mock.contexts[0]).toContainElement(heading);
    expect(scrollIntoView.mock.contexts[0]).toHaveClass("lab-result-area");
  });

  it("jumps without animation when reduced motion is preferred", async () => {
    matchMedia.mockReturnValue({ matches: true });
    showLab().mockResolvedValueOnce(response(baseline));
    run();

    await waitFor(() => expect(scrollIntoView).toHaveBeenCalledWith({ behavior: "auto", block: "start" }));
    expect(matchMedia).toHaveBeenCalledWith("(prefers-reduced-motion: reduce)");
  });

  it("scrolls to a run opened from a file and to an unsuccessful attempt", async () => {
    const fetchMock = showLab();
    fetchMock.mockResolvedValueOnce(response(faultRun));
    const file = new File([JSON.stringify(faultRun)], "saved.json", { type: "application/json" });
    fireEvent.change(screen.getByLabelText("Run evidence file"), { target: { files: [file] } });
    const reopened = await screen.findByRole("heading", { name: "Reopened run" });
    await waitFor(() => expect(reopened).toHaveFocus());
    expect(scrollIntoView).toHaveBeenCalledTimes(1);
    expect(scrollIntoView).toHaveBeenLastCalledWith({ behavior: "auto", block: "start" });

    fetchMock.mockResolvedValueOnce(response({
      ...scenario, fault_profile: "none", status: "collection_error", verdict: null, samples: [], checks: [],
      diagnostic: { code: "target_timed_out", message: "The target exceeded its deadline." },
    }, 502));
    screen.getByRole("button", { name: "Run simulation" }).focus();
    run();
    const attempt = await screen.findByRole("heading", { name: "Run attempt" });
    await waitFor(() => expect(attempt).toHaveFocus());
    expect(scrollIntoView).toHaveBeenCalledTimes(2);
    expect(scrollIntoView).toHaveBeenLastCalledWith({ behavior: "smooth", block: "start" });
  });

  it("focuses a request error and scrolls only if it is out of view", async () => {
    showLab().mockRejectedValueOnce(new Error("offline"));
    run();

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("The simulation service could not be reached. Check that the server is running");
    await waitFor(() => expect(alert).toHaveFocus());
    expect(scrollIntoView).toHaveBeenCalledWith({ behavior: "smooth", block: "nearest" });
  });

  it("keeps focus and scroll position when the user moves during a file read", async () => {
    const savedJson = JSON.stringify(faultRun);
    const finishRead = deferFileRead(savedJson);
    const fetchMock = showLab().mockResolvedValueOnce(response(faultRun));
    screen.getByRole("button", { name: "Open evidence" }).focus();
    openSavedRun(savedJson);
    expect(fetchMock).not.toHaveBeenCalled();

    const profile = screen.getByRole("combobox", { name: "Fault profile" });
    profile.focus();
    await act(async () => finishRead());

    const reopened = screen.getByRole("region", { name: "Reopened run" });
    expect(within(reopened).getByRole("link", { name: "Verification FAIL" })).toBeVisible();
    expect(profile).toHaveFocus();
    expect(scrollIntoView).not.toHaveBeenCalled();
  });

  it("gives up when the user moves elsewhere before the result arrives", async () => {
    const { respond } = pendingResponse();
    run();
    const select = screen.getByLabelText("Fault profile");
    select.focus();
    await act(async () => respond(baseline));

    expect(screen.getByRole("link", { name: "Verification PASS" })).toBeVisible();
    expect(scrollIntoView).not.toHaveBeenCalled();
    expect(select).toHaveFocus();
    expect(screen.getByRole("heading", { name: "Run result" })).not.toHaveFocus();
  });

  it.each([
    ["pointer press", (target: Element) => fireEvent.pointerDown(target)],
    ["click", (target: Element) => fireEvent.click(target)],
  ])("gives up after a %s outside the run controls", async (_name, interact) => {
    const { respond } = pendingResponse();
    run();
    interact(screen.getByText("Simulation Lab"));
    await act(async () => respond(baseline));

    expect(screen.getByRole("link", { name: "Verification PASS" })).toBeVisible();
    expect(scrollIntoView).not.toHaveBeenCalled();
  });

  it("keeps scrolling when the user repeats the pending action or presses the file button", async () => {
    const { respond } = pendingResponse();
    run();
    const runButton = screen.getByRole("button", { name: "Run simulation" });
    fireEvent.pointerDown(runButton);
    fireEvent.click(runButton);
    fireEvent.click(screen.getByRole("button", { name: "Open evidence" }));
    await act(async () => respond(baseline));

    expect(screen.getByRole("heading", { name: "Run result" })).toHaveFocus();
    expect(scrollIntoView).toHaveBeenCalledTimes(1);
  });

  it("does not move the page for a result that finishes while the Lab is hidden", async () => {
    const fetchMock = vi.fn<typeof fetch>();
    vi.stubGlobal("fetch", fetchMock);
    let respond!: (reply: Response) => void;
    fetchMock.mockReturnValueOnce(new Promise<Response>(resolve => { respond = resolve; }));
    const view = render(<SimulationLab active />);
    selectBinary();
    run();
    view.rerender(<SimulationLab active={false} />);
    await act(async () => respond(response(baseline)));
    view.rerender(<SimulationLab active />);

    expect(await screen.findByRole("heading", { name: "Run result" })).not.toHaveFocus();
    expect(scrollIntoView).not.toHaveBeenCalled();
  });

  it("returns focus to Run simulation without scrolling after a cancelled request", async () => {
    vi.useFakeTimers();
    try {
      pendingResponse();
      run();
      act(() => vi.advanceTimersByTime(500));
      fireEvent.click(screen.getByRole("button", { name: "Cancel request" }));

      expect(screen.getByRole("button", { name: "Run simulation" })).toHaveFocus();
      expect(scrollIntoView).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("Bundled scenarios", () => {
  const diagnostic = {
    ...partialRun, status: "collection_error", verdict: null, samples: [], checks: [],
    diagnostic: { code: "target_timed_out", message: "The target exceeded its deadline." },
  };

  function deferredResponse() {
    let resolve!: (value: Response) => void;
    let reject!: (reason: Error) => void;
    const promise = new Promise<Response>((accept, fail) => {
      resolve = accept;
      reject = fail;
    });
    return { promise, resolve, reject };
  }

  function selectPartial() {
    fireEvent.change(screen.getByLabelText("Scenario"), { target: { value: "eps_eclipse_partial_shadow" } });
  }

  it("starts with Partial-shadow eclipse and No fault, then keeps the user's choices on return", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(response(partialRun));
    vi.stubGlobal("fetch", fetchMock);
    const view = render(<SimulationLab active />);
    const scenario = screen.getByLabelText("Scenario");
    const profile = screen.getByLabelText("Fault profile");
    expect(within(scenario).getAllByRole("option").map(option => option.textContent))
      .toEqual(["Partial-shadow eclipse", "Binary eclipse"]);
    expect(scenario).toHaveValue("eps_eclipse_partial_shadow");
    expect(profile).toHaveValue("none");
    run();
    await screen.findByRole("link", { name: "Verification PASS" });
    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toEqual({
      scenario_id: "eps_eclipse_partial_shadow", fault_profile: "none",
    });

    selectBinary();
    fireEvent.change(profile, { target: { value: "stale_telemetry" } });
    view.rerender(<SimulationLab active={false} />);
    view.rerender(<SimulationLab active />);
    expect(screen.getByLabelText("Scenario")).toHaveValue("eps_eclipse");
    expect(screen.getByLabelText("Fault profile")).toHaveValue("stale_telemetry");
    expect(screen.getByLabelText("Displayed run")).toHaveTextContent("Partial-shadow eclipse");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("runs a different scenario with the same profile and honours the submitted selection", async () => {
    const next = deferredResponse();
    const fetchMock = showLab().mockResolvedValueOnce(response(baseline)).mockReturnValueOnce(next.promise);
    const select = screen.getByLabelText("Scenario");
    expect(select).toHaveValue("eps_eclipse");
    run();
    await screen.findByRole("link", { name: "Verification PASS" });
    selectPartial();
    const button = screen.getByRole("button", { name: "Run simulation" });
    expect(button).toHaveAttribute("aria-disabled", "false");
    run();
    expect(JSON.parse(String(fetchMock.mock.calls[1][1]?.body))).toEqual({
      scenario_id: "eps_eclipse_partial_shadow", fault_profile: "none",
    });
    fireEvent.change(select, { target: { value: "eps_eclipse" } });
    await act(async () => next.resolve(response(partialRun)));
    expect(screen.getByLabelText("Displayed run")).toHaveTextContent("Partial-shadow eclipse");
    expect(screen.getByLabelText("Displayed run")).toHaveTextContent("Requirements v3");
    expect(screen.getByText(/to update the result/)).toHaveTextContent(/Partial-shadow eclipse.*Binary eclipse/);
    selectPartial();
    expect(button).toHaveAttribute("aria-disabled", "true");
  });

  it.each([
    ["wrong scenario", baseline, 200],
    ["wrong fault", { ...partialRun, fault_profile: "stale_telemetry" }, 200],
    ["wrong diagnostic", { ...diagnostic, fault_profile: "payload_stuck_on" }, 502],
    ["incomplete reply", { ...partialRun, samples: [] }, 200],
    ["transport error", null, 0],
    ["cancelled request", partialRun, 200],
  ] as const)("retains the selected time and exact download through a %s", async (reason, reply, status) => {
    const download = vi.spyOn(downloads, "downloadEvidence").mockImplementation(() => undefined);
    const previous = JSON.stringify(baseline, null, 2);
    const next = deferredResponse();
    showLab().mockResolvedValueOnce(new Response(previous)).mockReturnValueOnce(next.promise);
    run();
    const slider = await screen.findByRole("slider");
    fireEvent.change(slider, { target: { value: "600" } });
    selectPartial();
    run();
    function checkPrevious() {
      expect(screen.getByLabelText("Displayed run")).toHaveTextContent("Binary eclipse");
      expect(screen.getByRole("slider")).toHaveValue("600");
      expect(screen.getByRole("figure", { name: "Eclipse replay" })).toHaveTextContent("In eclipse");
      expect(screen.getByRole("figure", { name: "Eclipse replay" })).toHaveTextContent("0 W of 60 W (0%)");
      fireEvent.click(screen.getByRole("button", { name: "Export evidence" }));
      expect(download.mock.lastCall?.[0]).toBe(previous);
      download.mockClear();
    }
    checkPrevious();
    fireEvent.change(slider, { target: { value: "3000" } });
    expect(screen.getByRole("figure", { name: "Eclipse replay" })).toHaveTextContent("60 W of 60 W (100%)");
    fireEvent.change(slider, { target: { value: "600" } });
    if (reason === "cancelled request") fireEvent.click(await screen.findByRole("button", { name: "Cancel request" }));
    await act(async () => {
      if (status) next.resolve(response(reply, status));
      else next.reject(new TypeError("offline"));
    });
    if (reason !== "cancelled request") expect(screen.getByRole("alert")).toBeVisible();
    checkPrevious();
  });

  it.each(["transport error", "wrong reply", "cancelled request"])(
    "keeps the displayed schedule through a pending Binary eclipse run and a %s", async reason => {
      const next = deferredResponse();
      showLab().mockResolvedValueOnce(response(partialRun)).mockReturnValueOnce(next.promise);
      openSavedRun(JSON.stringify(partialRun));
      const slider = await screen.findByRole("slider");
      fireEvent.change(slider, { target: { value: "2940" } });
      expect(screen.getByLabelText("Scenario")).toHaveValue("eps_eclipse");
      run();

      function checkDisplayedRun() {
        expect(screen.getByLabelText("Displayed run")).toHaveTextContent("Partial-shadow eclipse");
        expect(screen.getByRole("slider")).toHaveValue("2940");
        const replay = screen.getByRole("figure", { name: "Eclipse replay" });
        expect(replay).toHaveTextContent("Solar 0 W");
        expect(replay).toHaveTextContent("50 W of 60 W (about 83%)");
      }
      checkDisplayedRun();
      if (reason === "cancelled request") fireEvent.click(await screen.findByRole("button", { name: "Cancel request" }));
      await act(async () => {
        if (reason === "transport error") next.reject(new TypeError("offline"));
        else next.resolve(response(reason === "wrong reply" ? partialRun : baseline));
      });
      if (reason !== "cancelled request") expect(screen.getByRole("alert")).toBeVisible();
      checkDisplayedRun();
    },
  );

  it("replaces a previous run with a matching diagnostic and no verdict", async () => {
    showLab().mockResolvedValueOnce(response(baseline)).mockResolvedValueOnce(response(diagnostic, 502));
    run();
    await screen.findByRole("slider");
    selectPartial();
    run();
    const attempt = await screen.findByRole("region", { name: "Run attempt" });
    expect(attempt).toHaveTextContent("Partial-shadow eclipse");
    expect(screen.queryByText("Prescribed solar power")).toBeNull();
    expect(attempt).toHaveTextContent("No verification result");
    expect(screen.queryByRole("slider")).toBeNull();
    expect(screen.queryByRole("link", { name: /^Verification/ })).toBeNull();
  });

  it.each([
    { schema_version: 1 }, { requirements_version: 2 }, { target: scenario.target },
    { configuration: scenario.configuration },
    { configuration: { ...partialRun.configuration, umbra_end_s: 2880 } },
  ])("rejects a mismatched saved partial-shadow contract %j", async changes => {
    const saved = { ...partialRun, ...changes };
    showLab().mockResolvedValueOnce(response(saved));
    openSavedRun(JSON.stringify(saved));
    expect(await screen.findByRole("alert")).toHaveTextContent("did not return compatible run evidence");
    expect(screen.queryByText("Prescribed solar power")).toBeNull();
  });

  it.each([
    ["scenario", partialRun],
    ["profile", faultRun],
    ["requirements", { ...baseline, requirements_version: 1 }],
    ["run ID", { ...baseline, run_id: "110dc003-1111-4a2b-8c3d-000000000002" }],
  ])("rejects a valid inspection reply with the wrong %s", async (_, reply) => {
    showLab().mockResolvedValueOnce(response(reply));
    openSavedRun(JSON.stringify(baseline));
    expect(await screen.findByRole("alert")).toHaveTextContent("did not return compatible run evidence");
    expect(screen.queryByRole("slider")).toBeNull();
  });

  it("uses the saved scenario for comparison, independently of the form", async () => {
    const fault = { ...partialRun, fault_profile: faultRun.fault_profile, verdict: "FAIL", checks: faultRun.checks };
    showLab().mockResolvedValueOnce(response(baseline)).mockResolvedValueOnce(response(fault))
      .mockResolvedValueOnce(response(partialRun)).mockResolvedValueOnce(response(fault));
    run();
    await screen.findByRole("slider");
    openSavedRun(JSON.stringify(fault));
    await screen.findByRole("link", { name: "Verification FAIL" });
    expect(screen.getByLabelText("Scenario")).toHaveValue("eps_eclipse");
    expect(screen.getByLabelText("Displayed run")).toHaveTextContent("Partial-shadow eclipse");
    expect(screen.queryByText(/to update the result/)).toBeNull();
    expect(screen.getByText(/baseline uses Binary eclipse/)).toHaveTextContent("Partial-shadow eclipse");
    expect(screen.queryByRole("checkbox", { name: "Compare with baseline" })).toBeNull();
    openSavedRun(JSON.stringify(partialRun));
    await screen.findByRole("link", { name: "Verification PASS" });
    openSavedRun(JSON.stringify(fault));
    expect(await screen.findByRole("checkbox", { name: "Compare with baseline" })).toBeChecked();
  });
});
