import { readFileSync } from "node:fs";

import { expect, test } from "@playwright/test";

const cases = [
  { workflow: "verification", type: "Observation", file: "accepted.json", action: "Verify observation", heading: "Verified execution", outcome: "Verification outcome: PASS" },
  { workflow: "inspection", type: "Observation", file: "accepted.json", action: "Inspect evidence", heading: "Observation details", outcome: null },
  { workflow: "inspection", type: "Verified execution", file: "failed-execution.json", action: "Inspect evidence", heading: "Verified execution", outcome: "Verification outcome: FAIL" },
  { workflow: "inspection", type: "Verified execution sequence", file: "discontinuous-sequence.json", action: "Inspect evidence", heading: "Verified execution sequence", outcome: "Sequence outcome: FAIL" },
] as const;

for (const viewport of [{ width: 1280, height: 800 }, { width: 320, height: 600 }]) {
  for (const example of cases) {
    test(`${example.action} cancels ${example.type} and retries by keyboard at ${viewport.width}px`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.goto("/");
      if (example.workflow === "inspection") {
        await page.getByRole("button", { name: "Show Inspect evidence" }).click();
        await page.getByRole("radio", { name: example.type, exact: true }).check();
      } else {
        await page.getByLabel("Execution ID", { exact: true }).fill("cancel-original");
        await page.getByLabel("Execution time (UTC)", { exact: true }).fill("2026-10-29T10:00:00Z");
        await page.getByLabel("Scenario", { exact: true }).selectOption("nominal_to_safe_mode");
      }
      const editor = page.getByLabel(example.workflow === "verification" ? "Observation evidence JSON" : "Evidence JSON", { exact: true });
      const evidence = readFileSync(new URL(`./fixtures/${example.file}`, import.meta.url), "utf8");
      await editor.fill(evidence);
      const submitted = await editor.inputValue();
      const action = page.locator("button[type=submit]");
      const download = page.getByRole("button", {
        name: example.workflow === "verification" ? "Download result JSON" : "Download evidence JSON",
        exact: true,
      });
      await expect(action).toHaveText(example.action);
      let release!: () => void;
      const gate = new Promise<void>((resolve) => { release = resolve; });
      let received!: () => void;
      const responseReady = new Promise<void>((resolve) => { received = resolve; });
      // Compute the real Python result, but hold its response until cancellation.
      await page.route("**/api/**", async (route) => {
        const response = await route.fetch();
        received();
        await gate;
        if (route.request().failure() === null) await route.fulfill({ response });
      }, { times: 1 });

      try {
        await action.focus();
        await page.keyboard.down("Enter");
        const cancel = page.getByRole("button", { name: "Cancel request", exact: true });
        await expect(action).toBeDisabled();
        await expect(action).toHaveText(example.workflow === "verification" ? "Verifying…" : "Inspecting…");
        await expect(editor).toBeDisabled();
        await expect(download).toHaveCount(0);
        await expect(cancel).toBeFocused();
        await expect(cancel).toBeInViewport();
        await expect(cancel).toHaveCSS("outline-style", "solid");
        // Holding the submit key must not activate the newly focused cancellation.
        await page.keyboard.down("Enter");
        await expect(cancel).toBeFocused();
        await expect(action).toBeDisabled();
        await page.keyboard.up("Enter");
        await responseReady;
        const aborted = page.waitForEvent("requestfailed", { predicate: (request) => request.url().includes("/api/") });
        await page.keyboard.down("Enter");
        expect((await aborted).failure()).not.toBeNull();
        await expect(action).toBeFocused();
        // Holding the cancellation key must not submit the form again either.
        await page.keyboard.down("Enter");
        await expect(cancel).toHaveCount(0);
        await page.keyboard.up("Enter");
        release();
        await page.unrouteAll({ behavior: "wait" });

        await expect(action).toBeFocused();
        await expect(action).toBeEnabled();
        await expect(action).toHaveText(example.action);
        await expect(page.locator(".action-status")).toHaveCount(0);
        await expect(action).toBeInViewport();
        await expect(action).toHaveCSS("outline-style", "solid");
        await expect(editor).toBeEnabled();
        await expect(editor).toHaveValue(submitted);
        await expect(cancel).toHaveCount(0);
        await expect(page.getByRole("status")).toHaveText(
          `${example.workflow === "verification" ? "Verification" : "Inspection"} request cancelled. Your inputs are kept.`,
        );
        await expect(page.getByRole("alert")).toHaveCount(0);
        await expect(page.locator(".workflow-feedback h2")).toHaveCount(0);
        await expect(download).toHaveCount(0);
        if (example.workflow === "verification") {
          await expect(page.getByLabel("Execution ID", { exact: true })).toHaveValue("cancel-original");
          await expect(page.getByLabel("Execution time (UTC)", { exact: true })).toHaveValue("2026-10-29T10:00:00Z");
          await expect(page.getByLabel("Scenario", { exact: true })).toHaveValue("nominal_to_safe_mode");
          await page.getByLabel("Execution ID", { exact: true }).fill("retry-execution");
          await action.focus();
        } else {
          await expect(page.getByRole("radio", { name: example.type, exact: true })).toBeChecked();
        }
        const retried = page.waitForResponse((response) => response.url().includes("/api/"));
        await page.keyboard.press("Enter");
        expect((await retried).status()).toBe(200);
        const result = page.getByRole("region", { name: example.heading, exact: true });
        await expect(result.getByRole("heading", { name: example.heading, exact: true }).first()).toBeFocused();
        await expect(download).toBeEnabled();
        await expect(page.getByRole("status")).toContainText("completed.");
        if (example.outcome !== null) await expect(result.locator(".outcome-badge").filter({ hasText: example.outcome })).toBeVisible();
        if (example.workflow === "verification") await expect(result.getByText("retry-execution", { exact: true })).toBeVisible();
      } finally {
        release();
        await page.unrouteAll({ behavior: "ignoreErrors" });
      }
    });
  }
}

