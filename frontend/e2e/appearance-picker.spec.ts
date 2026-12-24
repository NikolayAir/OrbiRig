import { expect, test, type Locator } from "@playwright/test";

function supportsAppearancePicker() {
  return CSS.supports("appearance", "base-select") &&
    CSS.supports("selector(::picker(select))") &&
    CSS.supports("position-try-fallbacks", "--centre-appearance-picker");
}

function isPickerOpen(select: Locator) {
  return select.evaluate(element => element.matches(":open"));
}

test("appearance lists use the active palette and support keyboard selection", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  const theme = page.getByRole("combobox", { name: "Color theme", exact: true });
  const size = page.getByRole("combobox", { name: "Text size", exact: true });
  const enhanced = await page.evaluate(supportsAppearancePicker);
  await expect(theme).toHaveCSS("appearance", enhanced ? "base-select" : "none");
  await expect(size).toHaveCSS("appearance", enhanced ? "base-select" : "none");

  if (!enhanced) {
    await theme.selectOption("night");
    await size.selectOption("large");
    await expect(page.locator("html")).toHaveAttribute("data-theme", "night");
    await expect(page.locator("html")).toHaveAttribute("data-text-size", "large");
    return;
  }

  const triggerWidth = (await theme.boundingBox())!.width;
  for (const palette of ["day", "night"]) {
    await theme.selectOption(palette);
    await expect(page.locator("html")).toHaveAttribute("data-theme", palette);
    expect((await theme.boundingBox())!.width).toBeCloseTo(triggerWidth, 0);
    const surface = await page.getByRole("region", { name: "Verify observation", exact: true })
      .evaluate(element => getComputedStyle(element).backgroundColor);

    for (const select of [theme, size]) {
      const original = await select.inputValue();
      await select.press("Space");
      await expect.poll(() => isPickerOpen(select)).toBe(true);
      const menu = await select.evaluate((element: HTMLSelectElement) => ({
        background: getComputedStyle(element, "::picker(select)").backgroundColor,
        arrow: getComputedStyle(element, "::picker-icon").display,
        triggerBottom: element.getBoundingClientRect().bottom,
        options: Array.from(element.options, option => option.getBoundingClientRect().toJSON()),
      }));
      expect(menu).toMatchObject({ background: surface, arrow: "none" });
      expect(menu.options[0].top - menu.triggerBottom).toBeGreaterThanOrEqual(0);
      expect(menu.options[0].top - menu.triggerBottom).toBeLessThan(16);
      for (const option of menu.options) {
        expect(option.height).toBeGreaterThanOrEqual(28);
        expect(option.height).toBeLessThanOrEqual(32);
        expect(option.left).toBeGreaterThanOrEqual(0);
        expect(option.right).toBeLessThanOrEqual(1440);
      }

      await page.keyboard.press(original === "night" ? "ArrowUp" : "ArrowDown");
      await page.keyboard.press("Escape");
      await expect.poll(() => isPickerOpen(select)).toBe(false);
      await expect(select).toHaveValue(original);
      await expect(select).toBeFocused();
      await expect(select).toHaveCSS("outline-style", "solid");
    }
  }

  await size.press("Space");
  await expect.poll(() => isPickerOpen(size)).toBe(true);
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(size).toHaveValue("large");
  await page.reload();
  await expect(size).toHaveValue("large");
});

test("appearance lists use native controls on very short viewports", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 140 });
  await page.goto("/");
  const root = page.locator("html");
  const theme = page.getByRole("combobox", { name: "Color theme", exact: true });
  const size = page.getByRole("combobox", { name: "Text size", exact: true });
  await root.evaluate(element => { element.style.fontSize = "calc(200% * var(--text-scale))"; });
  await theme.selectOption("night");
  await size.selectOption("large");
  await expect(root).toHaveAttribute("data-theme", "night");
  await expect(root).toHaveCSS("font-size", "36px");
  await expect(theme).toHaveCSS("appearance", "none");
  await expect(size).toHaveCSS("appearance", "none");
  expect(await root.evaluate(element => element.scrollWidth - (element as HTMLElement).offsetWidth)).toBe(0);
});

