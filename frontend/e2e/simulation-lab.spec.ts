import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";

import { expect, test, type Locator, type Page } from "@playwright/test";

import { chooseTheme, themeControl } from "./appearance-support";
import { plotPaintContrast, systemCanvas, visibleTextContrast } from "./contrast-support";
import { holdNextFileRead } from "./file-read-support";
import { visualViewportBounds, wordsSplitAcrossLines } from "./text-layout-support";

const RUN_PATH = "/api/simulation/eps/run";
const OPEN_PATH = "/api/simulation/eps/inspect";

// Most cases below inspect Binary eclipse records and their 40:00 SAFE entry.
async function openLab(page: Page, scenario: "binary" | "initial" = "binary") {
  await page.goto("/");
  await page.getByRole("button", { name: "Show Simulation Lab" }).click();
  const lab = page.getByRole("region", { name: "Simulation Lab" });
  if (scenario === "binary") await lab.getByRole("combobox", { name: "Scenario", exact: true }).selectOption("eps_eclipse");
  return lab;
}

function withEditedDeliveries(evidence: Buffer, edits: Record<number, {
  copyFrom?: number;
  base_load_w?: number;
  battery_energy_j?: number;
  payload_power_w?: number;
  solar_power_w?: number;
}>) {
  // Python recomputes the checks for the edited observations before the browser opens the evidence.
  return execFileSync("python", ["-c", `
from dataclasses import replace
from json import load
from sys import stdin, stdout
from orbirig.simulation.evidence import deserialize_simulation_run, serialize_simulation_run

case = load(stdin)
original = deserialize_simulation_run(case["evidence"].encode("utf-8"))
by_time = {sample.t_s: sample for sample in original.samples}
samples = []
for sample in original.samples:
    edit = case["edits"].get(str(sample.t_s), {})
    source = by_time[edit.pop("copyFrom", sample.t_s)]
    samples.append(replace(source, t_s=sample.t_s, **edit))
stdout.buffer.write(serialize_simulation_run(replace(original, samples=tuple(samples))).encode("utf-8"))
`], { cwd: "../src", input: JSON.stringify({ evidence: evidence.toString("utf8"), edits }) });
}

test("distinguishes out-of-range stored energy and preserves exact power readings in rechecked evidence", async ({ page }) => {
  const lab = await openLab(page);
  const original = page.waitForResponse(reply => new URL(reply.url()).pathname === RUN_PATH);
  await lab.getByRole("button", { name: "Run simulation" }).click();
  await expect(lab.getByRole("link", { name: "Verification PASS" })).toBeVisible();
  const max = Number.MAX_SAFE_INTEGER;
  const evidence = withEditedDeliveries(await (await original).body(), {
    600: { battery_energy_j: -1 }, 660: { battery_energy_j: 360_001 },
    720: { battery_energy_j: 0 }, 780: { battery_energy_j: 360_000 },
    840: { battery_energy_j: -max, solar_power_w: max, base_load_w: -max, payload_power_w: -max },
    900: { battery_energy_j: max, solar_power_w: -max, base_load_w: max, payload_power_w: max },
  });
  await lab.getByLabel("Run evidence file", { exact: true }).setInputFiles({
    name: "out-of-range-energy.json", mimeType: "application/json", buffer: evidence,
  });
  await expect(lab.getByRole("heading", { name: "Reopened run" })).toBeVisible();
  await expect(lab.getByRole("button", { name: /PWR-001.*FAIL/ })).toBeVisible();
  const slider = lab.getByRole("slider", { name: "Simulation time" });
  const battery = lab.locator(".lab-metrics > div").filter({ has: page.locator("dt").filter({ hasText: /^Battery energy$/ }) });
  const replay = lab.getByRole("figure", { name: "Eclipse replay" });
  for (const [time, exact, detail] of [["600", "-1 J", "Below zero energy"], ["660", "360,001 J", "Above battery capacity"]]) {
    await slider.fill(time);
    await expect(replay.getByText(`Battery ${exact}`, { exact: true })).toBeVisible();
    await expect(battery).toContainText(exact);
    await expect(battery.getByText(detail, { exact: true })).toBeVisible();
    await expect(battery.getByText(/% of capacity/)).toHaveCount(0);
    await expect(battery.locator("svg rect")).toHaveCount(0);
    await expect(battery.locator('svg path[d="M8 12h6"]')).toHaveCount(1);
    await expect(lab.getByRole("link", { name: "Verification FAIL" })).toBeVisible();
  }
  for (const [time, reading] of [["720", "0.0 Wh"], ["780", "100.0 Wh"]]) {
    await slider.fill(time);
    await expect(replay.getByText(`Battery ${reading}`, { exact: true })).toBeVisible();
    await expect(battery.locator(".lab-metric-value")).toHaveText(reading);
  }

  // Net power can exceed the exact integer range of an individual reading.
  // At high zoom, the formatted values can wrap between thousands groups.
  await page.setViewportSize({ width: 320, height: 900 });
  await page.getByRole("combobox", { name: "Text size" }).selectOption("large");
  await page.evaluate(() => {
    document.documentElement.style.fontSize = "calc(200% * var(--text-scale))";
  });
  for (const [time, readings] of [
    ["840", ["Battery -9,007,199,254,740,991 J", "Solar 9,007,199,254,740,991 W",
      "Payload Reported −9,007,199,254,740,991 W", "Net +27,021,597,764,222,973 W"]],
    ["900", ["Battery 9,007,199,254,740,991 J", "Solar -9,007,199,254,740,991 W",
      "Payload On (9,007,199,254,740,991 W)", "Net −27,021,597,764,222,973 W"]],
  ] as const) {
    await slider.fill(time);
    for (const exact of readings) {
      const reading = replay.getByText(exact, { exact: true });
      await expect(reading).toBeVisible();
      expect(await reading.evaluateAll(wordsSplitAcrossLines)).toEqual([]);
      const bounds = await reading.evaluate(visualViewportBounds);
      expect(bounds.left).toBeGreaterThanOrEqual(0);
      expect(bounds.right).toBeGreaterThanOrEqual(0);
    }
    expect(await replay.evaluate(card => card.scrollWidth <= card.clientWidth)).toBe(true);
  }
});

test("distinguishes a one-joule excess at SAFE entry in both checks' supporting records", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 900 });
  const lab = await openLab(page);
  await page.getByRole("combobox", { name: "Text size" }).selectOption("large");
  await page.evaluate(() => {
    document.documentElement.style.fontSize = "calc(200% * var(--text-scale))";
  });
  const replay = lab.getByRole("figure", { name: "Eclipse replay" });
  const original = page.waitForResponse(reply => new URL(reply.url()).pathname === RUN_PATH);
  await lab.getByRole("button", { name: "Run simulation" }).click();
  await lab.getByRole("button", { name: /PWR-002.*PASS/ }).click();
  const records = lab.getByRole("list", { name: "Supporting telemetry records" });
  await expect(records).toContainText("SAFE · 108,000 J");
  await expect(replay).toContainText("Battery 30.0 Wh");

  // Both readings round to 30.0 Wh, but 108,001 J is above the SAFE threshold.
  const evidence = withEditedDeliveries(await (await original).body(), { 2400: { battery_energy_j: 108_001 } });
  await lab.getByLabel("Run evidence file").setInputFiles({
    name: "early-safe.json", mimeType: "application/json", buffer: evidence,
  });
  await expect(lab.getByRole("heading", { name: "Reopened run" })).toBeVisible();
  for (const check of [/PWR-001.*FAIL/, /PWR-002.*FAIL/]) {
    await lab.getByRole("button", { name: check }).click();
    await expect(records.getByRole("listitem")).toHaveCount(2);
    await expect(records.getByRole("listitem")).toContainText(["NOMINAL · 109,800 J", "SAFE · 108,001 J"]);
    expect(await records.evaluateAll(wordsSplitAcrossLines)).toEqual([]);
    expect(await records.evaluate(list => list.scrollWidth <= list.clientWidth)).toBe(true);
    await expect(replay).toContainText("39:00 / 60:00");
    await records.getByRole("button", { name: "Go to 40:00 (2,400 s)" }).click();
    await expect(lab.getByRole("slider", { name: "Simulation time" })).toHaveValue("2400");
    await expect(replay).toContainText("40:00 / 60:00");
    await expect(replay).toContainText("Battery 30.0 Wh");
    await expect(lab.locator(".lab-metrics")).toContainText("108,001 J");
  }
});

