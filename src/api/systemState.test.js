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

  it("sends per-key versions and preserves the conflict details", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      json: async () => ({error: "Stale", conflictKey: "appSettings"}),
      ok: false,
      status: 409,
    });
    vi.stubGlobal("fetch", fetchMock);
    const entries = {appSettings: {compactMode: true}, alertSnoozes: {}};
    const expectedVersions = {appSettings: "2026-12-16T12:00:00Z", alertSnoozes: null};

    await expect(saveSystemStateEntries(entries, expectedVersions)).rejects.toMatchObject({
      status: 409,
      conflictKey: "appSettings",
    });
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({entries, expectedVersions});

    await expect(saveSystemStateEntry("appSettings", entries.appSettings, null)).rejects.toMatchObject({status: 409});
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({payload: entries.appSettings, expectedUpdatedAt: null});
  });
});
