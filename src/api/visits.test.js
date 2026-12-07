import {afterEach, describe, expect, it, vi} from "vitest";
import {
  completeVisit,
  createCalendarEntry,
  deleteCompletedCalendarEntry,
  deleteJournalFinancialVisit,
  deleteVisit,
  revertCompletedVisit,
  updateCompletedVisit,
  updateJournalFinancialVisit,
  updateVisit,
} from "./visits.js";

describe("createCalendarEntry", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("sends and reuses an idempotency key for an immediate identical retry", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      json: async () => ({data: {id: 42}, success: true}),
      ok: true,
    });
    vi.stubGlobal("fetch", fetchMock);
    const payload = {date: "2026-11-05", kind: "visit", master: "Olha", time: "09:00"};

    await createCalendarEntry(payload);
    await createCalendarEntry({...payload});

    const firstHeaders = fetchMock.mock.calls[0][1].headers;
    const secondHeaders = fetchMock.mock.calls[1][1].headers;
    expect(firstHeaders["Idempotency-Key"]).toBeTruthy();
    expect(secondHeaders["Idempotency-Key"]).toBe(firstHeaders["Idempotency-Key"]);
  });

  it.each([
    ["complete", completeVisit],
    ["delete", deleteCompletedCalendarEntry],
    ["revert", revertCompletedVisit],
    ["update", updateCompletedVisit],
  ])("sends an idempotency key when processing a completed visit: %s", async (_label, mutation) => {
    const fetchMock = vi.fn().mockResolvedValue({
      json: async () => ({data: {idempotent: false}, success: true}),
      ok: true,
    });
    vi.stubGlobal("fetch", fetchMock);

    await mutation({calendarEntryId: 42, visitId: 84});

    expect(fetchMock.mock.calls[0][1].headers["Idempotency-Key"]).toBeTruthy();
  });

  it("protects financial journal deletion with idempotency and the reviewed version", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      json: async () => ({data: {deletedVisitId: 42}, success: true}),
      ok: true,
    });
    vi.stubGlobal("fetch", fetchMock);
    const updatedAt = "2026-12-07T14:00:00.000Z";

    await deleteJournalFinancialVisit(42, updatedAt);
    await deleteJournalFinancialVisit(42, updatedAt);

    const firstHeaders = fetchMock.mock.calls[0][1].headers;
    const secondHeaders = fetchMock.mock.calls[1][1].headers;
    expect(firstHeaders["X-Expected-Updated-At"]).toBe(updatedAt);
    expect(firstHeaders["Idempotency-Key"]).toBeTruthy();
    expect(secondHeaders["Idempotency-Key"]).toBe(firstHeaders["Idempotency-Key"]);
  });

  it("protects ordinary journal deletion with idempotency and the reviewed version", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      json: async () => ({data: {id: 42}, success: true}),
      ok: true,
    });
    vi.stubGlobal("fetch", fetchMock);
    const updatedAt = "2026-12-07T15:00:00.000Z";

    await deleteVisit(42, updatedAt);
    await deleteVisit(42, updatedAt);

    const firstHeaders = fetchMock.mock.calls[0][1].headers;
    expect(firstHeaders["X-Expected-Updated-At"]).toBe(updatedAt);
    expect(firstHeaders["Idempotency-Key"]).toBeTruthy();
    expect(fetchMock.mock.calls[1][1].headers["Idempotency-Key"]).toBe(
      firstHeaders["Idempotency-Key"],
    );
  });

  it.each([
    ["ordinary journal", updateVisit],
    ["financial journal", updateJournalFinancialVisit],
  ])("protects %s updates with a stable idempotency key", async (_label, mutation) => {
    const fetchMock = vi.fn().mockResolvedValue({
      json: async () => ({data: {id: 42}, success: true}),
      ok: true,
    });
    vi.stubGlobal("fetch", fetchMock);
    const payload = {expectedUpdatedAt: "2026-12-07T16:00:00.000Z", paidAmount: 300};

    await mutation(42, payload);
    await mutation(42, {...payload});

    const firstKey = fetchMock.mock.calls[0][1].headers["Idempotency-Key"];
    expect(firstKey).toBeTruthy();
    expect(fetchMock.mock.calls[1][1].headers["Idempotency-Key"]).toBe(firstKey);
  });
});
