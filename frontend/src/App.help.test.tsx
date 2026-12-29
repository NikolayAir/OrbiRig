import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { App } from "./App";
import {
  setupAppTests,
  selectInspectionWorkflow,
  selectVerificationWorkflow,
  selectVerifiedExecutionSequence,
  fetchMock,
  scrollIntoViewMock,
} from "./test/appTestSupport";

setupAppTests();

const GUIDE_TRIGGERS = {
  "In the browser": "Browser guide",
  "From the command line": "CLI guide",
} as const;

describe("App help", () => {
  it("shows the steps first and reveals explanations and documentation on demand", () => {
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: "Browser guide" }));
    const help = within(screen.getByRole("dialog", { name: "How it works" }));
    expect(help.getByText(/^An observation records the command/)).toBeVisible();
    for (const name of ["Verify observation", "Inspect evidence"]) {
      fireEvent.click(help.getByRole("tab", { name }));
      const panel = help.getByRole("tabpanel", { name });
      const details = panel.querySelector(".workflow-help-reference")!;
      expect(details).not.toHaveAttribute("open");
      expect(panel.querySelector("ol")).toBeVisible();
      expect(details.querySelector("a")).not.toBeVisible();
      fireEvent.click(details.querySelector("summary")!);
      expect(details.querySelector("a")).toBeVisible();
      fireEvent.click(details.querySelector("summary")!);
      expect(details.querySelector("a")).not.toBeVisible();
    }
  });

  it("opens the active Simulation Lab guide with the run steps above the detailed topics", () => {
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: "Show Simulation Lab" }));
    fireEvent.click(screen.getByRole("button", { name: "Browser guide" }));
    const panel = screen.getByRole("tabpanel", { name: "Simulation Lab" });
    const steps = panel.querySelector("ol")!;
    expect(steps).toBeVisible();
    expect(steps).toHaveTextContent(/No fault.*Run simulation.*Payload stuck on.*requirement.*expected values.*recorded readings/);
    expect(panel).toHaveTextContent(/simplified spacecraft model.*simulated telemetry against requirements/);
    expect(within(panel).getByRole("heading", { name: "Compare a normal run with a fault run", level: 3 })).toBeVisible();
    const actions = within(steps).getAllByRole("listitem");
    expect(actions).toHaveLength(5);
    expect(actions[3]).toHaveTextContent(/Simulation time.*Play replay.*compatible fault run.*Compare with baseline/);
    expect(actions[4]).toHaveTextContent(/Export evidence.*Replay completed runs.*Open evidence/);
    expect(panel.querySelector("details[open]")).toBeNull();

    fireEvent.click(within(panel).getByText("Faults and verification results"));
    const results = panel.querySelector("details[open]");
    expect(results).toHaveTextContent("Model guidance to understand the power balance, measurement timing and model limitations.");
    expect(results).toHaveTextContent("PASS means every requirement check passed");
    expect(results).toHaveTextContent("FAIL even if other checks are unavailable");
    expect(results).toHaveTextContent("INCONCLUSIVE");
    expect(results).toHaveTextContent("diagnostic without a verdict");
    fireEvent.click(within(panel).getByText("Replay and baseline comparisons"));
    expect(results).not.toHaveAttribute("open");
    const replay = panel.querySelector("details[open]");
    expect(replay).toHaveTextContent("Eclipse replay shows the illumination set by the scenario at the selected time.");
    expect(replay).toHaveTextContent(/Drag the spacecraft symbol.*click or tap the dashed arc.*Both actions pause replay/);
    expect(replay).toHaveTextContent("tap the Illumination track in State timeline to select a time");
    expect(replay).toHaveTextContent("During comparison, the marker represents the selected run.");
    expect(replay).toHaveTextContent(
      /same scenario, settings and target.*Versions must match.*model, requirements, evidence format and telemetry format/,
    );
    fireEvent.click(within(panel).getByText("Saved runs, requests and further reading"));
    expect(panel.querySelector("details[open]")).toHaveTextContent(/Open evidence rechecks a saved run under its recorded rules/);
    expect(within(panel).getAllByRole("link").map(link => link.getAttribute("href"))).toEqual([
      expect.stringMatching(/README\.md#run-an-eclipse-simulation$/),
      expect.stringMatching(/web-interface\.md#follow-the-eclipse-replay$/),
      expect.stringMatching(/simulation-verification\.md$/),
      expect.stringMatching(/simulation-verification\.md#run-and-replay$/),
    ]);
  });

  it("opens the active telemetry guide and keeps the investigation selected while browsing help", () => {
    render(<App />);
    const workflow = screen.getByRole("button", { name: "Show Telemetry investigation" });
    fireEvent.click(workflow);
    fireEvent.click(screen.getByRole("button", { name: "Browser guide" }));
    const help = within(screen.getByRole("dialog", { name: "How it works" }));
    expect(help.getByText(/^An observation records the command/)).not.toBeVisible();
    const panel = help.getByRole("tabpanel", { name: "Telemetry investigation" });
    const steps = panel.querySelector("ol")!;
    expect(steps).toBeVisible();
    expect(panel).toHaveTextContent(/Mars Express.*four eclipses.*15 April 2009 UTC.*three thermal power lines/);
    expect(within(panel).getByRole("heading", { name: "Compare currents around eclipses", level: 3 })).toBeVisible();
    expect(steps).toHaveTextContent(/Open recorded case.*Thermal current channel.*Comparison.*Day timeline.*eclipse/);
    const actions = within(steps).getAllByRole("listitem");
    expect(actions).toHaveLength(5);
    expect(actions[3]).toHaveTextContent("Source records");
    expect(actions[4]).toHaveTextContent(/Download JSON.*Open JSON/);
    expect(within(panel).getByText("How to read this")).toBeVisible();
    expect(panel.querySelector("details[open]")).toBeNull();

    fireEvent.click(within(panel).getByText("Eclipse phases and current statistics"));
    expect(panel.querySelector("details[open]")).toHaveTextContent(/penumbra.*umbra.*selected channel.*all three channels/);
    expect(panel.querySelector("details[open]")).toHaveTextContent(/total spacecraft power consumption, battery state of charge or the cause of current changes requires further measurements or context/);
    fireEvent.click(within(panel).getByText("Source records and operations"));
    expect(panel.querySelector("details[open]")).toHaveTextContent(/offset from the current sample.*Near selected time/);
    fireEvent.click(within(panel).getByText("Data checks, sources and further reading"));
    expect(panel.querySelector("details[open]")).toHaveTextContent(/Insufficient context.*Snapshot identity.*LTDATA.*EVTF/);
    const link = within(panel).getByRole("link", { name: /Mars Express data and analysis guide/ });
    expect(link).toHaveAttribute("href", expect.stringMatching(/mars-express[.]md$/));
    expect(link).toHaveAttribute("target", "_blank");

    fireEvent.click(help.getByRole("tab", { name: "Simulation Lab" }));
    expect(help.getByText(/^An observation records the command/)).not.toBeVisible();
    expect(panel.querySelector("details[open]")).toBeNull();
    const simulation = help.getByRole("tabpanel", { name: "Simulation Lab" });
    expect(simulation.querySelector("details[open]")).toBeNull();
    fireEvent.click(help.getByRole("button", { name: "Close" }));
    expect(workflow).toHaveAttribute("aria-pressed", "true");
  });

  it.each(["In the browser", "From the command line"] as const)("opens only the requested %s guidance", (name) => {
    render(<App />);

    const entryPoints = within(screen.getByRole("region", { name: "How it works" }));
    const triggers = entryPoints.getAllByRole("button");
    expect(triggers.map((button) => button.textContent)).toEqual([
      "Browser guide", "CLI guide",
    ]);
    expect(entryPoints.getByRole("heading", { name: "How it works", level: 2 })).toBeVisible();
    const trigger = entryPoints.getByRole("button", { name: GUIDE_TRIGGERS[name] });
    const help = screen.getByRole("dialog", { hidden: true });

    for (const button of triggers) {
      expect(button).toHaveAttribute("aria-haspopup", "dialog");
      expect(button).toHaveAttribute("aria-controls", help.id);
      expect(button.tabIndex).toBe(0);
      expect(button).not.toHaveAttribute("aria-pressed");
    }
    expect(screen.getAllByRole("dialog", { hidden: true })).toHaveLength(1);
    expect(help).not.toHaveAttribute("open");

    fireEvent.click(trigger);

    expect(help).toHaveAttribute("open");
    expect(screen.getByRole("dialog", { name: "How it works" })).toBeVisible();
    const guidance = within(help);
    expect(guidance.getByRole("heading", { name: "How it works", level: 2 })).toBeVisible();
    expect(guidance.getByRole("tab", { name, selected: true })).toHaveAttribute("tabindex", "0");
    expect(guidance.getByRole("tabpanel", { name })).toBeVisible();
    if (name === "In the browser") {
      expect(guidance.getByRole("tab", { name: "Verify observation", selected: true })).toBeVisible();
      expect(guidance.getByRole("tabpanel", { name: "Verify observation" })).toBeVisible();
      expect(guidance.queryByRole("tabpanel", { name: "Inspect evidence" })).not.toBeInTheDocument();
      expect(guidance.queryByText(/OrbiRig can verify/)).not.toBeInTheDocument();
      expect(guidance.queryByRole("region", { name: "CLI verification command" })).not.toBeInTheDocument();
      expect(within(guidance.getByRole("tabpanel", { name: "Verify observation" }).querySelector(".workflow-help-links")!).getAllByRole("link")).toHaveLength(2);
    } else {
      expect(guidance.getByRole("region", { name: "CLI verification command" })).toBeVisible();
      expect(guidance.queryByText(/^An observation records the command/)).not.toBeInTheDocument();
      expect(guidance.getByText("Example outcomes from a local run")).not.toBeVisible();
    }

    fireEvent.click(within(help).getByRole("button", { name: "Close" }));

    expect(help).not.toHaveAttribute("open");
    expect(trigger).toHaveFocus();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(scrollIntoViewMock).not.toHaveBeenCalled();
  });

  it.each(["In the browser", "From the command line"] as const)("switches help tabs without reopening the dialog opened by %s", (name) => {
    render(<App />);
    const help = screen.getByRole("dialog", { hidden: true }) as HTMLDialogElement;
    const showModal = vi.spyOn(help, "showModal");
    const close = vi.spyOn(help, "close");
    const trigger = screen.getByRole("button", { name: GUIDE_TRIGGERS[name] });
    fireEvent.click(trigger);
    const otherName = name === "In the browser" ? "From the command line" : "In the browser";
    const otherTab = within(help).getByRole("tab", { name: otherName });
    within(help).getByRole("tabpanel", { name: /^(In the browser|From the command line)$/ }).scrollTop = 150;

    fireEvent.click(otherTab);

    expect(help).toHaveAttribute("open");
    expect(showModal).toHaveBeenCalledTimes(1);
    expect(close).not.toHaveBeenCalled();
    expect(within(help).getByRole("tabpanel", { name: /^(In the browser|From the command line)$/ }).scrollTop).toBe(0);
    expect(otherTab).toHaveAttribute("aria-selected", "true");
    expect(otherTab).toHaveAttribute("tabindex", "0");
    const panel = within(help).getByRole("tabpanel", { name: otherName });
    expect(otherTab).toHaveAttribute("aria-controls", panel.id);
    expect(panel).toHaveAttribute("aria-labelledby", otherTab.id);
    expect(within(help).getAllByRole("tabpanel", { name: /^(In the browser|From the command line)$/ })).toHaveLength(1);
    expect(within(help).getByRole("tab", { name })).toHaveAttribute("tabindex", "-1");

    fireEvent.click(within(help).getByRole("button", { name: "Close" }));
    expect(trigger).toHaveFocus();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("selects and focuses help tabs with arrows, Home and End", () => {
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: "Browser guide" }));
    const help = screen.getByRole("dialog", { name: "How it works" });
    const tabs = within(help).getByRole("tablist", { name: "Help sections" });
    within(tabs).getByRole("tab", { name: "In the browser" }).focus();

    for (const [key, name] of [
      ["ArrowRight", "From the command line"],
      ["ArrowRight", "In the browser"],
      ["ArrowLeft", "From the command line"],
      ["ArrowLeft", "In the browser"],
      ["End", "From the command line"],
      ["Home", "In the browser"],
    ]) {
      within(help).getByRole("tabpanel", { name: /^(In the browser|From the command line)$/ }).scrollTop = 150;
      fireEvent.keyDown(document.activeElement!, { key });
      const selected = within(tabs).getByRole("tab", { name, selected: true });
      expect(selected).toHaveFocus();
      expect(selected).toHaveAttribute("tabindex", "0");
      expect(within(help).getByRole("tabpanel", { name })).toBeVisible();
      expect(within(help).getByRole("tabpanel", { name: /^(In the browser|From the command line)$/ }).scrollTop).toBe(0);
    }
  });

  it.each(["verification", "inspection"])("opens browser instructions for the active %s workflow on every opening", (workflow) => {
    render(<App />);
    if (workflow === "inspection") selectInspectionWorkflow();
    const selectedName = workflow === "verification" ? "Verify observation" : "Inspect evidence";
    const otherName = workflow === "verification" ? "Inspect evidence" : "Verify observation";
    const trigger = screen.getByRole("button", { name: "Browser guide" });
    fireEvent.click(trigger);
    const help = within(screen.getByRole("dialog", { name: "How it works" }));
    expect(help.getByRole("tab", { name: selectedName, selected: true })).toBeVisible();
    fireEvent.click(help.getByRole("tab", { name: otherName }));
    expect(help.getByRole("tabpanel", { name: otherName })).toBeVisible();
    expect(help.queryByRole("tabpanel", { name: selectedName })).not.toBeInTheDocument();
    expect(within(help.getByRole("tabpanel", { name: otherName })).getAllByRole("list")).toHaveLength(otherName === "Verify observation" ? 3 : 2);
    fireEvent.click(help.getByRole("button", { name: "Close" }));
    fireEvent.click(trigger);
    expect(help.getByRole("tab", { name: selectedName, selected: true })).toBeVisible();
    expect(screen.getByRole("button", {
      name: `Show ${selectedName}`,
    })).toHaveAttribute("aria-pressed", "true");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("navigates browser instruction tabs independently and retains their selection through CLI help", () => {
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: "Browser guide" }));
    const help = screen.getByRole("dialog", { name: "How it works" }) as HTMLDialogElement;
    const showModal = vi.spyOn(help, "showModal");
    const close = vi.spyOn(help, "close");
    const guidance = within(help);
    const tabs = guidance.getByRole("tablist", { name: "Browser instructions" });
    const browserPanel = guidance.getByRole("tabpanel", { name: "In the browser" });
    Object.defineProperty(tabs, "offsetTop", { value: 200 });
    Object.defineProperty(browserPanel, "offsetTop", { value: 100 });
    within(tabs).getByRole("tab", { name: "Verify observation" }).focus();
    for (const [key, name] of [
      ["ArrowRight", "Inspect evidence"],
      ["ArrowRight", "Simulation Lab"],
      ["ArrowRight", "Telemetry investigation"],
      ["ArrowRight", "Verify observation"],
      ["ArrowLeft", "Telemetry investigation"],
      ["ArrowLeft", "Simulation Lab"],
      ["ArrowLeft", "Inspect evidence"],
      ["End", "Telemetry investigation"],
      ["Home", "Verify observation"],
      ["ArrowRight", "Inspect evidence"],
    ]) {
      browserPanel.scrollTop = 500;
      fireEvent.keyDown(document.activeElement!, { key });
      const selected = within(tabs).getByRole("tab", { name, selected: true });
      const panel = guidance.getByRole("tabpanel", { name });
      expect(selected).toHaveFocus();
      expect(selected).toHaveAttribute("tabindex", "0");
      for (const inactive of within(tabs).getAllByRole("tab", { selected: false })) {
        expect(inactive).toHaveAttribute("tabindex", "-1");
      }
      expect(selected).toHaveAttribute("aria-controls", panel.id);
      expect(panel).toHaveAttribute("aria-labelledby", selected.id);
      expect(panel).toHaveAttribute("tabindex", "0");
      expect(browserPanel.scrollTop).toBe(100);
      expect(guidance.getByRole("tab", { name: "In the browser" })).toHaveAttribute("aria-selected", "true");
    }
    fireEvent.click(guidance.getByRole("tab", { name: "From the command line" }));
    expect(guidance.queryByRole("tablist", { name: "Browser instructions" })).not.toBeInTheDocument();
    fireEvent.click(guidance.getByRole("tab", { name: "In the browser" }));
    expect(guidance.getByRole("tab", { name: "Inspect evidence", selected: true })).toBeVisible();
    expect(browserPanel.scrollTop).toBe(0);
    expect(showModal).not.toHaveBeenCalled();
    expect(close).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("starts at the top when reopening either guide or switching between them", () => {
    render(<App />);
    const help = screen.getByRole("dialog", { hidden: true });

    for (const name of ["Browser guide", "Browser guide", "CLI guide", "CLI guide", "Browser guide"]) {
      fireEvent.click(screen.getByRole("button", { name }));
      expect(screen.getByRole("dialog", { name: "How it works" })).toBeVisible();
      expect(within(help).getByRole("tabpanel", { name: /^(In the browser|From the command line)$/ }).scrollTop).toBe(0);
      within(help).getByRole("tabpanel", { name: /^(In the browser|From the command line)$/ }).scrollTop = 150;
      fireEvent.click(within(help).getByRole("button", { name: "Close" }));
    }
  });

  it.each(["In the browser", "From the command line"] as const)("reopens %s before the native close event arrives", (name) => {
    render(<App />);
    const trigger = screen.getByRole("button", { name: GUIDE_TRIGGERS[name] });
    fireEvent.click(trigger);
    const help = screen.getByRole("dialog", { name: "How it works" }) as HTMLDialogElement;

    // Native close() removes open before delivering its queued close event.
    help.open = false;
    fireEvent.click(trigger);

    expect(help).toHaveAttribute("open");
    expect(screen.getByRole("dialog", { name: "How it works" })).toBeVisible();
  });

  it("keeps help closed when a pending resize changes the scroll mode", () => {
    let resizeDialog: (() => void) | undefined;
    vi.stubGlobal("ResizeObserver", class {
      constructor(private readonly callback: () => void) {}
      observe(element: Element) {
        if (element instanceof HTMLDialogElement) resizeDialog = this.callback;
      }
      disconnect() {}
    });
    const showModal = vi.spyOn(HTMLDialogElement.prototype, "showModal");
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: "CLI guide" }));
    const dialog = screen.getByRole("dialog", { name: "How it works" }) as HTMLDialogElement;
    const panel = within(dialog).getByRole("tabpanel", { name: "From the command line" });
    panel.style.lineHeight = "20px";
    panel.style.padding = "0px";
    Object.defineProperty(dialog, "clientHeight", { configurable: true, value: 10 });
    expect(dialog).toHaveAttribute("data-scroll-whole", "false");

    act(() => {
      resizeDialog!();
      dialog.open = false;
    });

    expect(dialog).toHaveAttribute("data-scroll-whole", "true");
    expect(dialog).not.toHaveAttribute("open");
    expect(showModal).toHaveBeenCalledTimes(1);
  });

  it("explains the browser steps and keeps verification meaning precise", () => {
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: "Browser guide" }));

    const guidance = within(screen.getByRole("dialog", { name: "How it works" }));
    expect(guidance.getByRole("heading", { name: "Verify your own observation", level: 3 })).toBeVisible();
    const verificationSteps = guidance.getByRole("tabpanel", { name: "Verify observation" }).querySelector<HTMLOListElement>(":scope > ol")!;

    expect(
      within(verificationSteps).getAllByRole("listitem").map((step) => step.textContent?.replace(/\s+/g, " ").trim()),
    ).toEqual([
      "Select the Scenario that defines the expected behaviour, such as NOMINAL to SAFE.",
      "Enter an Execution ID and the time the command ran in Execution time (UTC).",
      "Choose Open JSON file (the folder icon) or paste the observation into Observation evidence JSON.",
      "Choose Verify observation to review the individual checks and the overall PASS or FAIL outcome.",
      "Choose Download result JSON to save the observation, scenario and verification results together.",
    ]);
    expect(guidance.getByText(/^To try a built-in example/)).toHaveTextContent(
      "To try a built-in example, open Load example, choose Standard example or Failing example, then choose Verify observation.",
    );
    const reopen = guidance.getByText(/^To reopen the result/);
    expect(reopen).not.toBeVisible();
    fireEvent.click(guidance.getByText("Understanding results and further reading"));
    expect(reopen).toBeVisible();
    expect(reopen).toHaveTextContent(/Inspect evidence.*Verified execution.*Open JSON file.*Inspect evidence.*checks and outcome/);

    const browserPanel = within(guidance.getByRole("tabpanel", { name: "In the browser" }));
    expect(verificationSteps.parentElement?.firstElementChild).toHaveTextContent(
      /An observation records the command.*accepted.*mode before and after execution.*separate telemetry report of the mode.*selected scenario/,
    );
    expect(verificationSteps.parentElement?.firstElementChild).toHaveTextContent("Scenario expectations are independent of the reference test target.");
    expect(browserPanel.getByText(/^OrbiRig compares the mode/)).toHaveTextContent("mode reported by telemetry with the recorded final mode");
    expect(browserPanel.queryByText(/^The command line verifies an observation/)).not.toBeInTheDocument();
    expect(guidance.getByText(/means the recorded behaviour matches/)).toHaveTextContent(
      "PASS means the recorded behaviour matches the selected scenario. This can include a rejected command if rejection was expected.",
    );
    expect(guidance.getByText(/means the observation is valid/)).toHaveTextContent(
      "FAIL means the observation is valid, but one or more verification checks do not meet their expectations. Invalid input, including a command that does not match the scenario, produces an input error.",
    );
    expect(guidance.getByText(/^After a completed result/)).toHaveTextContent(
      "After a completed result, change an input to run Verify observation again. This clears the previous result.",
    );
    fireEvent.click(guidance.getByRole("tab", { name: "Inspect evidence" }));
    expect(guidance.getByRole("tabpanel", { name: "Inspect evidence" }).firstElementChild).toHaveTextContent(
      /Evidence is a JSON document.*independently recalculates any saved checks and outcomes/,
    );
    expect(guidance.getByRole("heading", { name: "Inspect a sample or your own evidence", level: 3 })).toBeVisible();
    const [inspectionSteps] = within(guidance.getByRole("tabpanel", { name: "Inspect evidence" })).getAllByRole("list");
    expect(
      within(inspectionSteps).getAllByRole("listitem").map((step) => step.textContent?.replace(/\s+/g, " ").trim()),
    ).toEqual([
      "Select the Evidence type that matches your document.",
      "Choose Open JSON file (the folder icon) or paste the document into Evidence JSON. To try a built-in example, use Load example.",
      "Choose Inspect evidence to review the recorded values and any verification results.",
      "After a successful inspection, choose Download evidence JSON to save the exact JSON you submitted.",
    ]);
    const validity = guidance.getByText(/^Valid evidence can contain/);
    expect(validity).toBeVisible();
    expect(validity).toHaveTextContent(
      "Valid evidence can contain a FAIL outcome. Saved checks and outcomes must match the recalculated results.",
    );
    const observationInspection = guidance.getByText(/Inspecting an observation validates/);
    expect(observationInspection).toHaveTextContent(
      "Inspecting an observation validates its JSON by checking the format, fields and values. To obtain a verification outcome, use Verify observation with a selected scenario.",
    );
    expect(observationInspection.querySelector("strong")).toHaveTextContent("Verify observation");
    expect(guidance.getByText(/^For verified evidence/)).toHaveTextContent(
      "In a sequence, each continuity check compares the ending mode of one record with the starting mode of the next in saved order.",
    );
    expect(guidance.getByText(/^For verified evidence/)).toHaveTextContent("Confirming the origin of the records requires independent source information.");
    expect(within(guidance.getByRole("tabpanel", { name: "Inspect evidence" })).getByText(/^After a successful inspection, change/)).toHaveTextContent(
      "After a successful inspection, change the JSON or evidence type to run Inspect evidence again. This clears the previous result.",
    );
  });

  it("offers the optional .NET guide in CLI help without executing a target or changing inputs", () => {
    render(<App />);
    const input = screen.getByLabelText("Execution ID", { exact: true });
    fireEvent.change(input, { target: { value: "keep-during-dotnet-help" } });
    const trigger = screen.getByRole("button", { name: "CLI guide" });
    fireEvent.click(trigger);
    const help = within(screen.getByRole("dialog", { name: "How it works" }));
    const panel = within(help.getByRole("tabpanel", { name: "From the command line" }));
    const summary = panel.getByText("Verify a C#/.NET program (optional)", { selector: "summary" });
    const details = summary.closest("details")!;
    const link = within(details).getByRole("link", { name: /^Build and verify the C#\/\.NET example/, hidden: true });
    expect(details).not.toHaveAttribute("open");
    expect(link).not.toBeVisible();
    expect(panel.getByRole("region", { name: "CLI verification command" })).toBeVisible();

    fireEvent.click(summary);

    expect(link).toBeVisible();
    expect(within(details).getByText("You can use the Python API to verify command responses from an independent C#/.NET program against a scenario you choose.")).toBeVisible();
    expect(within(details).getByText("The API starts a new process for each command. The same state file keeps the operating mode between runs.")).toBeVisible();
    const outcomes = within(details).getAllByRole("listitem");
    expect(outcomes).toHaveLength(3);
    expect(outcomes[0]).toHaveTextContent(/Round trip.*PASS.*second run starts in the mode the first one left/);
    expect(outcomes[1]).toHaveTextContent(/Stale telemetry.*saves SAFE.*reports NOMINAL.*verification FAIL/);
    expect(outcomes[2]).toHaveTextContent(/Collection error.*before returning an observation.*without creating a verified record/);
    expect(details).toHaveTextContent("Use the .NET 10 SDK to build and run the optional target locally.");
    expect(details).toHaveTextContent("The example saves the stale-telemetry result as JSON for inspection in the browser.");
    expect(link).toHaveAttribute("href", "https://github.com/NikolayAir/OrbiRig/blob/main/docs/dotnet-stateful-target.md");
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noreferrer");
    fireEvent.click(help.getByRole("tab", { name: "In the browser" }));
    expect(help.queryByText("Verify a C#/.NET program (optional)")).not.toBeInTheDocument();
    fireEvent.click(help.getByRole("button", { name: "Close" }));
    expect(trigger).toHaveFocus();
    expect(input).toHaveValue("keep-during-dotnet-help");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("illustrates a missing command response separately from a verified FAIL without executing anything", () => {
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: "Browser guide" }));
    const help = within(screen.getByRole("dialog", { name: "How it works" }));
    const summary = help.getByText("When a command returns no result (Python API example)", { selector: "summary" });
    const example = summary.closest("details")!;
    const illustration = within(example);

    const verificationPanel = help.getByRole("tabpanel", { name: "Verify observation" });
    const verificationSteps = verificationPanel.querySelector<HTMLOListElement>(":scope > ol")!;
    expect(within(verificationSteps).getAllByRole("listitem")).toHaveLength(5);
    expect(verificationSteps.nextElementSibling).toBe(example);
    expect(example.nextElementSibling).toHaveTextContent("PASS means the recorded behaviour matches the selected scenario.");
    expect(example).not.toHaveAttribute("open");
    const exampleIntro = illustration.getByText("Example from a local run using the Python API.");
    expect(exampleIntro).not.toBeVisible();
    fireEvent.click(summary);
    expect(example).toHaveAttribute("open");
    expect(exampleIntro).toBeVisible();
    expect(illustration.getAllByRole("listitem").map((step) => step.textContent?.replace(/\s+/g, " ").trim())).toEqual([
      "A command requests a change from NOMINAL to SAFE.",
      "The independent test target saves SAFE, then exits before returning an observation.",
      "OrbiRig reports a collection error. With no observation to check, it has no PASS or FAIL result.",
      "Reading the target's state file confirms it saved SAFE.",
      "The next command starts from SAFE, changes to NOMINAL and produces PASS.",
    ]);
    expect(illustration.getByText("After a collection error, check the target separately to find out whether it saved a change.")).toBeVisible();
    expect(help.getByText(/means the observation is valid/)).toHaveTextContent(
      "FAIL means the observation is valid, but one or more verification checks do not meet their expectations.",
    );
    const link = illustration.getByRole("link", { name: /^Run the Python example/ });
    expect(link).toHaveAttribute("href", "https://github.com/NikolayAir/OrbiRig/blob/main/docs/stateful-target.md#simulate-a-response-failure-after-state-commit");
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noreferrer");
    expect(illustration.queryByRole("button")).not.toBeInTheDocument();
    expect(help.queryByRole("alert")).not.toBeInTheDocument();
    expect(help.queryByRole("status")).not.toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();

    fireEvent.click(help.getByRole("tab", { name: "Inspect evidence" }));
    expect(example).not.toBeVisible();
    expect(within(help.getByRole("tabpanel", { name: "Inspect evidence" })).queryByText("When a command returns no result (Python API example)")).not.toBeInTheDocument();
    // Returning does not bring back the text that was open before leaving.
    fireEvent.click(help.getByRole("tab", { name: "Verify observation" }));
    expect(summary).toBeVisible();
    expect(example).not.toHaveAttribute("open");
    expect(illustration.getByText("Example from a local run using the Python API.")).not.toBeVisible();
    fireEvent.click(summary);
    expect(example).toHaveAttribute("open");
    fireEvent.click(summary);
    expect(example).not.toHaveAttribute("open");
    fireEvent.click(help.getByRole("tab", { name: "From the command line" }));
    expect(help.queryByText("When a command returns no result (Python API example)", { selector: "summary" })).not.toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  describe("expandable sections", () => {
    const EXAMPLE = "When a command returns no result (Python API example)";
    const RESULTS = "Understanding results and further reading";
    const INSPECTION = "Understanding inspection and further reading";
    const CLI_RESULTS = "Understanding CLI results and exit codes";
    const DOTNET = "Verify a C#/.NET program (optional)";

    function openGuide(name: keyof typeof GUIDE_TRIGGERS) {
      render(<App />);
      fireEvent.click(screen.getByRole("button", { name: GUIDE_TRIGGERS[name] }));
      const dialog = screen.getByRole("dialog", { name: "How it works" });
      const help = within(dialog);
      return {
        dialog,
        help,
        toggle: (title: string) => fireEvent.click(help.getByText(title, { selector: "summary" })),
        // Reads every open section, including those in panels that are not shown.
        opened: () => [...dialog.querySelectorAll("details[open] > summary")].map((summary) => summary.textContent),
      };
    }

    it("closes the open section when another one is opened, and when it is selected again", () => {
      const { toggle, opened } = openGuide("In the browser");

      toggle(EXAMPLE);
      expect(opened()).toEqual([EXAMPLE]);
      toggle(RESULTS);
      expect(opened()).toEqual([RESULTS]);
      toggle(RESULTS);
      expect(opened()).toEqual([]);
    });

    it("starts closed after switching workflow or tab, and after the guide is reopened", () => {
      const { help, toggle, opened } = openGuide("In the browser");

      toggle(EXAMPLE);
      fireEvent.click(help.getByRole("tab", { name: "Inspect evidence" }));
      expect(opened()).toEqual([]);
      toggle(INSPECTION);
      // Selecting the tab that is already shown does not discard what the reader opened.
      fireEvent.click(help.getByRole("tab", { name: "Inspect evidence" }));
      fireEvent.click(help.getByRole("tab", { name: "In the browser" }));
      expect(opened()).toEqual([INSPECTION]);
      fireEvent.click(help.getByRole("tab", { name: "From the command line" }));
      expect(opened()).toEqual([]);
      toggle(CLI_RESULTS);
      expect(opened()).toEqual([CLI_RESULTS]);
      toggle(DOTNET);
      expect(opened()).toEqual([DOTNET]);
      fireEvent.click(help.getByRole("tab", { name: "In the browser" }));
      fireEvent.click(help.getByRole("tab", { name: "From the command line" }));
      expect(opened()).toEqual([]);

      toggle(DOTNET);
      fireEvent.click(help.getByRole("button", { name: "Close" }));
      fireEvent.click(screen.getByRole("button", { name: "CLI guide" }));
      expect(opened()).toEqual([]);
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it("follows the browser when it opens or closes a section without a click", () => {
      const { dialog, toggle, opened } = openGuide("In the browser");
      const section = (title: string) => within(dialog).getByText(title, { selector: "summary" }).closest("details")!;

      toggle(EXAMPLE);
      // Searching for text on the page makes the browser expand the section that contains it.
      const results = section(RESULTS);
      results.open = true;
      fireEvent(results, new Event("toggle"));
      expect(opened()).toEqual([RESULTS]);
      results.open = false;
      fireEvent(results, new Event("toggle"));
      expect(opened()).toEqual([]);
    });
  });

  describe("revealing an opened section", () => {
    // jsdom has no layout, so each element reports the geometry the test gives it.
    function placeAt(element: HTMLElement, { top, height, clientHeight = height }: { top: number; height: number; clientHeight?: number }) {
      element.getBoundingClientRect = () => ({
        top, height, bottom: top + height, y: top, left: 0, right: 0, x: 0, width: 0, toJSON: () => ({}),
      });
      Object.defineProperty(element, "clientHeight", { configurable: true, value: clientHeight });
    }

    function openExample() {
      render(<App />);
      fireEvent.click(screen.getByRole("button", { name: "Browser guide" }));
      const dialog = screen.getByRole("dialog", { name: "How it works" }) as HTMLDialogElement;
      const panel = within(dialog).getByRole("tabpanel", { name: "In the browser" });
      const summary = within(dialog).getByText("When a command returns no result (Python API example)", { selector: "summary" });
      const followingHeading = within(dialog).getByText("Understanding results and further reading", { selector: "summary" });
      return { dialog, panel, summary, followingHeading, details: summary.closest("details")! };
    }

    it("scrolls the content panel just far enough to show a section with clearance", () => {
      const { panel, summary, followingHeading, details } = openExample();
      const pageScroll = vi.spyOn(window, "scrollTo");
      placeAt(panel, { top: 100, height: 400 });
      placeAt(details, { top: 450, height: 300 });
      placeAt(summary, { top: 483, height: 30 });
      placeAt(followingHeading, { top: 798, height: 90 });
      panel.scrollTop = 40;

      fireEvent.click(summary);

      // The section ends 250px below the visible area and needs another 24px of clearance.
      expect(panel.scrollTop).toBe(314);
      // Closing it leaves the position alone.
      fireEvent.click(summary);
      expect(panel.scrollTop).toBe(314);
      expect(pageScroll).not.toHaveBeenCalled();
      expect(scrollIntoViewMock).not.toHaveBeenCalled();
    });

    it("reveals a long section's heading below its divider in a short dialog", () => {
      const { dialog, panel, summary, followingHeading, details } = openExample();
      // The rendered switch to whole-dialog scrolling is checked in the browser tests.
      dialog.dataset.scrollWhole = "true";
      placeAt(dialog, { top: 0, height: 414 });
      placeAt(panel, { top: 160, height: 2000 });
      placeAt(details, { top: 700, height: 900 });
      // A wrapped heading fits only when the divider and its padding are scrolled away.
      placeAt(summary, { top: 733, height: 370 });
      placeAt(followingHeading, { top: 1650, height: 80 });
      summary.style.scrollMarginTop = "16px";

      fireEvent.click(summary);

      expect(dialog.scrollTop).toBe(717);
      expect(panel.scrollTop).toBe(0);
    });

    it("keeps a section that the browser opened where the browser put it", () => {
      const { panel, summary } = openExample();
      const example = summary.closest("details")!;
      const results = within(panel).getByText("Understanding results and further reading", { selector: "summary" }).closest("details")!;
      fireEvent.click(summary);
      placeAt(panel, { top: 100, height: 400 });
      // Closing the example above it moves the results section up by 250px.
      results.getBoundingClientRect = () => {
        const top = example.open ? 450 : 200;
        return { top, height: 300, bottom: top + 300, y: top, left: 0, right: 0, x: 0, width: 0, toJSON: () => ({}) };
      };
      panel.scrollTop = 300;

      // Finding text on the page makes the browser open the section and scroll to the text.
      results.open = true;
      fireEvent(results, new Event("toggle"));

      expect(example).not.toHaveAttribute("open");
      // The panel moves back by the same distance instead of revealing the heading.
      expect(panel.scrollTop).toBe(50);
    });

    it("leaves the position alone when the whole section is already visible", () => {
      const { panel, summary, followingHeading, details } = openExample();
      placeAt(panel, { top: 100, height: 400 });
      placeAt(details, { top: 120, height: 200 });
      placeAt(summary, { top: 153, height: 30 });
      placeAt(followingHeading, { top: 380, height: 30 });
      panel.scrollTop = 75;

      fireEvent.click(summary);

      expect(panel.scrollTop).toBe(75);
    });
  });

  it("explains local CLI setup and shows a complete selectable command", () => {
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: "CLI guide" }));

    const help = screen.getByRole("dialog", { name: "How it works" });
    const guidance = within(help);
    const command = guidance.getByRole("region", { name: "CLI verification command" });

    expect(guidance.getAllByRole("heading").map((heading) => heading.textContent)).toEqual([
      "How it works",
    ]);
    const cliPanel = within(guidance.getByRole("tabpanel", { name: "From the command line" }));
    expect(cliPanel.getByText(/^To try the example, open a terminal/)).toHaveTextContent(
      "To try the example, open a terminal in the OrbiRig repository root and run uv sync --locked to install OrbiRig. Then run the verification command:",
    );
    expect(guidance.getByRole("tabpanel", { name: "From the command line" }).querySelector("p"))
      .toBe(cliPanel.getByText("The command line verifies an observation stored in a local JSON file."));
    expect(cliPanel.queryByText(/^An observation records the command/)).not.toBeInTheDocument();
    expect(command).toHaveAttribute("tabindex", "0");
    expect(command.querySelector("code")?.textContent).toBe([
      "uv run --no-sync orbirig verify-observation docs/examples/nominal-to-safe.json \\",
      "  --scenario nominal_to_safe_mode \\",
      "  --execution-id demo-001 \\",
      "  --executed-at 2026-10-21T10:00:00Z",
    ].join("\n"));
    const ownObservation = cliPanel.getByText(/^To verify your own observation/);
    expect(ownObservation).toBeVisible();
    expect(ownObservation).toHaveTextContent(
      "To verify your own observation, provide the path to its UTF-8 JSON file and choose the scenario to check. " +
      "Choose an execution ID for the run and use the command's execution time in UTC.",
    );
    expect(guidance.getByText(/The command prints JSON evidence/)).toHaveTextContent(
      "The command prints JSON evidence containing the individual checks and overall PASS or FAIL result.",
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("keeps the CLI essentials visible and puts exit codes and documentation in their own section", () => {
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: "CLI guide" }));

    const cli = within(screen.getByRole("dialog", { name: "How it works" }));
    const summary = cli.getByText("Understanding CLI results and exit codes", { selector: "summary" });
    const section = summary.closest("details")!;

    // Setup, the command and the output summary are outside expandable sections.
    expect(cli.getByText(/^To try the example, open a terminal/)).toBeVisible();
    expect(cli.getByRole("region", { name: "CLI verification command" })).toBeVisible();
    const output = cli.getByText(/The command prints JSON evidence/);
    expect(output).toBeVisible();
    expect(output).toHaveTextContent(
      "The command prints JSON evidence containing the individual checks and overall PASS or FAIL result.",
    );
    expect(output).not.toHaveTextContent(/exit code/i);

    // Exit codes and the documentation link wait in a section that starts closed.
    expect(section).not.toHaveAttribute("open");
    const codes = within(section).getByText(/^Exit code/);
    expect(codes).not.toBeVisible();
    fireEvent.click(summary);
    expect(section).toHaveAttribute("open");
    expect(codes).toBeVisible();
    // Completed PASS and FAIL stay apart from input, file and internal errors.
    expect(codes).toHaveTextContent(
      "Exit code 0 means PASS, while 1 means verification completed with FAIL. Invalid input returns 2, file or output errors return 3, and unexpected internal errors return 4.",
    );
    expect([...codes.querySelectorAll("strong")].map((element) => element.textContent)).toEqual(["PASS", "FAIL"]);
    expect([...codes.querySelectorAll("code")].map((element) => element.textContent)).toEqual([
      "0", "1", "2", "3", "4",
    ]);
    const link = within(section).getByRole("link", { name: /^CLI setup and full instructions/ });
    expect(link).toBeVisible();
    expect(link).toHaveAttribute("href", "https://github.com/NikolayAir/OrbiRig/blob/main/docs/cli.md");
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noreferrer");

    // The optional C#/.NET example is a separate section, and opening it replaces this one.
    const dotnetSummary = cli.getByText("Verify a C#/.NET program (optional)", { selector: "summary" });
    const dotnet = dotnetSummary.closest("details")!;
    expect(section.contains(dotnet)).toBe(false);
    fireEvent.click(dotnetSummary);
    expect(dotnet).toHaveAttribute("open");
    expect(section).not.toHaveAttribute("open");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each(["In the browser", "From the command line"] as const)("preserves verification inputs through %s help and workflow switches", (name) => {
    render(<App />);

    fireEvent.change(screen.getByLabelText("Execution ID"), {
      target: { value: "exec-preserved" },
    });
    fireEvent.change(screen.getByLabelText("Execution time (UTC)"), {
      target: { value: "2026-08-25T18:30:00Z" },
    });
    fireEvent.change(screen.getByLabelText("Scenario"), {
      target: { value: "safe_to_nominal_mode" },
    });
    fireEvent.change(screen.getByLabelText("Observation evidence JSON"), {
      target: { value: "preserved observation" },
    });

    fireEvent.click(screen.getByRole("button", { name: GUIDE_TRIGGERS[name] }));
    const help = screen.getByRole("dialog", { name: "How it works" });
    expect(help).toHaveAttribute("open");
    const otherGuide = name === "In the browser" ? "From the command line" : "In the browser";
    fireEvent.click(within(help).getByRole("tab", { name: otherGuide }));
    fireEvent.click(within(help).getByRole("tab", { name: "In the browser" }));
    fireEvent.click(within(help).getByRole("tab", { name: "Inspect evidence" }));
    fireEvent.click(within(help).getByRole("tab", { name: "Verify observation" }));
    fireEvent.click(within(help).getByRole("button", { name: "Close" }));
    selectInspectionWorkflow();
    selectVerificationWorkflow();
    expect(help).not.toHaveAttribute("open");

    expect(screen.getByLabelText("Execution ID")).toHaveValue(
      "exec-preserved",
    );
    expect(screen.getByLabelText("Execution time (UTC)")).toHaveValue(
      "2026-08-25T18:30:00Z",
    );
    expect(screen.getByLabelText("Scenario")).toHaveValue(
      "safe_to_nominal_mode",
    );
    expect(screen.getByLabelText("Observation evidence JSON")).toHaveValue(
      "preserved observation",
    );
  });

  it.each([
    ["Verify observation", "observation-verification", "Check a command result against a scenario."],
    ["Inspect evidence", "evidence-inspection", "Validate JSON and recheck saved results."],
  ])("keeps %s headings and instructions accessible without introduction help", (title, headingId, guidance) => {
    render(<App />);
    if (title === "Inspect evidence") selectInspectionWorkflow();

    const region = screen.getByRole("region", { name: title });
    const heading = within(region).getByRole("heading", { name: title, level: 2 });
    expect(heading).toHaveAttribute("id", headingId);
    expect(region).toHaveAttribute("aria-labelledby", headingId);
    expect(screen.queryByRole("button", { name: `About ${title}` })).not.toBeInTheDocument();
    expect(within(screen.getByRole("button", { name: `Show ${title}` })).getByText(guidance)).toBeVisible();

    fireEvent.click(screen.getByRole("button", { name: "Browser guide" }));
    const help = within(screen.getByRole("dialog", { name: "How it works" }));
    fireEvent.click(help.getByRole("tab", { name: title }));
    const instructions = help.getByRole("tabpanel", { name: title });
    expect(instructions).toBeVisible();
    const steps = instructions.querySelector(":scope > ol");
    expect(steps).toBeVisible();
    expect(steps).toHaveTextContent(`Choose ${title} to review`);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("dismisses field help on switching without changing inspection inputs", () => {
    render(<App />);
    selectInspectionWorkflow();
    fireEvent.change(screen.getByLabelText("Evidence JSON"), { target: { value: "edited evidence" } });
    selectVerifiedExecutionSequence();
    fireEvent.click(screen.getByRole("button", { name: "About Evidence JSON" }));
    selectVerificationWorkflow();
    expect(screen.getByRole("button", { name: "About Execution ID" }).parentElement).toHaveAttribute("data-open", "false");
    selectInspectionWorkflow();
    expect(screen.getByRole("button", { name: "About Evidence JSON" }).parentElement).toHaveAttribute("data-open", "false");
    expect(screen.getByLabelText("Evidence JSON")).toHaveValue("edited evidence");
    expect(screen.getByRole("radio", { name: "Verified execution sequence" })).toBeChecked();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("provides accessible, dismissible Scenario help", () => {
    render(<App />);

    const help = screen.getByRole("button", { name: "About Scenario" });
    const description = screen.getByText(/^Choose the scenario that defines the expected command behaviour/);
    const scenario = screen.getByLabelText("Scenario");
    const helpContainer = help.parentElement;

    expect(help).toHaveAttribute(
      "aria-describedby",
      "scenario-help-description",
    );
    expect(scenario).toHaveAttribute(
      "aria-describedby",
      "scenario-help-description",
    );
    expect(description).toHaveTextContent(
      "The NOMINAL to NOMINAL rejection scenario expects a request for NOMINAL to be rejected when the system is already in NOMINAL.",
    );

    help.focus();
    expect(document.activeElement).toBe(help);

    fireEvent.click(help);
    expect(helpContainer).toHaveAttribute("data-open", "true");

    fireEvent.click(help);
    expect(helpContainer).toHaveAttribute("data-open", "false");
    expect(helpContainer).toHaveAttribute("data-dismissed", "true");
    expect(help).toHaveFocus();

    fireEvent.click(help);
    expect(helpContainer).toHaveAttribute("data-open", "true");
    expect(helpContainer).toHaveAttribute("data-dismissed", "false");

    fireEvent.keyDown(help, { key: "Escape" });
    expect(helpContainer).toHaveAttribute("data-open", "false");
    expect(helpContainer).toHaveAttribute("data-dismissed", "true");
    expect(help).toHaveFocus();
  });

  it("provides accessible, dismissible Execution ID help", () => {
    render(<App />);

    const help = screen.getByRole("button", { name: "About Execution ID" });
    const description = screen.getByText(/^An identifier you choose for the recorded command execution/);
    const executionId = screen.getByLabelText("Execution ID");
    const helpContainer = help.parentElement;

    expect(help).toHaveAttribute(
      "aria-describedby",
      "execution-id-help-description",
    );
    expect(executionId).toHaveAttribute(
      "aria-describedby",
      "execution-id-help-description",
    );
    expect(description).toHaveAttribute("role", "tooltip");
    expect(executionId).toHaveAccessibleDescription(
      "An identifier you choose for the recorded command execution, such as run-001. It is saved with the result.",
    );
    expect(description.querySelector("code")).toHaveTextContent("run-001");

    help.focus();
    fireEvent.click(help);
    expect(helpContainer).toHaveAttribute("data-open", "true");

    fireEvent.click(help);
    expect(helpContainer).toHaveAttribute("data-open", "false");
    expect(helpContainer).toHaveAttribute("data-dismissed", "true");
    expect(help).toHaveFocus();

    fireEvent.click(help);
    expect(helpContainer).toHaveAttribute("data-dismissed", "false");
    fireEvent.keyDown(help, { key: "Escape" });
    expect(helpContainer).toHaveAttribute("data-open", "false");
    expect(helpContainer).toHaveAttribute("data-dismissed", "true");
    expect(help).toHaveFocus();
  });

  it("keeps only one contextual-help control click-pinned at a time", () => {
    render(<App />);

    const executionIdHelp = screen.getByRole("button", {
      name: "About Execution ID",
    });
    const scenarioHelp = screen.getByRole("button", {
      name: "About Scenario",
    });

    fireEvent.click(executionIdHelp);
    expect(executionIdHelp.parentElement).toHaveAttribute("data-open", "true");
    expect(scenarioHelp.parentElement).toHaveAttribute("data-open", "false");

    fireEvent.click(scenarioHelp);
    expect(executionIdHelp.parentElement).toHaveAttribute("data-open", "false");
    expect(scenarioHelp.parentElement).toHaveAttribute("data-open", "true");

    const evidenceHelp = screen.getByRole("button", { name: "About Observation evidence JSON" });
    fireEvent.click(evidenceHelp);
    expect(scenarioHelp.parentElement).toHaveAttribute("data-open", "false");
    expect(evidenceHelp.parentElement).toHaveAttribute("data-open", "true");
  });

  it("provides accessible Evidence JSON help and closes it when switching workflows", () => {
    render(<App />);
    selectInspectionWorkflow();
    const help = screen.getByRole("button", { name: "About Evidence JSON" });
    const input = screen.getByLabelText("Evidence JSON", { exact: true });
    const description = "Open a JSON file or paste the complete document for the selected evidence type. Use Load example to try a sample.";
    expect(help).toHaveAccessibleDescription(description);
    expect(input).toHaveAccessibleDescription(description);
    fireEvent.change(input, { target: { value: "preserved JSON" } });
    fireEvent.click(help);
    expect(help.parentElement).toHaveAttribute("data-open", "true");
    fireEvent.keyDown(help, { key: "Escape" });
    expect(help.parentElement).toHaveAttribute("data-open", "false");
    fireEvent.click(help);
    selectVerificationWorkflow();
    selectInspectionWorkflow();
    expect(screen.getByRole("button", { name: "About Evidence JSON" }).parentElement).toHaveAttribute("data-open", "false");
    expect(screen.getByLabelText("Evidence JSON", { exact: true })).toHaveValue("preserved JSON");
  });

  it.each([
    ["About Execution ID", "Execution ID"],
    ["About Execution time (UTC)", "Execution time (UTC)"],
    ["About Scenario", "Scenario"],
    ["About Observation evidence JSON", "Observation evidence JSON"],
    ["About Evidence JSON", "Evidence JSON"],
  ])(
    "dismisses pinned %s on outside pointer interaction",
    (helpName, outsideLabel) => {
      render(<App />);
      if (helpName === "About Evidence JSON") selectInspectionWorkflow();

      const help = screen.getByRole("button", { name: helpName });
      const outsideControl = screen.getByLabelText(outsideLabel);
      help.focus();
      fireEvent.click(help);

      expect(help.parentElement).toHaveAttribute("data-open", "true");
      expect(document.activeElement).toBe(help);

      fireEvent.pointerDown(outsideControl);

      expect(help.parentElement).toHaveAttribute("data-open", "false");
      expect(help.parentElement).toHaveAttribute("data-dismissed", "true");
      expect(document.activeElement).not.toBe(help);
      fireEvent.pointerEnter(help.parentElement!);
      expect(help.parentElement).toHaveAttribute("data-dismissed", "false");
    },
  );

  it.each([
    ["Verify observation", ["Supported scenarios and checks", "Execution ID and UTC time rules"]],
    ["Inspect evidence", ["Evidence formats and JSON rules", "How saved evidence is rechecked", "What validation establishes"]],
  ])("links %s guidance to its documentation without leaving the page", (tab, names) => {
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: "Browser guide" }));
    const guidance = within(screen.getByRole("dialog", { name: "How it works" }));
    fireEvent.click(guidance.getByRole("tab", { name: tab }));
    const links = within(guidance.getByRole("tabpanel", { name: tab }).querySelector(".workflow-help-links")!).getAllByRole("link");
    expect(links.map(link => link.textContent)).toEqual(names.map(name => `${name} (opens in a new tab)`));
    for (const link of links) {
      expect(link).toHaveAttribute("target", "_blank");
      expect(link).toHaveAttribute("rel", "noreferrer");
    }
  });

  it("offers one documentation link that keeps the current page open", () => {
    render(<App />);
    const section = within(screen.getByRole("region", { name: "How it works" }));
    const link = section.getByRole("link", { name: "Documentation (opens in a new tab)" });
    expect(link).toHaveAttribute("href", "https://github.com/NikolayAir/OrbiRig#documentation");
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noreferrer");
  });
});
