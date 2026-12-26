import { expect, test, type Locator } from "@playwright/test";

import { chooseTheme, themeControl } from "./appearance-support";
import { visibleTextContrast } from "./contrast-support";
import { chooseExample } from "./example-support";

test("uses System and Medium before React loads when stored choices are invalid", async ({ page }) => {
  await page.route("**/src/main.tsx", route => route.abort());
  await page.addInitScript(() => {
    localStorage.setItem("orbirig-color-theme", "invalid");
    localStorage.setItem("orbirig-text-size", "invalid");
  });

  const root = page.locator("html");
  for (const [system, theme, background] of [
    ["light", "day", "rgb(240, 239, 245)"],
    ["dark", "night", "rgb(16, 16, 25)"],
  ] as const) {
    await page.emulateMedia({ colorScheme: system });
    await page.goto("/");
    await expect(root).toHaveAttribute("data-theme", theme);
    await expect(root).toHaveCSS("color-scheme", system);
    await expect(root).toHaveCSS("background-color", background);
    await expect(root).toHaveCSS("font-size", "16px");
    await expect(themeControl(page)).toHaveCount(0);
  }

  await page.unroute("**/src/main.tsx");
  await page.reload();
  await expect(themeControl(page)).toHaveAccessibleName("Colour theme: System");
  await expect(page.getByRole("combobox", { name: "Text size" })).toHaveValue("medium");
});

test("tracks OS changes only while System is selected", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/");
  const root = page.locator("html");
  const theme = themeControl(page);
  await expect(theme).toHaveAccessibleName("Colour theme: System");

  await page.emulateMedia({ colorScheme: "dark" });
  await expect(root).toHaveCSS("color-scheme", "dark");
  await expect(theme).toHaveAccessibleName("Colour theme: System");
  await expect(theme).toHaveAccessibleDescription("Switch to Day.");
  const systemIcon = await theme.locator("svg").innerHTML();
  await theme.press("Enter");
  await expect(theme).toBeFocused();
  await expect(theme).toHaveCSS("outline-style", "solid");
  await expect(root).toHaveCSS("color-scheme", "light");
  await page.reload();
  await expect(theme).toHaveAccessibleName("Colour theme: Day");
  await expect(root).toHaveCSS("color-scheme", "light");

  await expect(theme).toHaveAccessibleDescription("Switch to Night.");
  const dayDisc = theme.locator("svg circle");
  await expect(dayDisc).toHaveAttribute("r", "5.15");
  await expect(dayDisc).toHaveCSS("fill", "none");
  await expect(dayDisc).toHaveCSS("stroke", await theme.evaluate(button => getComputedStyle(button).color));
  const dayIcon = await theme.locator("svg").innerHTML();
  await theme.press("Space");
  await expect(theme).toBeFocused();
  await expect(theme).toHaveAccessibleName("Colour theme: Night");
  await expect(theme).toHaveAccessibleDescription("Switch to System.");
  const nightIcon = await theme.locator("svg").innerHTML();
  expect(new Set([systemIcon, dayIcon, nightIcon]).size).toBe(3);
  await page.emulateMedia({ colorScheme: "light" });
  await expect(root).toHaveCSS("color-scheme", "dark");
  await page.route("**/src/main.tsx", route => route.abort());
  await page.reload();
  await expect(root).toHaveCSS("background-color", "rgb(16, 16, 25)");
  await expect(theme).toHaveCount(0);
  await page.unroute("**/src/main.tsx");

  await page.reload();
  await expect(theme).toHaveAccessibleName("Colour theme: Night");
  await theme.click();
  await expect(theme).toHaveAccessibleName("Colour theme: System");
  await expect(root).toHaveCSS("color-scheme", "light");
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(root).toHaveCSS("color-scheme", "dark");
});

test("applies appearance choices on the current page when browser storage is blocked", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, "localStorage", {
      get() { throw new DOMException("Storage denied", "SecurityError"); },
    });
  });
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/");
  const root = page.locator("html");
  const theme = themeControl(page);

  const size = page.getByRole("combobox", { name: "Text size" });
  await expect(theme).toHaveAccessibleName("Colour theme: System");
  await expect(size).toHaveValue("medium");
  await expect(root).toHaveCSS("color-scheme", "dark");
  await chooseTheme(page, "day");
  await size.selectOption("large");
  await expect(root).toHaveCSS("color-scheme", "light");
  await expect(root).toHaveCSS("font-size", "18px");

  await page.reload();
  await expect(theme).toHaveAccessibleName("Colour theme: System");
  await expect(size).toHaveValue("medium");
  await expect(root).toHaveCSS("color-scheme", "dark");
  await expect(root).toHaveCSS("font-size", "16px");
});

