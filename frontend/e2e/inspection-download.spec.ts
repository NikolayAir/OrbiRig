import { readFileSync } from "node:fs";
import { expect, test, type Locator, type Page } from "@playwright/test";

import { chooseTheme } from "./appearance-support";

import { chooseExample } from "./example-support";

const DOWNLOAD = "Download evidence JSON";

async function openEvidenceFile(page: Page, name: string, buffer: Buffer, replaceEdited = false) {
  const choosing = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Open JSON file", exact: true }).click();
  await (await choosing).setFiles({ name, mimeType: "application/json", buffer });
  if (replaceEdited) {
    await page.getByRole("button", { name: "Replace Evidence JSON", exact: true }).click();
  }
  await expect(page.getByText("File opened.", { exact: true })).toBeVisible();
}

async function inspect(page: Page, endpoint: string, submitted: Buffer) {
  const pending = page.waitForResponse(`**/api/inspect/${endpoint}`);
  await page.getByRole("button", { name: "Inspect evidence", exact: true }).click();
  const response = await pending;
  expect(response.status()).toBe(200);
  expect(response.request().postDataBuffer()?.equals(submitted)).toBe(true);
}

async function downloadFile(page: Page, filename: string, activate: () => Promise<void>) {
  const pending = page.waitForEvent("download");
  await activate();
  const download = await pending;
  expect(download.suggestedFilename()).toBe(filename);
  expect(await download.failure()).toBeNull();
  return readFileSync((await download.path())!);
}

async function expectResultLayout(result: Locator, stacked: boolean) {
  const { overview, title, action, badge, description, pageOverflow } = await result.evaluate(section => {
    const bounds = (selector: string) => section.querySelector(selector)?.getBoundingClientRect().toJSON();
    return {
      overview: bounds(".result-overview")!,
      title: bounds(".result-title h2")!,
      action: bounds(".result-actions button")!,
      badge: bounds(".result-title > .outcome-badge"),
      description: bounds(".result-description")!,
      pageOverflow: document.documentElement.scrollWidth - document.documentElement.offsetWidth,
    };
  });
  if (badge) await expect(result.locator(".result-title > .outcome-badge .status-icon")).toBeVisible();
  expect(pageOverflow).toBe(0);
  expect(action.width).toBeGreaterThanOrEqual(44);
  expect(action.height).toBeGreaterThanOrEqual(44);
  expect(action.left).toBeGreaterThanOrEqual(overview.left);
  expect(action.right).toBeLessThanOrEqual(overview.right + 0.05);
  if (stacked) {
    expect(action.top).toBeGreaterThan(description.bottom);
  } else {
    expect(action.right).toBeCloseTo(overview.right, 1);
    expect(action.top).toBeLessThan(title.bottom);
    expect(action.bottom).toBeGreaterThan(title.top);
    expect(action.left).toBeGreaterThan(badge?.right ?? title.right);
    expect(description.top).toBeGreaterThan(action.bottom);
  }
  return { title, badge };
}

async function enlargeNightText(page: Page) {
  await chooseTheme(page, "night");
  await page.getByRole("combobox", { name: "Text size" }).selectOption("large");
  await page.locator("html").evaluate(root => { root.style.fontSize = "calc(200% * var(--text-scale))"; });
  await expect(page.locator("html")).toHaveCSS("font-size", "36px");
}