test("Simulation Lab keeps a request cancelled while Enter is held", async ({ page }) => {
  const endpoint = "/api/simulation/eps/run";
  await page.goto("/");
  await page.getByRole("button", { name: "Show Simulation Lab" }).click();
  const lab = page.getByRole("region", { name: "Simulation Lab" });
  const run = lab.getByRole("button", { name: "Run simulation" });
  const cancel = lab.getByRole("button", { name: "Cancel request" });

  let runs = 0;
  page.on("request", (request) => {
    if (request.url().endsWith(endpoint)) runs += 1;
  });
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  let received!: () => void;
  const responseReady = new Promise<void>((resolve) => { received = resolve; });
  // Keep the first browser request pending after Python completes the run.
  await page.route(`**${endpoint}`, async (route) => {
    const response = await route.fetch();
    received();
    await gate;
    if (route.request().failure() === null) await route.fulfill({ response });
  }, { times: 1 });

  try {
    await run.focus();
    await page.keyboard.press("Enter");
    await responseReady;
    await cancel.focus();
    const aborted = page.waitForEvent("requestfailed", { predicate: (request) => request.url().endsWith(endpoint) });
    await page.keyboard.down("Enter");
    expect((await aborted).failure()).not.toBeNull();
    await expect(run).toBeFocused();

    await page.keyboard.down("Enter");
    await expect(lab.getByRole("status")).toHaveText("Request cancelled.");
    await page.keyboard.up("Enter");
    release();
    await page.unrouteAll({ behavior: "wait" });

    await page.keyboard.press("Enter");
    await expect(lab.getByRole("link", { name: "Verification PASS" })).toBeVisible();
    expect(runs).toBe(2);
  } finally {
    release();
    await page.unrouteAll({ behavior: "ignoreErrors" });
  }
});
