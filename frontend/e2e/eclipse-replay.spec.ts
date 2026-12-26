import { readFile } from "node:fs/promises";

import { expect, test, type Locator, type Page } from "@playwright/test";

import { chooseTheme } from "./appearance-support";
import { plotPaintContrast, visibleTextContrast } from "./contrast-support";
import { wordsSplitAcrossLines } from "./text-layout-support";

async function openLab(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: "Show Simulation Lab" }).click();
  const lab = page.getByRole("region", { name: "Simulation Lab" });
  return {
    lab,
    replay: lab.getByRole("figure", { name: "Eclipse replay" }),
    slider: lab.getByRole("slider", { name: "Simulation time" }),
    run: lab.getByRole("button", { name: "Run simulation" }),
  };
}

// Compare the spacecraft centre with the selected minute on the bundled one-hour path.
// A correct time label alone would miss a detached or stationary spacecraft.
async function expectMinute(replay: Locator, minute: number) {
  await expect(replay).toContainText(`${String(minute).padStart(2, "0")}:00 / 60:00`);
  const error = await replay.locator(".lab-spacecraft").evaluate((symbol, minute) => {
    const marker = symbol.getBoundingClientRect();
    const path = symbol.parentElement!.getBoundingClientRect();
    return marker.left + marker.width / 2 - (path.left + minute / 60 * path.width);
  }, minute);
  expect(Math.abs(error)).toBeLessThan(1);
}

test("follows the selected delivery across eclipse boundaries, SAFE entry and the final record", async ({ page }) => {
  const { lab, replay, slider, run } = await openLab(page);
  await run.click();
  await expectMinute(replay, 60);
  await expect(replay).toContainText("No next interval");
  await slider.press("Home");
  await expectMinute(replay, 0);
  await expect(replay).toContainText("In sunlight");
  await expect(replay).toContainText("NOMINAL");

  await slider.fill("540");
  await lab.getByRole("button", { name: "Next sample" }).click();
  await expectMinute(replay, 10);
  await expect(replay).toContainText("In eclipse");
  await expect(replay).toContainText("Solar 0 W");
  await expect(replay).toContainText("Battery 45.0 Wh");
  await expect(replay).toContainText("Net −30 W");
  await slider.press("ArrowRight");
  await expect(replay).toContainText("Battery 44.5 Wh");
  await lab.locator(".lab-state-track").first().click();
  await expectMinute(replay, 30);
  await lab.getByRole("button", { name: "SAFE observed at 40:00" }).click();
  await expectMinute(replay, 40);
  await expect(replay).toContainText("SAFE");
  await expect(replay).toContainText("Payload Off");
  await lab.getByRole("button", { name: "Previous sample" }).click();
  await expectMinute(replay, 39);
  await expect(replay).toContainText("NOMINAL");

  const plot = lab.getByRole("img", { name: /Battery energy in Wh/ });
  await plot.click();
  await expectMinute(replay, 30);
  await slider.fill("2940");
  await expect(replay).toContainText("In eclipse");
  await slider.press("ArrowRight");
  await expectMinute(replay, 50);
  await expect(replay).toContainText("In sunlight");
  await expect(replay).toContainText("Solar 60 W");
  await expect(replay).toContainText("SAFE");
  await expect(replay).toContainText("Battery 28.3 Wh");
  await expect(replay).toContainText("Net +50 W");
  await slider.fill("3540");
  await lab.getByRole("button", { name: "Play replay" }).click();
  await expectMinute(replay, 60);
  await expect(lab.getByRole("button", { name: "Play replay" })).toBeVisible();
  await expect(replay).toContainText("Battery 36.7 Wh");
});

