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
    expect(fetchMock.mock.calls[0][1].headers["Idempotency-Key"]).toBeTruthy();
    expect(fetchMock.mock.calls[1][1].headers["Idempotency-Key"]).toBeTruthy();
  });

  it.each([
    ["update", () => updateClient(7, {name: "Updated", updatedAt: "2026-12-08T12:00:00.000Z"})],
    ["delete", () => deleteClient(7, "2026-12-08T12:00:00.000Z")],
  ])("reuses an idempotency key for an immediate %s retry", async (_label, mutation) => {
    const fetchMock = vi.fn().mockImplementation(async () => successfulResponse());
    vi.stubGlobal("fetch", fetchMock);
    await mutation();
    await mutation();
    const firstKey = fetchMock.mock.calls[0][1].headers["Idempotency-Key"];
    expect(fetchMock.mock.calls[1][1].headers["Idempotency-Key"]).toBe(firstKey);
  });
});

describe("client merge request",()=>{
  it("uses a read-only comparison and idempotent confirmed mutation",async()=>{
    const {fetchClientMergePreview,mergeClients}=await import("./clients.js");
    const mock=vi.fn().mockImplementation(async()=>successfulResponse());
    vi.stubGlobal("fetch",mock);
    try {
      await fetchClientMergePreview(1,2);
      const preview={target:{id:1},source:{id:2},token:"a".repeat(64)};
      await mergeClients(preview);await mergeClients(preview);
      expect(mock.mock.calls[0][0]).toContain("merge-preview?targetId=1&sourceId=2");
      expect(mock.mock.calls[0][1].method).toBe("GET");
      const [,request]=mock.mock.calls[1];
      expect(JSON.parse(request.body)).toEqual({targetId:1,sourceId:2,token:preview.token,confirmed:true});
      expect(request.headers["Idempotency-Key"]).toBe(mock.mock.calls[2][1].headers["Idempotency-Key"]);
    }finally{vi.unstubAllGlobals();}
  });
});
