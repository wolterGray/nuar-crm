import {describe, expect, it} from "vitest";
import {
  buildDayCloseBreakdown,
  buildDayCloseRecord,
  calculateDayCloseVariance,
  findDayCloseRecord,
  getClosedDayJournal,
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
