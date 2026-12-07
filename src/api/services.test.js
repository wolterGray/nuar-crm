import {afterEach, describe, expect, it, vi} from "vitest";
import {createService, deleteService, updateServiceCategories} from "./services.js";

describe("service mutation safety", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("reuses an idempotency key for an immediate service creation retry", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      json: async () => ({data: {id: 12}, success: true}),
      ok: true,
    });
    vi.stubGlobal("fetch", fetchMock);
    const service = {name: "Massage", variants: [{duration: 60, price: 200}]};

    await createService(service);
    await createService({...service});

    const firstKey = fetchMock.mock.calls[0][1].headers["Idempotency-Key"];
    expect(firstKey).toBeTruthy();
    expect(fetchMock.mock.calls[1][1].headers["Idempotency-Key"]).toBe(firstKey);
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