for (const width of [1440, 320]) {
  test(`sequence inspection preserves execution ID spacing and order at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/");
    if (width === 320) await enlargeNightText(page);
    await page.getByRole("button", { name: "Show Inspect evidence", exact: true }).click();
    await page.getByRole("radio", { name: "Verified execution sequence" }).check();

    // Both a run of spaces and an unbroken word must fit a narrow field.
    const suffix = " ".repeat(24) + "x".repeat(80);
    const ids = width === 320
      ? [` run 7${suffix} `, ` run  7${suffix} `]
      : [" בדיקה א ", " בדיקה  א "];
    const example = readFileSync(new URL("../../docs/examples/verified-sequence.json", import.meta.url), "utf8");
    const source = Buffer.from(example.replaceAll("example-001", ids[0]).replaceAll("example-002", ids[1]));
    await openEvidenceFile(page, "sequence.json", source);
    await inspect(page, "verified-execution-sequence", source);
    await expect(page.getByText("Sequence outcome: PASS", { exact: true })).toBeVisible();

    async function checkExecutionIdPair(fields: Locator) {
      await expect(fields).toHaveCount(ids.length);
      for (const field of await fields.all()) {
        await expect(field).toBeVisible();
      }
      // Text assertions alone cannot detect spaces collapsed by the browser.
      const measurements = await fields.evaluateAll(elements => elements.map(element => {
        const range = document.createRange();
        range.selectNodeContents(element);
        const fragments = Array.from(range.getClientRects());
        const field = element.closest("dd");
        if (!field) throw new Error("Execution ID has no containing <dd> for the bounds check.");
        const bounds = field.getBoundingClientRect();
        const box = range.getBoundingClientRect();
        const spaceWidths: number[] = [];
        const textNodes = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
        for (let node = textNodes.nextNode(); node; node = textNodes.nextNode()) {
          for (const { index } of (node.textContent ?? "").matchAll(/ /g)) {
            range.setStart(node, index);
            range.setEnd(node, index + 1);
            spaceWidths.push(range.getBoundingClientRect().width);
          }
        }
        return {
          id: element.textContent,
          left: box.left,
          right: box.right,
          width: box.width,
          spaceWidths,
          // A single line can contain several text fragments.
          wrapped: fragments.some(rect => rect.top >= fragments[0].bottom),
          fits: fragments.every(rect => rect.left >= bounds.left - 1 && rect.right <= bounds.right + 1),
        };
      }));
      expect(measurements.map(field => field.id)).toEqual(ids);
      for (const [index, field] of measurements.entries()) {
        const expectedSpaceCount = ids[index].split(" ").length - 1;
        expect(field.spaceWidths, `Measured spaces in ID ${index + 1}`).toHaveLength(expectedSpaceCount);
        expect(field.spaceWidths.length).toBeGreaterThan(0);
        expect(Math.min(...field.spaceWidths), `Width of the narrowest space in ID ${index + 1}`).toBeGreaterThan(0);
        if (width === 320) {
          expect(field).toMatchObject({ wrapped: true, fits: true });
        }
      }
      if (width !== 320) {
        expect(measurements[1].width).toBeGreaterThan(measurements[0].width);
      }
      return measurements;
    }

    await checkExecutionIdPair(page.locator(".sequence-member-identity .execution-id"));
    for (const member of [1, 2]) {
      await page.getByRole("button", { name: `Show details for member ${member}`, exact: true }).click();
    }
    await checkExecutionIdPair(page.locator(".execution-summary-fields .execution-id"));
    await page.getByRole("button", { name: /^Show details for continuity check 1,/ }).click();
    const boundary = page.locator(".continuity-boundary-fields");
    const [previous, next] = await checkExecutionIdPair(boundary.locator(".execution-id"));
    const arrow = boundary.getByText("→");
    await expect(arrow).toBeVisible();
    if (width === 1440) {
      const centre = await arrow.evaluate(element => {
        const box = element.getBoundingClientRect();
        return box.left + box.width / 2;
      });
      expect(previous.right).toBeLessThan(centre);
      expect(next.left).toBeGreaterThan(centre);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.offsetWidth)).toBe(0);
    const saved = await downloadFile(page, "orbirig-verified-execution-sequence.json",
      () => page.getByRole("button", { name: DOWNLOAD, exact: true }).click());
    expect(saved.equals(source)).toBe(true);
  });
}

for (const [type, endpoint, heading, example, outcome, width] of [
  ["Observation", "observation", "Observation details", "Standard example", null, 390],
  ["Verified execution", "verified-execution", "Verified execution", "Standard example", "Verification outcome: PASS", 1440],
  ["Verified execution", "verified-execution", "Verified execution", "Failing example", "Verification outcome: FAIL", 320],
  ["Verified execution sequence", "verified-execution-sequence", "Verified execution sequence", "Standard example", "Sequence outcome: PASS", 1440],
  ["Verified execution sequence", "verified-execution-sequence", "Verified execution sequence", "Long sequence", "Sequence outcome: FAIL", 1440],
] as const) {
  test(`downloads and reopens the inspected ${type} ${example.toLowerCase()}`, async ({ page, browserName }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/");
    if (width === 320) await enlargeNightText(page);

    await page.getByRole("button", { name: "Show Inspect evidence", exact: true }).click();
    await page.getByRole("radio", { name: type, exact: true }).check();
    await chooseExample(page, example);
    const editor = page.getByLabel("Evidence JSON", { exact: true });
    const text = (await editor.inputValue()).trimEnd().replaceAll("\n", "\r\n");
    const source = Buffer.from(` \t\r\n${text}\r\n\r\n `);
    const filename = `orbirig-${endpoint}.json`;
    await openEvidenceFile(page, "source.json", source);

    const requests: string[] = [];
    page.on("request", request => {
      if (new URL(request.url()).pathname.startsWith("/api/")) requests.push(request.url());
    });
    await inspect(page, endpoint, source);

    const result = page.getByRole("region", { name: heading, exact: true });
    const resultHeading = result.getByRole("heading", { name: heading, exact: true });
    const action = result.getByRole("button", { name: DOWNLOAD, exact: true });
    const context = outcome === null ? "Valid observation evidence" : "Valid saved evidence";
    await expect(result.getByText(context, { exact: true })).toBeVisible();
    if (outcome === null) {
      await expect(result.locator(".outcome-badge")).toHaveCount(0);
    } else {
      await expect(result.getByText(outcome, { exact: true })).toBeVisible();
    }
    await expect(action).toBeVisible();
    await expectResultLayout(result, width < 1440);
    await expect(resultHeading).toBeFocused();
    await page.keyboard.press(browserName === "webkit" && process.platform === "darwin" ? "Alt+Tab" : "Tab");
    await expect(action).toBeFocused();
    await expect(action).toHaveCSS("outline-style", "solid");

    if (example === "Long sequence") {
      await result.getByRole("button", { name: "Next page", exact: true }).first().click();
      await expect(result.locator(".sequence-page-status")).toHaveText("Showing members 26–50 of 100.");
      const paged = await downloadFile(page, filename, () => action.click());
      expect(paged.equals(source)).toBe(true);

      await result.getByRole("checkbox", { name: "Show failures and related records" }).check();
      await expect(result.locator(".sequence-page-status")).toContainText("Showing matching members");
      const details = result.getByRole("button", { name: /^(Show|Hide) details for member / }).first();
      await details.click();
      await expect(details).toHaveAttribute("aria-expanded", "true");
    }

    const saved = await downloadFile(page, filename, () => example === "Long sequence"
      ? action.click()
      : page.keyboard.press("Enter"));
    expect(saved.equals(source)).toBe(true);
    expect(requests).toHaveLength(1);

    await editor.fill("");
    await expect(action).toHaveCount(0);
    await openEvidenceFile(page, filename, saved, true);
    await inspect(page, endpoint, source);
    await expect(result.getByText(context, { exact: true })).toBeVisible();
    if (outcome !== null) await expect(result.getByText(outcome, { exact: true })).toBeVisible();
    if (example === "Long sequence") {
      await expect(result.locator(".sequence-page-status")).toHaveText("Showing members 1–25 of 100.");
      await page.setViewportSize({ width: 320, height: 900 });
      await enlargeNightText(page);
      await expectResultLayout(result, true);
      await expect(result.locator(".sequence-member .outcome-badge .status-icon").first()).toBeVisible();
    }
    await expect(action).toBeEnabled();
    expect(requests).toHaveLength(2);
  });
}

for (const [type, stackedWidth, inlineWidth] of [
  ["Verified execution", 688, 768],
  ["Verified execution sequence", 768, 900],
] as const) {
  test(`keeps the ${type} outcome beside its heading at intermediate widths`, async ({ page }) => {
    await page.setViewportSize({ width: stackedWidth, height: 900 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/");
    await page.locator("html").evaluate(root => {
      root.style.fontFamily = 'Verdana, "DejaVu Sans", sans-serif';
    });
    await page.getByRole("button", { name: "Show Inspect evidence", exact: true }).click();
    await page.getByRole("radio", { name: type, exact: true }).check();
    await chooseExample(page);
    await page.getByRole("button", { name: "Inspect evidence", exact: true }).click();
    const result = page.getByRole("region", { name: type, exact: true });
    await expect(result.getByRole("button", { name: DOWNLOAD })).toBeVisible();

    for (const [width, stacked] of [[stackedWidth, true], [inlineWidth, false]] as const) {
      await page.setViewportSize({ width, height: 900 });
      const { title, badge } = await expectResultLayout(result, stacked);
      expect(badge.left).toBeGreaterThan(title.right);
      expect(badge.top).toBeLessThan(title.bottom);
      expect(badge.bottom).toBeGreaterThan(title.top);
    }
  });
}

test("keeps sequence check status badges clear of observed values with enlarged text", async ({ page }) => {
  await page.setViewportSize({ width: 600, height: 900 });
  await page.goto("/");
  await enlargeNightText(page);
  await page.addStyleTag({ content: ':root { font-family: Verdana, "DejaVu Sans", sans-serif; }' });
  await page.getByRole("button", { name: "Show Inspect evidence" }).click();
  await page.getByRole("radio", { name: "Verified execution sequence", exact: true }).check();
  await chooseExample(page, "Failing example");
  await page.getByRole("button", { name: "Inspect evidence", exact: true }).click();

  const result = page.getByRole("region", { name: "Verified execution sequence", exact: true });
  await result.getByRole("button", { name: /^Show details for member/ }).first().click();
  const check = result.locator(".sequence-member-details .invariant-values").first();
  await expect(check.locator(".outcome-badge .status-icon")).toBeVisible();
  const { actualBottom, badgeTop } = await check.evaluate(values => ({
    actualBottom: values.querySelector("div:nth-child(2) dd")!.getBoundingClientRect().bottom,
    badgeTop: values.querySelector(".outcome-badge")!.getBoundingClientRect().top,
  }));
  expect(badgeTop).toBeGreaterThanOrEqual(actualBottom);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.offsetWidth)).toBe(0);
});

test.describe("Inspect evidence download by touch", () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });

  test("saves a valid observation by tapping the download button", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("button", { name: "Show Inspect evidence", exact: true }).tap();
    await chooseExample(page);
    const source = Buffer.from(await page.getByLabel("Evidence JSON", { exact: true }).inputValue());
    await inspect(page, "observation", source);

    const action = page.getByRole("button", { name: DOWNLOAD, exact: true });
    const saved = await downloadFile(page, "orbirig-observation.json", () => action.tap());
    expect(saved.equals(source)).toBe(true);
  });
});
