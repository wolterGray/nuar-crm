import {afterEach, describe, expect, it, vi} from "vitest";
import {saveSystemStateEntries, saveSystemStateEntry} from "./systemState.js";

describe("system state mutation safety", () => {
  afterEach(() => vi.unstubAllGlobals());

  it.each([
    ["single", () => saveSystemStateEntry("appSettings", {compactMode: true})],
    ["bulk", () => saveSystemStateEntries({appSettings: {compactMode: true}, alertSnoozes: {}})],
  ])("reuses an idempotency key for %s-state retries", async (_label, mutation) => {
    const fetchMock = vi.fn().mockResolvedValue({json: async () => ({success: true}), ok: true});
    vi.stubGlobal("fetch", fetchMock);

    await mutation();
    await mutation();

    const firstKey = fetchMock.mock.calls[0][1].headers["Idempotency-Key"];
    expect(firstKey).toBeTruthy();
    expect(fetchMock.mock.calls[1][1].headers["Idempotency-Key"]).toBe(firstKey);
  });
});
