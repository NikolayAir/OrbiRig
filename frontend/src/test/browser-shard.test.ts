// @vitest-environment node

import { execFile } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { expect, it } from "vitest";

const run = promisify(execFile);
const cli = fileURLToPath(import.meta.resolve("@playwright/test/cli"));

async function list(...args: string[]) {
  // Exercise the configured reporter. A CLI reporter override would bypass it.
  const report = await mkdtemp(join(tmpdir(), "orbirig-shard-"));
  try {
    const { stdout } = await run(process.execPath, [cli, "test", "--list", "--project=chromium", ...args], {
      env: { ...process.env, PLAYWRIGHT_HTML_OUTPUT_DIR: report },
    });
    return stdout.split("\n").filter(line => line.includes("[chromium]"));
  } finally {
    await rm(report, { recursive: true, force: true });
  }
}

it("distributes consecutive tests across shards and rejects an empty selection", async () => {
  const tests = await list();
  expect(tests.length).toBeGreaterThan(2);
  expect(new Set(tests).size).toBe(tests.length);

  for (const shard of [1, 2]) {
    expect(await list(`--shard=${shard}/2`)).toEqual(tests.filter((_, index) => index % 2 === shard - 1));
  }

  const empty = tests.length + 1;
  await expect(list(`--shard=${empty}/${empty}`)).rejects.toMatchObject({
    code: 1,
    stderr: expect.stringContaining("Browser shard selected no tests"),
  });
}, 30_000);
