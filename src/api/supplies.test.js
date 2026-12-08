import {afterEach, describe, expect, it, vi} from "vitest";
import {createSupply, deleteSupply, updateSupply} from "./supplies.js";

describe("supply mutation safety", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("reuses an idempotency key and sends the reviewed version", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      json: async () => ({data: {id: 7}, success: true}),
      ok: true,
    });
    vi.stubGlobal("fetch", fetchMock);
    const supply = {
      id: 7,
      name: "Massage oil",
      stock: 4,
      updatedAt: "2026-12-07T18:00:00.000Z",
    };

    await updateSupply(7, supply);
    await updateSupply(7, {...supply});

    const firstRequest = fetchMock.mock.calls[0][1];
    const secondRequest = fetchMock.mock.calls[1][1];
    expect(firstRequest.headers["Idempotency-Key"]).toBeTruthy();
    expect(secondRequest.headers["Idempotency-Key"]).toBe(
      firstRequest.headers["Idempotency-Key"],
    );
    expect(JSON.parse(firstRequest.body).updatedAt).toBe(supply.updatedAt);
  });

  it("reuses an idempotency key when creation is retried", async () => {
    const fetchMock = vi.fn().mockResolvedValue({json: async () => ({success: true}), ok: true});
    vi.stubGlobal("fetch", fetchMock);
    const supply = {name: "Massage oil", stock: 4};
    await createSupply(supply);
    await createSupply({...supply});
    expect(fetchMock.mock.calls[0][1].headers["Idempotency-Key"]).toBeTruthy();
    expect(fetchMock.mock.calls[1][1].headers["Idempotency-Key"]).toBe(fetchMock.mock.calls[0][1].headers["Idempotency-Key"]);
  });

  it("sends the reviewed version and stable key when deleting", async () => {
    const fetchMock = vi.fn().mockResolvedValue({json: async () => ({success: true}), ok: true});
    vi.stubGlobal("fetch", fetchMock);
    const updatedAt = "2026-12-08T16:00:00.000Z";
    await deleteSupply(7, updatedAt);
    await deleteSupply(7, updatedAt);
    const firstHeaders = fetchMock.mock.calls[0][1].headers;
    expect(firstHeaders["X-Expected-Updated-At"]).toBe(updatedAt);
    expect(firstHeaders["Idempotency-Key"]).toBeTruthy();
    expect(fetchMock.mock.calls[1][1].headers["Idempotency-Key"]).toBe(firstHeaders["Idempotency-Key"]);
  });
});