async function expectReadable(control: Locator, backgroundSelector?: string) {
  await expect(control).toBeVisible();
  const ratios = await control.evaluateAll(visibleTextContrast, backgroundSelector);
  expect(ratios).toHaveLength(1);
  const [ratio] = ratios;
  expect(ratio).toBeGreaterThanOrEqual(4.5);
}

for (const size of ["small", "medium", "large"]) {
  test(`keeps all field help readable and contained with ${size} text`, async ({ page }) => {
    await page.goto("/");
    await page.getByRole("combobox", { name: "Text size" }).selectOption(size);
    for (const palette of ["day", "night"]) {
      await chooseTheme(page, palette);
      for (const [width, scale] of [[1440, 100], [393, 100], [320, 200]]) {
        await page.setViewportSize({ width, height: 900 });
        await page.locator("html").evaluate((root, scale) => {
          root.style.fontSize = `calc(${scale}% * var(--text-scale))`;
        }, scale);
        for (const [workflow, fields] of [
          ["Verify observation", ["Execution ID", "Execution time (UTC)", "Scenario", "Observation evidence JSON"]],
          ["Inspect evidence", ["Evidence JSON"]],
        ] as const) {
          await page.getByRole("button", { name: `Show ${workflow}` }).click();
          await page.mouse.move(0, 0);
          for (const field of fields) {
            const help = page.getByRole("button", { name: `About ${field}`, exact: true });
            await help.focus();
            const tooltip = page.getByRole("tooltip");
            await expectReadable(tooltip);
            await expect(tooltip).toHaveCSS("font-weight", "400");
            const bounds = await tooltip.evaluate(element => ({
              left: element.getBoundingClientRect().left,
              right: element.getBoundingClientRect().right,
              fits: element.scrollWidth <= element.clientWidth,
            }));
            expect(bounds.left).toBeGreaterThanOrEqual(0);
            expect(bounds.right).toBeLessThanOrEqual(width);
            expect(bounds.fits).toBe(true);
            await page.keyboard.press("Escape");
            await expect(tooltip).toHaveCount(0);
            await expect(help).toBeFocused();
          }
        }
      }
    }
  });
}

test("keeps workflow guidance, navigation and actions readable across themes", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto("/");
  const workflows = [
    ["Verify observation", "verification"], ["Inspect evidence", "inspection"],
    ["Simulation Lab", "simulation"], ["Telemetry investigation", "telemetry"],
  ] as const;
  for (const palette of ["day", "night"]) {
    await chooseTheme(page, palette);
    for (const [workflow, id] of workflows) {
      await page.getByRole("button", { name: "Show " + workflow }).click();
      await page.mouse.move(0, 0);
      const panel = page.locator("#" + id + "-workflow");
      const readable = page.locator(
        ".header-layout > .check-flow strong, .header-layout > .check-flow .check-flow-description, .workflow-choice > span, .workflow-choice > small",
      );
      const ratios = await readable.evaluateAll(visibleTextContrast);
      expect(ratios).toHaveLength(16);
      for (const ratio of ratios) expect(ratio).toBeGreaterThanOrEqual(4.5);

      const active = page.locator('.workflow-choice[aria-pressed="true"]');
      const colour = (element: Locator) => element.evaluate(node => getComputedStyle(node).backgroundColor);
      expect(await colour(active)).toBe(await colour(panel));
      expect(await colour(active)).not.toBe(await colour(page.locator(".workflow-switcher")));
      const primary = panel.locator(".primary-action");
      const secondary = panel.locator(".secondary-action").first();
      await expectReadable(primary);
      await expectReadable(secondary);
      expect(await colour(primary)).not.toBe(await colour(secondary));
      await secondary.hover();
      await expectReadable(secondary);
      await page.keyboard.press("Tab");
      await secondary.focus();
      await expectReadable(secondary);
      await expect(secondary).toHaveCSS("outline-style", "solid");
    }
  }
});

