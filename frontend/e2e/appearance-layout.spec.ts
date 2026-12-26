import { expect, test, type Locator } from "@playwright/test";

import { chooseTheme, themeControl } from "./appearance-support";

async function expectWorkflowHeadingLayout(panel: Locator) {
  const { row, title, button, words, fullTitleWidth, gap } = await panel.evaluate(element => {
    const headingRow = element.querySelector(".workflow-heading")!;
    const heading = headingRow.querySelector("h2")!;
    const text = heading.firstChild as Text;
    const range = document.createRange();
    const words = [...text.data.matchAll(/\S+/g)].map(word => {
      range.setStart(text, word.index);
      range.setEnd(text, word.index + word[0].length);
      return [...range.getClientRects()].map(rect => rect.toJSON());
    });

    // Measure the full text in the same font without changing the layout.
    const unwrapped = document.createElement("span");
    unwrapped.style.cssText = "position: absolute; visibility: hidden; white-space: nowrap;";
    unwrapped.textContent = text.data;
    heading.append(unwrapped);
    const fullTitleWidth = unwrapped.getBoundingClientRect().width;
    unwrapped.remove();

    return {
      row: headingRow.getBoundingClientRect().toJSON(),
      title: heading.getBoundingClientRect().toJSON(),
      button: headingRow.querySelector(".workflow-input-actions")!.getBoundingClientRect().toJSON(),
      words,
      fullTitleWidth,
      gap: parseFloat(getComputedStyle(headingRow).columnGap),
    };
  });

  const wordWidths = words.map(word => word.reduce((sum, part) => sum + part.width, 0));
  for (const [index, word] of words.entries()) {
    // At 200% text a word can exceed even the full row in some system fonts.
    if (wordWidths[index] <= row.width) expect(word).toHaveLength(1);
    for (const part of word) {
      expect(part.left).toBeGreaterThanOrEqual(title.left - 0.5);
      expect(part.right).toBeLessThanOrEqual(title.right + 0.5);
    }
  }
  const lines = new Set(words.flat().map(part => part.top)).size;
  const longestWord = Math.max(...wordWidths);
  const beside = button.top < title.bottom;
  const spaceBesideButton = row.width - button.width - gap;
  if (Math.abs(spaceBesideButton - longestWord) > 0.5) {
    expect(beside).toBe(spaceBesideButton > longestWord);
  }
  const spaceForTitle = beside ? spaceBesideButton : row.width;
  if (longestWord <= spaceForTitle && Math.abs(spaceForTitle - fullTitleWidth) > 0.5) {
    expect(lines).toBe(spaceForTitle > fullTitleWidth ? 1 : 2);
  }
  if (beside) {
    expect(title.right).toBeLessThanOrEqual(button.left);
    expect(button.top + button.height / 2).toBeCloseTo(title.top + title.height / 2, 0);
  } else {
    expect(button.top).toBeGreaterThan(title.bottom);
  }
  expect(button.right).toBeLessThanOrEqual(row.right + 0.5);
  // Firefox's protocol can report a 44px control a fraction short.
  expect(button.width).toBeGreaterThanOrEqual(44);
  expect(button.height).toBeGreaterThanOrEqual(44);
}

test("introductory guidance follows the width and text size without duplicating accessible text", async ({ page }) => {
  const introduction = "Check a recorded command result against a chosen scenario. NOMINAL (normal), SAFE (protective).";
  const warning = [
    "The browser sends submitted JSON and simulation requests to the server for checking. On the public site, use only non-sensitive example data.",
    "The server checks submitted JSON and simulation requests. On the public site, use only non-sensitive example data.",
  ] as const;
  const inspectionDescriptions = [
    "Validate JSON and recheck saved results.",
    "Check JSON and any saved results.",
  ] as const;
  await page.goto("/");
  const size = page.getByRole("combobox", { name: "Text size" });
  const inspection = page.getByRole("button", { name: "Show Inspect evidence" });
  const cases = [
    { width: 1440, height: 900, compact: false },
    { width: 440, height: 956, compact: true },
    { width: 393, height: 852, compact: true },
    { width: 320, height: 800, compact: true },
    { width: 320, height: 800, compact: true, enlarged: true },
    { width: 393, height: 852, compact: true, enlarged: true },
    { width: 440, height: 956, compact: true, enlarged: true },
    { width: 768, height: 1024, compact: false, enlarged: true },
    { width: 768, height: 1024, compact: false },
  ];

  for (const textSize of ["small", "medium", "large"]) {
    await size.selectOption(textSize);
    for (const { width, height, compact, enlarged = false } of cases) {
      await test.step(`${width} × ${height} with ${textSize} text at ${enlarged ? 200 : 100}%`, async () => {
        await page.setViewportSize({ width, height });
        await page.locator("html").evaluate((root, enlarged) => {
          root.style.fontSize = enlarged ? "calc(200% * var(--text-scale))" : "";
        }, enlarged);
        const intro = await page.locator(".header-intro").ariaSnapshot();
        await expect(page.getByText(introduction, { exact: true })).toBeVisible();
        expect(intro.split(introduction)).toHaveLength(2);
        const [detail, shortened] = warning;
        const [shown, hidden] = compact ? [shortened, detail] : [detail, shortened];
        await expect(page.getByText(shown, { exact: true })).toBeVisible();
        await expect(page.getByText(hidden, { exact: true })).toBeHidden();
        expect(intro).toContain(shown);
        expect(intro).not.toContain(hidden);
        const inspectionVariant = compact ? 1 : 0;
        await expect(inspection).toHaveAccessibleDescription(inspectionDescriptions[inspectionVariant]);
        await expect(inspection.getByText(inspectionDescriptions[inspectionVariant], { exact: true })).toBeVisible();
        expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.offsetWidth)).toBe(0);
      });
    }
  }

  await page.setViewportSize({ width: 480, height: 900 });
  for (const [textSize, variant] of [["small", 0], ["large", 1], ["small", 0]] as const) {
    await size.selectOption(textSize);
    await expect(inspection).toHaveAccessibleDescription(inspectionDescriptions[variant]);
  }
});

