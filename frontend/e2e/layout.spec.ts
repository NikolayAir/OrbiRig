import { readFileSync } from "node:fs";

import { expect, test, type Locator } from "@playwright/test";

import { chooseTheme, themeControl } from "./appearance-support";
import { chooseExample } from "./example-support";
import { visualViewportBounds } from "./text-layout-support";

const observation = readFileSync(new URL("./fixtures/mixed-results.json", import.meta.url), "utf8");
const sequence = readFileSync(new URL("./fixtures/discontinuous-sequence.json", import.meta.url), "utf8");
const firstTwoColumnWidth = 506;
const firstTwoColumnWidthWithDoubledText = 1074;

async function expectFiveVisibleEditorLines(editor: Locator) {
  const visibleLines = await editor.evaluate(element => {
    const style = getComputedStyle(element);
    return (element.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom)) / parseFloat(style.lineHeight);
  });
  expect(visibleLines).toBeGreaterThan(4.8);
  expect(visibleLines).toBeLessThan(5.2);
}

test.describe("zoomed workflow selection", () => {
  test.skip(({ browserName }) => browserName !== "chromium", "Pinch zoom uses Chromium's DevTools Protocol.");
  test.use({ viewport: { width: 1440, height: 820 }, isMobile: true, hasTouch: true });

  test("keeps the shortcut visible when the new workflow fits the layout viewport", async ({ page, context }) => {
    await page.goto("/");
    const choice = page.getByRole("button", { name: "Show Telemetry investigation" });
    await choice.focus();
    await choice.evaluate(el => el.scrollIntoView({ block: "end" }));
    const session = await context.newCDPSession(page);
    await session.send("Emulation.setPageScaleFactor", { pageScaleFactor: 2 });
    await page.mouse.move(90, 200);
    await page.mouse.wheel(1400, 0);
    await expect.poll(() => page.evaluate(() => window.visualViewport!.pageLeft)).toBeGreaterThan(690);
    const left = await choice.evaluate(el => {
      const view = window.visualViewport!;
      window.scrollBy({ top: el.getBoundingClientRect().bottom - view.offsetTop - view.height + 20, behavior: "instant" });
      return view.pageLeft;
    });
    await page.keyboard.press("Enter");
    await expect(choice).toBeFocused();
    const jump = page.getByRole("button", { name: "Go to controls" });
    for (const control of [choice, jump]) {
      const { pageLeft, ...gaps } = await control.evaluate(visualViewportBounds);
      expect(pageLeft).toBe(left);
      expect(Math.min(...Object.values(gaps))).toBeGreaterThanOrEqual(0);
    }
  });
});

test("keeps the selected workflow and its first action in reach", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  const workflows = [
    ["Simulation Lab", '#simulation-workflow select[name="scenario_id"]'],
    ["Telemetry investigation", "#telemetry-workflow .mars-open-controls > button"],
    ["Inspect evidence", "#inspection-workflow .workflow-input-actions > button"],
    ["Verify observation", "#verification-workflow .workflow-input-actions > button"],
  ] as const;
  for (const [width, height] of [[1440, 820], [768, 1024], [393, 640], [320, 640], [320, 480], [320, 400]]) {
    await page.setViewportSize({ width, height });
    if (width === 320) {
      await page.getByRole("combobox", { name: "Text size" }).selectOption("large");
      await page.addStyleTag({ content: ":root { font-size: calc(200% * var(--text-scale)); }" });
    }
    for (const [name, selector] of workflows) {
      await test.step(name + " at " + width + " × " + height, async () => {
        const choice = page.getByRole("button", { name: "Show " + name });
        await choice.focus();
        await choice.evaluate(el => el.scrollIntoView({ block: "end" }));
        await choice.press("Enter");
        await expect(choice).toBeFocused();
        await expect(choice).toBeInViewport({ ratio: 1 });
        const action = page.locator(selector);
        if (name === "Simulation Lab") await expect(action).toHaveAccessibleName("Scenario");
        const jump = page.getByRole("button", { name: "Go to controls" });
        if (width === 320 && await jump.count()) {
          await expect(jump).toBeInViewport({ ratio: 1 });
          await jump.press("Enter");
          await expect(action).toBeFocused();
        } else {
          await expect(jump).toHaveCount(0);
        }
        await expect(action).toBeInViewport({ ratio: 1 });
        const heading = page.getByRole("heading", {
          name: name === "Telemetry investigation" ? "Mars Express" : name, level: 2, exact: true,
        });
        const title = await heading.evaluate(node => node.getBoundingClientRect());
        const button = await action.evaluate(node => node.getBoundingClientRect());
        const extent = Math.max(title.bottom, button.bottom) - Math.min(title.top, button.top);
        if (extent <= height - 8) await expect(heading).toBeInViewport({ ratio: 1 });
        expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.offsetWidth)).toBe(0);
      });
    }
  }
});

// Opening a customisable select moves focus to its selected option inside the control.
async function expectFocusWithin(control: Locator) {
  await expect.poll(() => control.evaluate(element => element.contains(document.activeElement))).toBe(true);
}

async function expectWithinWidth(elements: Locator, width: number) {
  for (const element of await elements.all()) {
    const bounds = await element.boundingBox();
    expect(bounds).not.toBeNull();
    expect(bounds!.x).toBeGreaterThanOrEqual(0);
    expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(width);
  }
}

async function recordNextClick(input: Locator) {
  return input.evaluateHandle(element => {
    const hits: boolean[] = [];
    document.addEventListener("click", event => hits.push(event.target === element), { capture: true, once: true });
    return hits;
  });
}

function wordsSplitAcrossLines(elements: Element[]) {
  return elements.flatMap(element => {
    const text = element.firstChild!;
    const range = document.createRange();
    return Array.from(text.textContent!.matchAll(/\S+/g)).filter(word => {
      range.setStart(text, word.index);
      range.setEnd(text, word.index + word[0].length);
      return range.getClientRects().length > 1;
    }).map(word => word[0]);
  });
}

test("the compact check flow wraps cleanly with doubled text at 320px", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await page.goto("/");
  await page.addStyleTag({ content: ':root { font-family: Verdana, sans-serif; font-size: 200%; }' });

  const flow = page.getByRole("list", { name: "How a check works" });
  const steps = flow.getByRole("listitem");
  const labels = steps.locator("strong");
  await expect(steps).toHaveCount(4);
  await expect(labels).toHaveText(["Expected", "Observation", "Checks", "Outcome"]);
  await expect(labels.first()).toHaveCSS("font-size", "28px");
  expect(await labels.evaluateAll(wordsSplitAcrossLines)).toEqual([]);
  await expectWithinWidth(steps, 320);

  const { rows, contentWidth, scrollWidth } = await flow.evaluate(list => ({
    rows: new Set(Array.from(list.children, step => step.getBoundingClientRect().top)).size,
    contentWidth: list.clientWidth,
    scrollWidth: list.scrollWidth,
  }));
  expect(rows).toBeGreaterThan(1);
  expect(scrollWidth).toBe(contentWidth);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.offsetWidth)).toBe(0);
});