for (const palette of ["day", "night"]) {
  test(`keeps the header, forms, help and evidence feedback readable in ${palette}`, async ({ page, browserName }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/");
    const theme = themeControl(page);
    await chooseTheme(page, palette);
    await expect(page.locator("html")).toHaveAttribute("data-theme", palette);

    const versionLabel = page.locator(".brand-version");
    await expectReadable(versionLabel);
    // The brand uses the Day muted text colour.
    const versionColour = palette === "day"
      ? await page.locator(".brand").evaluate(element => getComputedStyle(element).color)
      : "rgb(124, 138, 153)";
    await expect(versionLabel).toHaveCSS("color", versionColour);
    await expectReadable(theme);
    const scenario = page.getByRole("combobox", { name: "Scenario" });
    const scenarioLabel = page.locator(".scenario-select-label");
    await expect(scenario).toBeVisible();
    if (await scenarioLabel.isVisible()) {
      await expect(scenarioLabel).toHaveText(await scenario.locator("option:checked").innerText());
      await expectReadable(scenarioLabel, "#verification-scenario");
    } else {
      await expectReadable(scenario);
    }
    const editor = page.getByRole("textbox", { name: "Observation evidence JSON" });
    await expectReadable(editor);
    const fieldHelp = page.getByRole("button", { name: "About Execution ID" });
    await fieldHelp.focus();
    await expectReadable(page.getByRole("tooltip"));
    await page.keyboard.press("Escape");
    await expect(page.getByRole("tooltip")).toHaveCount(0);
    await expect(fieldHelp).toBeFocused();

    const load = page.getByRole("button", { name: "Load example", exact: true });
    await load.click();
    await expectReadable(page.getByRole("button", { name: "Standard example" }));
    const failing = page.getByRole("button", { name: "Failing example" });
    await expectReadable(failing);
    const tab = browserName === "webkit" && process.platform === "darwin" ? "Alt+Tab" : "Tab";
    await page.keyboard.press(tab);
    await expect(page.getByRole("button", { name: "Standard example" })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(load).toBeFocused();
    await expect(load).toHaveAttribute("aria-expanded", "false");

    await chooseExample(page);
    const verify = page.getByRole("button", { name: "Verify observation", exact: true });
    await expectReadable(verify);
    await verify.click();
    const result = page.getByRole("region", { name: "Verified execution", exact: true });
    await expectReadable(result.locator(".result-heading .outcome-badge[data-outcome=PASS]"));
    await expectReadable(verify);

    await chooseExample(page, "Failing example");
    await verify.click();
    await expectReadable(result.locator(".result-heading .outcome-badge[data-outcome=FAIL]"));
    const observed = await editor.inputValue();
    await chooseTheme(page, palette === "day" ? "night" : "day");
    await expect(result.locator(".result-heading .outcome-badge")).toHaveAttribute("data-outcome", "FAIL");
    await expect(editor).toHaveValue(observed);
    await chooseTheme(page, palette);

    const browserHelp = page.getByRole("button", { name: "Browser guide" });
    await browserHelp.click();
    await expectReadable(page.getByRole("dialog", { name: "How it works" }));
    await page.keyboard.press("Escape");
    await expect(browserHelp).toBeFocused();

    await page.getByRole("button", { name: "Show Inspect evidence" }).click();
    await page.getByRole("radio", { name: "Verified execution", exact: true }).check();
    const inspect = page.getByRole("button", { name: "Inspect evidence", exact: true });
    await chooseExample(page, "Failing example");
    await inspect.click();
    await expectReadable(result.locator(".result-heading .outcome-badge[data-outcome=FAIL]"));
    await expect(result.locator(".result-context .status-icon")).toBeVisible();
    await expect(result.locator(".result-heading .outcome-badge .status-icon")).toBeVisible();
    await expectReadable(result.getByRole("button", { name: "Download evidence JSON" }));
    await expect(page.getByRole("alert")).toHaveCount(0);

    await chooseExample(page, "Altered example");
    await inspect.click();
    await expectReadable(page.getByRole("alert").filter({ hasText: "Invalid evidence" }));
    await expect(page.getByRole("alert").locator(".status-icon")).toBeVisible();
    await expect(result).toHaveCount(0);
  });
}

test("keeps Night radio outlines theme-matched and the selected indicator native", async ({ page }) => {
  await page.goto("/");
  await chooseTheme(page, "night");
  await page.getByRole("button", { name: "Show Inspect evidence", exact: true }).click();
  const group = page.getByRole("group", { name: "Evidence type", exact: true });
  const observation = group.getByRole("radio", { name: "Observation", exact: true });
  const execution = group.getByRole("radio", { name: "Verified execution", exact: true });
  const sequence = group.getByRole("radio", { name: "Verified execution sequence", exact: true });
  const editor = page.getByRole("textbox", { name: "Evidence JSON", exact: true });
  const border = await editor.evaluate(element => getComputedStyle(element).borderTopColor);

  await expect(observation).toBeChecked();
  await expect(observation).toHaveCSS("appearance", "auto");
  for (const radio of [execution, sequence]) {
    await expect(radio).toHaveCSS("appearance", "none");
    await expect(radio).toHaveCSS("border-top-color", border);
    await expect(radio).toHaveCSS("background-color",
      await radio.locator("..").evaluate(element => getComputedStyle(element).backgroundColor));
  }
  await observation.focus();
  await page.keyboard.press("ArrowDown");
  await expect(execution).toBeChecked();
  await expect(execution).toBeFocused();
  await expect(execution).toHaveCSS("appearance", "auto");
  await expect(execution.locator("..")).toHaveCSS("outline-style", "solid");
  await expect(observation).toHaveCSS("appearance", "none");

  await chooseTheme(page, "day");
  for (const radio of [observation, execution, sequence]) await expect(radio).toHaveCSS("appearance", "auto");
  await chooseTheme(page, "night");
  await page.emulateMedia({ forcedColors: "active" });
  for (const radio of [observation, execution, sequence]) await expect(radio).toHaveCSS("appearance", "auto");
  await expect(execution).toBeChecked();
});

test("keeps sequence and member status icons readable across themes and text sizes", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/");
  await page.getByRole("button", { name: "Show Inspect evidence" }).click();
  await page.getByRole("radio", { name: "Verified execution sequence", exact: true }).check();
  await chooseExample(page, "Failing example");
  await page.getByRole("button", { name: "Inspect evidence", exact: true }).click();
  const result = page.getByRole("region", { name: "Verified execution sequence", exact: true });
  const badges = [
    result.locator('.result-heading .outcome-badge[data-outcome="FAIL"]'),
    result.locator(".sequence-member .outcome-badge").first(),
    result.locator(".continuity-boundary .outcome-badge").first(),
  ];
  const size = page.getByRole("combobox", { name: "Text size" });
  for (const [palette, scheme] of [["day", "light"], ["night", "dark"], ["system", "light"], ["system", "dark"]] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await chooseTheme(page, palette);
    await expect(page.locator("html")).toHaveAttribute("data-theme", scheme === "dark" ? "night" : "day");
    for (const textSize of ["small", "medium", "large"]) {
      await size.selectOption(textSize);
      for (const badge of badges) {
        await expectReadable(badge);
        const icon = badge.locator(".status-icon");
        await expect(icon).toBeVisible();
        await expect(icon).toHaveAttribute("aria-hidden", "true");
        await expect(icon).toHaveAttribute("focusable", "false");
        const { width, textSize: labelSize } = await icon.evaluate(element => ({
          width: element.getBoundingClientRect().width,
          textSize: parseFloat(getComputedStyle(element.parentElement!).fontSize),
        }));
        expect(width).toBeGreaterThan(labelSize);
        await expect(badge.locator("span.visually-hidden")).toHaveText(/: (PASS|FAIL)$/);
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.offsetWidth)).toBe(0);
    }
  }
});

