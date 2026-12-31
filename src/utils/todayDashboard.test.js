import {describe, expect, it} from "vitest";
import {getTodayInput} from "./dateHelpers.js";
import {buildTodayFreeSlots} from "./calendarFreeSlots.js";
import {buildTodayDashboard} from "./todayDashboard.js";

describe("calendarFreeSlots", () => {
  it("finds free windows between visits", () => {
    const today = getTodayInput();
    const slots = buildTodayFreeSlots({
      appSettings: {workdayStart: "08:00", workdayEnd: "18:00"},
      calendarEntries: [
        {
          id: "1",
          kind: "visit",
          date: today,
          time: "10:00",
          duration: 60,
          master: "Kasia",
          status: "scheduled",
        },
        {
          id: "2",
          kind: "visit",
          date: today,
          time: "12:00",
          duration: 60,
          master: "Kasia",
          status: "scheduled",
        },
      ],
      employees: [{name: "Kasia", shiftStart: "08:00", shiftEnd: "18:00"}],
      now: new Date(`${today}T08:00:00`),
      today,
    });

    expect(slots.some((slot) => slot.startTime === "11:00" && slot.endTime === "12:00")).toBe(
      true,
    );
    expect(slots.some((slot) => slot.startTime === "13:00")).toBe(true);
  });

  it("blocks both therapists for a paired visit and reserves each assigned window", () => {
    const today = "2026-12-30";
    const slots = buildTodayFreeSlots({
      calendarEntries: [
        {kind: "visit", date: today, time: "16:00", duration: 60, master: "A", parallelEmployees: [{name: "A"}, {name: "B"}], status: "scheduled"},
        {kind: "reserved", date: "30.12.2026", time: "18:00", endTime: "19:30", master: "B"},
        {kind: "task", date: today, time: "11:00", duration: 30, master: "A"},
        {kind: "visit", date: today, time: "12:00", duration: 60, master: "B", status: "cancelled"},
        {kind: "visit", date: today, time: "13:00", duration: 60, master: "B", status: "no_show"},
        {kind: "visit", date: today, time: "23:00", duration: 60, master: "A"},
      ],
      employees: [{name: "A", shiftStart: "09:00", shiftEnd: "21:00"}, {name: "B", shiftStart: "08:00", shiftEnd: "22:00"}],
      now: new Date(`${today}T00:00:00`), today,
    });
    const windows = (master) => slots.filter((slot) => slot.master === master).map(({startTime, endTime}) => `${startTime}-${endTime}`);
    expect(windows("A")).toEqual(["09:00-11:00", "11:30-16:00", "17:00-21:00"]);
    expect(windows("B")).toEqual(["08:00-16:00", "17:00-18:00", "19:30-22:00"]);
  });

  it("uses legacy secondary master and clips reservations at shift edges", () => {
    const today = "2026-12-30";
    const slots = buildTodayFreeSlots({
      calendarEntries: [
        {kind: "reserved", date: today, time: "07:30", endTime: "09:30", master: "B"},
        {kind: "visit", date: today, time: "12:00", duration: 30, master: "A", payload: {secondaryMaster: "B"}},
        {kind: "reserved", date: today, time: "20:30", duration: 120, master: "B"},
      ],
      employees: [{name: "B", shiftStart: "09:00", shiftEnd: "21:00"}],
      now: new Date(`${today}T00:00:00`), today,
    });
    expect(slots.map(({startTime, endTime}) => `${startTime}-${endTime}`)).toEqual(["09:30-12:00", "12:30-20:30"]);
  });

  it("rounds the start of the first window up to the calendar grid", () => {
    const today = getTodayInput();
    const slots = buildTodayFreeSlots({
      appSettings: {workdayStart: "08:00", workdayEnd: "18:00", calendarSlotMinutes: 15},
      calendarEntries: [],
      employees: [{name: "Kasia", shiftStart: "08:00", shiftEnd: "18:00"}],
      now: new Date(`${today}T11:57:00`),
      today,
    });

    expect(slots[0].startTime).toBe("12:00");
  });
});