test("tablet and wide layouts enlarge card text and keep both forms compact", async ({ page }) => {
  await page.setViewportSize({ width: 768, height: 1024 });
  await page.goto("/");
  const textSize = page.getByRole("combobox", { name: "Text size" });
  const description = page.getByRole("list", { name: "How a check works" }).locator("li > .check-flow-description").first();
  const descriptionSize = () => description.evaluate(element => parseFloat(getComputedStyle(element).fontSize));

  for (const [workflow, field] of [
    ["Verify observation", "Observation evidence JSON"],
    ["Inspect evidence", "Evidence JSON"],
  ]) {
    await page.getByRole("button", { name: "Show " + workflow }).click();
    await chooseExample(page);
    const panel = page.getByRole("region", { name: workflow, exact: true });
    const editor = panel.getByRole("textbox", { name: field, exact: true });

    async function checkCompactForm(width: number, height: number) {
      await page.setViewportSize({ width, height });
      const layout = await editor.evaluate(element => {
        const bounds = element.getBoundingClientRect();
        const form = element.closest("form")!;
        const fields = form.querySelector("fieldset")!.getBoundingClientRect();
        const scenario = form.querySelector("#verification-scenario")?.getBoundingClientRect();
        const style = getComputedStyle(element);
        const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
        return {
          height: bounds.height,
          minimumInRem: parseFloat(style.minHeight) / rem,
          resize: style.resize,
          besideFields: bounds.left > fields.right,
          horizontalFields: !!scenario && scenario.left > fields.left + 1,
          pageOverflow: document.documentElement.scrollWidth - document.documentElement.offsetWidth,
        };
      });
      expect(layout, `${width} × ${height}`).toMatchObject({
        minimumInRem: workflow === "Inspect evidence" || layout.horizontalFields ? 7 : 11,
        resize: "vertical", besideFields: true, pageOverflow: 0,
      });
      return layout.height;
    }

    for (const size of ["small", "medium", "large"]) {
      await test.step(`${workflow} with ${size} text`, async () => {
        await textSize.selectOption(size);
        await checkCompactForm(768, 1024);
        const compactDescriptionSize = await descriptionSize();
        const shorterEditorHeight = await checkCompactForm(1024, 1024);
        const tallerViewportEditorHeight = await checkCompactForm(1024, 1366);
        expect(tallerViewportEditorHeight).toBeCloseTo(shorterEditorHeight, 0);
        expect(await descriptionSize()).toBeGreaterThan(compactDescriptionSize);

        await checkCompactForm(1280, 900);
        if (workflow === "Verify observation" && size === "medium") {
          await page.evaluate(() => window.scrollTo(0, 0));
          await expect(panel.getByRole("button", { name: workflow, exact: true })).toBeInViewport({ ratio: 1 });
        }
      });
    }
  }
});

for (const { scale, widths } of [
  { scale: 100, widths: [320, 375, 390, 430, firstTwoColumnWidth - 1, firstTwoColumnWidth, 600, 768, 1024, 1280, 1440, 1920] },
  { scale: 200, widths: [320, 375, 390, 430, 600, 768, 820, 1024, firstTwoColumnWidthWithDoubledText - 1, firstTwoColumnWidthWithDoubledText, 1280, 1440, 1920] },
]) for (const width of widths) {
  test(`verification fields stay in order at ${width}px with ${scale}% text`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/");
    const boundary = scale === 100 ? firstTwoColumnWidth : firstTwoColumnWidthWithDoubledText;
    if (width === boundary || width === boundary - 1) {
      // Exercise both sides of the layout boundary even with a reserved gutter.
      const gutter = await page.evaluate(() => innerWidth - document.documentElement.offsetWidth);
      await page.setViewportSize({ width: width + gutter, height: 900 });
    }
    if (scale === 200) {
      const font = width === 320 || width === 820 ? "monospace" : 'Verdana, "DejaVu Sans", sans-serif';
      await page.addStyleTag({ content: `:root { font-size: 200%; font-family: ${font}; }` });
    }
    const panel = page.getByRole("region", { name: "Verify observation", exact: true });
    const { id, time, scenario, metadata, editor, action, heading, examples, pageOverflow, rem, form } = await panel.evaluate(node => {
      const bounds = (selector: string) => node.querySelector(selector)!.getBoundingClientRect().toJSON();
      return {
        id: bounds("#verification-execution-id"),
        time: bounds("#verification-executed-at"),
        scenario: bounds("#verification-scenario"),
        metadata: bounds(".verification-inputs"),
        form: bounds(".verification-form"),
        editor: bounds("#verification-observation-evidence"),
        action: bounds("button[type=submit]"),
        heading: bounds(".workflow-heading h2"),
        examples: bounds(".workflow-input-actions"),
        pageOverflow: document.documentElement.scrollWidth - document.documentElement.offsetWidth,
        rem: parseFloat(getComputedStyle(document.documentElement).fontSize),
      };
    });
    const textElements = page.locator(
      ".check-flow strong, .check-flow-description, #verification-workflow .workflow-heading h2, #verification-workflow .example-picker-trigger > span:first-child",
    );
    expect(pageOverflow).toBe(0);
    expect(await textElements.evaluateAll(wordsSplitAcrossLines)).toEqual([]);
    expect(action.top - editor.bottom).toBeGreaterThan(0);
    expect(action.top - editor.bottom).toBeLessThanOrEqual(1.25 * rem);
    expect(action.left).toBeGreaterThanOrEqual(editor.left);
    expect(action.right).toBeLessThanOrEqual(editor.right + 0.5);

    const twoColumns = editor.top < metadata.bottom;
    // The browser's default monospace size can put 820px on either side of the breakpoint.
    if (width !== 820 || scale !== 200) {
      expect(twoColumns).toBe(await page.evaluate(() => document.documentElement.offsetWidth) >= (scale === 100 ? firstTwoColumnWidth : firstTwoColumnWidthWithDoubledText));
    }
    if (twoColumns) {
      expect(editor.left).toBeGreaterThan(metadata.right);
      if (form.width / rem < 34) {
        expect(editor.width).toBeCloseTo(metadata.width, 0);
      } else {
        expect(editor.width).toBeGreaterThan(metadata.width);
      }
      if (scale === 100 && width >= 768) expect(action.right).toBeCloseTo(editor.right, 0);
      if (scale === 100 && width >= 1280) expect(action.bottom).toBeLessThanOrEqual(900);
    } else {
      expect(editor.left).toBeCloseTo(metadata.left, 0);
      expect(editor.right).toBeCloseTo(metadata.right, 0);
      expect(editor.top).toBeGreaterThan(metadata.bottom);
    }

    expect(time.top).toBeGreaterThan(id.bottom);
    expect(time.left).toBeCloseTo(id.left, 0);
    expect(scenario.top).toBeGreaterThan(time.bottom);
    expect(scenario.left).toBeCloseTo(id.left, 0);
    if (form.width / rem < 71) expect(scenario.left).toBeCloseTo(metadata.left, 0);
    else expect(scenario.left).toBeGreaterThan(metadata.left);
    expect(scenario.right).toBeCloseTo(metadata.right, 0);

    expect(heading.right <= examples.left || heading.bottom <= examples.top).toBe(true);
    expect(examples.width).toBeGreaterThanOrEqual(44);
    expect(examples.height).toBeGreaterThanOrEqual(44);
    if (width >= 768 && scale === 100) expect(examples.top).toBeLessThan(heading.bottom);
  });
}

for (const { scale, widths } of [
  { scale: 100, widths: [320, 390, firstTwoColumnWidth - 1, firstTwoColumnWidth, 768, 1024, 1440] },
  { scale: 200, widths: [320, 390, 768, 1024, firstTwoColumnWidthWithDoubledText - 1, firstTwoColumnWidthWithDoubledText, 1440] },
]) for (const width of widths) {
  test(`workflow input groups share their spacing below the divider at ${width}px with ${scale}% text`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/");
    const boundary = scale === 100 ? firstTwoColumnWidth : firstTwoColumnWidthWithDoubledText;
    if (width === boundary || width === boundary - 1) {
      // Exercise both sides of the layout boundary even with a reserved gutter.
      const gutter = await page.evaluate(() => innerWidth - document.documentElement.offsetWidth);
      await page.setViewportSize({ width: width + gutter, height: 900 });
    }
    if (scale === 200) {
      const font = width === 320 ? "monospace" : 'Verdana, "DejaVu Sans", sans-serif';
      await page.addStyleTag({ content: `:root { font-size: 200%; font-family: ${font}; }` });
    }

    const labelOffsets = (panel: Locator, groupSelector: string, firstLabel: string) =>
      panel.evaluate((node, { groupSelector, firstLabel }) => {
        const heading = node.querySelector(".workflow-heading")!.getBoundingClientRect();
        const firstGroup = node.querySelector(groupSelector)!.getBoundingClientRect();
        const editor = node.querySelector(".evidence-editor-heading")!.getBoundingClientRect();
        const label = node.querySelector(firstLabel)!;
        const field = node.querySelector("#verification-execution-id")?.getBoundingClientRect();
        const labelBox = label.getBoundingClientRect();
        const horizontalLabel = Boolean(field && field.left >= labelBox.right);
        return {
          headingInset: heading.top - node.getBoundingClientRect().top,
          fieldTop: field ? field.top - heading.bottom : undefined,
          horizontalLabel,
          labelCentreOffset: field ? (labelBox.top + labelBox.bottom - field.top - field.bottom) / 2 : 0,
          editor: editor.top - heading.bottom,
          group: firstGroup.top - heading.bottom,
          sideBySide: editor.left >= firstGroup.right,
        };
      }, { groupSelector, firstLabel });

    const verification = await labelOffsets(
      page.getByRole("region", { name: "Verify observation", exact: true }),
      ".verification-inputs", 'label[for="verification-execution-id"]',
    );
    await page.getByRole("button", { name: "Show Inspect evidence" }).click();
    const panel = page.getByRole("region", { name: "Inspect evidence", exact: true });
    await expect(panel.getByRole("group", { name: "Evidence type" })).toBeVisible();
    const inspection = await labelOffsets(panel, ".evidence-type-options", ".evidence-types label");

    expect(inspection.headingInset).toBeCloseTo(verification.headingInset, 0);
    expect(inspection.group).toBeCloseTo(verification.group, 0);
    if (verification.horizontalLabel) {
      expect(Math.abs(verification.labelCentreOffset)).toBeLessThanOrEqual(1);
      expect(inspection.group).toBeCloseTo(verification.fieldTop!, 0);
    }
    const twoColumns = await page.evaluate(() => document.documentElement.offsetWidth) >= (scale === 100 ? firstTwoColumnWidth : firstTwoColumnWidthWithDoubledText);
    for (const layout of [verification, inspection]) {
      expect(layout.sideBySide).toBe(twoColumns);
      if (twoColumns) expect(layout.editor).toBeCloseTo(layout.group, 0);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.offsetWidth)).toBe(0);
  });
}