const fontSize = (locator: Locator) => locator.evaluate(element => parseFloat(getComputedStyle(element).fontSize));

test("scales the heading, fields, examples and help with a persistent text size", async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 800 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  const size = page.getByRole("combobox", { name: "Text size" });
  const theme = themeControl(page);
  await expect(size).toHaveValue("medium");
  await chooseTheme(page, "night");

  const heading = page.getByRole("heading", { name: "Verify recorded command results" });
  const scenario = page.getByRole("combobox", { name: "Scenario" });
  const editor = page.getByRole("textbox", { name: "Observation evidence JSON" });
  const examples = page.getByRole("button", { name: "Load example", exact: true });
  const helpTrigger = page.getByRole("button", { name: "Browser guide" });
  const help = page.getByRole("dialog", { name: "How it works" });
  const controlIcons = [
    theme.locator("svg"),
    size.locator("..").locator("svg"),
    page.getByRole("button", { name: "Show Verify observation" }).locator("svg"),
    page.getByRole("button", { name: "Open JSON file" }).locator("svg"),
    page.getByRole("link", { name: "Documentation (opens in a new tab)", exact: true }).locator("svg"),
    helpTrigger.locator("svg"),
  ];
  const iconWidth = (icon: Locator) => icon.evaluate(element => element.getBoundingClientRect().width);
  let previous: number[] = [];
  let iconProportions: number[] = [];
  for (const [choice, pixels] of [["small", 15], ["medium", 16], ["large", 18]] as const) {
    await size.selectOption(choice);
    await expect(page.locator("html")).toHaveCSS("font-size", pixels + "px");
    await expect(theme).toHaveAccessibleName("Colour theme: Night");
    await examples.click();
    const option = page.getByRole("button", { name: "Standard example" });
    const fields = await Promise.all([heading, scenario, editor, option].map(fontSize));
    await page.keyboard.press("Escape");
    const widths = await Promise.all(controlIcons.map(iconWidth));
    await helpTrigger.click();
    widths.push(await iconWidth(help.getByRole("button", { name: "Close", exact: true }).locator("svg")));
    const proportions = widths.map(width => width / pixels);
    for (const [index, proportion] of proportions.entries()) {
      expect(proportion).toBeGreaterThanOrEqual(1.1);
      if (iconProportions.length) expect(proportion).toBeCloseTo(iconProportions[index], 2);
    }
    iconProportions = proportions;
    const computedSizes = [...fields, await fontSize(help)];
    for (const [index, priorSize] of previous.entries()) {
      expect(computedSizes[index]).toBeGreaterThan(priorSize);
    }
    previous = computedSizes;
    await page.keyboard.press("Escape");
    await expect(helpTrigger).toBeFocused();
  }

  await page.route("**/src/main.tsx", route => route.abort());
  await page.reload();
  await expect(page.locator("html")).toHaveCSS("font-size", "18px");
  await expect(size).toHaveCount(0);
  await page.unroute("**/src/main.tsx");
  await page.reload();
  await expect(size).toHaveValue("large");
  await expect(theme).toHaveAccessibleName("Colour theme: Night");
  await size.selectOption("small");
  await page.reload();
  await expect(size).toHaveValue("small");
  await expect(page.locator("html")).toHaveCSS("font-size", "15px");
});

