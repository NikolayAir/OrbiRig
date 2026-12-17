import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { CompletedRun, RequirementResult, TelemetrySample } from "./contract";
import { RequirementPanel } from "./RequirementPanel";

function sample(t_s: number, sampled_at_s: number): TelemetrySample {
  return { t_s, sampled_at_s, battery_energy_j: 108_000, solar_power_w: 0, base_load_w: 10, payload_power_w: 0,
    mode: "SAFE" };
}

const unavailable: RequirementResult = {
  requirement_id: "PWR-004", title: "Payload shutdown in SAFE", outcome: "UNAVAILABLE",
  expected: "Every SAFE measurement reports 0 W of payload consumption.",
  actual: "Stale deliveries leave mode and payload consumption unobserved.",
  // Python may list supporting deliveries in any order; the panel shows them by time.
  evidence_times_s: [180, 120],
};
const failed: RequirementResult = {
  requirement_id: "PWR-003", title: "Telemetry age", outcome: "FAIL",
  expected: "Every delivery has a measurement age of 60 s or less.", actual: "The maximum telemetry age was 120 s.",
  evidence_times_s: [180],
};
const run = {
  verdict: "FAIL",
  samples: [sample(0, 0), sample(60, 60), sample(120, 60), sample(180, 60)],
  checks: [failed, unavailable],
} satisfies Pick<CompletedRun, "verdict" | "samples" | "checks">;

afterEach(cleanup);

describe("Requirement panel", () => {
  it("explains an unavailable result without treating it as a pass or a failure", () => {
    const onShowDelivery = vi.fn();
    render(<RequirementPanel run={run} headingId="requirements" selected={unavailable} onSelect={() => undefined}
      onShowDelivery={onShowDelivery} />);

    const details = screen.getByRole("group", { name: "PWR-004 evidence" });
    const value = (term: string) => within(details).getByText(term).nextElementSibling;
    expect(value("Acceptance criterion")).toHaveTextContent("Every SAFE measurement reports 0 W of payload consumption.");
    expect(value("Observed")).toHaveTextContent("Stale deliveries leave mode and payload consumption unobserved.");
    expect(value("Outcome")).toHaveTextContent(
      "UNAVAILABLE shows neither correct nor incorrect behaviour of the simulated spacecraft.",
    );
    expect(within(details).getByText(/moves replay to its first supporting delivery at 02:00/)).toBeVisible();

    const deliveries = within(details).getByRole("list", { name: "Supporting deliveries" });
    expect(within(deliveries).getAllByRole("listitem").map(item => item.textContent)).toEqual([
      "Go to 02:00 (120 s)Measured at 01:00 · age 60 s at delivery",
      "Go to 03:00 (180 s)Measured at 01:00 · age 120 s at delivery",
    ]);
    fireEvent.click(within(deliveries).getByRole("button", { name: "Go to 03:00 (180 s)" }));
    expect(onShowDelivery).toHaveBeenCalledWith(180);
  });

  it("states how the verdict follows from the individual outcomes", () => {
    const onSelect = vi.fn();
    render(<RequirementPanel run={run} headingId="requirements" selected={null} onSelect={onSelect}
      onShowDelivery={() => undefined} />);

    expect(screen.getByText(/At least one requirement failed/)).toHaveTextContent(
      "FAIL At least one requirement failed, so the run fails even if others are unavailable.",
    );
    fireEvent.click(screen.getByRole("button", { name: /PWR-003.*FAIL/ }));
    expect(onSelect).toHaveBeenCalledWith(failed);
  });
});
