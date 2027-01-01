import { execFileSync } from "node:child_process";
import { expect, test, type Download, type Locator, type Page } from "@playwright/test";

import { chooseTheme } from "./appearance-support";
import { holdNextFileRead } from "./file-read-support";
import { plotPaintContrast, systemCanvas, visibleTextContrast } from "./contrast-support";
import { expectFocusedControlFullyVisible } from "./help-support";
import { visualViewportBounds, wordsSplitAcrossLines } from "./text-layout-support";

const EXAMPLE = "/api/telemetry/mars-express/example";
const INSPECT = "/api/telemetry/mars-express/inspect";
const UTC_DAY_MS = Date.parse("2009-04-15T00:00:00Z");
const FIRST_ECLIPSE_START_MS = Date.parse("2009-04-15T00:32:57Z");
const FIRST_ECLIPSE_SPAN_MS = 3_604_000;

async function openCase(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: "Show Telemetry investigation" }).click();
  const panel = page.getByRole("region", { name: "Mars Express", exact: true });
  const reply = page.waitForResponse(response => response.url().endsWith(EXAMPLE) && response.ok());
  await panel.getByRole("button", { name: "Open recorded case", exact: true }).click();
  await expect(panel.getByRole("heading", { name: "15 April 2009 UTC" })).toBeVisible();
  // Wait for the opening scroll before measuring plots or activating another control.
  await expect.poll(() => panel.locator(".mars-open-controls").evaluate(node =>
    node.getBoundingClientRect().top)).toBeLessThan(40);
  return { panel, example: await reply };
}

for (const motion of ["reduce", "no-preference"] as const) {
  for (const { width, height, enlarged } of [
    { width: 393, height: 640, enlarged: false },
    { width: 320, height: 800, enlarged: true },
  ]) {
    test(`shows the first comparison row at ${width} px with ${motion} motion`, async ({ page }) => {
      await page.emulateMedia({ reducedMotion: motion });
      await page.setViewportSize({ width, height });
      await page.goto("/");
      await page.getByRole("button", { name: "Show Telemetry investigation" }).click();
      if (enlarged) await page.addStyleTag({ content: ":root { font-size: 200%; }" });
      await page.getByRole("button", { name: "Open recorded case", exact: true }).click();

      const comparison = page.getByRole("region", { name: "Comparison across Mars eclipses" });
      const first = comparison.getByRole("row").filter({ hasText: "Eclipse 1" });
      await expect(comparison.getByText("Mean current · NPWD2372", { exact: true })).toBeInViewport({ ratio: 1 });
      await expect(comparison.getByText("Entry and exit refer to penumbra.", { exact: true })).toBeInViewport({ ratio: 1 });
      await expect(first).toBeInViewport({ ratio: 1 });
      await expect(comparison).toBeFocused();
    });
  }

  test(`reveals the recorded case with ${motion} motion and keeps reload in place`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: motion });
    await page.setViewportSize({ width: 393, height: 900 });
    await page.addInitScript(() => {
      const scroll = Element.prototype.scrollIntoView;
      Element.prototype.scrollIntoView = function (options) {
        if (this.matches(".mars-open-controls") && typeof options === "object") {
          this.setAttribute("data-scroll", options.behavior + " " + options.block);
        }
        scroll.call(this, options);
      };
    });
    const { panel } = await openCase(page);
    const toolbar = panel.locator(".mars-open-controls");
    await expect(toolbar).toHaveAttribute("data-scroll", motion === "reduce" ? "auto start" : "smooth start");
    const reload = panel.getByRole("button", { name: "Reload recorded case" });
    await expect(reload).toBeFocused();
    // Wait for the last scroll frame before comparing the position across a reload.
    await expect.poll(() => toolbar.evaluate(node => {
      const margin = parseFloat(getComputedStyle(node).scrollMarginBlockStart);
      return Math.abs(node.getBoundingClientRect().top - margin);
    })).toBeLessThan(0.75);
    const scrollY = await page.evaluate(() => window.scrollY);
    await reload.press("Enter");
    await expect(toolbar).toHaveAttribute("data-scroll", /nearest$/);
    expect(await page.evaluate(() => window.scrollY)).toBe(scrollY);
  });
}

for (const input of ["click", "tap"] as const) {
  test.describe(`first ${input} after resizing the investigation`, () => {
    test.use({ hasTouch: input === "tap", viewport: { width: 393, height: 780 } });

    for (const motion of ["reduce", "no-preference"] as const) {
      test(`opens the recorded case with ${motion} motion`, async ({ page }) => {
        await page.emulateMedia({ reducedMotion: motion });
        await page.goto("/");
        await page.getByRole("button", { name: "Show Telemetry investigation" }).click();
        const panel = page.getByRole("region", { name: "Mars Express", exact: true });
        const evidence = await page.request.get(EXAMPLE);
        await expect(evidence).toBeOK();
        const choosing = page.waitForEvent("filechooser");
        await panel.getByRole("button", { name: "Open JSON", exact: true }).click();
        await (await choosing).setFiles({
          name: "saved.json", mimeType: "application/json", buffer: await evidence.body(),
        });
        await panel.getByRole("button", { name: /^Investigate eclipse 1 / }).press("Enter");
        const eclipse = panel.getByRole("button", { name: /^Eclipse 1 / });
        await expect(eclipse).toBeFocused();

        await page.setViewportSize({ width: 320, height: 680 });
        const text = page.getByRole("combobox", { name: "Text size" });
        await text.selectOption("large");
        const zoom = await page.addStyleTag({ content: ":root { font-size: calc(200% * var(--text-scale)); }" });
        await expect(page.locator("html")).toHaveCSS("font-size", "36px");
        await zoom.evaluate(style => style.parentNode!.removeChild(style));
        await text.selectOption("medium");

        // Let the browser finish reflow and scrolling without repositioning the button.
        const open = panel.getByRole("button", { name: "Open recorded case", exact: true });
        await open.evaluate(button => new Promise<void>((resolve, reject) => {
          let previous = "";
          let stable = 0;
          let frame = requestAnimationFrame(checkPosition);
          const timeout = setTimeout(() => {
            cancelAnimationFrame(frame);
            reject(new Error(`Open recorded case did not settle within 5 s. Last position: ${position()}`));
          }, 5_000);

          function position() {
            const { x, y, width, height } = button.getBoundingClientRect();
            return JSON.stringify({ scrollY, x, y, width, height });
          }

          function checkPosition() {
            const current = position();
            stable = current === previous ? stable + 1 : 0;
            previous = current;
            if (stable < 12) {
              frame = requestAnimationFrame(checkPosition);
              return;
            }
            clearTimeout(timeout);
            resolve();
          }
        }));
        const response = page.waitForResponse(reply => reply.url().endsWith(EXAMPLE));
        if (input === "tap") await open.tap();
        else await open.click();
        expect((await response).ok()).toBe(true);
        await expect(panel.getByRole("button", { name: "Reload recorded case" })).toBeVisible();
      });
    }
  });
}

test("keeps the reader's place when focus leaves a pending case", async ({ page }) => {
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  await page.route("**" + EXAMPLE, async route => {
    const response = await route.fetch();
    await gate;
    await route.fulfill({ response });
  });
  await page.goto("/");
  const workflow = page.getByRole("button", { name: "Show Telemetry investigation" });
  await workflow.click();
  const panel = page.getByRole("region", { name: "Mars Express", exact: true });
  const heading = panel.getByRole("heading", { name: "Mars Express", level: 2, exact: true });
  const appearance = () => heading.evaluate(node => {
    const panel = node.closest(".workflow-panel")!.getBoundingClientRect();
    const box = node.getBoundingClientRect();
    const { fontSize, fontWeight, textAlign } = getComputedStyle(node);
    return { top: Math.round(box.top - panel.top), left: box.left - panel.left, fontSize, fontWeight, textAlign };
  });
  const initial = await appearance();
  await expect(heading).toHaveCount(1);
  try {
    await panel.getByRole("button", { name: "Open recorded case" }).press("Enter");
    await expect(panel.getByText("Opening recorded case…")).toBeVisible();
    await expect(heading).toHaveCount(1);
    expect(await appearance()).toEqual(initial);
    await workflow.focus();
  } finally {
    release();
  }
  // The panel heading exists before the case opens, so wait for the dated result.
  await expect(panel.getByRole("heading", { name: "15 April 2009 UTC" })).toBeVisible();
  await expect(heading).toBeVisible();
  await expect(heading).toHaveCount(1);
  expect(await appearance()).toEqual(initial);
  await expect(workflow).toBeFocused();
  await expect(workflow).toBeInViewport();
});

async function openDayTimeline(panel: Locator) {
  const timeline = panel.getByRole("group", { name: "Synchronised timeline in UTC" });
  await panel.getByRole("button", { name: "Day timeline" }).click();
  await expect(timeline).toBeVisible();
}

async function downloadBytes(download: Download) {
  const stream = await download.createReadStream();
  const parts: Buffer[] = [];
  for await (const part of stream) parts.push(Buffer.from(part));
  return Buffer.concat(parts);
}

async function selectPlotTime(page: Page, plot: Locator, fraction: number, input: "mouse" | "touch" = "mouse") {
  await plot.scrollIntoViewIfNeeded();
  const { x, y, width } = await plot.evaluate((element, fraction) => {
    const svg = element as SVGSVGElement;
    const { width, height } = svg.viewBox.baseVal;
    const matrix = svg.getScreenCTM()!;
    const point = new DOMPoint(fraction * width, height / 2).matrixTransform(matrix);
    return { x: point.x, y: point.y, width: Math.hypot(matrix.a, matrix.b) * width };
  }, fraction);
  if (input === "touch") await page.touchscreen.tap(x, y);
  else await page.mouse.click(x, y);
  return width;
}

async function expectRevealedSource(panel: Locator, timestamp: string) {
  const source = panel.getByRole("region", { name: "Source records" });
  const heading = source.getByRole("heading", { name: "Source records", exact: true });
  await expect(heading).toBeFocused();
  await expect(heading).toBeInViewport({ ratio: 1 });
  await expect(source.locator(".mars-cursor-time").getByText(timestamp, { exact: true })).toBeInViewport({ ratio: 1 });
  const controls = panel.getByRole("group", { name: "Current sample controls" });
  await expect(controls.getByRole("button", { name: "Previous current sample" })).toBeInViewport({ ratio: 1 });
  await expect(controls.getByRole("button", { name: "Next current sample" })).toBeInViewport({ ratio: 1 });
}

test("keeps a selected time in empty track space and in a recorded current gap", async ({ page }) => {
  await page.setViewportSize({ width: 1512, height: 900 });
  const { panel } = await openCase(page);
  await openDayTimeline(panel);
  const source = panel.getByRole("region", { name: "Source records" });
  const timestamp = source.locator(".mars-cursor-time time");
  const commands = panel.getByRole("img", { name: "Command entries" });
  const current = panel.getByRole("img", { name: "NPWD2372 current chart in amperes" });
  const noCommand = source.getByText("No command entry near this time.");
  async function expectSelectedTime(time: number, millisecondsPerPixel: number) {
    const raw = await timestamp.getAttribute("datetime");
    // Pointer coordinates can round to a CSS pixel. A snapped record has its own exact time.
    expect(Math.abs(Date.parse(raw!) - time)).toBeLessThanOrEqual(millisecondsPerPixel + 1);
  }

  const daySpan = 86_400_000;
  for (const offset of [17.5 * 3_600_000, (18 * 3600 + 43 * 60 + 30) * 1000]) {
    const width = await selectPlotTime(page, commands, offset / daySpan);
    await expect(noCommand).toBeVisible();
    await expectSelectedTime(UTC_DAY_MS + offset, daySpan / width);
  }

  const gap = 120_000;
  const width = await selectPlotTime(page, current, gap / daySpan);
  await expect(source.getByText("This time is in a gap in the current readings.")).toBeVisible();
  await expect(source.getByText("NPWD2372 measured current")).toHaveCount(0);
  await expectSelectedTime(UTC_DAY_MS + gap, daySpan / width);
  const gapTime = await timestamp.getAttribute("datetime");
  await panel.getByRole("button", { name: "Comparison", exact: true }).press("Enter");
  await openDayTimeline(panel);
  await expect(timestamp).toHaveAttribute("datetime", gapTime!);
  await expect(source.getByText("This time is in a gap in the current readings.")).toBeVisible();
  await panel.getByRole("button", { name: "Next current sample" }).press("Enter");
  await expect(timestamp).toHaveAttribute("datetime", "2009-04-15T00:04:24.438Z");
  await selectPlotTime(page, current, gap / daySpan);
  await panel.getByRole("button", { name: "Previous current sample" }).press("Enter");
  await expect(timestamp).toHaveAttribute("datetime", "2009-04-15T00:00:08.454Z");

  await panel.getByRole("button", { name: /^Eclipse 1/ }).click();
  const entry = Date.parse("2009-04-15T00:49:37Z");
  await selectPlotTime(page, commands, (entry + 2_000 - FIRST_ECLIPSE_START_MS) / FIRST_ECLIPSE_SPAN_MS);
  await expect(timestamp).toHaveAttribute("datetime", "2009-04-15T00:49:37.000Z");
  await expect(source.getByText("ATTTF310A", { exact: true })).toBeVisible();
  const between = entry + 35_000;
  const eclipseWidth = await selectPlotTime(page, commands, (between - FIRST_ECLIPSE_START_MS) / FIRST_ECLIPSE_SPAN_MS);
  await expect(noCommand).toBeVisible();
  await expectSelectedTime(between, FIRST_ECLIPSE_SPAN_MS / eclipseWidth);
});

test.describe("touch operation tracks", () => {
  test.use({ hasTouch: true });

  test("distinguishes a selected command from the nearest command by touch", async ({ page }) => {
    await page.setViewportSize({ width: 393, height: 852 });
    const { panel } = await openCase(page);
    await chooseTheme(page, "night");
    await panel.getByRole("button", { name: /^Investigate eclipse 4/ }).tap();
    const jump = panel.getByRole("link", { name: "Recorded operations" });
    await jump.tap();
    const operations = panel.getByRole("region", { name: "Recorded operations" });
    await operations.getByRole("button", { name: "Commands (16)" }).tap();
    const command = operations.getByRole("button", { name: "21:45:39.000 UTC AMMMF01A0" });
    await expect(command).toHaveAccessibleDescription("Nearest · 58.563 s later");
    await command.tap();
    await expect(panel.locator(".mars-cursor-time time")).toHaveAttribute("datetime", "2009-04-15T21:45:39.000Z");

    await page.setViewportSize({ width: 320, height: 800 });
    await page.addStyleTag({ content: ":root { font-size: 200%; }" });
    await jump.tap();
    await expect(command).toHaveAccessibleDescription("Selected");
    await expect(command).toHaveAttribute("aria-current", "true");
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.offsetWidth)).toBe(0);
  });

  test("selects visible operation marks on narrow full-day tracks", async ({ page }) => {
    const { panel } = await openCase(page);
    await openDayTimeline(panel);
    const source = panel.getByRole("region", { name: "Source records" });
    const timestamp = source.locator(".mars-cursor-time time");
    const commands = panel.getByRole("img", { name: "Command entries" });
    const events = panel.getByRole("img", { name: "Flight events" });
    const daySpan = 86_400_000;
    await page.getByRole("combobox", { name: "Text size" }).selectOption("large");
    await page.addStyleTag({ content: ":root { font-size: calc(200% * var(--text-scale)); }" });

    for (const width of [320, 393]) {
      await page.setViewportSize({ width, height: 900 });
      for (const [plot, time, label] of [
        [commands, "2009-04-15T18:45:47.000Z", "MAPO.0000006784"],
        [events, "2009-04-15T16:07:57.000Z", "4000_KM_ASCEND"],
      ] as const) {
        await selectPlotTime(page, plot, (Date.parse(time) - UTC_DAY_MS) / daySpan, "touch");
        await expect(timestamp).toHaveAttribute("datetime", time);
        await expect(source.locator(".mars-cursor-time").getByText(label, { exact: true })).toBeVisible();
      }

      const empty = 17.5 * 3_600_000;
      const plotWidth = await selectPlotTime(page, commands, empty / daySpan, "touch");
      await expect(source.getByText("No command entry near this time.")).toBeVisible();
      const selected = Date.parse((await timestamp.getAttribute("datetime"))!);
      expect(Math.abs(selected - UTC_DAY_MS - empty)).toBeLessThanOrEqual(daySpan / plotWidth + 1);
    }
  });
});

test("compares the four recorded eclipses and reopens the downloaded investigation", async ({ page }) => {
  const { panel, example } = await openCase(page);
  await panel.getByText("Source and licence", { exact: true }).press("Enter");
  await expect(panel.getByRole("link", { name: "Mars Express Power Challenge dataset" }))
    .toHaveAttribute("href", "https://doi.org/10.5281/zenodo.6327379");
  await expect(panel.getByRole("link", { name: /CC BY 4.0/ })).toHaveAttribute("href", "https://creativecommons.org/licenses/by/4.0/");
  await expect(panel.getByText("4 complete Mars penumbra intervals", { exact: true })).toBeVisible();
  const context = panel.getByRole("button", { name: "How to read this" });
  await context.press("Enter");
  const guide = panel.getByRole("dialog", { name: "How to read this" });
  await expect(guide.getByRole("tabpanel", { name: "Eclipses" })).toContainText("Mars partly blocks sunlight");
  await guide.getByRole("tab", { name: "Checks & source" }).click();
  await expect(guide.getByRole("tabpanel", { name: "Checks & source" }))
    .toContainText(/angles.*requirements for simplified spacecraft scenarios/i);
  await page.keyboard.press("Escape");
  await expect(context).toBeFocused();
  const durations = panel.locator(".mars-duration-values");
  await expect(durations.locator("dt")).toHaveText(["LTDATA daily eclipse duration", "EVTF Mars penumbra total"]);
  await expect(durations.locator("dd")).toHaveText(["40 min 4 s", "159 min 16 s"]);
  await panel.getByText("Source and licence", { exact: true }).press("Enter");
  const comparison = panel.getByRole("region", { name: "Comparison across Mars eclipses" });
  await expect(comparison.getByRole("row")).toHaveCount(5);
  const timeline = panel.getByRole("group", { name: "Synchronised timeline in UTC" });
  const day = panel.getByRole("button", { name: "Day timeline" });
  const compare = panel.getByRole("button", { name: "Comparison", exact: true });
  await expect(timeline).toHaveCount(0);
  await expect(compare).toHaveAttribute("aria-pressed", "true");
  await day.press("Enter");
  await expect(day).toHaveAttribute("aria-pressed", "true");
  await expect(timeline).toBeVisible();
  await expect(comparison).toHaveCount(0);
  await compare.press("Enter");
  await expect(timeline).toHaveCount(0);
  await panel.getByRole("button", { name: /^Investigate eclipse 1/ }).click();
  await expect(panel.getByRole("heading", { name: "Eclipse 1 · NPWD2372" })).toBeVisible();
  const sections = panel.getByRole("navigation", { name: "Explore the selected eclipse" });
  for (const [link, heading] of [["Plots", "Measurements and operations"],
    ["Source records", "Source records"], ["Current statistics", "Current statistics for NPWD2372"]]) {
    await sections.getByRole("link", { name: link, exact: true }).press("Enter");
    await expect(panel.getByRole("heading", { name: heading, exact: true })).toBeFocused();
  }
  const shadow = panel.getByRole("region", { name: "Full shadow" });
  await expect(shadow.getByText("75 samples", { exact: true })).toBeVisible();
  await expect(shadow.getByText("0.1598 A", { exact: true })).toBeVisible();
  await expect(shadow.getByText("0.0022 A", { exact: true })).toBeVisible();
  await expect(shadow.getByText("0.0015 A", { exact: true })).toBeVisible();
  await expect(shadow.getByText("0.3739 A", { exact: true })).toBeVisible();

  const channel = panel.getByRole("combobox", { name: "Thermal current channel" });
  await expect(channel.getByRole("option")).toHaveText(["NPWD2372", "NPWD2721", "NPWD2771"]);
  await channel.selectOption("2");
  await expect(panel.getByRole("heading", { name: "Eclipse 1 · NPWD2771" })).toBeVisible();
  await expect(shadow.getByText("0.1855 A", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Show Inspect evidence" }).click();
  await page.getByRole("button", { name: "Show Telemetry investigation" }).click();
  await expect(channel).toHaveValue("2");
  await expect(panel.getByRole("button", { name: /^Eclipse 1/ })).toHaveAttribute("aria-pressed", "true");

  const downloadEvent = page.waitForEvent("download");
  const downloadButton = panel.getByRole("button", { name: "Download JSON" });
  await downloadButton.focus();
  await page.keyboard.press("Enter");
  const download = await downloadEvent;
  expect(download.suggestedFilename()).toBe("orbirig-mars-express-investigation-2009-04-15.json");
  const evidence = await downloadBytes(download);
  expect(evidence.equals(await example.body())).toBe(true);

  const choosing = page.waitForEvent("filechooser");
  await panel.getByRole("button", { name: "Open JSON" }).focus();
  await page.keyboard.press("Enter");
  const inspected = page.waitForResponse(response => response.url().endsWith(INSPECT) && response.ok());
  await (await choosing).setFiles({ name: "saved.json", mimeType: "application/json", buffer: evidence });
  await expect(panel.getByRole("status", { name: "Investigation status" })).toHaveText("Investigation evidence rechecked.");
  expect((await (await inspected).body()).equals(evidence)).toBe(true);
  await expect(shadow.getByText("0.1855 A", { exact: true })).toBeVisible();
  await expect(channel).toHaveValue("2");
});

test("shows a dark eclipse disc and a visible corona in both themes", async ({ page }) => {
  const { panel } = await openCase(page);
  await panel.getByRole("button", { name: /^Investigate eclipse 4/ }).click();
  const icon = panel.getByRole("heading", { name: "Eclipse 4 · NPWD2372" }).locator("svg");
  await expect(icon).toBeVisible();
  for (const palette of ["day", "night"]) {
    await chooseTheme(page, palette);
    await expect(page.locator("html")).toHaveAttribute("data-theme", palette);
    const [disc, ring, corona] = await icon.locator("circle").evaluateAll(circles => {
      const context = document.createElement("canvas").getContext("2d")!;
      return circles.map((circle, index) => {
        const style = getComputedStyle(circle);
        context.clearRect(0, 0, 1, 1);
        context.fillStyle = "transparent";
        context.fillStyle = index === 0 ? style.fill : style.stroke;
        context.fillRect(0, 0, 1, 1);
        return Array.from(context.getImageData(0, 0, 1, 1).data);
      });
    });
    expect(disc[3]).toBe(255);
    expect(Math.max(...disc.slice(0, 3))).toBeLessThan(64);
    for (const outline of [ring, corona]) {
      expect(outline[3]).toBe(255);
      expect(Math.min(...outline.slice(0, 3))).toBeGreaterThan(96);
    }
  }
});

test("keeps eclipse navigation and source links large enough to tap on narrow screens", async ({ page }) => {
  const { panel } = await openCase(page);
  await panel.getByRole("button", { name: /^Investigate eclipse 4/ }).click();
  await panel.getByText("Source and licence", { exact: true }).press("Enter");
  const navigation = panel.getByRole("navigation", { name: "Explore the selected eclipse" });
  const source = panel.locator(".mars-provenance");
  const operations = panel.getByRole("link", { name: "Recorded operations", exact: true });
  const links = navigation.getByRole("link").or(source.getByRole("link")).or(operations);
  await expect(links).toHaveCount(6);
  for (const width of [320, 393]) {
    await page.setViewportSize({ width, height: 680 });
    for (const link of await links.all()) {
      await expect(link).toBeVisible();
      // Measure CSS pixels directly. Converting page coordinates can turn 44 px into 43.999996 px.
      const box = await link.evaluate(element => {
        const { width, height, left, right } = element.getBoundingClientRect();
        return { width, height, left, right, label: element.textContent ?? "" };
      });
      expect(box.width, box.label).toBeGreaterThanOrEqual(44);
      expect(box.height, box.label).toBeGreaterThanOrEqual(44);
      expect(box.left).toBeGreaterThanOrEqual(0);
      expect(box.right).toBeLessThanOrEqual(width);
    }
  }
});

test.describe("day timeline reading guide", () => {
  test.use({ hasTouch: true, viewport: { width: 393, height: 852 } });

  test("returns to the selected command after closing the guide by touch", async ({ page }) => {
    const { panel } = await openCase(page);
    await panel.getByRole("button", { name: "Day timeline" }).tap();
    const channel = panel.getByRole("combobox", { name: "Thermal current channel" });
    await channel.selectOption("1");
    const operations = panel.getByRole("region", { name: "Recorded operations" });
    await operations.getByRole("button", { name: "Commands (319)" }).tap();
    const command = operations.getByRole("button", { name: "00:06:49.000 UTC ASSSF06A0", exact: true });
    await command.tap();
    const trigger = panel.getByRole("button", { name: "How to read this" });
    await trigger.tap();
    const guide = page.getByRole("dialog", { name: "How to read this" });
    await expect(guide.getByRole("tab", { name: "Measurements", selected: true })).toBeVisible();
    await expect(guide.getByRole("tabpanel", { name: "Measurements" })).toContainText("Solar aspect angles");
    await guide.getByRole("tab", { name: "Operations" }).tap();
    await expect(guide.getByRole("tabpanel", { name: "Operations" }))
      .toContainText("Timing alone cannot explain why a current changed.");
    await guide.getByRole("button", { name: "Close" }).tap();
    await expect(trigger).toBeFocused();
    await expect(trigger).toBeInViewport({ ratio: 1 });
    await expect(command).toHaveAttribute("aria-current", "true");
    await expect(panel.locator(".mars-cursor-time time")).toHaveAttribute("datetime", "2009-04-15T00:06:49.000Z");
    await expect(channel).toHaveValue("1");
    await expect(panel.getByRole("button", { name: "Day timeline" })).toHaveAttribute("aria-pressed", "true");
  });
});

test("reopens the reading guide when Enter immediately follows Escape", async ({ page }) => {
  const { panel } = await openCase(page);
  const trigger = panel.getByRole("button", { name: "How to read this" });
  const guide = panel.getByRole("dialog", { name: "How to read this" });
  await trigger.press("Enter");
  await guide.getByRole("tab", { name: "Operations" }).click();

  // Send Enter before waiting for the browser's queued close event.
  await page.keyboard.press("Escape");
  await page.keyboard.press("Enter");
  await expect(guide.getByRole("button", { name: "Close" })).toBeFocused();
  await expect(guide.getByRole("tab", { name: "Eclipses", selected: true })).toBeVisible();
});

test("keeps the page in place when scrolling over the reading guide backdrop", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  const { panel } = await openCase(page);
  await panel.getByRole("button", { name: /^Investigate eclipse 4/ }).press("Enter");
  const trigger = panel.getByRole("button", { name: "How to read this" });
  await trigger.evaluate(button => button.scrollIntoView({ block: "center" }));
  const scrollY = () => page.evaluate(() => window.scrollY);
  const initialScroll = await scrollY();
  expect(initialScroll).toBeGreaterThan(0);

  await trigger.press("Enter");
  const guide = panel.getByRole("dialog", { name: "How to read this" });
  await expect(guide).toBeVisible();
  await guide.getByRole("tab", { name: "Operations" }).click();
  expect(await scrollY()).toBe(initialScroll);
  // Scroll outside the dialog, where the wheel would otherwise move the page behind it.
  await page.mouse.move(10, 450);
  await page.mouse.wheel(0, 620);
  await page.evaluate(() => new Promise<void>(resolve => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
  }));
  expect(await scrollY()).toBe(initialScroll);

  await page.keyboard.press("Escape");
  await expect(guide).toBeHidden();
  await expect(trigger).toBeFocused();
  expect(await scrollY()).toBe(initialScroll);

  // Start a new wheel gesture over the page, then check keyboard scrolling separately.
  await page.mouse.move(100, 450);
  await page.mouse.wheel(0, -620);
  await expect.poll(scrollY).toBe(0);
  await page.keyboard.press("PageDown");
  await expect.poll(scrollY).toBeGreaterThan(0);
});