test("themed options fit and respond to touch at narrow widths and enlarged text", async ({ browser, browserName, baseURL }) => {
  const context = await browser.newContext({ baseURL, hasTouch: true, isMobile: browserName !== "firefox" });
  try {
    const page = await context.newPage();
    await page.goto("/");
    test.skip(!await page.evaluate(supportsAppearancePicker), "Customisable selects unavailable in this engine");
    const root = page.locator("html");
    const theme = page.getByRole("combobox", { name: "Color theme", exact: true });
    const size = page.getByRole("combobox", { name: "Text size", exact: true });

    for (const [width, height, fontSize, initialSize, expectedSize] of [
      [320, 568, "", "large", "18px"],
      [393, 852, "", "medium", "16px"],
      [440, 956, "", "medium", "16px"],
      [561, 225, "calc(200% * var(--text-scale))", "large", "36px"],
    ] as const) {
      await page.setViewportSize({ width, height });
      await root.evaluate((element, value) => { element.style.fontSize = value; }, fontSize);
      await theme.selectOption("night");
      await size.selectOption(initialSize);
      await expect(root).toHaveCSS("font-size", expectedSize);
      expect(await root.evaluate(element => element.scrollWidth - (element as HTMLElement).offsetWidth)).toBe(0);

      for (const [select, label] of [[theme, "Day"], [size, initialSize === "large" ? "Medium" : "Large"]] as const) {
        await expect(select).toHaveCSS("color", "rgba(0, 0, 0, 0)");
        await select.tap();
        await expect.poll(() => isPickerOpen(select)).toBe(true);
        const options = await select.evaluate((element: HTMLSelectElement) =>
          Array.from(element.options, option => option.getBoundingClientRect().toJSON()));
        for (const option of options) {
          expect(option.height).toBeGreaterThanOrEqual(44);
          expect(option.top).toBeGreaterThanOrEqual(0);
          expect(option.bottom).toBeLessThanOrEqual(height);
          expect(option.left).toBeGreaterThanOrEqual(0);
          expect(option.right).toBeLessThanOrEqual(width);
        }
        const choice = select.getByRole("option", { name: label, exact: true });
        await expect(choice).not.toHaveCSS("color", "rgba(0, 0, 0, 0)");
        await choice.tap();
        await expect(select).toHaveValue(label.toLowerCase());
      }
    }
  } finally {
    await context.close();
  }
});

test("Scenario and Fault profile lists match the appearance lists and support the keyboard", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  const enhanced = await page.evaluate(supportsAppearancePicker);
  const theme = page.getByRole("combobox", { name: "Color theme", exact: true });
  const scenario = page.getByRole("combobox", { name: "Scenario", exact: true });
  const appearance = enhanced ? "base-select" : "none";
  await expect(scenario).toHaveCSS("appearance", appearance);

  for (const palette of ["day", "night"]) {
    await theme.selectOption(palette);
    await page.getByRole("button", { name: "Show Verify observation" }).click();
    const verification = await formList(scenario, enhanced);
    await page.getByRole("button", { name: "Show Simulation Lab" }).click();
    const fault = page.getByRole("combobox", { name: "Fault profile", exact: true });
    await expect(fault).toHaveCSS("appearance", appearance);
    const lab = await formList(fault, enhanced);
    if (!enhanced) continue;

    await theme.press("Space");
    await expect.poll(() => isPickerOpen(theme)).toBe(true);
    const reference = await theme.evaluate((element: HTMLSelectElement) => {
      const style = getComputedStyle(element, "::picker(select)");
      return { background: style.backgroundColor, border: style.borderColor, radius: style.borderRadius };
    });
    await page.keyboard.press("Escape");
    for (const list of [verification, lab]) expect(list!.style).toEqual(reference);
  }

  if (!enhanced) return;
  const fault = page.getByRole("combobox", { name: "Fault profile", exact: true });
  await fault.press("Space");
  await expect.poll(() => isPickerOpen(fault)).toBe(true);
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(fault).toHaveValue("payload_stuck_on");
  await expect(fault).toBeFocused();
  const hint = "Payload draws power after SAFE entry.";
  await expect(fault).toHaveAccessibleDescription(hint);
  await expect(page.getByText(hint, { exact: true })).toBeVisible();
});

