import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { OperationRecords } from "./OperationRecords";

afterEach(cleanup);

describe("OperationRecords", () => {
  it("uses the visible interval, including simultaneous pointings and excluding their end times", () => {
    const onSelect = vi.fn();
    render(<OperationRecords domain={[1000, 5000]} selection={{ kind: "current", time: 2000 }}
      headingId="operations" onSelect={onSelect} snapshot={{
        window_ms: [0, 86400000],
        pointings: [
          [0, 1000, "EARLIER", false], [500, 2000, "SLEW", false], [2000, 3000, "EARTH", true],
          [2000, 6000, "RADIO_SCIENCE", false], [5000, 7000, "LATER", false],
        ],
        commands: [], events: [[999, "early"], [1000, "entry"], [5000, "exit"]],
      }} />);

    expect(screen.getByRole("button", { name: "Pointing (3)" })).toHaveAttribute("aria-pressed", "true");
    const rows = screen.getAllByRole("listitem");
    expect(rows[0]).not.toHaveTextContent("At selected time");
    expect(rows[1]).toHaveTextContent(/EARTH.*communications flagged.*At selected time/);
    expect(rows[2]).toHaveTextContent(/RADIO_SCIENCE.*At selected time/);
    fireEvent.click(screen.getByRole("button", { name: "Near selected time" }));
    expect(within(rows[1]).getByRole("button")).toHaveFocus();
    expect(onSelect).not.toHaveBeenCalled();
    fireEvent.click(within(rows[0]).getByRole("button"));
    expect(onSelect).toHaveBeenCalledWith({ kind: "pointing", time: 1000 });

    fireEvent.click(screen.getByRole("button", { name: "Events (1)" }));
    expect(screen.getByRole("listitem")).toHaveTextContent(/00:00:01\.000 UTC\s*entry/);
    fireEvent.click(screen.getByRole("button", { name: "Commands (0)" }));
    expect(screen.getByRole("status", { name: "Operation records" })).toHaveTextContent("No records of this type");
    expect(screen.queryByRole("listitem")).toBeNull();
    expect(screen.queryByRole("button", { name: "Near selected time" })).toBeNull();
  });

  it("keeps source order on ties and finds a selected marker among coincident events", () => {
    const onSelect = vi.fn();
    const snapshot = {
      window_ms: [0, 86400000], pointings: [], commands: [[1000, "first"], [3000, "second"]],
      events: Array.from({ length: 8 }, (_, index) => [2000, "event-" + index] as const),
    } as const;
    const props = { snapshot, domain: [0, 5000] as const, headingId: "operations", onSelect };
    const { rerender } = render(<OperationRecords {...props} selection={{ kind: "angle", time: 2000 }} />);
    fireEvent.click(screen.getByRole("button", { name: "Commands (2)" }));
    fireEvent.click(screen.getByRole("button", { name: "Near selected time" }));
    expect(screen.getByRole("button", { name: /UTC first/ })).toHaveFocus();
    fireEvent.click(screen.getByRole("button", { name: "Events (8)" }));
    expect(screen.getByRole("button", { name: /UTC event-0/ })).toBeVisible();
    rerender(<OperationRecords {...props} selection={{ kind: "event", time: 2000, label: "event-7" }} />);
    fireEvent.click(screen.getByRole("button", { name: "Near selected time" }));
    expect(screen.getByRole("button", { name: /UTC event-7/ })).toHaveFocus();
    expect(onSelect).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: /UTC event-6/ }));
    expect(onSelect).toHaveBeenCalledWith({ kind: "event", time: 2000, label: "event-6" });
  });

  it("does not imply a nearby record when there is no cursor in the view", () => {
    render(<OperationRecords domain={[1000, 5000]} selection={{ kind: "event", time: 0, label: "earlier" }}
      headingId="operations" onSelect={vi.fn()} snapshot={{
        window_ms: [0, 86400000], pointings: [[0, 3000, "EARTH", false]], commands: [], events: [],
      }} />);
    expect(screen.getByRole("listitem")).toHaveTextContent("EARTH");
    expect(screen.queryByText("Nearest")).toBeNull();
    expect(screen.queryByRole("button", { name: "Near selected time" })).toBeNull();
  });
});
