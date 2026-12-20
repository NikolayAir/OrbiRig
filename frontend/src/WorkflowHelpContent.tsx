import type { ReactNode } from "react";

import { DocLink } from "./DocLink";
import { LINKS } from "./workflowContent";

export type ExpandableSection =
  | "python-example"
  | "verification-results"
  | "inspection-results"
  | "simulation-results"
  | "simulation-replay"
  | "simulation-evidence"
  | "telemetry-eclipses"
  | "telemetry-records"
  | "telemetry-checks"
  | "cli-results"
  | "dotnet-example";

type HelpContentProps = {
  openSection: ExpandableSection | null;
  onOpenChange: (id: ExpandableSection, open: boolean, browserTop?: number) => void;
};

// One shared state value controls expanded sections. Selecting a section closes
// the previous section in the same update.
function ExpandableHelpSection({
  id, className, title, openSection, onOpenChange, children,
}: HelpContentProps & {
  id: ExpandableSection;
  className: string;
  title: string;
  children: ReactNode;
}) {
  const open = openSection === id;
  return (
    <details
      className={className}
      data-help-section={id}
      open={open}
      onToggle={(event) => {
        // The browser can open a section without a click, for example when it finds searched
        // text. It has already scrolled to that text, so pass on where the section is now.
        const details = event.currentTarget;
        if (details.open !== open) onOpenChange(id, details.open, details.getBoundingClientRect().top);
      }}
    >
      <summary
        onClick={(event) => {
          // Handle explicit activation in the guide's state so onToggle can
          // recognise a section the browser opened to reveal found text.
          event.preventDefault();
          onOpenChange(id, !open);
        }}
      >
        {title}
      </summary>
      {children}
    </details>
  );
}

export function VerificationHelpContent(props: HelpContentProps) {
  return (
    <>
      <p>Open <strong>Load example</strong> and choose <strong>Standard example</strong> or <strong>Failing example</strong>. Then choose <strong>Verify observation</strong>.</p>
      <ol>
        <li>
          For your own observation, select a <strong>Scenario</strong>, such as <strong>NOMINAL to SAFE</strong>.
        </li>
        <li>
          Enter an <strong>Execution ID</strong> and the time the command ran in <strong>Execution time (UTC)</strong>.
        </li>
        <li>Choose <strong>Open JSON file</strong> (the folder icon) or paste the observation into <strong>Observation evidence JSON</strong>.</li>
        <li>
          Choose <strong>Verify observation</strong> to see the individual checks
          and overall <strong>PASS</strong> or <strong>FAIL</strong> result.
        </li>
        <li>
          Choose <strong>Download result JSON</strong> to save the result.
          In <strong>Inspect evidence</strong>, select <strong>Verified execution</strong> and
          reopen the file with <strong>Open JSON file</strong>.
          Then choose <strong>Inspect evidence</strong> to see the same checks and outcome.
        </li>
      </ol>
      <ExpandableHelpSection
        id="python-example"
        className="workflow-help-example"
        title="When a command returns no result (Python API example)"
        {...props}
      >
        <p>
          Example from a local run using the Python API.
        </p>
        <ol>
          <li>A command requests a change from NOMINAL to SAFE.</li>
          <li>
            The independent test target saves SAFE, then exits before returning an observation.
          </li>
          <li>
            OrbiRig reports a <strong>collection error</strong>. With no observation to check,
            it has no <strong>PASS</strong> or <strong>FAIL</strong> result.
          </li>
          <li>
            Reading the target's state file confirms it saved SAFE.
          </li>
          <li>
            The next command starts from SAFE, changes to NOMINAL and produces <strong>PASS</strong>.
          </li>
        </ol>
        <p>
          After a collection error, check the target separately to find out whether it saved a change.
        </p>
        <p><DocLink href={LINKS.statefulTarget}>Run the Python example</DocLink></p>
      </ExpandableHelpSection>
      <ExpandableHelpSection
        id="verification-results"
        className="workflow-help-reference"
        title="Understanding results and further reading"
        {...props}
      >
        <p>
          <strong>PASS</strong> means the recorded behaviour matches the selected
          scenario. This can include a rejected command if rejection was expected.
        </p>
        <p>
          <strong>FAIL</strong> means the observation is valid, but one or more verification
          checks do not meet their expectations. Invalid input is reported as an error, not as a FAIL result.
        </p>
        <p>
          After a completed result, change an input to run <strong>Verify observation</strong> again.
          This clears the previous result.
        </p>
        <ul className="workflow-help-links">
          <li><DocLink href={LINKS.scenarios}>Supported scenarios and checks</DocLink></li>
          <li><DocLink href={LINKS.executionMetadata}>Execution ID and UTC time rules</DocLink></li>
        </ul>
      </ExpandableHelpSection>
    </>
  );
}

