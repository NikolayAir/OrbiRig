# OrbiRig

OrbiRig is a verification and data analysis tool for simplified spacecraft scenarios and archived mission telemetry. You can verify recorded command results, check telemetry from an eclipse power simulation against defined requirements or analyse electrical current measurements from Mars Express.

As a non-operational verification harness, OrbiRig checks observations from simplified test targets or saved records against independently defined expectations. For a command check, you choose a **scenario** that defines the expected behaviour and submit an **observation** containing the command and what the program reported.

The command scenarios describe a simplified spacecraft with two operating modes. `NOMINAL` is normal operation, and `SAFE` is a protective mode. OrbiRig checks the modes before and after the command, the **acknowledgement** (whether the program reported accepting or rejecting the command) and **telemetry** (a separate report of the operating mode).

For command verification, OrbiRig shows the expected and observed values for each of the four checks. An expected rejection can pass verification when all four checks pass. If any check finds a mismatch, the command verification result is `FAIL`. If OrbiRig cannot collect a usable observation, there is no verification result.

An **evidence** document uses JSON (structured text) to record a command observation, a verified execution, a sequence of verified executions, a simulation run or a Mars Express investigation. A verified execution keeps the observation, chosen scenario and check results together for later review.

In **Simulation Lab**, OrbiRig checks telemetry from the simplified eclipse power simulator against defined requirements for power, battery energy, operating mode and measurement age. A completed run records the readings and verification results. A collection error or invalid telemetry produces a diagnostic without a verdict.

The [Mars Express investigation](docs/mars-express.md) uses archived measurements from the European Space Agency's Mars Express Power Challenge dataset. You can compare current readings around four recorded eclipses and trace the findings to individual source records. When you reopen a saved investigation, OrbiRig repeats the analysis from the stored observations and checks the saved settings and findings against the recorded analysis version.

## What you can do with OrbiRig

