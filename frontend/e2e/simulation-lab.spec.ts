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
