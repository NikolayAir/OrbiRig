import { readFileSync } from "node:fs";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { holdNextFileRead } from "./file-read-support";

function fixture(name: string): Buffer {
  return readFileSync(new URL(`./fixtures/${name}`, import.meta.url));
}

async function chooseFile(page: Page, buffer: Buffer, openPicker: (button: Locator) => Promise<void> = button => button.click()) {
  const open = page.getByRole("button", { name: "Open JSON file", exact: true });
  const choosing = page.waitForEvent("filechooser");
  await openPicker(open);
  await (await choosing).setFiles({ name: "evidence.json", mimeType: "application/json", buffer });
}

const mobileWidths = [320, 375, 393, 414, 440];
for (const { scale, widths } of [
  { scale: 100, widths: [...mobileWidths, 1440] },
  { scale: 200, widths: [...mobileWidths, 1440, 2560] },
]) for (const width of widths) {
  test(`Open JSON file fits both panel headers at ${width}px with ${scale}% text`, async ({ page, browserName }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/");
    if (scale === 200) {
      await page.addStyleTag({ content: ':root { font-size: 200%; font-family: Verdana, "DejaVu Sans", sans-serif; }' });
    }
    const tab = browserName === "webkit" && process.platform === "darwin" ? "Alt+Tab" : "Tab";
    const wide = (width === 1440 && scale === 100) || width === 2560;

    for (const field of ["Observation evidence JSON", "Evidence JSON"]) {
      if (field === "Evidence JSON") {
        await page.getByRole("button", { name: "Show Inspect evidence", exact: true }).click();
      }
      const open = page.getByRole("button", { name: "Open JSON file", exact: true });
      const text = open.locator(".evidence-file-action-label");
      await expect(open).toHaveAttribute("title", "Open JSON file");
      await expect(open.locator("svg")).toBeVisible();
      if (width === 320 || (scale === 200 && mobileWidths.includes(width))) {
        await expect(text).toBeHidden();
      }
      if (wide) {
        await expect(text).toBeVisible();
      }
      const example = page.getByRole("button", { name: "Load example", exact: true });
      await open.focus();
      await page.keyboard.press(tab);
      await expect(example).toBeFocused();
      await page.keyboard.press(`Shift+${tab}`);
      await expect(open).toBeFocused();
      await expect(open).toHaveCSS("outline-style", "solid");
      const position = await open.evaluate(button => {
        const group = button.closest(".workflow-input-actions")!;
        const panel = group.closest(".workflow-panel")!;
        const editorHeading = panel.querySelector(".evidence-editor-heading")!;
        const label = editorHeading.querySelector("label")!;
        const text = label.firstChild!;
        const range = document.createRange();
        const fragmented = Array.from(text.textContent!.matchAll(/\S+/g)).some(word => {
          range.setStart(text, word.index);
          range.setEnd(text, word.index + word[0].length);
          return range.getClientRects().length > 1;
        });
        range.selectNodeContents(label);
        const box = button.getBoundingClientRect();
        const example = group.querySelector(".example-picker-trigger")!.getBoundingClientRect();
        const style = getComputedStyle(button);
        const outline = parseFloat(style.outlineOffset) + parseFloat(style.outlineWidth);
        return {
          width: box.width,
          height: box.height,
          beside: box.right <= example.left + 0.5 && box.top < example.bottom && box.bottom > example.top,
          above: box.bottom <= example.top,
          focusFits: box.left >= outline && box.right + outline <= window.innerWidth,
          fragmented,
          labelLines: range.getClientRects().length,
          pageOverflow: document.documentElement.scrollWidth - document.documentElement.offsetWidth,
        };
      });
      expect(position.width).toBeGreaterThanOrEqual(44);
      expect(position.height).toBeGreaterThanOrEqual(44);
      expect(position.beside || position.above).toBe(true);
      if (wide) expect(position.beside).toBe(true);
      expect(position.focusFits).toBe(true);
      expect(position.fragmented).toBe(false);
      if (wide) expect(position.labelLines).toBe(1);
      expect(position.pageOverflow).toBe(0);
      await page.getByRole("button", { name: `About ${field}`, exact: true }).focus();
      await expect(page.getByRole("tooltip")).toBeVisible();
      await page.keyboard.press(tab);
      await expect(page.getByRole("textbox", { name: field, exact: true })).toBeFocused();
    }
  });
}

