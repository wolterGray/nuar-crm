import {afterEach, describe, expect, it, vi} from "vitest";
import {
  deleteNoteAttachment,
  deleteNotePermanently,
  patchNote,
  restoreDeletedNote,
  restoreNoteRevision,
  uploadNoteAttachment,
} from "./notes.js";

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

  it.each([
    ["restore", (updatedAt) => restoreDeletedNote(12, updatedAt)],
    ["permanent delete", (updatedAt) => deleteNotePermanently(12, updatedAt)],
  ])("sends the reviewed version and stable retry key for %s", async (_label, mutation) => {
    const fetchMock = vi.fn().mockResolvedValue({json: async () => ({success: true}), ok: true, status: 200});
    vi.stubGlobal("fetch", fetchMock);
    const updatedAt = "2026-12-08T14:00:00.000Z";

    await mutation(updatedAt);
    await mutation(updatedAt);

    const firstHeaders = fetchMock.mock.calls[0][1].headers;
    expect(firstHeaders["X-Expected-Updated-At"]).toBe(updatedAt);
    expect(firstHeaders["Idempotency-Key"]).toBeTruthy();
    expect(fetchMock.mock.calls[1][1].headers["Idempotency-Key"]).toBe(firstHeaders["Idempotency-Key"]);
  });

  it("reuses an upload key derived from file metadata", async () => {
    class FileReaderMock {
      readAsDataURL() {
        this.result = "data:image/png;base64,cG5n";
        this.onload?.();
      }
    }
    vi.stubGlobal("FileReader", FileReaderMock);
    const fetchMock = vi.fn().mockResolvedValue({json: async () => ({success: true}), ok: true, status: 201});
    vi.stubGlobal("fetch", fetchMock);
    const file = {lastModified: 1, name: "plan.png", size: 3, type: "image/png"};

    await uploadNoteAttachment(12, file);
    await uploadNoteAttachment(12, file);

    const firstKey = fetchMock.mock.calls[0][1].headers["Idempotency-Key"];
    expect(firstKey).toBeTruthy();
    expect(fetchMock.mock.calls[1][1].headers["Idempotency-Key"]).toBe(firstKey);
  });

  it("reuses an idempotency key when attachment deletion is retried", async () => {
    const fetchMock = vi.fn().mockResolvedValue({json: async () => ({success: true}), ok: true, status: 200});
    vi.stubGlobal("fetch", fetchMock);

    await deleteNoteAttachment("attachment-1");
    await deleteNoteAttachment("attachment-1");

    const firstKey = fetchMock.mock.calls[0][1].headers["Idempotency-Key"];
    expect(firstKey).toBeTruthy();
    expect(fetchMock.mock.calls[1][1].headers["Idempotency-Key"]).toBe(firstKey);
  });

  it("sends both reviewed versions when restoring a note revision", async () => {
    const fetchMock = vi.fn().mockResolvedValue({json: async () => ({success: true}), ok: true, status: 200});
    vi.stubGlobal("fetch", fetchMock);
    const version = {expectedVersion: 7, updatedAt: "2026-12-08T15:00:00.000Z"};

    await restoreNoteRevision(12, "91", version);
    await restoreNoteRevision(12, "91", version);

    const firstRequest = fetchMock.mock.calls[0][1];
    expect(firstRequest.headers["X-Expected-Updated-At"]).toBe(version.updatedAt);
    expect(JSON.parse(firstRequest.body)).toEqual({expectedVersion: 7});
    expect(firstRequest.headers["Idempotency-Key"]).toBeTruthy();
    expect(fetchMock.mock.calls[1][1].headers["Idempotency-Key"]).toBe(firstRequest.headers["Idempotency-Key"]);
  });
});