for (const width of [320, 375, 393, 440, 480, 481, 768, 1024, 1440]) {
  test(`the header and workflow titles fit at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: width <= 440 ? 430 : 900 });
    await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
    await page.goto("/");
    const themeButton = themeControl(page);
    const sizeSelect = page.getByRole("combobox", { name: "Text size" });

    for (const textSize of ["small", "medium", "large"]) {
      await test.step(textSize, async () => {
        await sizeSelect.selectOption(textSize);
        const { brand, controls: [theme, size], pageOverflow } = await page.locator(".header-toolbar")
          .evaluate(toolbar => ({
            brand: toolbar.querySelector(".brand")!.getBoundingClientRect().toJSON(),
            controls: Array.from(toolbar.querySelectorAll(".theme-cycle, select"), control => ({
              ...control.getBoundingClientRect().toJSON(),
              icon: (control.querySelector("svg") ?? control.parentElement!.querySelector("svg")!).getBoundingClientRect().toJSON(),
              labelColour: getComputedStyle(control).color,
            })),
            pageOverflow: document.documentElement.scrollWidth - document.documentElement.offsetWidth,
          }));
        const iconOnly = size.labelColour === "rgba(0, 0, 0, 0)";
        if (width <= 480) expect(iconOnly).toBe(true);
        if (width >= 768 || width === 481 && textSize === "medium") {
          expect(iconOnly).toBe(false);
        }
        expect(pageOverflow).toBe(0);
        expect(theme.top >= brand.bottom || theme.left >= brand.right).toBe(true);
        expect(size.top >= theme.bottom || size.left >= theme.right).toBe(true);
        for (const control of [theme, size]) {
          expect(control.left).toBeGreaterThan(0);
          expect(control.right).toBeLessThan(width);
          expect(control.width).toBeGreaterThanOrEqual(44);
          expect(control.height).toBeGreaterThanOrEqual(44);
        }
        expect(theme.width).toBeCloseTo(theme.height, 1);
        if (iconOnly) expect(size.icon.width).toBeGreaterThanOrEqual(24);
        // The theme icon is centred even when the adjacent size selector displays its label.
        for (const control of iconOnly ? [theme, size] : [theme]) {
          expect(control.icon.x + control.icon.width / 2).toBeCloseTo(control.x + control.width / 2, 0);
          expect(control.icon.y + control.icon.height / 2).toBeCloseTo(control.y + control.height / 2, 0);
        }
        if (width >= 393 || textSize === "medium") {
          expect(theme.top).toBeLessThan(brand.bottom);
          expect(size.top).toBeCloseTo(theme.top, 0);
        }

        for (const workflow of ["Verify observation", "Inspect evidence"]) {
          await page.getByRole("button", { name: "Show " + workflow, exact: true }).click();
          const panel = page.getByRole("region", { name: workflow, exact: true });
          await expect(panel.getByRole("heading", { name: workflow, level: 2, exact: true })).toBeVisible();
          await expectWorkflowHeadingLayout(panel);
        }
        expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.offsetWidth)).toBe(0);
      });
    }
    await expect(themeButton).toHaveAccessibleName("Colour theme: System");
  });
}

test("page headings identify each workflow at narrow and wide text sizes", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  const workflows = [
    ["Verify observation", "Verify recorded command results"],
    ["Inspect evidence", "Inspect saved evidence"],
    ["Simulation Lab", "Simulate power during an eclipse"],
    ["Telemetry investigation", "Investigate Mars Express telemetry"],
  ] as const;
  for (const [width, textSize, enlarged] of [
    [320, "large", true], [768, "medium", false], [1440, "small", false],
  ] as const) {
    await page.setViewportSize({ width, height: 900 });
    await page.getByRole("combobox", { name: "Text size" }).selectOption(textSize);
    await page.locator("html").evaluate((root, doubled) => {
      root.style.fontSize = doubled ? "calc(200% * var(--text-scale))" : "";
    }, enlarged);
    for (const [workflow, heading] of workflows) {
      const choice = page.getByRole("button", { name: "Show " + workflow, exact: true });
      await choice.click();
      await expect(choice).toHaveAttribute("aria-pressed", "true");
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(heading);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.offsetWidth)).toBe(0);
    }
  }
});

test("panel headings grow proportionally with text preferences and enlargement", async ({ page }) => {
  await page.goto("/");
  const workflows = [
    ["Verify observation", "Verify observation"], ["Inspect evidence", "Inspect evidence"],
    ["Simulation Lab", "Simulation Lab"], ["Telemetry investigation", "Mars Express"],
  ] as const;
  for (const width of [320, 393, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    for (const preference of ["small", "medium", "large"]) {
      await page.getByRole("combobox", { name: "Text size" }).selectOption(preference);
      for (const [workflow, heading] of workflows) {
        await page.getByRole("button", { name: "Show " + workflow, exact: true }).click();
        const title = page.getByRole("heading", { name: heading, level: 2, exact: true });
        const sizes = [];
        for (const scale of [100, 200]) {
          await page.locator("html").evaluate((root, scale) => {
            root.style.fontSize = `calc(${scale}% * var(--text-scale))`;
          }, scale);
          const layout = await title.evaluate(element => {
            const bounds = element.getBoundingClientRect();
            const panel = element.closest(".workflow-panel")!.getBoundingClientRect();
            const range = document.createRange();
            const text = element.firstChild as Text;
            const split = [...text.data.matchAll(/\S+/g)].filter(word => {
              range.setStart(text, word.index);
              range.setEnd(text, word.index + word[0].length);
              const parts = Array.from(range.getClientRects());
              const row = element.parentElement!.getBoundingClientRect();
              // A word wider than the full heading row must be allowed to break.
              return parts.length > 1 && parts.reduce((width, part) => width + part.width, 0) <= row.width;
            }).map(word => word[0]);
            return {
              font: parseFloat(getComputedStyle(element).fontSize),
              root: parseFloat(getComputedStyle(document.documentElement).fontSize),
              left: bounds.left, right: bounds.right, panelLeft: panel.left, panelRight: panel.right,
              split, overflow: document.documentElement.scrollWidth - document.documentElement.offsetWidth,
            };
          });
          expect(layout.font / layout.root).toBeCloseTo(1.35, 2);
          expect(layout.left).toBeGreaterThanOrEqual(layout.panelLeft);
          expect(layout.right).toBeLessThanOrEqual(layout.panelRight);
          expect(layout.split).toEqual([]);
          expect(layout.overflow).toBe(0);
          sizes.push(layout.font);
        }
        expect(sizes[1]).toBeCloseTo(2 * sizes[0], 1);
        await page.locator("html").evaluate(root => { root.style.fontSize = ""; });
      }
    }
  }
});

test("the inline check flow adapts to the available space and text size", async ({ page }) => {
  const widestInlineViewport = 640;
  const resize = (width: number) => page.setViewportSize({ width, height: 852 });
  await resize(widestInlineViewport);
  await page.goto("/");

  const flow = page.getByRole("list", { name: "How a check works" });
  const labels = flow.locator("strong");
  const arrow = flow.locator("li").nth(1).locator(".check-flow-arrow");
  await expect(arrow).toBeVisible();
  await expect(arrow).toHaveAttribute("aria-hidden", "true");
  expect(await page.locator(".page-header").ariaSnapshot()).not.toContain("→");
  const full = ["Expected behaviour", "Observation", "Verification checks", "Outcome"];
  const compact = ["Expected", "Observation", "Checks", "Outcome"];
  const textSize = page.getByRole("combobox", { name: "Text size" });
  let smallFittingWidth = 0;

  for (const size of ["small", "medium", "large"]) {
    await resize(widestInlineViewport);
    await textSize.selectOption(size);
    // Measure a copy of the visible list with full labels, including the arrows and gaps.
    const threshold = await flow.evaluate((list, fullLabels) => {
      const sample = list.cloneNode(true) as HTMLOListElement;
      Object.assign(sample.style, {
        position: "absolute",
        visibility: "hidden",
        width: "max-content",
        flexWrap: "nowrap",
        whiteSpace: "nowrap",
      });
      sample.querySelectorAll("strong").forEach((label, index) => { label.textContent = fullLabels[index]; });
      list.after(sample);
      const width = innerWidth + sample.getBoundingClientRect().width - list.getBoundingClientRect().width;
      sample.remove();
      return width;
    }, full);
    const fitsInline = threshold <= widestInlineViewport;
    await expect(labels).toHaveText(fitsInline ? full : compact);

    const fittingWidth = fitsInline
      ? Math.min(widestInlineViewport, Math.ceil(threshold) + 2)
      : widestInlineViewport + 1;
    if (size === "small") smallFittingWidth = fittingWidth;

    await resize(Math.min(widestInlineViewport, Math.floor(threshold) - 2));
    await expect(labels).toHaveText(compact);
    await resize(fittingWidth);
    await expect(labels).toHaveText(full);
  }

  await resize(smallFittingWidth);
  await expect(labels).toHaveText(compact);
  await textSize.selectOption("small");
  await expect(labels).toHaveText(full);
  await textSize.selectOption("large");
  await expect(labels).toHaveText(compact);

  await resize(widestInlineViewport);
  await textSize.selectOption("medium");
  const root = page.locator("html");
  await expect(labels).toHaveText(full);
  await root.evaluate(element => { element.style.fontSize = "200%"; });
  await expect(labels).toHaveText(compact);
  await root.evaluate(element => { element.style.removeProperty("font-size"); });
  await expect(labels).toHaveText(full);

  await resize(1440);
  await expect(labels).toHaveText(full);
  await expect(flow).toHaveCSS("display", "grid");
  const descriptions = flow.locator("li > .check-flow-description");
  await expect(descriptions).toHaveCount(4);
  for (const description of await descriptions.all()) await expect(description).toBeVisible();
  expect(await page.locator(".page-header").ariaSnapshot()).not.toContain("→");
});

test("workflow steps stay readable across compact and card layouts", async ({ page }) => {
  const workflows = [
    { name: "Verify observation", full: ["Expected behaviour", "Observation", "Verification checks", "Outcome"], short: ["Expected", "Observation", "Checks", "Outcome"] },
    { name: "Inspect evidence", full: ["Evidence type", "JSON document", "Checks", "Inspection"], short: ["Type", "Document", "Checks", "Inspection"] },
    { name: "Simulation Lab", full: ["Fault profile", "Telemetry", "Requirements", "Verdict"], short: ["Profile", "Telemetry", "Checks", "Verdict"] },
    { name: "Telemetry investigation", full: ["Recorded case", "Channel", "Timeline", "Source records"], short: ["Case", "Channel", "Timeline", "Records"] },
  ];
  const layouts = [
    { width: 1440, size: "medium", scale: 100, theme: "day", columns: 4, abbreviated: false },
    { width: 744, size: "large", scale: 100, theme: "night", columns: 2, abbreviated: false },
    { width: 641, size: "small", scale: 100, theme: "day", columns: 2, abbreviated: false },
    { width: 640, size: "small", scale: 100, theme: "day", columns: 0, abbreviated: false },
    { width: 320, size: "large", scale: 200, theme: "night", columns: 0, abbreviated: true },
    { width: 672, size: "large", scale: 200, theme: "night", columns: 0, abbreviated: true },
    { width: 640, size: "small", scale: 100, theme: "day", columns: 0, abbreviated: false },
  ];
  await page.goto("/");
  const header = page.locator(".header-layout");
  const flow = header.getByRole("list", { name: /^How (a check|an investigation) works$/ });
  const steps = flow.getByRole("listitem");

  for (const { name, full, short } of workflows) {
    await page.getByRole("button", { name: `Show ${name}` }).click();
    for (const { width, size, scale, theme, columns, abbreviated } of layouts) {
      await test.step(`${name}, ${width}px, ${size} text at ${scale}%`, async () => {
        await page.setViewportSize({ width, height: 900 });
        await chooseTheme(page, theme);
        await page.getByRole("combobox", { name: "Text size" }).selectOption(size);
        await page.locator("html").evaluate((root, scale) => {
          root.style.fontSize = `calc(${scale}% * var(--text-scale))`;
        }, scale);

        const labels = abbreviated ? short : full;
        await expect(header.getByRole("list")).toHaveCount(1);
        await expect(steps.locator("strong")).toHaveText(labels);
        await expect(flow).toHaveCSS("display", columns ? "grid" : "flex");
        const snapshot = await flow.ariaSnapshot();
        expect(snapshot.match(/- listitem/g)).toHaveLength(4);
        expect(snapshot).not.toContain("→");
        let lastLabel = -1;
        for (const label of labels) {
          const position = snapshot.indexOf(label);
          expect(position).toBeGreaterThan(lastLabel);
          lastLabel = position;
        }

        const geometry = await flow.evaluate(list => {
          const root = document.documentElement;
          const rootFont = parseFloat(getComputedStyle(root).fontSize);
          const listBox = list.getBoundingClientRect();
          const cards = Array.from(list.children, card => {
            const box = card.getBoundingClientRect();
            const label = card.querySelector("strong")!;
            const description = card.querySelector(".check-flow-description")!;
            const lines = new Map<number, number>();
            let contained = true;
            let splitWord = false;
            for (const element of [label, description]) {
              const text = element.firstChild!;
              for (const word of text.textContent!.matchAll(/\S+/g)) {
                const range = document.createRange();
                range.setStart(text, word.index);
                range.setEnd(text, word.index + word[0].length);
                const rects = [...range.getClientRects()];
                splitWord ||= rects.length > 1;
                for (const rect of rects) {
                  contained &&= rect.left >= box.left - 1 && rect.right <= box.right + 1
                    && rect.top >= box.top - 1 && rect.bottom <= box.bottom + 1;
                  if (element === description) lines.set(rect.top, (lines.get(rect.top) ?? 0) + 1);
                }
              }
            }
            return {
              top: box.top, bottom: box.bottom, left: box.left, right: box.right,
              contained, splitWord, lines: [...lines.values()],
              labelScale: parseFloat(getComputedStyle(label).fontSize) / rootFont,
              arrow: Boolean(card.querySelector(".check-flow-arrow")?.getClientRects().length),
            };
          });
          return { cards, left: listBox.left, right: listBox.right, overflow: root.scrollWidth - root.offsetWidth };
        });

        expect(geometry.overflow).toBe(0);
        for (const [index, card] of geometry.cards.entries()) {
          const next = geometry.cards[index + 1];
          const sameRow = Boolean(next && Math.abs(next.top - card.top) < 0.5);
          expect(card.contained).toBe(true);
          expect(card.splitWord).toBe(false);
          expect(card.left).toBeGreaterThanOrEqual(geometry.left - 0.5);
          expect(card.right).toBeLessThanOrEqual(geometry.right + 0.5);
          expect(card.labelScale).toBeCloseTo(0.875, 2);
          expect(card.arrow).toBe(index > 0 && (!columns || index % columns !== 0));
          if (sameRow) {
            expect(next.left).toBeGreaterThan(card.right);
            if (columns) expect(next.bottom).toBeCloseTo(card.bottom, 0);
          } else if (next) {
            expect(next.top).toBeGreaterThanOrEqual(card.bottom);
          }
          if (columns) {
            expect(card.lines.length).toBeGreaterThan(0);
            if (card.lines.length > 1) expect(card.lines.at(-1)).toBeGreaterThan(1);
          } else {
            expect(card.lines).toEqual([]);
          }
          if (next && columns) expect(sameRow).toBe((index + 1) % columns !== 0);
        }
      });
    }
  }
});

test("enlarged diagram text uses the header width at both card transitions", async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 900 });
  await page.goto("/");
  await page.getByRole("combobox", { name: "Text size" }).selectOption("large");
  await page.locator("html").evaluate(root => { root.style.fontSize = "calc(200% * var(--text-scale))"; });
  const { rootFont, insets } = await page.locator(".page-header").evaluate(header => ({
    rootFont: parseFloat(getComputedStyle(document.documentElement).fontSize),
    insets: innerWidth - header.getBoundingClientRect().width,
  }));
  const flow = page.getByRole("list", { name: "How a check works" });
  for (const [minimum, columnsBelow, columnsAbove] of [[26.75, 0, 2], [52, 2, 4]]) {
    const transition = Math.ceil(minimum * rootFont + insets);
    for (const [width, columns] of [[transition - 1, columnsBelow], [transition, columnsAbove]]) {
      await page.setViewportSize({ width, height: 900 });
      await expect(flow).toHaveCSS("display", columns ? "grid" : "flex");
      if (columns) {
        const tops = await flow.getByRole("listitem").evaluateAll(items =>
          items.map(item => item.getBoundingClientRect().top));
        expect(tops.filter(top => top === tops[0])).toHaveLength(columns);
      }
    }
  }
});

async function checkSpacedDiagram(flow: Locator, expectWholeWords: boolean) {
  const geometry = await flow.evaluate(list => {
    const root = document.documentElement;
    const flowBox = list.getBoundingClientRect();
    const arrows = [...list.querySelectorAll(".check-flow-arrow")].flatMap(arrow => [...arrow.getClientRects()]);
    const outside: string[] = [];
    const overlap: string[] = [];
    const split: string[] = [];

    for (const step of list.children) {
      const box = step.getBoundingClientRect();
      const css = getComputedStyle(step);
      const left = box.left + parseFloat(css.borderLeftWidth) + parseFloat(css.paddingLeft);
      const right = box.right - parseFloat(css.borderRightWidth) - parseFloat(css.paddingRight);
      for (const element of step.querySelectorAll("strong, span:not([aria-hidden])")) {
        const text = element.firstChild!;
        for (const word of text.textContent!.matchAll(/\S+/g)) {
          const range = document.createRange();
          range.setStart(text, word.index);
          range.setEnd(text, word.index + word[0].length);
          const rects = [...range.getClientRects()];
          if (rects.length > 1) split.push(word[0]);
          for (const rect of rects) {
            if (rect.left < Math.max(left, flowBox.left) - 0.5 || rect.right > Math.min(right, flowBox.right) + 0.5
              || rect.top < box.top - 0.5 || rect.bottom > box.bottom + 0.5) {
              outside.push(word[0]);
            }
            if (arrows.some(arrow => rect.left < arrow.right - 0.5 && rect.right > arrow.left + 0.5
              && rect.top < arrow.bottom - 0.5 && rect.bottom > arrow.top + 0.5)) {
              overlap.push(word[0]);
            }
          }
        }
      }
    }
    return { outside, overlap, split, arrows: arrows.length, overflow: root.scrollWidth - root.offsetWidth };
  });
  expect(geometry.outside).toEqual([]);
  expect(geometry.arrows).toBeGreaterThan(0);
  expect(geometry.overlap).toEqual([]);
  expect(geometry.overflow).toBe(0);
  if (expectWholeWords) expect(geometry.split).toEqual([]);
  else expect(geometry.split).toContain("Observation");
}

const workflowTextSpacing = `
  .check-flow strong, .check-flow li > span:not([aria-hidden]) {
    line-height: 1.5;
    letter-spacing: 0.12em;
    word-spacing: 0.16em;
  }
`;

test("spaced diagram descriptions stay within their cards and clear of arrows", async ({ page }) => {
  await page.setViewportSize({ width: 704, height: 900 });
  await page.goto("/");
  await page.addStyleTag({ content: workflowTextSpacing });
  const flow = page.getByRole("list", { name: "How a check works" });
  await expect(flow.locator("span:not([aria-hidden])").filter({ hasText: "acknowledgement" })).toBeVisible();
  await checkSpacedDiagram(flow, true);

  await page.locator("html").evaluate(root => { root.style.fontFamily = "Verdana, sans-serif"; });
  // Sample both the reported width and the move from two to four wider cards.
  for (const width of [700, 704, 708, 895, 896, 912]) {
    await page.setViewportSize({ width, height: 900 });
    await checkSpacedDiagram(flow, true);
  }
});

test("a spaced compact label fits whole before resorting to word breaking", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 900 });
  await page.goto("/");
  await page.getByRole("combobox", { name: "Text size" }).selectOption("large");
  await page.locator("html").evaluate(root => {
    root.style.fontSize = "calc(200% * var(--text-scale))";
    root.style.fontFamily = "Verdana, sans-serif";
  });
  const spacing = await page.addStyleTag({ content: workflowTextSpacing });
  const flow = page.getByRole("list", { name: "How a check works" });
  const labels = flow.locator("strong");
  const abbreviated = ["Expected", "Observation", "Checks", "Outcome"];
  await expect(labels).toHaveText(abbreviated);
  for (const width of [320, 328, 360]) {
    await page.setViewportSize({ width, height: 900 });
    await checkSpacedDiagram(flow, true);
  }

  // Tracking beyond the spacing preset makes Observation wider than the entire list.
  await page.setViewportSize({ width: 320, height: 900 });
  const extraTracking = await page.addStyleTag({ content: ".check-flow strong { letter-spacing: 0.35em; }" });
  await checkSpacedDiagram(flow, false);
  await extraTracking.evaluate(style => style.parentNode?.removeChild(style));

  await page.setViewportSize({ width: 640, height: 900 });
  await page.getByRole("combobox", { name: "Text size" }).selectOption("medium");
  await page.locator("html").evaluate(root => {
    root.style.removeProperty("font-size");
    root.style.removeProperty("font-family");
  });
  await spacing.evaluate(style => style.parentNode?.removeChild(style));
  await expect(labels).toHaveText(["Expected behaviour", "Observation", "Verification checks", "Outcome"]);
});

test("the Inspection description keeps its final word with the preceding text", async ({ page }) => {
  await page.setViewportSize({ width: 768, height: 900 });
  await page.goto("/");
  await page.getByRole("button", { name: "Show Inspect evidence" }).click();
  const steps = page.getByRole("list", { name: "How a check works" }).getByRole("listitem");
  const description = steps.last().locator(".check-flow-description");
  await expect(description).toBeVisible();
  const finalWordsShareALine = () => description.evaluate(element => {
    const text = element.firstChild!;
    const words = [...text.textContent!.matchAll(/\S+/g)].slice(-2);
    const range = document.createRange();
    range.setStart(text, words[0].index);
    range.setEnd(text, words[1].index + words[1][0].length);
    return range.getClientRects().length === 1;
  });
  for (const width of [767, 768, 769]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await finalWordsShareALine(), `Inspection card at ${width}px`).toBe(true);
  }

  // A wider system font on Ubuntu can leave the final word alone at the transition.
  await page.locator("html").evaluate(root => { root.style.fontFamily = '"DejaVu Sans", system-ui, sans-serif'; });
  for (const size of ["small", "medium", "large"]) {
    await page.getByRole("combobox", { name: "Text size" }).selectOption(size);
    const transition = await page.locator(".page-header").evaluate(header => Math.ceil(
      innerWidth - header.getBoundingClientRect().width + 52 * parseFloat(getComputedStyle(document.documentElement).fontSize),
    ));
    // Exercise both layouts and the first few pixels of the narrower card measure.
    for (const offset of [-1, 0, 1, 3]) {
      const width = transition + offset;
      await page.setViewportSize({ width, height: 900 });
      const tops = await steps.evaluateAll(items => items.map(item => item.getBoundingClientRect().top));
      expect(tops.filter(top => top === tops[0])).toHaveLength(offset < 0 ? 2 : 4);
      expect(await finalWordsShareALine(), `Inspection card at ${width}px with ${size} text`).toBe(true);
    }
  }
});

test("settings and example options stay reachable at 320px with Large and doubled text", async ({ page, browserName }) => {
  await page.setViewportSize({ width: 320, height: 430 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");

  const root = page.locator("html");
  const theme = themeControl(page);
  const size = page.getByRole("combobox", { name: "Text size" });
  const optionTab = browserName === "webkit" && process.platform === "darwin";
  await root.evaluate(element => { element.style.fontSize = "calc(200% * var(--text-scale))"; });
  await size.selectOption("large");
  await expect(root).toHaveCSS("font-size", "36px");
  await expect(theme.locator("svg")).toBeVisible();
  await expect(size).toHaveCSS("color", "rgba(0, 0, 0, 0)");

  await chooseTheme(page, "night");
  await theme.focus();
  await page.keyboard.press(optionTab ? "Alt+Tab" : "Tab");
  await expect(size).toBeFocused();
  await expect(size).toHaveCSS("outline-style", "solid");
  await expect(size).toBeInViewport({ ratio: 1 });
  await page.keyboard.press(optionTab ? "Alt+Shift+Tab" : "Shift+Tab");
  await expect(theme).toBeFocused();
  await expect(theme).toHaveCSS("outline-style", "solid");
  await expect(theme).toBeInViewport({ ratio: 1 });

  const example = page.getByRole("button", { name: "Load example" });
  for (const workflow of ["Verify observation", "Inspect evidence"]) {
    await page.getByRole("button", { name: "Show " + workflow }).click();
    await expectWorkflowHeadingLayout(page.getByRole("region", { name: workflow, exact: true }));
    await example.click();
    await expect(page.getByRole("button", { name: "Standard example" })).toBeVisible();
    await expect.poll(() => page.locator(".example-options").evaluate(menu => {
      const { top, bottom, left, right } = menu.getBoundingClientRect();
      return top >= 0 && bottom <= innerHeight && left >= 0 && right <= innerWidth;
    })).toBe(true);
    await page.keyboard.press("Escape");
    await expect(example).toBeFocused();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.offsetWidth)).toBe(0);
  }
});

test("Small keeps 44px touch targets on the settings, examples and field help", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 430 });
  await page.goto("/");
  await page.getByRole("combobox", { name: "Text size" }).selectOption("small");
  const sizes = await page.locator(".theme-cycle, .appearance-control select, .example-picker-trigger, .field-help-button")
    .evaluateAll(controls => controls.map(control => {
      const rect = control.getBoundingClientRect();
      return Math.min(rect.width, rect.height);
    }));
  expect(sizes.length).toBeGreaterThan(3);
  for (const size of sizes) expect(size).toBeGreaterThanOrEqual(44);
});

test("forced colours retain visible keyboard focus on the text-size selector", async ({ page, browserName }) => {
  await page.emulateMedia({ forcedColors: "active" });
  await page.goto("/");
  test.skip(!await page.evaluate(() => matchMedia("(forced-colors: active)").matches), "Forced colours unavailable in this engine");
  const theme = themeControl(page);
  const size = page.getByRole("combobox", { name: "Text size" });
  await chooseTheme(page, "night");
  await expect(theme).toHaveAccessibleName("Colour theme: Night");
  await expect(size).toHaveCSS("background-image", "none");
  await theme.focus();
  await page.keyboard.press(browserName === "webkit" && process.platform === "darwin" ? "Alt+Tab" : "Tab");
  await expect(size).toBeFocused();
  await expect(size).toHaveCSS("outline-style", "solid");

  await page.setViewportSize({ width: 393, height: 852 });
  await expect(theme.locator("svg")).toBeVisible();
  await expect(size).toHaveCSS("appearance", "none");
  await expect(size).toHaveCSS("text-indent", "100%");
  await expect(size).toBeFocused();
  await expect(size).toHaveCSS("outline-style", "solid");
});

test("forced colours keep the text-size icon inside the selector and clear of its label", async ({ page }) => {
  await page.emulateMedia({ forcedColors: "active" });
  await page.goto("/");
  test.skip(!await page.evaluate(() => matchMedia("(forced-colors: active)").matches), "Forced colours unavailable in this engine");

  const root = page.locator("html");
  const size = page.getByRole("combobox", { name: "Text size", exact: true });
  for (const { width, compact, enlarged = false } of [
    { width: 1440, compact: false },
    { width: 768, compact: false },
    { width: 393, compact: true },
    { width: 320, compact: true, enlarged: true },
    { width: 2300, compact: false, enlarged: true },
  ]) {
    await page.setViewportSize({ width, height: 900 });
    await root.evaluate((element, doubleSize) => {
      element.style.fontSize = doubleSize ? "calc(200% * var(--text-scale))" : "";
    }, enlarged);

    for (const textSize of ["small", "medium", "large"]) {
      await test.step(`${width}px, ${textSize}, ${enlarged ? 200 : 100}% text`, async () => {
        await size.selectOption(textSize);
        await expect(size).toHaveValue(textSize);
        const { control, icon, theme, textStart, indent, overflow } = await size.evaluate(element => {
          const control = element.getBoundingClientRect().toJSON();
          const style = getComputedStyle(element);
          const label = element.closest(".appearance-control")!;
          return {
            control,
            icon: label.querySelector(".appearance-icon")!.getBoundingClientRect().toJSON(),
            theme: label.parentElement!.querySelector(".theme-cycle")!.getBoundingClientRect().toJSON(),
            textStart: control.left + parseFloat(style.borderLeftWidth) + parseFloat(style.paddingLeft),
            indent: style.textIndent,
            overflow: document.documentElement.scrollWidth - document.documentElement.offsetWidth,
          };
        });

        expect(icon.width).toBeGreaterThan(0);
        expect(icon.height).toBeGreaterThan(0);
        expect(icon.left).toBeGreaterThan(control.left);
        expect(icon.right).toBeLessThan(control.right);
        expect(icon.top).toBeGreaterThan(control.top);
        expect(icon.bottom).toBeLessThan(control.bottom);
        expect(icon.y + icon.height / 2).toBeCloseTo(control.y + control.height / 2, 0);
        expect(control.top).toBeCloseTo(theme.top, 0);
        expect(control.height).toBeGreaterThanOrEqual(44);
        expect(control.width).toBeGreaterThanOrEqual(44);
        expect(overflow).toBe(0);
        if (compact) {
          expect(indent).toBe("100%");
          expect(icon.x + icon.width / 2).toBeCloseTo(control.x + control.width / 2, 0);
        } else {
          expect(indent).toBe("0px");
          expect(icon.right).toBeLessThan(textStart);
        }
      });
    }
  }
});

test("the orbital illustration stays clear of the header copy and controls", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  const diagram = page.locator(".orbital-diagram");
  const satellite = diagram.locator(".orbital-satellite");
  await chooseTheme(page, "day");
  await expect(diagram).toBeVisible();
  await expect(diagram).toHaveAttribute("aria-hidden", "true");
  await expect(diagram).toHaveAttribute("focusable", "false");
  const dayStroke = await satellite.evaluate(element => getComputedStyle(element).stroke);
  await chooseTheme(page, "night");
  await expect(satellite).not.toHaveCSS("stroke", dayStroke);

  let previousArtworkWidth = Infinity;
  for (const width of [1440, 1366, 1280, 1120, 1040]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(diagram).toBeVisible();
    const { copy, artwork, toolbar, flow } = await page.locator(".page-header").evaluate(header => {
      const bounds = (selector: string) => header.querySelector(selector)!.getBoundingClientRect().toJSON();
      return {
        copy: bounds(".header-intro > div"),
        artwork: bounds(".orbital-diagram"),
        toolbar: bounds(".header-toolbar"),
        flow: bounds(".check-flow"),
      };
    });
    expect(artwork.left).toBeGreaterThan(copy.right);
    expect(artwork.top).toBeGreaterThan(toolbar.bottom);
    expect(artwork.bottom).toBeLessThan(flow.top);
    expect(artwork.height).toBeLessThanOrEqual(copy.height);
    expect(artwork.width).toBeLessThanOrEqual(previousArtworkWidth);
    previousArtworkWidth = artwork.width;
  }

  await page.setViewportSize({ width: 1008, height: 900 });
  await expect(diagram).toBeHidden();
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.locator("html").evaluate(element => { element.style.fontSize = "200%"; });
  await expect(diagram).toBeHidden();
});

test("keeps full workflow diagrams stable while allowing text to grow", async ({ page }) => {
  await page.goto("/");
  const workflows = [
    ["Verify observation", "verification"], ["Inspect evidence", "inspection"],
    ["Simulation Lab", "simulation"], ["Telemetry investigation", "telemetry"],
  ] as const;
  const layouts = [
    { width: 1440, size: "small", scale: 100, stable: true },
    { width: 1440, size: "medium", scale: 100, stable: true },
    { width: 1280, size: "medium", scale: 100, stable: true },
    { width: 1366, size: "medium", scale: 100, stable: true },
    { width: 1440, size: "large", scale: 100, stable: true },
    { width: 1920, size: "large", scale: 100, stable: true },
    { width: 2560, size: "small", scale: 200, stable: true },
    { width: 2560, size: "medium", scale: 200, stable: true },
    { width: 1024, size: "medium", scale: 100, stable: false },
    { width: 744, size: "large", scale: 100, stable: false },
    { width: 393, size: "medium", scale: 100, stable: false },
    { width: 320, size: "large", scale: 200, stable: false },
  ] as const;

  for (const { width, size, scale, stable } of layouts) {
    await page.setViewportSize({ width, height: 900 });
    await page.getByRole("combobox", { name: "Text size" }).selectOption(size);
    await page.locator("html").evaluate((root, scale) => {
      root.style.fontSize = `calc(${scale}% * var(--text-scale))`;
    }, scale);

    const positions = [];
    for (const [workflow, id] of workflows) {
      await page.getByRole("button", { name: "Show " + workflow }).click();
      // Measure the rendered layout after resize and workflow selection.
      await page.evaluate(() => new Promise<void>(resolve =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
      const flow = page.getByRole("list", {
        name: id === "telemetry" ? "How an investigation works" : "How a check works",
      });
      await expect(flow.getByRole("listitem")).toHaveCount(4);
      const cards = await flow.getByRole("listitem").evaluateAll(items => items.map(card => {
        const description = card.querySelector(".check-flow-description")!;
        const text = document.createRange();
        text.selectNodeContents(description);
        const box = card.getBoundingClientRect();
        const content = description.getBoundingClientRect();
        const descriptionLines = new Set(Array.from(text.getClientRects(), part => part.top)).size;
        const heading = document.createRange();
        heading.selectNodeContents(card.querySelector("strong")!);
        const headingLines = new Set(Array.from(heading.getClientRects(), part => part.top)).size;
        return {
          descriptionLines, headingLines,
          descriptionHeight: content.height,
          lineHeight: parseFloat(getComputedStyle(description).lineHeight),
          containsText: [...text.getClientRects()].every(rect =>
            rect.left >= box.left - 1 && rect.right <= box.right + 1
            && rect.top >= box.top - 1 && rect.bottom <= box.bottom + 1),
          compact: getComputedStyle(description).display === "none",
        };
      }));
      for (const card of cards) {
        expect(card.containsText).toBe(true);
        if (width <= 393) {
          expect(card.compact).toBe(true);
          expect(card.descriptionHeight).toBe(0);
        } else {
          expect(card.compact).toBe(false);
          expect(card.descriptionHeight).toBeGreaterThanOrEqual(card.descriptionLines * card.lineHeight - 0.1);
        }
      }
      const position = await page.evaluate(id => {
        const top = (selector: string) => document.querySelector(selector)!.getBoundingClientRect().top + scrollY;
        const panel = document.getElementById(id + "-workflow")!;
        const headingText = document.createRange();
        headingText.selectNodeContents(panel.querySelector("h2")!);
        const divider = id === "telemetry"
          ? panel.querySelector(".mars-intro")!.getBoundingClientRect().top + 1
          : panel.querySelector(".workflow-heading")!.getBoundingClientRect().bottom;
        return {
          pageHeading: top("h1"), introduction: top(".header-intro p"), diagram: top(".header-layout > .check-flow"),
          introductionHeight: document.querySelector(".header-intro")!.getBoundingClientRect().height,
          introductionTextHeight: document.querySelector(".header-intro > div")!.getBoundingClientRect().height,
          diagramHeight: document.querySelector(".check-flow")!.getBoundingClientRect().height,
          selectorLabel: top("#workflow-selector-label"), selector: top(".workflow-switcher"), panel: top("#" + id + "-workflow"),
          panelHeading: headingText.getBoundingClientRect().top + scrollY, divider: divider + scrollY,
        };
      }, id);
      positions.push({ ...position, extraLines: cards.some(card => card.descriptionLines > 2 || card.headingLines > 1) });
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.offsetWidth)).toBe(0);
    }
    if (stable) {
      for (const [index, position] of positions.entries()) {
        if (!position.extraLines && !positions[0].extraLines) {
          expect(position.diagramHeight).toBeCloseTo(positions[0].diagramHeight, 0);
        }
        if (Math.abs(position.introductionTextHeight - positions[0].introductionTextHeight) < 0.5) {
          expect(position.introductionHeight).toBeCloseTo(positions[0].introductionHeight, 0);
        }
        for (const key of ["pageHeading", "introduction", "diagram", "selectorLabel", "selector", "panel", "panelHeading", "divider"] as const) {
          // Natural wrapping may make an introduction or a step description taller.
          const introductionGrowth = position.introductionHeight - positions[0].introductionHeight;
          const diagramGrowth = position.diagramHeight - positions[0].diagramHeight;
          const offset = key === "pageHeading" || key === "introduction" ? 0
            : key === "diagram" ? introductionGrowth : introductionGrowth + diagramGrowth;
          expect(position[key] - offset, `${width}px, ${size}, ${scale}%, ${workflows[index][0]}: ${key}`).toBeCloseTo(positions[0][key], 0);
        }
      }
    }
  }
});

test("detects horizontal overflow inside a reserved scrollbar gutter", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 900 });
  await page.goto("/");
  const overflow = () => page.evaluate(() =>
    document.documentElement.scrollWidth - document.documentElement.offsetWidth);
  await expect.poll(overflow).toBe(0);

  // The root's client width can include an unused scrollbar gutter in headless
  // Chromium. Even overflow smaller than the gutter must fail the layout check.
  const probe = await page.evaluateHandle(() => {
    const element = document.createElement("div");
    element.style.width = `${document.documentElement.offsetWidth + 7}px`;
    element.style.height = "10px";
    document.body.append(element);
    return element;
  });
  await expect.poll(overflow).toBe(7);
  await probe.evaluate(element => element.remove());
  await probe.dispose();
  await expect.poll(overflow).toBe(0);
});