for (const viewport of [
  { width: 2560, height: 1440 },
  { width: 1440, height: 900 },
  { width: 1366, height: 768 },
  { width: 1280, height: 800 },
  { width: 1200, height: 900 },
  { width: 1199, height: 900 },
  { width: 1024, height: 768 },
  { width: firstTwoColumnWidth, height: 768 },
  { width: 820, height: 1024 },
  { width: 768, height: 1024 },
  { width: 600, height: 900 },
  { width: 390, height: 480 },
  { width: 320, height: 800 },
  { width: 320, height: 480 },
]) {
  test(`forms and evidence results remain readable at ${viewport.width}x${viewport.height}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/");

    if (viewport.width >= 1280) {
      const introduction = page.locator(".header-intro p:not(.field-hint) > span:visible");
      const introductionLines = await introduction.evaluate(element => {
        const range = document.createRange();
        range.selectNodeContents(element);
        return range.getClientRects().length;
      });
      expect(introductionLines).toBe(1);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.offsetWidth)).toBe(0);
    const availableWidth = await page.evaluate(() => document.documentElement.offsetWidth);
    const appBounds = (await page.locator("main").boundingBox())!;
    expect(appBounds.width).toBe(Math.min(await page.evaluate(() => document.documentElement.offsetWidth), 1448));
    const executionId = page.getByLabel("Execution ID", { exact: true });
    const editor = page.getByLabel("Observation evidence JSON", { exact: true });
    const action = page.getByRole("button", { name: "Verify observation", exact: true });
    const editorBounds = (await editor.boundingBox())!;
    const actionBounds = (await action.boundingBox())!;
    if (availableWidth < firstTwoColumnWidth) {
      await expectFiveVisibleEditorLines(editor);
    } else {
      expect(editorBounds.height).toBeGreaterThanOrEqual(viewport.width >= 1280 ? 112 : 176);
    }
    expect(actionBounds.y).toBeGreaterThanOrEqual(editorBounds.y + editorBounds.height);
    for (const name of ["About Execution ID", "About Execution time (UTC)", "About Scenario", "About Observation evidence JSON"]) {
      await page.getByRole("button", { name, exact: true }).focus();
      const tooltip = page.getByRole("tooltip");
      await expect(tooltip).toBeVisible();
      await expectWithinWidth(tooltip, viewport.width);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.offsetWidth)).toBe(0);
      await page.keyboard.press("Escape");
      await expect(tooltip).toBeHidden();
    }

    await page.getByRole("button", { name: "Verify observation", exact: true }).click();
    await expect(executionId).toBeFocused();
    await expect(executionId).toHaveAttribute("aria-invalid", "true");
    await expect(page.getByRole("alert")).toHaveCount(4);
    await expectWithinWidth(page.getByRole("alert"), viewport.width);

    const example = page.getByRole("button", { name: "Load example", exact: true });
    const exampleBounds = (await example.boundingBox())!;
    const inputBounds = (await executionId.boundingBox())!;
    expect(exampleBounds.y + exampleBounds.height).toBeLessThan(inputBounds.y);
    await chooseExample(page);
    await expect(executionId).toHaveValue("example-execution-001");
    await expect(page.getByLabel("Scenario", { exact: true })).toHaveValue("nominal_to_safe_mode");
    expect(await editor.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
    await expect(page.getByRole("alert")).toHaveCount(0);
    await expect(page.getByRole("region", { name: "Verified execution", exact: true })).toHaveCount(0);

    const longId = `review-${"record".repeat(20)}-Δ`;
    await executionId.fill(longId);
    await page.getByLabel("Execution time (UTC)", { exact: true }).fill("2026-08-17T08:00:00Z");
    await page.getByLabel("Scenario", { exact: true }).selectOption("nominal_to_safe_mode");
    await editor.fill(JSON.stringify(JSON.parse(observation)));
    expect(await editor.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
    const controls = page.locator(".verification-form").locator("input, select, textarea, button").filter({ visible: true });
    await expectWithinWidth(controls, viewport.width);
    await page.getByRole("button", { name: "Verify observation", exact: true }).click();

    const result = page.getByRole("region", { name: "Verified execution", exact: true });
    await expect(result.locator(".outcome-badge").filter({ hasText: "Verification outcome: FAIL" })).toBeInViewport();
    const completedForm = (await page.locator(".verification-form").boundingBox())!;
    expect((await result.boundingBox())!.y).toBeGreaterThan(completedForm.y + completedForm.height);
    await expect(result.getByText(longId, { exact: true })).toBeVisible();
    await expect(result.getByText("Verification result", { exact: true })).toBeVisible();
    const postState = result.getByRole("listitem").filter({ has: page.getByText("post_state_matches_requested_mode", { exact: true }) });
    await expect(postState.locator("dt").filter({ hasText: /^Expected$/ }).locator("+ dd")).toHaveText("SAFE");
    await expect(postState.locator("dt").filter({ hasText: /^Actual$/ }).locator("+ dd")).toHaveText("NOMINAL");
    await expect(postState.locator(".outcome-badge").filter({ hasText: "Verification check: FAIL" })).toBeVisible();
    await expect(page.getByRole("alert")).toHaveCount(0);
    await expectWithinWidth(result.locator("dd, code, .outcome-badge"), viewport.width);
    expect(await result.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);

    await page.getByRole("button", { name: "Show Inspect evidence", exact: true }).click();
    const types = (await page.getByRole("group", { name: "Evidence type", exact: true }).boundingBox())!;
    const inspectionEditor = page.getByLabel("Evidence JSON", { exact: true });
    const inspectionEditorBounds = (await inspectionEditor.boundingBox())!;
    const inspectionAction = (await page.getByRole("button", { name: "Inspect evidence", exact: true }).boundingBox())!;
    const cards = page.locator(".evidence-types label");
    await expect(cards).toHaveCount(3);
    const group = (await page.locator(".evidence-type-options").boundingBox())!;
    let previousCardBottom = group.y + 1;
    for (const card of await cards.all()) {
      const bounds = (await card.boundingBox())!;
      expect(bounds.y).toBeCloseTo(previousCardBottom, 0);
      expect(bounds.x).toBeCloseTo(group.x + 1, 0);
      expect(bounds.width).toBeCloseTo(group.width - 2, 0);
      expect(bounds.height).toBeGreaterThanOrEqual(44);
      expect(await card.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
      if (viewport.width >= 1200) expect(bounds.height).toBeLessThanOrEqual(104);
      previousCardBottom = bounds.y + bounds.height;
    }
    if (availableWidth < firstTwoColumnWidth) {
      await expectFiveVisibleEditorLines(inspectionEditor);
    } else {
      expect(inspectionEditorBounds.height).toBeGreaterThanOrEqual(112);
    }
    expect(inspectionAction.y).toBeGreaterThanOrEqual(inspectionEditorBounds.y + inspectionEditorBounds.height);
    if (availableWidth >= firstTwoColumnWidth) {
      expect(inspectionEditorBounds.x).toBeGreaterThan(types.x + types.width);
      expect(inspectionEditorBounds.y).toBeLessThan(types.y + types.height);
      expect(inspectionEditorBounds.width).toBeGreaterThanOrEqual(225);
      expect(inspectionAction.y + inspectionAction.height).toBeGreaterThanOrEqual(previousCardBottom - 1);
      expect(inspectionEditorBounds.width).toBeGreaterThan(types.width);
      expect(inspectionAction.x + inspectionAction.width).toBeCloseTo(inspectionEditorBounds.x + inspectionEditorBounds.width, 0);
      if (viewport.width > 640) expect(inspectionAction.width).toBeLessThan(inspectionEditorBounds.width);
      expect(inspectionAction.y - (inspectionEditorBounds.y + inspectionEditorBounds.height)).toBeCloseTo(8, 0);
      if (viewport.width >= 1280 && viewport.height >= 900) {
        expect(inspectionAction.y + inspectionAction.height).toBeLessThanOrEqual(viewport.height);
      }
    } else {
      expect(inspectionEditorBounds.y).toBeGreaterThan(types.y + types.height);
      expect(inspectionEditorBounds.x).toBeCloseTo(types.x, 0);
      expect(inspectionEditorBounds.width).toBeCloseTo(types.width, 0);
      expect(inspectionAction.x).toBeCloseTo(inspectionEditorBounds.x, 0);
    }
    await page.getByRole("radio", { name: "Verified execution sequence", exact: true }).check();
    await inspectionEditor.fill(sequence);
    expect(await inspectionEditor.evaluate(element => element.scrollHeight > element.clientHeight)).toBe(true);
    expect(await inspectionEditor.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
    await page.getByRole("button", { name: "Inspect evidence", exact: true }).click();
    const inspected = page.getByRole("region", { name: "Verified execution sequence", exact: true });
    await expect(inspected.locator(".outcome-badge").filter({ hasText: "Sequence outcome: FAIL" })).toBeInViewport();
    await expect(inspected.getByText("Valid saved evidence", { exact: true })).toBeVisible();
    const boundary = inspected.getByRole("article", { name: "Continuity check 1", exact: true });
    await expect(boundary.locator(".outcome-badge").filter({ hasText: "Continuity outcome: FAIL" })).toBeVisible();
    await boundary.getByRole("button", { name: /Show details for continuity check 1/ }).click();
    await expect(boundary.getByText("SAFE", { exact: true })).toBeVisible();
    await expect(boundary.getByText("NOMINAL", { exact: true })).toBeVisible();
    await expectWithinWidth(inspected.locator("dd, code, .outcome-badge"), viewport.width);
    expect(await inspected.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.offsetWidth)).toBe(0);
  });
}

for (const viewport of [
  { width: 1440, height: 900 },
  { width: 768, height: 1024 },
  { width: 390, height: 844 },
  { width: 320, height: 800 },
]) {
  test(`inspection selects evidence by keyboard and preserves JSON at ${viewport.width}px`, async ({ page, browserName }) => {
    await page.setViewportSize(viewport);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/");
    await page.getByRole("button", { name: "Show Inspect evidence", exact: true }).click();
    await chooseExample(page);
    const tab = browserName === "webkit" && process.platform === "darwin" ? "Alt+Tab" : "Tab";
    const editor = page.getByLabel("Evidence JSON", { exact: true });
    const observationText = await editor.inputValue();
    const observation = page.getByRole("radio", { name: "Observation", exact: true });
    await expect(observation).toBeChecked();
    await observation.focus();
    for (const [name, description] of [
      ["Verified execution", "One command run with its scenario and check results."],
      ["Verified execution sequence", "Two or more verified records with checks between them."],
    ]) {
      await page.keyboard.press("ArrowDown");
      const radio = page.getByRole("radio", { name, exact: true });
      await expect(radio).toBeChecked();
      await expect(radio).toBeFocused();
      await expect(radio).toHaveAccessibleDescription(description);
      expect(await radio.locator("..").evaluate(element => getComputedStyle(element).outlineStyle)).toBe("solid");
      await expect(editor).toHaveValue(observationText);
    }
    await page.keyboard.press(tab);
    await expect(page.getByRole("button", { name: "About Evidence JSON", exact: true })).toBeFocused();
    await page.keyboard.press(tab);
    await expect(editor).toBeFocused();
    await editor.fill(sequence);
    await page.keyboard.press(tab);
    const action = page.getByRole("button", { name: "Inspect evidence", exact: true });
    await expect(action).toBeFocused();
    await expect(action).toBeInViewport();
    await page.keyboard.press("Enter");
    const result = page.getByRole("region", { name: "Verified execution sequence", exact: true });
    await expect(result.locator(".outcome-badge").filter({ hasText: "Sequence outcome: FAIL" })).toBeInViewport();
    await expect(result.getByRole("heading", { name: "Verified execution sequence", exact: true })).toBeFocused();
    await observation.locator("..").click();
    await expect(observation).toBeChecked();
    await expect(result).toHaveCount(0);
    await expect(editor).toHaveValue(sequence);
  });
}

for (const viewport of [
  { width: 1440, height: 900 },
  { width: 768, height: 1024 },
  { width: 390, height: 844 },
]) {
  test(`verification follows the field order and submits by keyboard at ${viewport.width}px`, async ({ page, browserName }) => {
    await page.setViewportSize(viewport);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/");
    await chooseExample(page);
    await page.getByLabel("Execution ID", { exact: true }).focus();
    const tab = browserName === "webkit" && process.platform === "darwin" ? "Alt+Tab" : "Tab";
    for (const control of [
      page.getByRole("button", { name: "About Execution time (UTC)", exact: true }),
      page.getByLabel("Execution time (UTC)", { exact: true }),
      page.getByRole("button", { name: "About Scenario", exact: true }),
      page.getByLabel("Scenario", { exact: true }),
      page.getByRole("button", { name: "About Observation evidence JSON", exact: true }),
      page.getByLabel("Observation evidence JSON", { exact: true }),
      page.getByRole("button", { name: "Verify observation", exact: true }),
    ]) {
      await page.keyboard.press(tab);
      await expect(control).toBeFocused();
      await expect(control).toBeInViewport();
      expect(await control.evaluate(element => getComputedStyle(element).outlineStyle)).toBe("solid");
    }
    await page.keyboard.press("Enter");
    const result = page.getByRole("region", { name: "Verified execution", exact: true });
    await expect(result.locator(".outcome-badge").filter({ hasText: "Verification outcome: PASS" })).toBeInViewport();
    await expect(result.getByRole("heading", { name: "Verified execution", exact: true })).toBeFocused();
    const completedForm = (await page.locator(".verification-form").boundingBox())!;
    expect((await result.boundingBox())!.y).toBeGreaterThan(completedForm.y + completedForm.height);
  });
}

for (const { width, textScale } of [
  { width: 1440, textScale: 100 },
  { width: 390, textScale: 100 },
  { width: 320, textScale: 100 },
  { width: 320, textScale: 200 },
]) {
  for (const [field, helpId] of [
    ["Execution ID", "execution-id-help-description"],
    ["Execution time (UTC)", "execution-time-help-description"],
    ["Scenario", "scenario-help-description"],
    ["Observation evidence JSON", "verification-observation-hint"],
    ["Evidence JSON", "inspection-evidence-hint"],
  ]) {
    test(`${field} help remains readable across the hover gap at ${width}px with ${textScale}% text`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.goto("/");
      if (field === "Evidence JSON") await page.getByRole("button", { name: "Show Inspect evidence", exact: true }).click();
      await page.locator("html").evaluate((element, scale) => { element.style.fontSize = `${scale}%`; }, textScale);
      const input = page.getByLabel(field, { exact: true });
      const preserved = field === "Scenario" ? "nominal_to_safe_mode" : "preserved-through-hover";
      if (field === "Scenario") {
        await input.selectOption(preserved);
        await input.focus();
      } else {
        await input.fill(preserved);
      }
      const help = page.getByRole("button", { name: `About ${field}`, exact: true });
      const tooltip = page.locator(`#${helpId}`);
      const positions = () => page
        .locator(".workflow-panel input, .workflow-panel select, .workflow-panel textarea, .workflow-panel button")
        .filter({ visible: true })
        .evaluateAll(elements => elements.map(element => {
          const bounds = element.getBoundingClientRect();
          return { x: bounds.x + window.scrollX, y: bounds.y + window.scrollY, width: bounds.width, height: bounds.height };
        }));
      const initialPositions = await positions();
      const expectStablePositions = async () => {
        const current = await positions();
        expect(current).toHaveLength(initialPositions.length);
        for (const [index, bounds] of current.entries()) {
          for (const key of ["x", "y", "width", "height"] as const) {
            // Scrolling can alter floating-point precision without moving the document layout.
            expect(bounds[key]).toBeCloseTo(initialPositions[index][key], 2);
          }
        }
      };
      const clickVisibleInput = async () => {
        await expect(input).toBeInViewport();
        const point = await input.evaluate(element => {
          const bounds = element.getBoundingClientRect();
          // Hovering help can scroll the middle of a tall editor off screen.
          const top = Math.max(0, bounds.top);
          const bottom = Math.min(window.innerHeight, bounds.bottom);
          return { x: bounds.x + bounds.width / 2, y: (top + bottom) / 2 };
        });
        const clicks = await recordNextClick(input);
        await page.mouse.move(point.x, point.y);
        await page.mouse.click(point.x, point.y);
        expect(await clicks.jsonValue()).toEqual([true]);
        await expectFocusWithin(input);
        await expect(tooltip).toBeHidden();
      };
      // Start in the middle of the viewport without a locator hover that can scroll again on retry.
      const hoverPoint = await help.evaluate(async element => {
        element.scrollIntoView({ block: "center", behavior: "instant" });
        await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
        const { x, y, width, height } = element.getBoundingClientRect();
        return { x: x + width / 2, y: y + height / 2 };
      });
      await page.mouse.move(hoverPoint.x, hoverPoint.y);
      await expect(tooltip).toBeVisible();
      await expectStablePositions();
      await expect(help.locator("..")).toHaveAttribute("data-open", "false");
      await expect(input).toBeFocused();
      await expectWithinWidth(tooltip, width);
      const buttonBounds = (await help.boundingBox())!;
      const textBounds = (await tooltip.boundingBox())!;
      const x = buttonBounds.x + buttonBounds.width / 2;
      // Cross the actual gap without a locator retry or focus pinning the help.
      await page.mouse.move(x, (buttonBounds.y + buttonBounds.height + textBounds.y) / 2);
      await expect(tooltip).toBeVisible();
      const viewportHeight = page.viewportSize()!.height;
      const visibleTop = Math.max(0, textBounds.y);
      const visibleBottom = Math.min(viewportHeight, textBounds.y + textBounds.height);
      expect(visibleBottom).toBeGreaterThan(visibleTop);
      await page.mouse.move(textBounds.x + textBounds.width / 2, visibleTop + Math.min(20, (visibleBottom - visibleTop) / 2), { steps: 5 });
      await expect(tooltip).toBeVisible();
      const lastLine = () => tooltip.evaluate(element => {
        const range = document.createRange();
        range.selectNodeContents(element);
        const bounds = [...range.getClientRects()].at(-1)!;
        return { top: bounds.top, bottom: bounds.bottom };
      });
      // Read long guidance using wheel input while the pointer stays over its text.
      while ((await lastLine()).bottom > viewportHeight - 12) {
        const scrollY = await page.evaluate(() => window.scrollY);
        await page.mouse.wheel(0, 120);
        await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(scrollY);
        await expect(tooltip).toBeVisible();
      }
      expect((await lastLine()).top).toBeGreaterThanOrEqual(0);
      await expect(help.locator("..")).toHaveAttribute("data-open", "false");
      await expect(input).toBeFocused();
      await page.mouse.move(0, 0);
      await expect(tooltip).toBeHidden();
      // Hover-only help must also let a normal click reach the editor or dropdown beneath it.
      await input.scrollIntoViewIfNeeded();
      await help.hover();
      await clickVisibleInput();
      await expectStablePositions();
      if (field === "Scenario") await page.keyboard.press("Escape");
      await help.hover();
      await expect(tooltip).toBeVisible();
      // The hover gap must leave the lower edge of the trigger usable.
      const clickBounds = (await help.boundingBox())!;
      const clickX = clickBounds.x + clickBounds.width / 2;
      await page.mouse.click(clickX, clickBounds.y + clickBounds.height - 2);
      await expect(help.locator("..")).toHaveAttribute("data-open", "true");
      await page.mouse.click(clickX, clickBounds.y + clickBounds.height - 2);
      await expect(tooltip).toBeHidden();
      await page.mouse.click(clickX, clickBounds.y + clickBounds.height - 2);
      await expect(help.locator("..")).toHaveAttribute("data-open", "true");
      await input.scrollIntoViewIfNeeded();
      await clickVisibleInput();
      if (field === "Scenario") await page.keyboard.press("Escape");
      await page.mouse.move(0, 0);
      await help.hover();
      await expect(tooltip).toBeVisible();
      await page.mouse.move(0, 0);
      await input.focus();
      await expect(tooltip).toBeHidden();
      await expect(input).toHaveValue(preserved);
    });
  }
}

