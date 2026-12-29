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

// Playwright considers a transparent element visible if it still has a box.
// Ask the browser to include opacity on the element and its ancestors.
function isRendered(element: Element) {
  return element.checkVisibility({ opacityProperty: true, visibilityProperty: true });
}

async function expectMinute(replay: Locator, minute: number) {
  await expect(replay).toContainText(`${String(minute).padStart(2, "0")}:00 / 60:00`);
  const phase = minute >= 10 && minute < 50 ? "In eclipse" : "In sunlight";
  const label = replay.getByText(phase, { exact: true });
  await expect(label).toBeVisible();
  expect(await label.evaluate(isRendered), `Illumination label at minute ${minute}`).toBe(true);
  expect(await replay.locator(".lab-spacecraft").evaluate(isRendered), `Spacecraft at minute ${minute}`).toBe(true);
  expect(await replay.ariaSnapshot()).toContain(phase);
  const bounds = await replay.evaluate(replayBounds, minute);
  expect(bounds.offset).toBeLessThan(1);
  expect(bounds.timeError).toBeLessThan(1);
  return bounds;
}

async function expectStaleReading(replay: Locator, measured: string, age: number, limit: string) {
  await expect(replay).toContainText("Stale reading");
  await expect(replay).toContainText(`Measured ${measured}`);
  await expect(replay).toContainText(`Age ${age} s`);
  await expect(replay).toContainText(limit);
  await expect(replay).not.toContainText(/SAFE|NOMINAL|Payload|Solar|Battery|Net/);
}