test("scenario names stay readable with enlarged text", async ({ page }) => {
  await page.goto("/");
  const root = page.locator("html");
  const scenario = page.getByRole("combobox", { name: "Scenario", exact: true });
  const label = page.locator(".scenario-select-label");
  const names = ["Select a supported scenario", "NOMINAL to SAFE", "NOMINAL to NOMINAL rejection", "SAFE to NOMINAL"];

  for (const [width, height, size, scale, font] of [
    [800, 900, "medium", 100, "Verdana, sans-serif"],
    [860, 900, "medium", 100, "Verdana, sans-serif"],
    [1266, 900, "medium", 100, "Verdana, sans-serif"],
    [1440, 900, "large", 100, ""],
    [2560, 1440, "medium", 200, "Verdana, sans-serif"],
    [1700, 900, "medium", 200, "monospace"],
    [1750, 900, "medium", 200, "monospace"],
    [744, 1133, "large", 100, ""],
    [320, 640, "medium", 200, ""],
    [320, 640, "large", 200, ""],
  ] as const) {
    await page.setViewportSize({ width, height });
    await page.getByRole("combobox", { name: "Text size", exact: true }).selectOption(size);
    await root.evaluate((element, { scale, font }) => {
      element.style.fontSize = `calc(${scale}% * var(--text-scale))`;
      element.style.fontFamily = font;
    }, { scale, font });
    await scenario.selectOption("nominal_to_nominal_rejection");
    await expect(scenario).toHaveValue("nominal_to_nominal_rejection");
    expect(await scenario.getByRole("option").allTextContents()).toEqual(names);
    expect(await root.evaluate(element => element.scrollWidth - (element as HTMLElement).offsetWidth)).toBe(0);

    const chosen = await scenario.evaluate((element: HTMLSelectElement) => {
      const style = getComputedStyle(element);
      const canvas = document.createElement("canvas");
      const context = canvas.getContext("2d")!;
      context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
      const textWidth = context.measureText(element.selectedOptions[0].textContent!).width;
      const availableWidth = element.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
      return {
        enhanced: style.appearance === "base-select",
        availableWidth,
        textWidth,
        contentHeight: element.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom),
        fontSize: parseFloat(style.fontSize),
        overflow: element.scrollWidth - element.clientWidth,
        colour: style.color,
      };
    });
    // A clipped single-line trigger can have no scroll overflow. Its content
    // must also have enough height for at least the number of lines required.
    expect(chosen.overflow).toBeLessThanOrEqual(1);
    expect(chosen.contentHeight).toBeGreaterThanOrEqual(
      Math.ceil(chosen.textWidth / chosen.availableWidth) * chosen.fontSize - 1,
    );

    if (chosen.enhanced) {
      await expect(label).toBeHidden();
      await scenario.press("Space");
      await expect.poll(() => isPickerOpen(scenario)).toBe(true);
      const options = await scenario.evaluate((element: HTMLSelectElement) => Array.from(element.options, option => {
        const range = document.createRange();
        range.selectNodeContents(option);
        const box = option.getBoundingClientRect();
        return {
          left: box.left,
          right: box.right,
          overflow: option.scrollWidth - option.clientWidth,
          textFits: [...range.getClientRects()].every(rect =>
            rect.left >= box.left - 1 && rect.right <= box.right + 1
            && rect.top >= box.top - 1 && rect.bottom <= box.bottom + 1),
        };
      }));
      for (const option of options) {
        expect(option.left).toBeGreaterThanOrEqual(0);
        expect(option.right).toBeLessThanOrEqual(width);
        expect(option.overflow).toBeLessThanOrEqual(1);
        expect(option.textFits).toBe(true);
      }
      await page.keyboard.press("ArrowDown");
      await page.keyboard.press("Enter");
    } else {
      await expect(label).toHaveAttribute("aria-hidden", "true");
      await expect(label).toHaveText(names[2]);
      await expect(label).toBeVisible();
      expect(chosen.colour).toBe("rgba(0, 0, 0, 0)");
      const textFits = await label.evaluate(element => {
        const style = getComputedStyle(element);
        const box = element.getBoundingClientRect();
        const range = document.createRange();
        range.selectNodeContents(element);
        return [...range.getClientRects()].every(rect =>
          rect.left >= box.left + parseFloat(style.paddingLeft)
          && rect.right <= box.right - parseFloat(style.paddingRight) + 1
          && rect.top >= box.top && rect.bottom <= box.bottom);
      });
      expect(textFits).toBe(true);
      // Firefox on macOS leaves arrow-key handling to the native menu.
      await scenario.press("End");
    }
    await expect(scenario).toHaveValue("safe_to_nominal_mode");
    await expect(scenario).toBeFocused();
    if (!chosen.enhanced) await expect(label).toHaveText(names[3]);
  }

  await page.emulateMedia({ forcedColors: "active" });
  if (await page.evaluate(() => matchMedia("(forced-colors: active)").matches)) {
    await scenario.selectOption("nominal_to_nominal_rejection");
    await expect(label).toBeVisible();
    await expect(label).toHaveText(names[2]);
    await expect(scenario).toHaveCSS("text-indent", "100%");
    const arrow = await label.evaluate(element => getComputedStyle(element.parentElement!, "::after").borderRightStyle);
    expect(arrow).toBe("solid");
    await scenario.focus();
    await expect(scenario).toHaveCSS("outline-style", "solid");
  }
});