test("reading enlarged help does not open another help button beneath its text", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 900 });
  await page.goto("/");
  await page.locator("html").evaluate(element => { element.style.fontSize = "200%"; });
  const help = page.getByRole("button", { name: "About Scenario", exact: true });
  await help.evaluate(element => element.scrollIntoView({ block: "center" }));
  await help.hover();
  const description = page.locator("#scenario-help-description");
  const otherHelp = page.getByRole("button", { name: "About Observation evidence JSON", exact: true });
  await otherHelp.scrollIntoViewIfNeeded();
  const point = await otherHelp.evaluate(element => {
    const bounds = element.getBoundingClientRect();
    return { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
  });
  expect(await description.evaluate((element, point) => {
    const bounds = element.getBoundingClientRect();
    return point.x >= bounds.left && point.x <= bounds.right && point.y >= bounds.top && point.y <= bounds.bottom;
  }, point)).toBe(true);
  await page.mouse.move(point.x, point.y);
  await expect(description).toBeVisible();
  await expect(page.locator("#verification-observation-hint")).toBeHidden();
  // An intentional click still reaches the underlying button and switches help.
  const clicks = await recordNextClick(otherHelp);
  await page.mouse.click(point.x, point.y);
  expect(await clicks.jsonValue()).toEqual([true]);
  await expect(description).toBeHidden();
  await expect(page.locator("#verification-observation-hint")).toBeVisible();
});

