import {afterEach, describe, expect, it, vi} from "vitest";
import {patchNote} from "./notes.js";

describe("note mutation safety", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("reuses an idempotency key when autosave retries the same note version", async () => {
    const fetchMock = vi.fn().mockResolvedValue({json: async () => ({success: true}), ok: true, status: 200});
    vi.stubGlobal("fetch", fetchMock);
    const updates = {expectedVersion: 4, note: "Updated note", title: "Daily plan"};

    await patchNote(12, updates);
    await patchNote(12, updates);

    const firstKey = fetchMock.mock.calls[0][1].headers["Idempotency-Key"];
    expect(firstKey).toBeTruthy();
    expect(fetchMock.mock.calls[1][1].headers["Idempotency-Key"]).toBe(firstKey);
  });
});
