import {afterEach, describe, expect, it, vi} from "vitest";
import {
  createCommunicationLogEntry,
  createMessageTemplate,
  deleteCommunicationLogEntry,
  deleteMessageTemplate,
  updateCommunicationLogEntry,
  updateMessageTemplate,
} from "./operations.js";

describe("message template mutation safety", () => {
  afterEach(() => vi.unstubAllGlobals());

  it.each([
    ["create", () => createMessageTemplate({body: "Hello", name: "Greeting"})],
    ["update", () => updateMessageTemplate(3, {body: "Hello", name: "Greeting", updatedAt: "2026-12-07T20:00:00.000Z"})],
  ])("reuses the mutation key for %s retries", async (_label, mutation) => {
    const fetchMock = vi.fn().mockResolvedValue({json: async () => ({success: true}), ok: true});
    vi.stubGlobal("fetch", fetchMock);
    await mutation();
    await mutation();
    const firstKey = fetchMock.mock.calls[0][1].headers["Idempotency-Key"];
    expect(firstKey).toBeTruthy();
    expect(fetchMock.mock.calls[1][1].headers["Idempotency-Key"]).toBe(firstKey);
  });

  it("sends the reviewed version when deleting", async () => {
    const fetchMock = vi.fn().mockResolvedValue({json: async () => ({success: true}), ok: true});
    vi.stubGlobal("fetch", fetchMock);
    const updatedAt = "2026-12-07T21:00:00.000Z";
    await deleteMessageTemplate(3, updatedAt);
    expect(fetchMock.mock.calls[0][1].headers["X-Expected-Updated-At"]).toBe(updatedAt);
    expect(fetchMock.mock.calls[0][1].headers["Idempotency-Key"]).toBeTruthy();
  });
});

describe("communication log mutation safety", () => {
  afterEach(() => vi.unstubAllGlobals());

  it.each([
    ["create", () => createCommunicationLogEntry({body: "Called", clientId: 7})],
    ["update", () => updateCommunicationLogEntry(4, {body: "Called", clientId: 7, updatedAt: "2026-12-08T10:00:00.000Z"})],
  ])("reuses the mutation key for %s retries", async (_label, mutation) => {
    const fetchMock = vi.fn().mockResolvedValue({json: async () => ({success: true}), ok: true});
    vi.stubGlobal("fetch", fetchMock);
    await mutation();
    await mutation();
    const firstKey = fetchMock.mock.calls[0][1].headers["Idempotency-Key"];
    expect(firstKey).toBeTruthy();
    expect(fetchMock.mock.calls[1][1].headers["Idempotency-Key"]).toBe(firstKey);
  });

  it("sends the reviewed version when deleting", async () => {
    const fetchMock = vi.fn().mockResolvedValue({json: async () => ({success: true}), ok: true});
    vi.stubGlobal("fetch", fetchMock);
    const updatedAt = "2026-12-08T11:00:00.000Z";
    await deleteCommunicationLogEntry(4, updatedAt);
    expect(fetchMock.mock.calls[0][1].headers["X-Expected-Updated-At"]).toBe(updatedAt);
    expect(fetchMock.mock.calls[0][1].headers["Idempotency-Key"]).toBeTruthy();
  });
  it("uses the same caller-provided contact key and records only the manual contact event", async () => {
    const fetchMock=vi.fn().mockResolvedValue({json:async()=>({success:true,data:{id:123}}),ok:true});
    vi.stubGlobal("fetch",fetchMock);
    const entry={clientId:7,clientName:"Synthetic",channel:"Вручную",templateName:"Контакт по возврату",status:"contacted"};
    await createCommunicationLogEntry(entry,"synthetic-contact-id");
    await createCommunicationLogEntry(entry,"synthetic-contact-id");
    expect(fetchMock.mock.calls.every(([,options])=>options.headers["Idempotency-Key"]==="synthetic-contact-id")).toBe(true);
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual(entry);
  });
});