for (const [field, helpId] of [
  ["Execution ID", "execution-id-help-description"],
  ["Execution time (UTC)", "execution-time-help-description"],
  ["Scenario", "scenario-help-description"],
  ["Observation evidence JSON", "verification-observation-hint"],
  ["Evidence JSON", "inspection-evidence-hint"],
]) {
  test(`${field} help dismisses with Escape under a stationary pointer and reopens deliberately`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/");
    if (field === "Evidence JSON") await page.getByRole("button", { name: "Show Inspect evidence", exact: true }).click();
    const input = page.getByLabel(field === "Evidence JSON" ? field : "Execution ID", { exact: true });
    await input.fill("preserved-through-help");
    const help = page.getByRole("button", { name: `About ${field}`, exact: true });
    const tooltip = page.locator(`#${helpId}`);
    await expect(tooltip).toBeHidden();
    await help.hover();
    await expect(tooltip).toBeVisible();
    await help.click();
    await expect(help.locator("..")).toHaveAttribute("data-open", "true");
    // Do not move the pointer between opening the tooltip and pressing Escape.
    await page.keyboard.press("Escape");
    await expect(tooltip).toBeHidden();
    expect(await help.evaluate(element => element.matches(":hover"))).toBe(true);
    await expect(help.locator("..")).toHaveAttribute("data-open", "false");

    const bounds = (await help.boundingBox())!;
    await page.mouse.move(bounds.x + bounds.width / 2 + 1, bounds.y + bounds.height / 2);
    await expect(tooltip).toBeHidden();
    await help.click();
    await expect(tooltip).toBeVisible();
    // Move the pointer and focus away so the click alone keeps the help open.
    await page.mouse.move(0, 0);
    await input.focus();
    await expect(input).toBeFocused();
    await expect(tooltip).toBeVisible();
    await help.click();
    await expect(tooltip).toBeHidden();

    // Hover-only dismissal also works while focus stays in the form input.
    await input.focus();
    await page.mouse.move(0, 0);
    await help.hover();
    await expect(tooltip).toBeVisible();
    await expect(input).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(tooltip).toBeHidden();
    await expect(input).toBeFocused();
    await page.mouse.move(0, 0);
    await help.hover();
    await expect(tooltip).toBeVisible();
    await expect(input).toHaveValue("preserved-through-help");
  });

  test(`${field} help dismisses and reopens by keyboard without losing focus`, async ({ page, browserName }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/");
    if (field === "Evidence JSON") await page.getByRole("button", { name: "Show Inspect evidence", exact: true }).click();
    const help = page.getByRole("button", { name: `About ${field}`, exact: true });
    const tooltip = page.locator(`#${helpId}`);
    const optionTab = browserName === "webkit" && process.platform === "darwin";
    const tab = optionTab ? "Alt+Tab" : "Tab";
    // Start at the end of the workflow selector and tab into the form.
    const choices = page.getByRole("group", { name: "Choose what to do" });
    await choices.getByRole("button").last().focus();
    for (let index = 0; index < 16 && !await help.evaluate(element => document.activeElement === element); index++) {
      await page.keyboard.press(tab);
    }
    await expect(help).toBeFocused();
    await expect(tooltip).toBeVisible();
    await expect(tooltip).toHaveCSS("font-weight", "400");
    await page.keyboard.press("Escape");
    await expect(tooltip).toBeHidden();
    await expect(help).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(tooltip).toBeVisible();
    await page.keyboard.press("Enter");
    await expect(tooltip).toBeHidden();
    await expect(help).toBeFocused();
    await page.keyboard.press("Space");
    await expect(tooltip).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(tooltip).toBeHidden();
    await expect(help).toBeFocused();
    await page.keyboard.press(tab);
    const nextControl = page.getByLabel(field, { exact: true });
    await expect(nextControl).toBeFocused();
    await page.keyboard.press(optionTab ? "Alt+Shift+Tab" : "Shift+Tab");
    await expect(help).toBeFocused();
    await expect(tooltip).toBeVisible();
  });

  for (const isMobile of [false, true]) {
    test(`${field} help toggles and reopens with touch${isMobile ? " in mobile emulation" : ""}`, async ({ browser, baseURL, browserName }) => {
      test.skip(isMobile && browserName === "firefox", "Firefox does not support Playwright mobile emulation.");
      const context = await browser.newContext({ baseURL, viewport: { width: 390, height: 844 }, hasTouch: true, isMobile });
      try {
        const page = await context.newPage();
        await page.goto("/");
        if (field === "Evidence JSON") await page.getByRole("button", { name: "Show Inspect evidence", exact: true }).click();
        const help = page.getByRole("button", { name: `About ${field}`, exact: true });
        const tooltip = page.locator(`#${helpId}`);
        await help.tap();
        await expect(tooltip).toBeVisible();
        await help.tap();
        await expect(tooltip).toBeHidden();
        await help.tap();
        await expect(tooltip).toBeVisible();
        await page.keyboard.press("Escape");
        await expect(tooltip).toBeHidden();
        await help.tap();
        await expect(tooltip).toBeVisible();
        const input = page.getByLabel(field, { exact: true });
        await input.scrollIntoViewIfNeeded();
        expect(await input.evaluate(element => {
          const bounds = element.getBoundingClientRect();
          return document.elementFromPoint(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2) === element;
        })).toBe(true);
        await input.tap();
        await expectFocusWithin(input);
        await expect(tooltip).toBeHidden();
      } finally {
        await context.close();
      }
    });
  }
}

