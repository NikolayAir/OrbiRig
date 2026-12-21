import { expect, test, type Locator, type Page } from "@playwright/test";

import { visibleTextContrast } from "./contrast-support";
import { wordsSplitAcrossLines } from "./text-layout-support";

const GUIDE_TITLE = "Model assumptions and limitations";

async function openLab(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: "Show Simulation Lab" }).click();
  const lab = page.getByRole("region", { name: "Simulation Lab" });
  await lab.getByRole("button", { name: "Run simulation" }).click();
  await expect(lab.getByRole("link", { name: "Verification PASS" })).toBeVisible();
  return lab;
}

async function expectReadableGuide(guide: Locator) {
  const content = guide.locator(".workflow-help-content");
  const panel = guide.getByRole("tabpanel");
  const text = guide.getByRole("heading").or(guide.getByRole("tab")).or(panel.locator("p"));
  expect(await text.evaluateAll(wordsSplitAcrossLines)).toEqual([]);
  expect(await content.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
  expect(await guide.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
  for (const ratio of await text.evaluateAll(visibleTextContrast)) {
    expect(ratio).toBeGreaterThanOrEqual(4.5);
  }
  // Text ranges expose horizontal or vertical clipping inside individual paragraphs.
  const overflowing = await panel.locator("h3, p").evaluateAll(elements => elements.filter(element => {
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
    await expect(guide.getByRole("tabpanel")).toContainText("from 60 W to 0 W");
    await page.keyboard.press("Tab");
    const eclipses = guide.getByRole("tab", { name: "Eclipses" });
    await expect(eclipses).toBeFocused();
    await eclipses.press("ArrowRight");
    const power = guide.getByRole("tab", { name: "Power & energy", selected: true });
    await expect(power).toBeFocused();
    await expect(guide.getByRole("tabpanel")).toContainText("Stored energy stays unchanged at full capacity");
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