test("keeps a single selected run through comparison, workflow changes and rechecked files", async ({ page }) => {
  const { lab, replay, slider, run } = await openLab(page);
  await run.click();
  await expectMinute(replay, 60);
  await lab.getByLabel("Fault profile").selectOption("payload_stuck_on");
  await run.click();
  const check = lab.getByRole("button", { name: /PWR-004.*FAIL/ });
  await check.click();
  const compare = lab.getByRole("checkbox", { name: "Compare with baseline" });
  await expect(compare).toBeChecked();
  await lab.getByText("Scenario parameters", { exact: true }).click();
  await lab.getByLabel("Fault profile").selectOption("stale_telemetry");
  for (const enabled of [false, true]) {
    await compare.press("Space");
    await expect(compare).toBeChecked({ checked: enabled });
    await expectMinute(replay, 40);
    await expect(replay).toContainText("Selected run");
    await expect(replay).toContainText("SAFE");
    await expect(replay).toContainText("Payload On (12 W)");
    await expect(replay).toContainText("Net −22 W");
  }
  await page.getByRole("button", { name: "Show Inspect evidence" }).click();
  await page.getByRole("button", { name: "Show Simulation Lab" }).click();
  await expectMinute(replay, 40);
  await expect(check).toHaveAttribute("aria-pressed", "true");
  await expect(lab.locator(".lab-parameter-list")).toBeVisible();

  const download = page.waitForEvent("download");
  await lab.getByRole("button", { name: "Export evidence" }).click();
  const file = lab.getByLabel("Run evidence file");
  await file.setInputFiles(await (await download).path());
  await expect(lab.getByRole("heading", { name: "Reopened run" })).toBeVisible();
  await expectMinute(replay, 60);
  await check.click();
  await expectMinute(replay, 40);
  await expect(replay).toContainText("Payload On (12 W)");

  const buffer = await readFile(new URL("../../tests/fixtures/eps-v1/gap-60s.json", import.meta.url));
  await file.setInputFiles({ name: "gap-60s.json", mimeType: "application/json", buffer });
  await expect(lab.getByLabel("Displayed run")).toContainText("Requirements v1");
  await lab.getByRole("button", { name: /PWR-002.*UNAVAILABLE/ }).click();
  await expectMinute(replay, 1);
  await expect(replay).toContainText("Measured 00:00");
  await slider.fill("180");
  await expectMinute(replay, 3);
  await expect(replay).toContainText("SAFE");
  await expect(replay).toContainText("In sunlight");
});

test("keeps the path in place when following checks and stale deliveries", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  const { lab, replay, slider, run } = await openLab(page);
  await lab.getByLabel("Fault profile").selectOption("stale_telemetry");
  await run.click();
  await expectMinute(replay, 60);
  await replay.evaluate(node => node.scrollIntoView({ block: "start" }));
  const initial = await replay.boundingBox();
  const scroll = await page.evaluate(() => window.scrollY);
  for (const [id, minute] of [["PWR-001", 41], ["PWR-002", 41], ["PWR-003", 42], ["PWR-004", 41]] as const) {
    const check = lab.getByRole("button", { name: new RegExp(id) });
    await check.press("Enter");
    await expect(check).toBeFocused();
    await expectMinute(replay, minute);
    await expect(replay).toContainText("In eclipse");
    await expect(replay).toContainText("Measured 40:00");
    await expect(replay).toContainText(minute === 41 ? "Within age limit" : "Over age limit");
    await expect(replay).not.toContainText(/SAFE|NOMINAL|Payload/);
    expect(await replay.boundingBox()).toEqual(initial);
    expect(await page.evaluate(() => window.scrollY)).toBe(scroll);
  }
  await lab.getByRole("button", { name: /Go to 43:00/ }).press("Enter");
  await expect(slider).toBeFocused();
  await expectMinute(replay, 43);
  await expect(replay).toContainText("Age 180 s");
  await expect(replay).toContainText("Over age limit");
  await expect(replay).not.toContainText(/SAFE|NOMINAL|Payload/);
  await lab.getByText(/^Telemetry samples/).click();
  const row = lab.getByRole("button", { name: "Show 44:00 in the plots" });
  await row.press("Enter");
  await expect(row).toBeFocused();
  await expectMinute(replay, 44);
  await expect(replay).toContainText("SAFE");
  await expect(replay).toContainText("Payload Off");
  await expect(replay).toContainText("Battery 29.3 Wh");
  await expect(replay).not.toContainText("Stale");
  await expect(lab.getByRole("group", { name: "PWR-004 evidence" })).toBeVisible();
  await expect(replay.locator(".lab-spacecraft")).toHaveCSS("transition-duration", "0s");
  expect(await replay.evaluate(node => node.getAnimations({ subtree: true }).length)).toBe(0);
});

