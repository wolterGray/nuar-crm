import {afterEach, describe, expect, it, vi} from "vitest";
import {createTask, deleteTask, deleteTaskTemplates, renameTaskArea, transferChecklistItem, undoTaskMove, updateTask} from "./tasks.js";

describe("task mutation safety", () => {
  afterEach(() => vi.unstubAllGlobals());

  it.each([
    ["create", () => createTask({title: "Call client"})],
    ["update", () => updateTask(9, {title: "Call client", updatedAt: "2026-12-08T12:00:00.000Z"})],
  ])("reuses an idempotency key for %s retries", async (_label, mutation) => {
    const fetchMock = vi.fn().mockResolvedValue({json: async () => ({success: true}), ok: true});
    vi.stubGlobal("fetch", fetchMock);
    await mutation();
    await mutation();
    const firstKey = fetchMock.mock.calls[0][1].headers["Idempotency-Key"];
    expect(firstKey).toBeTruthy();
    expect(fetchMock.mock.calls[1][1].headers["Idempotency-Key"]).toBe(firstKey);
  });

  it("sends the reviewed task version when deleting", async () => {
    const fetchMock = vi.fn().mockResolvedValue({json: async () => ({success: true}), ok: true});
    vi.stubGlobal("fetch", fetchMock);
    const updatedAt = "2026-12-08T13:00:00.000Z";
    await deleteTask(9, updatedAt);
    expect(fetchMock.mock.calls[0][1].headers["X-Expected-Updated-At"]).toBe(updatedAt);
    expect(fetchMock.mock.calls[0][1].headers["Idempotency-Key"]).toBeTruthy();
  });

  it("sends all reviewed versions in one retry-safe template deletion", async () => {
    const fetchMock = vi.fn().mockResolvedValue({json: async () => ({success: true}), ok: true});
    vi.stubGlobal("fetch", fetchMock);
    const expectedVersions = [
      {id: 9, updatedAt: "2026-12-17T12:00:00.000Z"},
      {id: 15, updatedAt: "2026-12-17T12:02:00.000Z"},
    ];

    await deleteTaskTemplates(expectedVersions);
    await deleteTaskTemplates(expectedVersions);

    const [[path, first], [, second]] = fetchMock.mock.calls;
    expect(path).toContain("/api/tasks/templates/bulk-delete");
    expect(first.method).toBe("POST");
    expect(JSON.parse(first.body)).toEqual({expectedVersions});
    expect(first.headers["Idempotency-Key"]).toBeTruthy();
    expect(second.headers["Idempotency-Key"]).toBe(first.headers["Idempotency-Key"]);
  });

  it("renames a direction with every reviewed task version and a stable retry key", async () => {
    const fetchMock = vi.fn().mockResolvedValue({json: async () => ({success: true}), ok: true});
    vi.stubGlobal("fetch", fetchMock);
    const expectedVersions = [
      {id: 9, updatedAt: "2026-12-16T12:00:00.000Z"},
      {id: 15, updatedAt: "2026-12-16T12:02:00.000Z"},
    ];

    await renameTaskArea("studio", "Студия", expectedVersions);
    await renameTaskArea("studio", "Студия", expectedVersions);

    const [[path, first], [, second]] = fetchMock.mock.calls;
    expect(path).toContain("/api/tasks/areas/rename");
    expect(first.method).toBe("PATCH");
    expect(JSON.parse(first.body)).toEqual({areaId: "studio", areaLabel: "Студия", expectedVersions});
    expect(first.headers["Idempotency-Key"]).toBeTruthy();
    expect(second.headers["Idempotency-Key"]).toBe(first.headers["Idempotency-Key"]);
  });

  it("binds task undo retries to the saved move", async () => {
    const fetchMock = vi.fn().mockResolvedValue({json: async () => ({success: true}), ok: true});
    vi.stubGlobal("fetch", fetchMock);

    await undoTaskMove(9, "confirmed-move");
    await undoTaskMove(9, "confirmed-move");

    const [[path, first], [, second]] = fetchMock.mock.calls;
    expect(path).toMatch(/\/api\/tasks\/9\/undo-move$/);
    expect(JSON.parse(first.body)).toEqual({moveKey: "confirmed-move"});
    expect(first.headers["Idempotency-Key"]).toBeTruthy();
    expect(second.headers["Idempotency-Key"]).toBe(first.headers["Idempotency-Key"]);
  });

  it("reuses the reviewed source version when transferring a checklist item", async () => {
    const fetchMock = vi.fn().mockResolvedValue({json: async () => ({success: true}), ok: true});
    vi.stubGlobal("fetch", fetchMock);
    const payload = {
      checklistItemId: "item-1",
      sourceDate: "2026-12-08",
      sourceTaskId: 9,
      sourceUpdatedAt: "2026-12-08T13:00:00.000Z",
      targetDate: "2026-12-09",
    };
    await transferChecklistItem(payload);
    await transferChecklistItem(payload);
    const firstHeaders = fetchMock.mock.calls[0][1].headers;
    expect(firstHeaders["X-Expected-Updated-At"]).toBe(payload.sourceUpdatedAt);
    expect(firstHeaders["Idempotency-Key"]).toBeTruthy();
    expect(fetchMock.mock.calls[1][1].headers["Idempotency-Key"]).toBe(firstHeaders["Idempotency-Key"]);
  });
});