test("follows supporting readings, compares fault runs and reopens exported evidence", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const lab = await openLab(page);
  const timings = lab.getByRole("slider", { name: "Simulation time" });
  const run = lab.getByRole("button", { name: "Run simulation" });
  const profile = lab.getByLabel("Fault profile");
  const actions = lab.getByRole("group", { name: "Run evidence" });
  await expect(actions.getByRole("button")).toHaveText(["Open evidence"]);
  let executions = 0;
  page.on("request", request => {
    if (new URL(request.url()).pathname === RUN_PATH && request.method() === "POST") executions++;
  });
  // Saved evidence can be opened before the first run; there is nothing to export yet.
  await expect(lab.getByRole("group", { name: "Run evidence" }).getByRole("button"))
    .toHaveText(["Open evidence"]);

  await run.click();
  await expect(lab.getByRole("link", { name: "Verification PASS" })).toBeVisible();
  await expect(lab.getByLabel("Displayed run")).toContainText("Requirements v2");
  await expect(lab.getByRole("heading", { name: "Battery energy (Wh)" })).toBeVisible();
  // Running the same deterministic profile again would only repeat the result.
  await expect(run).toHaveAttribute("aria-disabled", "true");
  await expect(run).toHaveCSS("cursor", "not-allowed");
  await expect(run).toHaveAccessibleDescription(
    "Repeating this run produces identical telemetry. Change the scenario or fault profile to run again.",
  );
  // Playwright waits for aria-disabled controls to become enabled, so force the attempted repeat.
  await run.click({ force: true });
  await run.press("Enter");
  await expect(run).toBeFocused();
  const summary = lab.locator(".lab-metrics");
  await expect(summary).toContainText("36.7 Wh");
  await expect(summary).toContainText("132,000 J · 36.7% of capacity");
  await expect(summary.getByText("Power surplus", { exact: true })).toBeVisible();
  await lab.getByText("Scenario parameters").click();
  await expect(lab.getByRole("heading", { name: "Telemetry age at delivery (s)" })).toHaveCount(0);
  await expect(lab.locator(".lab-parameter-list").getByText("60 min", { exact: true })).toBeVisible();
  await expect(lab.getByText("Base 18 W and payload 12 W", { exact: true })).toBeVisible();
  await expect(lab.getByText(/In a no-fault run, entering SAFE sheds the 12\sW payload and 8\sW of base load/)).toBeVisible();
  await lab.getByText("Scenario parameters").click();

  // With the payload off, total load follows the upper edge of the base-load fill.
  await chooseTheme(page, "day");
  await lab.getByRole("button", { name: /PWR-001.*PASS/ }).click();
  await expect(lab.getByRole("group", { name: "PWR-001 evidence" })).toContainText(
    "The energy balance requires fresh readings at both ends of each reporting interval.",
  );
  await timings.fill("3000");
  const power = lab.getByRole("figure", { name: "Generated and consumed power (W)" });
  const eclipse = ".lab-eclipse-band";
  const supporting = '.lab-evidence-band[data-evidence-time="3000"]';
  const baseLoad = '.lab-series-area[data-series="base"]';
  const contrast = await power.evaluate(plotPaintContrast, {
    surface: ".lab-plot",
    backdrops: {
      inSunlight: [supporting, baseLoad],
      inEclipse: [eclipse, supporting, baseLoad],
    },
    strokes: ['.lab-series-line[data-series="load"]'],
  });
  expect(contrast.paints[0].ratios.inSunlight).toBeGreaterThanOrEqual(3);
  expect(contrast.paints[0].ratios.inEclipse).toBeGreaterThanOrEqual(3);

  await profile.selectOption("payload_stuck_on");
  await expect(run).toHaveAttribute("aria-disabled", "false");
  await run.click();
  await expect(lab.getByRole("link", { name: "Verification FAIL" })).toBeVisible();
  await lab.getByRole("button", { name: /PWR-001.*PASS/ }).click();
  const balance = lab.getByRole("group", { name: "PWR-001 evidence" });
  await expect(balance).toContainText("All measured powers and energies agree with the scenario and interval balance.");
  await expect(balance).toContainText(
    "It uses the measured payload power in SAFE. PWR-004 checks that the payload draws 0 W in SAFE.",
  );
  const shutdown = lab.getByRole("button", { name: /PWR-004.*FAIL/ });
  await shutdown.click();
  await expect(lab.getByText("Payload consumed 12 W in SAFE at 2400 s.")).toBeVisible();
  await expect(timings).toHaveValue("2400");
  await expect(summary).toContainText("Base 10 W + payload 12 W");
  await expect(summary).toContainText("Baseline 10 W (payload 0 W) Δ +12 W");
  await expect(summary.getByText("Power deficit", { exact: true })).toBeVisible();
  const compare = actions.getByRole("checkbox", { name: "Compare with baseline" });
  const baselineLine = lab.getByRole("img", { name: /Battery energy in Wh/ }).locator('path[data-series="baseline"]');
  await expect(compare).toBeChecked();
  const baselineNote = lab.getByText(/^Baseline: No fault/);
  await expect(baselineNote).toContainText("· this session.");
  await expect(baselineNote).toContainText("Differences require fresh readings from both runs at the selected time.");
  expect(await baselineNote.evaluate(note =>
    note.getBoundingClientRect().height <= parseFloat(getComputedStyle(note).lineHeight) + 1,
  )).toBe(true);
  await expect(baselineLine).toBeVisible();
  await expect(lab.locator(".lab-baseline-note .lab-annotation-icon")).toBeVisible();
  await expect(lab.locator('.lab-chart .lab-legend-line[data-series="baseline"]')).toHaveCSS("border-block-start-style", "dashed");
  await compare.click();
  await expect(compare).not.toBeChecked();
  await expect(summary).not.toContainText("Baseline");
  await expect(baselineLine).toHaveCount(0);
  await compare.press("Space");
  await expect(compare).toBeChecked();
  await expect(timings).toHaveValue("2400");
  await expect(summary).toContainText("Baseline 30.0 Wh, no difference");
  await expect(baselineLine).toBeVisible();

  // The open, export and compare actions share one row on a wide screen.
  const bounds = await actions.locator("button, .lab-compare-toggle").evaluateAll(elements =>
    elements.map(element => element.getBoundingClientRect().toJSON()));
  expect(bounds).toHaveLength(3);
  expect(Math.max(...bounds.map(box => box.top))).toBeLessThan(Math.min(...bounds.map(box => box.bottom)));

  await profile.selectOption("stale_telemetry");
  await expect(lab.getByText(/to update the result\./)).toHaveText(
    "Showing Payload stuck on. Run Stale telemetry to update the result.",
  );
  await expect(lab.getByLabel("Displayed run")).toContainText("Payload stuck on");
  const staleResponse = page.waitForResponse(response => new URL(response.url()).pathname === RUN_PATH);
  await run.click();
  const response = await staleResponse;
  expect(response.status()).toBe(200);
  await lab.getByRole("button", { name: /PWR-001.*UNAVAILABLE/ }).click();
  await expect(timings).toHaveValue("2460");
  await expect(lab.locator(".lab-held-note")).toContainText("Report and baseline at 41:00");
  await expect(lab.getByRole("group", { name: "PWR-001 evidence" })).toContainText(
    "Under the recorded rules, these readings neither confirm nor rule out a violation.",
  );
  await expect(lab.getByText(/^Operating mode \(observed\)/)).toHaveText(
    "Operating mode (observed): NOMINAL 00:00–40:00, SAFE 40:00–41:00, Not observed 41:00–44:00, SAFE 44:00–60:00.",
  );
  const ageBars = lab.locator(".lab-series-bar");
  await expect(ageBars).toHaveCount(3);
  await expect(lab.locator('.lab-series-bar[data-over-limit="true"]')).toHaveCount(2);
  const ageKey = lab.getByRole("list", { name: "Telemetry age at delivery series" });
  await expect(ageKey.getByRole("listitem")).toHaveText(["Within the limit", "Above the limit", "60 s limit"]);
  // The next fresh reading is at 44:00, but the power interval still ends at 41:00.
  await timings.press("ArrowLeft");
  await expect(lab.getByText("Measured and reported at 40:00. Net power applies until 41:00.")).toBeVisible();
  await timings.press("ArrowRight");
  await expect(timings).toBeFocused();
  const clearance = await timings.evaluate(slider => {
    const style = getComputedStyle(slider);
    const edge = parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset);
    const bounds = slider.getBoundingClientRect();
    return Math.min(
      bounds.top - slider.previousElementSibling!.getBoundingClientRect().bottom,
      slider.nextElementSibling!.getBoundingClientRect().top - bounds.bottom,
    ) - edge;
  });
  expect(clearance).toBeGreaterThan(0);
  await lab.getByText(/^Telemetry samples/).click();
  await expect(lab.getByText("Telemetry samples (61 records, 3 stale)")).toBeVisible();
  await lab.getByRole("button", { name: "Show 43:00 in the plots" }).click();
  await expect(timings).toHaveValue("2580");
  await expect(lab.locator('tr[aria-current="true"]')).toContainText("Stale, over age limit");
  await lab.getByText(/^Telemetry samples/).click();
  await lab.getByRole("button", { name: /PWR-003.*FAIL/ }).click();
  await expect(timings).toHaveValue("2520");
  await expect(lab.getByText("Age 120 s, above the 60 s limit")).toBeVisible();
  await expect(lab.getByText("Baseline 29.7 Wh, difference unavailable", { exact: true })).toBeVisible();
  const freshness = lab.getByRole("group", { name: "PWR-003 evidence" });
  await expect(freshness).toContainText("Every delivery has a measurement age of 60 s or less.");
  await expect(freshness).toContainText("The maximum telemetry age was 180 s.");
  await expect(lab.locator('.lab-telemetry-table tr[data-evidence="true"]')).toHaveCount(2);
  await freshness.getByRole("button", { name: "Go to 43:00 (2,580 s)" }).click();
  await expect(timings).toBeFocused();
  await expect(timings).toHaveValue("2580");
  await expect(freshness).toContainText(
    "Selecting this check highlights its supporting records and moves replay to the earliest report time (42:00).",
  );
  await expect(lab.getByText("Age 180 s, above the 60 s limit")).toBeVisible();
  await expect(lab.getByText("Baseline 29.5 Wh, difference unavailable", { exact: true })).toBeVisible();
  await expect(lab.getByLabel("Stale telemetry measured at 40:00, delivered at 43:00")).toBeVisible();

  const actionButtons = actions.getByRole("button");
  await expect(actionButtons).toHaveText(["Open evidence", "Export evidence"]);
  const [openBox, exportBox] = await actionButtons.evaluateAll(buttons =>
    buttons.map(button => button.getBoundingClientRect().toJSON()));
  expect(openBox.right).toBeLessThanOrEqual(exportBox.left);
  expect(openBox.top).toBeCloseTo(exportBox.top, 0);

  const downloadPending = page.waitForEvent("download");
  await actions.getByRole("button", { name: "Export evidence" }).click();
  const download = await downloadPending;
  const staleRun = JSON.parse(await response.text());
  expect(download.suggestedFilename()).toBe(`orbirig-simulation-run-stale-telemetry-${staleRun.run_id.slice(0, 8)}.json`);
  const file = await download.path();
  const saved = await readFile(file);
  expect(saved.toString("utf-8")).toBe(await response.text());

  await page.getByRole("button", { name: "Show Inspect evidence" }).click();
  await expect(page.getByRole("button", { name: "Inspect evidence", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Show Verify observation" }).click();
  await expect(page.getByRole("button", { name: "Verify observation", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Show Simulation Lab" }).click();
  await expect(lab.getByRole("button", { name: /PWR-003.*FAIL/ })).toBeVisible();
  await expect(timings).toHaveValue("2580");
  await expect(lab.getByText("Baseline 29.5 Wh, difference unavailable", { exact: true })).toBeVisible();

  const checked = page.waitForResponse(reply => new URL(reply.url()).pathname === OPEN_PATH);
  const fileField = lab.getByLabel("Run evidence file");
  await fileField.setInputFiles(file);
  expect((await checked).status()).toBe(200);
  await expect(lab.getByRole("heading", { name: "Reopened run" })).toBeFocused();
  await expect(lab.getByRole("link", { name: "Verification FAIL" })).toBeVisible();
  const identity = lab.getByLabel("Displayed run");
  await expect(identity).toContainText("Stale telemetry");
  await expect(identity.locator(".lab-run-reference")).toHaveText(`Run ${staleRun.run_id.slice(0, 8)}`);
  await expect(identity.locator(".lab-run-reference")).toHaveCSS("display", "block");
  await expect(identity).toContainText("Opened from a file and rechecked");
  await expect(identity).toContainText("Completed · 61 telemetry records");
  await lab.getByRole("button", { name: "Play replay" }).click();
  await expect(timings).not.toHaveValue("3600");
  await expect(timings).not.toHaveValue("0");
  await lab.getByRole("button", { name: "Pause replay" }).click();

  const edited = JSON.parse(saved.toString("utf-8"));
  edited.verdict = "PASS";
  await fileField.setInputFiles({
    name: "edited.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(edited)),
  });
  await expect(lab.getByRole("alert")).toHaveText(
    "The server could not validate this run evidence. Choose a JSON file containing a valid OrbiRig simulation run.",
  );
  await expect(lab.getByRole("link", { name: "Verification FAIL" })).toBeVisible();
  expect(executions).toBe(3);
});

test("replaces old run feedback when the browser rejects a file", async ({ page }) => {
  await page.setViewportSize({ width: 393, height: 640 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  const lab = await openLab(page);
  const status = lab.getByRole("status");
  const open = lab.getByRole("button", { name: "Open evidence", exact: true });
  const alert = lab.getByRole("alert");
  let inspections = 0;
  page.on("request", request => { if (request.url().endsWith(OPEN_PATH)) inspections += 1; });

  async function choose(buffer: Buffer) {
    await open.scrollIntoViewIfNeeded();
    const chooser = page.waitForEvent("filechooser");
    await open.press("Enter");
    await (await chooser).setFiles({ name: "run.json", mimeType: "application/json", buffer });
  }

  await choose(Buffer.alloc(128 * 1024 + 1, 32));
  await expect(alert).toContainText("exceeds 128 KiB");
  const submit = lab.getByRole("button", { name: "Run simulation" });
  const primary = (await submit.boundingBox())!;
  const secondary = (await open.boundingBox())!;
  expect(secondary.x).toBeGreaterThan(primary.x + primary.width);
  expect(secondary.y).toBeLessThan(primary.y + primary.height);
  expect((await alert.boundingBox())!.y).toBeGreaterThanOrEqual(secondary.y + secondary.height);

  const run = page.waitForResponse("**" + RUN_PATH);
  await submit.click();
  const original = await (await run).body();
  await expect(status).toHaveText("Simulation completed. Verification PASS.");

  await choose(Buffer.alloc(128 * 1024 + 1, 32));
  await expect(alert).toContainText("exceeds 128 KiB");
  await expect(status).toBeEmpty();
  await expect(alert).toContainText("Showing the previous run.");
  await expect(open).toBeFocused();
  await expect(open).toBeInViewport({ ratio: 1 });
  expect(inspections).toBe(0);

  const reading = lab.getByRole("button", { name: "Opening file…", exact: true });
  const finishFirstRead = await holdNextFileRead(page);
  await choose(Buffer.from("{}"));
  await expect(reading).toBeFocused();
  expect(inspections).toBe(0);
  await finishFirstRead();
  await expect(alert).toContainText("The server could not validate this run evidence.");

  const finishRetryRead = await holdNextFileRead(page);
  await choose(Buffer.from([0xc3, 0x28]));
  await expect(reading).toBeFocused();
  await expect(alert).toHaveCount(0);
  await expect(status).toBeEmpty();
  const exportButton = lab.getByRole("button", { name: "Export evidence" });
  await exportButton.focus();
  await expect(exportButton).toBeInViewport({ ratio: 1 });
  const scrollY = await page.evaluate(() => window.scrollY);

  await finishRetryRead();
  await expect(alert.filter({ hasText: "not valid UTF-8" })).toBeVisible();
  await expect(alert).toHaveCount(1);
  await expect(alert).toContainText("The file was not sent for checking.");
  await expect(status).toBeEmpty();
  await expect(exportButton).toBeFocused();
  await expect(exportButton).toBeInViewport({ ratio: 1 });
  expect(await page.evaluate(() => window.scrollY)).toBe(scrollY);
  await expect(lab.getByRole("link", { name: "Verification PASS" })).toBeVisible();
  expect(inspections).toBe(1);

  const downloaded = page.waitForEvent("download");
  await exportButton.press("Enter");
  expect(await readFile(await (await downloaded).path())).toEqual(original);

  const faultRun = await page.request.post(RUN_PATH, {
    data: { scenario_id: "eps_eclipse", fault_profile: "payload_stuck_on" },
  });
  await expect(faultRun).toBeOK();
  await choose(await faultRun.body());
  await expect(status).toHaveText("Run evidence checked. Verification FAIL.");
  await expect(alert).toHaveCount(0);
  await expect(lab.getByRole("heading", { name: "Reopened run" })).toBeFocused();
  await expect(lab.getByLabel("Displayed run")).toContainText("Payload stuck on");
  expect(inspections).toBe(2);
});

async function openComparison(page: Page, fault: "payload_stuck_on" | "stale_telemetry") {
  await page.emulateMedia({ reducedMotion: "reduce" });
  const lab = await openLab(page);
  const run = lab.getByRole("button", { name: "Run simulation" });
  await run.click();
  await expect(lab.getByRole("link", { name: "Verification PASS" })).toBeVisible();
  await lab.getByLabel("Fault profile").selectOption(fault);
  await run.click();
  await expect(lab.getByRole("link", { name: "Verification FAIL" })).toBeVisible();
  return {
    lab,
    toggle: lab.getByRole("checkbox", { name: "Compare with baseline" }),
    control: lab.locator(".lab-compare-toggle"),
    time: lab.getByRole("slider", { name: "Simulation time" }),
    value: lab.locator(".lab-metric-baseline").first(),
  };
}

test("distinguishes illumination, overlays and scientific plot markings in both themes", async ({ page }) => {
  const { lab, toggle, time } = await openComparison(page, "stale_telemetry");
  await toggle.check();
  await lab.getByRole("button", { name: /PWR-003.*FAIL/ }).click();
  const plots = lab.locator(".lab-plots");
  const strokes = [".lab-plot .lab-series-line", ".lab-cursor-line", ".lab-mode-line", ".lab-reference-line",
    ".lab-plot .lab-hatch-line"];
  for (const theme of ["day", "night"]) {
    await chooseTheme(page, theme);
    const contrast = await plots.evaluate(plotPaintContrast, {
      surface: ".lab-plot", strokes,
      backdrops: { sunlight: [], eclipse: [".lab-eclipse-band"] },
    });
    expect(contrast.backdropLuminance.sunlight).toBeGreaterThan(contrast.backdropLuminance.eclipse);

    // PWR-003 highlights the stale deliveries at 42:00 and 43:00. Baseline
    // lines, thresholds and the cursor can still cross these highlighted slots.
    const stale = await plots.evaluate(plotPaintContrast, {
      surface: ".lab-plot",
      backdrops: {
        stale: [".lab-eclipse-band", ".lab-held-band"],
        highlightedStale: [".lab-eclipse-band", ".lab-held-band", ".lab-evidence-band"],
      },
      strokes: ['.lab-series-line[data-series="baseline"]', '.lab-series-line[data-series="baseline-load"]',
        ".lab-cursor-line", ".lab-reference-line"],
    });
    const baseLoad = await plots.evaluate(plotPaintContrast, {
      surface: ".lab-plot",
      backdrops: { baseLoadInEclipse: [".lab-eclipse-band", '.lab-series-area[data-series="base"]'] },
      strokes: [".lab-mode-line", ".lab-cursor-line", '.lab-series-line[data-series="baseline-load"]'],
    });
    for (const paint of [...contrast.paints, ...stale.paints, ...baseLoad.paints]) {
      for (const [backdrop, ratio] of Object.entries(paint.ratios)) {
        expect(ratio, `${theme}: ${paint.selector} over ${backdrop}`).toBeGreaterThanOrEqual(3);
      }
    }
    for (const ratio of await plots.locator(".lab-y-ticks, .lab-x-ticks, .lab-x-label, .lab-legend").evaluateAll(visibleTextContrast)) {
      expect(ratio).toBeGreaterThanOrEqual(4.5);
    }
    const sunlight = theme === "day" ? "rgb(255, 253, 248)"
      : await plots.locator(".lab-plot").first().evaluate(element => getComputedStyle(element).backgroundColor);
    await expect(plots.locator('.lab-state-segment[data-state="sunlight"]').first()).toHaveCSS("background-color", sunlight);
  }

  await expect(plots.locator(".lab-mode-line[data-at-cursor]")).toHaveCount(0);
  await time.fill("2400");
  for (const chart of await plots.locator(".lab-plot").all()) {
    const cursor = chart.locator(".lab-cursor-line");
    const mode = chart.locator(".lab-mode-line[data-at-cursor]");
    await expect(mode).toHaveAttribute("x1", (await cursor.getAttribute("x1"))!);
    await expect(mode).toHaveCSS("stroke-dasharray", /^7(?:px)?,?\s+4(?:px)?$/);
    await expect(cursor).toHaveCSS("stroke-dasharray", "none");
    // At the same x position, the wider dashes must extend past the cursor.
    const stroke = (line: Locator) => line.evaluate(node => parseFloat(getComputedStyle(node).strokeWidth));
    expect(await stroke(mode) - await stroke(cursor)).toBeGreaterThanOrEqual(2);
  }

  await page.emulateMedia({ forcedColors: "active", colorScheme: "light" });
  if (await page.evaluate(() => matchMedia("(forced-colors: active)").matches)) {
    for (const [theme, scheme] of [["night", "light"], ["day", "dark"]] as const) {
      await chooseTheme(page, theme);
      await page.emulateMedia({ forcedColors: "active", colorScheme: scheme });
      const canvas = await page.evaluate(systemCanvas);
      const cursor = await plots.locator(".lab-cursor-line").first().evaluate(element => getComputedStyle(element).stroke);
      for (const plot of await plots.locator(".lab-plot").all()) await expect(plot).toHaveCSS("background-color", canvas);
      await expect(plots.locator(".lab-cursor-key")).toHaveCSS("border-block-start-color", cursor);
      await expect(plots.locator(".lab-state-cursor").first()).toHaveCSS("background-color", cursor);
    }
  }
});

test("keeps sunlight symbols and phase labels readable in both themes", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const lab = await openLab(page);
  await lab.getByRole("button", { name: "Run simulation" }).click();
  await expect(lab.getByRole("link", { name: "Verification PASS" })).toBeVisible();
  await lab.getByText("Scenario parameters", { exact: true }).click();
  await lab.getByText(/^Telemetry samples/).click();
  const disc = 'circle[fill="var(--sun-icon-disc)"]';
  const guide = lab.getByRole("button", { name: "Model guidance" });
  const size = page.getByRole("combobox", { name: "Text size" });
  const metrics = lab.locator(".lab-metrics");
  const symbol = metrics.locator("svg").filter({ has: page.locator(disc) });
  const battery = metrics.locator("dt").filter({ hasText: /^Battery energy$/ }).locator("svg");
  for (const palette of ["day", "night"]) {
    await chooseTheme(page, palette);
    if (palette === "day") {
      const dayIcon = themeControl(page).locator("svg");
      for (const [shape, geometry] of [["circle", "r"], ["path", "d"]]) {
        const headerShape = dayIcon.locator(shape);
        const scientificShape = symbol.locator(shape);
        await expect(scientificShape).toHaveAttribute(geometry, (await headerShape.getAttribute(geometry))!);
        await expect(scientificShape).toHaveCSS("stroke-width",
          await headerShape.evaluate(element => getComputedStyle(element).strokeWidth));
      }
    }
    const discFill = palette === "day" ? "rgb(255, 251, 237)" : "rgb(255, 240, 199)";
    for (const selector of [".lab-metrics", ".lab-parameter-list", ".lab-state-timeline", ".lab-telemetry-table"]) {
      await expect(lab.locator(selector).locator(disc)).toHaveCSS("fill", discFill);
    }
    const scales = [];
    for (const preference of ["small", "medium", "large"]) {
      await size.selectOption(preference);
      const { width } = (await symbol.boundingBox())!;
      // A constant scale boost would still pass the proportional sizing check.
      expect(width, `${palette} / ${preference}: Solar generation icon width`)
        .toBeCloseTo((await battery.boundingBox())!.width);
      const rootSize = await page.locator("html").evaluate(root => parseFloat(getComputedStyle(root).fontSize));
      scales.push(width / rootSize);
    }
    for (const scale of scales) expect(scale).toBeCloseTo(scales[0], 2);
    await size.selectOption("medium");
    const paint = await metrics.evaluate(plotPaintContrast, {
      surface: `div:has(${disc})`, backdrops: { card: [], disc: [disc] }, strokes: [disc, `svg:has(${disc}) > path`],
    });
    for (const icon of paint.paints) {
      expect(icon.ratios.card).toBeGreaterThanOrEqual(3);
      if (icon.selector === disc) expect(icon.ratios.disc).toBeGreaterThanOrEqual(3);
    }
    const track = lab.locator('.lab-state-segment[data-state="sunlight"]');
    const plotBackground = palette === "day" ? "rgb(255, 255, 255)" : "rgb(40, 60, 81)";
    await expect(lab.locator(".lab-plot").first()).toHaveCSS("background-color", plotBackground);
    await expect(track.first()).toHaveCSS("background-color", palette === "day" ? "rgb(255, 253, 248)" : plotBackground);
    await expect(track.first()).toHaveCSS("color", palette === "day" ? "rgb(128, 80, 24)" : "rgb(255, 241, 208)");
    const eclipseShade = palette === "day" ? "rgb(229, 228, 237)" : "rgb(18, 22, 36)";
    const eclipseTrack = lab.locator('.lab-state-segment[data-state="eclipse"]');
    await expect(eclipseTrack).toHaveCSS("background-color", eclipseShade);
    await expect(eclipseTrack).toHaveCSS("color", palette === "day" ? "rgb(21, 82, 103)" : "rgb(181, 223, 232)");
    for (const band of await lab.locator(".lab-eclipse-band").all()) await expect(band).toHaveCSS("fill", eclipseShade);
    if (palette === "night") {
      for (const [state, fill] of [["nominal", "rgb(52, 86, 107)"], ["on", "rgb(52, 86, 107)"],
        ["safe", "rgb(52, 61, 80)"], ["off", "rgb(52, 61, 80)"]]) {
        await expect(lab.locator(`.lab-state-segment[data-state="${state}"]`).first()).toHaveCSS("background-color", fill);
      }
    }
    for (const ratio of await lab.locator(".lab-state-segment > span").evaluateAll(visibleTextContrast)) {
      expect(ratio).toBeGreaterThanOrEqual(4.5);
    }
    await guide.click();
    const dialog = page.getByRole("dialog", { name: "Model assumptions and limitations" });
    await expect(dialog.locator(disc)).toHaveCount(2);
    for (const icon of await dialog.locator(disc).all()) await expect(icon).toHaveCSS("fill", discFill);
    await page.keyboard.press("Escape");
  }
  await page.emulateMedia({ forcedColors: "active", colorScheme: "light" });
  if (await page.evaluate(() => matchMedia("(forced-colors: active)").matches)) {
    for (const scheme of ["light", "dark"] as const) {
      await page.emulateMedia({ forcedColors: "active", colorScheme: scheme });
      const canvas = await page.evaluate(systemCanvas);
      const cursor = await lab.locator(".lab-cursor-line").first().evaluate(node => getComputedStyle(node).stroke);
      await expect(lab.locator('.lab-state-segment[data-state="sunlight"]').first()).toHaveCSS("background-color", canvas);
      for (const icon of await lab.locator(disc).all()) {
        await expect(icon).toHaveCSS("fill", canvas);
        await expect(icon).toHaveCSS("stroke", cursor);
      }
      for (const rays of await lab.locator(`svg:has(> ${disc}) > path`).all()) {
        await expect(rays).toHaveCSS("stroke", cursor);
      }
    }
  }
});

test("keeps plotted marks distinct over supporting records in sunlight and eclipse", async ({ page }) => {
  const { lab, toggle, time } = await openComparison(page, "payload_stuck_on");
  await toggle.check();
  await lab.getByRole("button", { name: /PWR-001.*PASS/ }).click();
  await time.fill("3000");
  const energy = lab.getByRole("figure", { name: "Battery energy (Wh)" });
  const power = lab.getByRole("figure", { name: "Generated and consumed power (W)" });
  const supporting = '.lab-evidence-band[data-evidence-time="3000"]';
  const eclipse = ".lab-eclipse-band";
  await expect(energy.locator(supporting)).toHaveCount(1);
  const crossesEclipseExit = await energy.locator(supporting).evaluate((band: SVGRectElement, selector) => {
    const slot = band.getBBox();
    const shadow = band.ownerSVGElement!.querySelector<SVGRectElement>(selector)!.getBBox();
    const exit = shadow.x + shadow.width;
    return slot.x < exit && slot.x + slot.width > exit;
  }, eclipse);
  expect(crossesEclipseExit).toBe(true);

  const baseline = '.lab-series-line[data-series="baseline-load"]';
  const baseLoad = '.lab-series-area[data-series="base"]';
  for (const theme of ["day", "night"]) {
    await chooseTheme(page, theme);
    // The energy chart exposes the supporting-record fill on both sides of
    // eclipse exit. Base load adds another fill in the power chart.
    const energyContrast = await energy.evaluate(plotPaintContrast, {
      surface: ".lab-plot",
      backdrops: { highlightedSunlight: [supporting], highlightedEclipse: [eclipse, supporting] },
      strokes: [".lab-series-line", ".lab-reference-line", ".lab-cursor-line"],
    });
    const powerContrast = await power.evaluate(plotPaintContrast, {
      surface: ".lab-plot",
      backdrops: {
        sunlight: [],
        eclipse: [eclipse],
        baseLoadInSunlight: [baseLoad],
        baseLoadInEclipse: [eclipse, baseLoad],
        highlightedBaseLoadInSunlight: [supporting, baseLoad],
        highlightedBaseLoadInEclipse: [eclipse, supporting, baseLoad],
      },
      strokes: [baseline],
    });
    const luminance = powerContrast.backdropLuminance;
    for (const [phase, filled] of [["sunlight", "baseLoadInSunlight"], ["eclipse", "baseLoadInEclipse"]]) {
      const bare = luminance[phase];
      const withFill = luminance[filled];
      expect((Math.max(bare, withFill) + 0.05) / (Math.min(bare, withFill) + 0.05),
        `${theme}: base load over ${phase}`).toBeGreaterThanOrEqual(1.33);
    }
    if (theme === "day") {
      // Check the unobstructed grid here. Base load is painted over it.
      const { paints } = await power.evaluate(plotPaintContrast, {
        surface: ".lab-plot",
        backdrops: { eclipse: [eclipse] },
        strokes: [".lab-grid-line"],
      });
      for (const paint of paints) expect(paint.ratios.eclipse).toBeGreaterThanOrEqual(1.35);
    }
    for (const paint of [...energyContrast.paints, ...powerContrast.paints]) {
      for (const [backdrop, ratio] of Object.entries(paint.ratios)) {
        const minimum = theme === "night" && backdrop === "highlightedBaseLoadInSunlight" ? 3.2 : 3;
        expect(ratio, `${theme}: ${paint.selector} over ${backdrop}`).toBeGreaterThanOrEqual(minimum);
      }
    }
  }
});

test("distinguishes stale deliveries where supporting records cross the age plot", async ({ page }) => {
  const { lab, time } = await openComparison(page, "stale_telemetry");
  await lab.getByRole("button", { name: /PWR-003.*FAIL/ }).click();
  await time.fill("2520");
  const age = lab.getByRole("figure", { name: "Telemetry age at delivery (s)" });
  const held = ".lab-held-band";
  const evidence = '.lab-evidence-band[data-evidence-time="2520"]';
  const edge = ".lab-held-edge";
  await expect(age.locator(edge)).toHaveCount(3);
  const alignment = await age.locator(".lab-plot").evaluate((plot, { held, evidence, edge }) => {
    const recorded = plot.querySelector<SVGRectElement>(evidence)!;
    const slot = recorded.getBBox();
    const heldBand = [...plot.querySelectorAll<SVGRectElement>(held)].find(band => band.getBBox().x === slot.x)!;
    const cue = [...plot.querySelectorAll<SVGLineElement>(edge)].find(line => line.getBBox().x === slot.x)!;
    const cursor = plot.querySelector<SVGLineElement>(".lab-cursor-line")!;
    const event = plot.querySelector<SVGLineElement>(".lab-mode-line")!;
    const before = (first: Element, second: Element) =>
      Boolean(first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING);
    return {
      heldWidth: heldBand.getBBox().width,
      cueWidth: cue.getBBox().width,
      width: slot.width,
      separation: cursor.x1.baseVal.value - event.x1.baseVal.value,
      centre: cursor.x1.baseVal.value - slot.x,
      layers: before(heldBand, recorded) && before(recorded, cue)
        && before(cue, plot.querySelector(".lab-series-bar")!) && before(cue, cursor),
    };
  }, { held, evidence, edge });
  expect(alignment.heldWidth).toBeCloseTo(alignment.width);
  expect(alignment.cueWidth).toBeCloseTo(alignment.width);
  expect(alignment.centre).toBeCloseTo(alignment.width / 2);
  expect(alignment.separation).toBeGreaterThan(0);
  expect(alignment.layers).toBe(true);
  await expect(age.locator(edge).first()).toHaveCSS("stroke-dasharray", /^3(?:px)?,?\s+2(?:px)?$/);
  await expect(lab.locator(".lab-held-key")).toHaveCSS("border-top-style", "dashed");

  for (const theme of ["day", "night"]) {
    await chooseTheme(page, theme);
    const keyInk = await lab.locator(".lab-held-key").evaluate(key => getComputedStyle(key).borderTopColor);
    await expect(age.locator(edge).first()).toHaveCSS("stroke", keyInk);
    const contrast = await age.evaluate(plotPaintContrast, {
      surface: ".lab-plot",
      backdrops: { highlightedStale: [".lab-eclipse-band", held, evidence] },
      strokes: [edge, ".lab-reference-line", ".lab-cursor-line"],
      fills: ['.lab-series-bar[data-over-limit="true"]'],
    });
    for (const paint of contrast.paints) expect(paint.ratios.highlightedStale).toBeGreaterThanOrEqual(3);
  }
});

test("matches distinct power legend shapes to the plot in forced colours", async ({ page }) => {
  await page.emulateMedia({ forcedColors: "active", colorScheme: "light" });
  test.skip(!await page.evaluate(() => matchMedia("(forced-colors: active)").matches),
    "This browser does not emulate forced colours");
  const { lab, toggle } = await openComparison(page, "payload_stuck_on");
  await toggle.check();
  await lab.getByRole("button", { name: /PWR-004.*FAIL/ }).click();
  const power = lab.getByRole("figure", { name: "Generated and consumed power (W)" });
  const legend = power.getByRole("list", { name: "Generated and consumed power series" });
  await expect(legend.getByRole("listitem")).toHaveText([
    "Base load", "Payload", "Solar generation", "Total load", "Baseline total load",
  ]);

  const baseKeySelector = '.lab-legend-swatch[data-series="base"]';
  const baseKey = legend.locator(baseKeySelector);
  const baseBandSelector = '.lab-series-area[data-series="base"]';
  const baseBand = power.locator(baseBandSelector);
  const payloadBand = power.locator('.lab-series-area[data-series="payload"]');
  const payloadKey = legend.locator('.lab-legend-swatch[data-series="payload"]');
  const hatch = power.locator(".lab-plot pattern");
  for (const [theme, scheme] of [["night", "light"], ["day", "dark"]] as const) {
    await chooseTheme(page, theme);
    await page.emulateMedia({ forcedColors: "active", colorScheme: scheme });
    const canvas = await page.evaluate(systemCanvas);
    for (const { width, enlarged } of [{ width: 1440, enlarged: false }, { width: 320, enlarged: true }]) {
      await test.step(`${scheme} system colours at ${width}px`, async () => {
        await page.setViewportSize({ width, height: 900 });
        await page.getByRole("combobox", { name: "Text size" }).selectOption(enlarged ? "large" : "medium");
        await page.locator("html").evaluate((root, enlarged) => {
          root.style.fontSize = enlarged ? "calc(200% * var(--text-scale))" : "";
        }, enlarged);

        await expect(baseKey).toBeVisible();
        await expect(baseKey).toHaveCSS("background-color", /^rgba\(\d+, \d+, \d+, 0\)$/);
        await expect(baseBand).toHaveCSS("fill", "none");
        await expect(baseBand).toHaveCSS("vector-effect", "non-scaling-stroke");
        const basePaint = await baseBand.evaluate(area => {
          const { stroke, strokeWidth } = getComputedStyle(area);
          return { stroke, width: parseFloat(strokeWidth) };
        });
        expect(basePaint.width).toBeGreaterThan(0);
        await expect(baseKey).toHaveCSS("border-top-color", basePaint.stroke);
        await expect(baseKey.locator(".lab-hatch-line")).toHaveCount(0);
        const payloadSwatch = payloadKey.locator("svg > rect");
        await expect(payloadSwatch).toBeVisible();
        await expect(payloadSwatch).toHaveCSS("fill", /url\(/);
        const keyHatch = payloadKey.locator("pattern");
        await expect(payloadSwatch).toHaveAttribute("fill", `url(#${await keyHatch.getAttribute("id")})`);
        await expect(keyHatch).toHaveAttribute("patternTransform", (await hatch.getAttribute("patternTransform"))!);
        // A definition can remain in the SVG even if the band stops using it.
        const paintedHatch = await payloadBand.evaluate((band: SVGPathElement) => {
          const { width, height } = band.getBBox();
          const pattern = /^url\(["']?[^#]*#([^"')]+)["']?\)$/.exec(getComputedStyle(band).fill)?.[1];
          return { pattern, width, height };
        });
        expect(paintedHatch.pattern, "the rendered Payload band uses the plot hatch")
          .toBe(await hatch.getAttribute("id"));
        expect(paintedHatch.width).toBeGreaterThan(0);
        expect(paintedHatch.height).toBeGreaterThan(0);
        const hatchInk = await hatch.locator("line").evaluate(line => getComputedStyle(line).stroke);
        expect(hatchInk).not.toBe(canvas);
        await expect(keyHatch.locator("line")).toHaveCSS("stroke", hatchInk);

        for (const [series, segments] of [["solar", 2], ["baseline-load", 4]] as const) {
          const key = legend.locator(`[data-series="${series}"] svg`);
          await expect(key).toBeVisible();
          const paint = await key.locator("line").evaluate((line: SVGLineElement) => {
            const { stroke, strokeDasharray, strokeWidth } = getComputedStyle(line);
            const matrix = line.getScreenCTM()!;
            return {
              stroke,
              strokeDasharray,
              width: parseFloat(strokeWidth),
              length: line.getTotalLength() * Math.hypot(matrix.a, matrix.b),
            };
          });
          const dashes = paint.strokeDasharray.split(/[,\s]+/).map(value => parseFloat(value));
          expect(dashes).toHaveLength(segments);
          expect(dashes.every(dash => dash > 0)).toBe(true);
          expect(paint.length).toBeGreaterThanOrEqual(dashes.reduce((sum, dash) => sum + dash, 0));
          expect(paint.stroke).not.toBe(canvas);
          expect(paint.width).toBeGreaterThan(0);
          // Round caps extend each mark by one stroke width. The gaps must
          // remain open, and the baseline's short mark must read as a dot.
          expect(dashes.filter((_, index) => index % 2 === 1).every(gap => gap > paint.width)).toBe(true);
          if (series === "baseline-load") {
            expect(dashes[0]).toBeGreaterThan(paint.width);
            expect(dashes[2], "the baseline has a dot shorter than its stroke width").toBeLessThan(paint.width);
            expect(paint.width).toBeGreaterThanOrEqual(2 * basePaint.width);
          }
          const trace = power.locator(`.lab-plot path[data-series="${series}"]`);
          await expect(trace).toHaveCSS("stroke-dasharray", paint.strokeDasharray);
          await expect(trace).toHaveCSS("stroke", paint.stroke);
          expect(await trace.evaluate(line => parseFloat(getComputedStyle(line).strokeWidth))).toBe(paint.width);
        }
        const plotContrast = await power.evaluate(plotPaintContrast, {
          surface: ".lab-plot",
          // The selected PWR-004 record at 40:00 highlights both load bands
          // during eclipse. Canvas remains the substrate in each case.
          backdrops: {
            sunlight: [],
            eclipse: [".lab-eclipse-band"],
            supportingInEclipse: [".lab-eclipse-band", '.lab-evidence-band[data-evidence-time="2400"]'],
          },
          strokes: [baseBandSelector, ".lab-plot .lab-hatch-line"],
        });
        const legendContrast = await power.evaluate(plotPaintContrast, {
          surface: ".lab-legend",
          backdrops: { legend: [] },
          strokes: [".lab-legend .lab-hatch-line"],
          borders: [baseKeySelector],
        });
        for (const { selector, ratios } of [...plotContrast.paints, ...legendContrast.paints]) {
          for (const [area, ratio] of Object.entries(ratios)) {
            expect(ratio, `${selector} against ${area}`).toBeGreaterThanOrEqual(3);
          }
        }
        expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.offsetWidth)).toBe(0);
      });
    }
  }
});

test("distinguishes telemetry age bars and legend keys in forced colours", async ({ page }) => {
  await page.emulateMedia({ forcedColors: "active", colorScheme: "light" });
  test.skip(!await page.evaluate(() => matchMedia("(forced-colors: active)").matches),
    "This browser does not emulate forced colours");
  const { lab, time } = await openComparison(page, "stale_telemetry");
  await lab.getByRole("button", { name: /PWR-001.*UNAVAILABLE/ }).click();
  await time.fill("2460");
  const age = lab.getByRole("figure", { name: "Telemetry age at delivery (s)" });
  const within = '.lab-series-bar[data-over-limit="false"]';
  const above = '.lab-series-bar[data-over-limit="true"]';
  const marker = ".lab-age-limit-marker";
  const markers = age.locator(`${above} + ${marker}`);
  const withinKey = age.locator('.lab-legend-swatch[data-series="age"]');
  const aboveKey = age.locator('.lab-legend-swatch[data-series="over-limit"]');
  await expect(age.getByRole("listitem")).toHaveText(["Within the limit", "Above the limit", "60 s limit"]);
  await expect(age.locator(within)).toHaveCount(1);
  await expect(age.locator(above)).toHaveCount(2);
  await expect(markers).toHaveCount(2);
  await expect(age.locator(`${within} + ${marker}`)).toHaveCount(0);
  for (const [theme, scheme] of [["night", "light"], ["day", "dark"]] as const) {
    await chooseTheme(page, theme);
    await page.emulateMedia({ forcedColors: "active", colorScheme: scheme });
    const canvas = await page.evaluate(systemCanvas);
    const ink = await age.locator(within).evaluate(bar => getComputedStyle(bar).fill);
    expect(ink).not.toBe(canvas);
    await expect(withinKey).toHaveCSS("background-color", ink);
    await expect(aboveKey).toHaveCSS("background-color", canvas);
    await expect(aboveKey).toHaveCSS("border-top-color", ink);
    expect(await aboveKey.evaluate(key => getComputedStyle(key, "::before").backgroundColor)).toBe(ink);
    for (const dot of await markers.all()) {
      await expect(dot).toBeVisible();
      await expect(dot).toHaveCSS("stroke", ink);
      await expect(dot).toHaveCSS("vector-effect", "non-scaling-stroke");
    }
    for (const bar of await age.locator(above).all()) {
      await expect(bar).toHaveCSS("fill", canvas);
      await expect(bar).toHaveCSS("stroke", ink);
      await expect(bar).toHaveCSS("vector-effect", "non-scaling-stroke");
      expect(await bar.evaluate(element => parseFloat(getComputedStyle(element).strokeWidth))).toBeGreaterThanOrEqual(1);
    }
    const contrast = await age.evaluate(plotPaintContrast, {
      surface: ".lab-plot",
      // PWR-001 highlights every stale delivery in this eclipse.
      backdrops: { highlightedStale: [".lab-eclipse-band", ".lab-held-band", ".lab-evidence-band"] },
      strokes: [above, marker], fills: [within],
    });
    for (const paint of contrast.paints) expect(paint.ratios.highlightedStale).toBeGreaterThanOrEqual(3);
  }

  await page.setViewportSize({ width: 320, height: 800 });
  await page.getByRole("combobox", { name: "Text size" }).selectOption("large");
  await page.addStyleTag({ content: ":root { font-size: calc(200% * var(--text-scale)); }" });
  for (const { barWidth, visibleWidth, offsetX, offsetY } of await markers.evaluateAll(elements =>
    elements.map(element => {
      const dot = element as SVGCircleElement;
      const bar = dot.previousElementSibling as SVGRectElement;
      const matrix = dot.getScreenCTM()!;
      const scale = Math.hypot(matrix.a, matrix.b);
      // The shapes scale with the time axis, while their strokes stay in CSS pixels.
      return {
        barWidth: bar.width.baseVal.value * scale + parseFloat(getComputedStyle(bar).strokeWidth),
        visibleWidth: 2 * dot.r.baseVal.value * scale + parseFloat(getComputedStyle(dot).strokeWidth),
        offsetX: dot.cx.baseVal.value - (bar.x.baseVal.value + bar.width.baseVal.value / 2),
        offsetY: dot.cy.baseVal.value - bar.y.baseVal.value,
      };
    }))) {
    expect(visibleWidth).toBeGreaterThanOrEqual(4);
    expect(visibleWidth).toBeGreaterThan(barWidth);
    expect(offsetX).toBeCloseTo(0, 4);
    expect(offsetY).toBeCloseTo(0, 4);
  }
});

test("reveals baseline readings only when explicitly enabled and out of view", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 820 });
  const { lab, toggle, control, time, value } = await openComparison(page, "payload_stuck_on");
  await lab.getByRole("button", { name: /PWR-004.*FAIL/ }).click();
  await time.press("ArrowRight");
  await toggle.uncheck();
  await toggle.focus();
  await control.evaluate(el => el.scrollIntoView({ block: "end" }));
  const position = () => page.evaluate(() => scrollY);
  const before = await position();
  await toggle.press("Space");
  await expect(toggle).toBeFocused();
  await expect(time).toHaveValue("2460");
  await expect(lab.locator(".lab-time-readout")).toBeInViewport({ ratio: 1 });
  await expect(value).toContainText("Δ");
  await expect(value).toBeInViewport({ ratio: 1 });
  expect(await position()).toBeGreaterThan(before);
  expect(await control.evaluate(el => el.getBoundingClientRect().top)).toBeGreaterThanOrEqual(5);

  const visible = await position();
  await toggle.press("Space");
  expect(await position()).toBe(visible);
  await toggle.press("Space");
  expect(await position()).toBe(visible);

  // At SAFE entry the payload load already differs, but the stored energy still matches.
  await toggle.uncheck();
  await time.press("ArrowLeft");
  await toggle.focus();
  await control.evaluate(el => el.scrollIntoView({ block: "end" }));
  await page.keyboard.press("Space");
  await expect(lab.locator(".lab-time-readout")).toContainText("40:00");
  await expect(lab.locator(".lab-time-readout")).toBeInViewport({ ratio: 1 });
  await expect(value).toHaveText("Baseline 30.0 Wh, no difference");
  await expect(value).toBeInViewport({ ratio: 1 });
});

test("leaves room for keyboard focus on Go to readings after a click", async ({ page, browserName }) => {
  await page.setViewportSize({ width: 393, height: 640 });
  const { lab, toggle, control } = await openComparison(page, "payload_stuck_on");
  const jump = lab.getByRole("button", { name: "Go to readings" });
  const optionTab = browserName === "webkit" && process.platform === "darwin";

  async function checkShortcut() {
    await toggle.click();
    const before = (await jump.evaluate(visualViewportBounds)).bottom;
    await page.keyboard.press(optionTab ? "Alt+Tab" : "Tab");
    await expect(jump).toBeFocused();
    const outline = await jump.evaluate(button => {
      const style = getComputedStyle(button);
      return parseFloat(style.outlineOffset) + parseFloat(style.outlineWidth);
    });
    expect(outline).toBeGreaterThan(0);
    expect(before).toBeGreaterThanOrEqual(outline);
    expect((await jump.evaluate(visualViewportBounds)).bottom).toBeGreaterThanOrEqual(outline);
  }

  await toggle.uncheck();
  await control.evaluate(el => el.scrollIntoView({ block: "end" }));
  await checkShortcut();
  // Repeat with the button border just inside the viewport but too close for the outline.
  await jump.evaluate(el => window.scrollBy(0, el.getBoundingClientRect().bottom + 2 - innerHeight));
  await toggle.uncheck();
  await checkShortcut();
});

test("keeps stale comparison times in view after Go to readings", async ({ page, browserName }) => {
  await page.setViewportSize({ width: 393, height: 640 });
  const { lab, toggle, control, time, value } = await openComparison(page, "stale_telemetry");
  await lab.getByRole("button", { name: /PWR-003.*FAIL/ }).click();
  await toggle.uncheck();
  await toggle.press("Space");
  await expect(toggle).toBeFocused();
  await expect(control).toBeInViewport({ ratio: 1 });
  const jump = lab.getByRole("button", { name: "Go to readings" });
  await expect(jump).toBeInViewport({ ratio: 1 });
  await jump.press("Enter");
  await expect(lab.locator(".lab-metrics")).toBeFocused();
  await expect(lab.locator(".lab-time-readout")).toBeInViewport({ ratio: 1 });
  await expect(lab.locator(".lab-held-note")).toBeInViewport({ ratio: 1 });
  await expect(value).toHaveText("Baseline 29.7 Wh, difference unavailable");
  await expect(value).toBeInViewport({ ratio: 1 });
  await expect(time).toHaveValue("2520");

  // The readings accept programmatic focus but are outside the normal tab order.
  const optionTab = browserName === "webkit" && process.platform === "darwin";
  await page.keyboard.press(optionTab ? "Alt+Tab" : "Tab");
  await expect(lab.getByRole("button", { name: "SAFE observed at 40:00" })).toBeFocused();
  await page.keyboard.press(optionTab ? "Alt+Shift+Tab" : "Shift+Tab");
  await expect(time).toBeFocused();

  await page.setViewportSize({ width: 320, height: 640 });
  await page.addStyleTag({ content: ":root { font-size: calc(200% * var(--text-scale)); }" });
  for (const size of ["medium", "large"]) {
    await page.getByRole("combobox", { name: "Text size" }).selectOption(size);
    await jump.press("Enter");
    const timing = lab.locator(".lab-comparison-time");
    await expect(timing).toContainText("Measured 40:00");
    await expect(timing).toContainText("Reported 42:00");
    await expect(timing).toBeInViewport({ ratio: 1 });
    await expect(value).toBeInViewport({ ratio: 1 });
  }

  // The timing note above the card can also fall out of sight in landscape.
  for (const viewport of [{ width: 320, height: 400 }, { width: 820, height: 393 }]) {
    await page.setViewportSize(viewport);
    await jump.press("Enter");
    await expect(value).toBeInViewport({ ratio: 1 });
    await expect(lab.locator(".lab-comparison-time")).toBeInViewport({ ratio: 1 });
    await expect(lab.locator(".lab-metrics")).toBeFocused();
  }

  await page.setViewportSize({ width: 1440, height: 820 });
  await jump.press("Enter");
  await expect(lab.locator(".lab-held-note")).toBeInViewport({ ratio: 1 });
  await expect(value).toBeInViewport({ ratio: 1 });
  await expect(lab.locator(".lab-comparison-time")).toBeHidden();
});

test.describe("panned comparison", () => {
  test.skip(({ browserName }) => browserName !== "chromium", "Pinch zoom uses Chromium's DevTools Protocol.");
  test.use({ isMobile: true, hasTouch: true });

  test("keeps the readings shortcut beside the checkbox after a horizontal pan", async ({ page, context }) => {
    const { lab, toggle, control, time, value } = await openComparison(page, "payload_stuck_on");
    await lab.getByRole("button", { name: /PWR-004.*FAIL/ }).click();
    await time.press("ArrowRight");
    const session = await context.newCDPSession(page);
    for (const [width, height, stale] of [[768, 1024], [1440, 820], [1440, 1280], [1440, 820, true]] as const) {
      await page.setViewportSize({ width, height });
      if (stale) {
        await lab.getByLabel("Fault profile").selectOption("stale_telemetry");
        await lab.getByRole("button", { name: "Run simulation" }).click();
        await lab.getByRole("button", { name: /PWR-003.*FAIL/ }).click();
      }
      await toggle.uncheck();
      await toggle.focus();
      await session.send("Emulation.setPageScaleFactor", { pageScaleFactor: 2 });
      await page.mouse.move(90, 200);
      await page.mouse.wheel(700, 0);
      await expect.poll(() => page.evaluate(() => window.visualViewport!.pageLeft)).toBeGreaterThan(300);
      const left = await control.evaluate(el => {
        const view = window.visualViewport!;
        window.scrollBy({ top: el.getBoundingClientRect().bottom - view.offsetTop - view.height + 20, behavior: "instant" });
        return view.pageLeft;
      });
      await page.keyboard.press("Space");
      await expect(toggle).toBeFocused();
      const jump = lab.getByRole("button", { name: "Go to readings" });
      const { pageLeft, ...gaps } = await jump.evaluate(visualViewportBounds);
      expect(pageLeft).toBe(left);
      expect(Math.min(...Object.values(gaps))).toBeGreaterThanOrEqual(0);
      await page.keyboard.press("Tab");
      await expect(jump).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(value).toHaveText(stale
        ? "Baseline 29.7 Wh, difference unavailable" : "Baseline 29.8 Wh Δ −0.2 Wh");
      const timing = lab.locator(stale ? ".lab-held-note" : ".lab-time-readout");
      await expect(timing).toContainText(stale ? "Report and baseline at 42:00" : "41:00");
      for (const reading of [timing, value]) {
        // The text can fit in the visual viewport even when its container is wider.
        const visible = await reading.evaluate(el => {
          const view = window.visualViewport!;
          const range = document.createRange();
          range.selectNodeContents(el);
          const rect = range.getBoundingClientRect();
          return rect.width > 0 && rect.left >= view.offsetLeft && rect.right <= view.offsetLeft + view.width
            && rect.top >= view.offsetTop && rect.bottom <= view.offsetTop + view.height;
        });
        expect(visible, await reading.innerText()).toBe(true);
      }
      await session.send("Emulation.setPageScaleFactor", { pageScaleFactor: 1 });
    }
  });
});

test("keeps a shortcut to a reopened comparison with enlarged text", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  const lab = await openLab(page);
  await page.addStyleTag({ content: ":root { font-family: Verdana, sans-serif; font-size: calc(200% * var(--text-scale)); }" });
  for (const fault_profile of ["none", "payload_stuck_on"]) {
    const saved = await page.request.post(RUN_PATH, { data: { scenario_id: "eps_eclipse", fault_profile } });
    await expect(saved).toBeOK();
    await lab.getByLabel("Run evidence file").setInputFiles({
      name: "saved.json", mimeType: "application/json", buffer: await saved.body(),
    });
    await expect(lab.getByRole("link", { name: fault_profile === "none" ? "Verification PASS" : "Verification FAIL" }))
      .toBeVisible();
  }
  const toggle = lab.getByRole("checkbox", { name: "Compare with baseline" });
  const jump = lab.getByRole("button", { name: "Go to readings" });
  await expect(jump).toHaveCount(0);
  await lab.getByText("Scenario parameters", { exact: true }).click();
  for (const size of ["medium", "large"]) {
    await page.getByRole("combobox", { name: "Text size" }).selectOption(size);
    await toggle.uncheck();
    await toggle.press("Space");
    await expect(lab.locator(".lab-compare-toggle")).toBeInViewport({ ratio: 1 });
    await expect(jump).toBeInViewport({ ratio: 1 });
    await jump.press("Enter");
    await expect(lab.locator(".lab-comparison-time")).toBeInViewport({ ratio: 1 });
    await expect(lab.locator(".lab-metric-baseline").first()).toBeInViewport({ ratio: 1 });
    expect(await lab.locator(".lab-metric-value").first().evaluate(el => {
      const quantity = document.createRange();
      quantity.selectNodeContents(el);
      return quantity.getClientRects().length;
    })).toBe(1);
    await expect(lab.locator(".lab-parameter-list")).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.offsetWidth)).toBe(0);
  }
});