export function InspectionHelpContent(props: HelpContentProps) {
  return (
    <>
      <ol>
        <li>
          Select the <strong>Evidence type</strong> that matches your document.
        </li>
        <li>
          Choose <strong>Open JSON file</strong> (the folder icon) or paste the document into <strong>Evidence JSON</strong>.
          To try a sample, use <strong>Load example</strong>.
        </li>
        <li>
          Choose <strong>Inspect evidence</strong> to see the recorded values
          and any saved verification results.
        </li>
        <li>
          Choose <strong>Download evidence JSON</strong> to save the submitted JSON after a successful inspection.
        </li>
      </ol>
      <ExpandableHelpSection
        id="inspection-results"
        className="workflow-help-reference"
        title="Understanding inspection and further reading"
        {...props}
      >
        <p>
          Inspecting an observation validates its JSON by checking the format, fields and values.
          To compare the reported result with a scenario, use <strong>Verify observation</strong>.
        </p>
        <p>
          For verified evidence, OrbiRig also recalculates the checks from the saved
          scenario and observation. A saved <strong>FAIL</strong> is valid when the stored
          results agree with those checks. In a sequence, each continuity check compares
          the ending mode of one record with the starting mode of the next.
        </p>
        <p>
          After a successful inspection, change the JSON or evidence type to run{" "}
          <strong>Inspect evidence</strong> again. This clears the previous result.
        </p>
        <ul className="workflow-help-links">
          <li><DocLink href={LINKS.evidenceFormats}>Evidence formats and JSON rules</DocLink></li>
          <li><DocLink href={LINKS.savedEvidence}>How saved evidence is rechecked</DocLink></li>
          <li><DocLink href={LINKS.validationLimits}>What validation establishes</DocLink></li>
        </ul>
      </ExpandableHelpSection>
    </>
  );
}

export function SimulationHelpContent(props: HelpContentProps) {
  return (
    <>
      <ol>
        <li>Set <strong>Fault profile</strong> to <strong>No fault</strong> and choose <strong>Run simulation</strong> to establish a baseline.</li>
        <li>Choose <strong>Payload stuck on</strong> or <strong>Stale telemetry</strong> and run again.</li>
        <li>Follow the verdict link and select a requirement to inspect its supporting readings.</li>
        <li>Use <strong>Compare with baseline</strong> at the selected <strong>Simulation time</strong>.</li>
        <li>Save the run with <strong>Export evidence</strong>. Reopen it with <strong>Open evidence</strong>.</li>
      </ol>
      <ExpandableHelpSection
        id="simulation-results"
        className="workflow-help-reference"
        title="Faults and verification results"
        {...props}
      >
        <p>
          <strong>Payload stuck on</strong> keeps the payload drawing power in SAFE.{" "}
          <strong>Stale telemetry</strong> reports the first SAFE measurement again in the next three records.
          Open <strong>Scenario parameters</strong> to check eclipse times, battery values, power settings and the telemetry age limit.
        </p>
        <p>
          <strong>PASS</strong> means every requirement passed. A failed requirement gives <strong>FAIL</strong> even
          if other checks are unavailable. If any check is unavailable and none failed, the verdict is{" "}
          <strong>INCONCLUSIVE</strong>. Collection errors and invalid telemetry produce a diagnostic without a verdict.
        </p>
        <p>
          Each requirement shows its acceptance criterion and the observed values. When it cites readings,
          replay moves to the earliest cited delivery time. Each <strong>Go to</strong> button selects a delivery
          time and moves keyboard focus to the <strong>Simulation time</strong> slider.
        </p>
      </ExpandableHelpSection>
      <ExpandableHelpSection
        id="simulation-replay"
        className="workflow-help-reference"
        title="Replay and baseline comparisons"
        {...props}
      >
        <p>
          Move the <strong>Simulation time</strong> slider or choose <strong>Play replay</strong>.
          In <strong>Telemetry samples</strong>, <strong>Measured</strong> shows when the reading was taken
          and <strong>Delivered</strong> shows when it was reported. A stale record carries an earlier measurement.
          Choose a time in the <strong>Delivered</strong> column to move replay there.
          With the table focused, use the Left and Right arrow keys to scroll through its columns.
        </p>
        <p>
          The baseline must be a passing <strong>No fault</strong> run with the same scenario settings,
          model and requirements version. To compare saved runs, open the baseline first, then the fault run.
          A difference is available only when both runs have a fresh measurement at the selected time.
        </p>
      </ExpandableHelpSection>
      <ExpandableHelpSection
        id="simulation-evidence"
        className="workflow-help-reference"
        title="Saved runs, requests and further reading"
        {...props}
      >
        <p>
          <strong>Export evidence</strong> saves the run or its diagnostic as JSON. Keep the file to reopen it
          after closing the page. <strong>Open evidence</strong> rechecks a saved run under its recorded rules.
          You can replay the readings of a completed run.
        </p>
        <p>
          <strong>Cancel request</strong> stops the browser from waiting. A run that has already started can continue on
          the server. The Lab keeps the last result when you choose a different profile or switch workflows.
        </p>
        <ul className="workflow-help-links">
          <li><DocLink href={LINKS.simulationQuickStart}>Simulation Lab quick start and diagrams</DocLink></li>
          <li><DocLink href={LINKS.simulation}>EPS scenario and simulation evidence</DocLink></li>
          <li><DocLink href={LINKS.simulationCommands}>Run or recheck from the terminal</DocLink></li>
        </ul>
      </ExpandableHelpSection>
    </>
  );
}

