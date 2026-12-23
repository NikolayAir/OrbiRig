import { expect, test } from "@playwright/test";

for (const { width, scale, layout } of [
  { width: 390, scale: 100, layout: "stacked" },
  { width: 1024, scale: 100, layout: "offset" },
  { width: 1280, scale: 100, layout: "centred" },
  { width: 1440, scale: 100, layout: "centred" },
  { width: 1920, scale: 200, layout: "offset" },
  { width: 2560, scale: 200, layout: "centred" },
]) {
  test(`both forms align their columns at ${width}px with ${scale}% text`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/");
    if (scale === 200) await page.locator("html").evaluate(element => { element.style.fontSize = "200%"; });

    for (const workflow of ["Verify observation", "Inspect evidence"] as const) {
      const inspection = workflow === "Inspect evidence";
      if (inspection) await page.getByRole("button", { name: "Show Inspect evidence", exact: true }).click();
      const panel = page.getByRole("region", { name: workflow, exact: true });
      const measure = () => panel.evaluate(element => {
        const box = (selector: string) => element.querySelector(selector)!.getBoundingClientRect().toJSON();
        return {
          fields: box("fieldset"),
          editor: box("textarea"),
          label: box(".evidence-input label"),
          form: box("form"),
          action: box("button[type=submit]"),
          scenario: element.querySelector("#verification-scenario")?.getBoundingClientRect(),
          rem: parseFloat(getComputedStyle(document.documentElement).fontSize),
        };
      });

      const before = await measure();
      expect(before.editor.left >= before.fields.right).toBe(layout !== "stacked");
      expect(before.label.left).toBeCloseTo(before.editor.left, 0);
      if (before.scenario && before.scenario.left > before.fields.left + 1) {
        expect(before.action.bottom - before.scenario.bottom).toBeLessThan(3 * before.rem);
      }
      const midpoint = before.form.left + before.form.width / 2;
      if (layout === "centred") {
        expect(Math.abs(before.editor.width - before.form.width / 2)).toBeLessThan(1);
        expect(before.editor.left).toBeGreaterThan(midpoint - 1);
        expect(before.action.right).toBeCloseTo(before.editor.right, 0);
      }
      if (layout === "offset") {
        expect(before.editor.left).toBeLessThan(midpoint);
        expect(before.editor.width).toBeGreaterThan(before.fields.width);
      }

      if (!inspection) {
        await panel.getByLabel("Execution ID", { exact: true }).fill(`record-${"0123456789".repeat(10)}`);
      }
      await panel.getByRole("button", { name: workflow, exact: true }).click();
      await expect(panel.getByRole("alert").first()).toBeVisible();
      const after = await measure();
      expect(after.editor.left).toBeCloseTo(before.editor.left, 0);
      expect(after.action.top).toBeGreaterThan(after.editor.bottom);
      expect(after.action.left).toBeGreaterThanOrEqual(after.editor.left);
      expect(after.action.right).toBeLessThanOrEqual(after.editor.right + 0.5);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.offsetWidth)).toBe(0);
    }
  });
}