test("keeps edited observations and open sequence details when appearance changes", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await chooseExample(page);
  const draft = page.getByRole("textbox", { name: "Execution ID", exact: true });
  await draft.fill("local-draft");

  const inspect = page.getByRole("button", { name: "Show Inspect evidence" });
  await inspect.click();
  const type = page.getByRole("radio", { name: "Verified execution sequence", exact: true });
  await type.check();
  await chooseExample(page, "Failing example");
  const editor = page.getByRole("textbox", { name: "Evidence JSON", exact: true });
  const evidence = await editor.inputValue();
  await page.getByRole("button", { name: "Inspect evidence", exact: true }).click();
  const result = page.getByRole("region", { name: "Verified execution sequence", exact: true });
  const outcome = result.locator(".result-heading .outcome-badge[data-outcome=FAIL]");
  await expect(outcome).toBeVisible();
  const before = await fontSize(outcome);
  const member = result.getByRole("article", { name: "Member 1", exact: true });
  const toggle = member.getByRole("button", { name: "Show details for member 1" });
  await toggle.click();

  await chooseTheme(page, "night");
  await page.getByRole("combobox", { name: "Text size" }).selectOption("large");
  await expect(outcome).toBeVisible();
  expect(await fontSize(outcome)).toBeGreaterThan(before);
  await expect(inspect).toHaveAttribute("aria-pressed", "true");
  await expect(type).toBeChecked();
  await expect(editor).toHaveValue(evidence);
  await expect(member.getByRole("button", { name: "Hide details for member 1" })).toHaveAttribute("aria-expanded", "true");

  await page.getByRole("button", { name: "Show Verify observation" }).click();
  await expect(draft).toHaveValue("local-draft");
});

test("keeps the active help tab, disclosure and focus through a System palette change", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
  await page.goto("/");
  const trigger = page.getByRole("button", { name: "CLI guide" });
  await trigger.click();
  const help = page.getByRole("dialog", { name: "How it works" });
  const section = help.locator("summary", { hasText: "Understanding CLI results and exit codes" });
  await section.press("Enter");
  await expect(section.locator("..")).toHaveAttribute("open", "");

  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  await expect(help).toHaveCSS("color-scheme", "dark");
  await expect(help.getByRole("tab", { name: "From the command line" })).toHaveAttribute("aria-selected", "true");
  await expect(section.locator("..")).toHaveAttribute("open", "");
  await expect(section).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
});