test("a file with repeated JSON fields is sent as read and rejected by inspection", async ({ page }) => {
  const text = fixture("duplicate-keys.json.txt").toString("utf8").replaceAll("\n", "\r\n");
  const file = Buffer.from(text);
  const requests: string[] = [];
  page.on("request", request => {
    if (new URL(request.url()).pathname.startsWith("/api/")) requests.push(request.url());
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Show Inspect evidence", exact: true }).click();
  await chooseFile(page, file);

  await expect(page.getByLabel("Evidence JSON", { exact: true })).toHaveValue(text.replaceAll("\r\n", "\n"));
  await expect(page.getByText("File opened.", { exact: true })).toBeVisible();
  expect(requests).toHaveLength(0);

  const submitted = page.waitForResponse("**/api/inspect/observation");
  await page.getByRole("button", { name: "Inspect evidence", exact: true }).click();
  const response = await submitted;
  expect(response.status()).toBe(422);
  expect(response.request().postDataBuffer()).toEqual(file);
  await expect(page.getByRole("alert")).toContainText("JSON contains a repeated field name");
  await expect(page.getByRole("region", { name: "Observation details", exact: true })).toHaveCount(0);
});

test.describe("Opening an observation by touch", () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });

  test("loads only the observation and waits for explicit verification", async ({ page }) => {
    const metadata = {
      execution_id: "imported-rejection",
      executed_at: "2026-08-17T08:00:00Z",
      scenario_id: "nominal_to_nominal_rejection",
    };
    const text = fixture("rejected.json").toString("utf8").replaceAll("\n", "\r\n");
    const apiRequests: string[] = [];
    page.on("request", request => {
      if (new URL(request.url()).pathname.startsWith("/api/")) apiRequests.push(request.url());
    });
    await page.goto("/");
    const executionId = page.getByLabel("Execution ID", { exact: true });
    const executedAt = page.getByLabel("Execution time (UTC)", { exact: true });
    const scenario = page.getByLabel("Scenario", { exact: true });
    await executionId.fill(metadata.execution_id);
    await executedAt.fill(metadata.executed_at);
    await scenario.selectOption(metadata.scenario_id);
    await chooseFile(page, Buffer.from(text), button => button.tap());

    await expect(page.getByLabel("Observation evidence JSON", { exact: true })).toHaveValue(text.replaceAll("\r\n", "\n"));
    await expect(executionId).toHaveValue(metadata.execution_id);
    await expect(executedAt).toHaveValue(metadata.executed_at);
    await expect(scenario).toHaveValue(metadata.scenario_id);
    expect(apiRequests).toHaveLength(0);

    const submitted = page.waitForResponse("**/api/verify/observation");
    await page.getByRole("button", { name: "Verify observation", exact: true }).tap();
    const response = await submitted;
    expect(response.status()).toBe(200);
    expect(response.request().postDataJSON()).toEqual({ ...metadata, observation_evidence: text });
    await expect(page.getByText("Verification outcome: PASS")).toBeVisible();
  });
});