function replayBounds(figure: Element) {
  const box = figure.getBoundingClientRect();
  const path = figure.querySelector(".lab-path")!.getBoundingClientRect();
  const craft = figure.querySelector(".lab-spacecraft")!.getBoundingClientRect();
  const shadow = figure.querySelector('[data-phase="eclipse"]')!.getBoundingClientRect();
  const scene = figure.querySelector(".lab-scene")!.getBoundingClientRect();
  const icons = Array.from(figure.querySelectorAll("[data-phase] svg"), icon => icon.getBoundingClientRect());
  // The symbol's centre follows the drawn curve, including its crest and both endpoints.
  const arc = figure.querySelector<SVGPathElement>(".lab-arc path")!;
  const transform = arc.getScreenCTM()!;
  const centre = new DOMPoint(craft.left + craft.width / 2, craft.top + craft.height / 2);
  // Sample the SVG itself so a change to the path alone also fails the test.
  const localX = centre.matrixTransform(transform.inverse()).x;
  let start = 0;
  let end = arc.getTotalLength();
  for (let step = 0; step < 12; step++) {
    const middle = (start + end) / 2;
    if (arc.getPointAtLength(middle).x < localX) start = middle;
    else end = middle;
  }
  const curve = arc.getPointAtLength(end).matrixTransform(transform);
  return {
    height: box.height,
    offset: centre.y - curve.y,
    fits: box.left >= 0 && box.right <= innerWidth && figure.scrollWidth <= figure.clientWidth
      && craft.left >= scene.left && craft.right <= scene.right && craft.top >= scene.top
      && icons.every(icon => icon.width > 0 && icon.top >= craft.bottom && icon.bottom <= scene.bottom),
    entry: shadow.left - (path.left + path.width / 6),
    exit: shadow.right - (path.right - path.width / 6),
  };
}

test.describe("Eclipse replay layout", () => {
  test.use({ hasTouch: true, reducedMotion: "reduce" });

  for (const [width, size, zoom, theme] of [
    [1440, "medium", 100, "day"], [1024, "small", 100, "night"], [768, "large", 100, "day"],
    [393, "medium", 100, "night"], [320, "small", 100, "day"], [320, "large", 100, "night"],
    [320, "medium", 200, "day"], [320, "large", 200, "night"],
  ] as const) {
    const layout = `${width}px, ${size}, ${zoom}%, ${theme}`;
    test(`keeps the spacecraft on the path and text legible at ${layout}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      const { lab, replay, slider, run } = await openLab(page);
      await chooseTheme(page, theme);
      await page.getByRole("combobox", { name: "Text size" }).selectOption(size);
      await page.evaluate(zoom => {
        document.documentElement.style.fontSize = `calc(${zoom}% * var(--text-scale))`;
      }, zoom);
      await lab.getByLabel("Fault profile").selectOption("stale_telemetry");
      await run.tap();
      await expectMinute(replay, 60);
      const height = (await replay.boundingBox())!.height;
      for (const minute of [0, 10, 30, 42, 50, 60]) {
        await slider.fill(String(minute * 60));
        await expectMinute(replay, minute);
        const bounds = await replay.evaluate(replayBounds);
        expect(bounds.fits).toBe(true);
        expect(Math.abs(bounds.offset)).toBeLessThan(1);
        expect(bounds.height).toBeCloseTo(height, 0);
        expect(Math.abs(bounds.entry)).toBeLessThan(1);
        expect(Math.abs(bounds.exit)).toBeLessThan(1);
        expect(await replay.evaluateAll(wordsSplitAcrossLines)).toEqual([]);
      }
      const text = replay.locator("h4, strong, .lab-path-row > span");
      for (const ratio of await text.evaluateAll(visibleTextContrast)) expect(ratio).toBeGreaterThanOrEqual(4.5);
      for (const surface of [".lab-scene", '[data-phase="eclipse"]']) {
        const { paints } = await replay.evaluate(plotPaintContrast, {
          surface, backdrops: { phase: [] }, strokes: [".lab-spacecraft", ".lab-arc path"],
        });
        for (const paint of paints) expect(paint.ratios.phase).toBeGreaterThanOrEqual(3);
      }
    });
  }

  test("distinguishes the spacecraft and phase boundaries in forced colours", async ({ page }) => {
    const { lab, replay, run } = await openLab(page);
    await page.setViewportSize({ width: 320, height: 900 });
    await run.tap();
    await expectMinute(replay, 60);
    await lab.getByRole("button", { name: "Previous sample" }).tap();
    await expectMinute(replay, 59);
    await page.emulateMedia({ forcedColors: "active" });
    const eclipse = replay.locator('[data-phase="eclipse"]');
    await expect(eclipse).toHaveCSS("border-left-style", "dashed");
    await expect(eclipse).toHaveCSS("border-right-style", "dashed");
    await expect(replay.locator("[data-phase] svg")).toHaveCount(3);
    await expect(replay).toContainText("In sunlight");
    if (await page.evaluate(() => matchMedia("(forced-colors: active)").matches)) {
      for (const colorScheme of ["dark", "light"] as const) {
        await page.emulateMedia({ forcedColors: "active", colorScheme });
        const { paints } = await replay.evaluate(plotPaintContrast, {
          surface: ".lab-spacecraft", backdrops: { body: [".lab-spacecraft rect"] },
          strokes: [".lab-spacecraft circle"],
        });
        expect(paints[0].ratios.body).toBeGreaterThanOrEqual(3);
      }
    }
  });
});
