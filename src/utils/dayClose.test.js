import {describe, expect, it} from "vitest";
import {
  buildDayCloseBreakdown,
  buildDayCloseControl,
  buildDayCloseRecord,
  calculateDayCloseVariance,
  findDayCloseRecord,
  getClosedDayJournal,
  getWarsawCloseDate,
  isExplicitCloseAmount,
  normalizeCloseDate,
} from "./dayClose.js";

describe("dayClose", () => {
  it("reads closed shift figures from the saved report and falls back to legacy totals", () => {
    const snapshot = {cashReceived: 200, netProfit: 120, paymentsByMethod: {cash: 200}};
    expect(getClosedDayJournal({cash: "250", total: "200", journal: snapshot})).toMatchObject({
      ...snapshot,
      receivedRevenue: "200",
    });

    const legacy = getClosedDayJournal({cash: "150", card: "50", total: "200"});
    expect(legacy.netProfit).toBeUndefined();
    expect(buildDayCloseBreakdown(legacy)).toMatchObject([
      {key: "cash", value: 150},
      {key: "card", value: 50},
    ]);
    expect(getClosedDayJournal(null)).toBeNull();
  });

  it("calculates cash variance with withdrawal", () => {
    expect(
      calculateDayCloseVariance({
        actualCashInDrawer: 250,
        cashWithdrawal: 50,
        journalCash: 300,
      }),
    ).toEqual({
      actual: 250,
      expectedCash: 250,
      variance: 0,
    });
  });

  it("creates close record and finds it by date", () => {
    const record = buildDayCloseRecord({
      actualCashInDrawer: 280,
      cashWithdrawal: 20,
      date: "2026-06-12",
      id: "close-1",
      journal: {cashReceived: 300},
      note: "Всё ок",
    });

    expect(record.variance).toBe(0);
    expect(normalizeCloseDate(record.date)).toBe("2026-06-12");
    expect(findDayCloseRecord([record], "12.06.2026")?.id).toBe("close-1");
  });
});

it("subtracts explicitly recorded cash drawer expenses, without subtracting noncash expenses", () => {
  const record = buildDayCloseRecord({
    actualCashInDrawer: 370,
    cashWithdrawal: 50,
    date: "2026-12-30",
    journal: {cashReceived: 500, cashDrawerExpenses: 80, expenses: 150},
  });
  expect(record.expectedCash).toBe(370);
  expect(record.variance).toBe(0);
});

it("lists remaining visits and warnings for selected date, excluding terminal appointments", () => {
  const date = "2026-12-30";
  const report = buildDayCloseControl({
    date, now: new Date("2026-12-30T12:00:00Z"),
    calendarEntries: [
      {id: 1, kind: "visit", date, time: "15:00", status: "confirmed", service: "Synthetic massage"},
      {id: 2, kind: "visit", date, status: "completed"},
      {id: 3, kind: "visit", date, status: "cancelled"},
      {id: 4, kind: "reservation", date},
      {id: 5, kind: "visit", date: "2026-12-31"},
    ],
    financialIssues: [{id: "a", date}, {id: "b", date: "2026-12-31"}],
    journal: {paymentsByMethod: {unspecified: 200, mixed: 80}, debtAmount: 50, debtCount: 1, provisionalPayoutCount: 2},
  });
  expect(report.blocked).toBe(true);
  expect(report.openVisits).toMatchObject([{entryId: 1, service: "Synthetic massage"}]);
  expect(report.warnings.map((issue) => issue.key)).toEqual(["unspecified", "mixed", "debt", "payout"]);
  expect(report.issues).toEqual([{id: "a", date}]);
});

it("uses authoritative server result rather than stale local schedule and detects Warsaw future dates", () => {
  const date = "2026-12-30";
  const now = new Date("2026-12-30T23:15:00Z");
  expect(getWarsawCloseDate(now)).toBe("2026-12-31");
  const calendarEntries = [{id: 1, kind: "visit", date, status: "scheduled"}];
  expect(buildDayCloseControl({date, now, calendarEntries, serverControl: {openVisits: []}}).blocked).toBe(false);
  expect(buildDayCloseControl({date: "2027-01-01", now}).blocked).toBe(true);
  expect(buildDayCloseControl({date, now, journal: {debtAmount: 50}}).blocked).toBe(false);
});

it("requires explicit cash and rounds variance in grosze", () => {
  for (const value of [undefined, null, "", " ", -1, "bad", 1.001, [], false]) expect(isExplicitCloseAmount(value)).toBe(false);
  expect(isExplicitCloseAmount("0")).toBe(true);
  expect(isExplicitCloseAmount("100.25")).toBe(true);
  expect(calculateDayCloseVariance({actualCashInDrawer: 0.2, journalCash: 0.3, cashWithdrawal: 0.1}).variance).toBe(0);
});