test("keeps the end of the reading guide readable in a short window", async ({ page }) => {
  const { panel } = await openCase(page);
  await page.setViewportSize({ width: 320, height: 200 });
  await page.getByRole("combobox", { name: "Text size" }).selectOption("large");
  await page.addStyleTag({ content: ":root { font-size: calc(200% * var(--text-scale)); }" });
  const trigger = panel.getByRole("button", { name: "How to read this" });
  await trigger.press("Enter");
  const guide = page.getByRole("dialog", { name: "How to read this" });
  await page.keyboard.press("Tab");
  const eclipses = guide.getByRole("tab", { name: "Eclipses" });
  await expect(eclipses).toBeFocused();
  await expect(guide.getByRole("tablist")).toHaveAttribute("aria-orientation", "vertical");
  await eclipses.press("ArrowDown");
  const measurements = guide.getByRole("tab", { name: "Measurements", selected: true });
  await expectFocusedControlFullyVisible(measurements);
  await measurements.press("ArrowUp");
  await expect(eclipses).toBeFocused();
  await eclipses.press("End");
  const checks = guide.getByRole("tab", { name: "Checks & source", selected: true });
  await expect(checks).toBeFocused();
  await checks.press("Tab");
  const terms = guide.getByRole("tabpanel", { name: "Checks & source" });
  await expect(terms).toBeFocused();
  await terms.press("End");

  // A long definition can intersect the viewport while its final line is clipped.
  await expect.poll(() => terms.evaluate(element => {
    const definition = element.querySelector("dd:last-child")!;
    const bottom = definition.getBoundingClientRect().bottom;
    const lineHeight = parseFloat(getComputedStyle(definition).lineHeight);
    const content = element.closest(".workflow-help-content")!.getBoundingClientRect();
    const dialog = element.closest("dialog")!.getBoundingClientRect();
    return bottom - lineHeight >= Math.max(content.top, dialog.top)
      && bottom <= Math.min(content.bottom, dialog.bottom);
  })).toBe(true);
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
  await trigger.press("Enter");
  await expect(guide.getByRole("button", { name: "Close" })).toBeInViewport({ ratio: 1 });
});

test("switches reading guide categories and returns to the same eclipse and sample", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const { panel } = await openCase(page);
  const channel = panel.getByRole("combobox", { name: "Thermal current channel" });
  await channel.selectOption("1");
  await panel.getByRole("button", { name: /^Investigate eclipse 4/ }).press("Enter");
  const trigger = panel.getByRole("button", { name: "How to read this" });
  const guide = page.getByRole("dialog", { name: "How to read this" });
  const close = guide.getByRole("button", { name: "Close" });
  const tabList = guide.getByRole("tablist", { name: "Reading guide categories" });
  const eclipses = tabList.getByRole("tab", { name: "Eclipses" });
  const measurements = tabList.getByRole("tab", { name: "Measurements" });
  const checks = tabList.getByRole("tab", { name: "Checks & source" });
  const content = guide.locator(".workflow-help-content");
  await chooseTheme(page, "night");
  await trigger.press("Enter");
  await expect(close).toBeFocused();
  await expect(eclipses).toHaveAttribute("aria-selected", "true");
  await expect(guide.getByRole("tabpanel", { name: "Eclipses" })).toContainText("Missing readings do not count as zero.");

  for (const [width, columns] of [[1440, 4], [768, 4], [393, 2], [320, 2]]) {
    await page.setViewportSize({ width, height: 800 });
    expect(await tabList.evaluate(node => getComputedStyle(node).gridTemplateColumns.split(" ").length)).toBe(columns);
    expect(await tabList.getByRole("tab").evaluateAll(wordsSplitAcrossLines)).toEqual([]);
    expect(await content.evaluate(node => node.scrollWidth - node.clientWidth)).toBe(0);
  }

  // A narrower window can move the trigger off screen while the guide is open.
  await page.setViewportSize({ width: 320, height: 400 });
  await page.addStyleTag({ content: ":root { font-size: calc(200% * var(--text-scale)); }" });
  await expect(close).toBeInViewport({ ratio: 1 });
  expect(await guide.getByRole("heading").or(tabList.getByRole("tab")).evaluateAll(wordsSplitAcrossLines)).toEqual([]);
  expect(await content.evaluate(node => node.scrollWidth - node.clientWidth)).toBe(0);
  expect(await content.evaluate(node => node.clientHeight / parseFloat(getComputedStyle(node).lineHeight)))
    .toBeGreaterThanOrEqual(3);

  await close.press("Tab");
  await expect(eclipses).toBeFocused();
  await eclipses.press("ArrowRight");
  await expect(measurements).toBeFocused();
  await expect(measurements).toHaveAttribute("aria-selected", "true");
  await expect(guide.getByRole("tabpanel")).toHaveCount(1);
  await expect(guide.getByRole("tabpanel", { name: "Measurements" })).toContainText("Solar aspect angles");
  await measurements.press("Home");
  await expect(eclipses).toBeFocused();
  await eclipses.press("ArrowLeft");
  await expect(checks).toBeFocused();
  await expect(checks).toHaveAttribute("aria-selected", "true");
  await checks.press("Tab");
  const terms = guide.getByRole("tabpanel", { name: "Checks & source" });
  await expect(terms).toBeFocused();
  await terms.press("End");
  await expect(terms.getByText(/whether the observations match the bundled excerpt/)).toBeInViewport();
  await expect(close).toBeInViewport({ ratio: 1 });
  await page.keyboard.press("Escape");
  await expect(guide).toBeHidden();
  await expect(trigger).toBeFocused();
  await expect(trigger).toBeInViewport({ ratio: 1 });

  await trigger.click();
  await expect(eclipses).toHaveAttribute("aria-selected", "true");
  await expect(content).toHaveJSProperty("scrollTop", 0);
  await close.click();
  await expect(trigger).toBeFocused();
  await expect(panel.getByRole("button", { name: /^Eclipse 4/ })).toHaveAttribute("aria-pressed", "true");
  await expect(panel.locator(".mars-cursor-time time")).toHaveAttribute("datetime", "2009-04-15T21:44:40.437Z");
  await expect(channel).toHaveValue("1");
});

async function expectComparisonInView(panel: Locator) {
  const table = panel.getByRole("table", { name: /Mean current · NPWD2372/ });
  await expect(table.locator("caption")).toBeInViewport({ ratio: 1 });
  await expect(table.locator("thead")).toBeInViewport({ ratio: 1 });
  await expect(table.locator("tbody tr").first()).toBeInViewport({ ratio: 1 });
}

test("keeps the connected view choices in one desktop row and two mobile columns", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1400 });
  await page.goto("/");
  await page.getByRole("button", { name: "Show Telemetry investigation" }).click();
  const panel = page.getByRole("region", { name: "Mars Express", exact: true });
  await panel.getByRole("button", { name: "Open recorded case", exact: true }).click();
  await expect(panel.getByRole("heading", { name: "15 April 2009 UTC" })).toBeVisible();
  const views = panel.getByRole("group", { name: "Investigation view" });
  for (const width of [1440, 393, 440]) {
    await page.setViewportSize({ width, height: 1400 });
    await views.getByRole("button", { name: "Comparison", exact: true }).click();
    await views.getByRole("button", { name: "Day timeline", exact: true }).click();
    const buttons = views.locator("button[aria-pressed]");
    await expect(buttons).toHaveCount(6);
    await expect(views.locator('button[aria-pressed="true"]')).toHaveAccessibleName("Day timeline");
    const bounds = await buttons.evaluateAll(elements => elements.map(element => {
      const { top, left, right, width, height } = element.getBoundingClientRect();
      return { top, left, right, width, height };
    }));
    const rows: (typeof bounds)[] = [];
    for (const box of bounds) {
      const row = rows.find(row => Math.abs(row[0].top - box.top) < 1);
      if (row) row.push(box);
      else rows.push([box]);
      expect(box.width).toBeGreaterThanOrEqual(44);
      expect(box.height).toBeGreaterThanOrEqual(44);
      expect(box.right).toBeLessThanOrEqual(width);
    }
    expect(rows.map(row => row.length)).toEqual(width === 1440 ? [6] : [2, 2, 2]);
    for (const row of rows) {
      for (let index = 1; index < row.length; index++) {
        expect(row[index].left - row[index - 1].right).toBeCloseTo(1, 0);
      }
      if (width !== 1440) expect(row[0].width).toBeCloseTo(row[1].width, 0);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.offsetWidth)).toBe(0);
  }
});

test("keeps the active view and its UTC range in sight across the recorded eclipses", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 820 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  const { panel } = await openCase(page);
  const plot = panel.getByRole("img", { name: "NPWD2372 current chart in amperes" });
  const views = panel.getByRole("group", { name: "Investigation view" });
  const day = views.getByRole("button", { name: "Day timeline" });
  await day.focus();
  await day.evaluate(button => button.scrollIntoView({ block: "end" }));
  await day.press("Enter");
  await expect(plot).toBeInViewport({ ratio: 1 });
  const controlsTop = () => views.evaluate(group => group.getBoundingClientRect().top);
  const margin = await controlsTop();
  expect(margin).toBeGreaterThan(0);
  expect(margin).toBeLessThan(await views.evaluate(group => group.getBoundingClientRect().height));
  const angles = panel.getByRole("img", { name: "Solar panel and spacecraft-axis angles in degrees" });
  const reading = panel.locator(".mars-cursor-time time");
  await expect(angles).toBeInViewport({ ratio: 1 });
  await expect(reading).toBeInViewport({ ratio: 1 });
  const range = panel.locator(".mars-plot-range");
  await expect(range).toHaveText("Plot range 00:00–24:00 UTC");
  const intervals = ["00:32:57–01:33:01", "07:26:50–08:26:44", "14:20:42–15:20:26", "21:14:35–22:14:09"];
  for (const [index, interval] of intervals.entries()) {
    const eclipse = views.getByRole("button", { name: new RegExp("^Eclipse " + (index + 1) + " ") });
    await eclipse.press("Enter");
    await expect(eclipse).toBeFocused();
    await expect(views).toBeInViewport({ ratio: 1 });
    expect(await controlsTop()).toBeCloseTo(margin, 0);
    await expect(range).toHaveText("Plot range " + interval + " UTC");
    await expect(plot).toBeInViewport({ ratio: 1 });
    await expect(angles).toBeInViewport({ ratio: 1 });
    await expect(reading).toBeInViewport({ ratio: 1 });
  }
  const top = await page.evaluate(() => scrollY);
  await views.getByRole("button", { name: /^Eclipse 4 / }).press("Enter");
  expect(await page.evaluate(() => scrollY)).toBe(top);

  const compare = views.getByRole("button", { name: "Comparison", exact: true });
  await compare.focus();
  await views.evaluate(group => group.scrollIntoView({ block: "end" }));
  await compare.press("Enter");
  await expect(compare).toBeFocused();
  await expectComparisonInView(panel);
  await expect(views).toBeInViewport({ ratio: 1 });
  expect(await controlsTop()).toBeCloseTo(margin, 0);

  // A taller viewport can show the complete investigation without moving the controls.
  await page.setViewportSize({ width: 1440, height: 1600 });
  await day.press("Enter");
  await expect(panel.locator(".mars-exploration")).toBeInViewport({ ratio: 1 });
  const first = views.getByRole("button", { name: /^Eclipse 1 / });
  await first.focus();
  await views.evaluate(group => window.scrollBy(0, -group.getBoundingClientRect().height));
  const settled = await page.evaluate(() => scrollY);
  await page.keyboard.press("Enter");
  await expect(first).toHaveAttribute("aria-pressed", "true");
  await expect(panel.locator(".mars-exploration")).toBeInViewport({ ratio: 1 });
  expect(await page.evaluate(() => scrollY)).toBe(settled);
});

test("moves visible Mars Express plots only to reveal another result", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 820 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  const { panel } = await openCase(page);
  const views = panel.getByRole("group", { name: "Investigation view" });
  const plot = panel.getByRole("img", { name: "NPWD2372 current chart in amperes" });
  const angles = panel.getByRole("img", { name: "Solar panel and spacecraft-axis angles in degrees" });
  const reading = panel.locator(".mars-cursor-time time");
  await panel.getByRole("button", { name: /^Investigate eclipse 4 / }).press("Enter");
  await expect(views).toBeInViewport({ ratio: 1 });

  // The operations timeline extends below the plots and the selected reading.
  await views.evaluate(group => {
    const { top, height } = group.getBoundingClientRect();
    window.scrollBy(0, top - height);
  });
  await expect(angles).toBeInViewport({ ratio: 1 });
  await expect(reading).toBeInViewport({ ratio: 1 });
  await expect(panel.locator(".mars-exploration")).not.toBeInViewport({ ratio: 1 });
  const before = await page.evaluate(() => scrollY);
  await views.getByRole("button", { name: /^Eclipse 3 / }).press("Enter");
  await expect(plot).toBeInViewport({ ratio: 1 });
  await expect(angles).toBeInViewport({ ratio: 1 });
  await expect(reading).toBeInViewport({ ratio: 1 });
  expect(await page.evaluate(() => scrollY)).toBe(before);

  // A visible current plot alone still leaves room to reveal the angle plot.
  await angles.evaluate(el => window.scrollBy(0, el.getBoundingClientRect().bottom - innerHeight - 20));
  await expect(plot).toBeInViewport({ ratio: 1 });
  await expect(angles).not.toBeInViewport({ ratio: 1 });
  await views.getByRole("button", { name: /^Eclipse 2 / }).press("Enter");
  await expect(angles).toBeInViewport({ ratio: 1 });
  await expect(views).toBeInViewport({ ratio: 1 });
});

test.describe("short investigation views", () => {
  test.use({ hasTouch: true, viewport: { width: 393, height: 640 } });
  test("opens the selected eclipse and its current plot together on a phone", async ({ page }) => {
    await page.setViewportSize({ width: 393, height: 852 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    const { panel } = await openCase(page);
    await page.addStyleTag({ content: ':root { font-family: "DejaVu Sans", system-ui, sans-serif; }' });
    await chooseTheme(page, "day");
    await panel.getByRole("combobox", { name: "Thermal current channel" }).selectOption("1");
    await panel.getByRole("button", { name: /^Investigate eclipse 2 / }).tap();

    const choice = panel.getByRole("button", { name: /^Eclipse 2 / });
    await expect(choice).toBeFocused();
    await expect(choice).toBeInViewport({ ratio: 1 });
    await expect(panel.getByRole("img", { name: "NPWD2721 current chart in amperes" })).toBeInViewport({ ratio: 1 });
    await expect(panel.getByRole("button", { name: "Go to plot" })).toHaveCount(0);
    await expect(panel.locator(".mars-cursor-time time")).toHaveAttribute("datetime", "2009-04-15T07:56:56.437Z");

    const markers = panel.getByRole("group", { name: "Recorded eclipse markers" }).getByRole("button");
    const boxes = await markers.evaluateAll(buttons => buttons.map(button => button.getBoundingClientRect()));
    expect(boxes).toHaveLength(4);
    for (const box of boxes) expect(box.height).toBeGreaterThanOrEqual(44);
    expect(boxes[0].top).toBeCloseTo(boxes[1].top, 0);
    expect(boxes[2].top).toBeCloseTo(boxes[3].top, 0);
    expect(boxes[2].top).toBeGreaterThanOrEqual(boxes[0].bottom);
  });

  test("keeps the view choices above the day plots and comparison on a phone", async ({ page }) => {
    await page.setViewportSize({ width: 393, height: 852 });
    const { panel } = await openCase(page);
    const views = panel.getByRole("group", { name: "Investigation view" });
    const day = views.getByRole("button", { name: "Day timeline" });
    const compare = views.getByRole("button", { name: "Comparison", exact: true });
    for (const choice of [day, compare, day, compare]) {
      await views.evaluate(group => group.scrollIntoView({ block: "end" }));
      await choice.tap();
      await expect(views).toBeInViewport({ ratio: 1 });
      const margin = await views.evaluate(group => group.getBoundingClientRect().top);
      expect(margin).toBeGreaterThan(0);
      expect(margin).toBeLessThan(await choice.evaluate(button => button.getBoundingClientRect().height));
      if (choice === day) {
        await expect(panel.getByRole("img", { name: "NPWD2372 current chart in amperes" })).toBeInViewport({ ratio: 1 });
      } else {
        await expectComparisonInView(panel);
      }
    }
  });

  test("offers a route to the plot from a table row and direct eclipse choices", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    const { panel } = await openCase(page);
    await panel.getByRole("button", { name: /^Investigate eclipse 1 / }).tap();
    const first = panel.getByRole("button", { name: /^Eclipse 1 / });
    await expect(first).toBeFocused();
    const jump = panel.getByRole("button", { name: "Go to plot" });
    await expect(first).toBeInViewport({ ratio: 1 });
    await expect(jump).toBeInViewport({ ratio: 1 });
    await jump.tap();
    const plot = panel.getByRole("img", { name: "NPWD2372 current chart in amperes" });
    // At this height the workspace heading may not fit above the plot with wider fonts.
    const caption = panel.locator(".mars-panel figcaption").first();
    await expect(caption.getByText("Eclipse 1", { exact: true })).toBeInViewport({ ratio: 1 });
    await expect(caption.getByText("NPWD2372 current")).toBeInViewport({ ratio: 1 });
    await expect(plot).toBeInViewport({ ratio: 1 });
    await expect(panel.locator(".mars-plot-range")).toBeInViewport({ ratio: 1 });
    await page.setViewportSize({ width: 393, height: 800 });
    await jump.tap();
    await expect(panel.getByRole("heading", { name: "Eclipse 1 · NPWD2372" })).toBeInViewport({ ratio: 1 });
    await expect(plot).toBeInViewport({ ratio: 1 });
    await page.setViewportSize({ width: 393, height: 640 });
    await panel.getByRole("button", { name: /^Eclipse 2 / }).tap();
    await expect(jump).toBeInViewport({ ratio: 1 });
    await jump.press("Enter");
    await expect(plot).toBeInViewport({ ratio: 1 });
    await panel.getByRole("button", { name: "Back to comparison" }).press("Enter");
    await expect(panel.getByRole("button", { name: "Comparison", exact: true })).toBeFocused();
    await expectComparisonInView(panel);

    await page.setViewportSize({ width: 393, height: 360 });
    await panel.getByRole("button", { name: "Day timeline" }).press("Enter");
    await first.press("Enter");
    await panel.getByRole("button", { name: "Comparison", exact: true }).press("Enter");
    await expect(jump).toHaveCount(0);
    const table = panel.getByRole("button", { name: "Go to table" });
    await expect(table).toBeInViewport({ ratio: 1 });
    await table.press("Enter");
    await expect(panel.getByRole("region", { name: "Comparison across Mars eclipses" })).toBeFocused();
    await expectComparisonInView(panel);
  });
});

test("keeps focus and shortcuts in reach across successive views with enlarged text", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  const { panel } = await openCase(page);
  await page.getByRole("combobox", { name: "Text size" }).selectOption("large");
  await page.addStyleTag({ content: ":root { font-size: calc(200% * var(--text-scale)); }" });
  const views = panel.getByRole("group", { name: "Investigation view" });
  const first = views.getByRole("button", { name: /^Eclipse 1 / });
  const plot = views.getByRole("button", { name: "Go to plot" });
  await panel.getByRole("button", { name: /^Investigate eclipse 1 / }).press("Enter");
  await expect(first).toBeFocused();
  await expect(plot).toBeInViewport({ ratio: 1 });
  const day = views.getByRole("button", { name: "Day timeline" });
  const compare = views.getByRole("button", { name: "Comparison", exact: true });
  const table = views.getByRole("button", { name: "Go to table" });
  for (const [choice, shortcut] of [[day, plot], [first, plot], [day, plot], [compare, table]]) {
    await choice.press("Enter");
    await expect(choice).toBeFocused();
    await expect(choice).toBeInViewport({ ratio: 1 });
    await expect(shortcut).toBeInViewport({ ratio: 1 });
  }
  await table.press("Enter");
  // Stacked rows carry their own phase labels and can be taller than the window.
  const comparison = panel.getByRole("region", { name: "Comparison across Mars eclipses" });
  await expect(comparison).toBeFocused();
  await expect(comparison.getByText("Mean current · NPWD2372")).toBeInViewport({ ratio: 1 });
  const row = comparison.locator("tbody tr").first();
  await expect(row.getByRole("button", { name: /^Investigate eclipse 1 / })).toBeInViewport({ ratio: 1 });
  await expect(row.getByText(/Before entry/)).toBeInViewport({ ratio: 1 });
});

