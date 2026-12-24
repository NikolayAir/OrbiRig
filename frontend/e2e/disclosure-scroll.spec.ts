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
  const guide = lab.getByRole("button", { name: "Model guidance", exact: true });
  await lab.getByRole("link", { name: "Verification PASS" }).focus();
  const tab = browserName === "webkit" && process.platform === "darwin" ? "Alt+Tab" : "Tab";

  await lab.page().keyboard.press(tab);
  await expect(guide).toBeFocused();
  await lab.page().keyboard.press(tab);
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
    const intro = section.getByRole("paragraph");
    await placeNearBottom(summary);
    await summary.tap();

    await expect(section).toHaveJSProperty("open", true);
    await expect(summary).toBeInViewport({ ratio: 1 });
    // At 200% text size the heading and the whole paragraph can exceed the
    // window together. The first lines should still be fully readable.
    await expect.poll(() => intro.evaluate(node => {
      const text = document.createRange();
      text.selectNodeContents(node);
      // Bold column names can produce several rectangles on the same line.
      const fragments = [...text.getClientRects()].filter(rect => rect.width > 0);
      const first = fragments[0];
      if (!first || first.top < 0) return false;
      const second = fragments.find(rect => rect.top >= first.bottom);
      return second !== undefined && second.bottom <= document.documentElement.clientHeight;
    })).toBe(true);
    expect(await section.evaluate(node => node.getBoundingClientRect().height))
      .toBeGreaterThan(400);
    await expect(lab.getByRole("slider", { name: "Simulation time" })).toHaveValue("3600");
  });
});

test.describe("zoomed mobile disclosure", () => {
  test.skip(({ browserName }) => browserName !== "chromium", "Pinch zoom emulation uses Chromium's DevTools Protocol.");
  test.use({ viewport: { width: 393, height: 640 }, isMobile: true, hasTouch: true });

  test("reveals scenario parameters after zooming and panning", async ({ page, context }) => {
    const lab = await openSimulation(page);
    const summary = lab.locator("summary").filter({ hasText: /^Scenario parameters$/ });
    const session = await context.newCDPSession(page);
    await session.send("Emulation.setPageScaleFactor", { pageScaleFactor: 2 });
    await expect.poll(() => page.evaluate(() => window.visualViewport?.scale)).toBe(2);
    await summary.evaluate(node => {
      const { offsetTop, height } = window.visualViewport!;
      (node as HTMLElement).focus({ preventScroll: true });
      window.scrollBy({
        top: node.getBoundingClientRect().bottom - offsetTop - height - 24,
        behavior: "instant",
      });
    });
    // Pan down to place the summary just inside the zoomed viewport.
    await page.mouse.move(90, 200);
    await page.mouse.wheel(0, 64);
    await expect.poll(() => summary.evaluate(node => {
      const { offsetTop, height } = window.visualViewport!;
      return offsetTop + height - node.getBoundingClientRect().bottom;
    })).toBeGreaterThan(0);
    const viewport = await summary.evaluate(node => {
      const { offsetTop, height, pageLeft } = window.visualViewport!;
      return { offsetTop, pageLeft, spaceBelowSummary: offsetTop + height - node.getBoundingClientRect().bottom };
    });
    expect(viewport.offsetTop).toBeGreaterThan(0);
    expect(viewport.spaceBelowSummary).toBeLessThan(12);
    await page.keyboard.press("Enter");
    await expect(summary.locator("..")).toHaveJSProperty("open", true);
    await expect(summary).toBeFocused();
    await scrollAfterLayout(page);

    const geometry = await summary.evaluate(node => {
      const { offsetTop, height, pageLeft } = window.visualViewport!;
      const intro = node.nextElementSibling!.getBoundingClientRect();
      return {
        summaryTop: node.getBoundingClientRect().top - offsetTop,
        spaceBelowIntro: offsetTop + height - intro.bottom,
        pageLeft,
      };
    });
    expect(geometry.summaryTop).toBeGreaterThanOrEqual(0);
    expect(geometry.spaceBelowIntro).toBeGreaterThanOrEqual(0);
    expect(geometry.summaryTop).toBeLessThan(24);
    expect(geometry.pageLeft).toBe(viewport.pageLeft);
  });
});

