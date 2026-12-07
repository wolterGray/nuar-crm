import {afterEach, describe, expect, it, vi} from "vitest";
import {createClient, deleteClient, updateClient} from "./clients.js";

const successfulResponse = () => ({
  json: async () => ({data: {id: 7}, success: true}),
  ok: true,
});

describe("client mutation safety", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("reuses an idempotency key for an immediate create retry", async () => {
    const fetchMock = vi.fn().mockImplementation(async () => successfulResponse());
    vi.stubGlobal("fetch", fetchMock);
    const client = {name: "Client", phone: "+48123123123"};

    await createClient(client);
    await createClient({...client});

    const firstKey = fetchMock.mock.calls[0][1].headers["Idempotency-Key"];
    expect(firstKey).toBeTruthy();
    expect(fetchMock.mock.calls[1][1].headers["Idempotency-Key"]).toBe(firstKey);
  });

  it("preserves the record version on update and delete", async () => {
    const fetchMock = vi.fn().mockImplementation(async () => successfulResponse());
    vi.stubGlobal("fetch", fetchMock);
    const updatedAt = "2026-12-07T15:00:00.000Z";

    await updateClient(7, {name: "Updated", updatedAt});
    await deleteClient(7, updatedAt);

    expect(JSON.parse(fetchMock.mock.calls[0][1].body).updatedAt).toBe(updatedAt);
    expect(fetchMock.mock.calls[1][1].headers["X-Expected-Updated-At"]).toBe(updatedAt);
  });
});