async function formList(select: Locator, enhanced: boolean) {
  if (!enhanced) return null;
  const original = await select.inputValue();
  await select.press("Space");
  await expect.poll(() => isPickerOpen(select)).toBe(true);
  const list = await select.evaluate((element: HTMLSelectElement) => {
    const style = getComputedStyle(element, "::picker(select)");
    const trigger = element.getBoundingClientRect();
    const options = Array.from(element.options, option => option.getBoundingClientRect());
    return {
      style: { background: style.backgroundColor, border: style.borderColor, radius: style.borderRadius },
      arrow: getComputedStyle(element, "::picker-icon").display,
      // The list opens below its field, or above it near the bottom of the viewport.
      gap: options[0].top >= trigger.bottom
        ? options[0].top - trigger.bottom
        : trigger.top - options[options.length - 1].bottom,
      top: options[0].top,
      bottom: options[options.length - 1].bottom,
      viewport: window.innerHeight,
      left: Math.min(...options.map(option => option.left)) - trigger.left,
      widest: Math.max(...options.map(option => option.right)) - trigger.left,
      triggerWidth: trigger.width,
    };
  });
  expect(list.arrow).toBe("none");
  expect(list.gap).toBeGreaterThanOrEqual(0);
  expect(list.gap).toBeLessThan(16);
  expect(list.top).toBeGreaterThanOrEqual(0);
  expect(list.bottom).toBeLessThanOrEqual(list.viewport);
  expect(list.left).toBeGreaterThanOrEqual(0);
  expect(list.left).toBeLessThan(12);
  expect(list.widest).toBeGreaterThan(list.triggerWidth - 16);
  await select.press("ArrowDown");
  await select.press("Escape");
  await expect.poll(() => isPickerOpen(select)).toBe(false);
  await expect(select).toHaveValue(original);
  await expect(select).toBeFocused();
  return list;
}

test("form lists stay within narrow viewports and respond to touch with enlarged text", async ({ browser, browserName, baseURL }) => {
  const context = await browser.newContext({ baseURL, hasTouch: true, isMobile: browserName !== "firefox" });
  try {
    const page = await context.newPage();
    await page.goto("/");
    test.skip(!await page.evaluate(supportsAppearancePicker), "Customisable selects unavailable in this engine");
    await page.setViewportSize({ width: 320, height: 640 });
    await page.getByRole("combobox", { name: "Text size", exact: true }).selectOption("large");
    await page.getByRole("button", { name: "Show Simulation Lab" }).click();
    const fault = page.getByRole("combobox", { name: "Fault profile", exact: true });
    await fault.scrollIntoViewIfNeeded();
    await fault.tap();
    await expect.poll(() => isPickerOpen(fault)).toBe(true);
    const options = await fault.evaluate((element: HTMLSelectElement) =>
      Array.from(element.options, option => option.getBoundingClientRect().toJSON()));
    for (const option of options) {
      expect(option.height).toBeGreaterThanOrEqual(44);
      expect(option.top).toBeGreaterThanOrEqual(0);
      expect(option.bottom).toBeLessThanOrEqual(640);
      expect(option.left).toBeGreaterThanOrEqual(0);
      expect(option.right).toBeLessThanOrEqual(320);
    }
    await fault.getByRole("option", { name: "Stale telemetry", exact: true }).tap();
    await expect(fault).toHaveValue("stale_telemetry");
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.offsetWidth)).toBe(0);
  } finally {
    await context.close();
  }
});
