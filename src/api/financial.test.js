import {afterEach, describe, expect, it, vi} from "vitest";
import {
  closeDayRecord,
  createCertificate,
  createPackage,
  deletePackage,
  deleteDayCloseRecord,
  deletePayrollRecord,
  markPayrollPaidRecord,
} from "./financial.js";

const successfulResponse = () => ({
  json: async () => ({data: {}, success: true}),
  ok: true,
});

describe("financial mutation safety", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it.each([
    ["certificate", () => createCertificate({clientName: "Client", code: "CERT-1", initialAmount: 300})],
    ["package template", () => createPackage({name: "Package", price: 900, visitsCount: 5})],
    ["day close", () => closeDayRecord({actualCashInDrawer: 300, date: "2026-12-07"})],
    ["payroll", () => markPayrollPaidRecord({employeeId: 2, endDate: "2026-12-07", startDate: "2026-12-01"})],
  ])("reuses an idempotency key for an immediate %s retry", async (_label, mutation) => {
    const fetchMock = vi.fn().mockImplementation(async () => successfulResponse());
    vi.stubGlobal("fetch", fetchMock);

    await mutation();
    await mutation();

    const firstKey = fetchMock.mock.calls[0][1].headers["Idempotency-Key"];
    expect(firstKey).toBeTruthy();
    expect(fetchMock.mock.calls[1][1].headers["Idempotency-Key"]).toBe(firstKey);
  });

  it.each([
    ["day close", () => deleteDayCloseRecord(8, "2026-12-07T10:00:00.000Z")],
    ["package template", () => deletePackage(10, "2026-12-07T12:00:00.000Z")],
    ["payroll", () => deletePayrollRecord(9, "2026-12-07T11:00:00.000Z")],
  ])("sends the reviewed record version when deleting %s", async (_label, mutation) => {
    const fetchMock = vi.fn().mockImplementation(async () => successfulResponse());
    vi.stubGlobal("fetch", fetchMock);

    await mutation();

    expect(fetchMock.mock.calls[0][1].headers["X-Expected-Updated-At"]).toMatch(/^2026-12-07T/);
  });
});