for (const { width, scale } of [
  { width: 1440, scale: 100 },
  { width: 390, scale: 100 },
  { width: 320, scale: 100 },
  { width: 320, scale: 200 },
]) {
  for (const [title, headingId, inputLabel] of [
    ["Verify observation", "observation-verification", "Execution ID"],
    ["Inspect evidence", "evidence-inspection", "Evidence JSON"],
  ]) {
    test(`${title} heading leaves the form stable on hover at ${width}px with ${scale}% text`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.goto("/");
      await page.locator("html").evaluate((element, scale) => { element.style.fontSize = `${scale}%`; }, scale);
      if (title === "Inspect evidence") await page.getByRole("button", { name: "Show Inspect evidence", exact: true }).click();
      const region = page.getByRole("region", { name: title, exact: true });
      const heading = region.getByRole("heading", { name: title, level: 2, exact: true });
      await expect(heading).toHaveAttribute("id", headingId);
      await expect(region).toHaveAttribute("aria-labelledby", headingId);
      const input = region.getByLabel(inputLabel, { exact: true });
      await input.fill("preserved-through-heading-hover");
      await heading.scrollIntoViewIfNeeded();
      const fields = region.locator("input, select, textarea").filter({ visible: true });
      const fieldPositions = () => fields.evaluateAll(elements => elements.map(element => {
        const bounds = element.getBoundingClientRect();
        return { x: bounds.x + window.scrollX, y: bounds.y + window.scrollY, width: bounds.width, height: bounds.height };
      }));
      const initialPositions = await fieldPositions();
      await heading.hover();
      // Include the space beside the title where the introduction button used to appear.
      const bounds = (await heading.boundingBox())!;
      await page.mouse.move(Math.min(width - 1, bounds.x + bounds.width + 10), bounds.y + bounds.height / 2);
      await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => resolve())));
      expect(await fieldPositions()).toEqual(initialPositions);
      await page.mouse.move(0, 0);
      expect(await fieldPositions()).toEqual(initialPositions);
      await expect(page.getByRole("button", { name: `About ${title}`, exact: true })).toHaveCount(0);
      await expect(page.locator("#verification-help-description, #inspection-help-description")).toHaveCount(0);

      await input.scrollIntoViewIfNeeded();
      const point = await input.evaluate(element => {
        const bounds = element.getBoundingClientRect();
        return { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
      });
      const clicks = await recordNextClick(input);
      await page.mouse.move(point.x, point.y);
      await page.mouse.click(point.x, point.y);
      expect(await clicks.jsonValue()).toEqual([true]);
      await expect(input).toBeFocused();
      await expect(input).toHaveValue("preserved-through-heading-hover");
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.offsetWidth)).toBe(0);
    });
  }
}

test("forced colours keep the selected workflow marked separately from keyboard focus", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.emulateMedia({ forcedColors: "active" });
  await page.goto("/");
  const group = page.getByRole("group", { name: "Choose what to do" });
  const verify = group.getByRole("button", { name: "Show Verify observation", exact: true });
  const inspect = group.getByRole("button", { name: "Show Inspect evidence", exact: true });
  const highlight = await page.evaluate(() => {
    if (!matchMedia("(forced-colors: active)").matches) return null;
    const sample = document.createElement("span");
    sample.style.color = "Highlight";
    document.body.append(sample);
    const colour = getComputedStyle(sample).color;
    sample.remove();
    return colour;
  });
  const selectedColour = highlight ? { colour: highlight } : {};
  const marker = (choice: Locator) => choice.evaluate(button => {
    const style = getComputedStyle(button, "::after");
    const bottom = parseFloat(style.borderBottomWidth);
    const left = parseFloat(style.borderLeftWidth);
    return { bottom, left, colour: bottom > 0 ? style.borderBottomColor : style.borderLeftColor };
  });

  await expect(verify).toHaveAttribute("aria-pressed", "true");
  expect(await marker(verify)).toMatchObject({ bottom: 3, left: 0, ...selectedColour });
  expect(await marker(inspect)).toMatchObject({ bottom: 0, left: 0 });

  await page.setViewportSize({ width: 320, height: 900 });
  await page.locator("html").evaluate(element => { element.style.fontSize = "200%"; });
  await page.keyboard.press("Tab");
  await inspect.focus();
  await expect(inspect).toHaveCSS("outline-style", "solid");
  expect(await marker(verify)).toMatchObject({ bottom: 0, left: 3, ...selectedColour });
  expect(await marker(inspect)).toMatchObject({ bottom: 0, left: 0 });

  await page.keyboard.press("Enter");
  await expect(inspect).toHaveAttribute("aria-pressed", "true");
  await expect(verify).toHaveAttribute("aria-pressed", "false");
  await expect(inspect).toBeFocused();
  await expect(inspect).toHaveCSS("outline-style", "solid");
  expect(await marker(inspect)).toMatchObject({ bottom: 0, left: 3, ...selectedColour });
  expect(await marker(verify)).toMatchObject({ bottom: 0, left: 0 });
});