| Interface | Tasks |
| --- | --- |
| [Browser](https://orbirig-evidence-inspector.onrender.com/) | Verify an observation or inspect saved observations, verified executions and sequences. Run an eclipse simulation in [Simulation Lab](docs/web-interface.md#simulation-lab). Compare recorded Mars Express readings and reopen saved investigations in [Telemetry investigation](docs/web-interface.md#telemetry-investigation). |
| [Command line](docs/cli.md) | Verify an observation file and save the result as JSON. Run a simulation and recheck a saved run with the [simulation commands](docs/simulation-verification.md#run-and-replay). |
| [Python API](docs/python.md) | Verify observations and sequences, run reference commands and collect observations from separate programs. Analyse recorded Mars Express telemetry and [recheck a saved investigation](docs/mars-express.md#save-and-recheck-an-investigation). |

## Quick start

### Verify a command result in the browser

The hosted interface runs on Render's free plan. After 15 minutes of inactivity, the service spins down, so the next visit may take about a minute to load.

1. Open the [OrbiRig web interface](https://orbirig-evidence-inspector.onrender.com/) and select the **Verify observation** workflow.
2. Open **Load example** and choose **Standard example** to fill in the inputs, then choose **Verify observation** to run the checks. The default example records an accepted change from `NOMINAL` to `SAFE` and gives `PASS`.
3. Open **Load example**, choose **Failing example**, then choose **Verify observation**. The screenshot shows a `FAIL` result because telemetry reports `NOMINAL` while the recorded ending mode is `SAFE`.
4. Choose **Download result JSON** to save the result. In **Inspect evidence**, select **Verified execution** and open the downloaded file with **Open JSON file**, the folder button beside **Load example**. Choose **Inspect evidence** to see the same checks and outcome.

![A verification result with three passing checks and one failed telemetry check](docs/images/orbirig-web-verification.png)

For other saved files, select the evidence type that matches the file. Each evidence type also has a **Standard example** in **Load example**. After a successful inspection, **Download evidence JSON** saves the document you submitted.

See the [web-interface guide](docs/web-interface.md) to run it locally or use the HTTP endpoints.

### Run an eclipse simulation

During an eclipse, the battery discharges when solar generation falls below the spacecraft’s power demand. In NOMINAL, the model’s normal operating mode, the spacecraft powers its payload, the equipment that carries out its task. The model enters SAFE, its protective mode, at the first simulation step with stored energy at or below the threshold. In SAFE, the payload should switch off to reduce power demand.

Open **Simulation Lab** in the browser and keep **Scenario** set to **Partial-shadow eclipse**, the default.

1. With **No fault** selected, choose **Run simulation**. The Lab shows **Verification PASS** and keeps this run as the baseline.
2. Move **Simulation time** to 10:00, when partial shadow begins. In [Eclipse replay](docs/web-interface.md#follow-the-eclipse-replay), **Prescribed solar power** shows 50 W of 60 W (about 83%). The lit area of the Sun disc illustrates this share. **Solar** shows the simulator’s 50 W measurement.
3. Under **Fault profile**, select **Payload stuck on** and run again. Choose **Verification FAIL**, then **Payload shutdown in SAFE**. The replay moves to 43:00. With **Compare with baseline** on, compare the two payload values in the **Total load** card.
4. Choose **Export evidence** to save the fault run as JSON. Use **Open evidence** to reopen the file, recheck the result and replay the recorded readings.

![Partial-shadow eclipse replay at 43:00 with Payload shutdown in SAFE selected and baseline comparison on](docs/images/orbirig-simulation-lab-payload-stuck-on.png)

*In Partial-shadow eclipse, the No fault baseline and the Payload stuck on run both first report SAFE, the simulator’s protective mode, at 43:00 with 108,000 J of stored energy. PWR-004 fails because the fault run reports a payload draw of 12 W instead of the required 0 W. The passing baseline reports 0 W.*

Choose **Binary eclipse** for a simpler scenario that switches directly between sunlight and full shadow.

```mermaid
---
config:
  layout: dagre
  look: classic
  flowchart:
    diagramPadding: 16
    wrappingWidth: 280
---
flowchart LR
    accTitle: Eclipse simulation at a glance
    accDescr: Simulation Lab runs the eclipse simulator with the selected fault profile. Python verifies usable readings and returns PASS, FAIL or INCONCLUSIVE. A collection error or invalid telemetry produces a diagnostic with an empty verdict.
    run("<b>Run simulation</b><br/>with the selected<br/>fault profile")
    run -->|Usable readings| verdict["<b>Python verdict</b><br/>PASS, FAIL or<br/>INCONCLUSIVE"]
    run -->|Collection or<br/>telemetry error| diagnostic["<b>Diagnostic</b><br/>empty verdict"]
    classDef action fill:#3b82f633
    class run action
```

For the available profiles and how to read their results, see the [Simulation Lab guide](docs/web-interface.md#simulation-lab). For the full path from the run request to the browser result, see the [detailed EPS diagram](docs/architecture.md#eps-simulation).

### Investigate recorded Mars Express eclipses

1. In **Telemetry investigation**, choose **Open recorded case** to open the Mars Express observations from 15 April 2009 UTC.
2. Keep channel **NPWD2372** selected. Compare the mean current and sample counts before penumbra entry, during full shadow and after penumbra exit for all four eclipses.
3. Choose **Eclipse 4** to follow a current reading to its matched solar angle and the recorded operations on the shared UTC timeline. Use **Day timeline** to explore the whole day.
4. Choose **Download JSON** to save the investigation, then **Open JSON** to recheck its observations and findings.

![Eclipse 4 current, solar-angle and operations plots beside the selected current sample and its matched solar angle](docs/images/orbirig-mars-express-timeline.png)

*At 21:44:40.437 UTC, channel NPWD2372 recorded 0.001821 A. The matched solar-angle sample was taken 29.437 s earlier.*

Follow the [Eclipse 4 walkthrough](docs/web-interface.md#follow-a-comparison-to-a-reading) for the original reading, its matched angle and the nearest recorded command. See the [Mars Express analysis guide](docs/mars-express.md#analyse-the-recorded-eclipses) for the source and interpretation of the measurements and the [investigation architecture](docs/architecture.md#recorded-mars-express-investigations) for how Python rebuilds saved evidence.

### Verify a file from the command line

Install [Git](https://git-scm.com/downloads) and [uv](https://docs.astral.sh/uv/getting-started/installation/), which can use an installed Python 3.12–3.15 interpreter or download one if needed.

In a terminal, clone the repository at v0.18.0, install OrbiRig and verify the included observation file.

```bash
git clone --branch v0.18.0 https://github.com/NikolayAir/OrbiRig.git
cd OrbiRig
uv sync --locked
uv run --no-sync orbirig verify-observation docs/examples/nominal-to-safe.json \
  --scenario nominal_to_safe_mode \
  --execution-id example-001 \
  --executed-at 2026-10-21T10:00:00Z
```

The command prints a verified execution record as JSON with 4 passing checks and `"outcome": "PASS"`. It exits with code `0`.

The [CLI guide](docs/cli.md) explains how to save a record, check a telemetry mismatch and read exit codes. The [Python guide](docs/python.md) covers running commands and checking sequences.

## How verification works

The browser, command line and Python API use the same rules to verify command observations. Python validates the observation and checks that its command matches the selected scenario before evaluating the four checks.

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
    accTitle: Verification overview
    accDescr: Python validates the observation and checks whether its command matches the selected scenario. Invalid data or a command mismatch produces an input error without a verified record. A matching command leads to four checks against the scenario's expectations. The resulting record contains a PASS or FAIL outcome and can be exported as JSON.
    observation["<b>Observation</b><br/>command + reported values"] --> validate("Validate observation")
    validate --> match{"Does the command<br/>match the scenario?"}
    scenario["Selected scenario"] --> match
    validate -->|Invalid data| error["<b>Input error</b><br/>no verified record"]
    match -->|No| error
    match -->|Yes| verifier("Run 4 checks against<br/>the scenario's expectations")
    verifier --> record["<b>Verified execution record</b><br/>scenario + observation + checks<br/>PASS or FAIL"]
    record -->|Export| evidence["Versioned JSON evidence"]
    classDef action fill:#3b82f633
    class validate,verifier action
```

The [detailed diagram in the architecture guide](docs/architecture.md#verification-flow) follows an observation from a JSON file or a command run to a verified record. It also shows which errors stop the process.

Each verification check (called an **invariant** in the API) keeps the expected value, actual value and whether they match.

| Check | What it establishes |
| --- | --- |
| Pre-state | The starting mode matches the selected scenario. |
| Acknowledgement | The reported acceptance or rejection matches the scenario. |
| Post-state | The ending mode matches the requested mode for a transition or the recorded starting mode for an expected rejection. |
| Telemetry | The separately reported mode matches the recorded ending mode. |

Enter an execution ID (a label for the command run) and its time in UTC. The verified record keeps these details with the observation, scenario, four checks and outcome.

A completed command verification returns `PASS` or `FAIL`. Input and collection errors can prevent a result.

| Status | Meaning |
| --- | --- |
| `PASS` | Every check meets its expectation. A rejected command can pass when rejection is expected. |
| `FAIL` | At least one check did not meet its expectation. |
| Input error | OrbiRig cannot check the input and returns an error without a verification result. Examples include invalid JSON and a command that does not match the scenario. |
| Collection error | OrbiRig could not get a usable observation from a separate program and has no verification result. |

You can check records together or reopen saved evidence.

- **Check a sequence.** The Python API checks **continuity** across two or more records in the order you provide. The recorded ending mode of each command must match the recorded starting mode of the next. The sequence passes when all records and all continuity checks pass.
- **Reopen saved evidence.** OrbiRig recalculates saved checks and outcomes from the stored inputs and rejects results that disagree. A correctly recorded `FAIL` can be valid evidence.

The checks establish whether the recorded data meets the selected rules. Confirming that a command actually ran or identifying who provided the data requires [independent information about its source](docs/evidence-formats.md#what-validation-establishes).

### Collect observations from a program

The Python API can use `ReferenceSpacecraft`, a test double that produces repeatable observations, or start a separate program (a subprocess) and collect its response. The selected scenario defines the rules for both cases, independently of the program that ran the command.

The [Python stateful target](docs/stateful-target.md) and optional [C#/.NET 10 target](docs/dotnet-stateful-target.md) store their mode in a file between runs. Use either target to check continuity, detect stale telemetry or investigate a missing response after a saved change. OrbiRig uses the same Python collector and verifier with either target. The C# target runs on supported macOS and Linux systems and requires the .NET 10 SDK to build.

## Documentation

| I want to… | Guide |
| --- | --- |
| Understand the scenarios, results and sequence checks | [Verification concepts](docs/verification.md) |
| Follow command verification, simulation and archive analysis through the core and web interface | [Architecture](docs/architecture.md) |
| Verify a saved observation in a terminal | [Command-line use](docs/cli.md) |
| Use the Python API or collect from a separate program | [Using the Python API](docs/python.md) |
| Check command results from a program that preserves state between runs | [Stateful test target](docs/stateful-target.md) |
| Verify an independent C#/.NET program and detect stale telemetry | [.NET stateful target](docs/dotnet-stateful-target.md) |
| Use or run the browser interface and HTTP endpoints | [Web interface](docs/web-interface.md) |
| Understand the eclipse checks or run the simulator from a terminal | [EPS simulation verification](docs/simulation-verification.md) |
| Reproduce the archived Mars Express excerpt or understand its analysis | [Mars Express telemetry](docs/mars-express.md) |
| Check JSON formats, execution IDs and timestamps | [Evidence format reference](docs/evidence-formats.md) |
| Set up development and run tests | [Contributing and development](CONTRIBUTING.md) |
| Generate local test reports | [Optional Allure test reports](CONTRIBUTING.md#optional-allure-test-reports) |

## Roadmap

- **[v0.18.0 — Model partial shadow and verify EPS behaviour](https://github.com/NikolayAir/OrbiRig/milestone/18).** Model how partial shadow affects solar generation and stored battery energy in a simplified eclipse scenario.
- **[v0.19.0 — Verify EPS energy across eclipse contacts](https://github.com/NikolayAir/OrbiRig/milestone/19).** Verify battery energy across modelled eclipse transitions, including transitions between telemetry reports.
- **[v0.20.0 — Run and compare verification campaigns](https://github.com/NikolayAir/OrbiRig/milestone/20).** Run repeatable plans of command and simulation cases, inspect their evidence and compare outcomes.
- **[v0.21.0 — Introduce French web interface support](https://github.com/NikolayAir/OrbiRig/milestone/21).** Switch interface language while keeping the current inputs, results and selections.

See the [GitHub milestones](https://github.com/NikolayAir/OrbiRig/milestones) for the current scope and progress. Planned versions may evolve as the work is assessed.

## Releases and support

See [GitHub Releases](https://github.com/NikolayAir/OrbiRig/releases) for release notes. Read the documentation at the matching tag for your version.

Use [GitHub Issues](https://github.com/NikolayAir/OrbiRig/issues) for questions and reproducible bugs. Follow [SECURITY.md](SECURITY.md) to report suspected vulnerabilities privately.

OrbiRig's source code is licensed under the [MIT License](LICENSE). The bundled Mars Express excerpt is shared under CC BY 4.0 as described in its [data notice](src/orbirig/mars_express/data/LICENCE.txt).
