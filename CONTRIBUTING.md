# Contributing and development

Use this guide to set up the Python core and web interface, run automated checks and build Python distributions. Keep the verification core usable without the web application. The commands below run from a repository checkout; each section states which directory to use.

The [verification walkthrough](docs/architecture.md#follow-a-verification-request) follows an example from the browser to Python and back. [Where to make a change](docs/architecture.md#where-to-make-a-change) points to the relevant source files and tests.

## Python environment

OrbiRig supports Python **3.12–3.15**. [`.python-version`](.python-version) selects **3.15** for local development without pinning a patch release. The [Render Blueprint](docs/web-interface.md#render-deployment-configuration) declares its runtime separately.

Install [uv](https://docs.astral.sh/uv/getting-started/installation/), then prepare the complete Python development environment from the repository root:

```bash
uv sync --locked --extra test --extra dev --extra web
```

uv selects or downloads the interpreter, creates `.venv` and installs OrbiRig in editable mode. No manual activation is needed.

Choose the install command for the work you want to do. The optional extras are defined in [`pyproject.toml`](pyproject.toml).

| Installation | Purpose |
| --- | --- |
| `uv sync --locked` | Python core and CLI |
| `uv sync --locked --extra web` | Core and FastAPI adapter |
| Full command above | Python tests, development tools and web adapter |

Each sync installs exactly the selected extras and removes dependencies that are no longer selected. Restore the full environment before running all development checks. Commands use `uv run --no-sync` to avoid resolving or synchronising it again. After pulling dependency changes, repeat the appropriate `uv sync --locked` command.

To select another supported interpreter, specify it for both installation and execution:

```bash
uv sync --locked --python 3.12 --extra test --extra dev --extra web
uv run --no-sync --python 3.12 python -m pytest -q
```

An existing `.venv` can keep an older patch of its interpreter. To switch patches, use an exact version such as `--python 3.15.2` with the sync command above, keeping the required extras selected. `.python-version` can remain `3.15`.

[`uv.lock`](uv.lock) records resolved dependencies across the supported Python range and platform conditions. `--locked` rejects an out-of-date lock instead of changing it. The lock does not pin Python patch releases or make installed binaries and behaviour identical across platforms. Isolated build dependencies, including the `setuptools>=68` build requirement, are resolved separately. See [uv's locking and syncing rules](https://docs.astral.sh/uv/concepts/projects/sync/).

## Frontend environment

Use Node.js **26 LTS**. [`.node-version`](.node-version) pins **26.15.1** for local development and CI. The frontend's `@types/node` dependency uses the same major version.

Select that runtime in each shell used for frontend commands. With [nvm on macOS or Linux](https://github.com/nvm-sh/nvm#usage), run `nvm install "$(cat .node-version)"` from the repository root to install and select it. nvm does not read `.node-version` automatically. Check that the active version matches `.node-version`, then install the locked frontend dependencies:

```bash
node --version
cd frontend
npm ci
cd ..
```

See the [web-interface guide](docs/web-interface.md#run-locally) for running FastAPI and Vite or serving a production build.

On macOS, official Node.js 26 binaries require [version 13.5 or later](https://github.com/nodejs/node/blob/v26.15.1/BUILDING.md#platform-list); [Playwright browser tests](https://playwright.dev/docs/intro#system-requirements) require macOS 14 or later.

On Linux, official Node.js 26 binaries require the [`libatomic` runtime](https://github.com/nodejs/node/blob/v26.15.1/BUILDING.md#official-binary-platforms-and-toolchains), usually packaged as `libatomic1` on Debian and Ubuntu. The Python core and CLI remain usable without Node.js.

## Python checks

From the repository root, with the complete development environment installed:

```bash
uv pip check --python .venv
uv run --no-sync python -m pytest -q
uv run --no-sync python -m behave
uv run --no-sync python -m ruff check .
uv run --no-sync python -m pyright
```

pytest checks reference behaviour and deliberate observation mismatches, including that rejected commands and command-handling errors leave the reference state unchanged. It also checks repeatability, saved evidence, untrusted JSON and integration through the CLI, HTTP API and subprocess collector. Branch coverage spans the complete `orbirig` package and reports missing lines and branches. There is no minimum coverage threshold.

To inspect the assertions behind the main verification claims, start here:

| Property | Tests to inspect |
| --- | --- |
| Scenario expectations detect deliberately incorrect observations | [Invariant checks](tests/test_verification.py) and [verified records](tests/test_verified_execution.py) |
| Saved checks are recomputed; consistent `FAIL` remains valid | [Record reading](tests/test_verified_execution_deserialisation.py) and [sequence evidence](tests/test_sequence_evidence.py) |
| Continuity uses the provided order, including repeated IDs or times | [Sequence verification](tests/test_sequence_verification.py) |
| Collection errors produce no verified record | [Subprocess collection](tests/test_subprocess_collection.py) |
| HTTP requests preserve evidence text and reject oversized bodies | [Observation verification](tests/test_web_observation_verification.py) and [request limits](tests/test_web_request_body_limit.py) |

Behave describes the 3 supported command scenarios in Given/When/Then steps: the starting mode, command and expected result. Use pytest for detailed negative cases instead of duplicating them in Behave.

Pyright checks the package, tests, Behave steps, examples and scripts against Python 3.12 language and typing rules. CI uses the Node.js version from `.node-version` to run the type checker.

### Optional Allure test reports

Use Allure to inspect the verification evidence behind pytest results and compare
results across local runs. Allure Report 3 uses the project's Node.js toolchain.
Install the pinned report generator separately from the frontend and enable the
Python reporting group when needed.

```bash
uv sync --locked --extra test --extra dev --extra web --group allure
npm ci --prefix scripts/allure
uv run --no-sync python scripts/run_allure.py -- tests/test_simulation_http.py \
  -k 'not test_http_rejects_an_unpaired_surrogate_in_the_run_timestamp'
```

This report covers selected Simulation Lab HTTP tests. The filter excludes two
cases because `allure-pytest` 2.16.2 cannot serialise parametrised tests with
unpaired Unicode surrogates. The complete pytest verification suite, including
those cases, runs with `uv run --no-sync python -m pytest`. To include the
independent C# target on macOS or Linux, check the
[.NET SDK and platform requirements](docs/dotnet-stateful-target.md#prerequisites-and-build)
and set `ORBIRIG_TEST_DOTNET=1` for the pytest run. To run just those tests,
select `tests/test_dotnet_stateful_target.py` with the same setting.

Each launch prints its own directory under `build/allure/`. Replace
`run-XXXXXX` with that directory's name to open the report on localhost.

```bash
npm --prefix scripts/allure run open -- --host 127.0.0.1 ../../build/allure/run-XXXXXX/report
```

In **Results**, choose **Clear filters** if active filters hide the test cases.
In **Payload stuck on**, expand **Collect the simulation and its verification
evidence** and open **Simulation evidence**. The JSON shows the execution
status, verification verdict, requirement outcomes and observations. In **Keep
verification and collection results distinct**, the completed run and both
diagnostics appear directly in the test's attachments.

Allure shows whether pytest's assertions passed. The payload and stale
telemetry cases pass when OrbiRig detects the expected faults. Tags such as
`PWR-004` identify the requirements each case exercises.

To replay a completed run, download **Simulation evidence** and open the JSON
with **Open evidence** in [Simulation Lab](docs/web-interface.md#simulation-lab).

For the independent target round trips, the report attaches **Verified Python
command sequence** or **Verified C# command sequence** once both commands have
returned observations. The sequence is available if a subsequent assertion
fails. To recheck a downloaded sequence, select **Verified execution sequence**
in **Inspect evidence**, choose **Open JSON file**, select the file and choose
**Inspect evidence** as described in the [evidence inspection guide](docs/web-interface.md#inspect-evidence).

To compare successive launches, pass `--previous-run run-XXXXXX` before `--` and
use the same pytest options and environment. A completed report carries up to 20
history entries. Raw results from each launch stay in their own directory. An
HTML report can exist after a failed test run or contain only the results
collected before a reporting error. Check the command's exit status even if
the HTML opens. The runner preserves a non-zero pytest exit status. If pytest
passes and report generation fails, the runner exits with code 2 and prints
the raw results path.

The [Windows report check](.github/workflows/allure.yml) generates an Allure
report for the payload fault case from a checkout path containing spaces. It
runs separately from Checks on pull requests that touch reporting files.

### Distribution checks

Run the distribution check from the repository root.

```bash
uv run --no-sync python scripts/verify_distributions.py
```

The script builds a wheel and source distribution (sdist), checks metadata and required files, then builds another wheel from the sdist. Each wheel is installed without extras or dependencies in its own temporary environment outside the checkout. The checks confirm the installed version and that imports come from the installed package.

The installed-package checks execute a reference scenario with explicit expected results. They also verify observations that pass or deliberately fail the checks and reopen saved evidence. The real installed `orbirig` command is checked for `PASS` and `FAIL` results and the expected JSON content and formatting. Error cases cover malformed input, invalid UTF-8, unsupported scenarios, file errors and a closed output pipe; help is checked too.

The installed core also loads the checksummed Mars Express excerpt, checks selected source records, confirms four recorded eclipses and reopens its investigation evidence. Temporary environments and distributions are removed afterwards.

Python distributions include the core and optional web adapter module; the sdist also includes distribution-check scripts and the independent example targets. The .NET example is included as source and its local README, with no SDK requirement for building or installing the Python distributions. The checker rejects .NET build output and local state in that example directory. Built React assets under `src/orbirig/static` are excluded. CI runs the distribution check after the frontend build so accidentally bundled assets are detected. The complete browser interface requires the [checkout-based frontend build](docs/web-interface.md#serve-a-production-build-locally).

## Frontend checks

From `frontend/`, after `npm ci`:

```bash
npm test
npm run build
```

Vitest and React Testing Library check interface behaviour. The production build first runs TypeScript checks, including the browser tests, startup helpers and Playwright configuration. To run just the type checks, use `npm run typecheck`. Run Playwright separately using the browser test commands.

The `App.*.test.tsx` files group verification, inspection, guidance, examples, completion feedback, request-state and cancellation checks. They all render the real application, sharing [test setup and interaction helpers](frontend/src/test/appTestSupport.tsx). Their [hand-written expected values](frontend/src/test/appFixtures.ts) stay independent of application examples and server responses. [`docLinks.test.ts`](frontend/src/docLinks.test.ts) checks that documentation links in the interface point to existing files and headings. See [browser modules](docs/architecture.md#browser-modules) to locate the corresponding implementation.

The Simulation Lab component tests check that the Lab shows timeouts as collection errors and rejects verdicts that disagree with the reported checks. See [SimulationLab.test.tsx](frontend/src/simulationLab/SimulationLab.test.tsx).

## Browser tests

Playwright exercises the interface in Chromium, Firefox and WebKit against a real FastAPI backend. If the complete development environment is already installed, skip the sync command below. Otherwise, it installs a browser-test environment with only the `web` extra. From the repository root:

```bash
uv sync --locked --extra web
cd frontend
npm ci
npx playwright install chromium firefox webkit
uv run --no-sync npm run test:e2e -- --project=chromium --global-timeout=2700000
uv run --no-sync npm run test:e2e -- --project=firefox --global-timeout=2700000
uv run --no-sync npm run test:e2e -- --project=webkit --global-timeout=2700000
```

On Linux, use `npx playwright install --with-deps chromium firefox webkit` to install system dependencies as well. `uv run --no-sync` finds the project from `frontend/` and puts its Python environment on `PATH`, including for the FastAPI subprocess started by Playwright.

Run the three complete browser suites in sequence. Each command above allows 45 minutes for server startup and tests. Playwright uses one worker and no automatic retries. For shorter local runs, the default timeout is 20 minutes. Use `--project` and `--grep` to select an engine and relevant tests.

CI runs 6 Chromium shards, 8 Firefox shards and 10 WebKit shards. Each shard uses one worker and its own FastAPI and Vite servers. The [Playwright reporter](frontend/e2e/browser-shard.ts) assigns tests in discovery order, cycling through the shards from 1 to the last. This spreads consecutive layout tests across runners.

Tests from one file can run on different runners, even within a `serial` group. Each test must run independently, without relying on shared state or execution order. Group hooks and worker-scoped fixtures can run separately on each participating worker. Reassess sharding before adding setup or teardown projects.

To run WebKit shard 2 of 10 locally from `frontend/`:

```bash
uv run --no-sync npm run test:e2e -- --project=webkit --shard=2/10 --global-timeout=2700000
```

Append `--list` to inspect the selection. Keep the configured reporters because overriding them with `--reporter` restores Playwright's default file-based sharding. Playwright applies project and title filters before assigning tests, so adding `--grep` can change shard membership.

Run shards sequentially on one machine because their servers use the same local ports. A local shard run does not measure GitHub runner availability or the duration of the complete hosted matrix.

### Coverage and limits

Fixtures and expected results are written independently of API responses and `ReferenceSpacecraft`. The tests exercise:

- Accepted commands and expected rejections producing `PASS`, and the same rejected observation producing `FAIL` when the selected scenario expects acceptance.
- Behaviour mismatches showing each check's expected value, actual value and result.
- Malformed JSON and repeated field names producing input errors without verification results.
- The 4 MiB request limit in verification and all 3 inspection types, preservation of inputs and resubmission after reducing data. Verification includes an example whose evidence fits but whose encoded request exceeds the limit.
- Observation inspection without a verification outcome, valid saved `FAIL` records with non-ASCII execution IDs, and rejection of contradictory saved outcomes in records and sequences.
- A sequence with a failed continuity check even though every record passes. The input order differs from sorting by timestamp or execution ID.
- Downloading and reopening verification and inspection evidence. Inspection tests compare the downloaded bytes with the submitted document, including whole sequences while the view is filtered or paginated.
- Running each bundled eclipse profile against FastAPI, reviewing a failed requirement, retaining the run across workflow changes and using the Lab with enlarged text at 320 pixels. See [Simulation Lab browser tests](frontend/e2e/simulation-lab.spec.ts).

<details>
<summary>Keyboard, cancellation and request-text checks</summary>

- Contextual help closing with Escape while hovered, retaining focus and reopening deliberately; selected controls also use emulated touch.
- Focus and completion announcements after verification or inspection, including repeated submissions, valid saved `FAIL` evidence, input errors and delayed responses after moving to another control, switching between verification and inspection or opening help.
- Cancellation aborting the browser request, preserving inputs and the selected evidence type, restoring focus and allowing a new submission. Held Enter presses must not activate a newly focused request button. Component tests also check late responses and JSON parsing after cancellation, independent verification and inspection requests and aborting pending requests when the application unmounts.
- Confirmation before replacing edited inputs with examples, cancellation preserving inputs, and keyboard navigation of browser and CLI guidance at narrow widths and with enlarged text.

For JSON typed or pasted into the editor, tests compare the submitted evidence text with the textarea value. Duplicate-key inputs cover LF and CRLF endings and allow browsers to normalise line endings in the textarea. For files opened in the browser, tests check that submission preserves the original line endings until the user edits the text.

</details>

The projects use Playwright browser builds and desktop profiles. Mobile emulation runs in Chromium and WebKit; corresponding Firefox cases are skipped because Playwright does not support mobile emulation there. These checks do not establish compatibility with installed Chrome, Edge, Firefox or Safari applications, physical touch devices or iOS Safari. The suite uses Vite's development server and does not test the deployed site or production bundle.

### Test servers and diagnostics

The runner starts FastAPI at `127.0.0.1:18000` and Vite at `127.0.0.1:15173`, waits for HTTP readiness and stops both after the run, including failed runs. Both ports must be free. A preflight TCP check gives each port a one-second deadline and detects occupied ports even when the process does not answer HTTP. Vite's `e2e` mode forwards `/api` to the test backend and stops if its assigned port is busy. Ordinary development uses backend port `8000`.

On macOS and Linux, `SIGTERM` sent to Playwright uses the same teardown as `SIGINT`. Vitest checks runner shutdown using temporary Node.js servers without Python or installed browsers.

To check repeatability, run each engine three times, allowing 60 minutes for the selected suite. From `frontend/`, use:

```bash
uv run --no-sync npm run test:e2e -- --project=chromium --repeat-each=3 --global-timeout=3600000
```

Repeat the command with `--project=firefox` and `--project=webkit`, adjusting the timeout if needed.

The HTML report is saved in `frontend/playwright-report/`. Failed tests retain traces, screenshots and videos in `frontend/test-results/`. From `frontend/`, open the report with `npx playwright show-report`.

## GitHub CI

The [Checks workflow](.github/workflows/ci.yml) selects this matrix:

| Trigger | Python versions and operating systems | .NET interoperability | Total jobs |
| --- | --- | --- | --- |
| Ordinary pull request | Python 3.12–3.15 on Ubuntu, Python 3.12 on Windows, Python 3.12 and 3.15 on macOS when selected | Ubuntu | 8–9 without browser tests, 32–33 with browser tests |
| Pull request from `release/*` | Python 3.12–3.15 on Ubuntu and Windows, Python 3.12 and 3.15 on macOS | Ubuntu and macOS | 37 |
| Manual `workflow_dispatch` | Python 3.12–3.15 on Ubuntu and Windows, Python 3.12 and 3.15 on macOS | Ubuntu and macOS | 37 |
| Push to `main` | Python 3.12–3.15 on Ubuntu | Ubuntu | 31 |

For ordinary pull requests, the scope check compares the merged changes with the base commit. It omits macOS when changes are limited to `frontend/`, documentation Markdown and images, the root README, contribution or security guides, the Checks and Browser shard workflows, or `scripts/allure/package.json` and `scripts/allure/package-lock.json`. The dedicated Windows Allure job checks locked npm installation and report generation for Allure dependency updates. Other changes select the macOS Python compatibility job. Release pull requests and manual runs always select it. This job checks the lowest and highest supported Python versions in separate locked environments on one runner. The Python 3.15 check runs even if the Python 3.12 check fails, and both must pass.

Totals include the scope job, up to 24 Ubuntu browser jobs, the .NET interoperability jobs shown above and the final `CI passed` job. The scope job has a 5-minute timeout, the macOS Python compatibility job 20 minutes, other Python and .NET jobs 10 minutes, browser jobs 60 minutes and `CI passed` 1 minute. Playwright allows 45 minutes per shard in CI and 20 minutes for all 3 engines in a local run. Individual test and assertion timeouts are unchanged.

Python setup uses `check-latest: true` to select the latest available patch in each chosen series. A newer patch is downloaded when the runner's cached version is older.

Python test and browser jobs use uv 0.13.17 to install dependencies with `uv sync --locked --no-editable`. The interpreter path comes from `actions/setup-python` and takes precedence over the local `.python-version`. The `Python 3.12` job selects `test`, `dev` and `web`. Compatibility jobs select `test` and `web`, and browser jobs select only `web`. Subsequent commands use `uv run --no-sync`.

Every Python test job checks dependency consistency and package imports, then runs the complete pytest suite and Behave scenarios. Compatibility jobs use `--no-cov` to avoid duplicate coverage reports. These jobs skip the optional .NET tests without requiring an SDK.

The Ubuntu `Python 3.12` job also runs Ruff, Pyright and branch coverage. It type-checks, tests and builds the frontend, checks isolated distributions and verifies that FastAPI serves the built page and favicon.

Each browser shard installs Python 3.12, the Node.js version from `.node-version` and the selected browser with system dependencies. Playwright rejects an empty shard during discovery, before running any tests. The Python 3.12 job type-checks the frontend and browser tests. Chromium uses the headless shell. If a shard fails, the others keep running. Open the failed shard in the workflow run and download `<browser>-<index>-of-<total>-failure-diagnostics-attempt-<attempt>` for its available reports, traces, screenshots and videos. The attempt number starts at 1 and increases on each rerun. Artifacts are retained for 7 days.

Release pull requests, manual runs and pushes to `main` always run all 3 engines. For ordinary pull requests, the scope check skips them when changes are confined to Markdown documentation, documentation images, Dependabot configuration, the Allure workflow and its report tooling, or the independent compatibility and .NET jobs in the Checks workflow. Changes to the [reusable Browser shard workflow](.github/workflows/browser-shard.yml), other browser or shared workflow configuration, application code, web dependencies, documentation examples and other paths select all 3 engines.

If the Checks workflow changes, the scope check uses the runner's `yq` to compare its base and merged YAML after excluding the independent jobs. An unsuccessful comparison selects the browser matrix.

Each .NET interoperability job installs Python 3.12, the .NET 10 SDK and the `test` extra. It runs the [real-target interoperability tests](tests/test_dotnet_stateful_target.py) with `ORBIRIG_TEST_DOTNET=1`. A missing SDK or a failed build fails the job. Only the tests that require macOS immutable file flags may skip on Ubuntu. macOS requires the full suite to pass. See the [.NET guide](docs/dotnet-stateful-target.md#automated-checks) for the local command and supported environments.

`CI passed` waits for check selection, the Python 3.12 job, the compatibility matrix, the macOS Python compatibility job, .NET interoperability and all 24 browser shard jobs. Each shard calls the same reusable workflow. When browser tests are selected, the gate requires a successful result from each shard and fails if a result is missing, failed, cancelled or skipped. When the scope check intentionally omits browser tests, all 24 shard jobs must be skipped. Pushes to `main` also require all 4 Ubuntu Python versions and .NET interoperability.

The Ubuntu `Python 3.12` job checks the shard declarations, direct dependencies and result mappings even when browser tests are omitted. When changing shard counts, update `SHARDS` in [the checker](scripts/check_browser_shards.py) and the [Checks workflow](.github/workflows/ci.yml) together. With the runner's `yq` on your path, run `python scripts/check_browser_shards.py` from the repository root.

A newly queued first attempt for a pull request cancels the running or pending first attempt for that same pull request. Reruns, pushes and manual runs each use a separate group for their run and attempt. A rerun of an older revision can therefore finish without displacing checks for a newer revision. Hosted timings depend on runner availability and shard balance: local selection counts and checks do not establish hosted wall-clock time or total runner minutes.

The [Protect main ruleset](https://github.com/NikolayAir/OrbiRig/rules/20544719) requires pull requests. GitHub lists required checks in the live rules. Before merging, confirm that `CI passed` succeeded for the reviewed commit. The `macos-latest` runner does not establish compatibility with older macOS versions.

## Changing behaviour or dependencies

Keep scenario expectations explicit and independent of the reference test double. Check deliberate mismatches as well as passing examples. Preserve the [distinction between completed verification `FAIL`, invalid evidence and collection errors](docs/verification.md). Keep [sequence records](docs/evidence-formats.md#verified-sequence-evidence) in the order the caller provides.

Select tests for changed responsibilities and risks, starting with focused checks and broadening when needed. Run frontend tests for interface changes and real browser-to-Python tests when changes affect communication between the browser and Python API. Test installed entry points for packaging or CLI changes.

Update `pyproject.toml` and/or `uv.lock` deliberately. For a targeted update within declared constraints, run `uv lock --upgrade-package <package>`, review the diff, sync and rerun relevant checks.

Dependabot checks `uv`, `npm` and GitHub Actions monthly. Each update entry allows up to 2 open version-update PRs. Security updates have a separate limit. For npm, `/frontend` and `/scripts/allure` have their own entries in the [Dependabot configuration](.github/dependabot.yml).

Update the relevant guide when a public command, user interaction, JSON format or validation rule changes. Keep the README focused on the purpose, first use and links to those details. Before proposing a change, review the diff and run `git diff --check`; describe the behaviour and checks actually run.
