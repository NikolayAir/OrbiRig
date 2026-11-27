import { afterEach, describe, expect, it, vi } from "vitest";

import { runEpsSimulation } from "./api";

afterEach(() => vi.unstubAllGlobals());

describe("EPS run requests", () => {
  it("sends the fixed scenario and selected profile", async () => {
    const request = vi.fn<typeof fetch>().mockResolvedValue(new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", request);
    const signal = new AbortController().signal;

    const result = await runEpsSimulation("payload_stuck_on", signal);
    expect(request).toHaveBeenCalledWith("/api/simulation/eps/run", {
      method: "POST",
      signal,
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: '{"scenario_id":"eps_eclipse","fault_profile":"payload_stuck_on"}',
    });
    expect(result.kind).toBe("error");
  });

  it("keeps unavailable or incompatible responses out of verification", async () => {
    const request = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response("{}", { status: 502 }))
      .mockResolvedValueOnce(new Response("{}", { status: 429 }));
    vi.stubGlobal("fetch", request);

    const signal = new AbortController().signal;
    await expect(runEpsSimulation("none", signal)).resolves.toMatchObject({ kind: "error" });
    await expect(runEpsSimulation("none", signal)).resolves.toMatchObject({
      kind: "error", message: "A simulation is already running. Try again shortly.",
    });
  });
});