export function TelemetryHelpContent(props: HelpContentProps) {
  return (
    <>
      <ol>
        <li>Choose <strong>Open recorded case</strong> to explore Mars Express observations.</li>
        <li>Select a <strong>Thermal current channel</strong>. Use <strong>Comparison</strong> to compare mean currents across eclipses.</li>
        <li>Choose <strong>Day timeline</strong> or a numbered eclipse to view the plots.</li>
        <li>Select a reading on a plot and inspect its UTC timestamp in <strong>Source records</strong>.</li>
        <li>Save the investigation with <strong>Download JSON</strong>. Recheck it with <strong>Open JSON</strong>.</li>
      </ol>
      <p>
        In the investigation, choose <strong>How to read this</strong> beside the view heading for help
        interpreting the records.
      </p>
      <ExpandableHelpSection
        id="telemetry-eclipses"
        className="workflow-help-reference"
        title="Eclipse phases and current statistics"
        {...props}
      >
        <p>
          The recorded case covers three thermal power lines and four eclipses on 15 April 2009 UTC.
          In penumbra, Mars partly blocks sunlight.{" "}
          <strong>Before entry</strong> and <strong>After exit</strong> refer to the penumbra boundaries.
          The interval between them includes any time in <strong>Full shadow</strong> (umbra).
        </p>
        <p>
          <strong>Comparison</strong> shows the mean current and sample count for the selected channel in each window.
          Coverage spans all three channels. <strong>Show more digits</strong> displays the means from Python
          without the table’s usual rounding. Extra digits do not indicate measurement accuracy.
        </p>
        <p>
          Select an eclipse to see its boundaries and statistics. Returning to <strong>Comparison</strong> keeps
          the selected channel and cursor time.
        </p>
      </ExpandableHelpSection>
      <ExpandableHelpSection
        id="telemetry-records"
        className="workflow-help-reference"
        title="Source records and operations"
        {...props}
      >
        <p>
          Use <strong>Browse samples</strong> to choose current readings or solar angles.{" "}
          <strong>Previous</strong>, <strong>Next</strong> and the slider’s arrow keys step through that series.
          In a gap or an empty part of the plot, the cursor keeps the time you chose. A recorded sample can
          lack a value. A matched angle shows its own timestamp and its offset from the current sample.
        </p>
        <p>
          Choose a phase boundary to see the original event record. Select a command or event mark to see its
          recorded timestamp, or a time on a pointing track to see all intervals that cover it.
        </p>
        <p>
          In <strong>Recorded operations</strong>, browse <strong>Pointing</strong>, <strong>Commands</strong> or{" "}
          <strong>Events</strong> without moving the cursor. <strong>Near selected time</strong> focuses the closest
          record. The time difference refers to the command, event or nearest pointing boundary.
          Selecting a record moves the cursor.
        </p>
      </ExpandableHelpSection>
      <ExpandableHelpSection
        id="telemetry-checks"
        className="workflow-help-reference"
        title="Data checks, sources and further reading"
        {...props}
      >
        <p>
          In <strong>Recorded data checks</strong>, the eclipse check uses all retained eclipse markers.
          The spacecraft-axis check covers the UTC day. <strong>Show supporting axis angles</strong> opens the record
          behind that check. For missing or out-of-range panel angles, use each finding’s button to open the
          first affected record. <strong>Insufficient context</strong> means missing records or values leave a check unresolved.
        </p>
        <p>
          In <strong>Source and licence</strong>, <strong>Snapshot identity</strong> reports whether the observations
          match the bundled excerpt. The section lists the archive’s LTDATA daily eclipse duration and the
          total time within the UTC day calculated from complete EVTF Mars penumbra intervals.
        </p>
        <p><DocLink href={LINKS.marsExpress}>Mars Express data and analysis guide</DocLink></p>
      </ExpandableHelpSection>
    </>
  );
}