test("keeps the evidence buttons together when comparison needs its own row", async ({ page }) => {
  await page.setViewportSize({ width: 393, height: 852 });
  const lab = await openLab(page);
  const run = lab.getByRole("button", { name: "Run simulation" });
  await run.click();
  await expect(lab.getByRole("link", { name: "Verification PASS" })).toBeVisible();
  await lab.getByLabel("Fault profile").selectOption("payload_stuck_on");
  await run.click();
  await expect(lab.getByRole("link", { name: "Verification FAIL" })).toBeVisible();

  const actions = lab.getByRole("group", { name: "Run evidence" });
  const buttons = actions.getByRole("button");
  await expect(buttons.nth(0)).toHaveAccessibleName("Open evidence");
  await expect(buttons.nth(1)).toHaveAccessibleName("Export evidence");
  await expect(buttons).toHaveText(["Open evidence", "Export evidence"]);
  await expect(actions.getByRole("checkbox", { name: "Compare with baseline" })).toBeChecked();
  const labels = actions.getByText(/^(Open|Export) evidence$/);
  await expect(labels).toHaveCount(2);

  for (const { width, height, size } of [
    { width: 320, height: 852, size: "medium" },
    { width: 393, height: 852, size: "large" },
    { width: 393, height: 852, size: "small" },
    { width: 393, height: 852, size: "medium" },
    { width: 440, height: 956, size: "medium" },
  ]) {
    await page.setViewportSize({ width, height });
    await page.getByRole("combobox", { name: "Text size" }).selectOption(size);
    const [open, save, compare] = await actions.locator("button, .lab-compare-toggle").evaluateAll(controls =>
      controls.map(control => control.getBoundingClientRect().toJSON()));
    const layout = `${width} px with ${size} text`;
    expect(open.right, layout).toBeLessThanOrEqual(save.left);
    expect(Math.max(open.top, save.top)).toBeLessThan(Math.min(open.bottom, save.bottom));
    expect(compare.top).toBeGreaterThanOrEqual(Math.max(open.bottom, save.bottom));
    const compact = width === 320 || size === "large";
    if (compact) await expect(labels.first()).toBeHidden();
    else await expect(labels.first()).toBeVisible();
    await expect(labels.last()).toBeVisible();
    expect(await labels.evaluateAll(wordsSplitAcrossLines), layout).toEqual([]);
    for (const control of [open, save, compare]) {
      expect(control.width).toBeGreaterThanOrEqual(44);
      expect(control.height).toBeGreaterThanOrEqual(44);
      expect(control.left).toBeGreaterThanOrEqual(0);
      expect(control.right).toBeLessThanOrEqual(width);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.offsetWidth)).toBe(0);
  }
});