for (const { name, family } of [
  { name: "the default font", family: "" },
  { name: "monospace", family: "monospace" },
  { name: "a wider sans-serif font", family: 'Verdana, "DejaVu Sans", sans-serif' },
]) {
  test(`forms reflow with doubled text at 320px using ${name}`, async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 800 });
    await page.goto("/");
    await page.locator("html").evaluate((element, font) => {
      element.style.fontSize = "200%";
      if (font) element.style.fontFamily = font;
    }, family);

    // Wider glyphs expose text overflow even on hosts with a compact system font.
    for (const element of await page.locator(
      ".brand, h1, .workflow-choice, .workflow-panel label, .field-hint, .primary-action",
    ).all()) {
      expect(await element.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
    }

    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.offsetWidth)).toBe(0);
    await page.getByRole("button", { name: "About Observation evidence JSON", exact: true }).focus();
    await expectWithinWidth(page.getByRole("tooltip"), 320);
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Show Inspect evidence", exact: true }).click();
    await page.getByRole("button", { name: "About Evidence JSON", exact: true }).focus();
    await expectWithinWidth(page.getByRole("tooltip"), 320);
    await page.keyboard.press("Escape");
    await expectWithinWidth(page.locator(".evidence-types label"), 320);
    const cardText = page.locator(".evidence-types label > span > span, .evidence-types label small");
    await expect(cardText).toHaveCount(6);
    expect(await cardText.evaluateAll(wordsSplitAcrossLines)).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.offsetWidth)).toBe(0);

    const sequence = page.getByRole("radio", { name: "Verified execution sequence", exact: true });
    await sequence.check();
    await expect(sequence).toBeChecked();
    await chooseExample(page);
    await expect(page.getByLabel("Evidence JSON", { exact: true })).not.toHaveValue("");
  });
}

test("places the footer after content and near the bottom of short pages", async ({ page }) => {
  await page.goto("/");
  for (const [width, height, size, scale, theme] of [
    [1440, 1400, "medium", 100, "day"], [1440, 900, "large", 100, "night"],
    [393, 1200, "small", 100, "night"], [320, 640, "large", 200, "day"],
  ] as const) {
    await page.setViewportSize({ width, height });
    await page.getByRole("combobox", { name: "Text size" }).selectOption(size);
    await chooseTheme(page, theme);
    await page.locator("html").evaluate((root, scale) => {
      root.style.fontSize = `calc(${scale}% * var(--text-scale))`;
    }, scale);
    for (const workflow of ["Verify observation", "Inspect evidence", "Simulation Lab", "Telemetry investigation"]) {
      await page.getByRole("button", { name: "Show " + workflow }).click();
      const layout = await page.evaluate(() => {
        const footer = document.querySelector("footer")!.getBoundingClientRect();
        const content = document.querySelector(".workflow-layout")!.getBoundingClientRect();
        const main = document.querySelector("main")!;
        return {
          gap: footer.top - content.bottom,
          bottom: footer.bottom + scrollY,
          height: document.documentElement.scrollHeight,
          overflow: document.documentElement.scrollWidth - document.documentElement.offsetWidth,
          padding: parseFloat(getComputedStyle(main).paddingBottom),
          minimumGap: parseFloat(getComputedStyle(document.querySelector(".workflow-layout")!).marginBottom),
          position: getComputedStyle(document.querySelector("footer")!).position,
        };
      });
      expect(layout.position).toBe("static");
      expect(layout.gap).toBeGreaterThanOrEqual(layout.minimumGap - 1);
      expect(layout.overflow).toBe(0);
      expect(Math.abs(layout.height - layout.bottom - layout.padding)).toBeLessThanOrEqual(1);
      expect(layout.height).toBeGreaterThanOrEqual(height);
      if (layout.gap > layout.minimumGap + 1) expect(layout.height).toBe(height);
    }
  }
});

test("aligns the footer across initial workflows without extra scrolling", async ({ page }) => {
  await page.goto("/");
  for (const [size, height] of [["small", 900], ["medium", 900], ["large", 1050]] as const) {
    await page.setViewportSize({ width: 1440, height });
    await page.getByRole("combobox", { name: "Text size" }).selectOption(size);
    const positions = [];
    for (const workflow of ["Inspect evidence", "Verify observation", "Simulation Lab", "Telemetry investigation"]) {
      await page.getByRole("button", { name: "Show " + workflow }).click();
      const position = await page.locator("footer").evaluate(footer => ({
        top: footer.getBoundingClientRect().top + scrollY,
        bottom: footer.getBoundingClientRect().bottom + scrollY,
        documentHeight: document.documentElement.scrollHeight,
      }));
      expect(position.documentHeight).toBe(height);
      positions.push(position);
    }
    for (const position of positions.slice(1)) {
      expect(position.top).toBeCloseTo(positions[0].top, 0);
      expect(position.bottom).toBeCloseTo(positions[0].bottom, 0);
    }
  }
});

test.describe("footer navigation", () => {
  test.use({ hasTouch: true });

  test("keeps both footer links together and returns focus to the current page", async ({ page, browserName }) => {
    await page.addInitScript(() => {
      const scroll = Element.prototype.scrollIntoView;
      Element.prototype.scrollIntoView = function(options) {
        if (this.matches("main") && typeof options === "object") {
          document.documentElement.dataset.returnMotion = options.behavior;
        }
        scroll.call(this, options);
      };
    });
    await page.goto("/");
    const footer = page.locator("footer");
    const back = footer.getByRole("link", { name: "Back to top" });
    const theme = themeControl(page);
    const tab = browserName === "webkit" && process.platform === "darwin" ? "Alt+Tab" : "Tab";
    for (const [workflow, width] of [
      ["Verify observation", 1440], ["Inspect evidence", 768],
      ["Simulation Lab", 393], ["Telemetry investigation", 320],
    ] as const) {
      await page.setViewportSize({ width, height: 720 });
      await page.emulateMedia({ reducedMotion: width === 393 ? "no-preference" : "reduce" });
      await chooseTheme(page, width < 768 ? "night" : "day");
      const choice = page.getByRole("button", { name: "Show " + workflow });
      await choice.click();
      if (width === 320) {
        await page.getByRole("combobox", { name: "Text size" }).selectOption("large");
        await page.addStyleTag({ content: ":root { font-size: calc(200% * var(--text-scale)); }" });
      }
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
      await expect(back).toBeInViewport({ ratio: 1 });
      await expect(footer.getByRole("link", { name: /^Source code/ })).toBeInViewport({ ratio: 1 });
      const [credit, source, top] = await footer.evaluate(node =>
        [...node.querySelectorAll("div, a")].map(el => el.getBoundingClientRect()));
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.offsetWidth)).toBe(0);
      expect(Math.min(source.height, top.height)).toBeGreaterThanOrEqual(44);
      if (width >= 393) {
        expect(top.top).toBeCloseTo(source.top, 0);
        expect(top.left).toBeGreaterThan(source.right);
        if (width === 393) expect(top.top).toBeGreaterThanOrEqual(credit.bottom - 1);
        if (width === 1440) expect(top.top).toBeLessThan(credit.bottom);
      }
      if (width === 393) await back.tap();
      else await back.press("Enter");
      await expect.poll(() => page.evaluate(() => scrollY)).toBe(0);
      await expect(page.locator("html")).toHaveAttribute("data-return-motion", width === 393 ? "smooth" : "instant");
      await expect(page.locator("header.page-header")).toBeFocused();
      await expect(choice).toHaveAttribute("aria-pressed", "true");
      await page.keyboard.press(tab);
      await expect(theme).toBeFocused();
    }
  });
});

