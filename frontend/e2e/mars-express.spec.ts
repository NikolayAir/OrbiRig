import { expect, test, type Download, type Page } from "@playwright/test";

const EXAMPLE = "/api/telemetry/mars-express/example";
const INSPECT = "/api/telemetry/mars-express/inspect";

async function openCase(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: "Show Telemetry investigation" }).click();
  const panel = page.getByRole("region", { name: "Telemetry investigation", exact: true });
  const reply = page.waitForResponse(response => response.url().endsWith(EXAMPLE) && response.ok());
  await panel.getByRole("button", { name: "Open recorded case", exact: true }).click();
  await expect(panel.getByRole("heading", { name: "15 April 2009 UTC" })).toBeVisible();
  return { panel, example: await reply };
}

async function downloadBytes(download: Download) {
  const stream = await download.createReadStream();
  const parts: Buffer[] = [];
  for await (const part of stream) parts.push(Buffer.from(part));
  return Buffer.concat(parts);
}

test("compares the four recorded eclipses and reopens the downloaded investigation", async ({ page }) => {
  const { panel, example } = await openCase(page);
  await expect(panel.getByRole("link", { name: "Mars Express Power Challenge dataset" }))
    .toHaveAttribute("href", "https://doi.org/10.5281/zenodo.6327379");
  await expect(panel.getByRole("link", { name: /CC BY 4.0/ })).toHaveAttribute("href", "https://creativecommons.org/licenses/by/4.0/");
  const comparison = panel.getByRole("region", { name: "Comparison across Mars eclipses" });
  await expect(comparison.getByRole("row")).toHaveCount(5);
  await panel.getByRole("button", { name: /^Eclipse 1/ }).click();
  const shadow = panel.getByRole("region", { name: "Full shadow" });
  await expect(shadow.getByText("75 samples", { exact: true })).toBeVisible();
  await expect(shadow.getByText("0.1598 A", { exact: true })).toBeVisible();
  await expect(shadow.getByText("0.0022 A", { exact: true })).toBeVisible();
  await expect(shadow.getByText("0.0015 A", { exact: true })).toBeVisible();
  await expect(shadow.getByText("0.3739 A", { exact: true })).toBeVisible();

  const channel = panel.getByRole("combobox", { name: "Thermal current channel" });
  await expect(channel.getByRole("option")).toHaveText(["NPWD2372", "NPWD2721", "NPWD2771"]);
  await channel.selectOption("2");
  await expect(panel.getByRole("heading", { name: "Selected eclipse · NPWD2771" })).toBeVisible();
  await expect(shadow.getByText("0.1855 A", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Show Inspect evidence" }).click();
  await page.getByRole("button", { name: "Show Telemetry investigation" }).click();
  await expect(channel).toHaveValue("2");
  await expect(panel.getByRole("button", { name: /^Eclipse 1/ })).toHaveAttribute("aria-pressed", "true");

  const downloadEvent = page.waitForEvent("download");
  const downloadButton = panel.getByRole("button", { name: "Download JSON" });
  await downloadButton.focus();
  await page.keyboard.press("Enter");
  const download = await downloadEvent;
  expect(download.suggestedFilename()).toBe("orbirig-mars-express-investigation-2009-04-15.json");
  const evidence = await downloadBytes(download);
  expect(evidence.equals(await example.body())).toBe(true);

  const choosing = page.waitForEvent("filechooser");
  await panel.getByRole("button", { name: "Open JSON" }).focus();
  await page.keyboard.press("Enter");
  const inspected = page.waitForResponse(response => response.url().endsWith(INSPECT) && response.ok());
  await (await choosing).setFiles({ name: "saved.json", mimeType: "application/json", buffer: evidence });
  await expect(panel.getByRole("status")).toHaveText("Investigation evidence rechecked.");
  expect((await (await inspected).body()).equals(evidence)).toBe(true);
  await expect(shadow.getByText("0.1855 A", { exact: true })).toBeVisible();
  await expect(channel).toHaveValue("2");
});

test("keeps keyboard focus on Open JSON while rechecking an investigation", async ({ page, browserName }) => {
  const { panel, example } = await openCase(page);
  const evidence = await example.body();
  const open = panel.getByRole("button", { name: "Open JSON", exact: true });
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  await page.route("**" + INSPECT, async route => {
    const response = await route.fetch();
    await gate;
    await route.fulfill({ response });
  });

  try {
    await panel.getByRole("button", { name: "Reload recorded case" }).focus();
    await page.keyboard.press(browserName === "webkit" && process.platform === "darwin" ? "Alt+Tab" : "Tab");
    await expect(open).toBeFocused();
    const choosing = page.waitForEvent("filechooser");
    await page.keyboard.press("Enter");
    await (await choosing).setFiles({ name: "saved.json", mimeType: "application/json", buffer: evidence });
    await expect(panel.getByRole("status")).toHaveText("Checking investigation evidence…");
    await expect(open).toBeDisabled();
    await expect(open).toBeFocused();
    await expect(open).toHaveCSS("outline-style", "solid");
  } finally {
    release();
    await page.unrouteAll({ behavior: "wait" });
  }
  await expect(panel.getByRole("status")).toHaveText("Investigation evidence rechecked.");
  await expect(open).toBeEnabled();
  await expect(open).toBeFocused();
});

test("keeps the recorded case through invalid files and a transport error", async ({ page }) => {
  const { panel, example } = await openCase(page);
  const channel = panel.getByRole("combobox", { name: "Thermal current channel" });
  await channel.selectOption("1");
  const alert = panel.getByRole("alert");
  const file = panel.getByLabel("Investigation file", { exact: true });
  const changed = await example.json();
  changed.results.geometry.status = "inconsistent";
  const evidence = Buffer.from(JSON.stringify(changed));
  const setFile = (buffer: Buffer) => file.setInputFiles({ name: "saved.json", mimeType: "application/json", buffer });
  await setFile(evidence);
  await expect(alert).toContainText("differs from the recalculated document");

  let inspections = 0;
  page.on("request", request => { if (request.url().endsWith(INSPECT)) inspections += 1; });
  await setFile(Buffer.from([0xc3, 0x28]));
  await expect(alert).toContainText("not valid UTF-8");
  await setFile(Buffer.alloc(512 * 1024 + 1, 32));
  await expect(alert).toContainText("exceeds 512 KiB");
  expect(inspections).toBe(0);
  await page.route("**" + EXAMPLE, route => route.abort());
  await panel.getByRole("button", { name: "Reload recorded case" }).click();
  await expect(alert).toContainText("The investigation service is unreachable");
  await expect(channel).toHaveValue("1");
  await expect(panel.getByRole("heading", { name: "15 April 2009 UTC" })).toBeVisible();
});

test("cancels delayed requests explicitly and when leaving the investigation", async ({ page }) => {
  const { panel } = await openCase(page);
  const channel = panel.getByRole("combobox", { name: "Thermal current channel" });
  await channel.selectOption("2");
  const reload = panel.getByRole("button", { name: "Reload recorded case" });

  for (const action of ["cancel", "switch"]) {
    await test.step(action, async () => {
      let release!: () => void;
      const gate = new Promise<void>(resolve => { release = resolve; });
      await page.route("**" + EXAMPLE, async route => {
        const response = await route.fetch();
        await gate;
        await route.fulfill({ response });
      });
      try {
        await reload.click();
        await expect(panel.getByRole("status")).toHaveText("Opening recorded case…");
        if (action === "cancel") {
          await panel.getByRole("button", { name: "Cancel request" }).press("Enter");
          await expect(reload).toBeFocused();
        } else {
          await page.getByRole("button", { name: "Show Verify observation" }).click();
          await page.getByRole("button", { name: "Show Telemetry investigation" }).click();
        }
      } finally {
        release();
        await page.unrouteAll({ behavior: "wait" });
      }
      await expect(panel.getByRole("status")).toHaveText("Opening cancelled. The previous investigation is still available.");
      await expect(panel.getByRole("button", { name: "Download JSON" })).toBeEnabled();
      await expect(channel).toHaveValue("2");
    });
  }
});
