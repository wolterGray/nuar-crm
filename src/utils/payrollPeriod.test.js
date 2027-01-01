import {expect,it} from "vitest";
import {getWarsawDateKey,getPayrollPeriodRange,formatPayrollPeriodRange} from "./payrollPeriod.js";
it("treats midnight in Warsaw as next month even when UTC is still December",()=>{
  expect(getWarsawDateKey(new Date("2026-12-31T23:15:00Z"))).toBe("2027-01-01");
  const period=getPayrollPeriodRange("thisMonth",{}, "2027-01-01");
  expect(period).toEqual({startDate:"2027-01-01",endDate:"2027-01-31"});
  expect(formatPayrollPeriodRange(period)).toBe("01.01.2027 – 31.01.2027");
});
it("handles weeks across year boundary and summer Warsaw time",()=>{
  expect(getPayrollPeriodRange("thisWeek",{},"2027-01-01")).toEqual({startDate:"2026-12-28",endDate:"2027-01-03"});
  expect(getPayrollPeriodRange("previousWeek",{},"2027-01-01")).toEqual({startDate:"2026-12-21",endDate:"2026-12-27"});
  expect(getWarsawDateKey(new Date("2027-06-30T22:15:00Z"))).toBe("2027-07-01");
});
it("preserves explicit custom bounds and all-time mode",()=>{
  expect(getPayrollPeriodRange("custom",{startDate:"2026-12-01",endDate:"2026-12-31"},"2027-01-01")).toEqual({startDate:"2026-12-01",endDate:"2026-12-31"});
  expect(formatPayrollPeriodRange(getPayrollPeriodRange("all",{},"2027-01-01"))).toBe("Все даты");
});