test("rechecks the same SAFE entry under the rules recorded in each file", async ({ page }) => {
  const lab = await openLab(page);
  const original = await readFile(new URL("../../tests/fixtures/eps-v1/gap-60s.json", import.meta.url));
  // Use the writer to prepare a separate current run with identical observations.
  const current = execFileSync("python", ["-c", `
from sys import stdin, stdout
from orbirig.simulation.evidence import SimulationRun, deserialize_simulation_run, serialize_simulation_run
old = deserialize_simulation_run(stdin.buffer.read())
run = SimulationRun(old.run_id, old.executed_at, old.request, samples=old.samples)
stdout.buffer.write(serialize_simulation_run(run).encode("utf-8"))
`], { cwd: "../src", input: original });

  const file = lab.getByLabel("Run evidence file");
  const identity = lab.getByLabel("Displayed run");
  const slider = lab.getByRole("slider", { name: "Simulation time" });
  const evidence = lab.getByRole("group", { name: "PWR-002 evidence" });
  const replay = lab.getByRole("figure", { name: "Eclipse replay" });

  async function checkBinarySchedule() {
    const disc = replay.locator(".lab-solar-disc");
    for (const [seconds, reading] of [
      [540, "60 W of 60 W (100%)"], [600, "0 W of 60 W (0%)"], [2940, "0 W of 60 W (0%)"],
      [3000, "60 W of 60 W (100%)"], [3600, "60 W of 60 W (100%)"],
    ] as const) {
      await slider.fill(String(seconds));
      await expect(slider).toHaveValue(String(seconds));
      await expect(disc).toContainText(reading);
    }
  }

  async function rejectChangedInterval(saved: Buffer, verdict: Locator, time: string) {
    const altered = JSON.parse(saved.toString("utf8"));
    expect(altered.configuration.sample_period_s).toBe(60);
    altered.configuration.sample_period_s = 30;
    const checked = page.waitForResponse(reply => new URL(reply.url()).pathname === OPEN_PATH);
    await file.setInputFiles({
      name: "altered-interval.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(altered)),
    });
    const response = await checked;
    expect(response.status()).toBe(422);
    expect((await response.json()).detail.code).toBe("invalid_evidence");
    await expect(lab.getByRole("alert")).toContainText("The server could not validate this run evidence.");
    await expect(verdict).toBeVisible();
    await expect(evidence).toBeVisible();
    await expect(replay).toContainText(`${time} / 60:00`);
  }

  const legacyNotice = "PWR-002 is unresolved. Requirements v1 could miss premature SAFE entry after a telemetry gap.";
  await file.setInputFiles({ name: "original.json", mimeType: "application/json", buffer: original });
  await expect(identity).toContainText("Requirements v1");
  const legacyVerdict = lab.getByRole("link", { name: "Verification INCONCLUSIVE" });
  await expect(legacyVerdict).toBeVisible();
  await expect(legacyVerdict).toHaveAccessibleDescription(legacyNotice);
  await expect(lab.getByText(legacyNotice, { exact: true })).toBeVisible();
  await checkBinarySchedule();
  await lab.getByRole("button", { name: /PWR-002.*UNAVAILABLE/ }).click();
  await expect(slider).toHaveValue("60");
  await expect(evidence.getByRole("button")).toHaveText(["Go to 01:00 (60 s)"]);
  await expect(evidence.getByRole("list")).toContainText("Measured at 00:00 · reported 60 s later");
  await expect(evidence.getByRole("list")).not.toContainText(/\b(?:J|Wh)\b/);
  await rejectChangedInterval(original, legacyVerdict, "01:00");
  const download = page.waitForEvent("download");
  await lab.getByRole("button", { name: "Export evidence" }).click();
  const saved = await download;
  expect(await readFile(await saved.path())).toEqual(original);

  await file.setInputFiles({ name: "current.json", mimeType: "application/json", buffer: current });
  await expect(identity).toContainText("Requirements v2");
  const currentVerdict = lab.getByRole("link", { name: "Verification FAIL" });
  await expect(currentVerdict).toBeVisible();
  await expect(currentVerdict).toHaveAccessibleDescription("");
  await expect(lab.getByText(legacyNotice, { exact: true })).toHaveCount(0);
  await checkBinarySchedule();
  await lab.getByRole("button", { name: /PWR-002.*FAIL/ }).click();
  await expect(slider).toHaveValue("120");
  await expect(evidence.getByRole("button")).toHaveText(["Go to 02:00 (120 s)", "Go to 03:00 (180 s)"]);
  await evidence.getByRole("button", { name: "Go to 03:00 (180 s)" }).click();
  await expect(slider).toHaveValue("180");
  await expect(evidence.getByRole("listitem")).toContainText(["NOMINAL · 147,600 J", "SAFE · 149,400 J"]);
  await rejectChangedInterval(current, currentVerdict, "03:00");
  const currentDownload = page.waitForEvent("download");
  await lab.getByRole("button", { name: "Export evidence" }).click();
  expect(await readFile(await (await currentDownload).path())).toEqual(current);
});

test("opens and exports a diagnostic by keyboard with enlarged text in both themes", async ({ page, browserName }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.setViewportSize({ width: 320, height: 770 });
  const lab = await openLab(page);
  await page.addStyleTag({
    content: ':root { font-family: Verdana, "DejaVu Sans", sans-serif; font-size: calc(200% * var(--text-scale)); }',
  });
  const saved = await readFile(new URL("./fixtures/eps-invalid-telemetry.json", import.meta.url));
  const actions = lab.getByRole("group", { name: "Run evidence" });
  const openButton = actions.getByRole("button", { name: "Open evidence" });
  const exportButton = actions.getByRole("button", { name: "Export evidence" });
  const tab = browserName === "webkit" && process.platform === "darwin" ? "Alt+Tab" : "Tab";
  await expect(openButton).toBeEnabled();
  await expect(exportButton).toHaveCount(0);
  await lab.getByRole("button", { name: "Run simulation" }).focus();
  await page.keyboard.press(tab);
  await expect(openButton).toBeFocused();
  await expect(openButton).toHaveCSS("outline-style", "solid");

  const choosingEmpty = page.waitForEvent("filechooser");
  await page.keyboard.press("Enter");
  await (await choosingEmpty).setFiles({
    name: "empty.json", mimeType: "application/json", buffer: Buffer.from(" "),
  });
  const error = actions.getByRole("alert");
  await expect(error).toBeVisible();
  await expect(error).toContainText("The file contains no JSON text.");
  await expect(openButton).toHaveAccessibleDescription(/The file contains no JSON text/);
  await expect(openButton).toBeFocused();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.offsetWidth)).toBe(0);

  const choosing = page.waitForEvent("filechooser");
  const checked = page.waitForResponse(reply => new URL(reply.url()).pathname === OPEN_PATH);
  await page.keyboard.press("Enter");
  await (await choosing).setFiles({
    name: "eps-invalid-telemetry.json", mimeType: "application/json", buffer: saved,
  });
  const reply = await checked;
  expect(reply.status()).toBe(200);
  await expect(error).toHaveCount(0);

  const result = lab.getByRole("region", { name: "Reopened run" });
  await expect(lab.getByLabel("Fault profile")).toHaveValue("none");
  await expect(result.getByText(/^Payload stuck on/)).toBeVisible();
  const time = result.locator("time");
  await expect(time).toHaveText(/27 Nov 2026.*10:00:00 UTC/);
  await expect(time).toHaveAttribute("datetime", "2026-11-27T10:00:00.123456Z");
  await expect(result.getByRole("alert")).toHaveText("Invalid telemetry. The EPS target returned invalid telemetry.");
  await expect(result.getByRole("link", { name: /^Verification / })).toHaveCount(0);

  const textSize = page.getByRole("combobox", { name: "Text size" });
  const labels = actions.getByText(/^(Open|Export) evidence$/);
  await expect(labels).toHaveCount(2);
  for (const palette of ["day", "night"]) {
    await chooseTheme(page, palette);
    await expect(page.locator("html")).toHaveAttribute("data-theme", palette);
    for (const size of ["medium", "large"]) {
      await textSize.selectOption(size);
      await expect(openButton).toBeVisible();
      await expect(openButton.getByText("Open evidence", { exact: true })).toBeHidden();
      await expect(openButton.locator("svg")).toBeVisible();
      await expect(openButton).toHaveAccessibleName("Open evidence");
      await expect(openButton).toHaveAttribute("title", "Open evidence");
      await expect(exportButton.getByText("Export evidence", { exact: true })).toBeVisible();
      await expect(exportButton).toHaveAccessibleName("Export evidence");
      expect(await labels.evaluateAll(wordsSplitAcrossLines)).toEqual([]);
      const [openBox, exportBox] = await actions.getByRole("button").evaluateAll(buttons =>
        buttons.map(button => button.getBoundingClientRect().toJSON()));
      const stacked = openBox.bottom <= exportBox.top;
      const adjacent = openBox.right <= exportBox.left
        && Math.max(openBox.top, exportBox.top) < Math.min(openBox.bottom, exportBox.bottom);
      expect(stacked || adjacent).toBe(true);
      for (const box of [openBox, exportBox]) {
        expect(box.width).toBeGreaterThanOrEqual(44);
        expect(box.height).toBeGreaterThanOrEqual(44);
        expect(box.left).toBeGreaterThanOrEqual(0);
        expect(box.right).toBeLessThanOrEqual(320);
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.offsetWidth)).toBe(0);
    }
  }
  await expect(result.getByRole("heading", { name: "Reopened run" })).toBeFocused();
  await page.keyboard.press(`Shift+${tab}`);
  await expect(exportButton).toBeFocused();
  await expect(exportButton).toHaveCSS("outline-style", "solid");
  await expect(exportButton).toBeInViewport({ ratio: 1 });
  const downloadPending = page.waitForEvent("download");
  await page.keyboard.press("Enter");
  const download = await downloadPending;
  expect(await readFile(await download.path())).toEqual(await reply.body());
});

test("replays recorded EPS measurements on the simulation timeline", async ({ page }) => {
  const lab = await openLab(page);
  const timings = lab.getByRole("slider", { name: "Simulation time" });
  await lab.getByRole("button", { name: "Run simulation" }).click();
  await expect(lab.getByRole("link", { name: "Verification PASS" })).toBeVisible();
  await expect(timings).toHaveValue("3600");
  await expect(lab.getByLabel("Telemetry measured at 60:00")
    .getByText("132,000 J · 36.7% of capacity", { exact: true })).toBeVisible();
  const fill = lab.locator(".lab-metrics dt").filter({ hasText: "Battery energy" }).locator("svg rect");
  await expect.poll(async () => Number(await fill.getAttribute("width"))).toBeCloseTo(14 * 132_000 / 360_000);
  await timings.press("Home");
  await expect(timings).toHaveValue("0");
  await expect(lab.getByLabel("Telemetry measured at 00:00")
    .getByText("144,000 J · 40.0% of capacity", { exact: true })).toBeVisible();
  await expect.poll(async () => Number(await fill.getAttribute("width"))).toBeCloseTo(5.6);
  await timings.press("ArrowRight");
  await expect(timings).toHaveAttribute("aria-valuetext", "1 minute elapsed (60 seconds)");
  await expect.poll(async () => Number(await fill.getAttribute("width"))).toBeCloseTo(14 * 145_800 / 360_000);

  await timings.press("End");
  await expect(timings).toHaveValue("3600");
  await lab.getByRole("button", { name: "Play replay" }).click();
  await expect(timings).not.toHaveValue("3600");
  await expect(timings).not.toHaveValue("0");
  await lab.getByRole("button", { name: "Pause replay" }).click();
  const energyText = await lab.locator(".lab-metrics dt").filter({ hasText: "Battery energy" })
    .locator("..").locator("dd").nth(1).innerText();
  const energyJ = Number(energyText.split(/\s+J/)[0].replaceAll(",", ""));
  expect(Number(await fill.getAttribute("width"))).toBeCloseTo(14 * energyJ / 360_000);
});

test("plots an isolated fresh energy reading before it is selected", async ({ page }) => {
  const lab = await openLab(page);
  await lab.getByRole("button", { name: "Run simulation" }).click();
  await expect(lab.getByRole("link", { name: "Verification PASS" })).toBeVisible();
  const original = await page.request.post(RUN_PATH, {
    data: { scenario_id: "eps_eclipse", fault_profile: "payload_stuck_on" },
  });
  await expect(original).toBeOK();
  const evidence = withEditedDeliveries(await original.body(), { 1200: { copyFrom: 1140 }, 1320: { copyFrom: 1260 } });
  await lab.getByLabel("Run evidence file", { exact: true }).setInputFiles({
    name: "isolated-reading.json", mimeType: "application/json", buffer: evidence,
  });
  await expect(lab.getByRole("heading", { name: "Reopened run" })).toBeVisible();
  await expect(lab.getByRole("checkbox", { name: "Compare with baseline" })).toBeChecked();
  const slider = lab.getByRole("slider", { name: "Simulation time" });
  await expect(slider).toHaveValue("3600");
  const plot = lab.getByRole("img", { name: /Battery energy in Wh/ });
  const isolated = plot.locator('.lab-isolated-dot[data-series="current"]');
  await expect(isolated).toHaveCount(1);
  await expect(isolated).toBeVisible();
  await expect(isolated).toHaveAttribute("cx", "210");
  await expect(isolated).toHaveAttribute("cy", "31.5");
  await expect(plot.locator('path[data-series="baseline"]')).toBeVisible();

  await isolated.click();
  await expect(slider).toHaveValue("1260");
  await expect(lab.getByLabel("Telemetry measured at 21:00")).toContainText("39.5 Wh");
  await expect(isolated).toHaveCount(0);
  await expect(plot.locator('circle[data-series="current"][cx="210"]')).toHaveCount(1);
});

test("selects isolated energy readings beside the baseline marker and at both plot edges", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 800 });
  const lab = await openLab(page);
  await page.addStyleTag({ content: ":root { font-size: 200%; }" });
  await lab.getByRole("button", { name: "Run simulation" }).click();
  await expect(lab.getByRole("link", { name: "Verification PASS" })).toBeVisible();
  const original = await page.request.post(RUN_PATH, {
    data: { scenario_id: "eps_eclipse", fault_profile: "stale_telemetry" },
  });
  await expect(original).toBeOK();
  const evidence = withEditedDeliveries(await original.body(), {
    60: { copyFrom: 0 }, 2640: { copyFrom: 2400 }, 2760: { copyFrom: 2700 }, 3540: { copyFrom: 3480 },
  });
  await lab.getByLabel("Run evidence file", { exact: true }).setInputFiles({
    name: "isolated-readings.json", mimeType: "application/json", buffer: evidence,
  });
  await expect(lab.getByRole("heading", { name: "Reopened run" })).toBeVisible();
  await expect(lab.getByRole("checkbox", { name: "Compare with baseline" })).toBeChecked();
  const slider = lab.getByRole("slider", { name: "Simulation time" });
  const plot = lab.getByRole("img", { name: /Battery energy in Wh/ });

  async function selectPoint(minute: number) {
    // Click the centre even if the point overlaps another marker or the plot edge.
    const point = plot.locator(`.lab-isolated-dot[data-series="current"][cx="${minute * 10}"]`);
    await point.scrollIntoViewIfNeeded();
    const box = (await point.boundingBox())!;
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await expect(slider).toHaveValue(String(minute * 60));
  }

  await selectPoint(45);
  for (const [key, time] of [["ArrowLeft", "2640"], ["ArrowRight", "2760"]]) {
    await slider.press(key);
    await expect(slider).toHaveValue(time);
    await expect(plot.locator('.lab-sample-dot[data-series="baseline"]')).toBeVisible();
    await selectPoint(45);
  }
  await selectPoint(0);
  await selectPoint(60);
});

async function clickPlotMinute(plot: Locator, minute: number, marker?: Locator) {
  await plot.scrollIntoViewIfNeeded();
  // The horizontal grid lines span the hour. The SVG extends beyond them to catch edge clicks.
  const { x, y } = await plot.evaluate((svg, minute) => {
    const grid = svg.querySelector(".lab-grid-line")!.getBoundingClientRect();
    const bounds = svg.getBoundingClientRect();
    return { x: grid.left + grid.width * minute / 60, y: bounds.top + bounds.height * 0.8 };
  }, minute);
  const dot = await marker?.boundingBox();
  if (marker) expect(dot).not.toBeNull();
  await plot.page().mouse.click(x, dot ? dot.y + dot.height / 2 : y);
}

test("selects neighbouring times beside selected markers on narrow plots", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 320, height: 800 });
  const lab = await openLab(page);
  await page.addStyleTag({ content: ":root { font-size: 200%; }" });
  await lab.getByRole("button", { name: "Run simulation" }).click();
  await expect(lab.getByRole("link", { name: "Verification PASS" })).toBeVisible();
  const slider = lab.getByRole("slider", { name: "Simulation time" });
  for (const [name, series] of [
    [/Battery energy in Wh/, "current"],
    [/Generated and consumed power in W/, "load"],
  ] as const) {
    const plot = lab.getByRole("img", { name });
    const marker = plot.locator(`.lab-sample-dot[data-series="${series}"]`);
    for (const minute of [11, 13]) {
      // Select 12:00 away from the marker, then click the marker itself.
      await clickPlotMinute(plot, 12);
      await expect(slider).toHaveValue("720");
      await marker.click();
      await expect(slider).toHaveValue("720");
      // Click a neighbouring minute at the height of the selected marker.
      await clickPlotMinute(plot, minute, marker);
      await expect(slider).toHaveValue(String(minute * 60));
    }
  }
});

