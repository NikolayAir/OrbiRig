import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { OperationRecords } from "./OperationRecords";

const originalScrollIntoView = Object.getOwnPropertyDescriptor(Element.prototype, "scrollIntoView");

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
});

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
    expect(onSelect).toHaveBeenCalledWith({ kind: "pointing", time: 1000, sourceIndex: 1 });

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
    expect(screen.getByRole("button", { name: /UTC event-7/ })).toHaveAccessibleDescription("Selected");
    expect(screen.getByRole("button", { name: /UTC event-6/ })).toHaveAccessibleDescription("At selected time");
    expect(onSelect).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: /UTC event-6/ }));
    expect(onSelect).toHaveBeenCalledWith({ kind: "event", time: 2000, label: "event-6", sourceIndex: 6 });
  });

  it("updates the existing status when the page, category or cursor changes", () => {
    const snapshot = {
      window_ms: [0, 86400000], pointings: [[0, 4000, "EARTH", false]], events: [],
      commands: Array.from({ length: 8 }, (_, index) => [(index + 1) * 1000, "command"] as const),
    } as const;
    const props = { snapshot, domain: [0, 10000] as const, headingId: "operations", onSelect: vi.fn() };
    const { rerender } = render(<OperationRecords {...props} selection={{ kind: "current", time: 7500 }} />);
    const status = screen.getByRole("status", { name: "Operation records" });
    const expectStatus = (text: string) => {
      expect(screen.getByRole("status", { name: "Operation records" })).toBe(status);
      expect(status).toHaveTextContent(text);
    };

    fireEvent.click(screen.getByRole("button", { name: "Commands (8)" }));
    expectStatus("Commands 7–8 of 8");
    fireEvent.click(screen.getByRole("button", { name: "First" }));
    expectStatus("Commands 1–6 of 8");
    fireEvent.click(screen.getByRole("button", { name: "Events (0)" }));
    expectStatus("No records of this type in the visible interval.");
    fireEvent.click(screen.getByRole("button", { name: "Commands (8)" }));
    expectStatus("Commands 7–8 of 8");
    rerender(<OperationRecords {...props} selection={{ kind: "current", time: 1000 }} />);
    expectStatus("Commands 1–6 of 8");
  });

  it("keeps the chosen duplicate across pages, a wider view and a reload of the same observations", () => {
    const snapshot = {
      window_ms: [0, 86400000] as const, pointings: [], commands: [],
      events: [[500, "earlier"] as const, ...Array.from({ length: 7 }, () => [2000, "same"] as const)],
    };
    const onSelect = vi.fn();
    const { rerender } = render(<OperationRecords domain={[1000, 5000]} selection={{ kind: "current", time: 2000 }}
      headingId="operations" onSelect={onSelect} snapshot={snapshot} />);
    fireEvent.click(screen.getByRole("button", { name: "Events (7)" }));
    fireEvent.click(screen.getByRole("button", { name: "Last" }));
    fireEvent.click(screen.getByRole("button", { name: /UTC same/ }));
    expect(onSelect).toHaveBeenCalledWith({ kind: "event", time: 2000, label: "same", sourceIndex: 7 });

    rerender(<OperationRecords domain={[0, 5000]} selection={onSelect.mock.calls[0][0]}
      headingId="operations" onSelect={onSelect} snapshot={structuredClone(snapshot)} />);
    fireEvent.click(screen.getByRole("button", { name: "Near selected time" }));
    const rows = screen.getAllByRole("button", { name: /UTC same/ });
    expect(rows[0]).toHaveAccessibleDescription("At selected time");
    expect(rows[1]).toHaveAccessibleDescription("Selected");
    expect(rows[1]).toHaveFocus();
  });

  it("keeps identical event marks at the selected time without guessing which was opened", () => {
    render(<OperationRecords domain={[0, 5000]} selection={{ kind: "event", time: 1000, label: "same" }}
      headingId="operations" onSelect={vi.fn()} snapshot={{
        window_ms: [0, 86400000], pointings: [], commands: [], events: [[1000, "same"], [1000, "same"]],
      }} />);
    fireEvent.click(screen.getByRole("button", { name: "Events (2)" }));
    const events = screen.getAllByRole("button", { name: /UTC same/ });
    expect(events).toHaveLength(2);
    for (const event of events) expect(event).toHaveAccessibleDescription("At selected time");
  });

  it("measures distance to a mark or the nearest pointing boundary in seconds", () => {
    const props = {
      domain: [0, 100000] as const, headingId: "operations", onSelect: vi.fn(),
      snapshot: {
        window_ms: [0, 86400000], pointings: [[2000, 3000, "SLEW", false]],
        commands: [[1000, "first"]], events: [[83000, "later"]],
      } as const,
    };
    const at = (time: number) => <OperationRecords {...props} selection={{ kind: "current", time }} />;
    const { rerender } = render(at(1500));
    const operation = () => within(screen.getByRole("listitem")).getByRole("button");
    expect(operation()).toHaveAccessibleDescription("Nearest · starts 0.5 s later");
    rerender(at(3000));
    expect(operation()).toHaveAccessibleDescription("Nearest · ends at selected time");
    rerender(at(4439));
    expect(operation()).toHaveAccessibleDescription("Nearest · ended 1.439 s earlier");
    fireEvent.click(screen.getByRole("button", { name: "Commands (1)" }));
    expect(operation()).toHaveAccessibleDescription("Nearest · 3.439 s earlier");
    fireEvent.click(screen.getByRole("button", { name: "Events (1)" }));
    expect(operation()).toHaveAccessibleDescription("Nearest · 78.561 s later");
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