test("reveals source and licence after a mouse click and keeps the selected reading", async ({ page }) => {
  await page.setViewportSize({ width: 393, height: 640 });
  await page.goto("/");
  await page.getByRole("button", { name: "Show Telemetry investigation" }).click();
  const panel = page.getByRole("region", { name: "Mars Express", exact: true });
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
  await scrollAfterLayout(page);
  const bounds = await section.evaluate(node => node.getBoundingClientRect());
  expect(bounds.height).toBeGreaterThan(640);
  expect(bounds.top).toBeGreaterThanOrEqual(0);
  expect(bounds.top).toBeLessThan(24);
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

test("reveals the footer with Source and licence only when both fit", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto("/");
  await page.getByRole("button", { name: "Show Telemetry investigation" }).click();
  await page.getByRole("button", { name: "Open recorded case" }).click();
  const summary = page.locator("summary").filter({ hasText: /^Source and licence$/ });
  const section = summary.locator("..");
  await summary.focus();
  await placeNearBottom(summary);
  await page.keyboard.press("Enter");
  await scrollAfterLayout(page);
  await expect(summary).toBeFocused();
  await expect(section).toBeInViewport({ ratio: 1 });
  await expect(page.locator("footer")).toBeInViewport({ ratio: 1 });
  expect(await page.evaluate(() => document.documentElement.scrollHeight - innerHeight - scrollY)).toBeLessThan(1);

  const height = await section.evaluate(node => Math.ceil(node.getBoundingClientRect().height) + 32);
  await page.keyboard.press("Enter");
  await page.setViewportSize({ width: 1440, height });
  await placeNearBottom(summary);
  await page.keyboard.press("Enter");
  await scrollAfterLayout(page);
  await expect(section).toBeInViewport({ ratio: 1 });
  await expect(page.locator("footer")).not.toBeInViewport({ ratio: 1 });
});

test.describe("zoomed source disclosure", () => {
  test.skip(({ browserName }) => browserName !== "chromium", "Pinch zoom uses Chromium's DevTools Protocol.");
  test.use({ viewport: { width: 1024, height: 1366 }, isMobile: true, hasTouch: true });

  for (const scale of [1.5, 2]) {
    test(`reveals Source and licence with the available page space at ${scale}× zoom`, async ({ page, context }) => {
      await page.goto("/");
      await page.getByRole("button", { name: "Show Telemetry investigation" }).click();
      await page.getByRole("button", { name: "Open recorded case" }).click();
      const summary = page.locator("summary").filter({ hasText: /^Source and licence$/ });
      await expect(summary).toBeVisible();
      const session = await context.newCDPSession(page);
      await session.send("Emulation.setPageScaleFactor", { pageScaleFactor: scale });
      await expect.poll(() => page.evaluate(() => window.visualViewport?.scale)).toBe(scale);
      await summary.evaluate(node => {
        node.scrollIntoView({ block: "end", inline: "start", behavior: "instant" });
        node.focus({ preventScroll: true });
      });

      const geometry = () => summary.evaluate(node => {
        const viewport = window.visualViewport!;
        const bounds = node.parentElement!.getBoundingClientRect();
        const style = getComputedStyle(node);
        const outset = style.outlineStyle === "none" ? 0 : parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset);
        const top = node.getBoundingClientRect().top - outset - viewport.offsetTop;
        return {
          top, bottom: bounds.bottom - viewport.offsetTop, height: viewport.height,
          pageEnd: document.documentElement.scrollHeight - viewport.pageTop - viewport.height,
          footerBottom: document.querySelector("footer")!.getBoundingClientRect().bottom - viewport.offsetTop,
          pageLeft: viewport.pageLeft,
        };
      });
      const before = await geometry();
      expect(before.bottom).toBeGreaterThan(before.height - 8);
      expect(before.bottom).toBeLessThanOrEqual(before.height + 1);
      await page.keyboard.press("Enter");
      await expect(summary.locator("..")).toHaveJSProperty("open", true);
      await scrollAfterLayout(page);
      await expect(summary).toBeFocused();
      const after = await geometry();
      expect(after.pageLeft).toBe(before.pageLeft);
      expect(after.top).toBeGreaterThanOrEqual(0);
      expect(after.bottom).toBeLessThanOrEqual(after.height);
      const heightToEnd = after.height + after.pageEnd - after.top;
      if (scale === 1.5) {
        expect(heightToEnd).toBeLessThanOrEqual(after.height);
        expect(after.footerBottom).toBeLessThanOrEqual(after.height);
        // The integer document height and fractional visual viewport can round independently.
        expect(after.pageEnd).toBeLessThanOrEqual(2);
      } else {
        expect(heightToEnd).toBeGreaterThan(after.height);
        expect(after.pageEnd).toBeGreaterThan(2);
      }
    });
  }
});
