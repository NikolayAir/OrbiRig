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
        };
      });

      const before = await measure();
      expect(before.editor.left >= before.fields.right).toBe(layout !== "stacked");
      expect(before.label.left).toBeCloseTo(before.editor.left, 0);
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
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
    }
  });
}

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
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
  }
});
