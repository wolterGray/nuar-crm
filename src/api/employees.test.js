import {afterEach, describe, expect, it, vi} from "vitest";
import {createEmployee, deleteEmployee, updateEmployee} from "./employees.js";

const successfulResponse = () => ({
  json: async () => ({data: {id: 5}, success: true}),
  ok: true,
});

describe("employee mutation safety", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it.each([
    ["create", () => createEmployee({name: "Olha", role: "Top Master"})],
    ["update", () => updateEmployee(5, {
      name: "Olha",
      updatedAt: "2026-12-07T19:00:00.000Z",
    })],
  ])("reuses an idempotency key for an immediate %s retry", async (_label, mutation) => {
    const fetchMock = vi.fn().mockImplementation(async () => successfulResponse());
    vi.stubGlobal("fetch", fetchMock);

    await mutation();
    await mutation();

    const firstKey = fetchMock.mock.calls[0][1].headers["Idempotency-Key"];
    expect(firstKey).toBeTruthy();
    expect(fetchMock.mock.calls[1][1].headers["Idempotency-Key"]).toBe(firstKey);
  });

  it("archives only the employee version reviewed by the user", async () => {
    const fetchMock = vi.fn().mockImplementation(async () => successfulResponse());
    vi.stubGlobal("fetch", fetchMock);
    const updatedAt = "2026-12-07T20:00:00.000Z";

    await deleteEmployee(5, updatedAt);
    await deleteEmployee(5, updatedAt);

    const firstHeaders = fetchMock.mock.calls[0][1].headers;
    expect(firstHeaders["X-Expected-Updated-At"]).toBe(updatedAt);
    expect(firstHeaders["Idempotency-Key"]).toBeTruthy();
    expect(fetchMock.mock.calls[1][1].headers["Idempotency-Key"]).toBe(
      firstHeaders["Idempotency-Key"],
    );
  });
});