test("shows measurement and delivery times for a first delayed reading and a stale final record", async ({ page }) => {
  const lab = await openLab(page);
  await lab.getByRole("button", { name: "Run simulation" }).click();
  await expect(lab.getByRole("link", { name: "Verification PASS" })).toBeVisible();
  const original = await page.request.post(RUN_PATH, {
    data: { scenario_id: "eps_eclipse", fault_profile: "payload_stuck_on" },
  });
  await expect(original).toBeOK();
  // The 40:00 measurement is delivered again. The 41:00 measurement first arrives at 43:00.
  const evidence = withEditedDeliveries(await original.body(), {
    2460: { copyFrom: 2400 }, 2520: { copyFrom: 2400 }, 2580: { copyFrom: 2460 },
    3600: { copyFrom: 3540 },
  });
  await lab.getByLabel("Run evidence file", { exact: true }).setInputFiles({
    name: "delayed-reading.json", mimeType: "application/json", buffer: evidence,
  });
  await expect(lab.getByRole("heading", { name: "Reopened run" })).toBeVisible();
  // At 59:00 the stuck payload leaves 94,800 J + 540 s × 38 W = 115,320 J.
  const final = lab.getByLabel("Stale telemetry measured at 59:00, delivered at 60:00", { exact: true });
  await expect(lab.locator(".lab-held-note")).toHaveText(
    "Stale reading from 59:00. Report and baseline at 60:00. Age 60 s, within the 60 s limit.",
  );
  await expect(final.getByText("Stale", { exact: true })).toHaveCount(5);
  await expect(final).toContainText("115,320 J");
  await expect(final.locator(".lab-metric-value")).toContainText(["32.0 Wh", "+38 W"]);

  await lab.getByRole("button", { name: /PWR-003.*FAIL/ }).click();
  const details = lab.getByRole("group", { name: "PWR-003 evidence" });
  const delayedLabel = "Go to 43:00 (2,580 s)";
  const delivery = (name: string) => details.getByRole("listitem").filter({ has: page.getByRole("button", { name }) });
  await expect(delivery(delayedLabel))
    .toContainText("Measured at 41:00 · reported 120 s later");
  await expect(delivery("Go to 42:00 (2,520 s)"))
    .toContainText("Measured at 40:00 · reported 120 s later");

  await details.getByRole("button", { name: delayedLabel }).click();
  const slider = lab.getByRole("slider", { name: "Simulation time" });
  await expect(slider).toBeFocused();
  await expect(slider).toHaveValue("2580");
  const summary = lab.getByLabel("Stale telemetry measured at 41:00, delivered at 43:00", { exact: true });
  await expect(summary.getByText("Stale", { exact: true })).toHaveCount(5);
  await expect(summary).toContainText("Baseline 29.5 Wh, difference unavailable");
  await lab.getByText(/^Telemetry samples/).click();
  const selected = lab.locator('tr[aria-current="true"]');
  await expect(selected.getByRole("button", { name: "Show 43:00 in the plots" })).toBeVisible();
  await expect(selected.getByRole("cell").nth(0)).toHaveText("41:00");
  await expect(selected.getByRole("cell").nth(1)).toHaveText("120");
  await expect(selected.getByRole("cell").nth(2)).toHaveText("Stale, over age limit");
});

test("keeps Simulation Lab time axes aligned and readable at enlarged text sizes", async ({ page }) => {
  const lab = await openLab(page);
  await lab.getByLabel("Fault profile").selectOption("stale_telemetry");
  const original = page.waitForResponse(reply => new URL(reply.url()).pathname === RUN_PATH);
  await lab.getByRole("button", { name: "Run simulation" }).click();
  await expect(lab.getByRole("img", { name: /Telemetry age at delivery in s/ })).toBeVisible();
  const plots = lab.locator(".lab-chart-grid");
  const slider = lab.getByRole("slider", { name: "Simulation time" });

  async function expectAxes(width: number, textSize: number, minutes: string[]) {
    await page.setViewportSize({ width, height: 800 });
    await page.evaluate(size => {
      document.documentElement.style.fontSize = `calc(${size}% * var(--text-scale))`;
      document.documentElement.style.fontFamily = 'Verdana, "DejaVu Sans", sans-serif';
    }, textSize);
    const axes = await plots.evaluateAll(grids => grids.map(grid => {
      const { left, right } = grid.querySelector(".lab-grid-line")!.getBoundingClientRect();
      const labels = Array.from(grid.querySelectorAll(".lab-x-ticks span"))
        .filter(label => getComputedStyle(label).visibility === "visible")
        .map(label => {
          const text = document.createRange();
          text.selectNodeContents(label);
          const bounds = text.getBoundingClientRect();
          return { minute: label.textContent, left: bounds.left, right: bounds.right };
        });
      return { left, right, labels };
    }));

    expect(axes).toHaveLength(3);
    for (const { left, right, labels } of axes) {
      const layout = `${width} px at ${textSize}% text`;
      // Measure the text itself: the grid cells can fit even when the labels overlap.
      for (let index = 1; index < labels.length; index++) {
        expect(labels[index].left - labels[index - 1].right, layout).toBeGreaterThanOrEqual(2);
      }
      expect(labels.map(label => label.minute), layout).toEqual(minutes);
      expect(left, layout).toBeCloseTo(axes[0].left, 1);
      expect(right, layout).toBeCloseTo(axes[0].right, 1);
      const midpoint = labels.find(label => label.minute === "30");
      if (midpoint) {
        expect((midpoint.left + midpoint.right) / 2, layout).toBeCloseTo((left + right) / 2, 0);
      }
    }
  }

  await expectAxes(320, 200, ["0", "30", "60"]);
  // Removing a label must leave its time and all intervening delivery slots selectable.
  const age = lab.getByRole("img", { name: /Telemetry age at delivery in s/ });
  await clickPlotMinute(age, 15);
  await expect(slider).toHaveValue("900");
  await slider.press("ArrowRight");
  await expect(slider).toHaveValue("960");

  await expectAxes(320, 100, ["0", "15", "30", "45", "60"]);
  await expectAxes(1440, 100, ["0", "15", "30", "45", "60"]);

  // Evidence can preserve physically invalid readings. Wide value labels leave less room for the time axis.
  const response = await original;
  const evidence = withEditedDeliveries(await response.body(), {
    600: { base_load_w: Number.MIN_SAFE_INTEGER },
    1200: { copyFrom: 1140 }, 1320: { copyFrom: 1260 },
  });
  await lab.getByLabel("Run evidence file", { exact: true }).setInputFiles({
    name: "wide-value-labels.json", mimeType: "application/json", buffer: evidence,
  });
  await expect(lab.getByRole("heading", { name: "Reopened run" })).toBeVisible();
  // The compact panel inset leaves room for the midpoint even with wide value labels.
  await expectAxes(320, 200, ["0", "30", "60"]);

  // The plot can be less than two CSS pixels wide per minute. A click on
  // the isolated 21-minute reading must still select that reading.
  const energy = lab.getByRole("img", { name: /Battery energy in Wh/ });
  const point = energy.locator(".lab-isolated-dot");
  await expect(point).toBeVisible();
  // Measure the coloured mark without the surrounding outline.
  const diameter = await point.evaluate((circle: SVGCircleElement) => {
    const scale = circle.getScreenCTM()!;
    return 2 * circle.r.baseVal.value * Math.min(scale.a, scale.d);
  });
  expect(diameter).toBeGreaterThanOrEqual(2);
  await point.click();
  await expect(slider).toHaveValue("1260");
  await expect(lab.getByLabel("Telemetry measured at 21:00")).toContainText("39.5 Wh");
  // The selected isolated point still needs its exact click target.
  await energy.locator('.lab-sample-dot[data-series="current"]').click();
  await expect(slider).toHaveValue("1260");

  const captions = lab.locator(".lab-chart h4, .lab-legend li, .lab-x-label");
  expect(await captions.evaluateAll(wordsSplitAcrossLines)).toEqual([]);
  await page.getByRole("combobox", { name: "Text size" }).selectOption("large");
  expect(await captions.evaluateAll(wordsSplitAcrossLines)).toEqual([]);
});

test("keeps model guidance, requirement names and statuses readable with enlarged text", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 770 });
  const lab = await openLab(page);
  await page.addStyleTag({
    content: ':root { font-family: Verdana, sans-serif; font-size: calc(200% * var(--text-scale)); }',
  });
  const run = lab.getByRole("button", { name: "Run simulation" });
  const textSize = page.getByRole("combobox", { name: "Text size" });
  const sizes = ["medium", "large"];
  type BadgeLayout = "inline" | "wrapped";

  async function expectStatusLayout(container: Locator, outcome: string, layout: BadgeLayout) {
    const status = container.getByText(outcome, { exact: true });
    await status.scrollIntoViewIfNeeded();
    await expect(status).toBeInViewport({ ratio: 1 });
    await expect(status.locator(".status-icon")).toBeInViewport({ ratio: 1 });
    const { icon, label, badge, bounds, lines } = await status.evaluate(element => {
      const range = document.createRange();
      range.selectNode(element.lastChild!);
      return {
        icon: element.querySelector("svg")!.getBoundingClientRect().toJSON(),
        label: range.getBoundingClientRect().toJSON(),
        badge: element.getBoundingClientRect().toJSON(),
        bounds: element.closest(".lab-check, .lab-check-details")!.getBoundingClientRect().toJSON(),
        lines: range.getClientRects().length,
      };
    });
    if (layout === "inline") {
      expect(lines).toBe(1);
      expect(icon.right).toBeLessThan(label.left);
      expect(Math.max(icon.top, label.top)).toBeLessThan(Math.min(icon.bottom, label.bottom));
    } else {
      expect(icon.bottom).toBeLessThan(label.top);
    }
    for (const [inner, outer] of [[icon, badge], [label, badge], [badge, bounds]]) {
      expect(inner.left).toBeGreaterThanOrEqual(outer.left);
      expect(inner.right).toBeLessThanOrEqual(outer.right);
      expect(inner.top).toBeGreaterThanOrEqual(outer.top);
      expect(inner.bottom).toBeLessThanOrEqual(outer.bottom);
    }
  }

  async function expectRequirementStatus(id: string, outcome: string, layout: BadgeLayout = "inline") {
    const card = lab.getByRole("button", { name: new RegExp(`${id}.*${outcome}$`) });
    await expectStatusLayout(card, outcome, layout);
    if (await card.getAttribute("aria-pressed") !== "true") await card.click();
    await expectStatusLayout(lab.getByRole("group", { name: `${id} evidence` }), outcome, layout);
  }

  await run.click();
  await expect(lab.getByRole("link", { name: "Verification PASS" })).toBeVisible();
  for (const size of sizes) {
    await textSize.selectOption(size);
    await expectRequirementStatus("PWR-001", "PASS");
  }

  await lab.getByLabel("Fault profile").selectOption("stale_telemetry");
  await run.click();
  await expect(lab.getByRole("checkbox", { name: "Compare with baseline" })).toBeChecked();
  await lab.getByText("Scenario parameters", { exact: true }).click();

  const check = lab.getByRole("button", { name: /PWR-001.*UNAVAILABLE/ });
  const title = check.getByText("Eclipse power and energy balance", { exact: true });
  const intro = lab.locator(".lab-description");
  const actionLabels = lab.getByRole("group", { name: "Run evidence" }).locator("button > span, label > span");
  const resultLabels = lab.locator(".lab-run-identity dt, .lab-parameter-list dt, .lab-metrics dt, .lab-state-label");
  const modelAccess = lab.locator(".lab-model-access");
  await expect(modelAccess).toBeVisible();

  for (const size of sizes) {
    await textSize.selectOption(size);
    await check.scrollIntoViewIfNeeded();
    await expect(title).toBeInViewport({ ratio: 1 });
    await expectRequirementStatus("PWR-001", "UNAVAILABLE");
    await expectRequirementStatus("PWR-003", "FAIL");
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.offsetWidth)).toBe(0);

    const readable = title.or(intro).or(run).or(actionLabels).or(resultLabels).or(modelAccess.getByRole("button")).or(modelAccess.locator("p"));
    expect(await readable.evaluateAll(wordsSplitAcrossLines)).toEqual([]);
  }

  // With further enlargement, the badge must wrap inside both containers.
  await page.addStyleTag({ content: ":root { font-size: calc(250% * var(--text-scale)); }" });
  await expectRequirementStatus("PWR-001", "UNAVAILABLE", "wrapped");
});

test("keeps a signed baseline difference with its unit at 320px with Large text", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 900 });
  const lab = await openLab(page);
  await page.getByRole("combobox", { name: "Text size" }).selectOption("large");
  const run = lab.getByRole("button", { name: "Run simulation" });
  await run.click();
  await expect(lab.getByRole("link", { name: "Verification PASS" })).toBeVisible();
  await lab.getByLabel("Fault profile").selectOption("payload_stuck_on");
  await run.click();
  await lab.getByRole("button", { name: /PWR-004.*FAIL/ }).click();

  const row = lab.getByText("Baseline 10 W (payload 0 W) Δ +12 W", { exact: true });
  await expect(row).toBeVisible();
  const delta = row.getByText("Δ +12 W", { exact: true });
  await expect(delta).toBeVisible();
  const lines = await delta.evaluate(element => {
    const range = document.createRange();
    range.selectNodeContents(element);
    return new Set([...range.getClientRects()].map(rect => Math.round(rect.top))).size;
  });
  expect(lines).toBe(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.offsetWidth)).toBe(0);
});

test("aligns state tracks, simultaneous events and replay markers across viewport sizes", async ({ page }) => {
  const lab = await openLab(page);
  await lab.getByRole("button", { name: "Run simulation" }).click();
  await lab.getByRole("button", { name: /PWR-004.*PASS/ }).click();
  const slider = lab.getByRole("slider", { name: "Simulation time" });
  const timeline = lab.getByRole("figure", { name: "State timeline" });
  await expect(slider).toHaveValue("2400");
  await expect(timeline.locator(".lab-state-evidence")).toHaveCount(3);
  const axis = timeline.locator(".lab-state-axis");
  await expect(axis.locator("span:visible")).toHaveText(["00:00", "30:00", "60:00"]);

  const size = page.getByRole("combobox", { name: "Text size" });
  for (const textSize of ["small", "medium", "large"]) {
    await size.selectOption(textSize);
    for (const width of [1440, 1024, 768, 640, 480, 390, 320]) {
      await page.setViewportSize({ width, height: 900 });
      const rows = await timeline.locator(".lab-state-row").evaluateAll(elements => elements.map(row => {
        const track = row.querySelector(".lab-state-track")!;
        const bounds = track.getBoundingClientRect();
        const style = getComputedStyle(track);
        const label = row.querySelector(".lab-state-label")!.getBoundingClientRect();
        const cursor = track.querySelector(".lab-state-cursor")!.getBoundingClientRect();
        const band = track.querySelector(".lab-state-evidence")!.getBoundingClientRect();
        const transition = track.querySelector('[data-state="safe"], [data-state="off"]')?.getBoundingClientRect();
        return {
          left: bounds.left, right: bounds.right, top: bounds.top,
          timeStart: bounds.left + parseFloat(style.borderLeftWidth),
          timeEnd: bounds.right - parseFloat(style.borderRightWidth),
          labelLeft: label.left, labelBottom: label.bottom,
          cursor: cursor.left + cursor.width / 2, bandLeft: band.left, bandRight: band.right,
          transition: transition?.left,
        };
      }));

      const first = rows[0];
      const position = (time: number) => first.timeStart + time / 3600 * (first.timeEnd - first.timeStart);
      const layout = `${width}px with ${textSize} text`;
      const { left, right } = await axis.evaluate(element => element.getBoundingClientRect().toJSON());
      expect(left, layout).toBe(first.left);
      expect(right, layout).toBe(first.right);
      // The 40:00 SAFE entry and payload shutdown share the selected one-minute delivery slot.
      for (const row of rows) {
        expect(row.left, layout).toBe(first.left);
        expect(row.right, layout).toBe(first.right);
        expect(row.cursor, layout).toBeCloseTo(position(2400), 1);
        expect(row.bandLeft, layout).toBeCloseTo(position(2370), 1);
        expect(row.bandRight, layout).toBeCloseTo(position(2430), 1);
        expect(row.labelLeft, layout).toBe(row.left);
        expect(row.labelBottom, layout).toBeLessThan(row.top);
      }
      if (width >= 390) {
        // Both numerical plots share the state time domain without widening their value axis.
        const plotAxes = await lab.locator(".lab-plot").evaluateAll(plots => plots.map(plot => {
          const svg = plot as SVGSVGElement;
          const transform = svg.getScreenCTM()!;
          return { start: transform.e, end: transform.e + transform.a * svg.viewBox.baseVal.width };
        }));
        for (const plot of plotAxes) {
          expect(Math.abs(first.timeStart - plot.start), layout).toBeLessThanOrEqual(3);
          expect(Math.abs(first.timeEnd - plot.end), layout).toBeLessThanOrEqual(3);
        }
      }
      expect(rows[1].transition, layout).toBeCloseTo(position(2400), 1);
      expect(rows[2].transition, layout).toBeCloseTo(position(2400), 1);
    }
  }

  await page.setViewportSize({ width: 768, height: 900 });
  const tracks = timeline.locator(".lab-state-track");
  const safeMarker = lab.getByRole("button", { name: "SAFE observed at 40:00" });
  for (const track of await tracks.all()) {
    await track.click();
    await expect(slider).toHaveValue("1800");
    await safeMarker.click();
    await expect(slider).toHaveValue("2400");
  }

  await page.addStyleTag({
    content: ':root { font-family: Verdana, "DejaVu Sans", sans-serif; font-size: calc(200% * var(--text-scale)); }',
  });
  await page.setViewportSize({ width: 320, height: 800 });
  for (const textSize of ["medium", "large"]) {
    await size.selectOption(textSize);
    const labels = await axis.locator("span:visible").evaluateAll(nodes => nodes.map(node => {
      const range = document.createRange();
      range.selectNodeContents(node);
      const { left, right } = range.getBoundingClientRect();
      return { time: node.textContent, left, right };
    }));
    expect(labels[0].time).toBe("00:00");
    expect(labels.at(-1)?.time).toBe("60:00");
    for (let index = 1; index < labels.length; index++) {
      expect(labels[index].left - labels[index - 1].right, textSize).toBeGreaterThanOrEqual(2);
    }
  }
  // The midpoint remains selectable even when its label no longer fits.
  await tracks.first().click();
  await expect(slider).toHaveValue("1800");
});

test("keeps delivery times visible while scrolling and seeks to a supporting row by keyboard", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 900 });
  const lab = await openLab(page);
  await chooseTheme(page, "night");
  await page.getByRole("combobox", { name: "Text size" }).selectOption("large");
  await lab.getByLabel("Fault profile").selectOption("stale_telemetry");
  await lab.getByRole("button", { name: "Run simulation" }).click();
  await lab.getByRole("button", { name: /PWR-003.*FAIL/ }).click();
  await lab.getByText(/^Telemetry samples/).press("Enter");

  const deliveries = lab.getByRole("region", { name: "Telemetry deliveries" });
  await page.keyboard.press("Tab");
  await expect(deliveries).toBeFocused();
  await expect(deliveries).toHaveCSS("outline-style", "solid");
  await deliveries.press("ArrowRight");
  await expect.poll(() => deliveries.evaluate(region => region.scrollLeft)).toBeGreaterThan(0);

  const clean = deliveries.getByRole("cell", { name: "Fresh", exact: true }).first();
  const withinLimit = deliveries.getByRole("cell", { name: "Stale, within age limit" });
  const overLimit = deliveries.getByRole("cell", { name: "Stale, over age limit" });
  await expect(clean.locator("svg")).toHaveCount(0);
  await expect(withinLimit.locator('svg[aria-hidden="true"]')).toHaveCount(1);
  await expect(withinLimit).not.toHaveAttribute("data-over-limit");
  await expect(overLimit.locator('svg[aria-hidden="true"]')).toHaveCount(2);
  await expect(deliveries.locator("td[data-over-limit]")).toHaveCount(2);

  const supporting = deliveries.getByRole("button", { name: "Show 43:00 in the plots" });
  await supporting.press("Enter");
  await expect(supporting).toBeFocused();
  await expect(lab.getByRole("slider", { name: "Simulation time" })).toHaveValue("2580");
  await expect(deliveries.locator('tr[aria-current="true"]')).toHaveAttribute("data-evidence", "true");

  const scrollToNetPower = () => deliveries.evaluate(region => {
    region.scrollLeft = region.scrollWidth;
    const bounds = region.getBoundingClientRect();
    const delivered = region.querySelector("thead th:first-child")!.getBoundingClientRect();
    const current = region.querySelector('tr[aria-current="true"] th')!.getBoundingClientRect();
    const net = region.querySelector("thead th:last-child")!.getBoundingClientRect();
    return { left: bounds.left, top: bounds.top, delivered: delivered.left, header: delivered.top,
      current: current.left, available: net.left - delivered.right };
  });
  const pinned = await scrollToNetPower();
  expect(pinned.delivered).toBeCloseTo(pinned.left, 1);
  expect(pinned.current).toBeCloseTo(pinned.left, 1);
  expect(pinned.header).toBeCloseTo(pinned.top, 1);
  expect(pinned.available).toBeGreaterThan(0);

  await page.setViewportSize({ width: 320, height: 900 });
  const narrow = await scrollToNetPower();
  expect(narrow.delivered).toBeLessThan(narrow.left);
  expect(narrow.header).toBeCloseTo(narrow.top, 1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.offsetWidth)).toBe(0);
});

test("keeps a focused delivery below the sticky table headings", async ({ page, browserName }) => {
  await page.setViewportSize({ width: 320, height: 900 });
  const lab = await openLab(page);
  await page.addStyleTag({ content: ":root { font-size: 200%; }" });
  await lab.getByRole("button", { name: "Run simulation" }).click();
  await expect(lab.getByRole("link", { name: "Verification PASS" })).toBeVisible();
  await lab.getByText(/^Telemetry samples/).click();

  const deliveries = lab.getByRole("region", { name: "Telemetry deliveries" });
  const previous = deliveries.getByRole("button", { name: "Show 41:00 in the plots" });
  await deliveries.getByRole("button", { name: "Show 42:00 in the plots" }).focus();
  await previous.evaluate(button => {
    const region = button.closest('[role="region"]')!;
    // Put the previous delivery in the part of the scroll area covered by the headings.
    region.scrollTop += button.getBoundingClientRect().top - region.getBoundingClientRect().top - 3;
  });
  const distanceFromHeading = () => previous.evaluate(button => {
    const heading = button.closest("table")!.querySelector("thead th")!;
    return button.getBoundingClientRect().top - heading.getBoundingClientRect().bottom;
  });

  expect(await distanceFromHeading()).toBeLessThan(0);
  const tab = browserName === "webkit" && process.platform === "darwin" ? "Alt+Tab" : "Tab";
  await page.keyboard.press(`Shift+${tab}`);
  await expect(previous).toBeFocused();
  await expect.poll(distanceFromHeading).toBeGreaterThanOrEqual(0);
});

