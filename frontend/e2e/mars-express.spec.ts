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

test("opens the archived Mars Express case", async ({ page }) => {
  const { panel } = await openCase(page);
  await expect(panel.getByRole("link", { name: "Mars Express Power Challenge dataset" }))
    .toHaveAttribute("href", "https://doi.org/10.5281/zenodo.6327379");
  await expect(panel.getByRole("link", { name: /CC BY 4.0/ })).toHaveAttribute("href", "https://creativecommons.org/licenses/by/4.0/");
});
