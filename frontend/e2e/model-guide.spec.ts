import { execFileSync } from "node:child_process";

import { expect, test, type Locator, type Page } from "@playwright/test";

import { chooseTheme } from "./appearance-support";

import { visibleTextContrast } from "./contrast-support";
import { expectFocusedControlFullyVisible } from "./help-support";
import { wordsSplitAcrossLines } from "./text-layout-support";

const RUN_PATH = "/api/simulation/eps/run";
const GUIDE_TITLE = "Model assumptions and limitations";

async function openLab(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: "Show Simulation Lab" }).click();
  const lab = page.getByRole("region", { name: "Simulation Lab" });
  await lab.getByRole("combobox", { name: "Scenario", exact: true }).selectOption("eps_eclipse");
  await lab.getByRole("button", { name: "Run simulation" }).click();
  await expect(lab.getByRole("link", { name: "Verification PASS" })).toBeVisible();
  return lab;
}

async function expectReadableGuide(guide: Locator) {
  const content = guide.locator(".workflow-help-content");
  const panel = guide.getByRole("tabpanel");
  const blocks = panel.locator(
    "h3, p, summary, figcaption, .lab-model-flow > li > :not(.lab-model-arrow, .lab-model-phase-label), "
    + ".lab-model-phase-label > span, .lab-model-equation, .lab-model-balance-rules > li",
  );
  const text = guide.getByRole("heading").or(guide.getByRole("tab")).or(blocks);
  expect(await text.evaluateAll(wordsSplitAcrossLines)).toEqual([]);
  expect(await content.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
  expect(await guide.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
  for (const ratio of await text.evaluateAll(visibleTextContrast)) {
    expect(ratio).toBeGreaterThanOrEqual(4.5);
  }
  // Text ranges expose clipping even when a formula or a phase card fits its parent.
  const overflowing = await blocks.evaluateAll(elements => elements.filter(element => {
    const bounds = element.getBoundingClientRect();
    const range = document.createRange();
    range.selectNodeContents(element);
    return [...range.getClientRects()].some(rect =>
      rect.width > 0 && rect.height > 0 && (
        rect.left < bounds.left - 1 || rect.right > bounds.right + 1
        || rect.top < bounds.top - 1 || rect.bottom > bounds.bottom + 1
      ));
  }).map(element => element.textContent));
  expect(overflowing).toEqual([]);
  for (const sequence of await panel.locator(".lab-model-flow").all()) {
    const transitions = await sequence.evaluate(element => [...element.querySelectorAll("li")]
      .slice(0, -1).map(item => {
        const from = item.getBoundingClientRect();
        const to = item.nextElementSibling!.getBoundingClientRect();
        const arrow = item.querySelector(".lab-model-arrow")!.getBoundingClientRect();
        // Arrows must fit between cards in either the horizontal or vertical sequence.
        return Math.abs(from.top - to.top) <= 1
          ? arrow.left >= from.right - 1 && arrow.right <= to.left + 1
          : arrow.top >= from.bottom - 1 && arrow.bottom <= to.top + 1;
      }));
    expect(transitions).toEqual([true, true]);
  }
}

async function expectBundledSolarPhases(panel: Locator) {
  await expect(panel).toContainText("Solar generation switches instantly");
  await expect(panel.getByRole("listitem").locator("strong")).toHaveText(["60 W", "0 W", "60 W"]);
  await expect(panel.getByRole("listitem").nth(1)).toContainText("10:00–50:00");
}

test("opens model guidance without changing the selected reading or disclosures", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const lab = await openLab(page);
  const run = lab.getByRole("button", { name: "Run simulation" });
  await lab.getByLabel("Fault profile").selectOption("payload_stuck_on");
  await run.click();
  await expect(lab.getByRole("link", { name: "Verification FAIL" })).toBeVisible();
  const requirement = lab.getByRole("button", { name: /PWR-004.*FAIL/ });
  await requirement.click();
  const time = lab.getByRole("slider", { name: "Simulation time" });
  await expect(time).toHaveValue("2400");
  const compare = lab.getByRole("checkbox", { name: "Compare with baseline" });
  const parameters = lab.locator(".lab-scenario-parameters");
  const telemetry = lab.locator(".lab-telemetry-table");
  await telemetry.locator("summary").click();
  const trigger = lab.getByRole("button", { name: "Model guidance" });
  const guide = lab.getByRole("dialog", { name: GUIDE_TITLE });
  const close = guide.getByRole("button", { name: "Close" });
  const scrollY = () => page.evaluate(() => window.scrollY);

  for (const expanded of [false, true]) {
    if (expanded) await parameters.locator("summary").click();
    await trigger.evaluate(button => button.scrollIntoView({ block: "center", behavior: "instant" }));
    await trigger.focus();
    const before = await scrollY();
    await trigger.press("Enter");
    await expect(close).toBeFocused();
    await expect(guide.getByRole("tab", { name: "Eclipses", selected: true })).toBeVisible();
    await expectBundledSolarPhases(guide.getByRole("tabpanel"));
    await expectReadableGuide(guide);
    await page.keyboard.press("Tab");
    const eclipses = guide.getByRole("tab", { name: "Eclipses" });
    await expect(eclipses).toBeFocused();
    await eclipses.press("ArrowRight");
    const power = guide.getByRole("tab", { name: "Power & energy", selected: true });
    await expect(power).toBeFocused();
    await expect(guide.getByRole("tabpanel")).toContainText("Stored energy increases unless the battery is already full");
    await expectReadableGuide(guide);
    await power.press("End");
    await expect(guide.getByRole("tab", { name: "Model limits", selected: true })).toBeFocused();
    await expect(guide.getByRole("tabpanel")).toContainText("not for flight use");
    await lab.getByRole("slider", { name: "Simulation time" }).evaluate(el => (el as HTMLElement).focus());
    await expect(guide.getByRole("tab", { name: "Model limits" })).toBeFocused();
    if (expanded) await close.click();
    else await page.keyboard.press("Escape");
    await expect(guide).toBeHidden();
    await expect(trigger).toBeFocused();
    expect(await scrollY()).toBe(before);
    await expect(parameters).toHaveJSProperty("open", expanded);
    await expect(telemetry).toHaveJSProperty("open", true);
    await expect(time).toHaveValue("2400");
    await expect(compare).toBeChecked();
    await expect(requirement).toHaveAttribute("aria-pressed", "true");
  }

  // Opening the guide does not pause or reset an active replay.
  await page.clock.install();
  await page.clock.pauseAt(new Date(Date.now() + 60_000));
  await lab.getByRole("button", { name: "Play replay" }).click();
  await trigger.press("Enter");
  await page.clock.runFor(200);
  await page.keyboard.press("Escape");
  await expect(time).toHaveValue("2460");
  await expect(lab.getByRole("button", { name: "Pause replay" })).toBeVisible();
  await page.clock.resume();
});

test("keeps equation details collapsed until requested and reveals them inside the guide", async ({ page }) => {
  await page.setViewportSize({ width: 393, height: 640 });
  const lab = await openLab(page);
  const trigger = lab.getByRole("button", { name: "Model guidance" });
  await trigger.click();
  const guide = lab.getByRole("dialog", { name: GUIDE_TITLE });
  await guide.getByRole("tab", { name: "Power & energy" }).click();
  const panel = guide.getByRole("tabpanel", { name: "Power & energy" });
  const summary = panel.locator("summary", { hasText: "Equation details and units" });
  const details = summary.locator("..");
  await expect(details).not.toHaveAttribute("open");
  await expect(details.locator("p").first()).toBeHidden();
  await expect(panel.getByRole("math")).toHaveCount(2);
  await expect(panel.getByText("Balanced", { exact: true })).toBeVisible();
  for (const enlarged of [false, true]) {
    if (enlarged) {
      await page.setViewportSize({ width: 320, height: 640 });
      await page.addStyleTag({ content: ":root { font-size: 200%; }" });
    }
    await page.keyboard.press("Tab");
    await summary.focus();
    await expectFocusedControlFullyVisible(summary);
    const scrollY = await page.evaluate(() => window.scrollY);
    await summary.press("Enter");
    await expect(details).toHaveAttribute("open", "");
    await expect(details.locator("p").first()).toBeInViewport();
    await expectFocusedControlFullyVisible(summary);
    await expectReadableGuide(guide);
    expect(await page.evaluate(() => window.scrollY)).toBe(scrollY);
    await summary.press("Space");
    await expect(details).not.toHaveAttribute("open");
    await expectFocusedControlFullyVisible(summary);
  }
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
});

test("illustrates the observed energy change at eclipse entry in a bundled No fault run", async ({ page }) => {
  const lab = await openLab(page);
  const time = lab.getByRole("slider", { name: "Simulation time" });
  const readings = lab.locator(".lab-metrics");
  await time.press("Home");
  await expect(readings.getByText("40.0 Wh", { exact: true })).toBeVisible();
  // The last sunlit interval ends at the peak. The deficit starts at the same instant.
  for (let index = 0; index < 9; index++) await time.press("ArrowRight");
  await expect(time).toHaveValue("540");
  await expect(readings.getByText("44.5 Wh", { exact: true })).toBeVisible();
  await expect(readings.getByText("+30 W", { exact: true })).toBeVisible();
  await time.press("ArrowRight");
  await expect(time).toHaveValue("600");
  await expect(readings.getByText("45.0 Wh", { exact: true })).toBeVisible();
  await expect(readings.getByText("−30 W", { exact: true })).toBeVisible();
  await expect(lab.getByText("Measured and reported at 10:00. Net power applies until 11:00.")).toBeVisible();
  await time.press("ArrowRight");
  await expect(time).toHaveValue("660");
  await expect(readings.getByText("44.5 Wh", { exact: true })).toBeVisible();
  await lab.getByRole("button", { name: "Model guidance" }).press("Enter");
  const guide = lab.getByRole("dialog", { name: GUIDE_TITLE });
  await guide.getByRole("tab", { name: "Timing" }).click();
  const example = guide.getByRole("figure");
  await expect(example).toContainText("Example from the bundled No fault run");
  await expect(example).toContainText("30 W surplus during the first 10 minutes");
  const steps = example.getByRole("listitem");
  await expect(steps).toHaveCount(3);
  await expect(steps.nth(0)).toContainText("45.0 Wh");
  await expect(steps.nth(0)).toContainText("162,000 J");
  await expect(steps.nth(1)).toContainText("−30 W × 60 s");
  await expect(steps.nth(1)).toContainText("−1,800 J (−0.5 Wh)");
  await expect(steps.nth(2)).toContainText("44.5 Wh");
  await expect(steps.nth(2)).toContainText("160,200 J");
  await expectReadableGuide(guide);
  await page.keyboard.press("Escape");
  await expect(time).toHaveValue("660");
});

test("shows the start of a long model guide topic on Tab", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  const lab = await openLab(page);
  await page.getByRole("combobox", { name: "Text size" }).selectOption("large");
  await page.addStyleTag({ content: ":root { font-size: calc(200% * var(--text-scale)); }" });
  await lab.getByRole("button", { name: "Model guidance" }).press("Enter");
  const guide = lab.getByRole("dialog", { name: GUIDE_TITLE });
  await page.keyboard.press("Tab");
  await page.keyboard.press("ArrowRight");
  const power = guide.getByRole("tab", { name: "Power & energy" });
  await expect(power).toBeFocused();
  await page.keyboard.press("Tab");
  const panel = guide.getByRole("tabpanel", { name: "Power & energy" });
  await expect(panel).toBeFocused();
  const heading = panel.getByRole("heading", { name: "Power and energy" });
  await expect.poll(() => heading.evaluate(element => {
    const title = element.getBoundingClientRect();
    const area = element.closest(".workflow-help-content")!.getBoundingClientRect();
    return title.top >= area.top && title.bottom <= area.bottom;
  })).toBe(true);
  await page.keyboard.press("Shift+Tab");
  await expectFocusedControlFullyVisible(power);
  await page.keyboard.press("End");
  const limits = guide.getByRole("tab", { name: "Model limits" });
  await expectFocusedControlFullyVisible(limits);
  await page.setViewportSize({ width: 320, height: 540 });
  await expectFocusedControlFullyVisible(limits);
});

