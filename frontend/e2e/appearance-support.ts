import { expect, type Page } from "@playwright/test";

const themeOrder = ["system", "day", "night"];

export function themeControl(page: Page) {
  return page.getByRole("button", { name: /^Colour theme:/ });
}

export async function chooseTheme(page: Page, preference: string) {
  const button = themeControl(page);
  await expect(button).toBeAttached();
  const root = page.locator("html");
  let index = themeOrder.indexOf((await root.getAttribute("data-theme-preference")) ?? "");
  const target = themeOrder.indexOf(preference);
  if (index < 0 || target < 0) throw new Error(`Invalid theme selection: ${preference}`);
  while (index !== target) {
    index = (index + 1) % themeOrder.length;
    // Palette setup should not scroll to the header or steal focus from the workflow under test.
    await button.dispatchEvent("click");
    await expect(root).toHaveAttribute("data-theme-preference", themeOrder[index]);
  }
}
