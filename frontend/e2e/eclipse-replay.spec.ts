import { readFile } from "node:fs/promises";

import { expect, test, type Locator, type Page } from "@playwright/test";

import { chooseTheme } from "./appearance-support";
import { plotPaintContrast, visibleTextContrast } from "./contrast-support";
import { wordsSplitAcrossLines } from "./text-layout-support";

async function openLab(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: "Show Simulation Lab" }).click();
  const lab = page.getByRole("region", { name: "Simulation Lab" });
  await lab.getByRole("combobox", { name: "Scenario", exact: true }).selectOption("eps_eclipse");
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
  const inEclipse = minute >= 10 && minute < 50;
  const phase = inEclipse ? "In eclipse" : "In sunlight";
  await expect(replay.locator(".lab-solar-disc")).toContainText(inEclipse ? "0 W of 60 W (0%)" : "60 W of 60 W (100%)");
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

async function spacecraftCentre(replay: Locator) {
  return replay.locator(".lab-spacecraft circle").evaluate(element => {
    const rect = element.getBoundingClientRect();
    return { x: Math.round(rect.left + rect.width / 2), y: Math.round(rect.top + rect.height / 2) };
  });
}

async function centreScene(replay: Locator) {
  await replay.locator(".lab-scene").evaluate(node => node.scrollIntoView({ block: "center", behavior: "instant" }));
}

test("selects the same times on the arc and slider at both shadow crossings", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const { replay, run, slider } = await openLab(page);
  await run.click();
  // Minute 32 lies in the first gap below the central dash.
  for (const minute of [0, 9, 10, 11, 32, 49, 50, 51, 60]) {
    await slider.fill(String(minute * 60));
    await centreScene(replay);
    const point = await spacecraftCentre(replay);
    // Move the symbol away so the click hits the arc at the saved point.
    // The arc must select the same time as the slider.
    await slider.fill(minute < 30 ? "3600" : "0");
    await centreScene(replay);
    await page.mouse.click(point.x, point.y);
    await expect(slider).toHaveValue(String(minute * 60));
    await expectMinute(replay, minute);
  }
});

async function expectReplayMidpoint(lab: Locator, replay: Locator, slider: Locator) {
  await expect(slider).toHaveValue("1800");
  await expectMinute(replay, 30);
  await expect(lab.locator(".lab-state-cursor").first()).toHaveAttribute("style", /left: 50%/);
  const cursors = lab.locator(".lab-cursor-line");
  await expect(cursors).toHaveCount(2);
  for (const cursor of await cursors.all()) {
    const fraction = await cursor.evaluate(line =>
      Number(line.getAttribute("x1")) / (line as SVGLineElement).ownerSVGElement!.viewBox.baseVal.width);
    expect(fraction).toBeCloseTo(0.5);
  }
  await expect(lab.locator(".lab-telemetry-table tr[aria-current]")).toContainText("30:00");
}