test("keeps the model guide link visible when only the window height changes", async ({ page, browserName }) => {
  await page.setViewportSize({ width: 393, height: 640 });
  const lab = await openLab(page);
  await lab.getByRole("button", { name: "Model guidance" }).press("Enter");
  const guide = lab.getByRole("dialog", { name: GUIDE_TITLE });
  await page.keyboard.press("Tab");
  await page.keyboard.press("End");
  await page.keyboard.press("Tab");
  await page.keyboard.press(browserName === "webkit" && process.platform === "darwin" ? "Alt+Tab" : "Tab");
  const source = guide.getByRole("link", { name: /EPS simulator guide/ });
  await expectFocusedControlFullyVisible(source);
  await expect(guide).toHaveAttribute("data-scroll-whole", "false");
  await page.setViewportSize({ width: 393, height: 360 });
  await expect(guide).toHaveAttribute("data-scroll-whole", "false");
  await expectFocusedControlFullyVisible(source);
});

test("keeps the model guide link visible when Tab follows End", async ({ page, browserName }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  const lab = await openLab(page);
  await chooseTheme(page, "night");
  await page.getByRole("combobox", { name: "Text size" }).selectOption("large");
  await page.addStyleTag({ content: ":root { font-size: calc(200% * var(--text-scale)); font-family: Verdana, sans-serif; }" });
  await lab.getByRole("button", { name: "Model guidance" }).press("Enter");
  const guide = lab.getByRole("dialog", { name: GUIDE_TITLE });
  await page.keyboard.press("Tab");
  await page.keyboard.press("End");
  await page.keyboard.press("Tab");
  const limits = guide.getByRole("tabpanel", { name: "Model limits" });
  const source = limits.getByRole("link", { name: /EPS simulator guide/ });
  await expect(limits).toBeFocused();
  await page.keyboard.press("Home");
  const content = guide.locator(".workflow-help-content");
  await expect.poll(() => content.evaluate(node => node.scrollTop)).toBe(0);

  // Tab can reach a visible link before the browser finishes scrolling to the end.
  await source.evaluate(link => link.scrollIntoView({ block: "center", behavior: "instant" }));
  await expect(source).toBeInViewport({ ratio: 1 });
  await expect(limits).toBeFocused();
  expect(await content.evaluate(node => node.scrollHeight - node.clientHeight - node.scrollTop)).toBeGreaterThan(0);
  const pageScroll = await page.evaluate(() => window.scrollY);
  await page.keyboard.press("End");
  await page.keyboard.press(browserName === "webkit" && process.platform === "darwin" ? "Alt+Tab" : "Tab");
  await source.evaluate(async () => {
    // Allow time for any keyboard scrolling to finish before checking focus.
    for (let frame = 0; frame < 30; frame++) await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
  });
  await expectFocusedControlFullyVisible(source);
  expect(await page.evaluate(() => window.scrollY)).toBe(pageScroll);
});