for (const [workflow, field] of [
  ["Inspect evidence", "Evidence JSON"],
  ["Verify observation", "Observation evidence JSON"],
] as const) {
  for (const { width, scale } of [{ width: 393, scale: 100 }, { width: 320, scale: 200 }]) {
    test(`shows file-reading progress in ${workflow} at ${width}px with ${scale}% text`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.goto("/");
      if (workflow === "Inspect evidence") {
        await page.getByRole("button", { name: "Show Inspect evidence", exact: true }).click();
      }
      if (scale === 200) {
        await page.addStyleTag({ content: ':root { font-size: 200%; font-family: Verdana, "DejaVu Sans", sans-serif; }' });
      }

      const open = page.getByRole("button", { name: "Open JSON file", exact: true });
      await expect(open.locator(".evidence-file-action-label")).toBeHidden();
      const file = fixture("accepted.json");
      const finishRead = await holdNextFileRead(page);
      await chooseFile(page, file, button => button.press("Enter"));
      const reading = page.getByRole("button", { name: "Opening file…", exact: true });
      const label = reading.locator(".evidence-file-action-label");
      try {
        await expect(reading).toBeDisabled();
        await expect(reading).toBeFocused();
        await expect(label).toBeVisible();
        const bounds = await reading.evaluate(button => {
          const label = button.querySelector(".evidence-file-action-label")!.getBoundingClientRect();
          const box = button.getBoundingClientRect();
          return {
            labelFits: label.left >= box.left && label.right <= box.right
              && label.top >= box.top && label.bottom <= box.bottom,
            width: box.width,
            height: box.height,
            overflow: document.documentElement.scrollWidth - document.documentElement.offsetWidth,
          };
        });
        expect(bounds.labelFits).toBe(true);
        expect(bounds.width).toBeGreaterThanOrEqual(44);
        expect(bounds.height).toBeGreaterThanOrEqual(44);
        expect(bounds.overflow).toBe(0);
        await expect(page.getByRole("button", { name: "Load example", exact: true })).toBeDisabled();
      } finally {
        await finishRead();
      }
      await expect(page.getByLabel(field, { exact: true })).toHaveValue(file.toString("utf8"));
      await expect(open).toBeEnabled();
      await expect(open).toBeFocused();
      await expect(open.locator(".evidence-file-action-label")).toBeHidden();
    });
  }

  test(`distinguishes a rejected file from form inputs and results in ${workflow}`, async ({ page }) => {
    const inspecting = workflow === "Inspect evidence";
    const endpoint = inspecting ? "/api/inspect/verified-execution" : "/api/verify/observation";
    const original = inspecting
      ? readFileSync(new URL("../../docs/examples/verified-execution.json", import.meta.url))
      : fixture("accepted.json");
    let requests = 0;
    page.on("request", request => { if (new URL(request.url()).pathname === endpoint) requests += 1; });

    await page.setViewportSize({ width: 393, height: 640 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/");
    if (inspecting) {
      await page.getByRole("button", { name: "Show Inspect evidence", exact: true }).click();
      await page.getByLabel("Verified execution", { exact: true }).check();
    } else {
      await page.getByLabel("Execution ID", { exact: true }).fill("retained-file-check");
      await page.getByLabel("Execution time (UTC)", { exact: true }).fill("2026-12-17T17:00:00Z");
      await page.getByLabel("Scenario", { exact: true }).selectOption("nominal_to_safe_mode");
    }

    const input = page.getByLabel(field, { exact: true });
    const open = page.getByRole("button", { name: "Open JSON file", exact: true });
    const submit = page.getByRole("button", { name: workflow, exact: true });
    const result = page.getByRole("region", { name: "Verified execution", exact: true });
    const status = page.getByRole("status");
    const alert = page.getByRole("alert");
    const context = "Any result or request error shown is for the current form inputs.";
    const choose = (buffer: Buffer) => chooseFile(page, buffer, async button => {
      await button.scrollIntoViewIfNeeded();
      await button.press("Enter");
    });

    async function check() {
      const reply = page.waitForResponse("**" + endpoint);
      await submit.click();
      return reply;
    }

    await choose(original);
    await expect(input).toHaveValue(original.toString("utf8"));
    expect(requests).toBe(0);
    const first = await check();
    expect(first.status()).toBe(200);
    await expect(result.getByText("Verification outcome: PASS")).toBeVisible();
    await expect(status).toContainText("PASS");

    // An empty selection models closing the chooser without replacing the input.
    const emptySelection = page.waitForEvent("filechooser");
    await open.scrollIntoViewIfNeeded();
    await open.press("Enter");
    await (await emptySelection).setFiles([]);
    await expect(alert).toHaveCount(0);
    await expect(input).toHaveValue(original.toString("utf8"));
    await expect(result.getByText("Verification outcome: PASS")).toBeVisible();

    await choose(Buffer.alloc(4 * 1024 * 1024 + 1, 32));
    await expect(alert).toContainText("exceeds 4 MiB");
    await expect(status).toBeEmpty();
    await expect(open).toBeFocused();
    await expect(open).toBeInViewport({ ratio: 1 });
    await expect(input).toHaveValue(original.toString("utf8"));
    await expect(result.getByText("Verification outcome: PASS")).toBeVisible();
    expect(requests).toBe(1);

    const downloaded = page.waitForEvent("download");
    await result.getByRole("button", { name: inspecting ? "Download evidence JSON" : "Download result JSON" }).press("Enter");
    const expected = inspecting ? original : Buffer.from((await first.json()).verified_execution_evidence);
    expect(readFileSync(await (await downloaded).path())).toEqual(expected);

    if (inspecting) {
      await page.getByLabel("Observation", { exact: true }).check();
    } else {
      await page.getByLabel("Execution ID", { exact: true }).fill("updated-file-check");
    }
    await expect(status).toContainText("Inputs changed.");
    await expect(alert).toContainText("The editor kept its previous contents.");
    await expect(alert).toContainText(context);
    await expect(input).toHaveValue(original.toString("utf8"));
    await expect(result).toHaveCount(0);
    expect(requests).toBe(1);
    if (inspecting) await page.getByLabel("Verified execution", { exact: true }).check();

    await choose(Buffer.from("{}"));
    await expect(input).toHaveValue("{}");
    await expect(alert).toHaveCount(0);
    expect(requests).toBe(1);
    expect((await check()).status()).toBe(422);
    const requestError = alert.filter({ hasText: inspecting ? "Invalid evidence" : "Input error" });
    await expect(requestError).toBeVisible();

    await choose(Buffer.from([0xc3, 0x28]));
    const fileError = alert.filter({ hasText: "not valid UTF-8" });
    await expect(fileError).toContainText(context);
    await expect(requestError).toBeVisible();
    await expect(result).toHaveCount(0);
    await expect(input).toHaveValue("{}");
    await expect(open).toBeFocused();
    expect(requests).toBe(2);

    const failing = inspecting ? fixture("failed-execution.json") : Buffer.from(JSON.stringify({
      ...JSON.parse(original.toString("utf8")), telemetry: { operating_mode: "NOMINAL" },
    }));
    await choose(failing);
    await expect(input).toHaveValue(failing.toString("utf8"));
    await expect(alert).toHaveCount(0);
    expect(requests).toBe(2);
    expect((await check()).status()).toBe(200);
    await expect(result.getByText("Verification outcome: FAIL")).toBeVisible();
    await expect(status).toContainText("FAIL");
    expect(requests).toBe(3);
  });

  test(`the same file can be chosen again after cancelling replacement with Escape in ${workflow}`, async ({ page, browserName }) => {
    await page.setViewportSize({ width: 320, height: 800 });
    await page.goto("/");
    if (workflow === "Inspect evidence") {
      await page.getByRole("button", { name: "Show Inspect evidence", exact: true }).click();
    }
    await page.addStyleTag({ content: ':root { font-family: Verdana, "DejaVu Sans", sans-serif; font-size: 200%; }' });
    const input = page.getByLabel(field, { exact: true });
    const open = page.getByRole("button", { name: "Open JSON file", exact: true });
    const tab = browserName === "webkit" && process.platform === "darwin" ? "Alt+Tab" : "Tab";
    await input.fill("edited draft");
    await open.focus();
    await page.keyboard.press(tab);
    await expect(page.getByRole("button", { name: "Load example", exact: true })).toBeFocused();
    await page.keyboard.press(`Shift+${tab}`);
    await expect(open).toBeFocused();
    await expect(open).toHaveCSS("outline-style", "solid");
    await expect(open.locator("svg")).toHaveAttribute("aria-hidden", "true");
    expect(await open.evaluate(button => button.scrollWidth <= button.clientWidth)).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.offsetWidth)).toBe(0);

    const file = fixture("accepted.json");
    const confirmation = page.getByRole("dialog", { name: `Replace ${field}?`, exact: true });
    await chooseFile(page, file, button => button.press("Enter"));
    await expect(confirmation.getByRole("button", { name: "Cancel", exact: true })).toBeFocused();
    await expect(input).toHaveValue("edited draft");
    await page.keyboard.press("Escape");
    await expect(confirmation).toHaveCount(0);
    await expect(input).toHaveValue("edited draft");
    await expect(open).toBeFocused();

    await chooseFile(page, file, button => button.press("Enter"));
    await expect(confirmation.getByRole("button", { name: "Cancel", exact: true })).toBeFocused();
    await page.keyboard.press(tab);
    await expect(confirmation.getByRole("button", { name: `Replace ${field}`, exact: true })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(confirmation).toHaveCount(0);
    await expect(input).toHaveValue(file.toString("utf8"));
    await expect(open).toBeFocused();
    await expect(page.getByRole("button", { name: workflow, exact: true })).toBeEnabled();
  });

  test(`closing file replacement after a resize brings the button into view in ${workflow}`, async ({ page, browserName }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/");
    if (workflow === "Inspect evidence") {
      await page.getByRole("button", { name: "Show Inspect evidence", exact: true }).click();
    }
    const input = page.getByLabel(field, { exact: true });
    const open = page.getByRole("button", { name: "Open JSON file", exact: true });
    await input.fill("edited draft");
    const tab = browserName === "webkit" && process.platform === "darwin" ? "Alt+Tab" : "Tab";
    await open.focus();
    await page.keyboard.press(tab);
    await expect(page.getByRole("button", { name: "Load example", exact: true })).toBeFocused();
    await page.keyboard.press(`Shift+${tab}`);
    await expect(open).toBeFocused();
    await chooseFile(page, fixture("accepted.json"), button => button.press("Enter"));
    const confirmation = page.getByRole("dialog", { name: `Replace ${field}?`, exact: true });
    await expect(confirmation.getByRole("button", { name: "Cancel", exact: true })).toBeFocused();

    await page.setViewportSize({ width: 320, height: 480 });
    await page.keyboard.press("Escape");
    await expect(confirmation).toHaveCount(0);
    await expect(open).toBeFocused();
    await expect(open).toBeInViewport({ ratio: 1 });
    await expect(open).toHaveCSS("outline-style", "solid");
    await expect(input).toHaveValue("edited draft");
  });
}