test("drags either solar panel while comparing runs and pauses playback", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const { lab, replay, run, slider } = await openLab(page);
  await run.click();
  await expectMinute(replay, 60);
  await lab.getByLabel("Fault profile").selectOption("payload_stuck_on");
  await run.click();
  const check = lab.getByRole("button", { name: /PWR-004.*FAIL/ });
  await check.click();
  await expectMinute(replay, 40);
  await centreScene(replay);
  // Start the drag between replay ticks, then advance past the next tick.
  await page.clock.install({ time: 0 });
  await page.clock.pauseAt(10_000);
  const play = lab.getByRole("button", { name: "Play replay" });
  for (const side of [-1, 1]) {
    await play.evaluate(button => (button as HTMLButtonElement).click());
    const centre = await spacecraftCentre(replay);
    const scene = (await replay.locator(".lab-scene").boundingBox())!;
    const scale = scene.width / 360;
    const x = Math.round(centre.x + side * 16 * scale);
    // Grab below the centre. Seeking straight to this height would move time.
    await page.mouse.move(x, centre.y + 3);
    await page.mouse.down();
    await page.clock.fastForward(500);
    await expect(slider).toHaveValue("2400");
    await expect(play).toBeVisible();
    await page.mouse.move(x, scene.y - 20);
    await expect(slider).toHaveValue("0");
    await page.mouse.move(x, scene.y + scene.height + 20);
    await expect(slider).toHaveValue("3600");
    // The shadow spans 96 SVG units over 40 minutes. Move up 24 units
    // from the grab point to go back ten minutes, from 40:00 to 30:00.
    await page.mouse.move(x, centre.y + 3 - Math.round(24 * scale));
    await expectReplayMidpoint(lab, replay, slider);
    await expect(check).toHaveAttribute("aria-pressed", "true");
    await expect(lab.getByLabel("Compare with baseline")).toBeChecked();
    await expect(replay.locator(".lab-spacecraft")).toHaveCount(1);
    await page.mouse.move(x, scene.y + scene.height + 20);
    await page.mouse.up();
    await page.mouse.move(centre.x, centre.y);
    await expectMinute(replay, 60);
    await page.mouse.click(centre.x, centre.y);
    await expectMinute(replay, 40);
    await expect(replay).toContainText("Payload On (12 W)");
  }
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
      await expect(replay.getByText("Drag the spacecraft or tap the arc.")).toBeVisible();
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
      const text = replay.locator("h4, strong, .lab-replay-subtitle, .lab-path-row > span, .lab-replay-notes p");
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

  for (const offset of [-12, 12]) {
    test(`selects 30:00 with a tap offset by ${offset} px from the arc`, async ({ page }) => {
      await page.setViewportSize({ width: 320, height: 740 });
      const { lab, replay, slider, run } = await openLab(page);
      await run.tap();
      await expectMinute(replay, 60);
      await centreScene(replay);

      // The midpoint marks 30:00 in the bundled run. Apply the offset
      // after scaling so the tap stays 12 CSS pixels from the visible arc.
      const point = await replay.locator(".lab-arc").evaluate((arc: SVGPathElement) => {
        const middle = arc.getPointAtLength(arc.getTotalLength() / 2);
        const { x, y } = middle.matrixTransform(arc.getScreenCTM()!);
        return { x, y };
      });
      // A minute spans fewer than two pixels here. Choose the closest
      // pixel before a browser can truncate the tap to the previous minute.
      await page.touchscreen.tap(point.x + offset, Math.round(point.y));
      await expectReplayMidpoint(lab, replay, slider);
    });
  }

  test("taps the arc to pause replay and inspect repeated measurements in saved runs", async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 740 });
    const { lab, replay, slider, run } = await openLab(page);
    await lab.getByLabel("Fault profile").selectOption("stale_telemetry");
    await run.tap();
    await expectMinute(replay, 60);
    const download = page.waitForEvent("download");
    await lab.getByRole("button", { name: "Export evidence" }).click();
    const file = lab.getByLabel("Run evidence file");
    await file.setInputFiles(await (await download).path());
    await expect(lab.getByRole("heading", { name: "Reopened run" })).toBeVisible();

    for (const version of [2, 1]) {
      if (version === 1) {
        const buffer = await readFile(new URL("../../tests/fixtures/eps-v1/gap-60s.json", import.meta.url));
        await file.setInputFiles({ name: "gap-60s.json", mimeType: "application/json", buffer });
      }
      await expect(lab.getByLabel("Displayed run")).toContainText(`Requirements v${version}`);
      await expect(replay.getByText("Prescribed solar power")).toBeVisible();
      const minute = version === 1 ? 1 : 42;
      await slider.fill(String(minute * 60));
      await centreScene(replay);
      // The stale summary can shift the centred scene by a fraction of a
      // pixel. Save the marker in SVG coordinates until the tap.
      const scene = replay.locator(".lab-scene");
      const target = await scene.evaluate((svg: SVGSVGElement) => {
        const marker = svg.querySelector<SVGCircleElement>(".lab-spacecraft circle")!;
        const centre = new DOMPoint().matrixTransform(marker.getScreenCTM()!);
        const { x, y } = centre.matrixTransform(svg.getScreenCTM()!.inverse());
        return { x, y };
      });
      await slider.fill("1800");
      await centreScene(replay);
      const top = (await scene.boundingBox())!.y;
      const play = lab.getByRole("button", { name: "Play replay" });
      await play.evaluate(button => (button as HTMLButtonElement).click());
      await expect(lab.getByRole("button", { name: "Pause replay" })).toBeVisible();
      const point = await scene.evaluate((svg: SVGSVGElement, target) => {
        const { x, y } = DOMPoint.fromPoint(target).matrixTransform(svg.getScreenCTM()!);
        return { x: Math.round(x), y: Math.round(y) };
      }, target);
      await page.touchscreen.tap(point.x, point.y);
      await expect(play).toBeVisible();
      await expect(slider).toHaveValue(String(minute * 60));
      await expectMinute(replay, minute);
      if (version === 1) await expectStaleReading(replay, "00:00", 60, "Within age limit");
      else await expectStaleReading(replay, "40:00", 120, "Over age limit");
      // The summary above the scene can grow when the reading is stale.
      expect(Math.abs((await scene.boundingBox())!.y - top)).toBeLessThan(1);
      await expect(replay.locator(".lab-spacecraft")).toBeInViewport({ ratio: 0.99 });
    }
  });

  test("drags by touch across stale readings and scrolls outside the arc", async ({ page, browserName }) => {
    test.skip(browserName !== "chromium", "Continuous touch input uses the Chromium DevTools Protocol.");
    await page.setViewportSize({ width: 360, height: 740 });
    const { lab, replay, slider, run } = await openLab(page);
    await run.tap();
    await expectMinute(replay, 60);
    await lab.getByLabel("Fault profile").selectOption("stale_telemetry");
    await run.tap();
    await expect(lab.getByLabel("Compare with baseline")).toBeChecked();
    await slider.fill("1800");
    await centreScene(replay);
    const scene = replay.locator(".lab-scene");
    const box = (await scene.boundingBox())!;
    const centre = await spacecraftCentre(replay);
    const session = await page.context().newCDPSession(page);
    function touch(type: "touchStart" | "touchMove", x: number, y: number) {
      return session.send("Input.dispatchTouchEvent", { type, touchPoints: [{ x, y }] });
    }

    // A tap alone misses browsers taking over the drag to scroll the page.
    await touch("touchStart", centre.x, centre.y);
    const shadow = (await replay.locator(".lab-shadow").boundingBox())!;
    for (const minute of [10, 40, 42, 50, 30]) {
      await touch("touchMove", centre.x, centre.y + (minute - 30) * shadow.height / 40);
      await expect(slider).toHaveValue(String(minute * 60));
      expect(Math.abs((await scene.boundingBox())!.y - box.y)).toBeLessThan(1);
    }
    await session.send("Input.dispatchTouchEvent", { type: "touchCancel", touchPoints: [] });
    await touch("touchStart", centre.x, centre.y);
    await touch("touchMove", centre.x, box.y - 20);
    await expect(slider).toHaveValue("0");
    await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });

    const scroll = await page.evaluate(() => window.scrollY);
    const planetX = box.x + box.width / 2;
    await touch("touchStart", planetX, centre.y);
    for (const distance of [15, 30, 50, 80]) await touch("touchMove", planetX, centre.y - distance);
    await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(scroll);
    await expect(slider).toHaveValue("0");
  });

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

    // Selecting a requirement adds Supporting records to the legend.
    // Check that the first track stays in reach below the stale reading.
    await lab.getByRole("button", { name: /PWR-003.*FAIL/ }).tap();
    await expect(slider).toHaveValue("2520");
    await expect(lab.locator(".lab-timeline-key")).toContainText("Supporting records");
    await replay.evaluate(node => node.scrollIntoView({ block: "start" }));
    await expect(track).toBeInViewport({ ratio: 1 });
    await expect(craft).toBeInViewport({ ratio: 0.99 });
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