export function CommandLineHelpContent(props: HelpContentProps) {
  return (
    <>
      <p>The command line verifies an observation stored in a local JSON file.</p>
      <p>
        To try the example, open a terminal in the OrbiRig repository root and run <code>uv sync --locked</code> to install OrbiRig.
        Then run the verification command:
      </p>
      <pre
        className="workflow-help-command"
        role="region"
        aria-label="CLI verification command"
        tabIndex={0}
      >
        <code>{`uv run --no-sync orbirig verify-observation docs/examples/nominal-to-safe.json \\
  --scenario nominal_to_safe_mode \\
  --execution-id demo-001 \\
  --executed-at 2026-10-21T10:00:00Z`}</code>
      </pre>
      <p>
        To verify your own observation, provide the path to its UTF-8 JSON file and choose the scenario to check.
        Choose an execution ID for the run and use the command's execution time in UTC.
      </p>
      <p>
        The command prints JSON evidence containing the individual checks and overall <strong>PASS</strong> or <strong>FAIL</strong> result.
      </p>
      <ExpandableHelpSection
        id="cli-results"
        className="workflow-help-reference"
        title="Understanding CLI results and exit codes"
        {...props}
      >
        <p>
          Exit code <code>0</code> means <strong>PASS</strong>, while <code>1</code> means
          verification completed with <strong>FAIL</strong>. Invalid input returns <code>2</code>,
          file or output errors return <code>3</code>, and unexpected internal
          errors return <code>4</code>.
        </p>
        <p>
          <DocLink href={LINKS.cli}>CLI setup and full instructions</DocLink>
        </p>
      </ExpandableHelpSection>
      <ExpandableHelpSection
        id="dotnet-example"
        className="workflow-help-example"
        title="Verify a C#/.NET program (optional)"
        {...props}
      >
        <p>
          You can use the Python API to verify command responses from an independent
          C#/.NET program against a scenario you choose.
        </p>
        <p>
          The API starts a new process for each command. The same state file keeps the operating mode between runs.
        </p>
        <p><strong>Example outcomes from a local run</strong></p>
        <ul>
          <li>
            <strong>Round trip.</strong> The mode changes from <code>NOMINAL</code> to <code>SAFE</code> and back.
            OrbiRig reports <strong>PASS</strong>. The second run starts in the mode the first one left.
          </li>
          <li>
            <strong>Stale telemetry.</strong> The target saves <code>SAFE</code> and reports <code>NOMINAL</code> as telemetry.
            OrbiRig records a verification <strong>FAIL</strong>.
          </li>
          <li>
            <strong>Collection error.</strong> The target saves a change and exits before returning an observation.
            OrbiRig reports the error without creating a verified record.
          </li>
        </ul>
        <p>
          Use the .NET 10 SDK to build and run the optional target locally. The example saves
          the stale-telemetry result as JSON for inspection in the browser.
        </p>
        <p><DocLink href={LINKS.dotnetTarget}>Build and verify the C#/.NET example</DocLink></p>
      </ExpandableHelpSection>
    </>
  );
}
