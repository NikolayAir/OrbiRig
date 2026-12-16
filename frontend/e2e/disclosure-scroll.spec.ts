import { expect, test, type Locator, type Page } from "@playwright/test";

test.use({ reducedMotion: "reduce" });

async function openSimulation(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: "Show Simulation Lab" }).click();
  const lab = page.getByRole("region", { name: "Simulation Lab" });
  await lab.getByRole("button", { name: "Run simulation" }).click();
  await expect(lab.getByRole("link", { name: "Verification PASS" })).toBeVisible();
  return lab;
}

async function placeNearBottom(summary: Locator) {
  await summary.evaluate(node => {
    const bottom = node.getBoundingClientRect().bottom;
    window.scrollBy({ top: bottom - document.documentElement.clientHeight + 8, behavior: "instant" });
  });
  await expect(summary).toBeInViewport({ ratio: 1 });
}

function scrollAfterLayout(page: Page) {
  // Measure after the native toggle and any layout work scheduled by activation.
  return page.evaluate(() => new Promise<number>(resolve => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolve(scrollY)));
  }));
}

async function focusScenarioSummary(lab: Locator, browserName: string) {
  const summary = lab.locator("summary").filter({ hasText: /^Scenario parameters$/ });
  await lab.getByRole("link", { name: "Verification PASS" }).focus();
  await lab.page().keyboard.press(browserName === "webkit" && process.platform === "darwin" ? "Alt+Tab" : "Tab");
  await expect(summary).toBeFocused();
  await expect(summary).toHaveCSS("outline-style", "solid");
  return summary;
}

function scenarioBounds(summary: Locator) {
  return summary.evaluate(node => {
    const style = getComputedStyle(node);
    const outset = parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset);
    const section = node.parentElement!.getBoundingClientRect();
    const outlineTop = node.getBoundingClientRect().top - outset;
    return {
      outlineTop,
      sectionHeight: section.height,
      heightWithOutline: section.bottom - outlineTop,
      spaceBelowSection: document.documentElement.clientHeight - section.bottom,
    };
  });
}

test("reveals all scenario parameters with minimal scrolling and keeps focus on the summary", async ({ page, browserName }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const lab = await openSimulation(page);
  const time = lab.getByRole("slider", { name: "Simulation time" });
  await time.press("Home");
  await time.press("ArrowRight");
  await expect(time).toHaveValue("60");
  const summary = await focusScenarioSummary(lab, browserName);
  const section = summary.locator("..");
  await placeNearBottom(summary);
  await page.keyboard.press("Enter");

  await expect(section).toHaveJSProperty("open", true);
  await expect(section).toBeInViewport({ ratio: 1 });
  await expect(summary).toBeFocused();
  await expect(summary).toHaveCSS("outline-style", "solid");
  const geometry = await scenarioBounds(summary);
  expect(geometry.outlineTop).toBeGreaterThanOrEqual(0);
  expect(geometry.spaceBelowSection).toBeLessThan(12);

  const scroll = await scrollAfterLayout(page);
  await page.keyboard.press("Enter");
  await expect(section).toHaveJSProperty("open", false);
  expect(await scrollAfterLayout(page)).toBe(scroll);
  await page.keyboard.press("Enter");
  await expect(section).toHaveJSProperty("open", true);
  await expect(section).toBeInViewport({ ratio: 1 });
  expect(await scrollAfterLayout(page)).toBe(scroll);
  await expect(time).toHaveValue("60");
});

test("keeps the focus outline visible when the scenario parameters just fit", async ({ page, browserName }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const lab = await openSimulation(page);
  const summary = await focusScenarioSummary(lab, browserName);
  await page.keyboard.press("Enter");
  await scrollAfterLayout(page);
  const { sectionHeight, heightWithOutline } = await scenarioBounds(summary);
  await page.keyboard.press("Enter");

  // Measure both limits with the current browser's font metrics.
  for (const height of [Math.ceil(heightWithOutline), Math.ceil(sectionHeight)]) {
    await page.setViewportSize({ width: 1280, height });
    await placeNearBottom(summary);
    await page.keyboard.press("Enter");
    await scrollAfterLayout(page);
    await expect(summary.locator("..")).toHaveJSProperty("open", true);
    await expect(summary).toBeFocused();
    await expect(summary).toHaveCSS("outline-style", "solid");
    const bounds = await scenarioBounds(summary);
    expect(bounds.outlineTop).toBeGreaterThanOrEqual(0);
    // Only the outline and whole-pixel scroll rounding can cost space at the bottom.
    expect(bounds.spaceBelowSection).toBeGreaterThan(Math.min(0, height - heightWithOutline) - 1);
    await page.keyboard.press("Enter");
  }
});