describe("todayDashboard", () => {
  it("routes stock and booking attention to their standalone pages", () => {
    const dashboard = buildTodayDashboard({
      alerts:[{id:"request-1",type:"site_booking",priority:"action",title:"Заявка",page:"operations"}],
      supplies:[{id:"stock-1",name:"Масло",stock:0,minStock:1,unit:"л"}],
    });
    expect(dashboard.actionItems.find(item=>item.id==="alert-request-1")?.action).toBe("requests");
    expect(dashboard.actionItems.find(item=>item.id==="supply-stock-1")?.action).toBe("inventory");
  });

  it("has no free windows for past days", () => {
    const dashboard = buildTodayDashboard({
      employees: [{name: "Kasia", shiftStart: "08:00", shiftEnd: "18:00"}],
      now: new Date("2020-01-06T12:00:00"),
    });

    expect(dashboard.freeSlots).toEqual([]);
  });

  it("builds snapshot and operational lists", () => {
    const today = getTodayInput();
    const [, month, day] = today.split("-");
    const dashboard = buildTodayDashboard({
      alertSummary: {revenueToday: 900, urgentCount: 1},
      alerts: [{id: "a1", priority: "critical", title: "Test alert"}],
      calendarEntries: [
        {
          id: "v1",
          kind: "visit",
          date: today,
          time: "10:00",
          client: "Anna",
          service: "Relaks",
          master: "Kasia",
          status: "scheduled",
        },
      ],
      clientProfiles: [
        {id: 1, name: "Anna", birthday: `2000-${month}-${day}`},
      ],
      employees: [{name: "Kasia", shiftStart: "08:00", shiftEnd: "18:00"}],
      now: new Date(`${today}T09:00:00`),
      supplies: [{id: 1, name: "Oil", stock: 1, minStock: 5, unit: "шт"}],
      tasks: [
        {
          id: "t1",
          type: "task",
          title: "Call supplier",
          dueDate: today,
          status: "active",
        },
      ],
      visits: [],
    });

    expect(dashboard.snapshot.scheduledVisits).toBe(1);
    expect(dashboard.dueTasks).toHaveLength(1);
    expect(dashboard.lowStockSupplies).toHaveLength(1);
    expect(dashboard.todayBirthdays).toHaveLength(1);
    expect(dashboard.priorityAlerts).toHaveLength(1);
    expect(dashboard.actionItems.length).toBeGreaterThan(0);
    expect(dashboard.actionItems.some((item) => item.type === "task")).toBe(true);
    expect(dashboard.actionItems.some((item) => item.type === "birthday")).toBe(true);
    expect(dashboard.forecastRevenue).toBe(900);
  });

  it("counts closed calendar visits rather than financial records, including a pair only once", () => {
    const date = getTodayInput();
    const calendarEntries = [
      {id: "closed", date, kind: "visit", status: "completed", time: "09:00", duration: 60, master: "A", parallelEmployees: [{name: "A"}, {name: "B"}]},
      {id: "unclosed", date, kind: "visit", status: "scheduled", time: "11:00", duration: 60, master: "A"},
      {id: "cancelled", date, kind: "visit", status: "cancelled", time: "13:00", duration: 60, master: "A"},
      {id: "reserve", date, kind: "reserved", time: "14:00", duration: 60, master: "A"},
    ];
    const dashboard = buildTodayDashboard({calendarEntries, now: new Date(`${date}T11:30:00`)});
    expect(dashboard.snapshot.completedVisits).toBe(1);
    expect(dashboard.snapshot.scheduledVisits).toBe(2);
  });

  it("surfaces unclosed past visits as critical action items", () => {
    const dashboard = buildTodayDashboard({
      alertSummary: {},
      alerts: [],
      calendarEntries: [
        {
          id: "v-old",
          kind: "visit",
          date: "2026-09-27",
          time: "15:00",
          client: "Anna",
          service: "Massage",
          status: "scheduled",
        },
      ],
      clientProfiles: [],
      employees: [],
      now: new Date("2026-09-28T12:00:00"),
      supplies: [],
      tasks: [],
      visits: [],
    });

    expect(dashboard.unclosedPastVisits).toHaveLength(1);
    expect(dashboard.actionItems[0]).toMatchObject({
      id: "unclosed-visit-v-old",
      priority: "critical",
      type: "unclosed_visit",
    });
  });

  it("surfaces financial quality issues as critical action items", () => {
    const dashboard = buildTodayDashboard({
      alertSummary: {},
      alerts: [],
      calendarEntries: [
        {
          id: "v1",
          kind: "visit",
          date: "2026-09-28",
          time: "10:00",
          client: "Anna",
          status: "completed",
          visitId: 11,
        },
      ],
      clientProfiles: [],
      completedVisits: [{id: 11, employeeEarnings: []}],
      employees: [],
      now: new Date("2026-09-28T12:00:00"),
      supplies: [],
      tasks: [],
      visits: [],
    });

    expect(dashboard.financialQuality.issues).toHaveLength(1);
    expect(dashboard.actionItems[0]).toMatchObject({
      priority: "critical",
      type: "missing_earning",
    });
  });
});

it("shows a renamed profile on Today's scheduled and unclosed previews without mutating records", () => {
  const date = "2026-12-31";
  const entry = {id: 20, kind: "visit", client: "Old name", clientId: 7, date, time: "09:00", duration: 60, amount: 270, master: "A", status: "scheduled"};
  const result = buildTodayDashboard({calendarEntries: [entry], clientProfiles: [{id: 7, name: "Current name"}], now: new Date(date + "T12:00:00")});
  expect(result.todayVisits[0]).toMatchObject({client: "Current name", clientId: 7, amount: 270});
  expect(result.unclosedPastVisits[0].client).toBe("Current name");
  expect(entry.client).toBe("Old name");
});