test("keeps the start of oversized focused guide controls visible", async ({ page, browserName }) => {
  await page.setViewportSize({ width: 393, height: 640 });
  const lab = await openLab(page);
  await page.getByRole("combobox", { name: "Text size" }).selectOption("large");
  await lab.getByRole("button", { name: "Model guidance" }).press("Enter");
  const guide = lab.getByRole("dialog", { name: GUIDE_TITLE });
  await page.keyboard.press("Tab");
  await page.keyboard.press("ArrowRight");
  const power = guide.getByRole("tab", { name: "Power & energy" });
  await expect(power).toBeFocused();
  await page.addStyleTag({ content: ":root { font-size: calc(400% * var(--text-scale)); }" });

  async function expectOversizedControlStart(control: Locator) {
    await expect(control).toBeFocused();
    const position = await control.evaluate(async element => {
      // Measure after focus scrolling and resize notifications have settled.
      for (let frame = 0; frame < 5; frame++) {
        await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
      }
      const dialog = element.closest("dialog")!;
      const bounds = element.getBoundingClientRect();
      const top = dialog.getBoundingClientRect().top + dialog.clientTop;
      const style = getComputedStyle(element);
      const outline = parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset);
      return { height: bounds.height + 2 * outline, available: dialog.clientHeight, offset: bounds.top - top - outline };
    });
    expect(position.height).toBeGreaterThan(position.available);
    // Both edges cannot fit, so keep the label's beginning rather than its end in view.
    expect(Math.abs(position.offset)).toBeLessThanOrEqual(1);
  }

  for (const height of [200, 210, 200]) {
    await page.setViewportSize({ width: 320, height });
    await expect(guide).toHaveAttribute("data-scroll-whole", "true");
    await expectOversizedControlStart(power);
  }

  await page.keyboard.press("End");
  await expect(guide.getByRole("tab", { name: "Model limits" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(guide.getByRole("tabpanel", { name: "Model limits" })).toBeFocused();
  await page.keyboard.press(browserName === "webkit" && process.platform === "darwin" ? "Alt+Tab" : "Tab");
  await expectOversizedControlStart(guide.getByRole("link", { name: /EPS simulator guide/ }));
});

test("adapts topic keys and scrolling when an open guide changes layout", async ({ page }) => {
  await page.setViewportSize({ width: 393, height: 640 });
  const lab = await openLab(page);
  await page.getByRole("combobox", { name: "Text size" }).selectOption("large");
  const trigger = lab.getByRole("button", { name: "Model guidance" });
  await trigger.press("Enter");
  const guide = lab.getByRole("dialog", { name: GUIDE_TITLE });
  const topics = guide.getByRole("tablist");
  const eclipses = guide.getByRole("tab", { name: "Eclipses" });
  const power = guide.getByRole("tab", { name: "Power & energy" });
  await power.press("Enter");
  // WebKit can leave the scroll position unchanged for an arrow on a button.
  // Observe after React's handler so this also detects accidental interception.
  await topics.evaluate(element => {
    document.addEventListener("keydown", event => {
      element.setAttribute("data-key-prevented", String(event.defaultPrevented));
    }, { once: true });
  });
  await power.press("ArrowDown");
  await expect(power).toHaveAttribute("aria-selected", "true");
  await expect(topics).toHaveAttribute("data-key-prevented", "false");

  // Text enlargement can stack the topics without resizing the viewport.
  await page.addStyleTag({ content: ":root { font-size: calc(200% * var(--text-scale)); }" });
  await expect(topics).toHaveAttribute("aria-orientation", "vertical");
  await power.press("ArrowDown");
  await expect(guide.getByRole("tab", { name: "Timing", selected: true })).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(power).toBeFocused();
  await power.press("Home");
  await eclipses.press("ArrowUp");
  await expect(guide.getByRole("tab", { name: "Model limits", selected: true })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(eclipses).toBeFocused();

  for (const [width, height, wholeDialog, orientation] of [
    [320, 200, "true", "vertical"],
    [768, 1024, "false", "horizontal"],
    [320, 640, "false", "vertical"],
  ] as const) {
    await page.setViewportSize({ width, height });
    await expect(guide).toHaveAttribute("data-scroll-whole", wholeDialog);
    await expect(topics).toHaveAttribute("aria-orientation", orientation);
    await expectFocusedControlFullyVisible(eclipses);
    const settledModes = await guide.evaluate(async element => {
      const modes: string[] = [];
      for (let frame = 0; frame < 8; frame++) {
        await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
        modes.push((element as HTMLElement).dataset.scrollWhole!);
      }
      return [...new Set(modes)];
    });
    expect(settledModes).toEqual([wholeDialog]);
    await expect(eclipses).toHaveAttribute("aria-selected", "true");
  }
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
  await expect(lab.getByRole("slider", { name: "Simulation time" })).toHaveValue("3600");
});

for (const { width, height, size, theme, zoom, font } of [
  { width: 768, height: 1024, size: "small", theme: "day", zoom: 100, font: null },
  { width: 393, height: 640, size: "medium", theme: "night", zoom: 100, font: null },
  { width: 320, height: 400, size: "medium", theme: "day", zoom: 200, font: null },
  { width: 320, height: 400, size: "large", theme: "night", zoom: 200, font: null },
  { width: 320, height: 200, size: "large", theme: "day", zoom: 200, font: null },
  { width: 320, height: 640, size: "medium", theme: "day", zoom: 200, font: "Verdana" },
  { width: 320, height: 640, size: "large", theme: "night", zoom: 200, font: "Verdana" },
] as const) {
  test(`model guide stays readable at ${width}x${height} with ${zoom}% text in ${size} and ${theme}${font ? ` using ${font}` : ""}`, async ({ page, browserName }) => {
    await page.setViewportSize({ width, height });
    const lab = await openLab(page);
    await chooseTheme(page, theme);
    await page.getByRole("combobox", { name: "Text size" }).selectOption(size);
    if (zoom === 200) {
      await page.addStyleTag({ content: ":root { font-size: calc(200% * var(--text-scale)); }" });
    }
    if (font) await page.addStyleTag({ content: `:root { font-family: ${font}, sans-serif; }` });
    const trigger = lab.getByRole("button", { name: "Model guidance" });
    await trigger.scrollIntoViewIfNeeded();
    expect(await trigger.evaluateAll(wordsSplitAcrossLines)).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.offsetWidth)).toBe(0);
    await trigger.press("Enter");
    const guide = lab.getByRole("dialog", { name: GUIDE_TITLE });
    await expect(guide.getByRole("button", { name: "Close" })).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(guide.getByRole("tab", { name: "Eclipses" })).toBeFocused();
    for (const name of ["Eclipses", "Power & energy", "Timing", "Model limits"]) {
      const tab = guide.getByRole("tab", { name, exact: true });
      await expectFocusedControlFullyVisible(tab);
      await expect(tab).toHaveAttribute("aria-selected", "true");
      await expectReadableGuide(guide);
      if (name !== "Model limits") await page.keyboard.press("ArrowRight");
    }
    await page.keyboard.press("Tab");
    const limits = guide.getByRole("tabpanel", { name: "Model limits" });
    await expect(limits).toBeFocused();
    await limits.press("End");
    // The final line must be readable even when its paragraph is taller than the viewport.
    await expect.poll(() => limits.locator(":scope > p:last-child").evaluate(element => {
      const bottom = element.getBoundingClientRect().bottom;
      const lineHeight = parseFloat(getComputedStyle(element).lineHeight);
      const content = element.closest(".workflow-help-content")!.getBoundingClientRect();
      const dialog = element.closest("dialog")!.getBoundingClientRect();
      return bottom - lineHeight >= Math.max(content.top, dialog.top)
        && bottom <= Math.min(content.bottom, dialog.bottom) + 1;
    })).toBe(true);
    const pageScroll = await page.evaluate(() => window.scrollY);
    await page.keyboard.press(browserName === "webkit" && process.platform === "darwin" ? "Alt+Tab" : "Tab");
    const source = limits.getByRole("link", { name: /EPS simulator guide/ });
    await expectFocusedControlFullyVisible(source);
    expect(await page.evaluate(() => window.scrollY)).toBe(pageScroll);
    await page.keyboard.press("Escape");
    await expect(guide).toBeHidden();
    await expect(trigger).toBeFocused();
    await expect(trigger).toBeInViewport({ ratio: 1 });
    await expect(lab.locator(".lab-scenario-parameters")).toHaveJSProperty("open", false);
  });
}

test.describe("model guide on a touch screen", () => {
  test.use({ hasTouch: true, viewport: { width: 393, height: 640 } });

  test("opens and closes model guidance for a reopened run by touch", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("button", { name: "Show Simulation Lab" }).tap();
    const lab = page.getByRole("region", { name: "Simulation Lab" });
    const evidence = await page.request.post(RUN_PATH, {
      data: { scenario_id: "eps_eclipse", fault_profile: "none" },
    });
    await expect(evidence).toBeOK();
    await lab.getByLabel("Run evidence file", { exact: true }).setInputFiles({
      name: "run.json", mimeType: "application/json", buffer: await evidence.body(),
    });
    await expect(lab.getByRole("heading", { name: "Reopened run" })).toBeVisible();
    const trigger = lab.getByRole("button", { name: "Model guidance" });
    await trigger.tap();
    const guide = lab.getByRole("dialog", { name: GUIDE_TITLE });
    await expectBundledSolarPhases(guide.getByRole("tabpanel"));
    await guide.getByRole("tab", { name: "Timing" }).tap();
    await expect(guide.getByRole("tabpanel")).toContainText("following simulation interval (60 s in this run)");
    await guide.getByRole("button", { name: "Close" }).tap();
    await expect(guide).toBeHidden();
    await expect(trigger).toBeFocused();
    await expect(lab.locator(".lab-scenario-parameters")).toHaveJSProperty("open", false);
    await expect(lab.getByRole("heading", { name: "Reopened run" })).toBeVisible();
  });
});