test("follows the partial-shadow schedule and keeps observations tied to their report times", async ({ page }) => {
  const { lab, replay, slider, run } = await openLab(page);
  const scenario = lab.getByRole("combobox", { name: "Scenario", exact: true });
  const fault = lab.getByRole("combobox", { name: "Fault profile" });
  const phase = replay.locator(".lab-replay-phase");
  const readings = lab.locator(".lab-metrics");
  const disc = replay.locator(".lab-solar-disc");
  const compare = lab.getByRole("checkbox", { name: "Compare with baseline" });

  await expect(scenario).toHaveValue("eps_eclipse");
  await run.click();
  await expect(readings).toContainText("132,000 J");
  await scenario.selectOption("eps_eclipse_partial_shadow");
  await expect(run).toBeEnabled();
  await run.click();
  await expect(readings).toContainText("139,200 J");
  await expect(replay).toContainText("No next interval");
  await expect(lab.getByLabel("Displayed run")).toContainText("Requirements v3");
  await expect(lab.getByRole("link", { name: "Verification PASS" })).toBeVisible();

  await expect(disc).toContainText("60 W of 60 W (100%)");
  await slider.fill("0");
  await expect(disc).toContainText("60 W of 60 W (100%)");
  await slider.fill("540");
  for (const [minute, label, watts, share] of [
    [10, "Partial shadow", 50, "about 83%"], [11, "Partial shadow", 30, "50%"],
    [12, "Partial shadow", 10, "about 17%"], [13, "Full shadow", 0, "0%"],
    [47, "Partial shadow", 10, "about 17%"], [48, "Partial shadow", 30, "50%"],
    [49, "Partial shadow", 50, "about 83%"], [50, "Sunlight", 60, "100%"],
  ] as const) {
    if (minute === 47) await slider.fill("2760");
    await slider.press("ArrowRight");
    await expect(slider).toBeFocused();
    await expect(phase).toHaveText(label);
    await expect(slider).toHaveAccessibleDescription(label);
    await expect(replay).toContainText(`Solar ${watts} W`);
    await expect(disc).toContainText(`${watts} W of 60 W (${share})`);
    await expect(lab.locator('tr[aria-current="true"] th')).toHaveText(`${minute}:00`);
    const cursor = lab.locator(".lab-state-cursor").first();
    const plotCursor = lab.locator(".lab-cursor-line").first();
    expect(await cursor.evaluate(node => parseFloat((node as HTMLElement).style.left))).toBeCloseTo(minute / 60 * 100, 2);
    expect(Number(await plotCursor.getAttribute("x1"))).toBeCloseTo(minute * 10, 4);
  }

  await lab.getByRole("button", { name: "SAFE observed at 43:00" }).click();
  await expect(readings).toContainText("108,000 J");
  await expect(replay).toContainText("Payload Off");
  await slider.press("ArrowLeft");
  await expect(replay).toContainText("NOMINAL");
  await fault.selectOption("payload_stuck_on");
  await run.click();
  await expect(readings).toContainText("126,960 J");
  await expect(compare).toBeChecked();
  await lab.getByRole("button", { name: /PWR-004.*FAIL/ }).click();
  await expect(slider).toHaveValue("2580");
  await expect(replay).toContainText("Payload On (12 W)");
  await expect(disc).toContainText("0 W of 60 W (0%)");
  await fault.selectOption("stale_telemetry");
  await run.click();
  await expect(lab.getByRole("button", { name: /PWR-003.*FAIL/ })).toBeVisible();
  await slider.fill("2700");
  await expect(phase).toHaveText("Full shadow");
  await expectStaleReading(replay, "43:00", 120, "Over age limit");
  await expect(replay).toContainText("No fresh state");
  await expect(readings).toContainText("difference unavailable");
  await expect(readings).not.toContainText("Δ");
  await slider.fill("2820");
  await expect(phase).toHaveText("Partial shadow");
  await expect(replay).toContainText("Solar 10 W");
  await expect(readings).not.toContainText("difference unavailable");
});