test.describe("touch disclosure", () => {
  test.use({ hasTouch: true, viewport: { width: 320, height: 400 } });

  test("reveals the start of telemetry samples with enlarged text", async ({ page }) => {
    const lab = await openSimulation(page);
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.addStyleTag({ content: ":root { font-size: 200%; }" });
    const summary = lab.locator("summary").filter({ hasText: /^Telemetry samples/ });
    const section = summary.locator("..");
    const intro = section.getByText(/^Each row is one delivery/);
    await placeNearBottom(summary);
    await summary.tap();

    await expect(section).toHaveJSProperty("open", true);
    await expect(summary).toBeInViewport({ ratio: 1 });
    // At 200% text size the heading and the whole paragraph can exceed the
    // window together. The first lines should still be fully readable.
    await expect.poll(() => intro.evaluate(node => {
      const text = document.createRange();
      text.selectNodeContents(node);
      return [...text.getClientRects()]
        .slice(0, 2)
        .filter(line => line.top >= 0 && line.bottom <= document.documentElement.clientHeight)
        .length;
    })).toBe(2);
    expect(await section.evaluate(node => node.getBoundingClientRect().height))
      .toBeGreaterThan(400);
    await expect(lab.getByRole("slider", { name: "Simulation time" })).toHaveValue("3600");
  });
});

test("reveals source and licence after a mouse click and keeps the selected reading", async ({ page }) => {
  await page.setViewportSize({ width: 393, height: 640 });
  await page.goto("/");
  await page.getByRole("button", { name: "Show Telemetry investigation" }).click();
  const panel = page.getByRole("region", { name: "Telemetry investigation", exact: true });
  await panel.getByRole("button", { name: "Open recorded case" }).click();
  const channel = panel.getByRole("combobox", { name: "Thermal current channel" });
  await channel.selectOption("1");
  await panel.getByRole("button", { name: "Day timeline" }).press("Enter");
  const sample = panel.getByRole("slider", { name: "Current sample" });
  await sample.press("ArrowRight");
  const selectedTime = "2009-04-15 00:04:24.438 UTC";
  await expect(sample).toHaveAttribute("aria-valuetext", selectedTime);

  const summary = panel.locator("summary").filter({ hasText: /^Source and licence$/ });
  const section = summary.locator("..");
  await placeNearBottom(summary);
  await summary.click();
  await expect(section).toHaveJSProperty("open", true);
  await expect(summary).toBeInViewport({ ratio: 1 });
  await expect(section.getByRole("link").first()).toBeInViewport({ ratio: 1 });
  await expect(channel).toHaveValue("1");
  await expect(sample).toHaveAttribute("aria-valuetext", selectedTime);
});

test("leaves scrolling to the browser when a section opens without activation", async ({ page }) => {
  await page.setViewportSize({ width: 393, height: 640 });
  const lab = await openSimulation(page);
  const summary = lab.locator("summary").filter({ hasText: /^Scenario parameters$/ });
  const section = summary.locator("..");
  await placeNearBottom(summary);
  const scroll = await scrollAfterLayout(page);

  // Find-in-page can expand a closed disclosure without clicking its summary.
  await section.evaluate((node: HTMLDetailsElement) => {
    const toggled = new Promise<void>(resolve => node.addEventListener("toggle", () => resolve(), { once: true }));
    node.open = true;
    return toggled;
  });
  await expect(section).toHaveJSProperty("open", true);
  expect(await scrollAfterLayout(page)).toBe(scroll);
});