function workflowPanelLayout(panel: Locator) {
  return panel.evaluate(element => {
    const row = element.querySelector(".workflow-heading")!;
    const heading = row.querySelector("h2")!;
    const bounds = element.getBoundingClientRect();
    const style = getComputedStyle(element);
    const intro = element.querySelector(".lab-description")?.getBoundingClientRect();
    const controls = element.querySelector(".lab-run-controls")?.getBoundingClientRect();
    const headingRow = row.getBoundingClientRect();
    return {
      frame: { left: bounds.left, right: bounds.right, radius: style.borderBottomLeftRadius },
      headingInset: heading.getBoundingClientRect().top - bounds.top,
      divider: headingRow.bottom - bounds.top,
      headingSize: getComputedStyle(heading).fontSize,
      rowHeight: headingRow.height,
      rowClip: getComputedStyle(row).clip,
      rowPosition: getComputedStyle(row).position,
      contentTop: bounds.top + parseFloat(style.borderTopWidth) + parseFloat(style.paddingTop),
      introTop: intro?.top,
      introAboveControls: Boolean(intro && controls && intro.bottom <= controls.top),
    };
  });
}

for (const scale of [100, 200]) {
  const viewports = [
    ...[320, 375, 393, 440, 640].map(width => ({ width, height: 852, columns: 1 })),
    { width: 641, height: 900, columns: 2 },
    ...(scale === 100
      ? [{ width: 1024, height: 1366, columns: 4 }, { width: 1440, height: 900, columns: 4 }]
      : [{ width: 1440, height: 900, columns: 2 }, { width: 1920, height: 900, columns: 4 }]),
    // The final resize checks the return from four columns to two.
    { width: 768, height: 1024, columns: 2 },
  ];

  for (const size of ["small", "medium", "large"]) {
    test(`Simulation Lab heading follows the workflow columns with ${size} text at ${scale}%`, async ({ page }) => {
      await page.setViewportSize({ width: 320, height: 852 });
      const panel = await openLab(page);
      if (scale === 200) {
        await page.addStyleTag({ content: ":root { font-size: calc(200% * var(--text-scale)); }" });
      }
      await page.getByRole("combobox", { name: "Text size" }).selectOption(size);
      const heading = panel.getByRole("heading", { name: "Simulation Lab", level: 2, exact: true });
      const verifyChoice = page.getByRole("button", { name: "Show Verify observation" });
      const labChoice = page.getByRole("button", { name: "Show Simulation Lab" });

      for (const { width, height, columns } of viewports) {
        await test.step(`${width} × ${height}, ${columns} columns`, async () => {
          await page.setViewportSize({ width, height });
          await expect(heading).toHaveAttribute("id", /\S+/);
          await expect(panel).toHaveAttribute("aria-labelledby", (await heading.getAttribute("id"))!);
          await expect(panel.getByRole("button", { name: "Run simulation" })).toBeVisible();
          const lab = await workflowPanelLayout(panel);
          const choices = await page.locator(".workflow-choice").evaluateAll(buttons =>
            buttons.map(button => button.getBoundingClientRect().toJSON()));
          const firstRow = choices.filter(choice => Math.abs(choice.top - choices[0].top) < 1);
          expect(firstRow).toHaveLength(columns);
          expect(lab.introAboveControls).toBe(true);
          for (const [index, choice] of choices.entries()) {
            expect(choice.left).toBeCloseTo(firstRow[index % columns].left, 1);
            expect(choice.width).toBeCloseTo(firstRow[0].width, 0);
          }
          expect(lab.rowClip).toBe("auto");
          expect(lab.rowPosition).not.toBe("absolute");
          expect(lab.rowHeight).toBeGreaterThan(1);
          expect(lab.introTop).toBeGreaterThan(lab.contentTop);
          for (const choice of choices) expect(choice.right).toBeLessThanOrEqual(width);
          expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.offsetWidth)).toBe(0);

          await verifyChoice.click();
          const verification = await workflowPanelLayout(page.getByRole("region", { name: "Verify observation" }));
          expect(lab.frame).toEqual(verification.frame);
          expect(lab.headingSize).toBe(verification.headingSize);
          if (columns === 4) {
            expect(lab.headingInset).toBeCloseTo(verification.headingInset, 1);
            expect(lab.divider).toBeCloseTo(verification.divider, 1);
          }
          await labChoice.click();
        });
      }
    });
  }
}

test("shows the Lab guidance that fits as the viewport and text size change", async ({ page }) => {
  await page.setViewportSize({ width: 393, height: 852 });
  const lab = await openLab(page);
  const choice = page.getByRole("button", { name: "Show Simulation Lab" });
  const size = page.getByRole("combobox", { name: "Text size" });
  const introduction = lab.locator(".lab-description");
  const compactIntro = "Trace checks to simulated readings.";
  const fullIntro = "Examine the telemetry behind each requirement check and compare compatible simulation runs with a passing baseline.";

  for (const { width, textSize, choiceDetail, labDetail, enlarged } of [
    { width: 393, textSize: "medium", choiceDetail: false, labDetail: false },
    { width: 440, textSize: "medium", choiceDetail: true, labDetail: false },
    { width: 440, textSize: "large", choiceDetail: false, labDetail: false },
    { width: 440, textSize: "medium", choiceDetail: true, labDetail: false },
    { width: 768, textSize: "medium", choiceDetail: true, labDetail: true },
    { width: 768, textSize: "medium", choiceDetail: false, labDetail: false, enlarged: true },
    { width: 768, textSize: "medium", choiceDetail: true, labDetail: true },
    { width: 1440, textSize: "large", choiceDetail: true, labDetail: true },
    { width: 320, textSize: "large", choiceDetail: false, labDetail: false, enlarged: true },
  ]) {
    await test.step(`${width}px, ${textSize}${enlarged ? " at 200%" : ""}`, async () => {
      await page.setViewportSize({ width, height: 1024 });
      // These cases exercise the guidance variants at their content widths.
      const gutter = await page.evaluate(() => innerWidth - document.documentElement.offsetWidth);
      await page.setViewportSize({ width: width + gutter, height: 1024 });
      await size.selectOption(textSize);
      await page.locator("html").evaluate((root, doubled) => {
        root.style.fontSize = doubled ? "calc(200% * var(--text-scale))" : "";
      }, Boolean(enlarged));
      await expect(choice).toHaveAccessibleDescription(choiceDetail
        ? "Run and replay an eclipse power simulation."
        : "Run an eclipse power simulation.");
      const expectedIntro = labDetail ? fullIntro : compactIntro;
      await expect(introduction).toHaveText(expectedIntro, { useInnerText: true });
      await expect(introduction).toMatchAriaSnapshot(`- paragraph: ${expectedIntro}`);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.offsetWidth)).toBe(0);
    });
  }
});

test("keeps the fault hint below its control in the two-column form", async ({ page }) => {
  await page.setViewportSize({ width: 768, height: 1024 });
  const lab = await openLab(page);
  const profile = lab.getByRole("combobox", { name: "Fault profile" });
  const hint = lab.locator(".lab-fault-hint");
  const size = page.getByRole("combobox", { name: "Text size" });

  for (const [textSize, width] of [["small", 720], ["medium", 768], ["large", 768]] as const) {
    await page.setViewportSize({ width, height: 1024 });
    await size.selectOption(textSize);
    for (const [value, description] of [
      ["none", "A passing run becomes the comparison baseline."],
      ["payload_stuck_on", "Payload draws power after SAFE entry."],
      ["stale_telemetry", "Report the first SAFE measurement three more times."],
    ]) {
      await profile.selectOption(value);
      await expect(profile).toHaveAccessibleDescription(description);
      await expect(hint).toHaveText(description);
      expect(await hint.evaluateAll(wordsSplitAcrossLines)).toEqual([]);
      const { control, hintBox, run, columns, rowGap, runMargin } = await lab.locator(".lab-run-controls").evaluate(form => {
        const actions = form.querySelector(".lab-run-actions")!;
        const grid = getComputedStyle(form);
        return {
          control: form.querySelector('select[name="fault_profile"]')!.getBoundingClientRect().toJSON(),
          hintBox: form.querySelector(".lab-fault-hint")!.getBoundingClientRect().toJSON(),
          run: actions.getBoundingClientRect().toJSON(),
          columns: grid.gridTemplateColumns.split(" ").length,
          rowGap: parseFloat(grid.rowGap),
          runMargin: parseFloat(getComputedStyle(actions).marginBlockStart),
        };
      });
      expect(columns).toBe(2);
      expect(hintBox.left).toBeCloseTo(control.left, 1);
      expect(hintBox.right).toBeCloseTo(control.right, 1);
      expect(hintBox.top - control.bottom).toBeCloseTo(rowGap, 1);
      expect(run.top - hintBox.bottom).toBeCloseTo(rowGap + runMargin, 1);
    }
  }
});

test("aligns run controls and uses the available width with or without a result", async ({ page }) => {
  const lab = await openLab(page, "initial");
  const run = lab.getByRole("button", { name: "Run simulation" });
  const profile = lab.getByLabel("Fault profile");
  const evidence = lab.getByRole("group", { name: "Run evidence" });
  const size = page.getByRole("combobox", { name: "Text size" });
  const viewportCases = [
    { width: 1440, preference: "medium", scheme: "day", scale: 100 },
    { width: 1280, preference: "large", scheme: "night", scale: 100 },
    { width: 1024, preference: "medium", scheme: "night", scale: 100 },
    { width: 744, preference: "small", scheme: "day", scale: 100 },
    { width: 744, preference: "large", scheme: "night", scale: 100 },
    { width: 393, preference: "medium", scheme: "day", scale: 100 },
    { width: 360, preference: "medium", scheme: "night", scale: 100 },
    { width: 320, preference: "medium", scheme: "day", scale: 100 },
    { width: 320, preference: "large", scheme: "night", scale: 200 },
  ];

  for (const completed of [false, true]) {
    if (completed) {
      await run.click();
      await expect(lab.getByRole("link", { name: "Verification PASS" })).toBeVisible();
      await profile.selectOption("payload_stuck_on");
      await run.click();
      await expect(lab.getByRole("link", { name: "Verification FAIL" })).toBeVisible();
      await expect(evidence.getByRole("checkbox", { name: "Compare with baseline" })).toBeChecked();
    }

    for (const { width, preference, scheme, scale } of viewportCases) {
      await test.step(`${completed ? "Completed" : "Initial"}, ${width}px, ${preference}, ${scale}%`, async () => {
        await page.setViewportSize({ width, height: 900 });
        await size.selectOption(preference);
        await chooseTheme(page, scheme);
        await page.locator("html").evaluate((root, scale) => {
          root.style.fontSize = `calc(${scale}% * var(--text-scale))`;
        }, scale);
        // Measure related controls together so their viewport coordinates
        // describe the same layout state.
        const layout = await lab.evaluate(region => {
          const form = region.querySelector(".lab-run-controls")!;
          const box = (selector: string) => form.querySelector(selector)!.getBoundingClientRect().toJSON();
          return {
            scenario: box('select[name="scenario_id"]'),
            scenarioLabel: box(".lab-field label"),
            profile: box('select[name="fault_profile"]'),
            hint: box(".lab-fault-hint"),
            run: box(".primary-action"),
            boxes: Array.from(region.querySelector('[role="group"][aria-label="Run evidence"]')!
              .querySelectorAll("button, .lab-compare-toggle"), control => control.getBoundingClientRect().toJSON()),
          };
        });
        const { scenario, scenarioLabel, profile: select, hint, run: submit } = layout;
        expect(hint.left).toBeCloseTo(select.left, 1);
        expect(hint.right).toBeCloseTo(select.right, 1);
        expect(hint.top).toBeGreaterThanOrEqual(select.bottom);
        expect(scenario.left).toBeCloseTo(scenarioLabel.left, 1);
        expect(scenario.top).toBeGreaterThanOrEqual(scenarioLabel.bottom);
        if (scenario.right < select.left) {
          expect(scenario.top).toBeCloseTo(select.top, 0);
          expect(scenario.bottom).toBeCloseTo(select.bottom, 0);
        } else {
          expect(scenario.left).toBeCloseTo(select.left, 1);
          expect(scenario.right).toBeCloseTo(select.right, 1);
          expect(scenario.bottom).toBeLessThan(select.top);
        }
        if (submit.left >= select.right) {
          expect(submit.top).toBeCloseTo(select.top, 0);
          expect(submit.bottom).toBeCloseTo(select.bottom, 0);
        }
        const { boxes } = layout;
        for (const box of [scenario, select, submit, ...boxes]) {
          expect(box.width).toBeGreaterThanOrEqual(44);
          expect(box.height).toBeGreaterThanOrEqual(44);
          expect(box.left).toBeGreaterThanOrEqual(0);
          expect(box.right).toBeLessThanOrEqual(width);
        }
        const ordered = completed ? boxes : [submit, ...boxes];
        for (let index = 1; index < ordered.length; index++) {
          const previous = ordered[index - 1];
          const current = ordered[index];
          if (current.left >= previous.right) {
            expect(current.top).toBeCloseTo(previous.top, 0);
            expect(current.bottom).toBeCloseTo(previous.bottom, 0);
          } else {
            expect(current.top).toBeGreaterThanOrEqual(previous.bottom);
          }
        }
        expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.offsetWidth)).toBe(0);
      });
    }
    // Restore the ordinary viewport before starting the next run.
    await page.setViewportSize({ width: 1440, height: 900 });
    await size.selectOption("medium");
    await page.locator("html").evaluate(root => { root.style.fontSize = ""; });
  }
});

test("keeps Lab controls usable with enlarged text and exposes help by keyboard", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 770 });
  const lab = await openLab(page, "initial");
  await page.addStyleTag({ content: ':root { font-family: Verdana, sans-serif; font-size: 200%; }' });
  await lab.getByRole("button", { name: "Run simulation" }).click();
  await expect(lab.getByRole("link", { name: "Verification PASS" })).toBeVisible();
  await expect(lab.getByRole("button", { name: "Export evidence" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.offsetWidth)).toBe(0);
  const telemetry = lab.getByLabel("Telemetry measured at 60:00", { exact: true });
  await expect(telemetry).toBeVisible();
  const readings = telemetry.locator("dt, dd");
  await expect(readings.first()).toBeVisible();
  expect(await readings.evaluateAll(wordsSplitAcrossLines)).toEqual([]);

  await page.getByRole("button", { name: "Browser guide" }).click();
  const labTab = page.getByRole("tab", { name: "Simulation Lab" });
  await expect(labTab).toHaveAttribute("aria-selected", "true");
  await labTab.focus();
  await labTab.press("ArrowLeft");
  const inspectTab = page.getByRole("tab", { name: "Inspect evidence" });
  await expect(inspectTab).toBeFocused();
  await inspectTab.press("End");
  const telemetryTab = page.getByRole("tab", { name: "Telemetry investigation" });
  await expect(telemetryTab).toBeFocused();
  await telemetryTab.press("ArrowLeft");
  await expect(labTab).toBeFocused();
  const guidance = page.getByRole("tabpanel", { name: "Simulation Lab" });
  const steps = guidance.locator("ol");
  await expect(steps).toContainText("Run simulation. A passing run is your baseline");
  await expect(steps).toContainText("Follow the verdict link");
  await expect(steps).toContainText("Compare with baseline");
  await expect(steps).toContainText("Open evidence");
  const topic = guidance.locator("summary");
  await topic.filter({ hasText: "Faults and verification results" }).press("Enter");
  await expect(guidance.locator("details[open]")).toContainText("Stale telemetry reports the first SAFE measurement again in the next three records.");
  await topic.filter({ hasText: "Replay and baseline comparisons" }).press("Space");
  await expect(guidance.locator("details[open]")).toContainText("Choose a time in the Delivered column to move replay there.");
  await expect(guidance.locator("details[open]")).toContainText("both runs have a fresh measurement at the selected time.");
  await topic.filter({ hasText: "Saved runs" }).press("Enter");
  await expect(guidance.locator("details[open]")).toContainText("Cancel request stops the browser from waiting.");
  const quickStart = guidance.getByRole("link", { name: /Simulation Lab quick start and diagrams/ });
  await expect(quickStart).toHaveAttribute("href", /\/README\.md#run-an-eclipse-simulation$/);
  await expect(quickStart).toHaveAttribute("target", "_blank");
  await quickStart.scrollIntoViewIfNeeded();
  await expect(quickStart).toBeInViewport();
  const terminal = guidance.getByRole("link", { name: /Run or recheck from the terminal/ });
  await expect(terminal).toHaveAttribute("href", /\/simulation-verification\.md#run-and-replay$/);
  await terminal.scrollIntoViewIfNeeded();
  await expect(terminal).toBeInViewport();
});

for (const { width, parameterColumns } of [
  { width: 390, parameterColumns: 1 },
  { width: 768, parameterColumns: 2 },
  { width: 1440, parameterColumns: 3 },
] as const) {
  test(`Lab results stay readable at ${width}px in every theme and text size`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const lab = await openLab(page);
    await lab.getByRole("button", { name: "Run simulation" }).click();
    await expect(lab.getByRole("link", { name: "Verification PASS" })).toBeVisible();
    await lab.getByLabel("Fault profile").selectOption("stale_telemetry");
    await lab.getByRole("button", { name: "Run simulation" }).click();
    await lab.getByRole("button", { name: /PWR-003.*FAIL/ }).click();
    await lab.getByText("Scenario parameters", { exact: true }).click();
    await lab.getByText(/^Telemetry samples/).click();
    const metricIcons = lab.locator(".lab-metric-icon");
    const identity = lab.getByLabel("Displayed run");
    const metaIcons = identity.locator(".lab-meta-icon");
    await expect(metricIcons).toHaveCount(5);
    await expect(metaIcons).toHaveCount(6);
    await expect(identity.locator('dt:has(.lab-meta-icon[aria-hidden="true"][focusable="false"])')).toHaveText([
      "Scenario", "Fault profile", "Source", "Executed", "Simulation", "Verification",
    ]);
    await expect(identity.locator("dd").first()).toHaveText("Binary eclipse");
    await expect(lab.locator('.lab-section-icon[aria-hidden="true"][focusable="false"]')).toHaveCount(7);
    const parameters = lab.locator(".lab-parameter-list");
    await expect(parameters.locator('dt svg[aria-hidden="true"][focusable="false"]')).toHaveCount(9);
    await expect(lab.getByRole("button", { name: "Model guidance" })).toBeVisible();
    const rowStarts = Array.from({ length: Math.ceil(9 / parameterColumns) - 1 }, (_, i) => (i + 1) * parameterColumns);
    const eclipseLegend = lab.getByRole("list", { name: "Timeline markers" })
      .getByText("Eclipse 10:00–50:00", { exact: true });
    await expect(eclipseLegend.locator('svg[aria-hidden="true"][focusable="false"]')).toHaveCount(1);
    await expect(lab.getByRole("list", { name: "Timeline markers" }).getByText("Selected time", { exact: true })).toBeVisible();
    const eclipseTrack = lab.locator('.lab-state-segment[data-state="eclipse"]');
    const tableHeadings = lab.locator('.lab-table-heading-icon[aria-hidden="true"][focusable="false"]');
    await expect(tableHeadings).toHaveCount(5);
    if (width === 390) await expect(tableHeadings.first()).toBeHidden();
    if (width === 1440) await expect(tableHeadings.first()).toBeVisible();
    const sizedIcons = [
      { icon: metricIcons.first(), minimumRatio: 1.4 },
      { icon: metaIcons.first(), minimumRatio: 1.15 },
      { icon: lab.locator(".lab-section-icon").first(), minimumRatio: 1.05 },
      { icon: parameters.locator(".lab-parameter-icon").first(), minimumRatio: 1.2 },
      { icon: lab.locator(".lab-chart .lab-section-icon").first(), minimumRatio: 1.2 },
      { icon: lab.locator(".lab-state-icon").first(), minimumRatio: 1.1 },
    ];
    if (width === 1440) sizedIcons.push({ icon: tableHeadings.first(), minimumRatio: 0.95 });
    let iconProportions: number[] = [];

    const size = page.getByRole("combobox", { name: "Text size" });
    const readable = [
      ".lab-metric-flag", ".lab-metrics .lab-metric-value", ".lab-metric-baseline", ".lab-sample-status, .lab-held-note",
      '.lab-status[data-status="UNAVAILABLE"]', '.lab-status[data-status="FAIL"]', ".lab-compare-toggle",
      ".lab-state-axis", '.lab-state-segment[data-state="eclipse"] > span', '.lab-state-segment[data-state="sunlight"] > span',
      ".lab-timeline-key > li:first-child",
      ".lab-parameter-list dt", ".lab-parameter-value", ".lab-parameter-detail", ".lab-model-trigger", ".lab-model-access p",
      '.lab-telemetry-table tr[data-fresh="false"] td', '.lab-telemetry-table tr[aria-current="true"] td',
      ".lab-run-identity dt", ".lab-run-identity dd", ".lab-run-reference", ".lab-metrics dt", ".lab-sample-links .lab-muted",
    ];
    for (const [palette, scheme] of [["day", "light"], ["night", "dark"], ["system", "light"], ["system", "dark"]] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      await chooseTheme(page, palette);
      await expect(page.locator("html")).toHaveAttribute("data-theme", scheme === "dark" ? "night" : "day");
      for (const textSize of ["small", "medium", "large"]) {
        await size.selectOption(textSize);
        expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.offsetWidth)).toBe(0);
        const layout = await parameters.evaluate(list => ({
          columns: getComputedStyle(list).gridTemplateColumns.split(" ").length,
          width: list.getBoundingClientRect().width,
          dividers: [...list.children].flatMap((item, index) => {
            const rule = getComputedStyle(item, "::before");
            return rule.display === "block"
              ? [{ index, width: parseFloat(rule.inlineSize), thickness: rule.borderBlockStartWidth }]
              : [];
          }),
        }));
        expect(layout.columns).toBe(parameterColumns);
        expect(layout.dividers.map(divider => divider.index)).toEqual(rowStarts);
        for (const divider of layout.dividers) {
          expect(divider.width).toBeCloseTo(layout.width, 1);
          expect(divider.thickness).toBe("1px");
        }
        const iconSizes = await Promise.all(sizedIcons.map(({ icon }) => icon.evaluate(element => ({
          width: element.getBoundingClientRect().width,
          fontSize: parseFloat(getComputedStyle(element.parentElement!).fontSize),
        }))));
        const proportions = iconSizes.map(({ width, fontSize }) => width / fontSize);
        for (const [index, proportion] of proportions.entries()) {
          expect(proportion).toBeGreaterThanOrEqual(sizedIcons[index].minimumRatio);
          if (iconProportions.length) expect(proportion).toBeCloseTo(iconProportions[index], 2);
        }
        iconProportions = proportions;
        const [metricSize, metaSize] = iconSizes;
        expect(metaSize.width).toBeLessThan(metricSize.width);
        const eclipseShade = await eclipseTrack.evaluate(segment => getComputedStyle(segment).backgroundColor);
        await expect(lab.locator(".lab-eclipse-band").first()).toHaveCSS("fill", eclipseShade);
        await expect(eclipseLegend.locator("svg")).toHaveCSS("background-color", eclipseShade);
        const [mode, reference, cursor] = await Promise.all(
          [".lab-mode-line", ".lab-reference-line", ".lab-cursor-line"].map(selector =>
            lab.locator(selector).first().evaluate(element => getComputedStyle(element).strokeDasharray),
          ),
        );
        expect(new Set([mode, reference, cursor]).size).toBe(3);
        for (const selector of readable) {
          const ratios = await lab.locator(selector).evaluateAll(visibleTextContrast);
          // A narrow timeline segment omits its label even on a wide viewport
          // when enlarged text or a wider system font leaves insufficient space.
          if (selector.includes(".lab-state-segment")) {
            const segments = await lab.locator(selector).evaluateAll(labels => labels.map(label => {
              const segment = label.parentElement!;
              const style = getComputedStyle(segment);
              const contentWidth = segment.getBoundingClientRect().width
                - parseFloat(style.borderLeftWidth) - parseFloat(style.borderRightWidth);
              const minimum = 3.95 * parseFloat(getComputedStyle(document.documentElement).fontSize);
              return { fits: contentWidth > minimum + 1, visible: getComputedStyle(label).display !== "none" && getComputedStyle(label).visibility === "visible" };
            }));
            for (const [index, segment] of segments.entries()) {
              if (segment.fits) expect(segment.visible, `${selector} segment ${index}`).toBe(true);
            }
          } else {
            expect(ratios.length, selector).toBeGreaterThan(0);
          }
          for (const ratio of ratios) expect(ratio, `${selector} in ${palette} with ${textSize} text`).toBeGreaterThanOrEqual(4.5);
        }
        const actions = await lab.getByRole("group", { name: "Run evidence" }).locator("button, label")
          .evaluateAll(elements => elements.map(element => element.getBoundingClientRect().right));
        for (const right of actions) expect(right).toBeLessThanOrEqual(width);
      }
    }

    // Enlarging browser text preserves the proportions as well as the app preferences.
    await page.addStyleTag({ content: ":root { font-size: calc(200% * var(--text-scale)); }" });
    const iconGroups = [
      { selector: ".lab-metric-icon", ratio: 1.45 },
      { selector: ".lab-parameter-icon", ratio: 1.25 },
      { selector: ".lab-chart .lab-section-icon", ratio: 1.225 },
      { selector: ".lab-state-icon", ratio: 1.125 },
    ];
    for (const palette of ["day", "night"]) {
      await chooseTheme(page, palette);
      for (const textSize of ["small", "medium", "large"]) {
        await size.selectOption(textSize);
        for (const { selector, ratio } of iconGroups) {
          const proportions = await lab.locator(selector).evaluateAll(icons => icons.map(icon =>
            parseFloat(getComputedStyle(icon).inlineSize) / parseFloat(getComputedStyle(icon.parentElement!).fontSize),
          ));
          for (const proportion of proportions) expect(proportion, selector).toBeCloseTo(ratio, 2);
        }
        expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.offsetWidth)).toBe(0);
      }
    }

    // The replay, comparison and requirement controls work from the keyboard.
    const slider = lab.getByRole("slider", { name: "Simulation time" });
    await slider.focus();
    await page.keyboard.press("ArrowRight");
    await expect(slider).toHaveValue("2580");
    await page.keyboard.press("End");
    await expect(slider).toHaveValue("3600");
    const compare = lab.getByRole("checkbox", { name: "Compare with baseline" });
    await compare.focus();
    await page.keyboard.press("Space");
    await expect(compare).not.toBeChecked();
    await lab.getByRole("button", { name: /PWR-004.*UNAVAILABLE/ }).focus();
    await page.keyboard.press("Enter");
    await expect(slider).toHaveValue("2460");
    await expect(lab.getByRole("group", { name: "PWR-004 evidence" })).toBeVisible();
  });
}