// Find the crossing on the rendered arc independently of the replay's
// time mapping. A sloping edge's bounding box cannot locate this point.
function arcCrossing(edge: SVGLineElement) {
  const arc = edge.ownerSVGElement!.querySelector<SVGPathElement>(".lab-arc")!;
  const transform = edge.getScreenCTM()!;
  const start = edge.getPointAtLength(0).matrixTransform(transform);
  const end = edge.getPointAtLength(edge.getTotalLength()).matrixTransform(transform);
  const slope = (end.y - start.y) / (end.x - start.x);
  const arcTransform = arc.getScreenCTM()!;
  // The arc runs downwards and crosses each boundary once.
  let low = 0;
  let high = arc.getTotalLength();
  while (high - low > 0.01) {
    const middle = (low + high) / 2;
    const point = arc.getPointAtLength(middle).matrixTransform(arcTransform);
    if (point.y < start.y + slope * (point.x - start.x)) low = middle;
    else high = middle;
  }
  const { x, y } = arc.getPointAtLength(low).matrixTransform(arcTransform);
  return { x, y, slope };
}

test.describe("Partial-shadow navigation", () => {
  test.use({ hasTouch: true, reducedMotion: "reduce" });

  test("keeps all four crossings distinct and selectable on a narrow screen", async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 900 });
    const { lab, replay, slider, run } = await openLab(page);
    await lab.getByRole("combobox", { name: "Scenario", exact: true }).selectOption("eps_eclipse_partial_shadow");
    await run.tap();
    await expect(replay.locator(".lab-shadow-times")).toHaveText(
      /Partial shadow\s*10:00–13:00\s*Full shadow\s*13:00–47:00\s*Partial shadow\s*47:00–50:00/,
    );
    const bands = replay.locator(".lab-partial-band");
    const outer = replay.locator(".lab-shadow-edges");
    const inner = replay.locator(".lab-umbra-edge");
    for (const [minute, edge, direction, phase] of [
      [10, outer.first(), -1, "Partial shadow"], [13, inner.first(), 1, "Full shadow"],
      [47, inner.last(), -1, "Partial shadow"], [50, outer.last(), 1, "Sunlight"],
    ] as const) {
      await slider.fill(String(minute * 60));
      await centreScene(replay);
      const point = await spacecraftCentre(replay);
      const crossing = await edge.evaluate(arcCrossing);
      expect(Math.sign(crossing.slope)).toBe(direction);
      expect(Math.abs(point.x - crossing.x)).toBeLessThan(1);
      expect(Math.abs(point.y - crossing.y)).toBeLessThan(1);
      await slider.fill("1800");
      await centreScene(replay);
      // A minute of sunlight spans about 1.2 CSS pixels here. Round
      // towards the wider partial steps so subpixel touch offsets cannot
      // turn a tap on the boundary into the next or previous minute.
      const tapY = direction < 0 ? Math.ceil(crossing.y) : Math.floor(crossing.y);
      await page.touchscreen.tap(Math.round(crossing.x), tapY);
      await expect(slider).toHaveValue(String(minute * 60));
      await expect(replay.locator(".lab-replay-phase")).toHaveText(phase);
      if (minute === 10 || minute === 50) {
        const before = minute === 10;
        await slider.press(before ? "ArrowLeft" : "ArrowRight");
        await expect(slider).toHaveValue(before ? "540" : "3060");
        await expect(replay.locator(".lab-replay-phase")).toHaveText("Sunlight");
        await expect(replay).toContainText("Solar 60 W");
      }
    }

    await page.getByRole("combobox", { name: "Text size" }).selectOption("large");
    await page.setViewportSize({ width: 320, height: 900 });
    await page.locator("html").evaluate(root => { root.style.fontSize = "calc(200% * var(--text-scale))"; });
    await slider.fill("660");
    for (const theme of ["day", "night", "forced"] as const) {
      if (theme === "forced") await page.emulateMedia({ forcedColors: "active" });
      else await chooseTheme(page, theme);
      const label = replay.locator(".lab-replay-phase");
      await expect(label).toHaveText("Partial shadow");
      expect(await label.evaluate(isRendered)).toBe(true);
      await expect(replay).toContainText("Solar 30 W");
      await expect(bands).toHaveCount(2);
      await expect(lab.locator(".lab-plot .lab-partial-band")).toHaveCount(4);
      const track = lab.locator('.lab-state-segment[data-state="partial"]');
      await expect(track).toHaveCount(2);
      await expect(track.first()).not.toHaveCSS("background-image", "none");
      for (const band of await bands.all()) {
        await expect(band).toHaveCSS("fill", /url\(/);
        expect(await band.evaluate(isRendered)).toBe(true);
      }
      expect(await replay.locator(".lab-replay-phase, .lab-shadow-times").evaluateAll(wordsSplitAcrossLines)).toEqual([]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.offsetWidth)).toBe(0);
    }
  });
});
