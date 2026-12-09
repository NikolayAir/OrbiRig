import { expect, test, type Page } from "@playwright/test";

const EXAMPLE = "/api/telemetry/mars-express/example";

async function openCase(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: "Show Telemetry investigation" }).click();
  const panel = page.getByRole("region", { name: "Telemetry investigation", exact: true });
  const reply = page.waitForResponse(response => response.url().endsWith(EXAMPLE) && response.ok());
  await panel.getByRole("button", { name: "Open recorded case", exact: true }).click();
  await expect(panel.getByRole("heading", { name: "15 April 2009 UTC" })).toBeVisible();
  return { panel, example: await reply };
}

test("compares the four recorded eclipses", async ({ page }) => {
  const { panel } = await openCase(page);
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

});