test("keeps focus on Fault profile when the progress controls appear", async ({ page }) => {
  const lab = await openLab(page);
  const profile = lab.getByLabel("Fault profile");
  const run = lab.getByRole("button", { name: "Run simulation" });
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route(`**${RUN_PATH}`, async route => {
    const response = await route.fetch();
    await held;
    await route.fulfill({ response });
  });

  // Keep the 500 ms progress timer from racing keyboard navigation on slower machines.
  await page.clock.install();
  await page.clock.pauseAt(new Date(Date.now() + 60_000));
  try {
    await run.press("Enter");
    await page.keyboard.press("Shift+Tab");
    await expect(profile).toBeFocused();
    await page.clock.fastForward(500);
    await expect(lab.getByRole("button", { name: "Cancel request" })).toBeVisible();
    await expect(profile).toBeFocused();
    await profile.selectOption("payload_stuck_on");
  } finally {
    release();
    await page.clock.resume();
  }
  await expect(lab.getByRole("link", { name: "Verification PASS" })).toBeVisible();
  await expect(profile).toBeFocused();
  await expect(lab.locator(".lab-pending-note")).toContainText("Showing No fault. Run Payload stuck on");
});

test("returning to a pending simulation reveals the available cancellation action", async ({ page }) => {
  await page.setViewportSize({ width: 393, height: 640 });
  const lab = await openLab(page);
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route(`**${RUN_PATH}`, async route => {
    const response = await route.fetch();
    await held;
    await route.fulfill({ response });
  });
  try {
    await lab.getByRole("button", { name: "Run simulation" }).click();
    const cancel = lab.getByRole("button", { name: "Cancel request" });
    await expect(cancel).toBeVisible();
    for (const width of [393, 320]) {
      await page.getByRole("button", { name: "Show Verify observation" }).press("Enter");
      if (width === 320) {
        await page.setViewportSize({ width, height: 640 });
        await page.getByRole("combobox", { name: "Text size" }).selectOption("large");
        await page.addStyleTag({ content: ":root { font-size: calc(200% * var(--text-scale)); }" });
      }
      const choice = page.getByRole("button", { name: "Show Simulation Lab" });
      await choice.evaluate(el => el.scrollIntoView({ block: "end" }));
      await choice.press("Enter");
      const jump = page.getByRole("button", { name: "Go to controls" });
      if (await jump.count()) {
        await expect(jump).toBeInViewport({ ratio: 1 });
        await jump.press("Enter");
        await expect(cancel).toBeFocused();
      }
      await expect(cancel).toBeInViewport({ ratio: 1 });
    }
  } finally {
    release();
  }
  await expect(lab.getByRole("link", { name: "Verification PASS" })).toBeVisible();
});

test("shows Cancel request only for a run that is still pending", async ({ page }) => {
  const lab = await openLab(page);
  const run = lab.getByRole("button", { name: /^(Run simulation|Running…)$/ });
  const cancel = lab.getByRole("button", { name: "Cancel request" });
  // Record any Cancel request button, however briefly it appears.
  await page.evaluate(() => {
    const seen = { cancel: false };
    Object.assign(window, { seen });
    new MutationObserver(() => {
      seen.cancel ||= [...document.querySelectorAll("button")].some(button => button.textContent === "Cancel request");
    }).observe(document.body, { childList: true, subtree: true });
  });

  // A prompt response leaves the form unchanged until the result appears.
  const saved = await (await page.request.post(RUN_PATH, {
    data: { scenario_id: "eps_eclipse", fault_profile: "none" },
  })).text();
  await page.route(`**${RUN_PATH}`, route => route.fulfill({ status: 200, contentType: "application/json", body: saved }));
  await run.click();
  await expect(lab.getByRole("link", { name: "Verification PASS" })).toBeVisible();
  await page.waitForTimeout(700);
  expect(await page.evaluate(() => (window as unknown as { seen: { cancel: boolean } }).seen.cancel)).toBe(false);

  // A slow response offers Cancel request after the short delay.
  await page.unroute(`**${RUN_PATH}`);
  await page.route(`**${RUN_PATH}`, async route => {
    await new Promise(resolve => setTimeout(resolve, 3_000));
    await route.continue().catch(() => undefined);
  });
  await lab.getByLabel("Fault profile").selectOption("payload_stuck_on");
  await run.click();
  await expect(cancel).toBeVisible();
  await expect(run).toHaveText("Running…");
  await expect(lab.getByText("Showing the previous run.")).toBeVisible();
  await cancel.click();
  await expect(cancel).toHaveCount(0);
  await expect(lab.getByRole("status")).toHaveText("Request cancelled.");
  await expect(run).toBeFocused();
  await expect(lab.getByRole("link", { name: "Verification PASS" })).toBeVisible();
});

for (const motion of ["reduce", "no-preference"] as const) {
  test(`brings a finished run into view and focuses its heading with ${motion} motion`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: motion });
    await page.setViewportSize({ width: 390, height: 700 });
    const lab = await openLab(page);
    const heading = lab.getByRole("heading", { name: "Run result" });
    const runButton = lab.getByRole("button", { name: "Run simulation" });
    await runButton.scrollIntoViewIfNeeded();
    const before = await page.evaluate(() => window.scrollY);
    // The result starts below the run form, outside the window.
    await expect(heading).toHaveCount(0);

    await runButton.click();
    await expect(heading).toBeFocused();
    // Smooth movement takes a moment; reduced motion jumps at once.
    await expect(heading).toBeInViewport();
    await expect.poll(async () => (await heading.boundingBox())!.y).toBeLessThan(200);
    expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(before);
    await expect(heading).toHaveCSS("outline-style", "solid");
  });
}

test("does not scroll when the user moves elsewhere before the run finishes", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 390, height: 700 });
  const lab = await openLab(page);
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  // Keep the real Python response; delay only its delivery to the browser.
  await page.route(`**${RUN_PATH}`, async route => {
    const reply = await route.fetch();
    await gate;
    await route.fulfill({ response: reply });
  });

  await lab.getByRole("button", { name: "Run simulation" }).click();
  const theme = themeControl(page);
  await theme.focus();
  const scrollY = await page.evaluate(() => window.scrollY);
  const responded = page.waitForResponse(reply => new URL(reply.url()).pathname === RUN_PATH);
  release();
  await (await responded).finished();

  await expect(lab.getByRole("link", { name: "Verification PASS" })).toBeVisible();
  expect(await page.evaluate(() => window.scrollY)).toBe(scrollY);
  await expect(theme).toBeFocused();
  await expect(lab.getByRole("heading", { name: "Run result" })).not.toBeFocused();
});

async function expectFocusOutlineInView(indicator: Locator) {
  await expect(indicator).toBeInViewport({ ratio: 1 });
  await expect(indicator).toHaveCSS("outline-style", "solid");
  await expect(indicator).not.toHaveCSS("outline-width", "0px");
  const clearance = await indicator.evaluate(node => {
    const style = getComputedStyle(node);
    const edge = parseFloat(style.outlineOffset) + parseFloat(style.outlineWidth);
    const bounds = node.getBoundingClientRect();
    return Math.min(bounds.top, innerHeight - bounds.bottom, bounds.left, innerWidth - bounds.right) - edge;
  });
  expect(clearance).toBeGreaterThanOrEqual(0);
}

for (const { source, focus, motion, enlarged } of [
  { source: "simulation", focus: "requirement", motion: "reduce", enlarged: false },
  { source: "simulation", focus: "requirement", motion: "no-preference", enlarged: false },
  { source: "file", focus: "requirement", motion: "reduce", enlarged: false },
  { source: "simulation", focus: "export", motion: "reduce", enlarged: false },
  { source: "simulation", focus: "export", motion: "no-preference", enlarged: true },
  { source: "simulation", focus: "retained comparison", motion: "reduce", enlarged: true },
  { source: "file", focus: "export", motion: "reduce", enlarged: true },
  { source: "file", focus: "retained comparison", motion: "reduce", enlarged: true },
  { source: "simulation", focus: "comparison", motion: "reduce", enlarged: false },
] as const) {
  test(`keeps keyboard focus on run replacement from ${source} with focus on ${focus} (${motion})`, async ({ page, browserName }) => {
    await page.emulateMedia({ reducedMotion: motion });
    const viewport = source === "file" ? { width: 1280, height: 850 } : { width: 393, height: 640 };
    await page.setViewportSize(enlarged ? { width: 320, height: 400 } : viewport);
    const lab = await openLab(page);
    if (enlarged) await page.addStyleTag({ content: ":root { font-size: 200%; }" });
    const run = lab.getByRole("button", { name: "Run simulation" });
    await run.click();
    await expect(lab.getByRole("link", { name: "Verification PASS" })).toBeVisible();

    const profile = lab.getByLabel("Fault profile");
    const compare = lab.getByRole("checkbox", { name: "Compare with baseline" });
    if (focus === "comparison" || focus === "retained comparison") {
      // Another fault keeps the checkbox. Returning to No fault removes it.
      await profile.selectOption("stale_telemetry");
      await run.click();
      await expect(compare).toBeVisible();
    }

    const endpoint = source === "simulation" ? RUN_PATH : OPEN_PATH;
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    // Let FastAPI check the new run while the reader can still use the old one.
    await page.route(`**${endpoint}`, async route => {
      const response = await route.fetch();
      await held;
      await route.fulfill({ response });
    });
    const exportButton = lab.getByRole("button", { name: "Export evidence" });
    const restored = await lab.evaluateHandle(region => {
      const position = { visible: false };
      region.addEventListener("focusin", ({ target }) => {
        if (!(target instanceof HTMLHeadingElement)) return;
        // Measure after the Lab restores focus, before a smooth scroll can advance.
        queueMicrotask(() => {
          const { top, bottom } = target.getBoundingClientRect();
          position.visible = top >= 0 && bottom <= innerHeight;
        });
      });
      return position;
    });
    const retained = focus === "export" || focus === "retained comparison";
    const indicator = focus === "retained comparison" ? lab.locator(".lab-compare-toggle") : exportButton;
    try {
      if (source === "simulation") {
        await profile.selectOption(focus === "comparison" ? "none" : "payload_stuck_on");
        await run.click();
      } else {
        const saved = await page.request.post(RUN_PATH, {
          data: { scenario_id: "eps_eclipse", fault_profile: "payload_stuck_on" },
        });
        await expect(saved).toBeOK();
        await lab.getByLabel("Run evidence file", { exact: true }).setInputFiles({
          name: "run.json", mimeType: "application/json", buffer: await saved.body(),
        });
      }

      await expect(lab.getByRole("status")).toHaveText(source === "simulation"
        ? "Running simulation." : "Checking saved run evidence.");
      if (retained) {
        const cancel = lab.getByRole("button", { name: "Cancel request" });
        await expect(cancel).toBeVisible();
        // Enter the evidence controls by keyboard so the focus outline is visible.
        const tab = browserName === "webkit" && process.platform === "darwin" ? "Alt+Tab" : "Tab";
        await cancel.press(tab);
        if (focus === "retained comparison") await page.keyboard.press(tab);
        await expect(focus === "export" ? exportButton : compare).toBeFocused();
        if (enlarged) await indicator.evaluate(node => node.scrollIntoView({ block: "center" }));
      } else {
        const target = focus === "comparison" ? compare : lab.getByRole("button", { name: /^PWR-002/ });
        await target.scrollIntoViewIfNeeded();
        await target.focus();
        await expect(target).toBeFocused();
      }
      if (retained) await expect(indicator).toBeInViewport({ ratio: 1 });
      if (motion === "no-preference" && !retained) {
        await expect(lab.getByRole("heading", { name: "Run result" })).not.toBeInViewport();
      }
    } finally {
      release();
    }

    const verdict = focus === "comparison" ? "Verification PASS" : "Verification FAIL";
    // Both fault profiles fail. The verdict alone cannot identify the replacement.
    await expect(lab.getByLabel("Displayed run")).toContainText(
      focus === "comparison" ? "No fault" : "Payload stuck on",
    );
    await expect(lab.getByRole("link", { name: verdict })).toBeVisible();
    const heading = lab.getByRole("heading", { name: source === "file" ? "Reopened run" : "Run result" });
    if (retained) {
      await expect(focus === "export" ? exportButton : compare).toBeFocused();
    } else {
      await expect(heading).toBeFocused();
      expect((await restored.jsonValue()).visible).toBe(true);
    }
    await expectFocusOutlineInView(retained ? indicator : heading);
  });
}

for (const source of ["simulation", "file"] as const) {
  for (const focus of ["export", "comparison"] as const) {
    test(`keeps the focused ${focus} control in view after a failed ${source} request`, async ({ page, browserName }) => {
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.setViewportSize({ width: 320, height: 400 });
      const lab = await openLab(page);
      await page.addStyleTag({ content: ":root { font-size: 200%; }" });
      const run = lab.getByRole("button", { name: "Run simulation" });
      const profile = lab.getByLabel("Fault profile");
      await run.click();
      await expect(lab.getByRole("link", { name: "Verification PASS" })).toBeVisible();
      const compare = lab.getByRole("checkbox", { name: "Compare with baseline" });
      if (focus === "comparison") {
        await profile.selectOption("stale_telemetry");
        await run.click();
        await expect(compare).toBeVisible();
      }
      const displayed = lab.getByLabel("Displayed run");
      const previousIdentity = await displayed.innerText();
      const time = lab.getByRole("slider", { name: "Simulation time" });
      await time.press("ArrowLeft");
      await expect(time).toHaveValue("3540");

      const target = focus === "export" ? lab.getByRole("button", { name: "Export evidence" }) : compare;
      const indicator = focus === "export" ? target : lab.locator(".lab-compare-toggle");
      let release!: () => void;
      const held = new Promise<void>(resolve => { release = resolve; });
      await page.route(`**${source === "simulation" ? RUN_PATH : OPEN_PATH}`, async route => {
        if (source === "simulation") {
          await held;
          await route.abort("connectionrefused");
        } else {
          // FastAPI rejects invalid JSON. Hold the response while the reader uses the old run.
          const response = await route.fetch();
          expect(response.status()).toBe(422);
          await held;
          await route.fulfill({ response });
        }
      });

      const cancel = lab.getByRole("button", { name: "Cancel request" });
      try {
        if (source === "simulation") {
          await profile.selectOption("payload_stuck_on");
          await run.click();
        } else {
          await lab.getByLabel("Run evidence file", { exact: true }).setInputFiles({
            name: "invalid.json", mimeType: "application/json", buffer: Buffer.from("{bad json", "utf8"),
          });
        }
        await expect(cancel).toBeVisible();
        const tab = browserName === "webkit" && process.platform === "darwin" ? "Alt+Tab" : "Tab";
        await cancel.press(tab);
        if (focus === "comparison") await page.keyboard.press(tab);
        await expect(target).toBeFocused();
        // Expose the layout shift when the progress controls above the focused action disappear.
        await indicator.evaluate(node => node.scrollIntoView({ block: "start", behavior: "instant" }));
        await expectFocusOutlineInView(indicator);
      } finally {
        release();
      }

      await expect(lab.getByRole("alert")).toContainText(
        source === "simulation" ? "The simulation service could not be reached." : "The server could not validate this run evidence.",
      );
      await expect(cancel).toHaveCount(0);
      await expect(displayed).toHaveText(previousIdentity, { useInnerText: true });
      await expect(time).toHaveValue("3540");
      await expect(target).toBeFocused();
      await expectFocusOutlineInView(indicator);
    });
  }
}

