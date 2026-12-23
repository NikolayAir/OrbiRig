import { expect, test } from "@playwright/test";

test.skip(({ browserName }) => browserName !== "chromium", "The launch options select Chromium's classic scrollbar.");
test.use({
  viewport: { width: 1440, height: 1000 },
  launchOptions: {
    ignoreDefaultArgs: ["--hide-scrollbars"],
    args: ["--disable-features=OverlayScrollbar"],
  },
});

test("keeps the page width stable when a run needs a scrollbar", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await page.getByRole("button", { name: "Show Simulation Lab" }).click();
  const measure = () => page.evaluate(() => {
    const main = document.querySelector("main")!.getBoundingClientRect();
    const selector = document.querySelector(".workflow-switcher")!.getBoundingClientRect();
    return {
      main: { left: main.left, width: main.width },
      selector: { left: selector.left, width: selector.width },
      height: document.documentElement.scrollHeight,
      overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
    };
  });
  const before = await measure();
  expect(before.height).toBe(1000);
  await page.getByRole("button", { name: "Run simulation", exact: true }).click();
  await expect(page.getByRole("link", { name: "Verification PASS" })).toBeVisible();
  const completed = await measure();
  expect(completed.height).toBeGreaterThan(before.height);
  expect(completed.main).toEqual(before.main);
  expect(completed.selector).toEqual(before.selector);
  expect(completed.overflow).toBe(false);
  await page.getByRole("button", { name: "Show Telemetry investigation" }).click();
  const switched = await measure();
  expect(switched).toEqual(before);
});

test("reflows enlarged panel headings within a classic scrollbar gutter", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 768 });
  await page.goto("/");
  // Use a conventional scrollbar even on hosts that default to an overlay.
  await page.addStyleTag({ content: "::-webkit-scrollbar { width: 15px; }" });
  await page.getByRole("combobox", { name: "Text size" }).selectOption("large");
  for (const [workflow, heading] of [
    ["Verify observation", "Verify observation"], ["Inspect evidence", "Inspect evidence"],
    ["Simulation Lab", "Simulation Lab"], ["Telemetry investigation", "Mars Express"],
  ]) {
    await page.getByRole("button", { name: `Show ${workflow}`, exact: true }).click();
    const title = page.getByRole("heading", { name: heading, level: 2, exact: true });
    const size = () => title.evaluate(element => parseFloat(getComputedStyle(element).fontSize));
    const initial = await size();
    await page.locator("html").evaluate(root => { root.style.fontSize = "calc(200% * var(--text-scale))"; });
    expect(await size()).toBeCloseTo(initial * 2, 1);
    const layout = await page.evaluate(() => ({
      viewport: window.innerWidth,
      content: document.documentElement.clientWidth,
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    }));
    expect(layout.content).toBeLessThan(layout.viewport);
    expect(layout.overflow).toBe(0);
    await page.locator("html").evaluate(root => { root.style.fontSize = ""; });
  }
});