test("Back to top retains completed results and selected readings in every workflow", async ({ page }) => {
  await page.setViewportSize({ width: 393, height: 852 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  const back = page.getByRole("link", { name: "Back to top" });
  async function returnToHeader() {
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await expect(back).toBeInViewport({ ratio: 1 });
    await back.press("Enter");
    await expect.poll(() => page.evaluate(() => scrollY)).toBe(0);
    await expect(page.locator("header.page-header")).toBeFocused();
  }

  await chooseExample(page);
  await page.getByRole("button", { name: "Verify observation", exact: true }).click();
  const verification = page.getByRole("region", { name: "Verified execution", exact: true });
  await expect(verification.getByText("Verification outcome: PASS")).toBeVisible();
  const observation = page.getByRole("textbox", { name: "Observation evidence JSON" });
  const observationText = await observation.inputValue();
  await returnToHeader();
  await expect(verification.getByText("Verification outcome: PASS")).toBeVisible();
  await expect(observation).toHaveValue(observationText);

  await page.getByRole("button", { name: "Show Inspect evidence" }).click();
  await page.getByRole("radio", { name: "Verified execution", exact: true }).check();
  await chooseExample(page, "Failing example");
  await page.getByRole("button", { name: "Inspect evidence", exact: true }).click();
  await expect(page.getByText("Inspection completed. Evidence is valid. Saved outcome: FAIL.", { exact: true })).toBeVisible();
  const evidence = page.getByRole("textbox", { name: "Evidence JSON", exact: true });
  const evidenceText = await evidence.inputValue();
  await returnToHeader();
  await expect(evidence).toHaveValue(evidenceText);
  await expect(page.getByText("Inspection completed. Evidence is valid. Saved outcome: FAIL.", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Show Simulation Lab" }).click();
  const lab = page.getByRole("region", { name: "Simulation Lab" });
  await lab.getByRole("combobox", { name: "Scenario", exact: true }).selectOption("eps_eclipse");
  const run = lab.getByRole("button", { name: "Run simulation" });
  await run.click();
  await expect(lab.getByRole("link", { name: "Verification PASS" })).toBeVisible();
  await lab.getByLabel("Fault profile").selectOption("payload_stuck_on");
  await run.click();
  await expect(lab.getByRole("link", { name: "Verification FAIL" })).toBeVisible();
  const requirement = lab.getByRole("button", { name: /PWR-004.*FAIL/ });
  await requirement.click();
  const compare = lab.getByRole("checkbox", { name: "Compare with baseline" });
  await compare.check();
  const simulationTime = lab.getByRole("slider", { name: "Simulation time" });
  await expect(simulationTime).toHaveValue("2400");
  await returnToHeader();
  await expect(simulationTime).toHaveValue("2400");
  await expect(compare).toBeChecked();
  await expect(requirement).toHaveAttribute("aria-pressed", "true");
  await expect(lab.getByRole("link", { name: "Verification FAIL" })).toBeVisible();

  await page.getByRole("button", { name: "Show Telemetry investigation" }).click();
  const mars = page.getByRole("region", { name: "Mars Express", exact: true });
  await mars.getByRole("button", { name: "Open recorded case" }).click();
  await mars.getByRole("button", { name: "Day timeline" }).click();
  const channel = mars.getByRole("combobox", { name: "Thermal current channel" });
  await channel.selectOption("1");
  const sample = mars.getByRole("slider", { name: "Current sample" });
  await sample.press("ArrowRight");
  await expect(sample).toHaveAttribute("aria-valuetext", "2009-04-15 00:04:24.438 UTC");
  const operations = mars.getByRole("region", { name: "Recorded operations" });
  await operations.getByRole("button", { name: /^Commands/ }).press("Enter");
  await operations.getByRole("button", { name: "Later" }).press("Enter");
  await returnToHeader();
  await expect(mars.getByRole("button", { name: "Day timeline" })).toHaveAttribute("aria-pressed", "true");
  await expect(channel).toHaveValue("1");
  await expect(sample).toHaveAttribute("aria-valuetext", "2009-04-15 00:04:24.438 UTC");
  await expect(operations.getByRole("status")).toHaveText("Commands 7–12 of 319");
});

test.describe("zoomed footer navigation", () => {
  test.skip(({ browserName }) => browserName !== "chromium", "Pinch zoom uses Chromium's DevTools Protocol.");
  test.use({ viewport: { width: 393, height: 640 }, isMobile: true, hasTouch: true });

  test("Back to top reaches the visible page header when magnified", async ({ page, context }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/");
    const session = await context.newCDPSession(page);
    await session.send("Emulation.setPageScaleFactor", { pageScaleFactor: 2 });
    await expect.poll(() => page.evaluate(() => window.visualViewport?.scale)).toBe(2);
    const back = page.getByRole("link", { name: "Back to top" });
    await back.evaluate(link => link.scrollIntoView({ block: "center", inline: "center", behavior: "instant" }));
    await expect.poll(() => page.evaluate(() => window.visualViewport!.pageTop)).toBeGreaterThan(0);
    await back.press("Enter");
    await expect.poll(() => page.evaluate(() => window.visualViewport!.pageTop)).toBe(0);
    await expect(page.locator("header.page-header")).toBeFocused();
    await expect.poll(() => page.evaluate(() => window.visualViewport?.scale)).toBe(2);
  });
});

for (const [workflow, primary, secondary] of [
  ["Simulation Lab", "Run simulation", "Open evidence"],
  ["Telemetry investigation", "Open recorded case", "Open JSON"],
]) {
  test(`${workflow} keeps its initial actions together when both fit`, async ({ page }) => {
    await page.goto("/");
    await page.getByRole("button", { name: "Show " + workflow }).click();
    const first = page.getByRole("button", { name: primary, exact: true });
    const second = page.getByRole("button", { name: secondary, exact: true });
    const size = page.getByRole("combobox", { name: "Text size" });
    const label = second.locator(".evidence-file-action-label");
    await expect(second).toHaveAttribute("title", secondary);
    for (const colour of ["day", "night"]) {
      await chooseTheme(page, colour);
      for (const [width, height, preference, scale] of [
        [320, 640, "large", 200], [320, 800, "medium", 100],
        [360, 800, "small", 100], [360, 800, "medium", 100],
        [393, 852, "medium", 100], [393, 852, "large", 100],
        [440, 956, "large", 100], [640, 360, "medium", 100], [641, 360, "medium", 100],
        [744, 1133, "medium", 100], [768, 1024, "large", 100], [800, 600, "medium", 100],
        [1024, 768, "medium", 100], [1060, 790, "medium", 100], [1440, 900, "large", 100],
      ] as const) {
        await page.setViewportSize({ width, height });
        await size.selectOption(preference);
        await page.locator("html").evaluate((root, scale) => {
          root.style.fontSize = `calc(${scale}% * var(--text-scale))`;
        }, scale);
        // Let the new text preference and container query settle before measuring both controls.
        await page.evaluate(() => new Promise<void>(resolve =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
        const [a, b] = await first.evaluate(button => {
          const file = button.closest(".workflow-panel")!.querySelector(".evidence-file-action")!;
          return [button.getBoundingClientRect().toJSON(), file.getBoundingClientRect().toJSON()];
        });
        const layout = `${width}px, ${preference}, ${scale}%, ${colour}`;
        for (const box of [a, b]) {
          expect(box.width, layout).toBeGreaterThanOrEqual(44);
          expect(box.height, layout).toBeGreaterThanOrEqual(44);
          expect(box.left, layout).toBeGreaterThanOrEqual(0);
          expect(box.right, layout).toBeLessThanOrEqual(width);
        }
        if (scale !== 200 || b.top < a.bottom) {
          expect(b.left, layout).toBeGreaterThan(a.right);
          expect(Math.max(a.top, b.top), layout).toBeLessThan(Math.min(a.bottom, b.bottom));
        }
        const space = await second.evaluate(button => {
          const panel = button.closest(".workflow-panel")!;
          const bounds = panel.getBoundingClientRect();
          const style = getComputedStyle(panel);
          const available = bounds.width - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
            - parseFloat(style.borderLeftWidth) - parseFloat(style.borderRightWidth);
          return available - 21.5 * parseFloat(getComputedStyle(document.documentElement).fontSize);
        });
        // Container queries and DOM rectangles can round a fractional width differently.
        if (space < -1) await expect(label, `${layout}, ${space}px`).toBeHidden();
        else if (space > 1) await expect(label, `${layout}, ${space}px`).toBeVisible();
        await expect(second.locator("svg")).toBeVisible();
        await expect(second).toHaveAccessibleName(secondary);
        expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.offsetWidth), layout).toBe(0);
      }
    }
  });
}