for (const scale of [2, 4]) {
  test.describe(`investigation views at ${scale}× zoom`, () => {
    test.skip(({ browserName }) => browserName !== "chromium", "Pinch zoom emulation uses Chromium's DevTools Protocol.");
    test.use({ viewport: { width: 393, height: 640 }, isMobile: true, hasTouch: true });

    test("keeps the plot shortcut in the visual viewport without undoing a horizontal pan", async ({ page, context }) => {
      await page.emulateMedia({ reducedMotion: "reduce" });
      const { panel } = await openCase(page);
      const day = panel.getByRole("button", { name: "Day timeline" });
      const session = await context.newCDPSession(page);
      await session.send("Emulation.setPageScaleFactor", { pageScaleFactor: scale });
      await expect.poll(() => page.evaluate(() => window.visualViewport?.scale)).toBe(scale);
      await day.evaluate(button => {
        button.focus({ preventScroll: true });
        const { offsetTop, height } = window.visualViewport!;
        window.scrollBy({ top: button.getBoundingClientRect().bottom - offsetTop - height + 8, behavior: "instant" });
      });
      await page.mouse.move(90, 200);
      // Pan just short of the right edge to avoid rounding at the scroll limit.
      await page.mouse.wheel(380 * (scale - 1), 0);
      await expect.poll(() => page.evaluate(() => window.visualViewport!.pageLeft)).toBeGreaterThan(180);
      const left = await page.evaluate(() => window.visualViewport!.pageLeft);
      await page.keyboard.press("Enter");
      await expect(day).toBeFocused();
      const jump = panel.getByRole("button", { name: "Go to plot" });
      const { pageLeft, ...gaps } = await jump.evaluate(visualViewportBounds);
      expect(pageLeft).toBe(left);
      expect(Math.min(...Object.values(gaps))).toBeGreaterThanOrEqual(0);

      await session.send("Emulation.setPageScaleFactor", { pageScaleFactor: 1 });
      await expect.poll(() => page.evaluate(() => window.visualViewport?.scale)).toBe(1);
      await expect(day).toBeFocused();
      await expect(jump).toBeInViewport({ ratio: 1 });
      // The full row has room for the label on one line after zooming out.
      await expect.poll(() => jump.evaluate(button => {
        const label = document.createRange();
        label.selectNodeContents(button);
        return label.getClientRects().length;
      })).toBe(1);

      await panel.getByRole("button", { name: /^Eclipse 1 / }).press("Enter");
      await day.press("Enter");
      await expect(day).toBeFocused();
      await expect(day).toBeInViewport({ ratio: 1 });
      await expect(jump).toHaveCount(0);
      await expect(panel.getByRole("img", { name: "NPWD2372 current chart in amperes" }))
        .toBeInViewport({ ratio: 1 });
    });
  });
}

test.describe("zoomed tablet investigation views", () => {
  test.skip(({ browserName }) => browserName !== "chromium", "Pinch zoom uses Chromium's DevTools Protocol.");
  test.use({ viewport: { width: 768, height: 1024 }, isMobile: true, hasTouch: true });

  test("reveals the start of the plot and table only when following a shortcut after panning", async ({ page, context }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    const { panel } = await openCase(page);
    const views = panel.getByRole("group", { name: "Investigation view" });
    const session = await context.newCDPSession(page);
    await session.send("Emulation.setPageScaleFactor", { pageScaleFactor: 2 });
    await expect.poll(() => page.evaluate(() => window.visualViewport?.scale)).toBe(2);

    for (const [view, shortcut, region, caption] of [
      ["Day timeline", "Go to plot", ".mars-panel", "Day timeline"],
      ["Comparison", "Go to table", ".mars-table-scroll", "Mean current · NPWD2372"],
    ] as const) {
      const choice = views.getByRole("button", { name: view, exact: true });
      await choice.evaluate(button => button.scrollIntoView({ block: "center" }));
      await choice.focus();
      await page.mouse.move(90, 200);
      await page.mouse.wheel(340, 0);
      await expect.poll(() => page.evaluate(() => window.visualViewport!.pageLeft)).toBeGreaterThan(150);
      const left = await page.evaluate(() => window.visualViewport!.pageLeft);
      await page.keyboard.press("Enter");
      const jump = views.getByRole("button", { name: shortcut });
      const { pageLeft, ...gaps } = await jump.evaluate(visualViewportBounds);
      expect(pageLeft).toBe(left);
      expect(Math.min(...Object.values(gaps))).toBeGreaterThanOrEqual(0);
      await jump.press("Enter");
      const target = panel.locator(region).first();
      await expect(target).toBeFocused();
      expect((await target.evaluate(visualViewportBounds)).left).toBeGreaterThanOrEqual(4);
      const bounds = await target.getByText(caption, { exact: true }).evaluate(visualViewportBounds);
      expect(Math.min(bounds.top, bounds.left, bounds.right, bounds.bottom)).toBeGreaterThanOrEqual(0);
    }
  });

  test("keeps view shortcuts visible when zoomed at the left edge", async ({ page, context }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    const { panel } = await openCase(page);
    const views = panel.getByRole("group", { name: "Investigation view" });
    const day = views.getByRole("button", { name: "Day timeline" });
    const compare = views.getByRole("button", { name: "Comparison", exact: true });
    const session = await context.newCDPSession(page);
    await session.send("Emulation.setPageScaleFactor", { pageScaleFactor: 2 });
    await expect.poll(() => page.evaluate(() => window.visualViewport?.scale)).toBe(2);

    for (const [choice, name] of [[day, "Go to plot"], [compare, "Go to table"]] as const) {
      await choice.evaluate(button => {
        button.focus({ preventScroll: true });
        const { offsetTop, height } = window.visualViewport!;
        window.scrollBy({ top: button.getBoundingClientRect().bottom - offsetTop - height + 14, behavior: "instant" });
      });
      const { pageLeft, ...before } = await choice.evaluate(visualViewportBounds);
      expect(pageLeft).toBe(0);
      expect(Math.min(...Object.values(before))).toBeGreaterThanOrEqual(0);
      await page.keyboard.press("Enter");
      await expect(choice).toBeFocused();
      const { pageLeft: controlLeft, ...controlBounds } = await choice.evaluate(visualViewportBounds);
      expect(controlLeft).toBe(pageLeft);
      expect(Math.min(...Object.values(controlBounds))).toBeGreaterThanOrEqual(0);
      const jump = views.getByRole("button", { name });
      const { pageLeft: after, ...gaps } = await jump.evaluate(visualViewportBounds);
      expect(after).toBe(pageLeft);
      expect(Math.min(...Object.values(gaps))).toBeGreaterThanOrEqual(0);
    }

    await session.send("Emulation.setPageScaleFactor", { pageScaleFactor: 1 });
    await expect.poll(() => page.evaluate(() => window.visualViewport?.scale)).toBe(1);
    await expect(compare).toBeFocused();
    const jump = views.getByRole("button", { name: "Go to table" });
    // At the original scale both view choices and the shortcut fit on one row.
    await expect.poll(async () => {
      const [control, shortcut] = await Promise.all([compare.boundingBox(), jump.boundingBox()]);
      return control && shortcut && Math.max(control.y, shortcut.y) < Math.min(control.y + control.height, shortcut.y + shortcut.height);
    }).toBe(true);
  });
});

test("returns from the fourth eclipse to the comparison and the same instant in the day", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const { panel } = await openCase(page);
  const comparison = panel.getByRole("region", { name: "Comparison across Mars eclipses" });
  const row = comparison.getByRole("row").last();
  for (const mean of ["0.1591 A", "0.0934 A", "0.0801 A"]) {
    await expect(row.getByText(mean, { exact: true })).toBeInViewport({ ratio: 1 });
  }
  await row.getByRole("button", { name: /^Investigate eclipse 4/ }).press("Enter");
  await expect(panel.getByRole("button", { name: "Eclipse 4 21:24:35 UTC" })).toBeFocused();
  const source = panel.getByRole("region", { name: "Source records" });
  const time = source.locator(".mars-cursor-time time");
  await expect(time).toHaveAttribute("datetime", "2009-04-15T21:44:40.437Z");
  await expect(source.getByText("0.001821 A", { exact: true })).toBeVisible();
  await expect(source.getByText("Panel 16°", { exact: true })).toBeVisible();
  await expect(source.getByText("Eclipse 4 · Full shadow", { exact: true })).toBeVisible();
  const plot = panel.getByRole("img", { name: "NPWD2372 current chart in amperes" });
  const chartBounds = await plot.boundingBox();
  const recordBounds = await time.boundingBox();
  expect(recordBounds!.x).toBeGreaterThan(chartBounds!.x + chartBounds!.width);
  await expect(plot).toBeInViewport({ ratio: 1 });
  await expect(source.getByText("0.001821 A", { exact: true })).toBeInViewport({ ratio: 1 });
  await expect(source.getByText("2009-04-15 21:44:11.000 UTC · -29.437 s (before current sample)")).toBeVisible();
  expect(await source.getByText("(before current sample)", { exact: true }).evaluate(node => {
    const range = document.createRange();
    range.selectNodeContents(node);
    return range.getClientRects().length;
  })).toBe(1);

  await panel.getByRole("link", { name: "Recorded operations" }).press("Enter");
  const operations = panel.getByRole("region", { name: "Recorded operations" });
  await operations.getByRole("button", { name: "Commands (16)" }).press("Enter");
  await operations.getByRole("button", { name: "Near selected time" }).press("Enter");
  const nearest = operations.getByRole("button", { name: "21:45:39.000 UTC AMMMF01A0" });
  await expect(nearest).toBeFocused();
  await expect(nearest).toHaveAccessibleDescription("Nearest · 58.563 s later");
  await expect(time).toHaveAttribute("datetime", "2009-04-15T21:44:40.437Z");

  const channel = panel.getByRole("combobox", { name: "Thermal current channel" });
  await channel.selectOption("1");
  await panel.getByRole("button", { name: "Back to comparison" }).press("Enter");
  await expect(panel.getByRole("button", { name: "Comparison", exact: true })).toBeFocused();
  await expect(row.getByRole("button", { name: /^Investigate eclipse 4/ })).toBeInViewport();
  await expect(comparison.getByRole("table", { name: /Mean current · NPWD2721/ })).toBeVisible();
  await expect(source).toHaveCount(0);
  await panel.getByRole("button", { name: "Day timeline" }).press("Enter");
  await expect(channel).toHaveValue("1");
  await expect(time).toHaveAttribute("datetime", "2009-04-15T21:44:40.437Z");
  await expect(source.getByText("0.328916 A", { exact: true })).toBeVisible();
  await expect(comparison).toHaveCount(0);
});