test("closes the old model guide when a pending run replaces its result", async ({ page }) => {
  const lab = await openLab(page);
  const trigger = lab.getByRole("button", { name: "Model guidance" });
  const guide = lab.getByRole("dialog", { name: GUIDE_TITLE });
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route(`**${RUN_PATH}`, async route => {
    const response = await route.fetch();
    await held;
    await route.fulfill({ response });
  });
  try {
    await lab.getByLabel("Fault profile").selectOption("payload_stuck_on");
    await lab.getByRole("button", { name: "Run simulation" }).click();
    await expect(lab.getByText("Showing the previous run.")).toBeVisible();
    await trigger.press("Enter");
    await guide.getByRole("tab", { name: "Timing" }).press("Enter");
    await expect(guide.getByRole("tabpanel")).toContainText("following simulation interval (60 s in this run)");
  } finally {
    release();
  }
  await expect(lab.getByRole("link", { name: "Verification FAIL" })).toBeVisible();
  await expect(guide).toBeHidden();
  const heading = lab.getByRole("heading", { name: "Run result" });
  await expect(heading).toBeFocused();
  await expect(heading).toBeInViewport();
  await trigger.press("Enter");
  await expect(guide.getByRole("tab", { name: "Eclipses", selected: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
});

test("closes model guidance when a rechecked diagnostic replaces the completed run", async ({ page }) => {
  const lab = await openLab(page);
  const diagnostic = execFileSync("python", ["-c", `
from datetime import datetime, timezone
from orbirig.simulation.evidence import DiagnosticCode, SimulationRun, serialize_simulation_run
from orbirig.simulation.scenario import FaultProfile, SimulationRequest

run = SimulationRun(
    "f7af0ca1-ebde-4d50-8740-dc6ebda5e6f4",
    datetime(2026, 12, 21, tzinfo=timezone.utc),
    SimulationRequest("eps_eclipse", FaultProfile.NONE),
    diagnostic=DiagnosticCode.TARGET_TIMED_OUT,
)
print(serialize_simulation_run(run))
`], { cwd: "../src" });
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/api/simulation/eps/inspect", async route => {
    const response = await route.fetch();
    await held;
    await route.fulfill({ response });
  });
  const guide = lab.getByRole("dialog", { name: GUIDE_TITLE });
  try {
    await lab.getByLabel("Run evidence file", { exact: true }).setInputFiles({
      name: "diagnostic.json", mimeType: "application/json", buffer: diagnostic,
    });
    await expect(lab.getByText("Showing the previous run.")).toBeVisible();
    await lab.getByRole("button", { name: "Model guidance" }).press("Enter");
    await expect(guide).toBeVisible();
  } finally {
    release();
  }
  await expect(lab.getByText("No verification result")).toBeVisible();
  await expect(guide).toBeHidden();
  await expect(lab.getByRole("button", { name: "Model guidance" })).toHaveCount(0);
  const heading = lab.getByRole("heading", { name: "Reopened run" });
  await expect(heading).toBeFocused();
  await expect(heading).toBeInViewport();
});

test("keeps model guidance next to the disclosure and above its settings", async ({ page, browserName }) => {
  const lab = await openLab(page);
  const summary = lab.locator(".lab-scenario-parameters summary");
  const guide = lab.getByRole("button", { name: "Model guidance" });
  await expect(guide).toHaveAccessibleDescription("Simplified power model. Not for flight use.");
  const tab = browserName === "webkit" && process.platform === "darwin" ? "Alt+Tab" : "Tab";
  await lab.getByRole("link", { name: "Verification PASS" }).focus();
  await page.keyboard.press(tab);
  await expect(guide).toBeFocused();
  await page.keyboard.press(tab);
  await expect(summary).toBeFocused();
  for (const width of [1440, 393, 744, 1024]) {
    await page.setViewportSize({ width, height: 852 });
    for (const expanded of [false, true]) {
      if (expanded) await summary.press("Enter");
      const [heading, button, notice, content] = await lab.locator(".lab-scenario").evaluate(node =>
        ["summary", "button", ".lab-model-access p", "details p"].map(selector =>
          node.querySelector(selector)!.getBoundingClientRect()));
      expect(button.height).toBeGreaterThanOrEqual(44);
      expect(notice.height).toBeGreaterThan(0);
      if (width >= 1024) {
        expect(button.left).toBeGreaterThan(heading.right);
        expect(button.top).toBeCloseTo(heading.top, 0);
      } else {
        expect(button.top).toBeGreaterThanOrEqual(heading.bottom - 0.1);
      }
      for (const control of [summary, guide]) {
        await control.scrollIntoViewIfNeeded();
        expect(await control.evaluate(element => {
          const box = element.getBoundingClientRect();
          const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
          return hit === element || element.contains(hit);
        })).toBe(true);
      }
      if (expanded) {
        await guide.focus();
        await page.keyboard.press(tab);
        await expect(summary).toBeFocused();
        await page.keyboard.press(`Shift+${tab}`);
        await expect(guide).toBeFocused();
        expect(content.top).toBeGreaterThanOrEqual(Math.max(button.bottom, notice.bottom));
        expect(await guide.evaluate(element => Boolean(element.compareDocumentPosition(
          element.closest(".lab-scenario")!.querySelector(".lab-scenario-parameters")!
        ) & Node.DOCUMENT_POSITION_FOLLOWING))).toBe(true);
      }
    }
    await summary.click();
  }
});

test("keeps guidance before open parameters with enlarged text", async ({ page, browserName }) => {
  await page.setViewportSize({ width: 393, height: 852 });
  const lab = await openLab(page);
  await page.addStyleTag({ content: ":root { font-size: 200%; }" });
  const summary = lab.locator(".lab-scenario-parameters summary");
  const guide = lab.getByRole("button", { name: "Model guidance" });
  await summary.press("Enter");
  await expect(lab.locator(".lab-parameter-list")).toBeVisible();
  expect(await guide.evaluate(element => Boolean(element.compareDocumentPosition(
    element.closest(".lab-scenario")!.querySelector(".lab-scenario-parameters")!
  ) & Node.DOCUMENT_POSITION_FOLLOWING))).toBe(true);
  await guide.focus();
  const tab = browserName === "webkit" && process.platform === "darwin" ? "Alt+Tab" : "Tab";
  await page.keyboard.press(tab);
  await expect(summary).toBeFocused();
  await guide.click();
  await expect(lab.getByRole("dialog", { name: GUIDE_TITLE })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(guide).toBeFocused();
  await expect(lab.locator(".lab-parameter-list")).toBeVisible();
});

test("keeps guidance above open settings without details content styling", async ({ page }) => {
  await page.addInitScript(() => {
    const supports = CSS.supports.bind(CSS);
    CSS.supports = (property: string, value?: string) => value === undefined
      ? !property.includes("::details-content") && supports(property)
      : supports(property, value);
  });
  await page.setViewportSize({ width: 393, height: 852 });
  const lab = await openLab(page);
  await page.addStyleTag({ content: ":root { font-size: 200%; }" });
  const summary = lab.locator(".lab-scenario-parameters summary");
  const guide = lab.getByRole("button", { name: "Model guidance" });
  await summary.press("Enter");
  await expect(lab.locator(".lab-parameter-list")).toBeVisible();
  const notice = lab.getByText("Simplified power model. Not for flight use.", { exact: true });
  const heading = (await summary.boundingBox())!;
  for (const control of [guide, notice]) {
    const box = (await control.boundingBox())!;
    expect(box.y + box.height).toBeLessThanOrEqual(heading.y);
  }
  await guide.click();
  await expect(lab.getByRole("dialog", { name: GUIDE_TITLE })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(guide).toBeFocused();
  await expect(lab.locator(".lab-parameter-list")).toBeVisible();
});

test("uses one line for short scenario parameters on phones", async ({ page }) => {
  await page.setViewportSize({ width: 393, height: 852 });
  const lab = await openLab(page);
  await lab.getByText("Scenario parameters", { exact: true }).click();
  const capacity = lab.locator(".lab-parameter-list").getByText("Battery capacity", { exact: true }).locator("..");
  const [label, value, detail] = await capacity.evaluate(node =>
    ["dt", "strong", ".lab-parameter-detail"].map(selector => node.querySelector(selector)!.getBoundingClientRect()));
  expect(value.left).toBeGreaterThanOrEqual(label.right - 0.1);
  expect(value.top).toBeLessThan(label.bottom);
  expect(detail.top).toBeGreaterThanOrEqual(value.bottom - 1);
});
