import {afterEach, describe, expect, it, vi} from "vitest";
import {
  closeDayRecord,
  createCertificate,
  createPackage,
  deleteCertificate,
  deleteClientPackage,
  deletePackage,
  deleteDayCloseRecord,
  deletePayrollRecord,
  fetchDayClosePreview,
  markPayrollPaidRecord,
  updateCertificate,
  updateClientPackage,
  updatePackage,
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

  it("loads the requested shift preview without a mutation", async () => {
    const fetchMock = vi.fn().mockImplementation(async () => successfulResponse());
    vi.stubGlobal("fetch", fetchMock);

    await fetchDayClosePreview("2026-12-16");

    const [url, options] = fetchMock.mock.calls[0];
    expect(url).toMatch(/\/api\/day-close-records\/preview\?date=2026-12-16$/);
    expect(options).toMatchObject({method: "GET", cache: "no-store"});
  });

  it("keeps the reviewed version in close and payroll requests, including expected absence", async () => {
    const fetchMock = vi.fn().mockImplementation(async () => successfulResponse());
    vi.stubGlobal("fetch", fetchMock);
    await closeDayRecord({date: "2026-12-14", expectedUpdatedAt: null});
    const reviewedVersion = "2026-12-14T10:00:00.000Z";
    await markPayrollPaidRecord({
      startDate: "2026-12-07",
      endDate: "2026-12-14",
      expectedUpdatedAt: reviewedVersion,
    });

    expect(JSON.parse(fetchMock.mock.calls[0][1].body).expectedUpdatedAt).toBeNull();
    expect(JSON.parse(fetchMock.mock.calls[1][1].body).expectedUpdatedAt).toBe(reviewedVersion);
  });

  it.each([
    ["client package update", () => updateClientPackage(11, {expectedUpdatedAt: "2026-12-07T13:00:00.000Z", remainingVisits: 3})],
    ["certificate update", () => updateCertificate(12, {expectedUpdatedAt: "2026-12-07T14:00:00.000Z", remainingBalance: 200})],
    ["package template update", () => updatePackage(10, {expectedUpdatedAt: "2026-12-07T12:00:00.000Z", name: "Package"})],
  ])("reuses an idempotency key for an immediate %s", async (_label, mutation) => {
    const fetchMock = vi.fn().mockImplementation(async () => successfulResponse());
    vi.stubGlobal("fetch", fetchMock);

    await mutation();
    await mutation();

    const firstKey = fetchMock.mock.calls[0][1].headers["Idempotency-Key"];
    expect(firstKey).toBeTruthy();
    expect(fetchMock.mock.calls[1][1].headers["Idempotency-Key"]).toBe(firstKey);
  });

  it.each([
  ])("sends the reviewed record version when deleting %s", async (_label, mutation) => {
    const fetchMock = vi.fn().mockImplementation(async () => successfulResponse());
    vi.stubGlobal("fetch", fetchMock);

    await mutation();

    expect(fetchMock.mock.calls[0][1].headers["X-Expected-Updated-At"]).toMatch(/^2026-12-07T/);
  });

  it.each([
    ["client package", () => deleteClientPackage(11, "2026-12-07T13:00:00.000Z")],
    ["certificate", () => deleteCertificate(12, "2026-12-07T14:00:00.000Z")],
    ["package template", () => deletePackage(10, "2026-12-07T12:00:00.000Z")],
    ["day close", () => deleteDayCloseRecord(8, "2026-12-07T10:00:00.000Z")],
    ["payroll", () => deletePayrollRecord(9, "2026-12-07T11:00:00.000Z")],
  ])("protects %s deletion with a stable idempotency key", async (_label, mutation) => {
    const fetchMock = vi.fn().mockImplementation(async () => successfulResponse());
    vi.stubGlobal("fetch", fetchMock);

    await mutation();
    await mutation();

    const firstHeaders = fetchMock.mock.calls[0][1].headers;
    expect(firstHeaders["X-Expected-Updated-At"]).toMatch(/^2026-12-07T/);
    expect(firstHeaders["Idempotency-Key"]).toBeTruthy();
    expect(fetchMock.mock.calls[1][1].headers["Idempotency-Key"]).toBe(
      firstHeaders["Idempotency-Key"],
    );
  });
});
