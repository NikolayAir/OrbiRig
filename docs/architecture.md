# Architecture

The Python core owns the scenario rules, JSON validation, verification results and analysis of recorded Mars Express observations. The command line calls the core directly. The React/TypeScript interface uses FastAPI to submit observations and saved evidence, run eclipse simulations or open archived investigations. You can use the core on its own as a Python library.

## Verification flow

The [verification overview in the README](../README.md#how-verification-works) introduces the four checks. The detailed diagram here follows an observation from a JSON file or a command run to a verified record or an error. In both paths, the caller selects the scenario and provides the execution ID and UTC time.

```mermaid
---
config:
  layout: dagre
  look: classic
  flowchart:
    diagramPadding: 16
    wrappingWidth: 280
---
flowchart TD
    accTitle: Observation collection and independent verification
    accDescr: The Python core loads an observation from JSON or collects one by executing the selected scenario's command. Unsuccessful collection produces a collection error. Invalid saved data or a command mismatch at verification produces an input error. Both errors stop before record creation. Python compares a compatible observation with the scenario's expectations. The verified record stores the execution ID, UTC time, four checks and a PASS or FAIL outcome.
    saved["Observation JSON"] --> load("Validate and load JSON")
    load -->|Invalid data| error["<b>Input error</b><br/>no verified record"]
    load --> observation["<b>Observation</b><br/>command + reported values"]
    scenario["Selected scenario"] -->|Command| collect("Collect observation from<br/>ReferenceSpacecraft<br/>or a separate program")
    scenario --> match
    collect --> observation
    collect -->|Collection failure| collectionError["<b>Collection error</b><br/>no verified record"]
    observation --> match{"Does the command<br/>match the scenario?"}
    match -->|No| error
    match -->|Yes| verifier("Run 4 checks against<br/>the scenario's expectations")
    metadata["Execution ID<br/>UTC timestamp"] --> record["<b>Verified execution record</b><br/>scenario + observation + checks<br/>PASS or FAIL"]
    verifier --> record
    record -->|Export| evidence["Versioned JSON evidence"]
    classDef action fill:#3b82f633
    class load,collect,verifier action
```

An invalid execution ID or timestamp also prevents record creation. Both [Python execution helpers](python.md) validate the metadata and scenario before they handle a reference command or start a target. The [subprocess helper](python.md#collect-from-a-separate-program) also validates its timeout before launch.

The Python API builds reference observations directly from `ReferenceSpacecraft` state, acknowledgement and telemetry. For subprocesses, collection validates the returned JSON with the same reader used for saved observations; invalid output follows the collection-error path.

A [collection or verification error](verification.md#collection-and-verification) leaves the external target's state unknown. A completed verification can report `FAIL` using a valid observation.

## Follow a verification request

Start with the [NOMINAL-to-SAFE observation](examples/nominal-to-safe.json). It records an accepted change from `NOMINAL` to `SAFE`, with telemetry also reporting `SAFE`. The [example HTTP request](examples/verify-observation-request.json) pairs the same observation with an execution ID, UTC timestamp and the `nominal_to_safe_mode` scenario.

1. **Submit the form.** React mounts `App` from `main.tsx`. When you choose **Verify observation**, `verifyObservation()` in `App` checks that the required fields are filled and starts the request with the current inputs. [Browser entry point](../frontend/src/main.tsx), [App](../frontend/src/App.tsx)
2. **Send the observation as text.** `verifyObservationRequest()` puts the original text in the `observation_evidence` string of `POST /api/verify/observation`. Keeping the observation as text lets Python detect repeated JSON field names. [API client](../frontend/src/apiClient.ts)
3. **Validate the input.** `verify_observation_evidence()` reads the HTTP request, resolves the selected scenario and calls `deserialize_execution_evidence()` to read a `CommandExecutionObservation`. The handler passes the observation and execution metadata to the verifier. [HTTP adapter](../src/orbirig/web.py), [Evidence reader](../src/orbirig/evidence.py)
4. **Check the command and calculate the results.** `build_verified_execution_record()` first checks that the observation's command matches the selected scenario. A mismatch stops with an input error. For a matching command, Python evaluates the four checks. The ending-mode check in this example expects `SAFE` and finds `SAFE`. All four checks pass, giving the record a `PASS` outcome. [Verification core](../src/orbirig/verification.py)
5. **Display and save the result.** The handler returns display data and the canonical record in `verified_execution_evidence`, produced by `serialize_verified_execution_evidence()`. The browser checks the response shape, displays the results and uses that string for **Download result JSON**. [HTTP adapter](../src/orbirig/web.py), [Response checks](../frontend/src/apiResponses.ts), [Verification panel](../frontend/src/VerificationPanel.tsx), [Evidence details](../frontend/src/EvidenceDetails.tsx)

To follow the file back into the browser, inspect it as **Verified execution**. In Python, `deserialize_verified_execution_evidence()` recomputes the checks and outcome, then compares them with the saved values. A consistent `FAIL` record is valid evidence. When inspecting a sequence, the reader also checks continuity in the document's original record order. [Save and reopen a result](web-interface.md#save-and-reopen-a-result), [Evidence formats](evidence-formats.md)

## Component responsibilities

| Component | Responsibility |
| --- | --- |
| [Models](../src/orbirig/models.py) | Define the supported scenarios, commands, observations, execution metadata and result structures. |
| [Verification](../src/orbirig/verification.py) | Compare observations with explicit scenario expectations and check continuity between adjacent records without changing their order. |
| [Command execution and observation collection](../src/orbirig/execution.py) | Select the scenario's command, collect its observation from [ReferenceSpacecraft](../src/orbirig/reference_sut.py) or a [separate program](../src/orbirig/subprocess_collection.py), then request verification. |
| [Evidence JSON](../src/orbirig/evidence.py) | Validate JSON structures and values, reconstruct and compare derived results before serialising verified evidence, and recompute checks and outcomes when reopening it. |
| [EPS simulation](../src/orbirig/simulation) | Collect simulated telemetry, check independent requirements and reconstruct saved run evidence under the recorded requirements version. |
| [Mars Express dataset](../src/orbirig/mars_express/dataset.py), [analysis](../src/orbirig/mars_express/analysis.py) and [evidence](../src/orbirig/mars_express/evidence.py) | Load and validate archived observations, calculate eclipse statistics and data checks, and reconstruct saved investigations from their source records. |
| [Strict JSON reader](../src/orbirig/_strict_json.py) | Read evidence documents and the HTTP request wrapper. Reject repeated field names, malformed JSON, excessive nesting and integers exceeding Python's configured digit limit. |
| [Command line](../src/orbirig/cli.py) and [HTTP API](../src/orbirig/web.py) | Read input, call the Python core and return results or errors. These interfaces check recorded data without executing spacecraft commands. |
| [Browser interface](../frontend/src/App.tsx) | Submit observations or saved evidence, start eclipse simulations, open recorded investigations and display results, request errors and cancellation status. |

[`ReferenceSpacecraft`](../src/orbirig/reference_sut.py) is a simplified, deterministic test double used to produce repeatable observations. The verifier defines expectations independently of this test double.

The [evidence format reference](evidence-formats.md) lists the stored command evidence fields, their order and the rules for comparing saved and recalculated results. It also links to the separate formats for simulation runs and Mars Express investigations.

### Browser modules

[`App.tsx`](../frontend/src/App.tsx) owns navigation, the verification and inspection form inputs and their request state. Simulation Lab owns its selected scenario, fault profile and run, and the Mars Express panel owns its current investigation. The request hooks stay mounted when you switch between panels, preserving inputs and completed results. Command verification, inspection and Simulation Lab keep submitted requests. Switching away from Simulation Lab cancels an unfinished local file read. Leaving Mars Express cancels pending file reads and requests and keeps the last completed investigation available.

| Module | Responsibility |
| --- | --- |
| [Verification panel](../frontend/src/VerificationPanel.tsx) and [inspection panel](../frontend/src/InspectionPanel.tsx) | Render inputs, actions and feedback from the state passed by `App`. |
| [API client](../frontend/src/apiClient.ts) and [response checks](../frontend/src/apiResponses.ts) | Send the original evidence text and validate replies for command verification and evidence inspection. A verified execution has four checks. A verified sequence has at least two records and one continuity result per adjacent pair. Incomplete replies produce a request error. Python calculates the verification results. |
| [Simulation Lab](../frontend/src/simulationLab/SimulationLab.tsx) and [run results](../frontend/src/simulationLab/Investigation.tsx) | Manage the selected scenario, fault profile and run request, then show a diagnostic or the verdict and individual requirement checks. |
| [Mars Express investigation](../frontend/src/marsExpress/MarsInvestigation.tsx) and [investigation results](../frontend/src/marsExpress/InvestigationResult.tsx) | Open bundled or saved investigations and show comparison statistics, shared UTC plots and supporting source records. |
| [Request tracking](../frontend/src/useCancellableRequest.ts) | Track each workflow's request separately. Abort browser requests on cancellation or when React removes the application from the page, and ignore late responses after cancellation or retry, including after JSON parsing. |
| [Completion feedback](../frontend/src/useWorkflowFeedback.ts) and [focus tracking](../frontend/src/useAbandonResultFocus.ts) | Coordinate announcements, focus and scrolling, giving up automatic focus when the user moves elsewhere. |
| [Evidence details](../frontend/src/EvidenceDetails.tsx) | Display observations, verification checks and sequence records in the order returned by Python. |
| [Field help](../frontend/src/FieldHelp.tsx) and [help state](../frontend/src/useVerificationFieldHelp.ts) | Share the field-tooltip markup and manage deliberate opening, dismissal and a single pinned tooltip. |
| [Page startup](../frontend/index.html) and [appearance settings](../frontend/src/AppearanceSettings.tsx) | Apply the theme and text size before React loads, then handle changes while the page is open. |

A verification download saves the canonical JSON returned by Python. For inspection, the browser keeps the submitted text and evidence type with the successful result. The inspection download includes the whole document even when the sequence view is filtered or paginated.

## Where to make a change

| Task | Start here | Related tests |
| --- | --- | --- |
| Change scenario expectations or checks | [Models](../src/orbirig/models.py), [verification](../src/orbirig/verification.py) | [Invariant checks](../tests/test_verification.py), [verified records](../tests/test_verified_execution.py) |
| Change how saved JSON is read or written | [Evidence JSON](../src/orbirig/evidence.py), [strict JSON reader](../src/orbirig/_strict_json.py) | [Record reading](../tests/test_verified_execution_deserialisation.py), [evidence writers](../tests/test_evidence_writers.py), [sequence evidence](../tests/test_sequence_evidence.py) |
| Change HTTP validation or errors | [HTTP adapter](../src/orbirig/web.py) | [Observation verification](../tests/test_web_observation_verification.py), [evidence diagnostics](../tests/test_web_evidence_diagnostics.py) |
| Change request cancellation or state across workflows | [App](../frontend/src/App.tsx), [request tracking](../frontend/src/useCancellableRequest.ts) | [Request state](../frontend/src/App.request-state.test.tsx), [cancellation](../frontend/src/App.cancellation.test.tsx) |
| Change how the browser opens or saves a file | [File picker](../frontend/src/EvidenceFilePicker.tsx), [API client](../frontend/src/apiClient.ts), [download helper](../frontend/src/downloadEvidence.ts) | [Opening files](../frontend/src/App.open-file.test.tsx), [inspection downloads](../frontend/e2e/inspection-download.spec.ts) |
| Change result presentation or sequence paging | [Evidence details](../frontend/src/EvidenceDetails.tsx) | [Result rendering](../frontend/src/EvidenceDetails.test.tsx), [sequence paging](../frontend/e2e/sequence-pagination.spec.ts) |
| Change Simulation Lab responses or results | [Run client](../frontend/src/simulationLab/api.ts), [run results](../frontend/src/simulationLab/Investigation.tsx) | [Response handling](../frontend/src/simulationLab/SimulationLab.test.tsx), [browser workflow](../frontend/e2e/simulation-lab.spec.ts) |
| Change the Simulation Lab timeline, plots or readings | [State timeline](../frontend/src/simulationLab/StateTimeline.tsx), [plots](../frontend/src/simulationLab/TelemetryChart.tsx), [telemetry summary](../frontend/src/simulationLab/TelemetrySummary.tsx), [sample table](../frontend/src/simulationLab/TelemetryTable.tsx), [calculations and formatting](../frontend/src/simulationLab/format.ts) | [Timeline and table](../frontend/src/simulationLab/StateTimeline.test.tsx), [plot geometry](../frontend/src/simulationLab/TelemetryChart.test.tsx), [telemetry summary](../frontend/src/simulationLab/TelemetrySummary.test.tsx) |
| Change archive loading, analysis or investigation evidence | [Dataset](../src/orbirig/mars_express/dataset.py), [analysis](../src/orbirig/mars_express/analysis.py), [evidence](../src/orbirig/mars_express/evidence.py) | [Dataset](../tests/test_mars_express_dataset.py), [analysis](../tests/test_mars_express_analysis.py), [evidence](../tests/test_mars_express_evidence.py) |
| Change how the browser opens or presents a Mars Express investigation | [HTTP adapter](../src/orbirig/mars_express/web.py), [client](../frontend/src/marsExpress/api.ts), [investigation results](../frontend/src/marsExpress/InvestigationResult.tsx) | [HTTP](../tests/test_mars_express_http.py), [browser workflow](../frontend/e2e/mars-express.spec.ts) |
| Change theme or text size | [Page startup](../frontend/index.html), [appearance settings](../frontend/src/AppearanceSettings.tsx), [styles](../frontend/src/styles.css) | [Appearance](../frontend/e2e/appearance.spec.ts), [responsive layout](../frontend/e2e/appearance-layout.spec.ts) |
| Change help instructions | [Help content](../frontend/src/WorkflowHelpContent.tsx) | [Help content and interactions](../frontend/src/App.help.test.tsx) |
| Change help tabs, focus or scrolling | [Help dialog](../frontend/src/WorkflowHelp.tsx), [scroll calculation](../frontend/src/helpSectionScroll.ts) | [Help interactions](../frontend/src/App.help.test.tsx), [browser layout and focus](../frontend/e2e/help-scaling.spec.ts) |

## EPS simulation

To run a passing baseline and inspect a failed requirement in the browser, follow the [README quick start](../README.md#run-an-eclipse-simulation).

[The bundled EPS model](../src/orbirig_eps_target) runs as a separate standard-library Python process. It receives the selected scenario and fault profile on standard input and sends one telemetry document to the collector. The simulation runner owns the deadline and output limit. The app exposes fixed choices of scenario and fault profile for this target.

```mermaid
---
config:
  layout: dagre
  look: classic
  flowchart:
    diagramPadding: 16
    wrappingWidth: 280
---
flowchart TD
    accTitle: Run an eclipse simulation or reopen saved evidence
    accDescr: The run route starts the bundled simulator with the selected scenario and fault profile and collects its readings. Python checks usable telemetry against the current requirements. A completed run has a PASS, FAIL or INCONCLUSIVE verdict. A collection error or invalid telemetry produces a diagnostic. When opening a saved file, Python validates the record and recalculates completed run checks under the recorded requirements version. Invalid saved evidence produces an input error. The Lab displays and can export valid records from either route.
    selection["<b>Simulation Lab</b><br/>selected scenario and fault profile"] -->|Accepted run request| collect("Start the bundled EPS simulator<br/>and collect its telemetry")
    collect -->|Usable telemetry| verify("Check readings against the current<br/>eclipse requirements in Python")
    verify --> completed["<b>Completed run record</b><br/>PASS, FAIL or INCONCLUSIVE"]
    collect --->|Collection error or invalid telemetry| diagnostic["<b>Diagnostic run record</b><br/>empty verdict"]
    saved["<b>Saved run evidence</b><br/>JSON from the Lab or CLI"] -->|Open evidence| inspect("Validate in Python and recheck<br/>completed runs under the saved rules")
    completed --> display("Show the verdict and checks<br/>or the diagnostic in Simulation Lab")
    diagnostic --> display
    inspect -->|Valid record| display
    inspect -->|Invalid evidence| inputError["<b>Input error</b><br/>no new run record"]
    display -->|Export evidence| download["Versioned JSON file"]
    classDef action fill:#3b82f633
    class collect,verify,inspect,display action
```

[The simulation core](../src/orbirig/simulation) validates the telemetry timeline and checks the observations against the independently defined [scenario and requirements](simulation-verification.md#independent-checks). Saved runs use a simulation-specific schema. FastAPI serves canonical run records through the [run and inspection routes](simulation-verification.md#http).

[The Simulation Lab client](../frontend/src/simulationLab/api.ts) calls `POST /api/simulation/eps/run` with the selected scenario and fault profile. It checks that the returned `orbirig_eps` record matches both selections and the fixed configuration for that scenario. New Binary eclipse runs use run schema and model version 1 with requirements version 2. New Partial-shadow eclipse runs use run schema and model version 2 with requirements version 3. Both use telemetry format 1.

Simulation Lab can run and reopen Binary and Partial-shadow eclipse results. The CLI and HTTP API also support running and inspecting [Circular eclipse](eps-simulator.md#circular-eclipse). The simulator integrates the changing solar power. The verifier uses an independent reference for the two intervals containing contacts. It checks observed battery energy separately from instantaneous power and supplies model predictions for inspection.

In Simulation Lab, **Open evidence** sends the selected JSON to `POST /api/simulation/eps/inspect`. Python validates the versioned record and recomputes the checks for completed runs from their recorded telemetry using the saved requirements version. The inspection endpoint accepts Binary eclipse records checked under requirements versions 1 and 2, Partial-shadow eclipse records checked under version 3 and Circular eclipse records checked under version 4. See the [supported version combinations](simulation-verification.md#version-compatibility). It returns valid diagnostic records with their saved run metadata. The browser replays supported readings from memory. The simulator starts only on the run route. Run results live on the current page, and exported JSON provides the saved record.

A completed record must contain the four required checks in order and a verdict consistent with their outcomes. A diagnostic record must use a supported code that matches its status. For example, `target_timed_out` must have the status `collection_error`. The browser displays Python's run results. It plots recorded battery energy and power. Replay uses the simulation time when each record was reported and can jump to readings cited by a check.

[Eclipse replay](web-interface.md#follow-the-eclipse-replay) uses the displayed run's recorded configuration to show illumination at the selected simulation time. The schematic shares the selection with the plots, State timeline and supporting records. The simulator and verifier use the scenario schedule independently of the drawing.

The Lab keeps the latest passing **No fault** run on the page. Comparison requires matching scenario settings, model and requirements version. The Lab calculates differences when both runs have a fresh reading at the selected time.

## Recorded Mars Express investigations

The [Mars Express core](../src/orbirig/mars_express) loads a checksummed excerpt
and analyses the currents, times and angles in the recorded observations.
Its versioned evidence keeps the snapshot and the derived results together.
When reopening evidence, Python recalculates those results and separately
reports whether the snapshot matches the bundled excerpt.

```mermaid
---
config:
  layout: dagre
  look: classic
  flowchart:
    diagramPadding: 16
    wrappingWidth: 280
---
flowchart TD
    accTitle: Analyse or reopen a recorded Mars Express investigation
    accDescr: Python loads the bundled snapshot or validates the snapshot in a saved investigation. It recalculates the findings and snapshot identity. A saved investigation is accepted when every saved field agrees with the recalculation. Invalid evidence produces an input error and leaves any earlier investigation available. The browser displays the canonical result and offers its JSON for download.
    bundled["<b>Bundled snapshot</b><br/>observations + SHA-256"] -->|Open recorded case| load("Check checksum and<br/>load observations")
    saved["<b>Saved investigation JSON</b><br/>snapshot + findings"] -->|Open JSON| inspect("Validate document,<br/>versions and snapshot")
    load --> analyse("Calculate findings and<br/>snapshot identity in Python")
    inspect --> analyse
    inspect -->|Invalid evidence| error["<b>Input error</b><br/>no new investigation"]
    analyse -->|New investigation| result["<b>Canonical investigation</b><br/>observations + calculated results"]
    analyse -->|Reopening saved evidence| compare("Compare every saved field<br/>with rebuilt evidence")
    compare -->|Agreement| result
    compare -->|Disagreement| error
    result --> display("Show comparisons, plots<br/>and source records")
    result -->|Download JSON| file["Versioned JSON evidence"]
    classDef action fill:#3b82f633
    class load,inspect,analyse,compare action
```

The [HTTP adapter](../src/orbirig/mars_express/web.py) serves the bundled example
through `GET /api/telemetry/mars-express/example` and passes saved JSON bytes
from `POST /api/telemetry/mars-express/inspect` to the same reader used offline.
The reader checks the saved document against the rebuilt investigation, including
the separate `matches_bundled_snapshot` field. See the [investigation guide](mars-express.md#save-and-recheck-an-investigation)
for the versioned format and [HTTP error responses](mars-express.md#use-the-http-endpoints).

The [browser workflow](web-interface.md#telemetry-investigation) shows the
means, counts, coverage and checks returned by Python. The comparison bars
and current plot share a scale for the selected channel. The browser uses
source timestamps to align the plots, step through samples and locate nearby
operations. The matched solar angle and its time offset come from Python.

The selected view, cursor and list position belong to the interface. The
browser keeps the original response text for downloads and sends saved JSON
text to the inspection endpoint. A valid investigation can contain findings
of inconsistency or missing observations.
