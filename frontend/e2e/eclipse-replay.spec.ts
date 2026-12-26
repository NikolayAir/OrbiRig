import { expect, test, type Locator, type Page } from "@playwright/test";

async function openLab(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: "Show Simulation Lab" }).click();
  const lab = page.getByRole("region", { name: "Simulation Lab" });
  return {
    lab,
    replay: lab.getByRole("figure", { name: "Eclipse replay" }),
    slider: lab.getByRole("slider", { name: "Simulation time" }),
    run: lab.getByRole("button", { name: "Run simulation" }),
  };
}

// Compare the rendered tip with the selected minute on the bundled one-hour path.
// A correct time label alone would miss a detached or stationary spacecraft.
async function expectMinute(replay: Locator, minute: number) {
  await expect(replay).toContainText(`${String(minute).padStart(2, "0")}:00 / 60:00`);
  const error = await replay.locator(".lab-spacecraft").evaluate((symbol, minute) => {
    const marker = symbol.getBoundingClientRect();
    const path = symbol.parentElement!.getBoundingClientRect();
    return marker.left + marker.width / 2 - (path.left + minute / 60 * path.width);
  }, minute);
  expect(Math.abs(error)).toBeLessThan(1);
}

test("keeps the path in place when following checks and stale deliveries", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  const { lab, replay, slider, run } = await openLab(page);
  await lab.getByLabel("Fault profile").selectOption("stale_telemetry");
  await run.click();
  await expectMinute(replay, 60);
  await replay.evaluate(node => node.scrollIntoView({ block: "start" }));
  const initial = await replay.boundingBox();
  const scroll = await page.evaluate(() => window.scrollY);
  for (const [id, minute] of [["PWR-001", 41], ["PWR-002", 41], ["PWR-003", 42], ["PWR-004", 41]] as const) {
    const check = lab.getByRole("button", { name: new RegExp(id) });
    await check.press("Enter");
    await expect(check).toBeFocused();
    await expectMinute(replay, minute);
    await expect(replay).toContainText("In eclipse");
    await expect(replay).toContainText("Measured 40:00");
    await expect(replay).toContainText(minute === 41 ? "Within age limit" : "Over age limit");
    await expect(replay).not.toContainText(/SAFE|NOMINAL|Payload/);
    expect(await replay.boundingBox()).toEqual(initial);
    expect(await page.evaluate(() => window.scrollY)).toBe(scroll);
  }
  await lab.getByRole("button", { name: /Go to 43:00/ }).press("Enter");
  await expect(slider).toBeFocused();
  await expectMinute(replay, 43);
  await expect(replay).toContainText("Age 180 s");
  await expect(replay).toContainText("Over age limit");
  await expect(replay).not.toContainText(/SAFE|NOMINAL|Payload/);
  await lab.getByText(/^Telemetry samples/).click();
  const row = lab.getByRole("button", { name: "Show 44:00 in the plots" });
  await row.press("Enter");
  await expect(row).toBeFocused();
  await expectMinute(replay, 44);
  await expect(replay).toContainText("SAFE");
  await expect(replay).toContainText("Payload Off");
  await expect(replay).toContainText("Battery 29.3 Wh");
  await expect(replay).not.toContainText("Stale");
  await expect(lab.getByRole("group", { name: "PWR-004 evidence" })).toBeVisible();
  await expect(replay.locator(".lab-spacecraft")).toHaveCSS("transition-duration", "0s");
  expect(await replay.evaluate(node => node.getAnimations({ subtree: true }).length)).toBe(0);
});
