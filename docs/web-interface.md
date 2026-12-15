# Web interface

In the [OrbiRig web interface](https://orbirig-evidence-inspector.onrender.com/), use **Verify observation** to check a recorded command result against a **scenario**, the behaviour you expect. Use **Inspect evidence** to review an **evidence** document, which is JSON containing an observation or saved verification results. **Simulation Lab** runs a bundled power simulation and traces its requirement results to the simulated telemetry. **Telemetry investigation** compares archived Mars Express observations around four recorded eclipses.

The browser sends submitted JSON and simulation requests to the server for checking. On the public site, use only non-sensitive example data.

The header shows the OrbiRig version beside its name. **Color theme** defaults to **System**, which follows your device's light or dark setting. Choose **Day** or **Night** to keep a fixed palette. **Text size** offers **Small**, **Medium** and **Large**, with **Medium** selected by default. Changing the text size also scales the icons in workflow controls and results.

Your browser remembers both choices when it allows local storage. When storage is unavailable, the choices apply for the current page. Changing either setting preserves your current inputs and results.

On narrow screens or when the labels cannot fit beside the OrbiRig name, the controls show only icons. Choose the half-filled circle for **Color theme** and **Aa** for **Text size**.

On narrow screens, **Open JSON file** appears as a folder icon beside the JSON field.

## Simulation Lab

Open **Simulation Lab** to check how a simplified spacecraft uses power during an eclipse. The simulator reports the power the spacecraft produces and consumes, the energy stored in its battery and whether it is in normal operation (`NOMINAL`) or a protective mode (`SAFE`).

Use **Fault profile** to choose a normal run or a problem for the simulator to reproduce. OrbiRig checks each run against the same requirements.

1. Select **No fault** and choose **Run simulation** to see a passing baseline.
2. Select **Payload stuck on** to keep the spacecraft's payload equipment drawing power after SAFE entry. Select **Stale telemetry** to make later deliveries repeat the first reading taken in SAFE. Choose **Run simulation** again.
3. Use the verdict link to open the requirement list. Select a check to see its acceptance criterion, the observed values and what the outcome means. If the check cites readings, the Lab moves to the earliest supporting delivery. The plots, state timeline and telemetry table highlight every supporting delivery.
4. Use the **Simulation time** slider, the arrow buttons or **Play replay** to follow the run, or click a plot to move to the nearest delivery. If a delivery repeats an earlier measurement, the Lab shows when it was taken and how old it was at delivery, and the plots leave a gap.
5. After a fault run, **Compare with baseline** shows or hides the baseline readings at the selected delivery time. While comparison is on, the battery plot shows baseline energy and the power plot shows baseline total load. The result names the baseline's source, UTC execution time and run ID. The Lab keeps the latest passing **No fault** run on the current page and compares runs with matching scenario settings, model and requirements.
6. Choose **Export evidence** to download the JSON exactly as the server returned it. The file name includes the fault profile and the first eight characters of the run ID. A collection error or invalid telemetry can be exported with its diagnostic.
7. Choose **Open evidence** and select a JSON file from Simulation Lab or the CLI. Use UTF-8 without a byte-order mark (BOM) and a file size of up to 128 KiB. Python validates the file and recalculates completed run checks. **Reopened run** shows the recorded fault profile and UTC time. Replay uses the saved readings. Open a passing **No fault** run to use it as the baseline for later comparisons.

On narrow screens, **Open evidence** and **Export evidence** share a row when there is room. At larger text sizes the labels can wrap, and **Compare with baseline** can appear below the file actions.

Switching away from Simulation Lab cancels an unfinished local file read. A request already submitted to the server can still complete.

For the selected time, the telemetry summary shows battery energy in Wh with the exact joule value and percentage of capacity, the operating mode, solar generation, total load split into base load and payload, and net power. In the power plot, the base load and payload bands add up to the total load line. A stale delivery repeats an earlier measurement: the Lab shows its age, marks its values as repeated, leaves a gap in the plots and does not calculate baseline differences from it. **Scenario parameters** lists the timeline, battery values, power levels and telemetry age limit recorded in the run evidence.

Small energy differences from the baseline that would round to 0.0 Wh are shown in joules.

The state timeline shows illumination from the scenario and the operating mode and payload power from fresh measurements. The payload track shows **Off** at zero power and displays any other recorded value. Intervals that begin with a stale delivery appear as not observed. When a run contains stale deliveries, a telemetry age plot shows each delivery's measurement age against the limit. **Telemetry samples** lists every delivery with its measurement time, age, status and values. Choosing a delivery time moves the replay there.

With the telemetry table focused, use the Left and Right arrow keys to scroll through its columns. The headings stay visible when you scroll down. On wider layouts, the **Delivered** column stays visible as you scroll across the values.

The result header shows the profile, execution time, run ID and source of a completed run. It lists the number of telemetry deliveries separately from the verification outcome. After a simulated run completes, **Run simulation** stays unavailable for the same profile, because the bundled target would produce the same telemetry again.

When a run or an opened file has been checked, the Lab moves keyboard focus to the result heading and brings it into view. A reopened result comes into view immediately so you can move straight back to the file controls by keyboard. For a new run, the page scrolls smoothly unless your browser asks for reduced motion. If you move away from the request controls, open help or switch workflows while the Lab is reading or checking the run, it leaves the page where it is.

A `FAIL` verdict means at least one requirement was violated. A check is `UNAVAILABLE` when the required observations are missing. If no check failed and at least one is unavailable, the verdict is `INCONCLUSIVE`. Collection errors and invalid telemetry appear as diagnostics with an empty verdict.

The Lab keeps the last result when you switch workflows. Selecting a different **Fault profile** leaves the previous result visible with the name of the profile that produced it. Choose **Run simulation** to use the new selection. Export a run to keep it after closing or reloading the page.

**Open evidence** is unavailable while a request is pending. If the request is still pending after half a second, **Cancel request** appears and can stop the browser from waiting. A simulation that has already started can continue on the server, which handles one run at a time. If the server is busy with a run, the Lab keeps the previous result visible and asks you to try again shortly.

If the Lab cannot reach the simulation service, it shows a connection message and keeps the previous result available while you try again.

![Simulation Lab replay at 42:00, showing a passing baseline, the failed telemetry age check and the table with both repeated-delivery statuses](images/orbirig-simulation-lab.png)

*At 41:00, the repeated measurement is 60 s old and meets the age limit. At 42:00, the same measurement is 120 s old and the table marks it as over the limit.*

See the [EPS simulation verification guide](simulation-verification.md) for the model, HTTP endpoints and run format.

## Telemetry investigation

Choose **Telemetry investigation**, then **Open recorded case** for the observations from 15 April 2009 UTC. Use **Thermal current channel** to select one of the three recorded electrical currents, in amperes (A). **How to read this** describes the thermal power lines, the partial shadow (penumbra), the full shadow (umbra), the angles to the Sun and the records that describe spacecraft operations. The interval from penumbra entry to penumbra exit includes any time in full shadow.

When you first open the recorded case, the page scrolls to the investigation controls. If that would leave the comparison below the screen, the page scrolls directly to the table and gives it keyboard focus. If you move to another control while the case loads, the page keeps your place. The transition follows your device’s reduced motion setting.

1. Use **Comparison** to compare mean currents and sample counts for the selected channel across the four eclipses in the bundled case. The bars share the current plot’s scale for that channel. A mean of zero has an empty track. An unavailable mean has no track. Coverage describes each window across all three channels. Each row represents paired penumbra boundaries and opens an eclipse. If the records yield no paired full-shadow interval, the full-shadow column shows **No paired interval**. **Show more digits** shows the calculated means supplied by Python. Measurement accuracy depends on the source readings. When space is limited, each row shows the phase names alongside its values. If long numbers need more room, scroll the comparison sideways or focus it and use Left Arrow and Right Arrow.
2. Read **Eclipse records** and **Axis angles** for check results and links to the details. The angle check covers the UTC day. The eclipse check uses all retained events, including records from outside the day.
3. Choose **Day timeline** for the whole day’s plots and source records. The timeline opens with the case when it has no complete Mars penumbra intervals. Choose an eclipse in the table or above the plots to inspect its phase boundaries. Each eclipse button shows the UTC entry time with seconds, any non-zero milliseconds and a date for entries outside the day. Use **Plots**, **Source records** and **Current statistics** to move between sections. Choose **Comparison** to return to the table. Switching between **Comparison** and **Day timeline** keeps the channel, sample series and cursor time. The plots share UTC grid lines and mark eclipse phases and measurement gaps. The legend and plots use dotted outlines for penumbra, solid outlines for umbra and dashed outlines for gaps in both themes and in forced colours. Times outside the UTC day carry a date in the comparison, boundary labels and timeline range. Phase markers and statistics intervals show milliseconds when a boundary falls between whole seconds.

The comparison for **NPWD2372** shows the four recorded eclipses on a shared 0 to 0.4 A scale.

![Four eclipse rows with mean currents, sample counts and bars for the before, full shadow and after phases](images/orbirig-mars-express-comparison.png)

### Inspect source records

Select a time in a plot. For readings, commands and flight events, the cursor can snap to a record within six CSS pixels and one minute of the selected time. Command and event marks remain selectable within one CSS pixel even when that pixel represents more than a minute. A measurement gap or a nearby row without a value keeps the selected time. **Source records** identifies the time or the record selected. In **Recorded data checks**, **Show the first current sample after the gap** opens the source row at the end of the gap. A missing measurement in the selected channel appears as **Unavailable**.

On a wide screen, **Source records** sits beside the plots. On smaller screens the record follows the sample controls below the plots. **Back to comparison** returns to the table when the investigation has complete eclipses.

The Eclipse 4 view shows the selected current reading at 21:44:40.437 UTC and its matched solar-angle record beside the plots.

![Eclipse 4 current, solar-angle and operations plots with the selected NPWD2372 source record on the right](images/orbirig-mars-express-timeline.png)

Use **Browse samples** to choose current readings or solar angles when both are available. **Previous**, **Next** and the slider's arrow keys step through the source rows in that series. A row can have a missing measurement. Selecting a series keeps the cursor at the same time and selects a row if one exists at that time. If the selected sample belongs to the other series, a note below its timestamp explains what the next step will browse. The view remembers the series when you change eclipses or return to the day timeline. The solar-angle controls can reach angle records even in a gap in the current readings.

When an event or another record shares a timestamp with a sample in the series you are browsing, **Source records** offers an action to inspect that sample at the selected time. The step buttons still move to the previous or next timestamp.

The record identifies a paired eclipse interval at the selected time and marks full shadow within it. A matched angle shows its own timestamp and the signed offset from the current sample. A positive offset means the angle was recorded later. **Source records** also says when there is no match within the alignment window.

Choose a phase boundary or **Show supporting angles** to move focus to **Source records**. From **Comparison**, links to source records open **Day timeline**. When you are viewing an eclipse, these links open **Day timeline** only if the record falls outside the plotted range. This range includes ten minutes before and after the eclipse.

On a short screen, **Previous** and **Next** stay in view when they fit above the timestamp. Follow **Recorded operations** to browse the visible interval.

In **Recorded operations**, choose **Pointing**, **Commands** or **Events**. Each count covers the current view. An interval appears if any part of it falls within that view. The list opens near the cursor and keeps the original record order.

- **First**, **Earlier**, **Later** and **Last** change the page without moving the cursor.
- **Near selected time** focuses the nearest record. **Nearest** shows how much earlier or later a command or event occurred. When the cursor lies outside a pointing interval, the offset refers to the nearer boundary.
- **Selected** marks the record you opened from the list. **Near selected time** returns to that record even when intervals overlap or entries share a timestamp and label. A command or event opened from a plot is marked **Selected** only if its timestamp and label identify a single entry.
- **At selected time** marks other commands and events at the cursor time and other pointing intervals that cover it. An interval includes its start and excludes its end. If you choose a time on the pointing plot, **Near selected time** focuses the first interval that covers it.
- Selecting a command or event moves to its recorded time. Selecting a pointing interval moves to its start or the start of the view if the interval began earlier.

The operations plot gives overlapping pointing intervals separate tracks labelled by the recorded type. Bars show intervals and short marks show command entries or flight events. Select a time on a pointing track to see all covering intervals under **Source records**. When eight tracks are visible, the disclosure below them reveals any further tracks. The operations records give context for the measurements. Establishing the cause of a current change requires additional evidence.

Below **Source records**, the selected eclipse lists the sample count, mean, median, minimum and maximum for the ten minutes before penumbra entry, full shadow and the ten minutes after penumbra exit. If the eclipse has several full-shadow intervals, the view lists each interval and summarises their readings together. Partial coverage marks gaps, missing readings or time windows that extend beyond the excerpt. Coverage describes all three channels, so a missing value in another channel can make coverage partial even when the selected channel has values for every recorded timestamp. Statistics are unavailable for a channel with no readings.

In **Recorded data checks**, **Insufficient context** means missing records or values leave a check unresolved. **Inconsistent** means the records contradict the check's rules. The angle details give separate counts for observations with an angle outside 0–180° and observations that fail the geometry check. These checks describe the archived records. **Verify observation** and **Simulation Lab** check behaviour against requirements for simplified scenarios. The rules for the two recorded data checks are in the [Mars Express analysis guide](mars-express.md#analyse-the-recorded-eclipses).

**Source and licence** links to the dataset and its licence. It shows the archive’s LTDATA daily eclipse duration and the total that Python calculates from the complete EVTF penumbra intervals within the UTC day. On 15 April 2009 these are 40 min 4 s and 159 min 16 s, respectively. The reason for the difference is unknown. The section also gives the archive, checksums and data attribution.

Choose **Download JSON** to save the observations and calculated results together. **Open JSON** sends the original UTF-8 text to Python for rechecking. Files can be up to 512 KiB. **Snapshot identity** in **Source and licence** reports whether the saved observations match the bundled excerpt. A failed or cancelled open leaves the previous investigation available. Switching workflows cancels pending file reads and requests.

### Explore current during Eclipse 1

1. Open the recorded case, keep **NPWD2372** selected and choose **Eclipse 1**.
2. Look at the current plot. During full shadow, the readings alternate between levels near 0 A and 0.37 A.
3. In **Current statistics for NPWD2372**, compare the full-shadow mean of 0.1598 A with the median of 0.0022 A. The higher readings raise the mean, while the median remains near the lower level shown in the plot.
4. Choose **Umbra entry 00:43:19 UTC** to see the original event. Choose **Next** to see the current reading recorded at 00:43:20.434 UTC. Follow **Recorded operations** to inspect the surrounding commands and flight events.
5. Choose **Download JSON**, then reopen the file with **Open JSON** to review the same observations and findings.

## Verify an observation

1. Switch to the **Verify observation** workflow.
2. Open **Load example** and choose **Standard example** to fill in a sample. To verify your own observation, select a **Scenario** and fill in **Execution ID** and **Execution time (UTC)**. The execution time is when the command ran, for example `2026-10-21T10:00:00Z`. Choose **Open JSON file** or paste the observation into **Observation evidence JSON**.
3. Choose **Verify observation** to see the expected and actual values for each check and the overall `PASS` or `FAIL`.

Choose a UTF-8 file of up to 4 MiB without a byte-order mark (BOM). Opening it fills only **Observation evidence JSON**. OrbiRig asks before replacing edited text. When you submit, the [request size limit](#request-size-limit) includes the execution metadata and the encoded observation.

**Standard example** uses the selected scenario or **NOMINAL to SAFE** when you have not selected one. The screenshot shows the completed default example in **Day** with **Medium** text.

![Four workflow choices above the verification form and a PASS result for the NOMINAL-to-SAFE example](images/orbirig-web-interface.png)

**Failing example** fills in an observation whose telemetry (a separate report of the operating mode) disagrees with the recorded ending mode. Verifying it gives `FAIL`.

An [expected command rejection](verification.md#supported-scenarios) can pass. OrbiRig reports an input error before running the checks if the recorded command does not match the selected scenario. When entering your own record, follow the [rules for execution IDs and times](evidence-formats.md#execution-ids).

### Save and reopen a result

Choose **Download result JSON** next to a completed verification to save it as `orbirig-verified-execution.json`. You can save a `PASS` or a `FAIL`. For a `FAIL`, the saved checks show which expected and actual values differed.

The download saves the verified execution JSON returned by the server. Changing an input clears the result and its download action.

To reopen the file, switch to **Inspect evidence**, select **Verified execution** and choose **Open JSON file**. Select the downloaded file, then choose **Inspect evidence**. OrbiRig recalculates the checks and shows the same scenario, check results and outcome.

You can also save a verified record [from the command line](cli.md#verify-the-bundled-example) or [with the Python API](python.md#reopen-saved-verified-evidence).

## Inspect evidence

1. Switch to the **Inspect evidence** workflow.
2. Select the **Evidence type**. Choose **Open JSON file**, paste the contents into **Evidence JSON** or choose a sample from **Load example**.
3. Choose **Inspect evidence** to check the document and view its contents.

Opening a file reads it in the browser and fills **Evidence JSON**. Use UTF-8 without a byte-order mark (BOM) and a file size of up to 4 MiB. OrbiRig asks before replacing edited text. Choose **Inspect evidence** when you are ready to send the document to the server for checking.

| Type | What inspection shows and checks |
| --- | --- |
| Observation | The reported command, modes, acknowledgement and telemetry. OrbiRig checks the format. Use **Verify observation** for a scenario check. |
| Verified execution | The time, ID, scenario, observation, checks and outcome for one command run. OrbiRig recalculates the results and checks that they match the saved values. |
| Verified execution sequence | The overall outcome, records in their saved order and continuity checks. OrbiRig recalculates each record's results and compares the ending mode of each record with the starting mode of the next. |

### Save inspected evidence

After a successful inspection, choose **Download evidence JSON** to save the exact JSON you submitted, including its whitespace and line endings. This includes verified executions and sequences whose outcome is `FAIL`.

The filename matches the evidence type (`orbirig-observation.json`, `orbirig-verified-execution.json` or `orbirig-verified-execution-sequence.json`). A sequence download includes every record in its original order, even when you change pages, filter failures or open details. To reopen a download, select the matching evidence type, choose **Open JSON file** and run **Inspect evidence**.

### Choose an inspection example

Open **Load example** to see the examples available for the selected evidence type. **Standard example** fills in valid JSON for that type.

- **Failing example** is available for **Verified execution** and **Verified execution sequence**. Both examples are valid saved evidence with a `FAIL` outcome. In the sequence example, each record passes and the continuity check fails.
- With **Verified execution sequence**, **Long sequence** gives you 100 records to browse and filter, including failed telemetry and continuity checks.
- **Altered example** gives invalid evidence. The observation repeats a field name. The verified examples contain saved results that disagree with the recorded values.

### Find failures in a sequence

The sequence outcome and counts of records and continuity checks marked `FAIL` cover the full document. OrbiRig shows up to 25 records per page. Each record keeps its original number and its continuity check with the next record, even across pages.

Use **Show failures and related records** to see failed records and both records in a failed continuity check. Use **Show details** on a record or continuity check to see its values. You can keep several details open to compare them.

Changing the page or filter closes the open details. Changing the filter also takes you to the first page. Starting another inspection clears the filter and returns to the first page.

## Inputs and results

These actions apply to the **Verify observation** and **Inspect evidence** forms.

- **Edit inputs.** Changing a value or the selected evidence type clears the current result and prompts a new check. Changing the evidence type keeps the JSON text. Switching workflows keeps each form's inputs, results and sequence view.
- **Replace inputs with an example.** OrbiRig asks before replacing edits. Choose **Cancel** to keep them. Loading the same values keeps a completed result.
- **Correct an error.** If a required field is blank, OrbiRig marks it before sending a request and moves keyboard focus to the first missing field. If the server rejects the data, use the error message to find the field or value to check.
- **Read a completed result.** OrbiRig leaves the result in place and makes the submit button unavailable until an input changes. Both `PASS` and `FAIL` complete a verification. Successful inspection of verified evidence includes its saved outcome.
- **Cancel a request.** Choose **Cancel request** while OrbiRig is checking. The browser stops waiting, keeps your inputs and returns focus to the submit button. A late response from that request cannot replace your inputs or results.

Results and request errors usually receive keyboard focus and are brought into view. If you have moved to another control, opened help or switched workflows since submitting, OrbiRig leaves focus where it is. Status messages announce completion.

## Help in the interface

On wide layouts, **Browser guide**, **CLI guide** and **Documentation** sit in the header beside the appearance controls. When there is room for icons alone, hover over an icon or focus it with Tab to see its action.

On narrower layouts, the labelled actions appear below the verification diagram. When the heading and actions share a row, **How it works** starts the row and **Documentation** sits at the right edge. Touch layouts keep visible labels. **Documentation** opens the guide index in a new tab.

- **In the browser** gives steps for the selected workflow. Under **Verify observation**, **When a command returns no result (Python API example)** describes a [local Python run](stateful-target.md#simulate-a-response-failure-after-state-commit) where the program saves a change before a collection error.
- **From the command line** covers [CLI setup](cli.md), a command you can run and the expected output. **Understanding CLI results and exit codes** explains the return codes. **Verify a C#/.NET program (optional)** explains the outcomes of a [local .NET run](dotnet-stateful-target.md).

The guide keeps one section open at a time. Switching tabs or workflows, or reopening the guide, starts with the sections closed.

Opening a section scrolls only as far as needed. If the full section fits, the guide shows it, along with the next heading if that fits too. Where possible, it leaves some space below the section or the next heading. A longer section starts at its heading.

If the browser opens a section to reveal a search match, the guide keeps the match in view. Closing a section can shorten the scroll area. The browser may then move to the last available scroll position.

If resizing changes which area scrolls while a section is open, the guide brings the section heading into view. A control with visible keyboard focus in the scrolling area takes priority.

## Run locally

Install [Git](https://git-scm.com/downloads), [uv](https://docs.astral.sh/uv/getting-started/installation/) and Node.js 26 LTS. [`.node-version`](../.node-version) pins Node.js 26.13.0. See the [frontend environment](../CONTRIBUTING.md#frontend-environment) for selecting this version and platform requirements. Python 3.12–3.15 is supported; uv selects the local default from [`.python-version`](../.python-version).

From the repository root, check that the active Node.js version matches `.node-version`, then install the locked Python web and frontend dependencies:

```bash
node --version
uv sync --locked --extra web
cd frontend
npm ci
cd ..
```

From the repository root, start FastAPI in the first terminal.

```bash
# Terminal 1
uv run --no-sync python -m uvicorn orbirig.web:app --reload
```

In the second terminal, start Vite from the repository root using the Node.js version you selected for `npm ci`.

```bash
# Terminal 2
cd frontend
npm run dev
```

Open the URL printed by Vite, normally <http://localhost:5173>. Vite forwards `/api` requests to FastAPI at `127.0.0.1:8000`. To verify the example observation, open **Load example**, choose **Standard example**, then choose **Verify observation**.

For the full development environment, checks and browser-test setup, see [CONTRIBUTING.md](../CONTRIBUTING.md).

## Serve a production build locally

After installing dependencies, build the frontend before starting FastAPI:

```bash
cd frontend
npm run build
cd ..
# Start after the build so FastAPI registers the page and asset routes.
uv run --no-sync python -m uvicorn orbirig.web:app
```

Open <http://127.0.0.1:8000>. The build writes assets to the ignored `src/orbirig/static` directory. Python wheels and source distributions do not bundle those assets, so the complete interface requires this checkout-based build.

FastAPI checks for `index.html` and the `assets` directory at startup. If either is missing, the API remains available and frontend URLs return `404`. The header and browser tab use the same SVG mark. `/favicon.png` supplies a transparent fallback for browsers that lack SVG favicon support, such as Safari before version 26. After rebuilding the frontend, restart FastAPI to serve the new files.

The build uses [Vite 8's default browser targets](https://v8.vite.dev/guide/build#browser-compatibility): Chrome/Edge 111, Firefox 114 and Safari 16.4. These settings control generated code. Automated browser coverage and its limits are described in [Browser tests](../CONTRIBUTING.md#browser-tests).

## HTTP API

Use `POST /api/simulation/eps/run` to start an eclipse simulation and `POST /api/simulation/eps/inspect` to recheck a saved run. Their response codes and request limits are in the [simulation HTTP guide](simulation-verification.md#http).

The following `POST` routes handle recorded command observations and their evidence.

| Endpoint | Request content type | Body |
| --- | --- | --- |
| `/api/verify/observation` | `application/json` | An object containing exactly the 4 string fields `execution_id`, `executed_at`, `scenario_id` and `observation_evidence` |
| `/api/inspect/observation` | `text/plain; charset=utf-8` | Raw observation-evidence JSON text |
| `/api/inspect/verified-execution` | `text/plain; charset=utf-8` | Raw verified-execution JSON text |
| `/api/inspect/verified-execution-sequence` | `text/plain; charset=utf-8` | Raw verified-sequence JSON text |

The server decodes both request types as UTF-8. Send JSON without a byte-order mark (BOM). If the server cannot decode the verification request as UTF-8 or parse its outer JSON object, it returns HTTP `422` with the `invalid_request` code.

For verification, `scenario_id` is one of the [scenario string values](verification.md#supported-scenarios). `observation_evidence` contains JSON as a string, not a nested object. FastAPI passes this string unchanged to `deserialize_execution_evidence(...)`, then delegates verification to `build_verified_execution_record(...)`.

For inspection, FastAPI decodes the submitted text and passes it to the matching evidence reader for validation. In both forms, the browser submits evidence as text, preserving repeated field names for Python to reject. If you open a file, the browser preserves its original line endings for submission until you edit the evidence text. The browser displays the results supplied by Python.

### Send an example request

With FastAPI running locally, send the bundled verification request from the repository root.

```bash
curl --header 'Content-Type: application/json' \
  --data-binary @docs/examples/verify-observation-request.json \
  http://127.0.0.1:8000/api/verify/observation
```

The [request file](examples/verify-observation-request.json) contains all 4 fields, with the observation encoded as a JSON string. The response is HTTP `200` with 4 passing checks, `"outcome": "PASS"` and the saved form of the record in `verified_execution_evidence`; see the [complete response](examples/verify-observation-response.json).

To inspect the bundled verified record, send its JSON directly as the request body.

```bash
# Send the file bytes unchanged, preserving whitespace and repeated JSON fields.
curl --header 'Content-Type: text/plain; charset=utf-8' \
  --data-binary @docs/examples/verified-execution.json \
  http://127.0.0.1:8000/api/inspect/verified-execution
```

### Responses

The HTTP status tells you whether the request succeeded. Read the response body for any `PASS` or `FAIL` outcome.

| HTTP status | Meaning |
| --- | --- |
| `200` | Completed verification or successful inspection. Both allow `FAIL` outcomes; observation inspection has no verification outcome. |
| `400` | An inspection body is not valid UTF-8. |
| `413` | The request body exceeds the size limit below. |
| `415` | The request content type is unsupported. |
| `422` | A verification request or submitted evidence is invalid. |
| `500` | An unexpected server error, separate from verification `FAIL`. |

Successful responses contain display data. A completed verification also returns `verified_execution_evidence`: the [verified execution evidence](evidence-formats.md#verified-execution-evidence) for the same record, as one JSON string. Python creates it with `serialize_verified_execution_evidence(...)`, so it uses schema version 1, the canonical field order and a final newline. For the bundled request, it matches [verified-execution.json](examples/verified-execution.json).

Save that string unchanged as a UTF-8 file to reopen it later with `/api/inspect/verified-execution`. Only completed verification responses contain the field. Inspection and error responses do not.

For HTTP `422` verification errors, `detail` contains a `code` and `message`. For example, selecting `safe_to_nominal_mode` for the example command, which requests `SAFE`, returns:

```json
{
  "detail": {
    "code": "scenario_command_mismatch",
    "message": "observation command does not match the selected scenario"
  }
}
```

Invalid inspection evidence returns a string in `detail`. Where available, it identifies a field and the kind of problem, for example `"verified execution sequence evidence is invalid. records[57].observation.telemetry.operating_mode: must be a string"`. Array indices start at 0. Diagnostics cover invalid structure, types, values and stored results that disagree with recomputed checks. They do not echo submitted values or unknown field names.

Missing-field diagnostics name only fields required by the selected schema. A document submitted under a different evidence type is rejected against that selected schema; the server does not detect or switch its type automatically. JSON parsing errors, such as repeated field names, may identify the problem without a field path.

Invalid observation messages use the same field-level diagnostics. Metadata errors also include `field: "execution_id"` or `field: "executed_at"`, which the browser uses to mark the field and show its error.

### Request size limit

The four routes in the table above each accept a request body of up to **4 MiB (4,194,304 bytes)**. Verification counts the encoded JSON wrapper and embedded evidence string. Inspection counts the submitted UTF-8 bytes. This HTTP limit does not apply to the Python evidence APIs.

Saved evidence can be larger than the verification request. The API checks that the saved UTF-8 JSON also fits within 4 MiB, so **Inspect evidence** can reopen it. If a long **Execution ID** makes the saved document exceed the limit, verification returns HTTP `422` with `invalid_execution_metadata` and asks you to shorten the ID.

Content-type checks run before body-size checks. The server enforces the size limit while reading, regardless of `Content-Length`. After an oversized request, the interface keeps entered values and selections and explains how to reduce the data before resubmitting.

## Render deployment configuration

[`render.yaml`](../render.yaml) declares a Python web service built from `main`, using uv `0.13.4`, `npm ci` and a frontend build. It sets `PYTHON_VERSION=3.12.16`, uses `/` for its health check and declares `autoDeployTrigger: checksPass`.

Render's [native Python runtime also provides Node.js and npm](https://render.com/docs/native-runtimes#tools-and-utilities) for building the frontend. The Blueprint sets `NODE_VERSION=26.13.0` for these build tools. This [setting takes precedence](https://render.com/docs/node-version) over the root `.node-version`; keep the two values aligned. Confirm the applied setting and selected Node.js version in the service's build logs after a Blueprint sync.

The Python installation uses `uv sync --locked` with only the `web` extra and no default dependency groups. A missing or out-of-date `uv.lock` fails the build rather than being updated. OrbiRig is installed in editable mode in `.venv`, so it can serve the assets subsequently built into `src/orbirig/static`. The start command runs `.venv/bin/python` directly, using the installed environment without resolving dependencies again. This installation also supplies the EPS target for Simulation Lab.

When applied, Render's [`PYTHON_VERSION` setting takes precedence](https://render.com/docs/python-version) over `.python-version`. The sync command explicitly selects that version and disables Python downloads by uv: Render must provide the declared interpreter. Changing the local development default does not change this runtime selection. Render provides uv when a root-level `uv.lock` is present; [`UV_VERSION`](https://render.com/docs/uv-version) pins its version.

Check the service's applied settings and deployed commit separately from this declaration. The lock pins the selected Python application dependencies, with the [build-dependency and platform limitations](../CONTRIBUTING.md#python-environment) described in the development guide.