test("adapts the default editor height to the adjacent fields", async ({ page }) => {
  await page.goto("/");
  for (const [workflow, label] of [
    ["Verify observation", "Observation evidence JSON"], ["Inspect evidence", "Evidence JSON"],
  ]) {
    await page.getByRole("button", { name: "Show " + workflow }).click();
    const panel = page.getByRole("region", { name: workflow, exact: true });
    const editor = panel.getByRole("textbox", { name: label, exact: true });
    const jsonText = JSON.stringify({ records: Array(20).fill("evidence") }, null, 2);
    for (const [width, size, scale, theme] of [
      [506, "medium", 100, "day"], [744, "large", 100, "night"], [1024, "medium", 100, "day"],
      [1440, "small", 100, "night"], [1440, "medium", 100, "day"], [2560, "small", 200, "night"],
      [320, "small", 100, "night"], [393, "medium", 100, "day"],
      [393, "large", 100, "night"], [768, "large", 200, "day"], [320, "large", 200, "night"],
    ] as const) {
      await page.setViewportSize({ width, height: 900 });
      await page.getByRole("combobox", { name: "Text size" }).selectOption(size);
      await page.getByRole("combobox", { name: "Color theme" }).selectOption(theme);
      await page.locator("html").evaluate((root, scale) => {
        root.style.fontSize = `calc(${scale}% * var(--text-scale))`;
      }, scale);
      await editor.fill("");
      const emptyHeight = (await editor.boundingBox())!.height;
      await editor.fill(jsonText);
      const layout = await editor.evaluate(element => {
        const form = element.closest("form")!;
        const fields = form.querySelector("fieldset")!.getBoundingClientRect();
        const action = form.querySelector("button[type=submit]")!.getBoundingClientRect();
        const bounds = element.getBoundingClientRect();
        const style = getComputedStyle(element);
        return {
          fields, action, editor: bounds, minimum: parseFloat(style.minHeight), resize: style.resize,
          visibleLines: (element.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom)) / parseFloat(style.lineHeight),
          internalScroll: element.scrollHeight > element.clientHeight,
          rem: parseFloat(getComputedStyle(document.documentElement).fontSize),
          scenario: form.querySelector("#verification-scenario")?.getBoundingClientRect(),
          form: form.getBoundingClientRect(),
        };
      });
      expect(layout.resize).toBe("vertical");
      expect(layout.editor.height).toBeCloseTo(emptyHeight, 0);
      expect(layout.editor.height).toBeGreaterThanOrEqual(layout.minimum - 0.1);
      expect(layout.action.top).toBeGreaterThan(layout.editor.bottom);
      expect(layout.action.top - layout.editor.bottom).toBeCloseTo(0.5 * layout.rem, 0);
      if (layout.scenario && layout.scenario.left > layout.fields.left + 1) {
        expect(layout.visibleLines).toBeGreaterThanOrEqual(4);
        expect(layout.internalScroll).toBe(true);
        expect(layout.action.bottom - layout.scenario.bottom).toBeLessThan(3 * layout.rem);
      }
      if (layout.editor.left >= layout.fields.right) {
        if (workflow === "Inspect evidence") {
          expect(layout.visibleLines).toBeGreaterThanOrEqual(4);
          expect(layout.internalScroll).toBe(true);
        }
        expect(layout.action.bottom).toBeGreaterThanOrEqual(layout.fields.bottom - 1);
        // When the right column needs more height even at the minimum editor
        // size, the left column can finish earlier. Otherwise their ends align.
        const minimumColumn = layout.action.bottom - layout.form.top - layout.editor.height + layout.minimum;
        if (layout.fields.height >= minimumColumn) {
          expect(layout.action.bottom).toBeCloseTo(layout.fields.bottom, 0);
        } else {
          expect(layout.editor.height).toBeCloseTo(layout.minimum, 0);
        }
      } else {
        expect(layout.editor.top).toBeGreaterThan(layout.fields.bottom);
        expect(layout.editor.height).toBeGreaterThan(layout.minimum);
        expect(layout.visibleLines).toBeGreaterThan(4.8);
        expect(layout.visibleLines).toBeLessThan(5.2);
        expect(layout.internalScroll).toBe(true);
      }
      if (width === 393 && size === "medium") {
        expect(await editor.evaluate(element => {
          element.scrollTop = element.scrollHeight;
          return element.scrollTop;
        })).toBeGreaterThan(0);
        await editor.press("ControlOrMeta+a");
        expect(await editor.evaluate(element => {
          const textarea = element as HTMLTextAreaElement;
          return textarea.selectionEnd - textarea.selectionStart;
        })).toBe(jsonText.length);
        await editor.press("ArrowRight");
        await editor.press("Space");
        await expect(editor).toHaveValue(jsonText + " ");
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.offsetWidth)).toBe(0);
    }
    await page.locator("html").evaluate(root => { root.style.fontSize = ""; });
  }
});

for (const width of [1440, 393]) test(`allows manual vertical resizing at ${width}px`, async ({ page, browserName }) => {
  await page.setViewportSize({ width, height: 1100 });
  // The headless Linux WebKit port may not implement the native resize gesture.
  // Check an independent textarea before skipping any application interaction.
  if (browserName === "webkit" && process.platform === "linux") {
    await page.setContent('<textarea style="width: 240px; height: 120px; resize: vertical; overflow: auto"></textarea>');
    const control = page.locator("textarea");
    const box = (await control.boundingBox())!;
    await page.mouse.move(box.x + box.width - 4, box.y + box.height - 4);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width - 4, box.y + box.height + 116, { steps: 10 });
    await page.mouse.up();
    test.skip((await control.boundingBox())!.height === box.height,
      "Native textarea resizing is unavailable in this Linux WebKit port.");
  }
  await page.goto("/");
  for (const [workflow, label] of [
    ["Verify observation", "Observation evidence JSON"], ["Inspect evidence", "Evidence JSON"],
  ]) {
    await page.getByRole("button", { name: "Show " + workflow }).click();
    const panel = page.getByRole("region", { name: workflow, exact: true });
    const editor = panel.getByRole("textbox", { name: label, exact: true });

    async function resizeBy(delta: number) {
      await editor.evaluate(element => element.scrollIntoView({ block: "center" }));
      const bounds = (await editor.boundingBox())!;
      const x = bounds.x + bounds.width - 4;
      const y = bounds.y + bounds.height - 4;
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x, y + delta, { steps: 10 });
      await page.mouse.up();
    }

    const initial = (await editor.boundingBox())!.height;
    await resizeBy(120);
    const enlarged = (await editor.boundingBox())!;
    expect(enlarged.height).toBeGreaterThanOrEqual(initial + 100);
    const action = (await panel.getByRole("button", { name: workflow, exact: true }).boundingBox())!;
    expect(action.y).toBeGreaterThanOrEqual(enlarged.y + enlarged.height);
    await resizeBy(-120);
    const reduced = (await editor.boundingBox())!.height;
    const minimum = await editor.evaluate(element => parseFloat(getComputedStyle(element).minHeight));
    // Native resize behaviour can vary when the browser scrolls the
    // handle into view. Shrinking must still respect the usable minimum.
    expect(reduced).toBeLessThanOrEqual(initial + 1);
    expect(reduced).toBeGreaterThanOrEqual(minimum - 1);
  }
});

