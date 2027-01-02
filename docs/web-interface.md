# Web interface

In the [OrbiRig web interface](https://orbirig-evidence-inspector.onrender.com/), use **Verify observation** to check a recorded command result against a **scenario**, the behaviour you expect. Use **Inspect evidence** to review an **evidence** document, which is JSON containing an observation or saved verification results. **Simulation Lab** runs a simplified eclipse power scenario with or without a fault and traces requirement results to supporting readings. **Telemetry investigation** compares currents in three thermal power lines around four recorded Mars Express eclipses and links data checks to their source records.

The browser sends submitted JSON and simulation requests to the server for checking. On the public site, use only non-sensitive example data.

The page heading and step diagram change to explain the selected workflow. When you switch workflows, the page brings the first action into view if it fits alongside your selection. If space is limited, choose **Go to controls** to focus that action. The panel heading stays in view with it when space permits.

Choose **Back to top** in the footer to return to the page header. The current workflow keeps its inputs, results and selection.

The header shows the OrbiRig version beside its name. The **Colour theme** button defaults to **System**, which follows your device's light or dark setting. Each press advances from **System** (monitor) to **Day** (sun), then **Night** (moon), then back to **System**. The icon shows the selected preference. **Day** and **Night** keep a fixed palette.

**Text size** offers **Small**, **Medium** and **Large**, with **Medium** selected by default. When space is limited, the selector shows the **Aa** icon. Changing the text size also scales the icons in workflow controls and results.

Your browser remembers both choices when it allows local storage. When storage is unavailable, the choices apply for the current page. Changing either setting preserves your current inputs and results.

In **Verify observation** and **Inspect evidence**, **Open JSON file** and **Load example** share the panel heading. When space is limited, **Open JSON file** can appear as a folder icon.

When you expand a result section, the page reveals the full section if it fits. Longer sections open with their heading near the top of the visible area. A section that is already fully visible stays in place.

## Simulation Lab

Open **Simulation Lab** to check how a simplified spacecraft uses power during an eclipse. The simulator reports the power the spacecraft produces and consumes, the energy stored in its battery and whether it is in normal operation (`NOMINAL`) or a protective mode (`SAFE`).

Each telemetry record has two times on the simulation clock. **Delivered** shows when the simulator reported the record. **Measured** shows when it took the reading.

Simulation Lab starts with **Partial-shadow eclipse** and **No fault**. This scenario uses **Requirements v3** and changes solar power in three one-minute steps on each side of full shadow. Choose **Binary eclipse** under **Scenario** for a direct switch between sunlight and full shadow. New Binary eclipse runs use **Requirements v2**. Both scenarios offer the same fault profiles.

1. Select **No fault** and choose **Run simulation** to see a passing baseline.
2. Choose one fault profile for the next run. **Payload stuck on** keeps the payload drawing power in SAFE. **Stale telemetry** repeats the first SAFE measurement in the next three reports. Choose **Run simulation** again.
3. Use the verdict link to open the requirement list. Select a check to see its acceptance criterion, the observed values and what the outcome means. If the check cites readings, the Lab selects the earliest cited record. The plots, state timeline and telemetry table highlight those times.
4. Move through the run with the **Simulation time** slider, the arrow buttons or **Play replay**. Click an isolated energy point to select its reading. Clicking elsewhere on a plot selects the nearest record in time.
5. After a fault run, **Compare with baseline** shows or hides the baseline readings at the selected simulation time. While comparison is on, the battery plot shows baseline energy and the power plot shows baseline total load. The Lab keeps the latest passing **No fault** run on the current page. Both runs must use the same scenario, settings and target. The run schema, model, telemetry and requirements versions must also match.
6. Choose **Export evidence** to download the JSON exactly as the server returned it. The file name includes the fault profile and the first eight characters of the run ID. A collection error or invalid telemetry can be exported with its diagnostic.
7. Choose **Open evidence** and select a JSON file from Simulation Lab or the CLI. Use UTF-8 without a byte-order mark (BOM) and a file size of up to 128 KiB. Python validates the file and recalculates completed run checks under the recorded rules. The **Reopened run** header identifies the recorded scenario and fault profile. The selectors still show your choices for the next run.

For PWR-001 (energy balance) and PWR-002 (SAFE entry), the supporting records show fresh battery readings in whole joules. The SAFE threshold of 108,000 J and a reading of 108,001 J both round to 30.0 Wh in the replay. Choose **Go to** beside a reading to inspect it at the reported time.

In **Payload stuck on**, PWR-001 passes because the energy balance accounts for the measured 12 W of payload power in SAFE. PWR-004 fails because the payload still draws power.

To compare saved runs, first open a matching passing **No fault** run, then reopen the fault run. For a fault run checked under requirements v1, use a saved baseline checked under v1. A baseline for one scenario cannot be used with the other.

When you turn on **Compare with baseline**, the page brings the selected time and the first comparison into view if they fit alongside the checkbox. If space is limited, choose **Go to readings** to jump to the battery energy comparison. Turning comparison on or off keeps the selected time.

When you reopen a run checked under requirements v1, the Lab flags an unresolved PWR-002 check with gaps in telemetry. [Version 1 could miss premature SAFE entry](simulation-verification.md#version-compatibility) even when later readings established a violation.

Before the first run, **Open evidence** appears beside **Run simulation** when both fit. Once a result is available, **Open evidence** and **Export evidence** share a row when there is room. When space is limited, the file-opening action can use its folder icon and **Compare with baseline** can appear below the file actions.

If the browser or server rejects the file, any previous run remains visible and available to export. When the browser rejects a file before sending it, the file error replaces the previous request message.

Switching away from Simulation Lab cancels an unfinished local file read. A request already submitted to the server can still complete.

### Follow the eclipse replay

**Eclipse replay** shows the selected time and the duration of the run. Drag the spacecraft symbol down the dashed arc to move forwards in time or up to go back. You can also click or tap the arc, including the gaps between dashes. The Lab selects the nearest time in the **Delivered** column of **Telemetry samples**.

Both gestures pause playback. To inspect adjacent records, use the arrow buttons or focus the **Simulation time** slider and press the Left or Right arrow key. Choose **Play replay** to resume.

The plots, **State timeline** and telemetry table follow the selected time. Choosing a time in any of these views or in a requirement's supporting records also moves the symbol. During baseline comparison, the schematic shows only the **Selected run**.

On a small screen, tap the **Illumination** track below the schematic to select a time while keeping the spacecraft in view.

Follow the curve from top to bottom. The arrows show sunlight coming from the left. The spacecraft centre crosses each boundary at the start of the new phase. If the symbol straddles a line, read the phase beside the selected time. The scenario sets that phase at **delivery**. **Solar** shows the power reported in a fresh measurement.

In **Binary eclipse**, the shaded band represents full shadow (umbra) from 10:00 until 50:00. In **Partial-shadow eclipse**, the full shadow narrows behind the planet. The dotted regions of partial shadow (penumbra) on either side widen with distance from the planet. The recorded scenario sets the crossing times. The plot backgrounds and **State timeline** also distinguish partial and full shadow.

**Prescribed solar power** shows the scheduled share of full-sun power at the selected report time. In **Binary eclipse**, the disc switches directly from 60 W (100%) to 0 W (0%) at 10:00 and back to 60 W at 50:00. In **Partial-shadow eclipse**, the disc shows each step. For example, at 49:00 it shows 50 W of 60 W (about 83%) even if **Solar** reports 49 W.

If a **Binary eclipse** report at 10:00 repeats the 09:00 measurement, the replay shows its age of 60 s. The disc shows 0 W for 10:00. The earlier measurement cannot establish the current spacecraft state. At 60:00, a fresh reading of 59 W fails **PWR-001** because the scenario still prescribes 60 W, even though no further power interval follows.

The lit area illustrates this share assuming a uniformly bright Sun and generation proportional to visible area with other conditions fixed. Determining actual solar visibility requires the geometry seen from the spacecraft.

| Partial-shadow eclipse (min:s) | Prescribed generation |
| --- | --- |
| Sunlight before 10:00 | 60 W |
| Partial shadow from 10:00 | 50 W, then 30 W, then 10 W |
| Full shadow from 13:00 | 0 W |
| Partial shadow from 47:00 | 10 W, then 30 W, then 50 W |
| Sunlight from 50:00 | 60 W |

Each step starts at the stated minute or the next minute boundary. Power stays constant until the next report. In **Partial-shadow eclipse** with **No fault**, the spacecraft still generates 50 W against a 30 W load at 10:00. The battery gains 1,200 J over the next minute. The first SAFE measurement occurs at 43:00 with 108,000 J stored.

The drawing is labelled **Idealised schematic, not to scale**. Each section of the curve shows progress through one phase. Read elapsed time from **Simulation time**. The model does not calculate spacecraft position, orbital velocity, orbital period, attitude or shadow geometry.

Try these times in **Binary eclipse** with **No fault**.

- **10:00** — Solar generation drops to 0 W. The battery still holds 45.0 Wh from the preceding intervals. The 30 W deficit reduces it to 44.5 Wh by 11:00.
- **40:00** — The first SAFE measurement shows the payload off. Compare **Payload stuck on** at the same time. The mode is also SAFE, but the payload still draws 12 W.
- **50:00** — Sunlight returns and solar generation resumes at 60 W. The mode remains SAFE.
- **60:00** — The last reading has no following power interval. The replay shows **No next interval**.

When a record repeats an earlier measurement, the schematic still shows the illumination set by the scenario. It shows when the measurement was taken, how old it was when reported and whether it meets the age limit. The spacecraft state at the selected time remains unknown even if the earlier measurement meets the age limit.

In **Partial-shadow eclipse** with **Stale telemetry**, the 45:00 report repeats the 43:00 measurement. Its age is 120 s. The scenario places the spacecraft in full shadow at 45:00, but the measured mode and payload describe 43:00. The state at 45:00 is unknown.

For fresh readings, the replay shows stored energy in Wh from zero to battery capacity. Values below zero or above capacity appear in exact joules.

### Read the telemetry and checks

For the selected time, the telemetry summary shows battery energy in Wh, the exact joule value and, within the configured range, the percentage of capacity. The battery icon fills in proportion to the recorded energy relative to capacity. For a stale record, the fill still represents the value at measurement time. The icon shows a dash for readings below zero or above capacity.

The summary also shows the operating mode, solar generation, total load split into base load and payload, and net power. In the power plot, the filled base-load band and hatched payload band add up to the total load line. In forced colours, an outline marks the base load and diagonal hatching marks the payload. **Scenario parameters** lists the timeline, battery values, power levels and telemetry age limit recorded in the run evidence.

Choose **Model guidance** next to **Scenario parameters** to open **Model assumptions and limitations**, even when **Scenario parameters** is collapsed. Its four topics explain eclipse transitions, power and stored energy, measurement timing and the simplified model's limits using the displayed run's recorded settings. The guide shows solar generation by phase, the net power and bounded energy equations, and a timing example from the selected scenario with **No fault**. In **Power & energy**, expand **Equation details and units** for variable definitions, units, interval calculations and capacity limits. **Model limits** links to the EPS simulator guide for the full model assumptions. Use Left Arrow and Right Arrow to move between topics. When the topics form one column, Up Arrow and Down Arrow also move between them. Close the guide to return to the same point in the investigation. If a pending request replaces the result while the guide is open, the guide closes and focus moves to the new result.

![Model guidance explaining power generation across the configured sunlight and eclipse phases](images/orbirig-simulation-lab-model-guidance.png)

*The guide uses the settings of the displayed run. In this **Binary eclipse** example, solar generation is 60 W in sunlight and 0 W during the configured eclipse.*

When **Measured** is earlier than **Delivered**, the Lab marks the record as **Stale**. The summary shows when the reading was taken and how old it was when reported. The Lab plots the age of each stale record against the 60 s limit. In forced colours, a dot at the top of a bar marks a reading above the limit, matching the legend. The Lab hides the age plot when every reading is fresh. It calculates baseline differences only when both runs have a fresh measurement at the selected time.

A dashed top edge marks stale bands in the plots, including where supporting records are highlighted. The battery curve breaks at each stale record. The power plot shows only intervals that start with a fresh reading. In **Binary eclipse** with **Stale telemetry**, the power measured at 40:00 applies until 41:00. The plot then shows a gap until the next fresh reading at 44:00.

PWR-001 needs fresh readings at both ends of a 60-second interval to check the energy balance. It cannot check the interval from 40:00 to 41:00 or use 44:00 in place of 41:00.

**Net power** shows solar generation minus total load. The battery can remain at full capacity during a power surplus or at zero during a deficit. The final record shows power and stored energy at its measurement time. If the record is stale, those values come from an earlier reading.

The battery plot shows a single point for a fresh energy reading with no adjacent fresh reading. The Lab shows energy differences that would round to 0.0 Wh in joules. When space is tight, the plots show fewer time labels on their shared scale. You can still select every recorded time on the plot.

The solid vertical cursor marks the selected time. A dashed vertical line marks the first fresh SAFE reading or a fresh reading that reports a change of operating mode. After a telemetry gap, the mode may have changed before the marked reading. When the cursor reaches a dashed marker, the dashes remain visible on either side of it. The dotted horizontal line in the battery plot marks the SAFE energy threshold.

The state timeline shows illumination from the scenario and the operating mode and payload power from fresh measurements. Where space permits, the tracks and numerical plots align horizontally on the same simulation time scale. The illumination track and plot backgrounds distinguish sunlight, full shadow and any partial shadow. The payload track shows **Off** at zero power and displays any other recorded value. The mode and payload tracks mark intervals that begin with a stale record as **Not observed**. Short intervals may appear without a label inside the track.

**Telemetry samples** lists when each reading was taken and reported, its age, status and values. Choose a time in the **Delivered** column to move replay there.

With the telemetry table focused, use the Left and Right arrow keys to scroll through its columns. The headings stay visible when you scroll down. On wider layouts, the **Delivered** column stays visible as you scroll across the values.

The result header shows the selected run's scenario, source, UTC execution time and the first eight characters of its run ID. The fault profile and number of telemetry records appear separately from the verification outcome. The baseline summary lists the baseline's fault profile, UTC execution time, short run ID and source. The source is either this session or a rechecked saved file.

After a simulated run completes, **Run simulation** stays unavailable for the same scenario and fault profile because the bundled target would produce the same telemetry again. Change either selection to start a different run.

If you stay at the **Run simulation** or **Open evidence** controls while waiting, the Lab moves keyboard focus to the new result heading when it is ready. It brings a reopened result into view immediately. For a new simulation, it scrolls smoothly unless your browser asks for reduced motion.

You can inspect the previous run while you wait. If the replacement removes the focused result control or a focused **Compare with baseline** checkbox, the Lab focuses the new heading and brings it into view immediately. When **Export evidence** or **Compare with baseline** retains focus, the Lab brings its outline into view if the control was visible before the response. It respects your reading position if you scrolled away from that control, opened help or switched workflows during the check.

The verdict is `PASS` when all checks pass. If any check fails, the verdict is `FAIL`, even when other checks are unavailable. A check is `UNAVAILABLE` when the recorded rules cannot resolve it from the observations. If no check fails and at least one is unavailable, the verdict is `INCONCLUSIVE`. Collection errors and invalid telemetry appear as diagnostics with an empty verdict.

The Lab keeps the last result when you switch workflows. Changing **Scenario** or **Fault profile** leaves the displayed result, its selected time and its download available. Choose **Run simulation** to use the new selection. Export a run to keep it after closing or reloading the page.

**Open evidence** is unavailable while a request is pending. If the request is still pending after half a second, **Cancel request** appears and can stop the browser from waiting. A simulation that has already started can continue on the server, which handles one run at a time. If the server is busy with a run, the Lab keeps the previous result visible and asks you to try again shortly.

If the Lab cannot reach the simulation service, it shows a connection message and keeps the previous result available while you try again.

![Binary eclipse replay at 42:00 with no fresh state, the No fault baseline, the failed telemetry age check and the repeated 40:00 measurement](images/orbirig-simulation-lab.png)

*In **Binary eclipse** with **Stale telemetry**, the reports at 41:00, 42:00 and 43:00 repeat the 40:00 measurement. At 41:00, the reading is 60 s old and meets the age limit. It exceeds the limit at 42:00 (120 s) and 43:00 (180 s). The next fresh reading arrives at 44:00.*

See the [EPS simulation verification guide](simulation-verification.md) for the model, HTTP endpoints and run format.

## Telemetry investigation

Open **Telemetry investigation** and choose **Open recorded case** in the **Mars Express** panel for the observations from 15 April 2009 UTC. **Thermal current channel** selects one of three spacecraft thermal power lines. The readings are electrical currents in amperes (A).

When you first open the recorded case, the page scrolls to the investigation controls if the first eclipse row fits below them. Otherwise, it scrolls straight to the comparison table and gives it keyboard focus. If you move to another control while the case loads, the page keeps your place. The transition follows your device’s reduced motion setting.

**How to read this** opens a guide to the current view. The guide starts on **Eclipses** in **Comparison** and individual eclipse views, and on **Measurements** in **Day timeline**. Use Left Arrow and Right Arrow to move between topics, including **Operations** and **Checks & source**. Up Arrow and Down Arrow also move between topics when they form one column.

If a different investigation finishes loading while you read, the guide stays on your chosen topic. Press Escape or choose **Close** to return focus to **How to read this** in the current view.

### Compare eclipses

When you select **Comparison**, **Day timeline** or an eclipse, the page keeps the selected button in view and shows the first comparison row or current plot where space permits. In a short window or with enlarged text, use **Go to table** or **Go to plot** beside the selected view to reach the data.

**Comparison** names the current channel above the table and shows its mean and sample count for each window. **Before entry** and **After exit** cover the ten minutes before penumbra entry and after penumbra exit, respectively. **Full shadow** covers umbra. In penumbra, Mars partly blocks sunlight. The interval between penumbra entry and exit includes any time in full shadow.

The bars use the current plot’s scale for the selected channel. Coverage describes each window across the three channels. A mean of zero has an empty track. An unavailable mean has no track. **No paired interval** means the records lack a complete pair of full-shadow boundaries.

The browser usually rounds the means it receives from Python. Choose **Show more digits** to see the values before this rounding. The extra digits do not indicate measurement accuracy. On narrow screens each eclipse has its own phase labels. If long numbers need more room, scroll the comparison sideways or focus it and use Left Arrow and Right Arrow.

![Mean currents and sample counts for four eclipses on channel NPWD2372, with bars on a shared scale from 0 to 0.4 A](images/orbirig-mars-express-comparison.png)

*On this channel, only Eclipse 4 has a lower mean current in full shadow than in the preceding ten minutes.*

### Follow a comparison to a reading

1. When you first open the case, keep **NPWD2372** selected. For **Eclipse 4**, compare the mean of 0.1591 A across 19 readings before penumbra entry with 0.0934 A across 73 readings in full shadow.
2. Choose **Eclipse 4** in the comparison. **Source records** shows 0.001821 A at 21:44:40.437 UTC in full shadow. The matched panel angle was 16° at 21:44:11.000 UTC. The offset of −29.437 s means that the angle was recorded earlier.
3. Follow **Recorded operations** below **Source records**, choose **Commands** and press **Near selected time**. Keyboard focus moves to `AMMMF01A0` at 21:45:39.000 UTC. The label **Nearest · 58.563 s later** gives the time from the sample to the command. Timing alone cannot explain why the current changed.
4. To keep the sample selected, return to **Source records** without opening the command. Choose **Back to comparison**, then switch to **Day timeline**. Check that the cursor marks the original reading at 21:44:40.437 UTC.

![Eclipse 4 plots on the shared UTC scale beside the selected current sample, matched panel angle, signed time offset and covering SLEW interval](images/orbirig-mars-express-timeline.png)

*The vertical cursor marks the time of the current sample. The matched solar-angle record retains its own timestamp.*

### Inspect source records

**Plot range** above the current plot gives the shared UTC interval for the plots. It includes time on either side of the eclipse. For example, the **Eclipse 1** plots in the recorded case cover 00:32:57–01:33:01 UTC. The recorded penumbra runs from 00:42:57 to 01:23:01 UTC.

Choose **Day timeline** for the whole day or an eclipse for a closer view. An investigation with no complete Mars penumbra intervals opens on the day timeline. Switching between **Comparison** and **Day timeline** keeps the channel, sample series and cursor time.

Select an eclipse in the table to inspect its measurements and recorded operations. Each eclipse button shows penumbra entry in UTC, including seconds, any non-zero milliseconds and a date for entries outside the recorded day. Opening an eclipse keeps the selected time if it falls in that view. Otherwise the view selects the sample in the preferred series closest to the midpoint of the first full-shadow interval. If there is no paired full shadow, it uses the midpoint of the penumbra interval. If the preferred series has no samples in view, the first available sample in the other series stays selected when you return to the day timeline.

In an individual eclipse view, choose the UTC time below an entry or exit label to inspect its recorded event. Use **Plots**, **Source records** and **Current statistics** to move around a selected eclipse. The current, solar-angle and operation plots share UTC grid lines. Pointing, command and event labels appear above their tracks to leave more room for the plots. Dates distinguish times outside the UTC day. Phase markers and statistics intervals retain non-zero milliseconds.

In the bundled case, **Sunlight** is the background outside the recorded Mars eclipse intervals. For other snapshots, the plots shade the intervals reconstructed from complete recorded boundaries and use **Unknown phase** for the background. Even a consistent event sequence can omit every marker for an eclipse. The legend and plots use dotted outlines for penumbra, solid outlines for umbra and dashed outlines for measurement gaps in Day, Night and forced colours.

On the day timeline, the short intervals between the penumbra and umbra boundaries can be too narrow to distinguish. Choose an individual eclipse for a closer view of those intervals and their recorded UTC times.

Select a time in a plot to inspect a record. The cursor can snap to a reading, command or flight event within six CSS pixels and one minute. Command and event marks remain selectable within one CSS pixel even when that pixel represents more than a minute. The cursor keeps the chosen time if it falls in a measurement gap or the nearest sample lacks a reading for the selected channel.

On wide screens, **Source records** sits beside the plots. On smaller screens the record follows the sample controls. The record identifies the eclipse interval at the selected time and marks full shadow within it.

- **Browse samples** — Choose current readings or solar angles when both are available. **Previous**, **Next** and the slider’s arrow keys step through that series. A row can have a missing measurement. You can step through the solar angles even in a gap in the current readings.
- **Changing series** — The cursor stays at the same time. If the new series has a sample there, the view selects it. Otherwise the original record stays visible. A note explains when the controls browse a different series from the displayed sample. The view remembers the series when you change eclipses.
- **Shared timestamps** — If a sample in the active series shares a timestamp with another record, **Source records** offers an action to inspect the sample at that time. The step buttons still move to the previous or next timestamp.
- **Matched angles** — The record shows the angle timestamp and the signed offset from the current sample. A positive offset means the angle was recorded later. **Source records** also says when there is no match within the alignment window.

Choose a phase boundary or **Show supporting axis angles** to move focus to **Source records**. From **Comparison**, links to source records open **Day timeline**. When you are viewing an eclipse, these links open **Day timeline** only if the record falls outside the plotted range. This range includes ten minutes before and after the eclipse. On a short screen, **Previous** and **Next** stay in view when they fit above the timestamp.

### Find nearby operations

Follow **Recorded operations** below the selected record, then choose **Pointing**, **Commands** or **Events**. Each count covers the current view. An interval appears if any part of it falls within that view. The list opens near the cursor and keeps the original record order.

Changing the record type or page brings the records into view, including the whole page when there is room. If the initiating control and first record cannot fit together, choose **Go to records** beside that control. For an empty list, **Go to status** takes you to the message explaining why there are no records.

- **First**, **Earlier**, **Later** and **Last** change the page without moving the cursor.
- **Near selected time** focuses the nearest record and reveals its page when space permits. If the record is too wide or tall to fit, the jump reveals its start so you can read from the UTC time. **Nearest** shows how much earlier or later a command or event occurred. When the cursor lies outside a pointing interval, the offset refers to the nearer boundary.
- **Selected** marks the record you opened from the list or an eclipse marker link. **Near selected time** returns to that record even when intervals overlap or entries share a timestamp and label. A command or event opened from a plot is marked **Selected** only if its timestamp and label identify a single entry.
- **At selected time** marks other commands and events at the cursor time and other pointing intervals that cover it. An interval includes its start and excludes its end. If you choose a time on the pointing plot, **Near selected time** focuses the first interval that covers it.
- Selecting a command or event moves to its recorded time. Selecting a pointing interval moves to its start or the start of the view if the interval began earlier.

The operations plot gives overlapping pointing intervals separate tracks labelled by the recorded type. Bars show intervals and short marks show command entries or flight events. Select a time on a pointing track to see all covering intervals under **Source records**. When eight tracks are visible, the disclosure below them reveals any further tracks.

### Read the statistics and checks

**Current statistics** lists the count, mean, median, minimum and maximum for the selected channel in each of the three windows. If the eclipse has several full-shadow intervals, the view lists each interval and summarises their readings together. A channel with no readings shows a count of zero and unavailable statistics.

**Coverage** describes all three channels. Gaps, missing readings or time windows extending beyond the excerpt can make coverage partial. A missing value in another channel can affect coverage even when the selected channel has readings at every sample.

**Eclipse records** and **Axis angles** link to **Recorded data checks**. The angle check covers the UTC day. The eclipse check uses all retained events, including records from outside the day.

- **Insufficient context** means missing records or values leave a check unresolved. **Inconsistent** means the records contradict the check’s rules.
- The angle details give separate counts for observations with a spacecraft-axis angle outside 0–180° and those that fail the geometry check. Missing panel angles and panel angles outside 0–180° each have a separate link to the first affected record. These panel readings do not determine the spacecraft-axis check result.
- **Show the first current sample after the gap** opens the source row at the end of the gap. A missing measurement in the selected channel appears as **Unavailable**.

These checks describe the archived records. **Verify observation** and **Simulation Lab** check behaviour against requirements for simplified scenarios. See the [Mars Express analysis guide](mars-express.md#analyse-the-recorded-eclipses) for the recorded data checks.

### Check the source and reopen an investigation

**Source and licence** gives the archive name, checksums, attribution and links to the dataset and licence. When opening it requires scrolling, the page also reveals the footer if both fit. On 15 April 2009, the archive’s LTDATA daily eclipse duration is 40 min 4 s. Python calculates 159 min 16 s by adding the portions of complete EVTF Mars penumbra intervals that fall within that UTC day. The reason for the difference is unknown.

Choose **Download JSON** to save the observations and calculated results together. **Open JSON** sends the original UTF-8 text to Python for rechecking. Files can be up to 512 KiB. **Snapshot identity** in **Source and licence** reports whether the saved observations match the bundled excerpt. A failed or cancelled open leaves the previous investigation available. Switching workflows cancels pending file reads and requests.

If the browser rejects a file, the file error takes the place of the previous check message and identifies any earlier investigation that remains on screen.

If the service rejects a file or cannot be reached while an investigation is open, the error identifies the previous investigation. Your view and selection stay in place. **Download JSON** still saves the observations and results on screen.

You can keep using the results while Python checks the file. Reopening the same snapshot preserves the view and selection. Keyboard focus stays on the control you were using in the results. If a different snapshot removes the focused result control, focus moves to **Thermal current channel**. Focus stays on **Download JSON** or in the reading guide if you move there during the check.

If **Cancel request** has focus when the check succeeds, focus moves to **Open recorded case** as the cancel button disappears.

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
| Observation | The reported command, modes, acknowledgement and telemetry. OrbiRig checks the supported format, fields and values. Use **Verify observation** with a selected scenario to obtain a verification outcome. |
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

Under **Connected executions**, the arrow points from the previous execution ID to the next. Leading, trailing and repeated spaces are part of each ID. If a line break makes the spacing hard to see, check `previous_execution_id` and `next_execution_id` in **Evidence JSON**.

Changing the page or filter closes the open details. Changing the filter also takes you to the first page. Starting another inspection clears the filter and returns to the first page.

## Inputs and results

These actions apply to the **Verify observation** and **Inspect evidence** forms.

- **Edit inputs.** Changing a value or the selected evidence type clears the current result and prompts a new check. Changing the evidence type keeps the JSON text. Switching workflows keeps each form's inputs, results and sequence view.
- **Replace inputs with an example.** OrbiRig asks before replacing edits. Choose **Cancel** to keep them. Loading the same values keeps a completed result.
- **Correct an error.** If a required field is blank, OrbiRig marks it before sending a request and moves keyboard focus to the first missing field. If the server rejects the data, use the error message to find the field or value to check.
- **Choose another file.** If the browser rejects a file, focus stays on **Open JSON file** and the editor keeps its contents. Any result, request error or download shown refers to the current form inputs.
- **Read a completed result.** OrbiRig leaves the result in place and makes the submit button unavailable until an input changes. Both `PASS` and `FAIL` complete a verification. Successful inspection of verified evidence includes its saved outcome.
- **Cancel a request.** Choose **Cancel request** while OrbiRig is checking. The browser stops waiting, keeps your inputs and returns focus to the submit button. A late response from that request cannot replace your inputs or results.

Results and request errors usually receive keyboard focus and are brought into view. If you have moved to another control, opened help or switched workflows since submitting, OrbiRig leaves focus where it is. Status messages announce completion.

## Help in the interface

On wide layouts, **Browser guide**, **CLI guide** and **Documentation** sit in the header beside the appearance controls. When there is room for icons alone, hover over an icon or focus it with Tab to see its action.

On narrower layouts, the labelled actions appear below the workflow diagram. When the heading and actions share a row, **How it works** starts the row and **Documentation** sits at the right edge. Touch layouts keep visible labels. **Documentation** opens the guide index in a new tab.

- **In the browser** gives steps for the selected workflow. Under **Verify observation**, **When a command returns no result (Python API example)** describes a [local Python run](stateful-target.md#simulate-a-response-failure-after-state-commit) where the program saves a change before a collection error.
- **From the command line** covers [CLI setup](cli.md), a command you can run and the expected output. **Understanding CLI results and exit codes** explains the return codes. **Verify a C#/.NET program (optional)** explains the outcomes of a [local .NET run](dotnet-stateful-target.md).

**Browser guide** opens on the active workflow. You can switch instruction tabs without changing the workflow on the page. In **Simulation Lab** and **Telemetry investigation**, follow the numbered steps first, then expand a topic for details.

- **Simulation Lab** covers faults and verdicts, the Eclipse replay schematic and baseline comparisons. Open **Saved runs, requests and further reading** for file checks, cancellation and a link to the replay walkthrough.
- **Telemetry investigation** covers eclipse phases, current statistics, source records and operations. Open **Data checks, sources and further reading** for the archive details and analysis guide. For help with the current view, choose **How to read this** in the investigation.

The guide keeps one section open at a time. Switching tabs or workflows, or reopening the guide, starts with the sections closed.

Opening a section scrolls only as far as needed. If the full section fits, the guide shows it, along with the next heading if that fits too. Where possible, it leaves some space below the section or the next heading. A longer section starts at its heading.

If the browser opens a section to reveal a search match, the guide keeps the match in view. Closing a section can shorten the scroll area. The browser may then move to the last available scroll position.

If resizing changes which area scrolls while a section is open, the guide brings the section heading into view. A control with visible keyboard focus in the scrolling area takes priority.

## Run locally

Install [Git](https://git-scm.com/downloads), [uv](https://docs.astral.sh/uv/getting-started/installation/) and Node.js 26 LTS. [`.node-version`](../.node-version) pins Node.js 26.15.1. See the [frontend environment](../CONTRIBUTING.md#frontend-environment) for selecting this version and platform requirements. Python 3.12–3.15 is supported; uv selects the local default from [`.python-version`](../.python-version).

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

FastAPI checks for `index.html` and the `assets` directory at startup. If either is missing, the API remains available and frontend URLs return `404`. The header and browser tab use the same SVG mark. `/favicon.png` is a transparent fallback for browsers that lack SVG favicon support, such as Safari before version 26. After rebuilding the frontend, restart FastAPI to serve the new files.

The build uses [Vite 8's default browser targets](https://v8.vite.dev/guide/build#browser-compatibility): Chrome/Edge 111, Firefox 114 and Safari 16.4. These settings control generated code. Automated browser coverage and its limits are described in [Browser tests](../CONTRIBUTING.md#browser-tests).

## HTTP API

Use `POST /api/simulation/eps/run` to start an eclipse simulation and `POST /api/simulation/eps/inspect` to recheck a saved run. Their response codes and request limits are in the [simulation HTTP guide](simulation-verification.md#http).

Use `GET /api/telemetry/mars-express/example` to open the bundled Mars Express investigation and `POST /api/telemetry/mars-express/inspect` to recheck saved investigation evidence. The inspection route accepts UTF-8 `application/json` up to 512 KiB. See the [Mars Express HTTP guide](mars-express.md#use-the-http-endpoints) for the response codes and request limits.

The following `POST` routes handle recorded command observations and their evidence.

| Endpoint | Request content type | Body |
| --- | --- | --- |
| `/api/verify/observation` | `application/json` | An object containing exactly the 4 string fields `execution_id`, `executed_at`, `scenario_id` and `observation_evidence` |
| `/api/inspect/observation` | `text/plain; charset=utf-8` | Raw observation-evidence JSON text |
| `/api/inspect/verified-execution` | `text/plain; charset=utf-8` | Raw verified-execution JSON text |
| `/api/inspect/verified-execution-sequence` | `text/plain; charset=utf-8` | Raw verified-sequence JSON text |

The server decodes both request types as UTF-8. Send JSON without a byte-order mark (BOM). If the server cannot decode the verification request as UTF-8 or parse its outer JSON object, it returns HTTP `422` with the `invalid_request` code.

For verification, `scenario_id` is one of the [scenario string values](verification.md#supported-scenarios). `observation_evidence` contains JSON as a string, not a nested object. FastAPI passes this string unchanged to `deserialize_execution_evidence(...)`, then delegates verification to `build_verified_execution_record(...)`.

For inspection, FastAPI decodes the submitted text and passes it to the matching evidence reader for validation. In both forms, the browser submits evidence as text, preserving repeated field names for Python to reject. If you open a file, the browser preserves its original line endings for submission until you edit the evidence text. The browser displays Python's verification and inspection results.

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

[`render.yaml`](../render.yaml) declares a Python web service built from `main`, using uv `0.13.17`, `npm ci` and a frontend build. It sets `PYTHON_VERSION=3.12.16`, uses `/` for its health check and declares `autoDeployTrigger: checksPass`.

Render's [native Python runtime also provides Node.js and npm](https://render.com/docs/native-runtimes#tools-and-utilities) for building the frontend. The Blueprint sets `NODE_VERSION=26.15.1` for these build tools. This [setting takes precedence](https://render.com/docs/node-version) over the root `.node-version`. Keep the two values aligned. The build prints the selected uv and Node.js versions before installing dependencies. Check these values in the service's build logs after a Blueprint sync.

The Python installation uses `uv sync --locked` with only the `web` extra and no default dependency groups. A missing or out-of-date `uv.lock` fails the build rather than being updated. OrbiRig is installed in editable mode in `.venv`, so it can serve the assets subsequently built into `src/orbirig/static`. The start command runs `.venv/bin/python` directly, using the installed environment without resolving dependencies again. This installation includes the EPS target that Simulation Lab uses.

When applied, Render's [`PYTHON_VERSION` setting takes precedence](https://render.com/docs/python-version) over `.python-version`. The sync command explicitly selects that version and disables Python downloads by uv: Render must provide the declared interpreter. Changing the local development default does not change this runtime selection. Render provides uv when a root-level `uv.lock` is present; [`UV_VERSION`](https://render.com/docs/uv-version) pins its version.

Check the service's applied settings and deployed commit separately from this declaration. The lock pins the selected Python application dependencies, with the [build-dependency and platform limitations](../CONTRIBUTING.md#python-environment) described in the development guide.
