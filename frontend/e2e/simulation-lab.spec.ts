import { expect, test, type Page } from "@playwright/test";

async function openLab(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: "Show Simulation Lab" }).click();
  return page.getByRole("region", { name: "Simulation Lab" });
}

test("runs the baseline and stuck-payload profiles in the browser", async ({ page }) => {
  const lab = await openLab(page);
  await lab.getByRole("button", { name: "Run simulation" }).click();
  await expect(lab.getByText("Verification PASS", { exact: true })).toBeVisible();

  await lab.getByLabel("Fault profile").selectOption("payload_stuck_on");
  await lab.getByRole("button", { name: "Run simulation" }).click();
  await expect(lab.getByText("Verification FAIL", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Show Inspect evidence" }).click();
  await expect(page.getByRole("button", { name: "Inspect evidence", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Show Verify observation" }).click();
  await expect(page.getByRole("button", { name: "Verify observation", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Show Simulation Lab" }).click();
  await expect(lab.getByText("Verification FAIL", { exact: true })).toBeVisible();
});

test("keeps Lab controls usable with enlarged text and exposes help by keyboard", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 770 });
  const lab = await openLab(page);
  await page.addStyleTag({ content: ':root { font-family: Verdana, sans-serif; font-size: 200%; }' });
  await lab.getByRole("button", { name: "Run simulation" }).click();
  await expect(lab.getByText("Verification PASS", { exact: true })).toBeVisible();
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
