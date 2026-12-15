import {afterEach, describe, expect, it, vi} from "vitest";
import {createService, deleteService, reorderServices, updateService, updateServiceCategories} from "./services.js";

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
    await deleteService(12, "2026-12-07T12:00:00.000Z");

    expect(fetchMock.mock.calls[0][1].headers["X-Expected-Updated-At"])
      .toBe("2026-12-07T12:00:00.000Z");
    expect(fetchMock.mock.calls[0][1].headers["Idempotency-Key"]).toBeTruthy();
    expect(fetchMock.mock.calls[1][1].headers["Idempotency-Key"])
      .toBe(fetchMock.mock.calls[0][1].headers["Idempotency-Key"]);
  });

  it.each([
    ["update", () => updateService(12, {expectedUpdatedAt: "2026-12-07T12:00:00.000Z", name: "Massage"})],
    ["reorder", () => reorderServices([2, 1], [
      {id: 1, updatedAt: "2026-12-07T12:00:00.000Z"},
      {id: 2, updatedAt: "2026-12-07T12:01:00.000Z"},
    ])],
  ])("reuses an idempotency key for service %s retries", async (_label, mutation) => {
    const fetchMock = vi.fn().mockResolvedValue({json: async () => ({data: {}, success: true}), ok: true});
    vi.stubGlobal("fetch", fetchMock);
    await mutation();
    await mutation();
    expect(fetchMock.mock.calls[0][1].headers["Idempotency-Key"]).toBeTruthy();
    if (_label === "reorder") {
      const body = JSON.parse(fetchMock.mock.calls[0][1].body);
      expect(body.ids).toEqual([2, 1]);
      expect(body.expectedVersions).toEqual([
        {id: 1, updatedAt: "2026-12-07T12:00:00.000Z"},
        {id: 2, updatedAt: "2026-12-07T12:01:00.000Z"},
      ]);
    }
    expect(fetchMock.mock.calls[1][1].headers["Idempotency-Key"])
      .toBe(fetchMock.mock.calls[0][1].headers["Idempotency-Key"]);
  });

  it("submits category moves as one batch request", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      json: async () => ({data: [], success: true}),
      ok: true,
    });
    vi.stubGlobal("fetch", fetchMock);
    const updates = [
      {category: "New", expectedUpdatedAt: "2026-12-07T12:00:00.000Z", id: 1},
      {category: "New", expectedUpdatedAt: "2026-12-07T12:01:00.000Z", id: 2},
    ];

    await updateServiceCategories(updates);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toContain("/api/services/categories");
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({updates});
    expect(fetchMock.mock.calls[0][1].headers["Idempotency-Key"]).toBeTruthy();
  });
});