for (const width of [393, 1440]) {
  test(`reveals recorded operations on category and page changes at ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 852 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    const { panel } = await openCase(page);
    await openDayTimeline(panel);
    const operations = panel.getByRole("region", { name: "Recorded operations" });
    const categories = operations.getByRole("group", { name: "Record type" });
    const records = operations.getByRole("listitem");
    const selected = operations.getByText(/^Selected time/);
    const time = await selected.innerText();
    for (const name of [/^Commands/, /^Events/, /^Pointing/]) {
      const choice = categories.getByRole("button", { name });
      await choice.focus();
      await categories.evaluate(group => group.scrollIntoView({ block: "end" }));
      await page.keyboard.press("Enter");
      await expect(choice).toBeFocused();
      await expect(categories).toBeInViewport({ ratio: 1 });
      await expect(records.first()).toBeInViewport({ ratio: 1 });
      if (await operations.evaluate(section => section.clientHeight <= innerHeight)) {
        await expect(operations).toBeInViewport({ ratio: 1 });
      }
    }

    // Leave room for pointing labels that wrap on the next page.
    await operations.getByRole("button", { name: "Later" }).focus();
    await operations.evaluate(section => section.scrollIntoView({ block: "center" }));
    const settled = await page.evaluate(() => scrollY);
    await page.keyboard.press("Enter");
    await expect(operations.getByRole("status")).toHaveText("Pointing 7–12 of 29");
    await expect(records.first()).toBeInViewport({ ratio: 1 });
    expect(await page.evaluate(() => scrollY)).toBe(settled);

    if (width === 393) await page.setViewportSize({ width, height: 480 });
    for (const name of ["Last", "Earlier", "First", "Later"]) {
      const action = operations.getByRole("button", { name, exact: true });
      await action.focus();
      await action.evaluate(button => button.scrollIntoView({ block: "end" }));
      await page.keyboard.press("Enter");
      await expect(action).toBeFocused();
      await expect(action).toBeInViewport({ ratio: 1 });
      await expect(records.first()).toBeInViewport({ ratio: 1 });
      await expect(selected).toHaveText(time);
    }
    await operations.getByRole("button", { name: "Near selected time" }).press("Enter");
    await expect(operations.locator("li button:focus")).toBeInViewport({ ratio: 1 });
    if (width === 1440) {
      await expect(operations).toBeInViewport({ ratio: 1 });
      const before = await page.evaluate(() => scrollY);
      await operations.getByRole("button", { name: "Near selected time" }).press("Enter");
      await expect(operations.locator("li button:focus")).toBeFocused();
      expect(await page.evaluate(() => scrollY)).toBe(before);
    }

    if (width === 393) {
      await page.setViewportSize({ width: 320, height: 800 });
      await page.getByRole("combobox", { name: "Text size" }).selectOption("large");
      await page.addStyleTag({ content: ":root { font-size: calc(200% * var(--text-scale)); }" });
      const commands = categories.getByRole("button", { name: /^Commands/ });
      await commands.press("Enter");
      const jump = operations.getByRole("button", { name: "Go to records" });
      await expect(commands).toBeInViewport({ ratio: 1 });
      await expect(jump).toBeInViewport({ ratio: 1 });
      await jump.press("Enter");
      await expect(records.first().getByRole("button")).toBeFocused();
      await expect(records.first().getByRole("button")).toBeInViewport({ ratio: 1 });
    }
  });
}

test.describe("zoomed recorded operations", () => {
  test.skip(({ browserName }) => browserName !== "chromium", "Pinch zoom uses Chromium's DevTools Protocol.");
  test.use({ viewport: { width: 768, height: 1024 }, isMobile: true, hasTouch: true });

  test("reveals the whole operation page when it fits after panning", async ({ page, context }) => {
    await page.setViewportSize({ width: 1920, height: 1100 });
    const { panel } = await openCase(page);
    await openDayTimeline(panel);
    const operations = panel.getByRole("region", { name: "Recorded operations" });
    await operations.getByRole("button", { name: /^Commands/ }).press("Enter");
    const time = await operations.getByText(/^Selected time/).innerText();
    const near = operations.getByRole("button", { name: "Near selected time" });
    const session = await context.newCDPSession(page);
    await session.send("Emulation.setPageScaleFactor", { pageScaleFactor: 1.25 });
    await expect.poll(() => page.evaluate(() => window.visualViewport?.scale)).toBe(1.25);
    await near.evaluate(button => {
      button.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
      button.focus({ preventScroll: true });
    });
    const before = await operations.evaluate(section => {
      const bounds = section.getBoundingClientRect();
      const viewport = window.visualViewport!;
      return { spaceX: viewport.width - bounds.width, spaceY: viewport.height - bounds.height };
    });
    expect(before.spaceX).toBeGreaterThanOrEqual(0);
    expect(before.spaceY).toBeGreaterThanOrEqual(0);
    await expect.poll(async () => (await operations.evaluate(visualViewportBounds)).left).toBeLessThan(0);
    const { pageLeft, ...controlGaps } = await near.evaluate(visualViewportBounds);
    expect(Math.min(...Object.values(controlGaps))).toBeGreaterThanOrEqual(-1);
    await page.keyboard.press("Enter");
    await expect(operations.getByRole("button", { name: "00:06:49.000 UTC ASSSF06A0", exact: true })).toBeFocused();
    await expect.poll(async () => {
      const { pageLeft, ...gaps } = await operations.evaluate(visualViewportBounds);
      return Math.min(...Object.values(gaps));
    }).toBeGreaterThanOrEqual(-1);
    await expect(operations.getByText(/^Selected time/)).toHaveText(time);
  });

  test("reveals the whole operation page after changing page or category at pinch zoom", async ({ page, context }) => {
    await page.setViewportSize({ width: 1920, height: 1100 });
    const { panel } = await openCase(page);
    await openDayTimeline(panel);
    const operations = panel.getByRole("region", { name: "Recorded operations" });
    await operations.getByRole("button", { name: /^Commands/ }).press("Enter");
    const records = operations.getByRole("listitem");
    const selected = operations.getByText(/^Selected time/);
    const time = await selected.innerText();
    const session = await context.newCDPSession(page);
    await session.send("Emulation.setPageScaleFactor", { pageScaleFactor: 1.25 });
    await expect.poll(() => page.evaluate(() => window.visualViewport?.scale)).toBe(1.25);

    for (const { name, status } of [
      { name: /^Later$/, status: "Commands 7–12 of 319" },
      { name: /^Pointing/, status: "Pointing 1–6 of 29" },
    ]) {
      const action = operations.getByRole("button", { name });
      await operations.evaluate(section => section.scrollIntoView({ block: "center", inline: "center", behavior: "instant" }));
      // Leave the first record visible with later records below the viewport.
      await records.first().evaluate(record => {
        record.scrollIntoView({ block: "end", inline: "nearest", behavior: "instant" });
        window.scrollBy({ top: 32, behavior: "instant" });
      });
      await action.evaluate(button => button.focus({ preventScroll: true }));
      const { pageLeft, left, right, top, bottom } = await operations.evaluate(visualViewportBounds);
      expect(pageLeft).toBeGreaterThan(0);
      expect(Math.min(left, right)).toBeGreaterThanOrEqual(0);
      expect(top + bottom).toBeGreaterThan(16);
      const { pageLeft: beforeAction, ...actionGaps } = await action.evaluate(visualViewportBounds);
      expect(beforeAction).toBe(pageLeft);
      expect(Math.min(...Object.values(actionGaps))).toBeGreaterThanOrEqual(0);
      const firstGaps = await records.first().evaluate(visualViewportBounds);
      expect(Math.min(firstGaps.left, firstGaps.right, firstGaps.top, firstGaps.bottom)).toBeGreaterThanOrEqual(0);
      expect((await records.last().evaluate(visualViewportBounds)).bottom).toBeLessThan(0);
      await page.keyboard.press("Enter");

      await expect(operations.getByRole("status")).toHaveText(status);
      await expect(action).toBeFocused();
      await expect(selected).toHaveText(time);
      await expect(operations.getByRole("button", { name: "Go to records" })).toHaveCount(0);
      await expect.poll(async () => {
        const { pageLeft: after, ...gaps } = await operations.evaluate(visualViewportBounds);
        expect(after).toBe(pageLeft);
        return Math.min(...Object.values(gaps));
      }).toBeGreaterThanOrEqual(-1);
    }

    const later = operations.getByRole("button", { name: "Later", exact: true });
    await later.evaluate(button => button.focus({ preventScroll: true }));
    const position = await page.evaluate(() => [window.visualViewport!.pageLeft, window.visualViewport!.pageTop]);
    await page.keyboard.press("Enter");
    await expect(operations.getByRole("status")).toHaveText("Pointing 7–12 of 29");
    await expect(later).toBeFocused();
    await expect(selected).toHaveText(time);
    expect(await page.evaluate(() => [window.visualViewport!.pageLeft, window.visualViewport!.pageTop])).toEqual(position);
    const { pageLeft, ...gaps } = await operations.evaluate(visualViewportBounds);
    expect(Math.min(...Object.values(gaps))).toBeGreaterThanOrEqual(-1);
  });

  test("reveals the last operation record when the page just fits at pinch zoom", async ({ page, context }) => {
    await page.setViewportSize({ width: 1920, height: 1100 });
    const { panel } = await openCase(page);
    await openDayTimeline(panel);
    const operations = panel.getByRole("region", { name: "Recorded operations" });
    await operations.getByRole("button", { name: /^Commands/ }).press("Enter");
    const records = operations.getByRole("listitem");
    const selected = operations.getByText(/^Selected time/);
    const time = await selected.innerText();
    const later = operations.getByRole("button", { name: "Later", exact: true });
    const scale = 1.25;
    const required = await operations.evaluate(section =>
      section.querySelector(".mars-operation-records > li:last-child")!.getBoundingClientRect().bottom
      - section.getBoundingClientRect().top);
    // Leave room for the heading and records, with less space than the usual focus clearance.
    await page.setViewportSize({ width: 1920, height: Math.ceil((required + 2) * scale) });
    const session = await context.newCDPSession(page);
    await session.send("Emulation.setPageScaleFactor", { pageScaleFactor: scale });
    await expect.poll(() => page.evaluate(() => window.visualViewport?.scale)).toBe(scale);
    await operations.evaluate(section => section.scrollIntoView({ block: "center", inline: "center", behavior: "instant" }));
    await records.first().evaluate(record => {
      record.scrollIntoView({ block: "end", inline: "nearest", behavior: "instant" });
      window.scrollBy({ top: 32, behavior: "instant" });
    });
    await later.evaluate(button => button.focus({ preventScroll: true }));
    const before = await operations.evaluate(visualViewportBounds);
    const first = await records.first().evaluate(visualViewportBounds);
    const last = await records.last().evaluate(visualViewportBounds);
    expect(before.pageLeft).toBeGreaterThan(0);
    expect(Math.min(before.left, before.right)).toBeGreaterThanOrEqual(0);
    expect(Math.min(first.left, first.right, first.top, first.bottom)).toBeGreaterThanOrEqual(0);
    expect(last.bottom).toBeLessThan(0);
    expect(before.top + last.bottom).toBeGreaterThanOrEqual(1);
    expect(before.top + last.bottom).toBeLessThan(4);
    await page.keyboard.press("Enter");

    await expect(operations.getByRole("status")).toHaveText("Commands 7–12 of 319");
    await expect(later).toBeFocused();
    await expect(selected).toHaveText(time);
    expect((await operations.evaluate(visualViewportBounds)).top).toBeGreaterThanOrEqual(0);
    const after = await records.last().evaluate(visualViewportBounds);
    expect(after.pageLeft).toBe(before.pageLeft);
    expect(Math.min(after.left, after.right, after.top, after.bottom)).toBeGreaterThanOrEqual(0);

    const earlier = operations.getByRole("button", { name: "Earlier", exact: true });
    await earlier.evaluate(button => button.focus({ preventScroll: true }));
    const position = await page.evaluate(() => [window.visualViewport!.pageLeft, window.visualViewport!.pageTop]);
    await page.keyboard.press("Enter");
    await expect(operations.getByRole("status")).toHaveText("Commands 1–6 of 319");
    await expect(earlier).toBeFocused();
    await expect(selected).toHaveText(time);
    expect(await page.evaluate(() => [window.visualViewport!.pageLeft, window.visualViewport!.pageTop])).toEqual(position);
    expect((await records.last().evaluate(visualViewportBounds)).bottom).toBeGreaterThanOrEqual(0);
  });

  test("reveals the time of the nearest record after horizontal panning", async ({ page, context }) => {
    const { panel } = await openCase(page);
    await openDayTimeline(panel);
    const operations = panel.getByRole("region", { name: "Recorded operations" });
    await operations.getByRole("button", { name: /^Commands/ }).press("Enter");
    const time = await operations.getByText(/^Selected time/).innerText();
    const record = operations.getByRole("button", { name: "00:06:49.000 UTC ASSSF06A0", exact: true });
    const near = operations.getByRole("button", { name: "Near selected time" });
    const session = await context.newCDPSession(page);
    for (const changePage of [false, true]) {
      if (changePage) await operations.getByRole("button", { name: "Last", exact: true }).press("Enter");
      await session.send("Emulation.setPageScaleFactor", { pageScaleFactor: 2 });
      await expect.poll(() => page.evaluate(() => window.visualViewport?.scale)).toBe(2);
      await near.evaluate(button => {
        button.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
        button.focus({ preventScroll: true });
      });
      await expect.poll(async () => (await near.evaluate(visualViewportBounds)).pageLeft).toBeGreaterThan(150);
      const { pageLeft, ...controlGaps } = await near.evaluate(visualViewportBounds);
      expect(Math.min(...Object.values(controlGaps))).toBeGreaterThanOrEqual(0);
      await page.keyboard.press("Enter");

      await expect(record).toBeFocused();
      const timestamp = record.getByText("00:06:49.000 UTC", { exact: true });
      await expect.poll(async () => {
        const { pageLeft, ...gaps } = await timestamp.evaluate(visualViewportBounds);
        return Math.min(...Object.values(gaps));
      }).toBeGreaterThanOrEqual(0);
      await expect(operations.getByText(/^Selected time/)).toHaveText(time);
      await session.send("Emulation.setPageScaleFactor", { pageScaleFactor: 1 });
      await expect.poll(() => page.evaluate(() => window.visualViewport?.scale)).toBe(1);
    }
  });

  test("keeps the selected category and its shortcut visible after horizontal panning", async ({ page, context }) => {
    const { panel } = await openCase(page);
    await openDayTimeline(panel);
    const operations = panel.getByRole("region", { name: "Recorded operations" });
    const time = await operations.getByText(/^Selected time/).innerText();
    const commands = operations.getByRole("button", { name: /^Commands/ });
    const session = await context.newCDPSession(page);
    await session.send("Emulation.setPageScaleFactor", { pageScaleFactor: 2 });
    await expect.poll(() => page.evaluate(() => window.visualViewport?.scale)).toBe(2);
    await commands.evaluate(button => {
      // Centre the actual control so different font widths cannot pan it off screen.
      button.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
      button.focus({ preventScroll: true });
    });
    await expect.poll(async () => {
      const { pageLeft, left, right, top, bottom } = await commands.evaluate(visualViewportBounds);
      return pageLeft > 0 && Math.min(left, right, top, bottom) >= 1;
    }).toBe(true);
    expect((await operations.getByRole("group", { name: "Record type" }).evaluate(visualViewportBounds)).left).toBeLessThan(0);
    const { pageLeft, ...before } = await commands.evaluate(visualViewportBounds);
    expect(Math.min(...Object.values(before))).toBeGreaterThanOrEqual(0);
    await page.keyboard.press("Enter");
    const jump = operations.getByRole("button", { name: "Go to records" });
    await expect(commands).toBeFocused();
    for (const control of [commands, jump]) {
      const { pageLeft: after, ...gaps } = await control.evaluate(visualViewportBounds);
      expect(after).toBe(pageLeft);
      expect(Math.min(...Object.values(gaps))).toBeGreaterThanOrEqual(0);
    }
    await jump.press("Enter");
    const first = operations.getByRole("listitem").first().getByRole("button");
    await expect(first).toBeFocused();
    const reading = await first.evaluate(visualViewportBounds);
    expect(reading.left).toBeGreaterThanOrEqual(0);
    expect(reading.top).toBeGreaterThanOrEqual(0);
    await expect(operations.getByText(/^Selected time/)).toHaveText(time);

    const last = operations.getByRole("button", { name: "Last", exact: true });
    await last.evaluate(button => {
      button.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
      button.focus({ preventScroll: true });
    });
    const { pageLeft: pageBefore, ...pageGaps } = await last.evaluate(visualViewportBounds);
    expect(Math.min(...Object.values(pageGaps))).toBeGreaterThanOrEqual(0);
    await page.keyboard.press("Enter");
    await expect(last).toBeFocused();
    for (const control of [last, jump]) {
      const { pageLeft: after, ...gaps } = await control.evaluate(visualViewportBounds);
      expect(after).toBe(pageBefore);
      expect(Math.min(...Object.values(gaps))).toBeGreaterThanOrEqual(0);
    }
    await jump.press("Enter");
    await expect(first).toBeFocused();
    await expect(operations.getByRole("status")).toHaveText("Commands 319–319 of 319");
    await expect(operations.getByText(/^Selected time/)).toHaveText(time);
  });

  test("keeps mobile operation pagination and its shortcuts visible at pinch zoom", async ({ page, context }) => {
    await page.setViewportSize({ width: 393, height: 640 });
    const { panel } = await openCase(page);
    await openDayTimeline(panel);
    const operations = panel.getByRole("region", { name: "Recorded operations" });
    await operations.getByRole("button", { name: /^Commands/ }).press("Enter");
    const selected = operations.getByText(/^Selected time/);
    const time = await selected.innerText();
    const session = await context.newCDPSession(page);
    await session.send("Emulation.setPageScaleFactor", { pageScaleFactor: 2 });
    await expect.poll(() => page.evaluate(() => window.visualViewport?.scale)).toBe(2);
    for (const [name, status] of [
      ["Later", "Commands 7–12 of 319"], ["Last", "Commands 319–319 of 319"],
      ["Earlier", "Commands 313–318 of 319"], ["First", "Commands 1–6 of 319"],
    ]) {
      const action = operations.getByRole("button", { name, exact: true });
      await action.evaluate(button => {
        button.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
        button.focus({ preventScroll: true });
      });
      const { pageLeft, ...before } = await action.evaluate(visualViewportBounds);
      expect(Math.min(...Object.values(before))).toBeGreaterThanOrEqual(0);
      await page.keyboard.press("Enter");
      const jump = operations.getByRole("button", { name: "Go to records" });
      await expect(action).toBeFocused();
      await expect(operations.getByRole("status")).toHaveText(status);
      for (const control of [action, jump]) {
        const { pageLeft: after, ...gaps } = await control.evaluate(visualViewportBounds);
        expect(after).toBe(pageLeft);
        expect(Math.min(...Object.values(gaps))).toBeGreaterThanOrEqual(0);
      }
      await expect(selected).toHaveText(time);
      await page.keyboard.press("Tab");
      await expect(jump).toBeFocused();
      const { pageLeft: shortcutPan, ...shortcutGaps } = await jump.evaluate(visualViewportBounds);
      expect(shortcutPan).toBe(pageLeft);
      expect(Math.min(...Object.values(shortcutGaps))).toBeGreaterThanOrEqual(0);
      await page.keyboard.press("Enter");
      await expect(operations.getByRole("listitem").first().getByRole("button")).toBeFocused();
    }
  });
});

test.describe("touch operation navigation", () => {
  test.use({ viewport: { width: 393, height: 640 }, hasTouch: true });

  test("reveals the next operation page after a tap", async ({ page }) => {
    const { panel } = await openCase(page);
    await openDayTimeline(panel);
    const operations = panel.getByRole("region", { name: "Recorded operations" });
    const categories = operations.getByRole("group", { name: "Record type" });
    const time = await operations.getByText(/^Selected time/).innerText();
    await categories.evaluate(group => group.scrollIntoView({ block: "end", behavior: "instant" }));
    await categories.getByRole("button", { name: /^Commands/ }).tap();
    const records = operations.getByRole("listitem");
    await expect(records.first()).toBeInViewport({ ratio: 1 });
    const later = operations.getByRole("button", { name: "Later", exact: true });
    await later.evaluate(button => button.scrollIntoView({ block: "end", behavior: "instant" }));
    await later.tap();
    await expect(later).toBeInViewport({ ratio: 1 });
    await expect(records.first()).toBeInViewport({ ratio: 1 });
    await expect(operations.getByRole("status")).toHaveText("Commands 7–12 of 319");
    await expect(operations.getByText(/^Selected time/)).toHaveText(time);
  });
});

test("returns to the selected pointing interval when an overlap spans two pages", async ({ page }) => {
  const { panel } = await openCase(page);
  await openDayTimeline(panel);
  const jump = panel.getByRole("link", { name: "Recorded operations" });
  const operations = panel.getByRole("region", { name: "Recorded operations" });
  const radio = operations.getByRole("button", { name: /03:52:48–07:10:11 UTC RADIO_SCIENCE/ });
  const earth = operations.getByRole("button", { name: /02:50:48–07:25:11 UTC EARTH/ });
  await jump.press("Enter");
  await operations.getByRole("button", { name: "Later" }).press("Enter");
  await radio.press("Enter");
  await expectRevealedSource(panel, "2009-04-15 03:52:48.000 UTC");
  await jump.press("Enter");
  await expect(operations.getByRole("status")).toHaveText("Pointing 7–12 of 29");
  await expect(radio).toHaveAccessibleDescription("Selected");
  await operations.getByRole("button", { name: "First" }).press("Enter");
  await expect(earth).toHaveAccessibleDescription("At selected time");
  await operations.getByRole("button", { name: "Near selected time" }).press("Enter");
  await expect(radio).toBeFocused();
  await expect(panel.locator(".mars-cursor-time time")).toHaveAttribute("datetime", "2009-04-15T03:52:48.000Z");
});

test("keeps simultaneous pointing intervals and track labels distinct", async ({ page }) => {
  await page.setViewportSize({ width: 1512, height: 900 });
  const { panel } = await openCase(page);
  await openDayTimeline(panel);
  const source = panel.getByRole("region", { name: "Source records" });
  const earth = panel.getByRole("img", { name: "EARTH pointing intervals" });
  const radio = panel.getByRole("img", { name: "RADIO_SCIENCE pointing intervals" });
  async function covers(plot: Locator, fraction: number) {
    return plot.evaluate((element, fraction) => {
      const x = fraction * (element as SVGSVGElement).viewBox.baseVal.width;
      return [...element.querySelectorAll<SVGRectElement>(".mars-pointing")]
        .some(rect => rect.x.baseVal.value <= x && x < rect.x.baseVal.value + rect.width.baseVal.value);
    }, fraction);
  }
  expect(await covers(earth, 4 / 24)).toBe(true);
  expect(await covers(radio, 4 / 24)).toBe(true);
  const [earthBox, radioBox] = await Promise.all([earth.boundingBox(), radio.boundingBox()]);
  expect(earthBox!.y + earthBox!.height).toBeLessThanOrEqual(radioBox!.y);
  await selectPlotTime(page, radio, 4 / 24);
  const pointing = source.getByText("Pointing at selected time").locator("xpath=following-sibling::dd[1]");
  await expect(pointing.getByText(/^EARTH ·/)).toContainText("02:50:48.000 UTC to 2009-04-15 07:25:11.000 UTC");
  await expect(pointing.getByText(/^RADIO_SCIENCE ·/)).toContainText("03:52:48.000 UTC to 2009-04-15 07:10:11.000 UTC");
  await expect(pointing.getByRole("listitem")).toHaveCount(2);

  await panel.getByRole("button", { name: /^Eclipse 1/ }).click();
  const slew = panel.getByRole("img", { name: "SLEW pointing intervals" });
  const nadir = panel.getByRole("img", { name: "NADIR pointing intervals" });
  const boundary = (Date.parse("2009-04-15T00:44:28Z") - FIRST_ECLIPSE_START_MS) / FIRST_ECLIPSE_SPAN_MS;
  expect(await covers(slew, boundary - 0.0001)).toBe(true);
  expect(await covers(nadir, boundary - 0.0001)).toBe(false);
  expect(await covers(slew, boundary + 0.0001)).toBe(false);
  expect(await covers(nadir, boundary + 0.0001)).toBe(true);
  await panel.getByRole("link", { name: "Recorded operations" }).press("Enter");
  const operations = panel.getByRole("region", { name: "Recorded operations" });
  await expect(operations.getByRole("heading")).toBeFocused();
  await operations.getByRole("button", { name: "00:44:28–01:51:48 UTC NADIR" }).press("Enter");
  await expectRevealedSource(panel, "2009-04-15 00:44:28.000 UTC");
  await expect(pointing.getByText(/^NADIR ·/)).toBeVisible();
  await expect(pointing.getByText(/^SLEW ·/)).toHaveCount(0);

  await chooseTheme(page, "night");
  await page.getByRole("combobox", { name: "Text size" }).selectOption("large");
  await page.addStyleTag({ content: ":root { font-size: calc(200% * var(--text-scale)); }" });
  const current = panel.getByRole("img", { name: "NPWD2372 current chart in amperes" });
  for (const width of [768, 393, 320]) {
    await page.setViewportSize({ width, height: 900 });
    const alignedWidth = (await current.boundingBox())!.width;
    for (const [label, chart] of [
      ["SLEW", slew], ["NADIR", nadir],
      ["Commands", panel.getByRole("img", { name: "Command entries" })],
      ["Events", panel.getByRole("img", { name: "Flight events" })],
    ] as const) {
      const rowLabel = chart.locator("..").locator(".mars-track-label");
      await expect(rowLabel).toHaveText(label);
      expect(await rowLabel.evaluateAll(wordsSplitAcrossLines)).toEqual([]);
      const boxes = await chart.evaluate(svg => {
        const label = svg.previousElementSibling!.getBoundingClientRect();
        const plot = svg.getBoundingClientRect();
        return { labelBottom: label.bottom, plotTop: plot.top, width: plot.width };
      });
      expect(boxes.labelBottom).toBeLessThanOrEqual(boxes.plotTop);
      expect(boxes.plotTop - boxes.labelBottom).toBeLessThan(12);
      expect(boxes.width).toBeCloseTo(alignedWidth, 0);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.offsetWidth)).toBe(0);
  }

  await panel.getByRole("button", { name: "Day timeline" }).click();
  for (const label of ["RADIO_SCIENCE", "ACROSS_TRACK"]) {
    const plot = panel.getByRole("img", { name: label + " pointing intervals" });
    const rowLabel = plot.locator("..").locator(".mars-track-label");
    await expect(rowLabel).toHaveText(label);
    expect(await rowLabel.evaluateAll(wordsSplitAcrossLines)).toEqual([]);
  }
});

test.describe("compressed pointing tracks", () => {
  test.use({ viewport: { width: 320, height: 900 }, deviceScaleFactor: 2 });

  test("paints a short isolated pointing interval in the full-day view", async ({ page }) => {
    const { panel } = await openCase(page);
    await openDayTimeline(panel);
    const track = panel.getByRole("img", { name: "SLEW pointing intervals" });
    const shortSlew = track.locator("rect.mars-pointing")
      .filter({ hasText: "22:07:02.000 UTC to 2009-04-15 22:09:36.000 UTC" });
    const { dayFraction, widthPx } = await shortSlew.evaluate(element => {
      const rect = element as SVGRectElement;
      const width = rect.width.baseVal.value;
      const matrix = rect.getScreenCTM()!;
      return { dayFraction: width / rect.ownerSVGElement!.viewBox.baseVal.width,
        widthPx: width * Math.hypot(matrix.a, matrix.b) };
    });
    expect(dayFraction).toBeCloseTo(154 / 86_400, 6);
    expect(widthPx).toBeLessThan(1);

    const painted = await track.screenshot({ animations: "disabled" });
    // The fill must contribute pixels even though the rectangle's geometry is subpixel.
    await shortSlew.evaluate(element => (element as SVGRectElement).style.setProperty("fill", "none"));
    const withoutFill = await track.screenshot({ animations: "disabled" });
    expect(painted.equals(withoutFill), "the SLEW fill contributes pixels to the track").toBe(false);
  });
});

test("aligns UTC and value ticks without clipping at narrow widths", async ({ page }) => {
  test.setTimeout(60_000);
  await page.setViewportSize({ width: 1512, height: 900 });
  const { panel } = await openCase(page);
  await panel.getByRole("button", { name: /^Investigate eclipse 1/ }).click();
  const timeline = panel.getByRole("group", { name: "Synchronised timeline in UTC" });
  const times = timeline.locator(".mars-x-ticks > time");
  await expect(times).toHaveText(["00:45", "01:00", "01:15", "01:30"]);
  await expect(timeline.getByText("00:32:57–01:33:01 UTC", { exact: true })).toBeVisible();
  await expect(timeline.locator("figcaption").first()).toContainText("Plot range 00:32:57–01:33:01 UTC");
  const atOne = Date.parse("2009-04-15T01:00:00Z");
  const events = timeline.getByRole("img", { name: "Flight events" });
  await selectPlotTime(page, events, (atOne - FIRST_ECLIPSE_START_MS) / FIRST_ECLIPSE_SPAN_MS);
  await expect(panel.getByText("No flight event near this time.")).toBeVisible();
  const lineOffset = await events.evaluate(element => {
    const cursor = element.querySelector<SVGLineElement>(".mars-cursor")!;
    const tick = element.querySelectorAll<SVGLineElement>(".mars-time-grid")[1];
    return Math.abs(cursor.x1.baseVal.value - tick.x1.baseVal.value) * element.getBoundingClientRect().width / 800;
  });
  expect(lineOffset).toBeLessThan(1.1);

  const issues = (start: number, span: number) => timeline.evaluate((root, { start, span }) => {
    const axis = root.querySelector(".mars-x-ticks")!.getBoundingClientRect();
    const labels = [...root.querySelectorAll<HTMLTimeElement>(".mars-x-ticks > time")];
    const plots = [...root.querySelectorAll<SVGSVGElement>('svg[role="img"]')];
    const problems: string[] = [];
    if (!labels.length) problems.push("Missing UTC labels");
    const reference = plots[0].getScreenCTM()!;
    for (const plot of plots) {
      const transform = plot.getScreenCTM()!;
      const domainEnd = plot.viewBox.baseVal.width;
      if (Math.abs(transform.e - reference.e) > 0.1 ||
          Math.abs((transform.a - reference.a) * domainEnd) > 0.1) {
        problems.push("Plot time domains are offset");
      }
      const cursor = plot.querySelector<SVGLineElement>(".mars-cursor");
      const referenceCursor = plots[0].querySelector<SVGLineElement>(".mars-cursor");
      if (cursor && referenceCursor && Math.abs(cursor.x1.baseVal.value - referenceCursor.x1.baseVal.value) > 0.01) {
        problems.push("Selected time is offset");
      }
    }
    for (const row of root.querySelectorAll(".mars-operation-row")) {
      const label = row.querySelector(".mars-track-label")!.getBoundingClientRect();
      const track = row.querySelector("svg")!.getBoundingClientRect();
      if (track.top < label.bottom - 0.1 || track.top - label.bottom > 12) {
        problems.push("Operation label is not directly above its track");
      }
    }
    let previousLabelRight = axis.left;
    for (const [index, label] of labels.entries()) {
      const bounds = label.getBoundingClientRect();
      const centre = bounds.left + bounds.width / 2;
      if (bounds.left < previousLabelRight - 0.1 || bounds.right > axis.right + 0.1) problems.push("UTC labels overlap");
      previousLabelRight = bounds.right;
      const time = Date.parse(label.dateTime);
      if (new Date(time).toISOString().slice(11, 16) !== label.textContent) problems.push("Incorrect UTC label");
      for (const plot of plots) {
        const transform = plot.getScreenCTM()!;
        const x = (time - start) / span * plot.viewBox.baseVal.width;
        const expected = new DOMPoint(x, 0).matrixTransform(transform).x;
        const grid = plot.querySelectorAll<SVGLineElement>(".mars-time-grid")[index];
        if (Math.abs(centre - expected) > 1 || !grid || Math.abs(grid.x1.baseVal.value - x) > 0.01) {
          problems.push("UTC tick is offset from the plot");
        }
      }
    }

    for (const chart of root.querySelectorAll(".mars-value-plot")) {
      const svg = chart.querySelector("svg")!;
      const rail = chart.querySelector(".mars-y-ticks")!.getBoundingClientRect();
      const grid = svg.querySelectorAll<SVGLineElement>(".mars-value-grid");
      const values = [...chart.querySelectorAll(".mars-y-ticks > span")];
      if (values.length !== 3 || grid.length !== 3) problems.push("Missing value labels");
      for (const [index, value] of values.entries()) {
        const bounds = value.getBoundingClientRect();
        const y = new DOMPoint(0, grid[index].y1.baseVal.value).matrixTransform(svg.getScreenCTM()!).y;
        if (bounds.left < rail.left - 0.1 || Math.abs(bounds.y + bounds.height / 2 - y) > 1) {
          problems.push("Value label is clipped or offset");
        }
      }
    }
    return problems;
  }, { start, span });
  const text = page.getByRole("combobox", { name: "Text size" });
  for (const view of ["eclipse", "day"] as const) {
    if (view === "day") await panel.getByRole("button", { name: "Day timeline" }).click();
    const start = view === "eclipse" ? FIRST_ECLIPSE_START_MS : UTC_DAY_MS;
    const span = view === "eclipse" ? FIRST_ECLIPSE_SPAN_MS : 86_400_000;
    for (const { preference, enlarged } of [
      { preference: "small", enlarged: false }, { preference: "medium", enlarged: false },
      { preference: "large", enlarged: false }, { preference: "large", enlarged: true },
    ]) {
      await text.selectOption(preference);
      const zoom = enlarged ? await page.addStyleTag({ content: ":root { font-size: calc(200% * var(--text-scale)); }" }) : null;
      for (const appearance of ["day", "night"]) {
        await chooseTheme(page, appearance);
        for (const width of [1512, 768, 393, 320]) {
          await test.step(`${view}, ${width} px in ${appearance} with ${preference} text at ${enlarged ? 200 : 100}%`, async () => {
            await page.setViewportSize({ width, height: 900 });
            if (view === "eclipse" && width === 320 && enlarged) await expect(times).toHaveCount(1);
            if (!enlarged) {
              const chart = timeline.getByRole("img", { name: "NPWD2372 current chart in amperes" });
              const available = (await timeline.boundingBox())!.width;
              expect((await chart.boundingBox())!.width).toBeGreaterThan(available * 0.78);
            }
            await expect.poll(() => issues(start, span)).toEqual([]);
            expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.offsetWidth)).toBe(0);
          });
        }
      }
      if (zoom) await zoom.evaluate(element => (element as HTMLElement).remove());
    }
  }
});

function comparisonValuesSplitAcrossLines(cells: Element[]) {
  const range = document.createRange();
  function spansLines() {
    const lines = [...range.getClientRects()].map(rect => Math.round(rect.top));
    return new Set(lines).size > 1;
  }

  return cells.flatMap(cell => {
    const count = cell.querySelector("small")!;
    range.selectNodeContents(cell.querySelector("strong")!);
    const split = spansLines() ? [range.toString()] : [];
    range.selectNodeContents(count);
    if (spansLines()) split.push(range.toString());
    return split;
  });
}

test("compares all three means on one scale and scrolls only when extra digits need space", async ({ page, browserName }) => {
  const { panel } = await openCase(page);
  const comparison = panel.getByRole("region", { name: "Comparison across Mars eclipses" });
  const table = comparison.getByRole("table");
  const hint = "Scroll sideways to read all values.";
  await expect(table.getByRole("columnheader")).toHaveText([
    "Eclipse Entry, UTC", "Before entry 10 min", "Full shadow Umbra", "After exit 10 min",
  ]);
  await expect(table.getByRole("rowheader")).toHaveText([
    /Eclipse 1\s*00:42:57/, /Eclipse 2\s*07:36:50/, /Eclipse 3\s*14:30:42/, /Eclipse 4\s*21:24:35/,
  ]);
  const firstUmbra = table.getByRole("row").nth(1).getByRole("cell").nth(1);
  await expect(firstUmbra).toContainText("0.1598 A");
  await expect(firstUmbra).toContainText("75 samples");
  await expect(panel.getByText(/scale \(0 to 0\.4 A\)/)).toBeVisible();
  const digits = panel.getByRole("checkbox", { name: "Show more digits" });
  const accuracyNote = "Extra digits show the calculated mean. Measurement accuracy depends on the source readings.";
  await expect(panel.getByText(accuracyNote)).toHaveCount(0);
  await digits.check();
  await expect(digits).toHaveAccessibleDescription(accuracyNote);
  await expect(firstUmbra).toContainText("0.15980646399999998 A");
  await digits.uncheck();
  await expect(panel.getByText(accuracyNote)).toHaveCount(0);

  for (const enlarged of [false, true]) {
    if (enlarged) {
      await chooseTheme(page, "night");
      await page.getByRole("combobox", { name: "Text size" }).selectOption("large");
      await page.addStyleTag({ content: ":root { font-size: calc(200% * var(--text-scale)); }" });
    }
    for (const [width, height] of [[393, 852], [350, 800], [320, 800]]) {
      await test.step(`${width} px at ${enlarged ? "200%" : "100%"}`, async () => {
        await page.setViewportSize({ width, height });
        expect(await table.locator("caption, th, td").evaluateAll(wordsSplitAcrossLines)).toEqual([]);
        expect(await table.locator("td").evaluateAll(comparisonValuesSplitAcrossLines)).toEqual([]);
        expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.offsetWidth)).toBe(0);
        await expect.poll(() => comparison.evaluate(element => element.scrollWidth - element.clientWidth)).toBe(0);
        await expect(panel.getByText(hint, { exact: true })).toHaveCount(0);
        const bars = await table.locator(".mars-mean-scale").evaluateAll(elements => elements.map(scale => ({
          track: scale.getBoundingClientRect().width, fill: scale.firstElementChild!.getBoundingClientRect().width,
        })));
        expect(bars).toHaveLength(12);
        expect(bars[0].track).toBeGreaterThan(0);
        const means = [0.0802, 0.1598, 0.1384, 0.0794, 0.1773, 0.1663, 0.1196, 0.2024, 0.1969, 0.1591, 0.0934, 0.0801];
        for (const [index, bar] of bars.entries()) {
          expect(bar.track).toBeCloseTo(bars[0].track, 1);
          expect(bar.fill / bar.track).toBeCloseTo(means[index] / 0.4, 2);
        }
      });
    }
  }

  await digits.check();
  await expect(panel.getByText(hint, { exact: true })).toBeVisible();
  await expect(comparison).toHaveAccessibleDescription(/Scroll sideways to read all values/);
  expect(await table.locator("td").evaluateAll(comparisonValuesSplitAcrossLines)).toEqual([]);
  await panel.getByRole("button", { name: "How to read this" }).focus();
  await page.keyboard.press(browserName === "webkit" && process.platform === "darwin" ? "Alt+Tab" : "Tab");
  await expect(comparison).toBeFocused();
  await expect(comparison).toHaveCSS("outline-style", "solid");
  await page.keyboard.press("ArrowRight");
  await expect.poll(() => comparison.evaluate(element => element.scrollLeft)).toBeGreaterThan(0);
  await page.keyboard.press("ArrowLeft");
  await expect.poll(() => comparison.evaluate(element => element.scrollLeft)).toBe(0);
  expect(await page.evaluate(() => window.scrollX)).toBe(0);
  await digits.uncheck();
  await expect(panel.getByText(hint, { exact: true })).toHaveCount(0);
  await table.getByRole("button", { name: "Investigate eclipse 1 at 00:42:57.000 UTC", exact: true }).press("Enter");
  await expect(panel.getByRole("button", { name: /^Eclipse 1/ })).toBeFocused();

  await page.setViewportSize({ width: 1512, height: 805 });
  await page.getByRole("combobox", { name: "Text size" }).selectOption("medium");
  await panel.getByRole("button", { name: "Comparison", exact: true }).press("Enter");
  await expect(panel.getByText(hint, { exact: true })).toHaveCount(0);
});

test("forced colours identify the selected eclipse and reading guide category", async ({ page, browserName }) => {
  await page.emulateMedia({ forcedColors: "active" });
  const { panel } = await openCase(page);
  test.skip(!await page.evaluate(() => matchMedia("(forced-colors: active)").matches),
    "This browser does not emulate forced colours");

  await openDayTimeline(panel);
  const views = panel.getByRole("group", { name: "Investigation view" });
  const selected = views.getByRole("button", { name: /^Eclipse 2/ });
  const next = views.getByRole("button", { name: /^Eclipse 3/ });
  await selected.press("Enter");
  await page.keyboard.press(browserName === "webkit" && process.platform === "darwin" ? "Alt+Tab" : "Tab");
  await expect(next).toBeFocused();
  await expect(next).toHaveCSS("outline-style", "solid");
  await expect(selected).toHaveAttribute("aria-pressed", "true");
  await expect(next).toHaveAttribute("aria-pressed", "false");

  const highlight = await page.evaluate(() => {
    const sample = document.createElement("span");
    sample.style.color = "Highlight";
    document.body.append(sample);
    const colour = getComputedStyle(sample).color;
    sample.remove();
    return colour;
  });
  await expect(selected).toHaveCSS("border-top-color", highlight);
  await expect(selected).toHaveCSS("border-top-width", "2px");
  await expect(next).toHaveCSS("border-top-width", "1px");

  await panel.getByRole("button", { name: "How to read this" }).press("Enter");
  const guide = panel.getByRole("dialog", { name: "How to read this" });
  const eclipses = guide.getByRole("tab", { name: "Eclipses" });
  const measurements = guide.getByRole("tab", { name: "Measurements" });
  await expect(eclipses).toHaveCSS("border-top-color", highlight);
  await expect(measurements).not.toHaveCSS("border-top-color", highlight);
  await eclipses.press("ArrowRight");
  await expect(measurements).toBeFocused();
  await expect(measurements).toHaveCSS("border-top-color", highlight);
  await expect(eclipses).not.toHaveCSS("border-top-color", highlight);
});

async function holdInspectionResponse(page: Page) {
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  await page.route("**" + INSPECT, async route => {
    const response = await route.fetch();
    await gate;
    await route.fulfill({ response });
  });
  return async () => {
    release();
    await page.unrouteAll({ behavior: "wait" });
  };
}

test("keeps keyboard focus on Open JSON while rechecking an investigation", async ({ page, browserName }) => {
  const { panel, example } = await openCase(page);
  const evidence = await example.body();
  const open = panel.getByRole("button", { name: "Open JSON", exact: true });
  const release = await holdInspectionResponse(page);
  try {
    await panel.getByRole("button", { name: "Reload recorded case" }).focus();
    await page.keyboard.press(browserName === "webkit" && process.platform === "darwin" ? "Alt+Tab" : "Tab");
    await expect(open).toBeFocused();
    const choosing = page.waitForEvent("filechooser");
    await page.keyboard.press("Enter");
    await (await choosing).setFiles({ name: "saved.json", mimeType: "application/json", buffer: evidence });
    await expect(panel.getByRole("status", { name: "Investigation status" })).toHaveText("Checking investigation evidence…");
    await expect(open).toBeDisabled();
    await expect(open).toBeFocused();
    await expect(open).toHaveCSS("outline-style", "solid");
  } finally {
    await release();
  }
  await expect(panel.getByRole("status", { name: "Investigation status" })).toHaveText("Investigation evidence rechecked.");
  await expect(open).toBeEnabled();
  await expect(open).toBeFocused();
});

async function openEditedCase(
  page: Page,
  scenario: "angles" | "events" | "repeated markers" | "late start" | "gaps" | "pointing tracks" | "wide angle"
    | "missing penumbra start" | "umbra only" | "no eclipse events" | "missing first eclipse",
) {
  const { panel } = await openCase(page);
  // Change only the observations. Python supplies the resulting checks and coverage.
  const buffer = execFileSync("python", ["-c", `
from dataclasses import replace
from datetime import datetime
from sys import argv, stdout
from orbirig.mars_express.dataset import load_bundled_snapshot
from orbirig.mars_express.evidence import write_investigation

def utc(clock):
    return round(datetime.fromisoformat(f"2009-04-15T{clock}Z").timestamp() * 1000)

case = load_bundled_snapshot()
if argv[1] == "angles":
    panel = {utc("21:44:11"): None, utc("21:45:11"): 180.00001, utc("21:46:11"): 181}
    case = replace(case, angles=tuple(
        (t, (panel.get(t, values[0]), *values[1:])) for t, values in case.angles
    ))
elif argv[1] == "wide angle":
    first_time, first_values = case.angles[0]
    case = replace(case, angles=((first_time, (9876.1, *first_values[1:])), *case.angles[1:]))
elif argv[1] == "events":
    omitted = {(utc("00:43:19"), "MAR_UMBRA_START"), (utc("22:03:57"), "MAR_UMBRA_END")}
    case = replace(case, events=tuple(row for row in case.events if row not in omitted))
elif argv[1] == "missing penumbra start":
    first_start = (utc("00:42:57"), "MAR_PENUMBRA_START")
    case = replace(case, events=tuple(row for row in case.events if row != first_start))
elif argv[1] == "umbra only":
    case = replace(case, events=tuple(row for row in case.events if not row[1].startswith("MAR_PENUMBRA_")))
elif argv[1] == "no eclipse events":
    case = replace(case, events=tuple(row for row in case.events if not row[1].startswith(("MAR_PENUMBRA_", "MAR_UMBRA_"))))
elif argv[1] == "missing first eclipse":
    case = replace(case, events=tuple(
        row for row in case.events
        if not (utc("00:42:57") <= row[0] <= utc("01:23:01") and row[1].startswith(("MAR_PENUMBRA_", "MAR_UMBRA_")))
    ))
elif argv[1] == "repeated markers":
    start = utc("00:42:57")
    marker = (start, "MAR_PENUMBRA_START")
    # Put the two identical start records on opposite sides of a page boundary.
    context = tuple((start - (5 - index) * 1000, f"TEST_EVENT_{index}") for index in range(5))
    case = replace(case, events=(*context, marker, marker, (utc("01:23:01"), "MAR_PENUMBRA_END")))
elif argv[1] == "late start":
    case = replace(case, currents=tuple(row for row in case.currents if row[0] >= utc("00:43:20.434")))
elif argv[1] == "pointing tracks":
    start = utc("00:45:00")
    case = replace(case, pointings=tuple((start, start + 1000 * (index + 1), "SLEW", False) for index in range(10)))
else:
    start, end = utc("00:39:00"), utc("00:53:00")
    def omit(rows):
        return tuple(row for row in rows if not start <= row[0] < end)
    case = replace(case, currents=omit(case.currents), angles=omit(case.angles))
stdout.buffer.write(write_investigation(case))
`, scenario], { cwd: "../src" });
  await panel.getByLabel("Investigation file", { exact: true }).setInputFiles({
    name: "edited.json", mimeType: "application/json", buffer,
  });
  await expect(panel.getByRole("status", { name: "Investigation status" })).toHaveText("Investigation evidence rechecked.");
  return panel;
}

for (const [scenario, status, intervals] of [
  ["missing penumbra start", "Insufficient context", 3],
  ["umbra only", "Inconsistent", 0],
  ["no eclipse events", "Insufficient context", 0],
  ["missing first eclipse", "Consistent", 3],
] as const) {
  test(`marks illumination as unknown when reopening an investigation with ${scenario}`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    const panel = await openEditedCase(page, scenario);
    const checks = panel.getByRole("navigation", { name: "Recorded data check summary" });
    await expect(checks.getByRole("link", { name: `Eclipse records ${status}`, exact: true })).toBeVisible();

    if (intervals > 0) await openDayTimeline(panel);
    const timeline = panel.getByRole("group", { name: "Synchronised timeline in UTC" });
    const current = timeline.getByRole("img", { name: "NPWD2372 current chart in amperes" });
    await expect(current.locator("rect.mars-penumbra")).toHaveCount(intervals);
    await expect(current.locator("rect.mars-umbra")).toHaveCount(intervals);
    const legend = timeline.locator(".mars-legend").first();
    await expect(legend.getByText("Sunlight", { exact: true })).toHaveCount(0);
    const unknown = legend.getByText("Unknown phase", { exact: true });
    await expect(unknown).toBeVisible();
    await expect(timeline.getByText(/The background marks times of unknown illumination/)).toBeVisible();

    if (scenario === "missing penumbra start" || scenario === "umbra only") {
      const firstUmbra = panel.getByRole("button", { name: "Show MAR_UMBRA_START at 00:43:19.000 UTC", exact: true });
      await firstUmbra.click();
      const source = panel.getByRole("region", { name: "Source records" });
      await expect(source.getByText("MAR_UMBRA_START", { exact: true })).toBeVisible();
      await expect(source.locator(".mars-cursor-time time")).toHaveAttribute("datetime", "2009-04-15T00:43:19.000Z");
    }

    if (scenario === "missing penumbra start") {
      await page.setViewportSize({ width: 320, height: 800 });
      await page.getByRole("combobox", { name: "Text size" }).selectOption("large");
      await page.addStyleTag({ content: ":root { font-size: calc(200% * var(--text-scale)); }" });
      await chooseTheme(page, "night");
      // A reopened case keeps its verified panel surface wherever the phase is unknown.
      const surface = await current.locator("xpath=ancestor::figure").evaluate(figure =>
        getComputedStyle(figure).backgroundColor);
      for (const plot of await timeline.getByRole("img").all()) await expect(plot).toHaveCSS("background-color", surface);
      await expect(unknown.locator("rect")).toHaveCSS("fill", surface);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.offsetWidth)).toBe(0);
      // The label can spill into the page margin before the page itself scrolls.
      await legend.evaluate(key => { key.style.letterSpacing = "0.12em"; });
      expect(await legend.evaluate(key => key.scrollWidth - key.clientWidth)).toBe(0);
      expect(await unknown.evaluateAll(wordsSplitAcrossLines)).toEqual([]);
    }
  });
}

test("reveals additional pointing tracks from their disclosure heading", async ({ page }) => {
  await page.setViewportSize({ width: 393, height: 640 });
  const panel = await openEditedCase(page, "pointing tracks");
  await openDayTimeline(panel);
  const summary = panel.getByText("Show 2 more pointing tracks", { exact: true });
  await summary.focus();
  await summary.evaluate(node => node.scrollIntoView({ block: "end", behavior: "instant" }));
  await page.keyboard.press("Enter");

  await expect(summary.locator("..")).toHaveJSProperty("open", true);
  await expect(summary.locator("..")).toBeInViewport({ ratio: 1 });
  await expect(summary).toBeFocused();
  await expect(summary.locator("..").getByRole("img", { name: "SLEW pointing intervals" })).toHaveCount(2);
  const plots = panel.getByRole("group", { name: "Synchronised timeline in UTC" });
  const domains = await plots.locator('svg[role="img"]:visible').evaluateAll(elements => elements.map(element => {
    const plot = element as SVGSVGElement;
    const matrix = plot.getScreenCTM()!;
    return { start: matrix.e, end: matrix.e + matrix.a * plot.viewBox.baseVal.width };
  }));
  for (const domain of domains) {
    expect(domain.start).toBeCloseTo(domains[0].start, 1);
    expect(domain.end).toBeCloseTo(domains[0].end, 1);
  }
});

test("sizes the common plot gutter for a longer numerical label", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const panel = await openEditedCase(page, "wide angle");
  await openDayTimeline(panel);
  const plots = panel.getByRole("group", { name: "Synchronised timeline in UTC" });
  const angleLabel = plots.locator(".mars-y-ticks > span").filter({ hasText: /^9,877$/ });
  await expect(angleLabel).toBeVisible();
  for (const width of [1440, 768, 393, 320]) {
    await page.setViewportSize({ width, height: 900 });
    if (width === 320) {
      await page.getByRole("combobox", { name: "Text size" }).selectOption("large");
      await page.addStyleTag({
        content: ':root { font-size: calc(200% * var(--text-scale)); font-family: "DejaVu Sans", system-ui, sans-serif; }',
      });
    }
    const geometry = await plots.evaluate(root => {
      const axes = [...root.querySelectorAll(".mars-y-ticks")];
      const labelWidth = Math.max(...axes.flatMap(axis => [...axis.children].map(label => label.getBoundingClientRect().width)));
      const plotStarts = [...root.querySelectorAll<SVGSVGElement>('svg[role="img"]')].map(svg => svg.getScreenCTM()!.e);
      return { labelWidth, gutterWidth: axes[0].getBoundingClientRect().width, plotStarts,
        plotWidth: root.querySelector(".mars-value-plot svg")!.getBoundingClientRect().width,
        available: root.getBoundingClientRect().width };
    });
    expect(geometry.gutterWidth).toBeCloseTo(geometry.labelWidth, 1);
    for (const start of geometry.plotStarts) expect(start).toBeCloseTo(geometry.plotStarts[0], 1);
    expect(await angleLabel.evaluateAll(wordsSplitAcrossLines)).toEqual([]);
    const midpoint = plots.locator(".mars-y-ticks > span").filter({ hasText: /^4,938\.5$/ });
    await expect(midpoint).toBeVisible();
    expect(await midpoint.evaluateAll(wordsSplitAcrossLines)).toEqual([]);
    expect(geometry.plotWidth).toBeGreaterThan(geometry.available * 0.5);
    // The root's client width can still include the reserved scrollbar gutter.
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.offsetWidth)).toBe(0);
  }
});

test("links panel and axis checks to their own observations", async ({ page }) => {
  const panel = await openEditedCase(page, "angles");
  for (const [label, time, value] of [
    ["Show first missing panel angle", "21:44:11", "Panel unavailable"],
    ["Show first out-of-range panel angle", "21:45:11", "Panel 180.00001°"],
    ["Show supporting axis angles", "00:00:11", "X 21.5°"],
  ]) {
    await panel.getByRole("button", { name: label }).press("Enter");
    await expectRevealedSource(panel, `2009-04-15 ${time}.000 UTC`);
    await expect(panel.getByText(value, { exact: true })).toBeVisible();
  }
});

test("links missing boundaries to the retained eclipse markers", async ({ page }) => {
  const panel = await openEditedCase(page, "events");
  for (const [missing, marker, time] of [
    ["start", "MAR_UMBRA_END", "01:22:50"],
    ["end", "MAR_UMBRA_START", "21:24:57"],
  ]) {
    const issue = panel.locator(".mars-check-issues li").filter({ hasText: `Missing ${missing} marker` });
    await issue.getByRole("button", { name: new RegExp(marker) }).press("Enter");
    await expectRevealedSource(panel, `2009-04-15 ${time}.000 UTC`);
  }
});

test("links repeated eclipse markers to their exact records across pages", async ({ page }) => {
  const panel = await openEditedCase(page, "repeated markers");
  const issue = panel.locator(".mars-check-issues li").filter({ hasText: "Repeated start" });
  const links = issue.getByRole("button", { name: "Show MAR_PENUMBRA_START at 00:42:57.000 UTC", exact: true });
  await expect(links).toHaveCount(2);
  const operations = panel.getByRole("region", { name: "Recorded operations" });
  const status = operations.getByRole("status", { name: "Operation records" });

  for (const [link, position, pageLabel] of [[1, 7, "Events 7–8 of 8"], [0, 6, "Events 1–6 of 8"]] as const) {
    await links.nth(link).press("Enter");
    await expectRevealedSource(panel, "2009-04-15 00:42:57.000 UTC");
    await operations.getByRole("button", { name: "Events (8)" }).press("Enter");
    await expect(status).toHaveText(pageLabel);
    const record = operations.locator(`li[aria-posinset="${position}"]`).getByRole("button", { name: /MAR_PENUMBRA_START/ });
    await expect(record).toHaveAccessibleDescription("Selected");
    await operations.getByRole("button", { name: "Near selected time" }).press("Enter");
    await expect(record).toBeFocused();
  }
});

test("selects the reading nearest the midpoint on opening and switching eclipses", async ({ page }) => {
  const panel = await openEditedCase(page, "late start");
  await panel.getByRole("button", { name: /^Investigate eclipse 1/ }).click();
  const cursor = panel.locator(".mars-cursor-time time");
  await expect(cursor).toHaveAttribute("datetime", "2009-04-15T01:03:04.439Z");

  await panel.getByRole("button", { name: /^Eclipse 2/ }).click();
  await expect(cursor).toHaveAttribute("datetime", "2009-04-15T07:56:56.437Z");
});

for (const viaComparison of [false, true]) {
  const via = viaComparison ? "Comparison" : "Day timeline";
  test(`keeps the first displayed day reading when opening an eclipse via ${via}`, async ({ page }) => {
    const panel = await openEditedCase(page, "late start");
    await openDayTimeline(panel);
    const cursor = panel.locator(".mars-cursor-time time");
    const time = "2009-04-15T00:43:20.434Z";
    await expect(cursor).toHaveAttribute("datetime", time);
    if (viaComparison) await panel.getByRole("button", { name: "Comparison", exact: true }).click();
    await panel.getByRole("button", { name: viaComparison ? /^Investigate eclipse 1/ : /^Eclipse 1/ }).click();
    await expect(cursor).toHaveAttribute("datetime", time);
  });
}

test("shows recorded eclipse entries across gaps on both plots", async ({ page }) => {
  const panel = await openEditedCase(page, "gaps");
  await panel.getByRole("button", { name: /^Investigate eclipse 1/ }).click();
  for (const theme of ["day", "night", "forced"]) {
    if (theme === "forced") await page.emulateMedia({ forcedColors: "active" });
    else await chooseTheme(page, theme);
    for (const name of [/current chart in amperes/, /angles in degrees/]) {
      const plot = panel.getByRole("img", { name });
      for (const [phase, seconds] of [["penumbra", 600], ["umbra", 622]] as const) {
        const edge = plot.locator(`rect.mars-gap ~ line.mars-${phase}`);
        await expect(edge).toHaveCount(1);
        const position = await edge.evaluate(line => {
          const svg = (line as SVGLineElement).ownerSVGElement!;
          return Number(line.getAttribute("x1")) / svg.viewBox.baseVal.width;
        });
        expect(position).toBeCloseTo(seconds * 1000 / FIRST_ECLIPSE_SPAN_MS, 6);
        await expect(edge).not.toHaveCSS("stroke", "none");
      }
      for (const trace of await plot.locator(".mars-trace").all()) {
        expect((await trace.getAttribute("d"))?.match(/M/g)?.length).toBeGreaterThanOrEqual(2);
      }
    }
  }
});

function investigationWithout(records: "commands" | "events") {
  // Python recomputes the evidence after removing records from the source snapshot.
  return execFileSync("python", ["-c", `
from dataclasses import replace
from sys import argv, stdout
from orbirig.mars_express.dataset import load_bundled_snapshot
from orbirig.mars_express.evidence import write_investigation
stdout.buffer.write(write_investigation(replace(load_bundled_snapshot(), **{argv[1]: ()})))
`, records], { cwd: "../src" });
}

test("reveals the empty operation status in a short window", async ({ page }) => {
  const { panel } = await openCase(page);
  await panel.getByLabel("Investigation file", { exact: true }).setInputFiles({
    name: "without-commands.json", mimeType: "application/json", buffer: investigationWithout("commands"),
  });
  await expect(panel.getByRole("status", { name: "Investigation status" })).toHaveText("Investigation evidence rechecked.");
  await openDayTimeline(panel);
  const operations = panel.getByRole("region", { name: "Recorded operations" });
  const time = await operations.getByText(/^Selected time/).innerText();
  await page.setViewportSize({ width: 320, height: 260 });
  await page.getByRole("combobox", { name: "Text size" }).selectOption("large");
  await chooseTheme(page, "night");
  await page.addStyleTag({ content: ":root { font-size: calc(200% * var(--text-scale)); }" });
  const commands = operations.getByRole("button", { name: "Commands (0)" });
  await commands.press("Enter");
  const jump = operations.getByRole("button", { name: "Go to status" });
  await expect(commands).toBeFocused();
  await expect(commands).toBeInViewport({ ratio: 1 });
  await expect(jump).toBeInViewport({ ratio: 1 });
  await jump.press("Enter");
  const status = operations.getByRole("status", { name: "Operation records" });
  await expect(status).toBeFocused();
  await expect(status).toBeInViewport({ ratio: 1 });
  await expect(status).toHaveText("No records of this type in the visible interval.");
  await expect(operations.getByText(/^Selected time/)).toHaveText(time);

  await operations.getByRole("button", { name: /^Pointing/ }).press("Enter");
  const last = operations.getByRole("button", { name: "Last", exact: true });
  await last.press("Enter");
  const records = operations.getByRole("button", { name: "Go to records" });
  await expect(last).toBeFocused();
  await expect(last).toBeInViewport({ ratio: 1 });
  await expect(records).toBeInViewport({ ratio: 1 });
  await records.press("Enter");
  const first = operations.getByRole("listitem").first().getByRole("button");
  await expect(first).toBeFocused();
  await expect(first).toBeInViewport();
  await expect(status).toHaveText("Pointing 25–29 of 29");
  await expect(operations.getByText(/^Selected time/)).toHaveText(time);
});

test("dismisses superseded operation shortcuts when the reading or view changes", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 260 });
  const { panel } = await openCase(page);
  await openDayTimeline(panel);
  await page.getByRole("combobox", { name: "Text size" }).selectOption("large");
  await page.addStyleTag({ content: ":root { font-size: calc(200% * var(--text-scale)); }" });
  const operations = panel.getByRole("region", { name: "Recorded operations" });
  const status = operations.getByRole("status", { name: "Operation records" });
  const selectedTime = operations.getByText(/^Selected time/);
  const time = await selectedTime.innerText();
  const jump = operations.getByRole("button", { name: "Go to records" });
  const last = operations.getByRole("button", { name: "Last", exact: true });
  const near = operations.getByRole("button", { name: "Near selected time" });
  const nearest = operations.getByRole("button", { name: "00:06:49.000 UTC ASSSF06A0", exact: true });
  await operations.getByRole("button", { name: "Commands (319)" }).press("Enter");
  await expect(jump).toBeInViewport({ ratio: 1 });
  await near.press("Enter");
  await expect(nearest).toBeFocused();
  await expect(status).toHaveText("Commands 1–6 of 319");
  await expect(jump).toHaveCount(0);

  await last.press("Enter");
  await expect(jump).toBeInViewport({ ratio: 1 });
  await expect(status).toHaveText("Commands 319–319 of 319");
  await near.press("Enter");
  await expect(nearest).toBeFocused();
  await expect(status).toHaveText("Commands 1–6 of 319");
  await expect(selectedTime).toHaveText(time);
  await expect(jump).toHaveCount(0);

  await last.press("Enter");
  await expect(jump).toBeInViewport({ ratio: 1 });
  await jump.press("Enter");
  const record = operations.getByRole("button", { name: "23:02:54.000 UTC AAAAF20C1", exact: true });
  await expect(record).toBeFocused();
  await record.press("Enter");
  await expect(panel.getByRole("region", { name: "Source records" }).getByRole("heading")).toBeFocused();
  await expect(selectedTime).toHaveText("Selected time · 23:02:54.000 UTC");
  await expect(record).toHaveAccessibleDescription("Selected");
  await expect(jump).toHaveCount(0);

  await operations.getByRole("button", { name: "First", exact: true }).press("Enter");
  await expect(jump).toBeInViewport({ ratio: 1 });
  const eclipse = panel.getByRole("button", { name: /^Eclipse 1 / });
  await eclipse.press("Enter");
  await expect(eclipse).toBeFocused();
  await expect(operations.getByRole("button", { name: "Commands (74)" })).toHaveAttribute("aria-pressed", "true");
  await expect(jump).toHaveCount(0);
  await panel.getByRole("button", { name: "Day timeline" }).press("Enter");
  await expect(jump).toHaveCount(0);
  await last.press("Enter");
  await expect(last).toBeFocused();
  await expect(jump).toBeInViewport({ ratio: 1 });
  await expect(status).toHaveText("Commands 319–319 of 319");

  const sample = panel.getByRole("slider", { name: "Current sample" });
  await sample.press("Home");
  await expect(sample).toBeFocused();
  await expect(selectedTime).toHaveText("Selected time · 00:00:08.454 UTC");
  await expect(status).toHaveText("Commands 1–6 of 319");
  await expect(jump).toHaveCount(0);
});

async function recheckWhile(page: Page, panel: Locator, evidence: Buffer, interact: () => Promise<void>) {
  const status = panel.getByRole("status", { name: "Investigation status" });
  const release = await holdInspectionResponse(page);
  try {
    await panel.getByLabel("Investigation file", { exact: true }).setInputFiles({
      name: "saved.json", mimeType: "application/json", buffer: evidence,
    });
    await expect(status).toHaveText("Checking investigation evidence…");
    await interact();
  } finally {
    await release();
  }
  await expect(status).toHaveText("Investigation evidence rechecked.");
}

test("keeps the view, selected sample and focus when reopening the same snapshot", async ({ page }) => {
  const { panel, example } = await openCase(page);
  const day = panel.getByRole("button", { name: "Day timeline" });
  const channel = panel.getByRole("combobox", { name: "Thermal current channel" });
  const sample = panel.getByRole("slider", { name: "Current sample" });
  const selectedTime = "2009-04-15 00:04:24.438 UTC";
  await recheckWhile(page, panel, await example.body(), async () => {
    await channel.selectOption("1");
    await day.press("Enter");
    await sample.press("ArrowRight");
    await expect(sample).toHaveAttribute("aria-valuetext", selectedTime);
    await day.focus();
    await expect(day).toBeFocused();
  });
  await expect(day).toBeFocused();
  await expect(day).toHaveAttribute("aria-pressed", "true");
  await expect(channel).toHaveValue("1");
  await expect(sample).toHaveAttribute("aria-valuetext", selectedTime);
});

async function expectVisibleFocus(control: Locator) {
  await expect(control).toBeFocused();
  await expect(control).toBeInViewport({ ratio: 1 });
  await expect(control).toHaveCSS("outline-style", "solid");
  await expect(control).not.toHaveCSS("outline-width", "0px");
  // The control can fit inside the viewport while its focus outline is clipped.
  const clearance = await control.evaluate(node => {
    const style = getComputedStyle(node);
    const edge = parseFloat(style.outlineOffset) + parseFloat(style.outlineWidth);
    const rect = node.getBoundingClientRect();
    return Math.min(rect.top, innerHeight - rect.bottom, rect.left, innerWidth - rect.right) - edge;
  });
  expect(clearance).toBeGreaterThanOrEqual(0);
}

for (const viewport of [{ width: 1280, height: 900 }, { width: 393, height: 640 }]) {
  test(`restores focus when a snapshot replaces the results at ${viewport.width} px`, async ({ page, browserName }) => {
    await page.setViewportSize(viewport);
    const { panel } = await openCase(page);
    const day = panel.getByRole("button", { name: "Day timeline" });
    await recheckWhile(page, panel, investigationWithout("commands"), async () => {
      await day.press("Enter");
      await expect(day).toBeFocused();
      await expect(day).toHaveAttribute("aria-pressed", "true");
    });

    const channel = panel.getByRole("combobox", { name: "Thermal current channel" });
    await expectVisibleFocus(channel);
    await page.keyboard.press(browserName === "webkit" && process.platform === "darwin" ? "Alt+Tab" : "Tab");
    await expect(panel.getByRole("button", { name: "Comparison", exact: true })).toBeFocused();
  });
}

test("reveals the focused channel when the new snapshot has no complete eclipse", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 800 });
  const { panel } = await openCase(page);
  await page.addStyleTag({ content: ":root { font-size: 200%; }" });
  const channel = panel.getByRole("combobox", { name: "Thermal current channel" });
  await recheckWhile(page, panel, investigationWithout("events"), async () => {
    const source = panel.getByText("Source and licence", { exact: true });
    await source.press("Enter");
    await expect(source).toBeFocused();
    await expect(channel).not.toBeInViewport();
  });
  await expect(panel.getByText("No complete Mars penumbra interval is available for this window.")).toBeVisible();
  await expect(panel.getByRole("group", { name: "Synchronised timeline in UTC" })).toBeVisible();
  await expectVisibleFocus(channel);
});

test("keeps the focus outline in view when a file check removes Cancel request", async ({ page, browserName }) => {
  await page.setViewportSize({ width: 320, height: 400 });
  const { panel } = await openCase(page);
  await page.addStyleTag({ content: ":root { font-size: 200%; }" });
  await recheckWhile(page, panel, investigationWithout("commands"), async () => {
    await panel.getByRole("button", { name: "Download JSON" }).focus();
    await page.keyboard.press(browserName === "webkit" && process.platform === "darwin" ? "Alt+Tab" : "Tab");
    await expect(panel.getByRole("button", { name: "Cancel request" })).toBeFocused();
  });
  await expectVisibleFocus(panel.getByRole("button", { name: "Open recorded case" }));
});

test("keeps focus outside the results when a different snapshot arrives", async ({ page }) => {
  const { panel } = await openCase(page);
  const download = panel.getByRole("button", { name: "Download JSON" });
  await recheckWhile(page, panel, investigationWithout("commands"), async () => {
    await panel.getByRole("button", { name: "Day timeline" }).press("Enter");
    await download.focus();
    await expect(download).toBeFocused();
  });
  await expect(download).toBeFocused();
  await expect(panel.getByRole("button", { name: "Comparison", exact: true })).toHaveAttribute("aria-pressed", "true");
});

test("keeps the reading guide open when a different snapshot arrives", async ({ page }) => {
  await page.setViewportSize({ width: 393, height: 640 });
  const { panel } = await openCase(page);
  await openDayTimeline(panel);
  const trigger = panel.getByRole("button", { name: "How to read this" });
  const guide = panel.getByRole("dialog", { name: "How to read this" });
  const operations = guide.getByRole("tab", { name: "Operations", selected: true });
  await recheckWhile(page, panel, investigationWithout("commands"), async () => {
    await trigger.press("Enter");
    await guide.getByRole("tab", { name: "Measurements" }).press("ArrowRight");
    await expect(operations).toBeFocused();
  });
  await expect(operations).toBeFocused();
  await page.keyboard.press("Escape");
  await expectVisibleFocus(trigger);
  await expect(panel.getByRole("button", { name: "Comparison", exact: true })).toHaveAttribute("aria-pressed", "true");
  await trigger.press("Enter");
  await expect(guide.getByRole("tab", { name: "Eclipses", selected: true })).toBeVisible();
});

test("keeps the previous results usable after cancelling an investigation file check", async ({ page }) => {
  const { panel } = await openCase(page);
  const channel = panel.getByRole("combobox", { name: "Thermal current channel" });
  const day = panel.getByRole("button", { name: "Day timeline" });
  const status = panel.getByRole("status", { name: "Investigation status" });
  const evidence = investigationWithout("events");
  await channel.selectOption("1");
  const release = await holdInspectionResponse(page);
  try {
    await panel.getByLabel("Investigation file", { exact: true }).setInputFiles({
      name: "saved.json", mimeType: "application/json", buffer: evidence,
    });
    await expect(status).toHaveText("Checking investigation evidence…");
    await day.press("Enter");
    await expect(day).toHaveAttribute("aria-pressed", "true");
    await panel.getByRole("button", { name: "Cancel request" }).press("Enter");
  } finally {
    await release();
  }
  await expect(status).toHaveText("Opening cancelled. The previous investigation is still available.");
  await expect(panel.getByRole("alert")).toHaveCount(0);
  await expect(day).toHaveAttribute("aria-pressed", "true");
  await expect(channel).toHaveValue("1");
  const comparison = panel.getByRole("button", { name: "Comparison", exact: true });
  await comparison.press("Enter");
  await expect(comparison).toHaveAttribute("aria-pressed", "true");
});

test("replaces the old investigation status when the browser rejects a file", async ({ page }) => {
  await page.setViewportSize({ width: 393, height: 640 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  const { panel, example } = await openCase(page);
  const evidence = await example.body();
  const status = panel.getByRole("status", { name: "Investigation status" });
  const open = panel.getByRole("button", { name: "Open JSON", exact: true });
  const channel = panel.getByRole("combobox", { name: "Thermal current channel" });
  let inspections = 0;
  page.on("request", request => { if (request.url().endsWith(INSPECT)) inspections += 1; });

  async function choose(buffer: Buffer) {
    await open.scrollIntoViewIfNeeded();
    const chooser = page.waitForEvent("filechooser");
    await open.press("Enter");
    await (await chooser).setFiles({ name: "investigation.json", mimeType: "application/json", buffer });
  }

  await choose(evidence);
  await expect(status).toHaveText("Investigation evidence rechecked.");
  await channel.selectOption("1");
  await choose(Buffer.alloc(512 * 1024 + 1, 32));
  const alert = panel.getByRole("alert");
  await expect(alert).toContainText("exceeds 512 KiB");
  await expect(status).toBeEmpty();
  await expect(alert).toContainText("Showing the previous investigation.");
  await expect(open).toBeFocused();
  await expect(open).toBeInViewport({ ratio: 1 });
  await expect(channel).toHaveValue("1");
  expect(inspections).toBe(1);

  const downloaded = page.waitForEvent("download");
  await panel.getByRole("button", { name: "Download JSON" }).press("Enter");
  expect(await downloadBytes(await downloaded)).toEqual(evidence);

  await choose(evidence);
  await expect(status).toHaveText("Investigation evidence rechecked.");
  await expect(alert).toHaveCount(0);
  await expect(channel).toHaveValue("1");
  expect(inspections).toBe(2);
});

test("reports a rejected first investigation without offering a download", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Show Telemetry investigation" }).click();
  const panel = page.getByRole("region", { name: "Mars Express", exact: true });
  const inspection = page.waitForResponse(response => response.url().endsWith(INSPECT));
  await panel.getByLabel("Investigation file", { exact: true }).setInputFiles({
    name: "empty.json", mimeType: "application/json", buffer: Buffer.from("{}"),
  });
  expect((await inspection).status()).toBe(422);
  await expect(panel.getByRole("alert")).toHaveText("unsupported investigation document fields");
  await expect(panel.getByRole("button", { name: "Download JSON" })).toHaveCount(0);
});

test("keeps the recorded case through invalid files and a transport error", async ({ page }) => {
  const { panel, example } = await openCase(page);
  const download = panel.getByRole("button", { name: "Download JSON" });
  async function downloadEvidenceBytes() {
    const downloaded = page.waitForEvent("download");
    await download.click();
    return downloadBytes(await downloaded);
  }
  const original = await example.body();
  expect(await downloadEvidenceBytes()).toEqual(original);
  const retained = "Showing the previous investigation. Download JSON saves its observations and results.";
  const channel = panel.getByRole("combobox", { name: "Thermal current channel" });
  await channel.selectOption("1");
  await panel.getByRole("button", { name: /^Investigate eclipse 4/ }).press("Enter");
  const time = panel.locator(".mars-cursor-time time");
  await expect(time).toHaveAttribute("datetime", "2009-04-15T21:44:40.437Z");
  const alert = panel.getByRole("alert");
  const file = panel.getByLabel("Investigation file", { exact: true });
  const changed = await example.json();
  changed.results.geometry.status = "inconsistent";
  const evidence = Buffer.from(JSON.stringify(changed));
  const setFile = (buffer: Buffer) => file.setInputFiles({ name: "saved.json", mimeType: "application/json", buffer });
  const day = panel.getByRole("button", { name: "Day timeline" });
  const release = await holdInspectionResponse(page);
  const inspection = page.waitForResponse(response => response.url().endsWith(INSPECT));
  try {
    await setFile(evidence);
    await expect(panel.getByRole("status", { name: "Investigation status" })).toHaveText("Checking investigation evidence…");
    await day.press("Enter");
    await expect(day).toBeFocused();
  } finally {
    await release();
  }
  expect((await inspection).status()).toBe(422);
  await expect(alert).toContainText("differs from the recalculated document");
  await expect(alert).toContainText(retained);
  await expect(day).toBeFocused();
  await expect(day).toHaveAttribute("aria-pressed", "true");
  await expect(channel).toHaveValue("1");
  await expect(time).toHaveAttribute("datetime", "2009-04-15T21:44:40.437Z");
  expect(await downloadEvidenceBytes()).toEqual(original);

  let inspections = 0;
  page.on("request", request => { if (request.url().endsWith(INSPECT)) inspections += 1; });
  const finishRead = await holdNextFileRead(page);
  const open = panel.getByRole("button", { name: "Open JSON", exact: true });
  // Return to the file controls after revealing the day timeline.
  await open.scrollIntoViewIfNeeded();
  await expect(open).toBeInViewport({ ratio: 1 });
  const chooser = page.waitForEvent("filechooser");
  await open.press("Enter");
  await (await chooser).setFiles({
    name: "saved.json", mimeType: "application/json", buffer: Buffer.from([0xc3, 0x28]),
  });
  const reading = panel.getByRole("button", { name: "Opening file…", exact: true });
  await expect(reading).toBeFocused();
  await expect(reading).toBeInViewport({ ratio: 1 });
  await expect(alert).toHaveCount(0);
  await download.focus();
  await expect(download).toBeFocused();
  await expect(download).toBeInViewport({ ratio: 1 });
  const scrollY = await page.evaluate(() => window.scrollY);

  await finishRead();
  await expect(alert).toContainText("not valid UTF-8");
  await expect(download).toBeFocused();
  await expect(download).toBeInViewport({ ratio: 1 });
  expect(await page.evaluate(() => window.scrollY)).toBe(scrollY);
  expect(inspections).toBe(0);
  await page.route("**" + EXAMPLE, route => route.abort());
  const reload = panel.getByRole("button", { name: "Reload recorded case" });
  await reload.press("Enter");
  await expect(alert).toContainText("The investigation service is unreachable");
  await expect(alert).toContainText(retained);
  await expect(reload).toBeFocused();
  await expect(time).toHaveAttribute("datetime", "2009-04-15T21:44:40.437Z");
  expect(await downloadEvidenceBytes()).toEqual(original);
  await setFile(Buffer.alloc(512 * 1024 + 1, 32));
  await expect(alert).toHaveCount(1);
  await expect(alert).toHaveText(
    "The JSON file exceeds 512 KiB. Choose a smaller evidence document. " +
    "The file was not sent for checking. Showing the previous investigation.",
  );
  expect(inspections).toBe(0);
  await expect(day).toHaveAttribute("aria-pressed", "true");
  await expect(channel).toHaveValue("1");
  await expect(panel.getByRole("heading", { name: "15 April 2009 UTC" })).toBeVisible();

  const replacement = investigationWithout("commands");
  await setFile(replacement);
  await expect(panel.getByRole("status", { name: "Investigation status" })).toHaveText("Investigation evidence rechecked.");
  await expect(alert).toHaveCount(0);
  await expect(panel.getByText(/These observations differ from the bundled ESA excerpt/)).toBeVisible();
  expect(await downloadEvidenceBytes()).toEqual(replacement);
});

test("follows eclipse markers and geometry findings to their source records", async ({ page }) => {
  const { panel } = await openCase(page);
  await openDayTimeline(panel);
  const timeline = panel.getByRole("group", { name: "Synchronised timeline in UTC" });
  const plots = timeline.getByRole("img");
  await expect(plots).toHaveCount(11);
  const source = panel.getByRole("region", { name: "Source records" });
  const heading = source.getByRole("heading", { name: "Source records", exact: true });
  await expect(source.getByText("2009-04-15 00:00:08.454 UTC", { exact: true })).toBeVisible();
  await expect(source.getByText("2009-04-15 00:00:11.000 UTC · +2.546 s (after current sample)")).toBeVisible();
  await expect(panel.getByText("2,693 of 2,693 current timestamps", { exact: false })).toBeVisible();
  await expect(panel.getByText("1 current gap over 70 s in the day.", { exact: false })).toBeVisible();

  const bounds = await plots.evaluateAll(elements => elements.map(element => {
    const { left, right } = element.getBoundingClientRect();
    return { left, right };
  }));
  for (const { left, right } of bounds.slice(1)) {
    expect(left).toBeCloseTo(bounds[0].left, 1);
    expect(right).toBeCloseTo(bounds[0].right, 1);
  }

  await panel.getByRole("button", { name: "Comparison", exact: true }).press("Enter");
  await panel.getByRole("button", { name: "Investigate eclipse 1 at 00:42:57.000 UTC", exact: true }).press("Enter");
  await expect(panel.getByRole("button", { name: /^Eclipse 1/ })).toBeFocused();
  const checks = panel.getByRole("navigation", { name: "Recorded data check summary" });
  const eclipseCheck = panel.getByRole("heading", { name: "Eclipse event sequence" });
  const eclipseSummary = checks.getByRole("link", { name: "Eclipse records Consistent" });
  await eclipseSummary.focus();
  await expect(eclipseSummary).toBeFocused();
  await expect(eclipseSummary).toHaveCSS("outline-style", "solid");
  await eclipseSummary.press("Enter");
  await expect(eclipseCheck).toBeFocused();
  await expect(eclipseCheck).toBeInViewport();

  await panel.getByRole("button", { name: "Umbra entry 00:43:19 UTC" }).press("Enter");
  await expect(heading).toBeFocused();
  await expect(heading).toHaveCSS("outline-style", "solid");
  await expect(source.getByText("2009-04-15 00:43:19.000 UTC", { exact: true })).toBeVisible();
  await expect(source.getByText("MAR_UMBRA_START", { exact: true })).toBeVisible();

  // The midpoint of the first eclipse view is 01:02:59 UTC.
  await timeline.getByRole("img", { name: "Solar panel and spacecraft-axis angles in degrees" }).click();
  await expect(source.getByText("2009-04-15 01:03:11.000 UTC", { exact: true })).toBeVisible();
  await expect(source.getByText("X 71.7°", { exact: true })).toBeVisible();
  await expect(source.getByText("Matched solar-angle sample", { exact: true })).toHaveCount(0);

  await checks.getByRole("link", { name: "Axis angles Consistent" }).press("Enter");
  const angleCheck = panel.getByRole("heading", { name: "Spacecraft-axis angles" });
  await expect(angleCheck).toBeFocused();
  await expect(angleCheck).toBeInViewport();
  await expect(panel.getByRole("button", { name: /^Eclipse 1/ })).toHaveAttribute("aria-pressed", "true");
  await panel.getByRole("button", { name: "Show supporting axis angles" }).press("Enter");
  await expect(panel.getByRole("button", { name: "Day timeline" })).toHaveAttribute("aria-pressed", "true");
  await expectRevealedSource(panel, "2009-04-15 00:00:11.000 UTC");
  await expect(source.getByText("X 21.5°", { exact: true })).toBeVisible();

  const operations = panel.getByRole("region", { name: "Recorded operations" });
  await operations.getByRole("button", { name: "Commands (319)" }).press("Enter");
  await operations.getByRole("button", { name: "00:06:49.000 UTC ASSSF06A0", exact: true }).press("Enter");
  await expectRevealedSource(panel, "2009-04-15 00:06:49.000 UTC");
  await expect(source.getByText("ASSSF06A0", { exact: true })).toBeVisible();
  await expect(source.locator("dd").filter({ hasText: /INERTIAL.*2009-04-14.*2009-04-15/ })).toBeVisible();

  await panel.getByRole("button", { name: /^Eclipse 1/ }).press("Enter");
  await panel.getByRole("button", { name: "Show the first current sample after the gap" }).press("Enter");
  await expect(panel.getByRole("button", { name: "Day timeline" })).toHaveAttribute("aria-pressed", "true");
  await expectRevealedSource(panel, "2009-04-15 00:04:24.438 UTC");
});

test("keeps the sample buttons and focused record in view after selecting a marker", async ({ page }) => {
  const { panel } = await openCase(page);
  await openDayTimeline(panel);
  for (const [width, height] of [[1512, 805], [768, 1024], [393, 852]]) {
    await test.step(`${width} × ${height}`, async () => {
      await page.setViewportSize({ width, height });
      const eclipse = panel.getByRole("button", { name: /^Eclipse 1/ });
      await eclipse.click();
      await panel.getByRole("button", { name: "Umbra entry 00:43:19 UTC" }).click();
      await expectRevealedSource(panel, "2009-04-15 00:43:19.000 UTC");
      await expect(panel.getByRole("slider", { name: "Current sample" })).toBeInViewport({ ratio: 1 });
      await expect(eclipse).toHaveAttribute("aria-pressed", "true");
    });
  }
});

test("reveals the selected event and sample buttons without visualViewport", async ({ page }) => {
  await page.setViewportSize({ width: 820, height: 460 });
  await page.addInitScript(() => {
    Object.defineProperty(window, "visualViewport", { value: undefined });
  });
  const { panel } = await openCase(page);
  expect(await page.evaluate(() => window.visualViewport)).toBeUndefined();

  await panel.getByRole("button", { name: /^Investigate eclipse 4/ }).press("Enter");
  await panel.getByRole("button", { name: "Umbra entry 21:24:57 UTC" }).press("Enter");
  await expectRevealedSource(panel, "2009-04-15 21:24:57.000 UTC");
  const source = panel.getByRole("region", { name: "Source records" });
  await expect(source.getByText("MAR_UMBRA_START", { exact: true })).toBeVisible();
});

test("reveals the focused source and event time after panning at pinch zoom", async ({ page, context, browserName }) => {
  test.skip(browserName !== "chromium", "Pinch zoom uses Chromium's DevTools Protocol.");
  await page.emulateMedia({ reducedMotion: "reduce" });
  const { panel } = await openCase(page);
  await panel.getByRole("button", { name: /^Investigate eclipse 4/ }).press("Enter");
  const marker = panel.getByRole("button", { name: "Umbra entry 21:24:57 UTC" });
  const source = panel.getByRole("region", { name: "Source records" });
  const heading = source.getByRole("heading", { name: "Source records" });
  const time = "2009-04-15 21:24:57.000 UTC";
  const slider = panel.getByRole("slider", { name: "Current sample" });
  const session = await context.newCDPSession(page);

  // The step buttons fit above the record only in the taller viewport.
  for (const height of [460, 290]) {
    await page.setViewportSize({ width: 820, height });
    await session.send("Emulation.setPageScaleFactor", { pageScaleFactor: 2.5 });
    await expect.poll(() => page.evaluate(() => window.visualViewport?.scale)).toBe(2.5);
    await marker.focus();
    await marker.evaluate(button => button.scrollIntoView({ block: "center", inline: "center" }));
    await expect.poll(async () => (await heading.evaluate(visualViewportBounds)).left).toBeLessThan(0);
    await page.keyboard.press("Enter");
    await expect(heading).toBeFocused();
    await expect(source.getByText("MAR_UMBRA_START", { exact: true })).toBeVisible();
    await expect(slider).toHaveAttribute("aria-valuetext", "Selected time " + time);
    // The heading spans the panel, but its label and the full timestamp fit.
    const { top, left } = await heading.evaluate(visualViewportBounds);
    const outline = await heading.evaluate(node => {
      const style = getComputedStyle(node);
      return parseFloat(style.outlineOffset) + parseFloat(style.outlineWidth);
    });
    expect(Math.min(top, left)).toBeGreaterThanOrEqual(outline);
    const { pageLeft, ...gaps } = await source.getByText(time, { exact: true }).evaluate(visualViewportBounds);
    expect(Math.min(...Object.values(gaps))).toBeGreaterThanOrEqual(0);
    if (height === 460) {
      const steps = await panel.locator(".mars-sample-steps").evaluate(visualViewportBounds);
      expect(Math.min(steps.left, steps.right, steps.top, steps.bottom)).toBeGreaterThanOrEqual(0);
    }
  }
});

test.describe("touch sample navigation", () => {
  test.use({ hasTouch: true, viewport: { width: 768, height: 1024 } });

  test("keeps the sample buttons and slider in place as the position changes", async ({ page }) => {
    const { panel } = await openCase(page);
    const controls = panel.getByRole("group", { name: "Current sample controls" });
    const previous = controls.getByRole("button", { name: "Previous current sample" });
    const next = controls.getByRole("button", { name: "Next current sample" });
    const slider = controls.getByRole("slider", { name: "Current sample" });
    const position = controls.locator("p");
    const layout = () => controls.evaluate(group => {
      const { x, y } = group.getBoundingClientRect();
      return [...group.querySelectorAll("input, button")].map(element => {
        const bounds = element.getBoundingClientRect();
        return [bounds.x - x, bounds.y - y, bounds.width, bounds.height];
      });
    });

    for (const [width, height] of [[1512, 805], [768, 1024], [320, 800]]) {
      await test.step(`${width} × ${height}`, async () => {
        await page.setViewportSize({ width, height });
        if (width === 320) {
          await page.getByRole("combobox", { name: "Text size" }).selectOption("large");
          await page.addStyleTag({ content: ":root { font-size: calc(200% * var(--text-scale)); }" });
        }
        await panel.getByRole("button", { name: "Day timeline" }).tap();
        await slider.press("Home");
        await expect(position).toHaveText("1 of 2,693");
        await expect(previous).toBeDisabled();
        const initial = await layout();
        expect(initial[1][2]).toBeCloseTo(initial[2][2], 0);
        for (const [, , buttonWidth, buttonHeight] of initial.slice(1)) {
          expect(buttonWidth).toBeGreaterThanOrEqual(44);
          expect(buttonHeight).toBeGreaterThanOrEqual(44);
        }
        const expectSameLayout = async () => {
          const current = await layout();
          for (const [index, bounds] of initial.entries()) {
            for (const [dimension, value] of bounds.entries()) {
              expect(Math.abs(current[index][dimension] - value)).toBeLessThanOrEqual(1);
            }
          }
        };
        for (const count of [9, 99, 999]) {
          await slider.fill(String(count - 1));
          await expect(position).toHaveText(`${count} of 2,693`);
          await expectSameLayout();
          await slider.press("ArrowRight");
          await expect(position).toHaveText(`${(count + 1).toLocaleString("en-GB")} of 2,693`);
          await expectSameLayout();
        }
        await slider.press("End");
        await expect(position).toHaveText("2,693 of 2,693");
        await expect(next).toBeDisabled();
        await expectSameLayout();

        await panel.getByRole("button", { name: /^Eclipse 1/ }).tap();
        await panel.getByRole("button", { name: "Umbra entry 00:43:19 UTC" }).tap();
        await expect(position).toHaveText("113 samples in this view");
        await expectSameLayout();
        await next.scrollIntoViewIfNeeded();
        const { x, y, width: buttonWidth, height: buttonHeight } = (await next.boundingBox())!;
        // Tap the same screen coordinates twice, without Playwright moving the target into view.
        for (const count of [20, 21]) {
          await page.touchscreen.tap(x + buttonWidth / 2, y + buttonHeight / 2);
          await expect(position).toHaveText(`${count} of 113`);
          await expectSameLayout();
        }

        await panel.getByRole("img", { name: "Solar panel and spacecraft-axis angles in degrees" }).tap();
        await expect(position).toHaveText("113 samples in this view");
        await expectSameLayout();
        await slider.press("ArrowLeft");
        await expect(slider).toHaveAttribute("aria-valuetext", "2009-04-15 01:03:04.439 UTC");
        await expectSameLayout();
      });
    }
  });

  test("steps from a marker or angle to the adjacent current reading", async ({ page }) => {
    const { panel } = await openCase(page);
    await openDayTimeline(panel);
    const source = panel.getByRole("region", { name: "Source records" });
    const controls = panel.getByRole("group", { name: "Current sample controls" });
    const previous = controls.getByRole("button", { name: "Previous current sample" });
    const next = controls.getByRole("button", { name: "Next current sample" });
    const slider = controls.getByRole("slider", { name: "Current sample" });
    await expect(controls.getByText("1 of 2,693", { exact: true })).toBeVisible();
    await expect(previous).toBeDisabled();
    await next.tap();
    await expect(source.getByText("2009-04-15 00:04:24.438 UTC", { exact: true })).toBeVisible();
    await expect(controls.getByText("2 of 2,693", { exact: true })).toBeVisible();
    await slider.press("End");
    await expect(source.getByText("2009-04-15 23:59:36.432 UTC", { exact: true })).toBeVisible();
    await expect(next).toBeDisabled();

    await panel.getByRole("button", { name: /^Eclipse 1/ }).tap();
    const marker = panel.getByRole("button", { name: "Umbra entry 00:43:19 UTC" });
    await marker.tap();
    await expectRevealedSource(panel, "2009-04-15 00:43:19.000 UTC");
    const scrollBeforeStep = await page.evaluate(() => window.scrollY);
    await next.tap();
    await expect(source.getByText("2009-04-15 00:43:20.434 UTC", { exact: true })).toBeVisible();
    await expect(source.getByText("0.001821 A", { exact: true })).toBeVisible();
    expect(await page.evaluate(() => window.scrollY)).toBeCloseTo(scrollBeforeStep, 0);
    await marker.tap();
    await previous.tap();
    await expect(source.getByText("2009-04-15 00:42:48.440 UTC", { exact: true })).toBeVisible();

    for (const [key, time] of [["ArrowRight", "00:43:20.434"], ["ArrowLeft", "00:42:48.440"]]) {
      await marker.tap();
      await slider.press(key);
      await expect(slider).toBeFocused();
      await expect(source.getByText(`2009-04-15 ${time} UTC`, { exact: true })).toBeVisible();
    }

    const angles = panel.getByRole("img", { name: "Solar panel and spacecraft-axis angles in degrees" });
    await angles.tap();
    await expect(source.getByText("2009-04-15 01:03:11.000 UTC", { exact: true })).toBeVisible();
    await next.tap();
    await expect(source.getByText("2009-04-15 01:03:36.444 UTC", { exact: true })).toBeVisible();
    await angles.tap();
    await slider.press("ArrowLeft");
    await expect(source.getByText("2009-04-15 01:03:04.439 UTC", { exact: true })).toBeVisible();
    await expect(slider).toHaveAttribute("aria-valuetext", "2009-04-15 01:03:04.439 UTC");
    await expect(panel.getByRole("button", { name: /^Eclipse 1/ })).toHaveAttribute("aria-pressed", "true");
  });
});

test("explains the browsing series and reaches solar-angle records inside a current gap", async ({ page }) => {
  await page.setViewportSize({ width: 393, height: 852 });
  const { panel } = await openCase(page);
  await openDayTimeline(panel);
  const source = panel.getByRole("region", { name: "Source records" });
  const time = source.locator(".mars-cursor-time time");
  const series = panel.getByRole("combobox", { name: "Browse samples" });
  const browsingContext = "Current sample selected. Previous and Next browse solar-angle samples.";
  const hint = panel.getByText(browsingContext, { exact: true });
  const angles = panel.getByRole("slider", { name: "Solar-angle sample" });
  const nextAngle = panel.getByRole("button", { name: "Next solar-angle sample" });
  await expect(time).toHaveAttribute("datetime", "2009-04-15T00:00:08.454Z");
  await expect(hint).toHaveCount(0);
  await series.selectOption("angle");
  await expect(time).toHaveAttribute("datetime", "2009-04-15T00:00:08.454Z");
  await expect(source.locator(".mars-record-label")).toHaveText("Current sample");
  await expect(hint).toBeVisible();
  await expect(series).toHaveAccessibleDescription(browsingContext);
  await expect(angles).toHaveAccessibleDescription(browsingContext);
  await expect(angles).toHaveAttribute("aria-valuetext", "Selected time 2009-04-15 00:00:08.454 UTC");
  await nextAngle.focus();
  await nextAngle.press("Enter");
  await expect(nextAngle).toBeFocused();
  await expect(time).toHaveAttribute("datetime", "2009-04-15T00:00:11.000Z");
  await expect(hint).toHaveCount(0);

  await series.selectOption("current");
  await expect(panel.getByText("Solar-angle sample selected. Previous and Next browse current samples.")).toBeVisible();
  await panel.getByRole("button", { name: "Previous current sample" }).press("Enter");
  await expect(time).toHaveAttribute("datetime", "2009-04-15T00:00:08.454Z");
  await series.selectOption("angle");
  await expect(angles).toHaveAttribute("aria-valuetext", "Selected time 2009-04-15 00:00:08.454 UTC");
  for (const minute of ["00", "01", "02"]) {
    await angles.press("ArrowRight");
    await expect(time).toHaveAttribute("datetime", `2009-04-15T00:${minute}:11.000Z`);
  }
  await expect(angles).toBeFocused();
  await expect(source.getByText("Solar-angle sample", { exact: true })).toBeVisible();
  await expect(source.getByText("X 21.5°", { exact: true })).toBeVisible();
  await expect(source.getByText("NPWD2372 measured current", { exact: true })).toHaveCount(0);

  await panel.getByRole("button", { name: "Comparison", exact: true }).press("Enter");
  await expect(angles).toHaveCount(0);
  await panel.getByRole("button", { name: "Day timeline" }).press("Enter");
  await expect(series).toHaveValue("angle");
  await expect(angles).toHaveAttribute("aria-valuetext", "2009-04-15 00:02:11.000 UTC");

  await series.selectOption("current");
  await panel.getByRole("button", { name: "Next current sample" }).press("Enter");
  await expect(time).toHaveAttribute("datetime", "2009-04-15T00:04:24.438Z");
  await expect(source.getByText("Current sample", { exact: true })).toBeVisible();

  await series.selectOption("angle");
  await panel.getByRole("button", { name: /^Eclipse 1/ }).press("Enter");
  await expect(series).toHaveValue("angle");
  await expect(angles).toHaveAttribute("aria-valuetext", "2009-04-15 01:03:11.000 UTC");
  await panel.getByRole("button", { name: "Day timeline" }).press("Enter");
  await expect(series).toHaveValue("angle");
  await expect(angles).toHaveAttribute("aria-valuetext", "2009-04-15 01:03:11.000 UTC");
});

test("browses operation pages near a reading without moving the cursor", async ({ page }) => {
  await page.setViewportSize({ width: 393, height: 852 });
  const { panel } = await openCase(page);
  await panel.getByRole("button", { name: /^Investigate eclipse 4/ }).press("Enter");
  const source = panel.getByRole("region", { name: "Source records" });
  const time = source.locator(".mars-cursor-time time");
  const operations = panel.getByRole("region", { name: "Recorded operations" });
  await expect(operations.getByRole("button", { name: "Pointing (5)" })).toBeVisible();
  await expect(operations.getByRole("button", { name: "Commands (16)" })).toBeVisible();
  await expect(operations.getByRole("button", { name: "Events (10)" })).toBeVisible();
  await panel.getByRole("button", { name: "Day timeline" }).press("Enter");
  await panel.getByRole("link", { name: "Recorded operations" }).press("Enter");
  await expect(operations.getByRole("heading")).toBeFocused();

  const button = (name: string) => operations.getByRole("button", { name, exact: true });
  const jump = button("Near selected time");
  const command = button("21:45:39.000 UTC AMMMF01A0");
  const event = button("21:45:25.000 UTC 2000_KM_DESCEND");
  await expect(button("Pointing (29)")).toHaveAttribute("aria-pressed", "true");
  await button("Last").press("Enter");
  await expect(operations.getByRole("button", { name: "22:53:10–16 Apr 01:17:15 UTC EARTH" })).toBeVisible();
  await button("Commands (319)").press("Enter");
  await expect(command).toBeVisible();
  await expect(operations.getByRole("listitem")).toHaveCount(6);
  await button("Last").press("Enter");
  await expect(button("23:02:54.000 UTC AAAAF20C1")).toBeVisible();
  await expect(button("Later")).toBeDisabled();
  await button("Earlier").press("Enter");
  await expect(operations.getByRole("status", { name: "Operation records" })).toHaveText("Commands 313–318 of 319");
  await button("First").press("Enter");
  await expect(button("00:06:49.000 UTC ASSSF06A0")).toBeVisible();
  await expect(button("Earlier")).toBeDisabled();
  await jump.press("Enter");
  await expect(command).toBeFocused();
  await expect(command).toHaveAccessibleDescription("Nearest · 58.563 s later");
  await expect(command).toBeInViewport();
  const controls = operations.getByRole("button");
  expect(await controls.evaluateAll(buttons => buttons.every(button => {
    const { width, height } = button.getBoundingClientRect();
    return width >= 44 && height >= 44 && button.scrollWidth <= button.clientWidth;
  }))).toBe(true);

  await button("Events (121)").press("Enter");
  await button("Last").press("Enter");
  await expect(button("23:20:08.000 UTC GDS_LOS_05_/_RTLT_02133")).toBeVisible();
  await page.setViewportSize({ width: 320, height: 800 });
  await page.addStyleTag({ content: ":root { font-size: 200%; }" });
  await jump.press("Enter");
  await expect(event).toBeFocused();
  await expect(time).toHaveAttribute("datetime", "2009-04-15T21:44:40.437Z");
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.offsetWidth)).toBe(0);
  await event.press("Enter");
  await expect(source.getByRole("heading")).toBeFocused();
  await expect(time).toHaveAttribute("datetime", "2009-04-15T21:45:25.000Z");
  await expect(source.getByText("2000_KM_DESCEND", { exact: true })).toBeVisible();
});

test("opens an angle sample at the selected command time without moving the cursor", async ({ page }) => {
  const { panel } = await openCase(page);
  await panel.getByRole("button", { name: /^Investigate eclipse 1/ }).press("Enter");
  await panel.getByRole("combobox", { name: "Browse samples" }).selectOption("angle");
  const source = panel.getByRole("region", { name: "Source records" });
  const operations = panel.getByRole("region", { name: "Recorded operations" });
  await operations.getByRole("button", { name: "Commands (74)" }).press("Enter");
  await operations.getByRole("button", { name: "First" }).press("Enter");
  await operations.getByRole("button", { name: "Later" }).press("Enter");
  await operations.getByRole("button", { name: "00:42:11.000 UTC AAAAF20E1", exact: true }).press("Enter");
  const slider = panel.getByRole("slider", { name: "Solar-angle sample" });
  await expect(slider).toHaveAttribute("aria-valuetext", "Selected time 2009-04-15 00:42:11.000 UTC");

  await source.getByRole("button", { name: "Inspect solar-angle sample at this time" }).press("Enter");
  await expect(source.locator(".mars-cursor-time time")).toHaveAttribute("datetime", "2009-04-15T00:42:11.000Z");
  await expect(source.getByText("X 64.35°", { exact: true })).toBeVisible();
  await expect(source.getByRole("heading", { name: "Source records" })).toBeFocused();
  await expect(slider).toHaveAttribute("aria-valuetext", "2009-04-15 00:42:11.000 UTC");
  await expect(panel.getByRole("button", { name: /^Eclipse 1/ })).toHaveAttribute("aria-pressed", "true");
});

test("matches the phase and gap outlines to the legend in both themes", async ({ page }) => {
  const { panel } = await openCase(page);
  const comparison = panel.getByRole("region", { name: "Comparison across Mars eclipses" });
  await openDayTimeline(panel);
  const legend = panel.locator(".mars-legend").first();
  await expect(legend.getByText("Sunlight", { exact: true })).toBeVisible();
  await expect(legend.getByText("Unknown phase", { exact: true })).toHaveCount(0);
  const current = panel.getByRole("img", { name: /current chart in amperes/ });
  const timeline = panel.getByRole("group", { name: "Synchronised timeline in UTC" });
  const umbraOverPenumbra = await current.evaluate(plot => {
    const penumbrae = [...plot.querySelectorAll<SVGRectElement>("rect.mars-penumbra")];
    const umbrae = [...plot.querySelectorAll<SVGRectElement>("rect.mars-umbra")];
    return umbrae.length > 0 && umbrae.every(umbra => penumbrae.some(penumbra => {
      const outer = penumbra.getBBox();
      const inner = umbra.getBBox();
      return outer.x <= inner.x && outer.x + outer.width >= inner.x + inner.width
        && outer.y <= inner.y && outer.y + outer.height >= inner.y + inner.height
        && Boolean(penumbra.compareDocumentPosition(umbra) & Node.DOCUMENT_POSITION_FOLLOWING);
    }));
  });
  expect(umbraOverPenumbra).toBe(true);
  for (const theme of ["day", "night"]) {
    await chooseTheme(page, theme);
    const patterns = new Set<string>();
    for (const phase of ["penumbra", "umbra", "gap"]) {
      const selector = "rect.mars-" + phase;
      const symbol = legend.locator(selector);
      const mark = current.locator(selector).first();
      const style = await symbol.evaluate(node => {
        const { fill, stroke, strokeDasharray } = getComputedStyle(node);
        return { fill, stroke, strokeDasharray };
      });
      expect(style.stroke).not.toBe("none");
      await expect(mark).toHaveCSS("fill", style.fill);
      await expect(mark).toHaveCSS("stroke", style.stroke);
      await expect(mark).toHaveCSS("stroke-dasharray", style.strokeDasharray);
      patterns.add(style.strokeDasharray);
    }
    expect(patterns.size).toBe(3);
    await expect(legend.locator(".mars-phase-background")).toHaveCSS("fill", await current.evaluate(plot => getComputedStyle(plot).backgroundColor));
    const penumbra = ".mars-value-plot rect.mars-penumbra";
    const umbra = ".mars-value-plot rect.mars-umbra";
    const contrast = await timeline.evaluate(plotPaintContrast, {
      surface: ".mars-value-plot svg",
      backdrops: { sunlight: [], penumbra: [penumbra], umbra: [penumbra, umbra] },
      strokes: [".mars-value-plot .mars-trace", ".mars-cursor", ".mars-commands", ".mars-events", penumbra, umbra],
      fills: [".mars-pointing"],
    });
    expect(contrast.backdropLuminance.sunlight).toBeGreaterThan(contrast.backdropLuminance.penumbra);
    expect(contrast.backdropLuminance.penumbra).toBeGreaterThan(contrast.backdropLuminance.umbra);
    for (const paint of contrast.paints) for (const [backdrop, ratio] of Object.entries(paint.ratios)) {
      // Each phase outline borders its own fill and the next lighter phase.
      if (paint.selector === penumbra && backdrop === "umbra") continue;
      if (paint.selector === umbra && backdrop === "sunlight") continue;
      expect(ratio, `${theme}: ${paint.selector} over ${backdrop}`).toBeGreaterThanOrEqual(3);
    }
    for (const ratio of await timeline.locator(".mars-y-ticks > span, .mars-x-ticks > time, .mars-legend > span, .mars-track-label").evaluateAll(visibleTextContrast)) {
      expect(ratio).toBeGreaterThanOrEqual(4.5);
    }

    const umbraFill = await legend.locator(".mars-umbra").evaluate(mark => getComputedStyle(mark).fill);
    await panel.getByRole("button", { name: "Comparison", exact: true }).click();
    const fullShadow = comparison.getByRole("columnheader", { name: "Full shadow Umbra" });
    await expect(fullShadow).toHaveCSS("background-color", umbraFill);
    for (const cell of await comparison.getByRole("cell").and(comparison.locator('[data-phase="umbra"]')).all()) {
      await expect(cell).toHaveCSS("background-color", umbraFill);
    }
    const text = comparison.locator("[data-phase], [data-phase] :is(small, strong)");
    for (const ratio of await text.evaluateAll(visibleTextContrast)) {
      expect(ratio).toBeGreaterThanOrEqual(4.5);
    }
    await openDayTimeline(panel);
  }

  const umbraFill = await legend.locator(".mars-umbra").evaluate(mark => getComputedStyle(mark).fill);
  await panel.getByRole("button", { name: "Comparison", exact: true }).click();
  await comparison.getByRole("button", { name: /^Investigate eclipse 2/ }).click();
  await expect(panel.getByRole("button", { name: /^Eclipse 2/ })).toHaveAttribute("aria-pressed", "true");
  const paints = await timeline.locator('svg[role="img"]').evaluateAll(plots => plots.map(plot => ({
    sunlight: getComputedStyle(plot).backgroundColor,
    penumbra: [...plot.querySelectorAll("rect.mars-penumbra")].map(band => getComputedStyle(band).fill),
    umbra: [...plot.querySelectorAll("rect.mars-umbra")].map(band => getComputedStyle(band).fill),
  })));
  expect(paints.length).toBeGreaterThanOrEqual(4);
  for (const plot of paints) {
    expect(plot).toEqual({ sunlight: "rgb(44, 65, 85)", penumbra: ["rgb(36, 40, 60)"], umbra: [umbraFill] });
  }
  expect(umbraFill).toBe("rgb(18, 22, 36)");
});

test("scales plot legends and wraps complete legend entries", async ({ page }) => {
  const { panel } = await openCase(page);
  await panel.getByRole("button", { name: /^Investigate eclipse 2/ }).click();
  const legends = panel.getByRole("group", { name: "Synchronised timeline in UTC" }).locator(".mars-legend");
  await expect(legends).toHaveCount(2);
  await expect(legends.nth(0).locator(":scope > span")).toHaveText(["Sunlight", "Penumbra", "Umbra", "Data gap"]);
  await expect(legends.nth(1).locator(":scope > span")).toHaveText(["Panel normal", "Body X", "Body Y", "Body Z"]);
  const textSize = page.getByRole("combobox", { name: "Text size" });
  await page.addStyleTag({ content: ":root[data-enlarged-test-text] { font-size: calc(200% * var(--text-scale)); }" });
  // Increased text spacing can make the longest angle entry wider than a row.
  await page.addStyleTag({ content: `
    @media (max-width: 20rem) {
      :root[data-enlarged-test-text] .mars-panel > .mars-legend { letter-spacing: 0.12em; }
    }
  ` });

  for (const appearance of ["day", "night"]) {
    await chooseTheme(page, appearance);
    for (const width of [320, 375, 393, 440, 768, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      for (const size of ["small", "medium", "large"]) {
        await textSize.selectOption(size);
        for (const enlarged of [false, true]) {
          await page.evaluate(enabled => document.documentElement.toggleAttribute("data-enlarged-test-text", enabled), enlarged);
          const layouts = await legends.evaluateAll(keys => keys.map(key => {
            const container = key.getBoundingClientRect();
            const { columnGap, fontSize } = getComputedStyle(key);
            const entries = [...key.children].map(entry => {
              const { left, right, top, width } = entry.getBoundingClientRect();
              const icon = entry.querySelector("svg")!.getBoundingClientRect();
              const label = document.createRange();
              label.selectNodeContents(entry.lastChild!);
              const labelRects = [...label.getClientRects()];
              let wrapsOnlyWhenNeeded = true;
              if (labelRects.length > 1) {
                const probe = document.createElement("span");
                probe.style.cssText = "position:absolute;visibility:hidden;white-space:nowrap";
                probe.textContent = label.toString();
                entry.append(probe);
                const unwrappedWidth = probe.getBoundingClientRect().width;
                probe.remove();
                const gap = parseFloat(getComputedStyle(entry).columnGap);
                wrapsOnlyWhenNeeded = unwrappedWidth + icon.width + gap > container.width - 0.5;
              }
              return {
                top, width, label: label.toString(), swatchWidth: icon.width, swatchHeight: icon.height,
                lines: labelRects.length,
                fits: left >= container.left - 0.5 && right <= container.right + 0.5
                  && labelRects.length > 0
                  && labelRects.every(text => text.left >= icon.right - 0.5 && text.right <= right + 0.5),
                wrapsOnlyWhenNeeded,
              };
            });
            return { available: container.width, gap: parseFloat(columnGap), fontSize: parseFloat(fontSize), entries };
          }));
          const context = `${appearance}, ${width}px, ${size}${enlarged ? ", 200%" : ""}`;
          for (const [index, layout] of layouts.entries()) {
            const details = `${context}, ${index === 0 ? "phases" : "angles"}`;
            const occupied = layout.entries.reduce((total, entry) => total + entry.width, 3 * layout.gap);
            for (const entry of layout.entries) {
              expect(entry.fits, `${details}, ${entry.label}`).toBe(true);
              if (index === 0) {
                expect(entry.lines, details).toBe(1);
                expect(entry.swatchWidth / layout.fontSize, details).toBeGreaterThanOrEqual(1.28);
                expect(entry.swatchHeight / layout.fontSize, details).toBeGreaterThanOrEqual(0.74);
              } else {
                expect(entry.wrapsOnlyWhenNeeded, `${details}, ${entry.label}`).toBe(true);
              }
            }
            if (occupied <= layout.available - 1) {
              expect(new Set(layout.entries.map(entry => entry.top)).size, details).toBe(1);
            }
          }
          // A 440 px viewport can still leave less room inside the workspace.
          if (width >= 768 && size === "medium" && !enlarged) {
            const [phases, angles] = layouts;
            expect(phases.entries[0].swatchWidth / phases.fontSize, context).toBeCloseTo(1.5, 1);
            expect(angles.entries[0].swatchWidth, context).toBeGreaterThan(24);
            expect(angles.entries[0].swatchHeight, context).toBeGreaterThan(8);
          }
        }
      }
    }
  }
});

test("keeps the timeline legend distinguishable in forced colours", async ({ page }) => {
  await page.emulateMedia({ forcedColors: "active" });
  const { panel } = await openCase(page);
  test.skip(!await page.evaluate(() => matchMedia("(forced-colors: active)").matches),
    "This browser does not emulate forced colours");
  await openDayTimeline(panel);
  const timeline = panel.getByRole("group", { name: "Synchronised timeline in UTC" });
  const current = timeline.getByRole("img", { name: /current chart in amperes/ });
  const angles = timeline.getByRole("img", { name: "Solar panel and spacecraft-axis angles in degrees" });
  const bands = timeline.locator(".mars-legend").first();
  const angleLegend = timeline.locator('[aria-label="Angle legend"]');
  for (const [theme, scheme] of [["night", "light"], ["day", "dark"]] as const) {
    await chooseTheme(page, theme);
    await page.emulateMedia({ forcedColors: "active", colorScheme: scheme });
    const canvas = await page.evaluate(systemCanvas);
    for (const plot of await timeline.locator('svg[role="img"]').all()) await expect(plot).toHaveCSS("background-color", canvas);
    await expect(bands.locator(".mars-phase-background")).toHaveCSS("fill", canvas);
  }
  const paint = (symbol: Locator) => symbol.evaluate(element => {
    const { fill, fillOpacity, stroke, strokeDasharray } = getComputedStyle(element);
    return [fill, fillOpacity, stroke, strokeDasharray].join("/");
  });

  const outlines = [
    ["penumbra", /^1(?:px)?,?\s+3(?:px)?$/],
    ["umbra", /^none$/],
    ["gap", /^4(?:px)?,?\s+3(?:px)?$/],
  ] as const;
  for (const [phase, outline] of outlines) {
    const symbol = bands.locator(`rect.mars-${phase}`);
    const mark = current.locator(`rect.mars-${phase}`).first();
    await expect(symbol).toHaveCSS("stroke-dasharray", outline);
    await expect(mark).toHaveCSS("stroke-dasharray", outline);
    expect(await paint(symbol)).toBe(await paint(mark));
  }

  const angleStyles = [];
  for (let index = 0; index < 4; index += 1) {
    const style = await paint(angleLegend.locator(`line.mars-angle-${index}`));
    expect(style).toBe(await paint(angles.locator(`.mars-angle-${index}`)));
    angleStyles.push(style);
  }
  expect(new Set(angleStyles).size).toBe(4);
});

test("brings a supporting record into view when widening an eclipse to the full day", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 900 });
  const { panel } = await openCase(page);
  await page.getByRole("combobox", { name: "Text size" }).selectOption("large");
  await page.addStyleTag({ content: ":root { font-size: calc(200% * var(--text-scale)); }" });
  await panel.getByRole("button", { name: /^Investigate eclipse 1/ }).click();
  await panel.getByRole("button", { name: "Show supporting axis angles" }).press("Enter");

  await expect(panel.getByRole("button", { name: "Day timeline" })).toHaveAttribute("aria-pressed", "true");
  await expect(panel.getByRole("group", { name: "Synchronised timeline in UTC" })).toBeVisible();
  const source = panel.getByRole("region", { name: "Source records" });
  const heading = source.getByRole("heading", { name: "Source records", exact: true });
  const slider = panel.getByRole("slider", { name: "Current sample" });
  await expect(slider).toHaveAccessibleDescription(
    "Solar-angle sample selected. Previous and Next browse current samples.",
  );
  await expectRevealedSource(panel, "2009-04-15 00:00:11.000 UTC");
  await expect(heading).toHaveCSS("outline-style", "solid");
  await expect(slider).not.toBeInViewport();
  expect(await source.locator("time").evaluateAll(wordsSplitAcrossLines)).toEqual([]);

  await page.setViewportSize({ width: 320, height: 400 });
  await panel.getByRole("button", { name: /^Eclipse 1/ }).click();
  await panel.getByRole("button", { name: "Show supporting axis angles" }).press("Enter");
  // On a very short viewport, show the selected record before the controls.
  await expect(heading).toBeFocused();
  await expect(heading).toBeInViewport({ ratio: 1 });
  await expect(source.getByText("2009-04-15 00:00:11.000 UTC", { exact: true })).toBeInViewport({ ratio: 1 });
  await expect(panel.getByRole("button", { name: "Day timeline" })).toHaveAttribute("aria-pressed", "true");
  await expect(panel.getByRole("button", { name: "Previous current sample" })).not.toBeInViewport();
  await expect(panel.getByRole("button", { name: "Next current sample" })).not.toBeInViewport();
  await expect(slider).not.toBeInViewport();
  await slider.press("ArrowRight");
  await expect(slider).toBeInViewport({ ratio: 1 });
  await expect(slider).toHaveAttribute("aria-valuetext", "2009-04-15 00:04:24.438 UTC");
});

test("cancels delayed requests explicitly and when leaving the investigation", async ({ page }) => {
  const { panel } = await openCase(page);
  const channel = panel.getByRole("combobox", { name: "Thermal current channel" });
  await channel.selectOption("2");
  const reload = panel.getByRole("button", { name: "Reload recorded case" });

  for (const action of ["cancel", "switch"]) {
    await test.step(action, async () => {
      let release!: () => void;
      const gate = new Promise<void>(resolve => { release = resolve; });
      await page.route("**" + EXAMPLE, async route => {
        const response = await route.fetch();
        await gate;
        await route.fulfill({ response });
      });
      try {
        await reload.click();
        await expect(panel.getByRole("status", { name: "Investigation status" })).toHaveText("Opening recorded case…");
        if (action === "cancel") {
          await panel.getByRole("button", { name: "Cancel request" }).press("Enter");
          await expect(reload).toBeFocused();
        } else {
          await page.getByRole("button", { name: "Show Verify observation" }).click();
          await page.getByRole("button", { name: "Show Telemetry investigation" }).click();
        }
      } finally {
        release();
        await page.unrouteAll({ behavior: "wait" });
      }
      await expect(panel.getByRole("status", { name: "Investigation status" }))
        .toHaveText("Opening cancelled. The previous investigation is still available.");
      await expect(panel.getByRole("button", { name: "Download JSON" })).toBeEnabled();
      await expect(channel).toHaveValue("2");
    });
  }
});

// Read both rectangles in one frame, even while the opening scroll is settling.
function actionBounds(elements: Element[]) {
  return elements.map(element => {
    const { x, y, width, height } = element.getBoundingClientRect();
    return { x, y, width, height };
  });
}

async function expectIconBesideLabel(button: Locator) {
  const icon = button.locator("svg");
  const label = button.locator("span");
  await expect(icon).toBeVisible();
  await expect(label).toBeVisible();
  const bounds = await button.evaluate(element => {
    const icon = element.querySelector("svg")!.getBoundingClientRect();
    const label = element.querySelector("span")!.getBoundingClientRect();
    return {
      iconRight: icon.right, labelLeft: label.left,
      iconCentre: icon.y + icon.height / 2, labelCentre: label.y + label.height / 2,
    };
  });
  expect(bounds.iconRight).toBeLessThanOrEqual(bounds.labelLeft);
  expect(bounds.iconCentre).toBeCloseTo(bounds.labelCentre, 0);
}

test("keeps the investigation usable with enlarged text and keyboard input", async ({ page, browserName }) => {
  await page.setViewportSize({ width: 320, height: 800 });
  const { panel } = await openCase(page);
  const jsonActions = panel.getByRole("group", { name: "Investigation JSON" });
  await expect(jsonActions.getByRole("button")).toHaveText(["Open JSON", "Download JSON"]);
  const openFile = jsonActions.getByRole("button", { name: "Open JSON", exact: true });
  const download = jsonActions.getByRole("button", { name: "Download JSON", exact: true });
  for (const width of [1512, 768, 393, 320]) {
    await page.setViewportSize({ width, height: 900 });
    const [openBox, downloadBox] = await openFile.or(download).evaluateAll(actionBounds);
    expect(openBox.y).toBeCloseTo(downloadBox.y, 0);
    expect(openBox.x + openBox.width).toBeLessThanOrEqual(downloadBox.x);
    expect(downloadBox.x + downloadBox.width).toBeLessThanOrEqual(width);
    if (width === 393) {
      for (const button of [openFile, download]) {
        await expectIconBesideLabel(button);
      }
    }
  }
  const text = page.getByRole("combobox", { name: "Text size" });
  await page.addStyleTag({ content: ":root { font-size: calc(200% * var(--text-scale)); }" });
  const eclipse = panel.getByRole("button", { name: /^Eclipse 3/ });
  const slider = panel.getByRole("slider", { name: "Current sample" });
  const actionButtons = panel.locator(".mars-open-controls, .mars-view-controls").getByRole("button");
  const comparison = panel.getByRole("button", { name: "Comparison", exact: true });
  const timeline = panel.getByRole("group", { name: "Synchronised timeline in UTC" });
  await expect(comparison).toBeVisible();
  await expect(timeline).toHaveCount(0);

  for (const colour of ["day", "night"]) {
    await chooseTheme(page, colour);
    await expect(page.locator("html")).toHaveAttribute("data-theme", colour);
    for (const size of ["small", "medium", "large"]) {
      await text.selectOption(size);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.offsetWidth)).toBe(0);
      await expect(panel.getByRole("combobox", { name: "Thermal current channel" })).toBeVisible();
      expect(await actionButtons.evaluateAll(wordsSplitAcrossLines)).toEqual([]);
      for (const action of await actionButtons.all()) {
        expect(await action.evaluate(button => {
          const { width, height } = button.getBoundingClientRect();
          return width >= 44 && height >= 44 && button.scrollWidth <= button.clientWidth;
        })).toBe(true);
      }
      for (const button of await page.getByRole("group", { name: "Choose what to do" }).getByRole("button").all()) {
        const box = (await button.boundingBox())!;
        expect(box.height).toBeGreaterThanOrEqual(44);
        expect(box.x + box.width).toBeLessThanOrEqual(320);
      }
    }

    await test.step(`${colour} timeline at 320 px with 200% text`, async () => {
      await text.selectOption("medium");
      await openDayTimeline(panel);
      const captions = timeline.locator(".mars-panel figcaption strong");
      const legend = timeline.locator(".mars-legend > span");
      const steps = panel.getByRole("group", { name: "Current sample controls" }).getByRole("button");
      await expect(captions).toHaveText(["NPWD2372 current", "Solar aspect angles", "Operations and events"]);
      await expect(legend).toHaveText(["Sunlight", "Penumbra", "Umbra", "Data gap", "Panel normal", "Body X", "Body Y", "Body Z"]);
      await expect(steps).toHaveCount(2);
      await expect(steps.nth(0)).toHaveAccessibleName("Previous current sample");
      await expect(steps.nth(1)).toHaveAccessibleName("Next current sample");

      const entries = panel.locator(".mars-eclipse-choices small");
      await expect(entries).toHaveCount(4);
      const entrySize = () => entries.first().evaluate(label => parseFloat(getComputedStyle(label).fontSize));
      const mediumSize = await entrySize();
      await text.selectOption("large");
      await expect.poll(entrySize).toBeGreaterThan(mediumSize);
      expect(await entries.evaluateAll(wordsSplitAcrossLines)).toEqual([]);
      for (const entry of await entries.all()) {
        expect(await entry.evaluate(label => label.scrollWidth <= label.clientWidth)).toBe(true);
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.offsetWidth)).toBe(0);
      await text.selectOption("medium");
      await expect.poll(entrySize).toBe(mediumSize);

      const labels = captions.or(legend).or(steps).or(entries);
      expect(await labels.evaluateAll(wordsSplitAcrossLines)).toEqual([]);
      for (const label of await labels.all()) {
        await expect(label).toBeVisible();
        const box = (await label.boundingBox())!;
        expect(box.x).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width).toBeLessThanOrEqual(320);
        expect(await label.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.offsetWidth)).toBe(0);
      await comparison.press("Enter");
      await expect(timeline).toHaveCount(0);
    });
  }

  await text.selectOption("large");
  await panel.getByRole("button", { name: "Day timeline" }).press("Enter");
  const tab = browserName === "webkit" && process.platform === "darwin" ? "Alt+Tab" : "Tab";
  const jump = panel.getByRole("button", { name: "Go to plot" });
  await expect(jump).toBeInViewport({ ratio: 1 });
  const wideFont = await page.addStyleTag({ content: ".mars-panel figcaption { font-family: Verdana, sans-serif; }" });
  const caption = timeline.locator(".mars-panel figcaption").first();
  await expect(caption).toContainText("Plot range 00:00–24:00 UTC");
  expect(await caption.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await wideFont.evaluate(style => style.parentNode?.removeChild(style));
  await page.keyboard.press(tab);
  await expect(jump).toBeFocused();
  for (let advance = 0; advance < 3; advance += 1) await page.keyboard.press(tab);
  await expect(eclipse).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(eclipse).toHaveAttribute("aria-pressed", "true");
  await expect(eclipse).toHaveCSS("outline-style", "solid");
  await page.setViewportSize({ width: 320, height: 640 });
  await jump.press("Enter");
  await expect(caption.getByText("Eclipse 3", { exact: true })).toBeInViewport({ ratio: 1 });
  await expect(timeline.locator(".mars-value-plot svg").first()).toBeInViewport({ ratio: 1 });
  await page.setViewportSize({ width: 320, height: 800 });
  await expect(slider).toHaveAttribute("aria-valuetext", "2009-04-15 14:50:48.448 UTC");
  await slider.press("ArrowRight");
  await expect(slider).toBeFocused();
  await expect(slider).toHaveCSS("outline-style", "solid");
  await expect(slider).toHaveAttribute("aria-valuetext", "2009-04-15 14:51:20.433 UTC");
  await expect(panel.getByRole("region", { name: "Source records" })
    .getByText("2009-04-15 14:51:20.433 UTC", { exact: true })).toBeVisible();
  await expect(panel.getByRole("heading", { name: "Eclipse 3 · NPWD2372" })).toBeVisible();
  const records = panel.getByRole("region", { name: "Source records" });
  const statistics = panel.getByRole("region", { name: "Current statistics for NPWD2372" });
  expect((await timeline.boundingBox())!.y).toBeLessThan((await records.boundingBox())!.y);
  expect((await records.boundingBox())!.y).toBeLessThan((await statistics.boundingBox())!.y);
  expect(await statistics.locator(".mars-summary dd").evaluateAll(wordsSplitAcrossLines)).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.offsetWidth)).toBe(0);

  await panel.getByRole("button", { name: "Reload recorded case" }).focus();
  await page.keyboard.press(tab);
  await expect(openFile).toBeFocused();
  await expect(openFile).toHaveCSS("outline-style", "solid");
  await page.keyboard.press(tab);
  await expect(download).toBeFocused();
  await expect(download).toHaveCSS("outline-style", "solid");

  await page.setViewportSize({ width: 768, height: 1024 });
  await expect(eclipse).toHaveAttribute("aria-pressed", "true");
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.offsetWidth)).toBe(0);
  await page.setViewportSize({ width: 320, height: 800 });
  await expect(slider).toHaveAttribute("aria-valuetext", "2009-04-15 14:51:20.433 UTC");
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.offsetWidth)).toBe(0);
});

test("keeps the JSON actions readable when their labels need more space", async ({ page }) => {
  await page.setViewportSize({ width: 393, height: 900 });
  const { panel } = await openCase(page);
  const buttons = panel.getByRole("group", { name: "Investigation JSON" }).getByRole("button");
  await expect(buttons).toHaveText(["Open JSON", "Download JSON"]);
  const openFile = buttons.nth(0);
  const download = buttons.nth(1);
  await page.addStyleTag({ content: ".mars-json-actions button span { letter-spacing: 0.12em; }" });

  async function expectReadableActions(width: number) {
    expect(await buttons.evaluateAll(wordsSplitAcrossLines)).toEqual([]);
    for (const button of [openFile, download]) {
      await expect(button).toBeVisible();
      const box = (await button.boundingBox())!;
      expect(box.width).toBeGreaterThanOrEqual(44);
      expect(box.height).toBeGreaterThanOrEqual(44);
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(width);
      expect(await button.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.offsetWidth)).toBe(0);
  }

  await expectReadableActions(393);
  for (const button of [openFile, download]) await expectIconBesideLabel(button);
  const [openBox, downloadBox] = await openFile.or(download).evaluateAll(actionBounds);
  expect(openBox.y).toBeCloseTo(downloadBox.y, 0);
  expect(openBox.x + openBox.width).toBeLessThanOrEqual(downloadBox.x);

  await page.setViewportSize({ width: 320, height: 900 });
  await page.getByRole("combobox", { name: "Text size" }).selectOption("large");
  await expect(openFile.locator(".evidence-file-action-label")).toBeHidden();
  await expect(openFile).toHaveAccessibleName("Open JSON");
  await expect(openFile).toHaveAttribute("title", "Open JSON");
  await expectReadableActions(320);
  const [compactOpen, compactDownload] = await openFile.or(download).evaluateAll(actionBounds);
  expect(compactOpen.y).toBeCloseTo(compactDownload.y, 0);
  expect(compactOpen.x + compactOpen.width).toBeLessThanOrEqual(compactDownload.x);
  await page.addStyleTag({ content: ":root { font-size: 200%; }" });
  await expectReadableActions(320);
  const [wrappedOpen, wrappedDownload] = await openFile.or(download).evaluateAll(actionBounds);
  expect(wrappedOpen.y + wrappedOpen.height).toBeLessThan(wrappedDownload.y);
});

test("keeps the first JSON file's reading label inside its button", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 900 });
  await page.goto("/");
  await page.getByRole("button", { name: "Show Telemetry investigation" }).click();
  await page.getByRole("combobox", { name: "Text size" }).selectOption("large");
  await page.addStyleTag({ content: `
    :root { font-size: calc(200% * var(--text-scale)); }
    .mars-json-actions button span { letter-spacing: 0.12em; }
  ` });
  const panel = page.getByRole("region", { name: "Mars Express", exact: true });
  const actions = panel.getByRole("group", { name: "Investigation JSON" });
  await expect(actions.getByRole("button")).toHaveCount(1);
  const open = actions.getByRole("button", { name: "Open JSON", exact: true });
  const response = await page.request.get(EXAMPLE);
  await expect(response).toBeOK();
  const evidence = await response.body();

  // Hold the first file read until the temporary label has been measured.
  const releaseRead = await holdNextFileRead(page);
  const choosing = page.waitForEvent("filechooser");
  await open.press("Enter");
  await (await choosing).setFiles({ name: "saved.json", mimeType: "application/json", buffer: evidence });

  const reading = actions.getByRole("button", { name: "Opening file…" });
  await expect(reading).toBeDisabled();
  await expect(reading).toBeFocused();
  const box = (await reading.boundingBox())!;
  expect(box.width).toBeGreaterThanOrEqual(44);
  expect(box.height).toBeGreaterThanOrEqual(44);
  expect(await reading.evaluate(button => button.scrollWidth - button.clientWidth)).toBe(0);
  expect(await reading.evaluateAll(wordsSplitAcrossLines)).toEqual([]);
  const [icon, label] = await Promise.all([reading.locator("svg").boundingBox(), reading.locator("span").boundingBox()]);
  expect(icon!.y + icon!.height).toBeLessThanOrEqual(label!.y);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.offsetWidth)).toBe(0);

  await releaseRead();
  await expect(panel.getByRole("status", { name: "Investigation status" })).toHaveText("Investigation evidence rechecked.");
  await expect(open).toBeEnabled();
  await expect(open).toBeFocused();
});
