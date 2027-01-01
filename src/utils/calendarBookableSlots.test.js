import {describe, expect, it} from "vitest";
import {
  buildBookableSlots,
  isBookableSlotAvailable,
} from "./calendarBookableSlots.js";

describe("calendarBookableSlots", () => {
  const appSettings = {workdayStart: "08:00", workdayEnd: "18:00"};
  const employees = [{name: "Ольга", shiftStart: "08:00", shiftEnd: "18:00"}];

  it("excludes occupied visit windows from bookable slots", () => {
    const slots = buildBookableSlots({
      appSettings,
      calendarEntries: [
        {
          id: "1",
          kind: "visit",
          date: "20.06.2026",
          time: "10:00",
          duration: 60,
          master: "Ольга",
          status: "scheduled",
        },
      ],
      date: "2026-06-20",
      durationMinutes: 60,
      employees,
      now: new Date("2026-06-20T08:00:00"),
    });

    expect(slots.some((slot) => slot.startTime === "10:00")).toBe(false);
    expect(slots.some((slot) => slot.startTime === "11:00")).toBe(true);
  });

  it("treats pending site bookings as occupied", () => {
    const slots = buildBookableSlots({
      appSettings,
      calendarEntries: [],
      date: "2026-06-20",
      durationMinutes: 60,
      employees,
      now: new Date("2026-06-20T08:00:00"),
      pendingBookings: [
        {
          duration_minutes: 60,
          preferred_date: "2026-06-20",
          preferred_master: "Olha",
          preferred_time: "14:00:00",
          status: "pending",
        },
      ],
    });

    expect(slots.some((slot) => slot.startTime === "14:00")).toBe(false);
  });

  it("returns default masters when employees list is empty", () => {
    const slots = buildBookableSlots({
      appSettings: {workdayStart: "08:00", workdayEnd: "18:00"},
      calendarEntries: [],
      date: "2026-06-20",
      durationMinutes: 60,
      employees: [],
      now: new Date("2026-06-20T08:00:00"),
    });

    expect(slots.length).toBeGreaterThan(0);
    expect(slots.some((slot) => slot.master === "Ольга")).toBe(true);
  });

  it("blocks Max at 15:30 when calendar master uses Latin name", () => {
    const slots = buildBookableSlots({
      appSettings: {workdayStart: "08:00", workdayEnd: "22:00"},
      calendarEntries: [
        {
          id: "1",
          kind: "visit",
          date: "13.06.2026",
          time: "15:30",
          duration: 60,
          master: "Max",
          status: "scheduled",
        },
      ],
      date: "2026-06-13",
      durationMinutes: 60,
      employees: [{name: "Max", shiftStart: "08:00", shiftEnd: "22:00"}],
      now: new Date("2026-06-13T08:00:00"),
      preferredMaster: "Max",
    });

    expect(slots.some((slot) => slot.startTime === "15:30")).toBe(false);
  });

  it("excludes reserved master windows from bookable slots", () => {
    const slots = buildBookableSlots({
      appSettings,
      calendarEntries: [
        {
          id: "2",
          kind: "reserved",
          date: "2026-06-20",
          time: "12:00",
          duration: 120,
          master: "Ольга",
          title: "Обед",
        },
      ],
      date: "2026-06-20",
      durationMinutes: 60,
      employees,
      now: new Date("2026-06-20T08:00:00"),
      preferredMaster: "Olha",
    });

    expect(slots.some((slot) => slot.startTime === "12:00")).toBe(false);
    expect(slots.some((slot) => slot.startTime === "13:00")).toBe(false);
    expect(slots.some((slot) => slot.startTime === "14:00")).toBe(true);
  });

  it("matches calendar entries stored in ISO date format", () => {
    const slots = buildBookableSlots({
      appSettings,
      calendarEntries: [
        {
          id: "3",
          kind: "visit",
          date: "2026-06-20",
          time: "10:00",
          duration: 60,
          master: "Ольга",
          status: "scheduled",
        },
      ],
      date: "2026-06-20",
      durationMinutes: 60,
      employees,
      now: new Date("2026-06-20T08:00:00"),
    });

    expect(slots.some((slot) => slot.startTime === "10:00")).toBe(false);
  });

  it("validates selected slot availability", () => {
    expect(
      isBookableSlotAvailable({
        appSettings,
        calendarEntries: [
          {
            id: "1",
            kind: "visit",
            date: "20.06.2026",
            time: "10:00",
            duration: 60,
            master: "Ольга",
            status: "scheduled",
          },
        ],
        date: "2026-06-20",
        durationMinutes: 60,
        employees,
        preferredMaster: "Olha",
        preferredTime: "10:00",
      }),
    ).toBe(false);
  });

  it("uses per-employee site booking slot steps", () => {
    const slots = buildBookableSlots({
      appSettings: {workdayStart: "08:00", workdayEnd: "12:00"},
      calendarEntries: [],
      date: "2026-06-20",
      durationMinutes: 60,
      employees: [
        {name: "Ольга", shiftStart: "08:00", shiftEnd: "12:00", siteBookingSlotMinutes: 15},
        {name: "Максим", shiftStart: "08:00", shiftEnd: "12:00", siteBookingSlotMinutes: 60},
      ],
      now: new Date("2026-06-20T08:00:00"),
    });

    const olgaSlots = slots.filter((slot) => slot.master === "Ольга");
    const maximSlots = slots.filter((slot) => slot.master === "Максим");

    expect(olgaSlots.map((slot) => slot.startTime)).toEqual(["08:00", "08:15", "08:30", "08:45", "09:00", "09:15", "09:30", "09:45", "10:00", "10:15", "10:30", "10:45", "11:00"]);
    expect(maximSlots.map((slot) => slot.startTime)).toEqual(["08:00", "09:00", "10:00", "11:00"]);
  });

  it("falls back to known master defaults when slot step is not configured", () => {
    expect(
      buildBookableSlots({
        appSettings: {workdayStart: "08:00", workdayEnd: "10:00"},
        calendarEntries: [],
        date: "2026-06-20",
        durationMinutes: 60,
        employees: [{name: "Max", shiftStart: "08:00", shiftEnd: "10:00"}],
        now: new Date("2026-06-20T08:00:00"),
        preferredMaster: "Max",
      }).map((slot) => slot.startTime),
    ).toEqual(["08:00", "09:00"]);
  });

  it("respects per-service booking buffers when building site slots", () => {
    const serviceCatalog = [
      {
        id: 1,
        name: "Бандаж крио",
        siteBookingBufferAfterEnabled: true,
        siteBookingBufferAfterMinutes: 30,
      },
    ];
    const slots = buildBookableSlots({
      appSettings: {workdayStart: "08:00", workdayEnd: "18:00"},
      calendarEntries: [
        {
          id: "1",
          kind: "visit",
          date: "2026-06-20",
          time: "10:00",
          duration: 60,
          master: "Ольга",
          service: "Бандаж крио",
          serviceId: 1,
          status: "scheduled",
        },
      ],
      date: "2026-06-20",
      durationMinutes: 60,
      employees: [
        {name: "Ольга", shiftStart: "08:00", shiftEnd: "18:00", siteBookingSlotMinutes: 15},
      ],
      serviceCatalog,
      serviceName: "Бандаж крио",
      now: new Date("2026-06-20T08:00:00"),
      preferredMaster: "Olha",
    });

    expect(slots.some((slot) => slot.startTime === "11:00")).toBe(false);
    expect(slots.some((slot) => slot.startTime === "11:30")).toBe(true);
  });

  it("does not offer slots for employees on non-working days", () => {
    const slots = buildBookableSlots({
      appSettings,
      calendarEntries: [],
      date: "2026-08-16",
      durationMinutes: 60,
      employees: [
        {
          name: "Алена",
          shiftStart: "08:00",
          shiftEnd: "18:00",
          workingDaysOfWeek: [1, 2, 3, 4, 5, 6],
        },
      ],
      now: new Date("2026-08-16T08:00:00"),
      preferredMaster: "Алена",
    });

    expect(slots).toEqual([]);
  });

  it("does not offer slots for employees on blocked vacation dates", () => {
    const slots = buildBookableSlots({
      appSettings,
      calendarEntries: [],
      date: "2026-08-20",
      durationMinutes: 60,
      employees: [
        {
          name: "Алена",
          bookingBlockedDates: ["2026-08-20"],
          shiftStart: "08:00",
          shiftEnd: "18:00",
        },
      ],
      now: new Date("2026-08-20T08:00:00"),
      preferredMaster: "Алена",
    });

    expect(slots).toEqual([]);
  });
});

it("does not offer a legacy reservation's tail or the second paired master",()=>{
  const date="2027-01-02";
  const employees=[{name:"Ольга",shiftStart:"09:00",shiftEnd:"22:00"},{name:"Максим",shiftStart:"09:00",shiftEnd:"22:00"}];
  const calendarEntries=[
    {kind:"reserved",date,master:"Ольга",time:"19:00",duration:60,endTime:"21:00"},
    {kind:"visit",date,master:"Максим",secondaryMaster:"Ольга",status:"scheduled",time:"10:00",duration:90},
  ];
  const slots=buildBookableSlots({date,durationMinutes:60,employees,preferredMaster:"Ольга",calendarEntries,now:new Date("2027-01-01T10:00:00"),slotStepMinutes:15});
  expect(slots.some(slot=>slot.startTime==="20:00")).toBe(false);
  expect(slots.some(slot=>slot.startTime==="10:30")).toBe(false);
  expect(slots.some(slot=>slot.startTime==="21:00")).toBe(true);
});