test("follows the selected delivery across eclipse boundaries, SAFE entry and the final record", async ({ page }) => {
  const { lab, replay, slider, run } = await openLab(page);
  await run.click();
  await expectMinute(replay, 60);
  await expect(replay).toContainText("No next interval");
  await expect(replay).not.toContainText("Net");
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
    await expect(replay.locator(".lab-spacecraft")).toHaveCount(1);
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
  await expect(lab.getByLabel("Displayed run")).toContainText("Requirements v2");
  await check.click();
  await expectMinute(replay, 40);
  await expect(replay).toContainText("Payload On (12 W)");

  const buffer = await readFile(new URL("../../tests/fixtures/eps-v1/gap-60s.json", import.meta.url));
  await file.setInputFiles({ name: "gap-60s.json", mimeType: "application/json", buffer });
  await expect(lab.getByLabel("Displayed run")).toContainText("Requirements v1");
  await lab.getByRole("button", { name: /PWR-002.*UNAVAILABLE/ }).click();
  await expectMinute(replay, 1);
  await expectStaleReading(replay, "00:00", 60, "Within age limit");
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
    if (minute === 41) await expectStaleReading(replay, "40:00", 60, "Within age limit");
    else await expectStaleReading(replay, "40:00", 120, "Over age limit");
    expect(await replay.boundingBox()).toEqual(initial);
    expect(await page.evaluate(() => window.scrollY)).toBe(scroll);
  }
  await lab.getByRole("button", { name: /Go to 43:00/ }).press("Enter");
  await expect(slider).toBeFocused();
  await expectMinute(replay, 43);
  await expectStaleReading(replay, "40:00", 180, "Over age limit");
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

function replayBounds(figure: Element, minute: number) {
  const box = figure.getBoundingClientRect();
  const scene = figure.querySelector(".lab-scene")!.getBoundingClientRect();
  const craft = figure.querySelector(".lab-spacecraft")!.getBoundingClientRect();
  // The aerial makes the bounding box taller above the centre than below it.
  const marker = figure.querySelector(".lab-spacecraft circle")!.getBoundingClientRect();
  const shadow = figure.querySelector(".lab-shadow")!.getBoundingClientRect();
  const edges = figure.querySelector<SVGPathElement>(".lab-shadow-edges")!;
  const planet = figure.querySelector(".lab-planet circle")!.getBoundingClientRect();
  const sun = figure.querySelector(".lab-replay-sun")!.getBoundingClientRect();
  const arc = figure.querySelector<SVGPathElement>(".lab-arc")!;
  const transform = arc.getScreenCTM()!;
  // Firefox includes stroke padding in a path's client rectangle. Measure
  // the coordinates of the actual line in viewport pixels in every engine.
  const top = arc.getPointAtLength(0).matrixTransform(transform).y;
  const bottom = arc.getPointAtLength(arc.getTotalLength()).matrixTransform(transform).y;
  const upperEdge = edges.getPointAtLength(0).matrixTransform(edges.getScreenCTM()!).y;
  const lowerEdge = edges.getPointAtLength(edges.getTotalLength()).matrixTransform(edges.getScreenCTM()!).y;
  // Independent checkpoints for the bundled run, including reopened files.
  const expected = minute < 10 ? top + minute / 10 * (shadow.top - top)
    : minute < 50 ? shadow.top + (minute - 10) / 40 * shadow.height
    : shadow.bottom + (minute - 50) / 10 * (bottom - shadow.bottom);
  const centre = new DOMPoint(marker.left + marker.width / 2, marker.top + marker.height / 2);
  // Sample the SVG itself so a change to the path alone also fails the test.
  const localY = centre.matrixTransform(transform.inverse()).y;
  let start = 0;
  let end = arc.getTotalLength();
  for (let step = 0; step < 12; step++) {
    const middle = (start + end) / 2;
    if (arc.getPointAtLength(middle).y < localY) start = middle;
    else end = middle;
  }
  const curve = arc.getPointAtLength(end).matrixTransform(transform);
  return {
    height: box.height,
    sceneTop: scene.top - box.top,
    y: centre.y - scene.top,
    timeError: Math.abs(centre.y - expected),
    offset: Math.hypot(centre.x - curve.x, centre.y - curve.y),
    fits: box.left >= 0 && box.right <= innerWidth && figure.scrollWidth <= figure.clientWidth
      && [sun, planet, craft].every(part => part.width > 0 && part.height > 0 && part.left >= scene.left
        && part.right <= scene.right && part.top >= scene.top && part.bottom <= scene.bottom)
      && sun.right < planet.left && centre.x > planet.right && centre.x < shadow.right
      && (craft.left > planet.right || craft.bottom < planet.top || craft.top > planet.bottom),
    entry: centre.y - shadow.top,
    exit: centre.y - shadow.bottom,
    alignment: Math.max(Math.abs(planet.top - shadow.top), Math.abs(planet.bottom - shadow.bottom),
      Math.abs(upperEdge - shadow.top), Math.abs(lowerEdge - shadow.bottom),
      Math.abs(shadow.left - (planet.left + planet.width / 2))),
  };
}

function orbitGeometry(figure: Element) {
  const arc = figure.querySelector<SVGPathElement>(".lab-arc")!;
  const planet = figure.querySelector(".lab-planet circle")!.getBoundingClientRect();
  const centre = new DOMPoint(planet.left + planet.width / 2, planet.top + planet.height / 2);
  const transform = arc.getScreenCTM()!;
  const length = arc.getTotalLength();
  const point = (fraction: number) => arc.getPointAtLength(length * fraction).matrixTransform(transform);
  const distance = (a: DOMPoint, b: DOMPoint) => Math.hypot(a.x - b.x, a.y - b.y);
  const radius = distance(point(0.5), centre);
  const fractions = [0, 0.125, 0.25, 0.375, 0.5];
  const radiusError = Math.max(...fractions.map(fraction => Math.max(
    Math.abs(distance(point(fraction), centre) - radius),
    Math.abs(distance(point(1 - fraction), centre) - radius),
  )));
  const symmetryError = Math.max(...fractions.map(fraction => {
    const upper = point(fraction);
    const lower = point(1 - fraction);
    return Math.hypot(upper.x - lower.x, upper.y + lower.y - 2 * centre.y);
  }));

  const arrow = figure.querySelector<SVGPathElement>(".lab-arc + path")!;
  const arrowTransform = arrow.getScreenCTM()!;
  const firstWing = arrow.getPointAtLength(0).matrixTransform(arrowTransform);
  const secondWing = arrow.getPointAtLength(arrow.getTotalLength()).matrixTransform(arrowTransform);
  const tip = arrow.getPointAtLength(arrow.getTotalLength() / 2).matrixTransform(arrowTransform);
  const arrowX = tip.x - (firstWing.x + secondWing.x) / 2;
  const arrowY = tip.y - (firstWing.y + secondWing.y) / 2;
  const end = point(1);
  // A tangent is perpendicular to the radius and points down on the right-hand arc.
  const radialComponent = (arrowX * (end.x - centre.x) + arrowY * (end.y - centre.y))
    / (Math.hypot(arrowX, arrowY) * radius);

  const radiusRatio = radius / (planet.width / 2);
  return { radiusRatio, radiusError, symmetryError, tipError: distance(tip, end), radialComponent, arrowY };
}

test.describe("Eclipse replay layout", () => {
  test.use({ hasTouch: true, reducedMotion: "reduce" });

  for (const [width, size, zoom, theme] of [
    [1440, "medium", 100, "day"], [1024, "small", 100, "night"], [768, "large", 100, "day"],
    [1440, "large", 200, "night"], [393, "medium", 100, "night"], [320, "small", 100, "day"],
    [330, "large", 100, "day"], [320, "large", 100, "night"],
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
      const initial = await expectMinute(replay, 60);
      const subtitle = replay.getByText("Idealised schematic, not to scale", { exact: true });
      await expect(subtitle).toBeVisible();
      expect(await replay.ariaSnapshot()).toMatch(/Simulation time[\s\S]*In sunlight[\s\S]*Idealised schematic, not to scale/);
      await expect(replay.getByText("Full shadow", { exact: true })).toBeVisible();
      const note = replay.getByText("Partial shadow (penumbra) is not modelled.", { exact: true });
      await expect(note).toBeVisible();
      expect(await note.evaluate(isRendered)).toBe(true);
      expect(await replay.ariaSnapshot()).toContain("Partial shadow (penumbra) is not modelled.");
      if (width === 768) {
        const scene = await replay.locator(".lab-scene").boundingBox();
        const readings = await replay.locator(".lab-path-readings").boundingBox();
        expect(readings!.x).toBeGreaterThanOrEqual(scene!.x + scene!.width - 1);
      }
      const orbit = await replay.evaluate(orbitGeometry);
      expect(orbit.radiusRatio, "Illustrative orbit radius relative to the planet").toBeCloseTo(2, 1);
      expect(orbit.radiusError, "Constant distance from the planet centre").toBeLessThan(0.5);
      expect(orbit.symmetryError, "Mirror symmetry about the planet centre").toBeLessThan(0.5);
      expect(orbit.tipError, "Arrow tip at the end of the trajectory").toBeLessThan(0.5);
      expect(Math.abs(orbit.radialComponent), "Arrow tangent to the circular arc").toBeLessThan(0.02);
      expect(orbit.arrowY).toBeGreaterThan(0);
      let previousY = -1;
      for (const minute of [0, 9, 10, 11, 30, 42, 49, 50, 51, 60]) {
        await slider.fill(String(minute * 60));
        const bounds = await expectMinute(replay, minute);
        expect(bounds.fits).toBe(true);
        expect(bounds.alignment).toBeLessThan(1);
        expect(bounds.y).toBeGreaterThan(previousY);
        previousY = bounds.y;
        expect(bounds.height).toBeCloseTo(initial.height, 0);
        expect(bounds.sceneTop).toBeCloseTo(initial.sceneTop, 0);
        if (minute === 10) expect(Math.abs(bounds.entry)).toBeLessThan(1);
        else expect(Math.sign(bounds.entry)).toBe(Math.sign(minute - 10));
        if (minute === 50) expect(Math.abs(bounds.exit)).toBeLessThan(1);
        else expect(Math.sign(bounds.exit)).toBe(Math.sign(minute - 50));
        expect(await replay.evaluateAll(wordsSplitAcrossLines)).toEqual([]);
      }
      const text = replay.locator("h4, strong, .lab-replay-subtitle, .lab-path-row > span, .lab-shadow-note");
      for (const ratio of await text.evaluateAll(visibleTextContrast)) expect(ratio).toBeGreaterThanOrEqual(4.5);
      const { paints } = await replay.evaluate(plotPaintContrast, {
        surface: ".lab-scene", backdrops: { sunlight: [], shadow: [".lab-shadow"] },
        strokes: [".lab-spacecraft", ".lab-arc", ".lab-shadow-edges", ".lab-planet circle:last-child", ".lab-replay-sun"],
      });
      for (const paint of paints) {
        expect(paint.ratios.sunlight).toBeGreaterThanOrEqual(3);
        expect(paint.ratios.shadow).toBeGreaterThanOrEqual(3);
      }
    });
  }

  test("keeps the spacecraft in view when tapping the Illumination track", async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 740 });
    const { lab, replay, slider, run } = await openLab(page);
    await page.getByRole("combobox", { name: "Text size" }).selectOption("large");
    await run.tap();
    await expect(lab.getByRole("link", { name: "Verification PASS" })).toBeVisible();
    await lab.getByLabel("Fault profile").selectOption("stale_telemetry");
    await run.tap();
    await expect(lab.getByLabel("Compare with baseline")).toBeChecked();
    await slider.fill("540");
    await replay.evaluate(node => node.scrollIntoView({ block: "start" }));
    const scene = replay.locator(".lab-scene");
    const craft = replay.locator(".lab-spacecraft");
    expect((await expectMinute(replay, 9)).fits).toBe(true);
    const track = lab.locator(".lab-state-row").filter({ hasText: "Illumination" }).locator(".lab-state-track");
    await expect(scene).toBeInViewport({ ratio: 1 });
    // The intersection ratio detects clipping of the group, with room for
    // Chromium's rounding on transformed SVG.
    await expect(craft).toBeInViewport({ ratio: 0.99 });
    await expect(track).toBeInViewport({ ratio: 1 });
    const scroll = await page.evaluate(() => window.scrollY);

    await track.tap();
    await expect(slider).toHaveValue("1800");
    expect((await expectMinute(replay, 30)).fits).toBe(true);
    await expect(scene).toBeInViewport({ ratio: 1 });
    await expect(craft).toBeInViewport({ ratio: 0.99 });
    expect(await page.evaluate(() => window.scrollY)).toBe(scroll);
  });

  test("distinguishes the spacecraft and phase boundaries in forced colours", async ({ page }) => {
    const { lab, replay, slider, run } = await openLab(page);
    await page.setViewportSize({ width: 320, height: 900 });
    await run.tap();
    await expectMinute(replay, 60);
    await lab.getByRole("button", { name: "Previous sample" }).tap();
    await expectMinute(replay, 59);
    await page.emulateMedia({ forcedColors: "active" });
    await expect(replay.locator(".lab-shadow-edges")).not.toHaveCSS("stroke-dasharray", "none");
    await expect(replay.locator(".lab-replay-sun circle")).toBeVisible();
    await expect(replay.locator(".lab-planet > path")).toBeVisible();
    await expect(replay.locator(".lab-shadow")).toBeVisible();
    await expect(replay).toContainText("In sunlight");
    if (await page.evaluate(() => matchMedia("(forced-colors: active)").matches)) {
      for (const colorScheme of ["dark", "light"] as const) {
        await page.emulateMedia({ forcedColors: "active", colorScheme });
        const scene = replay.locator(".lab-scene");
        const { backgroundColor, color } = await scene.evaluate(node => {
          const style = getComputedStyle(node);
          return { backgroundColor: style.backgroundColor, color: style.color };
        });
        const [lit, shaded] = colorScheme === "dark" ? [color, backgroundColor] : [backgroundColor, color];
        await expect(scene.locator(".lab-replay-sun circle")).toHaveCSS("fill", lit);
        await expect(scene.locator(".lab-planet circle:first-child")).toHaveCSS("fill", lit);
        await expect(scene.locator(".lab-planet > path")).toHaveCSS("fill", shaded);
        for (const minute of [9, 10, 30, 49, 50, 51]) {
          await slider.fill(String(minute * 60));
          await expectMinute(replay, minute);
        }
        const { paints } = await replay.evaluate(plotPaintContrast, {
          surface: ".lab-scene",
          backdrops: { body: [".lab-spacecraft rect"], shadow: [".lab-shadow"], sunlight: [] },
          strokes: [".lab-spacecraft circle", ".lab-shadow-edges", ".lab-arc", ".lab-replay-sun"],
        });
        for (const paint of paints) {
          expect(paint.ratios.body).toBeGreaterThanOrEqual(3);
          expect(paint.ratios.sunlight).toBeGreaterThanOrEqual(3);
          expect(paint.ratios.shadow).toBeGreaterThanOrEqual(3);
        }
        const { paints: sides } = await replay.evaluate(plotPaintContrast, {
          surface: ".lab-scene", backdrops: { lit: [".lab-planet circle"] },
          strokes: [], fills: [".lab-planet > path"],
        });
        expect(sides[0].ratios.lit).toBeGreaterThanOrEqual(3);
      }
    }
  });
});
