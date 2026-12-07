import {afterEach, describe, expect, it, vi} from "vitest";
import {deleteService, updateServiceCategories} from "./services.js";

describe("service mutation safety", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("sends the reviewed service version when deleting", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      json: async () => ({data: {}, success: true}),
      ok: true,
    });
    vi.stubGlobal("fetch", fetchMock);

    await deleteService(12, "2026-12-07T12:00:00.000Z");

    expect(fetchMock.mock.calls[0][1].headers["X-Expected-Updated-At"])
      .toBe("2026-12-07T12:00:00.000Z");
  });

  it("submits category moves as one batch request", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      json: async () => ({data: [], success: true}),
      ok: true,
    });
    vi.stubGlobal("fetch", fetchMock);
    const updates = [
      {category: "New", expectedUpdatedAt: "2026-12-07T12:00:00.000Z", id: 1, name: "A"},
      {category: "New", expectedUpdatedAt: "2026-12-07T12:01:00.000Z", id: 2, name: "B"},
    ];

    await updateServiceCategories(updates);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toContain("/api/services/categories");
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({updates});
  });
});
