# EPS simulation verification

OrbiRig starts a separate electrical power subsystem (EPS) simulator, collects one telemetry document and checks it against the selected eclipse scenario. The [target model and subprocess protocol](eps-simulator.md) describe the simplified model. Times use seconds and reported power uses watts. Telemetry records stored energy in joules for Binary and Partial-shadow eclipse and in microjoules (µJ) for Circular eclipse. The delivery time records when the target reported the measurement. The target may have taken it earlier.

For Binary and Partial-shadow eclipse, the browser lets you start a normal run or reproduce a specific fault, then open the requirement checks behind the verdict. See [Simulation Lab](web-interface.md#simulation-lab).

## Run and replay

Install the project with `uv sync --locked`, then save a run.

```sh
uv run --no-sync python -m orbirig.simulation run --scenario eps_eclipse --fault none > run.json
uv run --no-sync python -m orbirig.simulation inspect run.json
```

The run command requires both options. For partial shadow, use the same commands with the alternative scenario and a separate output file.

```sh
uv run --no-sync python -m orbirig.simulation run --scenario eps_eclipse_partial_shadow --fault none > partial.json
uv run --no-sync python -m orbirig.simulation inspect partial.json
```

To inspect [solar input between reports](eps-simulator.md#circular-eclipse), run the circular eclipse through the CLI or [HTTP API](#http).

```sh
uv run --no-sync python -m orbirig.simulation run --scenario eps_eclipse_circular --fault none > circular.json
uv run --no-sync python -m orbirig.simulation inspect circular.json
```

Replace `none` with `payload_stuck_on` to keep the payload drawing power in SAFE, or `stale_telemetry` to repeat an earlier measurement. Inspection uses the saved scenario and requirements version to recompute the verdict from the recorded observations. It reads only the saved file.

Both commands write canonical JSON to standard output when they have a run record. Exit codes are 0 for PASS, 1 for FAIL, 5 for INCONCLUSIVE, 2 for invalid input, 3 for I/O errors or an unsuccessful attempt, and 4 for an unexpected internal error. These module commands are available from a Python installation of OrbiRig.

The collector starts a five-second deadline before launching the bundled target. It accepts a response only if it reads stdout and confirms a successful exit before that deadline. The operating system can take longer to create the process. Stopping the bundled target closes its end of stdout, which lets the collector join the reader.

## Independent checks

The scenario defines the expectations. The selected fault is recorded as provenance. Valid telemetry contains one record for each of the 61 scheduled reporting times, in order. Time and measurement fields must be exact integers. Powers and energy must be exact JSON integers within ±(2⁵³ − 1). This permits physically incorrect values as observations for verification. Missing records, malformed telemetry or a reply for a different scenario produce an invalid-telemetry diagnostic without a verdict.

The checks for power, energy and mode use fresh measurements, taken and reported at the same simulation time. A stale measurement can meet the age limit even though the state when it was reported remains unknown.

The verifier checks the schedule and order of records even when it receives them directly. The reader accepts documents up to 64 KiB.

| Requirement | Evaluation |
| --- | --- |
| PWR-001 | Check starting energy of 144,000 J, energy within 0–360,000 J and the clamped energy balance for each 60-second interval with fresh readings at both ends. Check solar generation against the eclipse schedule, base load against mode, and payload power in NOMINAL. |
| PWR-002 | Start in NOMINAL. Enter SAFE when energy first reaches 108,000 J or lower, or at the next scheduled reporting time. Earlier entry violates the requirement. SAFE must then remain latched. If energy first reaches the threshold in the final NOMINAL slot, the deadline falls outside the observed run. |
| PWR-003 | Each measurement must be at most 60 s old when reported. |
| PWR-004 | Every fresh SAFE measurement must report 0 W payload consumption. |

PWR-001 checks the [prescribed solar generation](eps-simulator.md#solar-generation-and-stored-energy) independently of the simulator. For Binary and Partial-shadow eclipse the interval balance uses measured power. For example, 49 W at 2,940 s in partial shadow leaves 60 J less energy at 3,000 s than the prescribed 50 W would. Even if all subsequent energy readings reflect that difference, the solar power reading still fails PWR-001.

For a circular eclipse, PWR-001 checks reported watts at each fresh point and uses a separate **prescribed solar input** for the interval. The balance uses the earlier reading's base and payload loads. It adds 3,600,000,000 µJ for a full interval of sunlight, 0 µJ in full shadow or 554,428,535 µJ for either interval containing a transition. The two mixed values come from an [independent calculation](eps-simulator.md#accuracy-on-the-fixed-track). The verifier applies the same endpoint limits as the model and requires exact agreement in integer microjoules. This checks the change in stored energy. The telemetry supplies no measurement of integrated generation or irradiance.

For example, shifting both transitions three seconds later would add 180 J during entry and remove 180 J during exit. All reported solar powers, modes and final stored energy would agree with the original run. Under the original geometry the first incorrect balance fails PWR-001 and links the 720 s and 780 s readings.

No balance check joins readings across a stale report. A fresh reading at 3,600 s starts no further interval. PWR-001 still checks solar generation and base load at that time, and payload power if the mode is NOMINAL.

Individual checks report `PASS`, `FAIL` or `UNAVAILABLE`. A verdict requires one result for each requirement. A demonstrated violation takes precedence over gaps in the supporting observations. The verdict is `FAIL` when any check fails, `INCONCLUSIVE` when some checks are unavailable and none fail, and `PASS` when every check passes. The balance uses the measured load in SAFE, so a correctly reported stuck load can fail the payload check while the energy balance passes.

| Fault profile | PWR-001 | PWR-002 | PWR-003 | PWR-004 | Verdict |
| --- | --- | --- | --- | --- | --- |
| `none` | PASS | PASS | PASS | PASS | PASS |
| `payload_stuck_on` | PASS | PASS | PASS | FAIL | FAIL |
| `stale_telemetry` | UNAVAILABLE | UNAVAILABLE | FAIL | UNAVAILABLE | FAIL |

## Supporting deliveries

`evidence_times_s` lists unique delivery times in chronological order. The times identify the readings used to explain a result in replay.

- `PASS` links representative readings. PWR-001 links the start, eclipse entry, eclipse exit and end of the run. For partial shadow it also links both boundaries of full shadow. The circular eclipse links the first and last reports and both reports around each crossing. PWR-004 links the first fresh SAFE reading, which shows 0 W of payload draw. A run that stays in NOMINAL has no SAFE readings to link.
- `FAIL` links the readings that establish the reported violation, including both ends of an interval when the balance fails.
- `UNAVAILABLE` links to the records without fresh readings, or the final reading when the SAFE deadline falls after the run.

## Versioned run evidence

A run file is a UTF-8 JSON object. Its form and versions are specific to simulations.

| Field | Type and meaning |
| --- | --- |
| `schema_version` | Integer `1`, `2` or `3`, determined by the scenario. |
| `document_type` | String `"simulation_run"`. |
| `run_id` | Canonical lowercase UUID v4 identifying the attempt. |
| `executed_at` | UTC execution start time. Canonical output uses `Z`. |
| `scenario_id`, `fault_profile` | The configured scenario and fault. |
| `configuration` | The scenario parameters that the checks applied. All scenarios specify `duration_s` and `sample_period_s`. Schemas 1 and 2 use `eclipse_start_s` and `eclipse_end_s`. Schema 2 adds `umbra_start_s` (780) and `umbra_end_s` (2,820) for the start and end of full shadow. Schema 3 uses `geometry` in place of fixed eclipse boundaries. Energy fields are `battery_capacity_j`, `initial_energy_j` and `safe_threshold_j`. Power fields are `sunlight_solar_power_w`, `nominal_base_load_w`, `safe_base_load_w` and `nominal_payload_power_w`. Solar generation in full shadow and expected SAFE payload consumption are 0 W. `max_telemetry_age_s` is the PWR-003 age limit. |
| `target` | Object with `id` set to `"orbirig_eps"` and `model_version` set to integer `1`, `2` or `3`. The integer `telemetry_schema_version` identifies the target sample format. |
| `requirements_version` | Integer identifying the [rules for this scenario](#version-compatibility). |
| `status` | `"completed"`, `"collection_error"` or `"invalid_telemetry"`. |
| `verdict` | `"PASS"`, `"FAIL"` or `"INCONCLUSIVE"` for a completed run. Unsuccessful attempts have `null`. |
| `samples` | Ordered telemetry samples, or an empty array for an unsuccessful attempt. See the [target protocol](eps-simulator.md#process-interface) for sample fields. |
| `checks` | Four check objects in requirement order, or an empty array for an unsuccessful attempt. |
| `diagnostic` | `null` for a completed run. An unsuccessful attempt has an object with a controlled `code` and `message`. |

Each check has a `requirement_id`, `title`, `outcome`, `expected`, `actual` and `evidence_times_s`. The [supporting deliveries](#supporting-deliveries) section explains how those times are selected. The list may be empty.

### Circular eclipse predictions

Only schema 3 adds the top-level `illumination` field. It is `null` for unsuccessful attempts. On a completed run Python derives the following values from the [fixed track](eps-simulator.md#circular-eclipse). The reader requires the exact decimal strings `sun_radius_rad`, `body_radius_rad` and `angular_speed_rad_s` and the integer `centre_s` in `configuration.geometry`.

- `contacts_us` gives the four contact times in order, rounded to the nearest microsecond with ties to even. These values are for inspection. The simulator integrates at unrounded contacts.
- `reports` contains 61 predictions keyed by delivery time `t_s`. Each gives `visible_fraction_ppb` in parts per billion of the solar disc, instantaneous `solar_power_w` and `preceding_solar_input_uj` for `[t_s − 60, t_s)`. The first preceding input is `null`. The predictions stay on the delivery grid even if the corresponding sample repeats an older measurement. Every scheduled point is fully lit or dark.
- `preview` is a model point at `t_us` = 729,250,000 µs. Its neighbours on the ordered report grid are 720 and 780 s. It gives `visible_fraction_ppb` and instantaneous `solar_power_mw` in milliwatts. Only this partial view needs a mask. With the Sun centred at the origin and its radius equal to one, divide `body_radius_ppb` and `body_centre_x_ppb` by one billion to obtain the foreground radius and centre x. The centre y is zero. No telemetry was sampled at the preview time.

### Inspection

Inspection accepts run files up to 128 KiB. The recorded configuration must match the selected scenario exactly, including its 60 s sampling interval.

The reader rejects duplicate fields at any depth, unsupported versions, configuration changes and stored checks or verdicts that disagree with the recomputed results. Consistent saved FAIL results can be reopened. Unsuccessful attempts are checked against the permitted status and diagnostic combinations. The metadata records the configured invocation. The format provides no signature or proof of origin.

### Version compatibility

Only these combinations are valid for completed runs and diagnostic records. The first two scenarios use telemetry format 1 with `battery_energy_j`. The circular eclipse uses format 2 with `battery_energy_uj`.

| Scenario | Run schema | Target model | Requirements for new runs | Requirements accepted on inspection |
| --- | --- | --- | --- | --- |
| `eps_eclipse` | 1 | 1 | 2 | 1 or 2 |
| `eps_eclipse_partial_shadow` | 2 | 2 | 3 | 3 |
| `eps_eclipse_circular` | 3 | 3 | 4 | 4 |

Requirements version 3 checks the fixed partial-shadow schedule. Version 4 checks the prescribed circular eclipse and the new interval balance. Both retain the version 2 rules for SAFE entry after gaps. The target enters SAFE at the first tick at or below the threshold. The verifier also allows entry at the next scheduled report.

Run file versions are independent of the package version. When a released contract changes, update the version for the part that changed.

| Field | What changes its contract |
| --- | --- |
| `schema_version` | Changes to the run file's fields or their meaning, including saved status and diagnostic values. |
| `requirements_version` | Changes to the independent checks, verdict rules or the stored check results they produce. |
| `target.model_version` | Changes to the simulator's model or the behaviour it reports for the same scenario and fault profile. |
| `target.telemetry_schema_version` | Changes to the target's telemetry fields, units or their interpretation. |

Reopening compares saved values with the reconstructed document. Stored check titles, descriptions, delivery references and diagnostic messages are part of that comparison. Even a wording edit can make a saved file fail validation. Supporting an older version requires reconstructing the document according to that version's contract.

For `eps_eclipse`, inspection keeps the version recorded in the file. Version 1 could leave PWR-002 unresolved after a gap even when later readings established premature SAFE entry. A version 1 verdict of `INCONCLUSIVE` can therefore be valid for the saved rules even if version 2 would report `FAIL` for the same observations.

When fresh readings in adjacent slots establish premature entry, version 2 cites the first SAFE record and the NOMINAL record immediately before it. Version 1 cited only the SAFE record when it detected premature entry.

Consider a run that starts above the threshold in NOMINAL. The first SAFE reading is at 180 s with 149,400 J.

- If the record at 60 s repeats an old measurement and a fresh NOMINAL reading at 120 s shows 147,600 J, a crossing at 60 s would have required SAFE by 120 s. Both fresh readings are above the threshold. Version 2 reports `FAIL` and cites 120 and 180 s.
- If only the record at 120 s is stale, the missing measurement could explain SAFE at 180 s. Both versions report `UNAVAILABLE` for PWR-002.

The [original version 1 files](../tests/fixtures/eps-v1/README.md) preserve both examples.

OrbiRig v0.12.0 is the first release with saved EPS run evidence. Early development builds wrote fewer `configuration` fields under schema version `1`. The reader requires the complete configuration above. Run the same bundled fault profile with a released version to produce a file with those fields.

## Reproduce the PWR-002 regression test

From the repository root, use a Python environment with the `test` extra installed. See the [development setup](../CONTRIBUTING.md#python-environment).

```sh
uv run --no-sync python -m pytest -q tests/test_eps_safe_entry.py --durations=1
```

The test enumerates 15,625 ways to observe the last six slots after a fresh NOMINAL history above the threshold. It hides subsets of readings from valid histories to derive the expected PWR-002 outcomes independently. For failures under version 2, it also checks that the cited readings establish the violation within that history.

On macOS arm64 with Python 3.12.14, the enumeration took about 5.5 s with the default branch coverage and 0.6 s with `--no-cov`, as reported by pytest for the test call. At this cost, the test runs with the regular full pytest suite locally and in CI.

## HTTP

Both endpoints accept raw UTF-8 JSON with `Content-Type: application/json`.

- `POST /api/simulation/eps/run` accepts exactly `scenario_id` and `fault_profile` with a 256-byte body limit. For example, send `{"scenario_id":"eps_eclipse_partial_shadow","fault_profile":"none"}` for partial shadow or set `scenario_id` to `"eps_eclipse"` for the original eclipse or `"eps_eclipse_circular"` for circular occultation. HTTP 200 returns canonical evidence for a completed run with a verdict of `PASS`, `FAIL` or `INCONCLUSIVE`. HTTP 502 returns run evidence with a collection or telemetry diagnostic and no verdict.
- `POST /api/simulation/eps/inspect` accepts a saved run document up to 128 KiB. HTTP 200 returns canonical evidence after validation and recomputation. It can return a valid record of an unsuccessful attempt. Unusable evidence returns HTTP 422 with `detail.code` set to `invalid_evidence`.

Unsupported content types return HTTP 415. Oversized requests return HTTP 413. Invalid run requests return HTTP 422. Each of these errors has a `detail` object with a code and message.

The server runs only its bundled EPS target with a fixed timeline and three fault profiles. Each server process has one slot for a pending or active run. The server reserves it after validating the request and before waiting for a worker. A request receives HTTP 429 if the slot is already occupied. If the request handler exits before a worker takes over, it releases the slot and skips the run. Once the worker takes over, it holds the slot until the run finishes, even if the request handler is cancelled.

The [five-second collection deadline](#run-and-replay) starts just before the worker launches the target. The collector accepts up to 64 KiB of stdout and requires both the complete output and a successful exit before that deadline. Launch, timeout, output limit, non-zero exit and I/O errors have separate diagnostics. A successful process with unusable telemetry has the `invalid_telemetry` diagnostic. A disconnected client may not receive a result even if its run completes. There are no automatic retries or server-side run history.
