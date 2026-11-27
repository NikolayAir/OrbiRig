import { expect, test, type Page } from "@playwright/test";


async function openLab(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: "Show Simulation Lab" }).click();
  return page.getByRole("region", { name: "Simulation Lab" });
}

test("runs all EPS profiles and displays their verification results", async ({ page }) => {
  const lab = await openLab(page);
  const run = lab.getByRole("button", { name: "Run simulation" });
  const profile = lab.getByLabel("Fault profile");
  await run.click();
  await expect(lab.getByRole("link", { name: "Verification PASS" })).toBeVisible();

  await profile.selectOption("payload_stuck_on");
  await run.click();
  await expect(lab.getByRole("link", { name: "Verification FAIL" })).toBeVisible();
  const shutdown = lab.getByRole("button", { name: /PWR-004.*FAIL/ });
  await shutdown.click();
  await expect(lab.getByText("Payload consumed 12 W in SAFE at 2400 s.")).toBeVisible();

  await profile.selectOption("stale_telemetry");
  await run.click();
  await expect(lab.getByRole("button", { name: /PWR-001.*UNAVAILABLE/ })).toBeVisible();
  await expect(lab.getByRole("button", { name: /PWR-003.*FAIL/ })).toBeVisible();

  await page.getByRole("button", { name: "Show Inspect evidence" }).click();
  await expect(page.getByRole("button", { name: "Inspect evidence", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Show Verify observation" }).click();
  await expect(page.getByRole("button", { name: "Verify observation", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Show Simulation Lab" }).click();
  await expect(lab.getByRole("button", { name: /PWR-003.*FAIL/ })).toBeVisible();
});

test("keeps Lab controls usable with enlarged text and exposes help by keyboard", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 770 });
  const lab = await openLab(page);
  await page.addStyleTag({ content: ':root { font-family: Verdana, sans-serif; font-size: 200%; }' });
  await lab.getByRole("button", { name: "Run simulation" }).click();
  await expect(lab.getByRole("link", { name: "Verification PASS" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);

  await page.getByRole("button", { name: "In the browser" }).click();
  const labTab = page.getByRole("tab", { name: "Simulation Lab" });
  await expect(labTab).toHaveAttribute("aria-selected", "true");
  await labTab.focus();
  await labTab.press("ArrowLeft");
  const inspectTab = page.getByRole("tab", { name: "Inspect evidence" });
  await expect(inspectTab).toBeFocused();
  await inspectTab.press("End");
  await expect(labTab).toBeFocused();
  await expect(page.getByRole("tabpanel", { name: "Simulation Lab" }))
    .toContainText("record a baseline");
});