for (const width of [1440, 393]) test(`keeps submission below a resized editor at ${width}px`, async ({ page }) => {
  await page.setViewportSize({ width, height: 1100 });
  await page.goto("/");
  for (const [workflow, label] of [
    ["Verify observation", "Observation evidence JSON"], ["Inspect evidence", "Evidence JSON"],
  ]) {
    await page.getByRole("button", { name: "Show " + workflow }).click();
    const panel = page.getByRole("region", { name: workflow, exact: true });
    const editor = panel.getByRole("textbox", { name: label, exact: true });
    await expect(editor).toHaveCSS("resize", "vertical");
    const initial = (await editor.boundingBox())!.height;
    // A native resize changes the element's inline dimensions. Exercise the
    // form's response independently of the platform's pointer resize handle.
    await editor.evaluate((element, height) => {
      element.style.height = `${height + 120}px`;
    }, initial);
    const enlarged = (await editor.boundingBox())!;
    expect(enlarged.height).toBeGreaterThanOrEqual(initial + 100);
    const action = (await panel.getByRole("button", { name: workflow, exact: true }).boundingBox())!;
    expect(action.y).toBeGreaterThanOrEqual(enlarged.y + enlarged.height);
    await editor.evaluate(element => { element.style.height = ""; });
    expect((await editor.boundingBox())!.height).toBeCloseTo(initial, 0);
  }
});

test("aligns wide verification labels without narrowing their controls excessively", async ({ page }) => {
  await page.goto("/");
  const panel = page.getByRole("region", { name: "Verify observation", exact: true });
  const executionId = panel.getByLabel("Execution ID", { exact: true });
  const executionTime = panel.getByLabel("Execution time (UTC)", { exact: true });
  const scenario = panel.getByRole("combobox", { name: "Scenario", exact: true });
  await executionId.fill("run-eclipse-2026-12-23-001");
  await executionTime.fill("2026-12-23T13:00:00Z");
  await scenario.selectOption("nominal_to_nominal_rejection");

  for (const [width, size, scale, horizontal, theme] of [
    [1265, "medium", 100, false, "day"], [1266, "medium", 100, true, "night"],
    [1440, "small", 100, true, "day"], [1440, "large", 100, true, "night"],
    [2560, "medium", 200, true, "day"], [2560, "large", 200, false, "night"],
    [744, "large", 100, false, "day"], [393, "medium", 100, false, "night"],
    [320, "large", 200, false, "day"],
  ] as const) {
    await page.setViewportSize({ width, height: 900 });
    if (width === 1265 || width === 1266) {
      const gutter = await page.evaluate(() => innerWidth - document.documentElement.offsetWidth);
      await page.setViewportSize({ width: width + gutter, height: 900 });
    }
    await page.getByRole("combobox", { name: "Text size" }).selectOption(size);
    await page.getByRole("combobox", { name: "Color theme" }).selectOption(theme);
    await page.locator("html").evaluate((root, scale) => {
      root.style.fontSize = `calc(${scale}% * var(--text-scale))`;
    }, scale);
    const rows = await panel.locator(".metadata-fields > .form-field").evaluateAll(fields => fields.map(field => {
      const row = field.querySelector(".field-label")!.getBoundingClientRect();
      const label = field.querySelector("label")!.getBoundingClientRect();
      const help = field.querySelector("button")!.getBoundingClientRect();
      const control = field.querySelector<HTMLInputElement | HTMLSelectElement>("input, select")!;
      const box = control.getBoundingClientRect();
      const style = getComputedStyle(control);
      const canvas = document.createElement("canvas").getContext("2d")!;
      canvas.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
      const text = control instanceof HTMLSelectElement ? control.selectedOptions[0].textContent! : control.value;
      return {
        label, row, help, control: box,
        textWidth: canvas.measureText(text).width,
        available: control.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight),
      };
    }));
    for (const { label, row, help, control, textWidth, available } of rows) {
      expect(control.left, `${width}px, ${size}, ${scale}%`).toBeCloseTo(rows[0].control.left, 0);
      expect(control.width).toBeCloseTo(rows[0].control.width, 0);
      expect(help.width).toBeGreaterThanOrEqual(44);
      expect(help.height).toBeGreaterThanOrEqual(44);
      if (horizontal) {
        expect(control.left).toBeGreaterThan(row.right);
        expect(Math.max(label.top, help.top)).toBeLessThan(Math.min(label.bottom, help.bottom));
        expect(Math.max(row.top, control.top)).toBeLessThan(Math.min(row.bottom, control.bottom));
        expect(textWidth).toBeLessThanOrEqual(available);
      } else {
        expect(control.top).toBeGreaterThanOrEqual(row.bottom);
      }
    }
    await expect(executionId).toHaveValue("run-eclipse-2026-12-23-001");
    await expect(executionTime).toHaveValue("2026-12-23T13:00:00Z");
    await expect(scenario).toHaveValue("nominal_to_nominal_rejection");
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.offsetWidth)).toBe(0);
  }
});