test.describe("zoomed run replacement", () => {
  test.skip(({ browserName }) => browserName !== "chromium", "Pinch zoom emulation uses Chromium's DevTools Protocol.");
  test.use({ viewport: { width: 393, height: 640 }, isMobile: true, hasTouch: true });

  test("keeps the panned position when the focused evidence button is outside the visible viewport", async ({ page, context }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    const lab = await openLab(page);
    const run = lab.getByRole("button", { name: "Run simulation" });
    await run.click();
    await expect(lab.getByRole("link", { name: "Verification PASS" })).toBeVisible();
    await lab.getByLabel("Fault profile").selectOption("payload_stuck_on");

    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    await page.route(`**${RUN_PATH}`, async route => {
      const response = await route.fetch();
      await held;
      await route.fulfill({ response });
    });
    const button = lab.getByRole("button", { name: "Export evidence" });
    const position = () => button.evaluate(async node => {
      // Include any layout or viewport adjustment triggered by the response or the pan.
      await new Promise<void>(resolve => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
      });
      const { bottom } = node.getBoundingClientRect();
      const { offsetTop, pageTop, pageLeft } = window.visualViewport!;
      return { bottom, offsetTop, pageTop, pageLeft };
    });
    let before: Awaited<ReturnType<typeof position>>;
    try {
      await run.click();
      const cancel = lab.getByRole("button", { name: "Cancel request" });
      await expect(cancel).toBeVisible();
      await cancel.press("Tab");
      await expect(button).toBeFocused();
      const session = await context.newCDPSession(page);
      await session.send("Emulation.setPageScaleFactor", { pageScaleFactor: 2 });
      await expect.poll(() => page.evaluate(() => window.visualViewport?.scale)).toBe(2);
      await button.evaluate(node => {
        window.scrollBy({ top: node.getBoundingClientRect().top - 50, behavior: "instant" });
      });
      // Pan past the button while it still intersects the layout viewport.
      await page.mouse.move(90, 200);
      await page.mouse.wheel(0, 320);
      await expect.poll(async () => {
        const { bottom, offsetTop } = await position();
        return bottom > 0 && bottom < offsetTop;
      }).toBe(true);
      await expect(button).toBeFocused();
      before = await position();
      expect(before.bottom).toBeGreaterThan(0);
      expect(before.bottom).toBeLessThan(before.offsetTop);
    } finally {
      release();
    }

    await expect(lab.getByLabel("Displayed run")).toContainText("Payload stuck on");
    await expect(button).toBeFocused();
    const after = await position();
    expect(after.bottom).toBeLessThan(after.offsetTop);
    expect(after.pageTop).toBe(before.pageTop);
    expect(after.pageLeft).toBe(before.pageLeft);
  });
});

test("says the service is unreachable instead of reporting incompatible evidence", async ({ page }) => {
  const lab = await openLab(page);
  const run = lab.getByRole("button", { name: "Run simulation" });
  const unreachable = "The simulation service could not be reached. Check that the server is running and try again.";

  // A development proxy or gateway answers for a missing server with a plain-text 502.
  await page.route(`**${RUN_PATH}`, route => route.fulfill({
    status: 502, contentType: "text/plain", body: "Bad Gateway",
  }));
  await run.click();
  await expect(lab.getByRole("alert")).toHaveText(unreachable);
  await expect(lab.getByRole("link", { name: /^Verification/ })).toHaveCount(0);

  // The same message covers a connection that fails outright.
  await page.unroute(`**${RUN_PATH}`);
  await page.route(`**${RUN_PATH}`, route => route.abort("connectionrefused"));
  await run.click();
  await expect(lab.getByRole("alert")).toHaveText(unreachable);

  // Nothing was run, so the same request works as soon as the service answers.
  await page.unroute(`**${RUN_PATH}`);
  await expect(run).toHaveAttribute("aria-disabled", "false");
  await run.click();
  await expect(lab.getByRole("link", { name: "Verification PASS" })).toBeVisible();
  await expect(lab.getByRole("alert")).toHaveCount(0);
});

test("keeps the completed run readable and wraps timing between sentences", async ({ page }) => {
  const lab = await openLab(page);
  const run = lab.getByRole("button", { name: "Run simulation" });
  await run.click();
  await expect(lab.getByRole("link", { name: "Verification PASS" })).toBeVisible();
  for (const theme of ["day", "night"]) {
    await chooseTheme(page, theme);
    await run.hover();
    expect((await run.evaluateAll(visibleTextContrast))[0]).toBeGreaterThanOrEqual(4.5);
    await page.mouse.down();
    expect((await run.evaluateAll(visibleTextContrast))[0]).toBeGreaterThanOrEqual(4.5);
    await page.mouse.up();
  }

  const slider = lab.getByRole("slider", { name: "Simulation time" });
  await slider.fill("2340");
  await expect(lab.locator(".lab-sample-status")).toHaveText("Measured and reported at 39:00. Net power applies until 40:00.");
  for (const width of [393, 1024]) {
    await page.setViewportSize({ width, height: 852 });
    const [measurement, interval] = await lab.locator(".lab-sample-status span").evaluateAll(nodes =>
      nodes.map(node => node.getBoundingClientRect()));
    if (width === 393) expect(interval.top).toBeGreaterThanOrEqual(measurement.bottom - 1);
    else expect(interval.top).toBeCloseTo(measurement.top);
  }
});

test.describe("telemetry text and verdict layout", () => {
  async function expectReadingGroups(lab: Locator) {
    // Measure the rendered text, including groups with nested markup, against
    // the space inside the card or supporting record. Allow wrapping when a
    // complete phrase would be wider than that space.
    const split = await lab.locator(".lab-metrics dd, .lab-sample-links .lab-muted").evaluateAll(elements => {
      const patterns = [
        /[+−-]?[\d,.]+\s+(?:Wh|W|J|s)\b/g,
        /\(payload [\d,.]+\s+W\)/g,
        /[\d,.]+% of capacity/g,
        /(?:Base |\+ payload )[\d,.]+\s+W/g,
        /Δ\s+[+−-]?[\d,.]+\s+(?:Wh|W|J)\b/g,
        /no difference|difference unavailable/g,
      ];
      return elements.flatMap(element => {
        const textNodes: Text[] = [];
        const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
        for (let node = walker.nextNode(); node; node = walker.nextNode()) textNodes.push(node as Text);
        const text = textNodes.map(node => node.data).join("");
        const available = element.getBoundingClientRect().width;
        return patterns.flatMap(pattern => [...text.matchAll(pattern)].flatMap(match => {
          const ranges: Range[] = [];
          let offset = 0;
          for (const node of textNodes) {
            const start = Math.max(0, match.index - offset);
            const end = Math.min(node.length, match.index + match[0].length - offset);
            if (start < end) {
              const range = document.createRange();
              range.setStart(node, start);
              range.setEnd(node, end);
              ranges.push(range);
            }
            offset += node.length;
          }
          const lines = new Set(ranges.flatMap(range => [...range.getClientRects()].map(rect => Math.round(rect.top))));
          if (lines.size <= 1) return [];

          // A space lost at a line break is missing from the rendered rectangles.
          // Measure the complete phrase without wrapping in its own text style.
          const probe = document.createElement("span");
          probe.style.cssText = "position: absolute; visibility: hidden; white-space: nowrap;";
          probe.textContent = match[0];
          ranges[0].startContainer.parentElement!.append(probe);
          const width = probe.getBoundingClientRect().width;
          probe.remove();
          return width <= available ? [match[0]] : [];
        }));
      });
    });
    expect(split).toEqual([]);
  }

  async function expectVerdictLayout(lab: Locator, expected?: "beside" | "below") {
    const summary = lab.locator(".lab-requirements > .lab-check-hint:has(.lab-status)");
    const { badge, lines, bounds, sideBySide } = await summary.evaluate(element => {
      const badge = element.querySelector(".lab-status")!.getBoundingClientRect();
      const explanation = element.querySelector(":scope > span")!;
      const range = document.createRange();
      range.selectNodeContents(explanation);
      const bounds = element.getBoundingClientRect();
      const gap = parseFloat(getComputedStyle(element).columnGap);
      // The verdict may wrap below the badge at the same viewport width
      // when a longer badge or wider font leaves less room for the explanation.
      const explanationBasis = parseFloat(getComputedStyle(explanation).flexBasis);
      return {
        badge, lines: [...range.getClientRects()], bounds,
        sideBySide: badge.width + gap + explanationBasis <= bounds.width,
      };
    });
    expect(lines.length).toBeGreaterThan(0);
    for (const line of lines) {
      expect(line.left).toBeCloseTo(lines[0].left, 0);
      expect(line.right).toBeLessThanOrEqual(bounds.right);
    }
    // Keep explicit expectations at the wide and enlarged layout extremes.
    if (expected ? expected === "beside" : sideBySide) {
      expect(lines[0].left).toBeGreaterThan(badge.right);
      expect(lines[0].top).toBeLessThan(badge.bottom);
    } else {
      expect(lines[0].top).toBeGreaterThanOrEqual(badge.bottom - 1);
    }
  }

  // Keep each profile independent so its full layout matrix has its own test budget.
  for (const [profile, label] of [
    ["none", "No fault"], ["payload_stuck_on", "Payload stuck on"], ["stale_telemetry", "Stale telemetry"],
  ]) {
    test(`keeps telemetry text and verdict explanations readable for ${label}`, async ({ page }) => {
      test.setTimeout(90_000);
      const lab = await openLab(page);
      const run = lab.getByRole("button", { name: "Run simulation" });
      const fault = lab.getByLabel("Fault profile");
      const slider = lab.getByRole("slider", { name: "Simulation time" });
      const compare = lab.getByRole("checkbox", { name: "Compare with baseline" });

      await page.addStyleTag({ content: ':root { font-family: "DejaVu Sans", system-ui, sans-serif; }' });

      const layouts = [
        { width: 1440, size: "medium", scale: 100, theme: "day" },
        { width: 1280, size: "large", scale: 100, theme: "night" },
        { width: 1024, size: "medium", scale: 100, theme: "day" },
        { width: 820, size: "large", scale: 100, theme: "night" },
        { width: 744, size: "small", scale: 100, theme: "day" },
        { width: 393, size: "medium", scale: 100, theme: "night" },
        { width: 320, size: "large", scale: 200, theme: "day" },
      ] as const;

      // Each fault case needs its own passing run for the comparison.
      if (profile !== "none") {
        await fault.selectOption("none");
        await run.click();
        await expect(lab.getByRole("link", { name: "Verification PASS" })).toBeVisible();
      }
      await fault.selectOption(profile);
      await run.click();
      await expect(lab.getByRole("link", { name: profile === "none" ? "Verification PASS" : "Verification FAIL" })).toBeVisible();
      await expect(lab.getByLabel("Displayed run").getByText(label, { exact: true })).toBeVisible();
      await lab.getByRole("button", { name: /PWR-004/ }).click();
      for (const { width, size, scale, theme } of layouts) {
        await page.setViewportSize({ width, height: 900 });
        await page.getByRole("combobox", { name: "Text size" }).selectOption(size);
        await chooseTheme(page, theme);
        await page.locator("html").evaluate((root, scale) => {
          root.style.fontSize = `calc(${scale}% * var(--text-scale))`;
        }, scale);
        for (const checked of profile === "none" ? [false] : [false, true]) {
          if (profile !== "none") {
            // After a resize, WebKit can scroll between locating the checkbox
            // and clicking it. Space toggles the focused control by keyboard.
            await compare.press("Space");
            await expect(compare).toBeChecked({ checked });
          }
          await expect(lab.locator(".lab-metric-baseline")).toHaveCount(checked ? 5 : 0);
          for (const time of profile === "stale_telemetry" ? [2400, 2460, 2520, 2640, 3600] : [2400, 2520, 3600]) {
            await slider.fill(String(time));
            const stale = profile === "stale_telemetry" && (time === 2460 || time === 2520);
            await expect(lab.locator(".lab-metrics")).toHaveAttribute("data-state", stale ? "stale" : "fresh");
            if (time === 3600) await expect(lab.getByText("Final record of this run.")).toBeVisible();
            await expectReadingGroups(lab);
            await expectVerdictLayout(lab, width === 1440 ? "beside" : scale === 200 ? "below" : undefined);
            expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.offsetWidth)).toBe(0);
          }
        }
      }
    });
  }

  test("keeps the historical inconclusive verdict explanation readable", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const lab = await openLab(page);
    await page.addStyleTag({ content: ':root { font-family: "DejaVu Sans", system-ui, sans-serif; }' });
    await page.getByRole("combobox", { name: "Text size" }).selectOption("large");
    // The supported earlier rules can produce a genuine inconclusive result.
    await lab.getByLabel("Run evidence file").setInputFiles({
      name: "gap-60s.json", mimeType: "application/json",
      buffer: await readFile(new URL("../../tests/fixtures/eps-v1/gap-60s.json", import.meta.url)),
    });
    await expect(lab.getByRole("link", { name: "Verification INCONCLUSIVE" })).toBeVisible();
    for (const width of [1440, 393, 320]) {
      await page.setViewportSize({ width, height: 900 });
      if (width === 320) await page.addStyleTag({ content: ":root { font-size: calc(200% * var(--text-scale)); }" });
      await expectVerdictLayout(lab, width === 1440 ? "beside" : width === 320 ? "below" : undefined);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.offsetWidth)).toBe(0);
    }
  });
});

test("reopens both scenarios against the recorded settings and re-exports the canonical bytes", async ({ page }) => {
  const lab = await openLab(page, "initial");
  const scenario = lab.getByRole("combobox", { name: "Scenario", exact: true });
  const replay = lab.getByRole("figure", { name: "Eclipse replay" });
  async function exportedBytes() {
    const download = page.waitForEvent("download");
    await lab.getByRole("button", { name: "Export evidence" }).click();
    return readFile(await (await download).path());
  }

  for (const [id, label, version, phase, power] of [
    ["eps_eclipse_partial_shadow", "Partial-shadow eclipse", 3, "Partial shadow", 50],
    ["eps_eclipse", "Binary eclipse", 2, "In eclipse", 0],
  ] as const) {
    // First run uses the untouched form. The other scenario was selected before reopening.
    await expect(scenario).toHaveValue(id);
    await expect(lab.getByLabel("Fault profile")).toHaveValue("none");
    const response = page.waitForResponse(reply => new URL(reply.url()).pathname === RUN_PATH);
    await lab.getByRole("button", { name: "Run simulation" }).click();
    await expect(lab.getByRole("heading", { name: "Run result" })).toBeVisible();
    const saved = await exportedBytes();
    const reply = await response;
    expect(reply.request().postDataJSON()).toEqual({ scenario_id: id, fault_profile: "none" });
    expect(saved).toEqual(await reply.body());

    const next = id === "eps_eclipse" ? "eps_eclipse_partial_shadow" : "eps_eclipse";
    await scenario.selectOption(next);
    await expect(lab.getByLabel("Displayed run")).toContainText(label);
    await lab.getByLabel("Fault profile").selectOption("payload_stuck_on");
    await lab.getByLabel("Run evidence file").setInputFiles({
      name: "saved.json", mimeType: "application/json", buffer: saved,
    });
    await expect(lab.getByRole("heading", { name: "Reopened run" })).toBeVisible();
    const identity = lab.getByLabel("Displayed run");
    await expect(identity).toContainText(label);
    await expect(scenario).toHaveValue(next);
    await expect(lab.getByLabel("Fault profile")).toHaveValue("payload_stuck_on");
    await expect(identity).toContainText("No fault");
    await expect(identity).toContainText(`Requirements v${version}`);
    await expect(lab.getByRole("link", { name: "Verification PASS" })).toBeVisible();
    await lab.getByRole("slider", { name: "Simulation time" }).fill("600");
    await expect(replay).toContainText(`Solar ${power} W`);
    if (version === 3) await expect(replay).toContainText("50 W of 60 W (about 83%)");
    else await expect(replay).toContainText("0 W of 60 W (0%)");
    await expect(replay.locator(".lab-replay-phase")).toHaveText(phase);
    expect(await exportedBytes()).toEqual(saved);
    await lab.getByLabel("Fault profile").selectOption("none");
  }
});

test("keeps Binary eclipse power independent of stale and incorrect solar readings", async ({ page }) => {
  const lab = await openLab(page, "initial");
  const original = await page.request.post(RUN_PATH, { data: { scenario_id: "eps_eclipse", fault_profile: "none" } });
  expect(original.status()).toBe(200);
  const bytes = await original.body();
  const file = lab.getByLabel("Run evidence file");
  const replay = lab.getByRole("figure", { name: "Eclipse replay" });
  const disc = replay.locator(".lab-solar-disc");

  await file.setInputFiles({
    name: "stale-entry.json", mimeType: "application/json", buffer: withEditedDeliveries(bytes, { 600: { copyFrom: 540 } }),
  });
  await expect(lab.getByRole("link", { name: "Verification INCONCLUSIVE" })).toBeVisible();
  await lab.getByRole("button", { name: /PWR-001.*UNAVAILABLE/ }).click();
  await expect(lab.getByRole("slider")).toHaveValue("600");
  await expect(replay).toContainText("Measured 09:00");
  await expect(replay).toContainText("Age 60 s");
  await expect(replay).toContainText("Within age limit");
  await expect(replay).toContainText("No fresh state");
  await expect(replay).not.toContainText(/Solar|SAFE|NOMINAL/);
  await expect(disc).toContainText("0 W of 60 W (0%)");

  await file.setInputFiles({
    name: "final.json", mimeType: "application/json", buffer: withEditedDeliveries(bytes, { 3600: { solar_power_w: 59 } }),
  });
  await expect(lab.getByRole("link", { name: "Verification FAIL" })).toBeVisible();
  await lab.getByRole("button", { name: /PWR-001.*FAIL/ }).click();
  await expect(lab.getByRole("slider")).toHaveValue("3600");
  await expect(replay).toContainText("Solar 59 W");
  await expect(replay).toContainText("No next interval");
  await expect(disc).toContainText("60 W of 60 W (100%)");
  await expect(lab.getByRole("group", { name: "PWR-001 evidence" })).toContainText("The scenario calls for 60 W.");
});

test("keeps a repeated umbra reading and a solar fault separate from scheduled illumination", async ({ page }) => {
  const lab = await openLab(page, "initial");
  const original = await page.request.post(RUN_PATH, {
    data: { scenario_id: "eps_eclipse_partial_shadow", fault_profile: "none" },
  });
  expect(original.status()).toBe(200);
  // One watt less from 49:00 to 50:00 leaves every subsequent reading 60 J lower.
  // Keep the balance consistent so the check can cite the incorrect solar reading alone.
  const buffer = withEditedDeliveries(await original.body(), {
    2820: { copyFrom: 2760 },
    2940: { solar_power_w: 49 },
    ...Object.fromEntries(Array.from({ length: 11 }, (_, i) => [
      3000 + 60 * i, { battery_energy_j: 109_140 + 3000 * i },
    ])),
  });
  await lab.getByLabel("Run evidence file").setInputFiles({ name: "solar.json", mimeType: "application/json", buffer });
  const replay = lab.getByRole("figure", { name: "Eclipse replay" });
  await lab.getByRole("button", { name: /PWR-001.*FAIL/ }).click();
  await expect(lab.getByRole("slider")).toHaveValue("2940");
  await expect(replay.locator(".lab-replay-phase")).toHaveText("Partial shadow");
  await expect(replay).toContainText("Solar 49 W");
  await expect(replay).toContainText("50 W of 60 W (about 83%)");
  await expect(lab.getByRole("group", { name: "PWR-001 evidence" })).toContainText("The scenario calls for 50 W.");
  await lab.getByText(/^Telemetry samples/, { exact: false }).click();
  await lab.getByRole("button", { name: "Show 47:00 in the plots" }).click();
  await expect(replay.locator(".lab-replay-phase")).toHaveText("Partial shadow");
  await expect(replay).toContainText("Measured 46:00");
  await expect(replay).toContainText("Age 60 s");
  await expect(replay).toContainText("Within age limit");
  await expect(replay).toContainText("No fresh state");
  await expect(replay).not.toContainText("Solar");
  await expect(replay).toContainText("10 W of 60 W (about 17%)");
});

test("keeps the replay layout stable across a stale report at full-shadow entry", async ({ page }) => {
  const lab = await openLab(page, "initial");
  const original = await page.request.post(RUN_PATH, {
    data: { scenario_id: "eps_eclipse_partial_shadow", fault_profile: "none" },
  });
  expect(original.status()).toBe(200);
  const buffer = withEditedDeliveries(await original.body(), { 780: { copyFrom: 720 } });
  await lab.getByLabel("Run evidence file").setInputFiles({ name: "stale.json", mimeType: "application/json", buffer });
  await expect(lab.getByRole("link", { name: "Verification INCONCLUSIVE" })).toBeVisible();

  await page.setViewportSize({ width: 320, height: 900 });
  await page.getByRole("combobox", { name: "Text size" }).selectOption("large");
  await page.addStyleTag({ content: ":root { font-size: calc(200% * var(--text-scale)); }" });
  await lab.getByRole("button", { name: /PWR-001.*UNAVAILABLE/ }).click();
  const replay = lab.getByRole("figure", { name: "Eclipse replay" });
  const slider = lab.getByRole("slider");
  const disc = replay.locator(".lab-solar-disc");
  await expect(slider).toHaveValue("780");
  await expect(replay).toContainText("Measured 12:00");
  await expect(replay).toContainText("Age 60 s");
  await expect(replay).toContainText("Within age limit");
  await expect(replay).toContainText("No fresh state");
  await expect(replay).not.toContainText(/Solar|SAFE|NOMINAL/);
  await expect(disc).toContainText("0 W of 60 W (0%)");
  const height = await replay.evaluate(node => node.clientHeight);
  await slider.press("ArrowLeft");
  await expect(slider).toBeFocused();
  await expect(slider).toHaveValue("720");
  await expect(replay).toContainText("Solar 10 W");
  await expect(disc).toContainText("10 W of 60 W (about 17%)");
  expect(await replay.evaluate(node => node.clientHeight)).toBe(height);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
});
