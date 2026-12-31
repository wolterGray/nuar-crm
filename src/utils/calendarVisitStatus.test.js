import {describe, expect, it} from "vitest";
import {
  canConfirmCalendarVisit,
  getMinutesFromTime,
  getCalendarVisitDisplayStatus,
  isCalendarVisitCompleted,
  isCalendarVisitPlanned,
} from "./calendarVisitStatus.js";

describe("calendarVisitStatus", () => {
  it("parses time to minutes", () => {
    expect(getMinutesFromTime("10:30")).toBe(630);
  });

  it("treats future same-day visit as planned", () => {
    const now = new Date("2026-06-11T09:00:00");

    expect(
      isCalendarVisitPlanned(
        {status: "scheduled", date: "2026-06-11", time: "12:00", duration: 60},
        now,
      ),
    ).toBe(true);
  });

  it("does not treat past same-day visit as completed", () => {
    const now = new Date("2026-06-11T15:00:00");

    expect(
      isCalendarVisitCompleted(
        {kind: "visit", status: "scheduled", date: "2026-06-11", time: "12:00", duration: 60},
        now,
      ),
    ).toBe(false);
  });
});

it("offers confirmation only for an open upcoming editable visit",()=>{
  const now=new Date("2026-06-11T09:00:00");
  const entry={kind:"visit",status:"scheduled",date:"2026-06-11",time:"12:00",duration:60};
  expect(canConfirmCalendarVisit(entry,now)).toBe(true);
  for(const status of ["confirmed","completed","cancelled","no_show"]) expect(canConfirmCalendarVisit({...entry,status},now)).toBe(false);
  expect(canConfirmCalendarVisit({...entry,restricted:true},now)).toBe(false);
  expect(canConfirmCalendarVisit({...entry,time:"07:00"},now)).toBe(false);
});

it("distinguishes elapsed but unclosed visits from completed and running visits", () => {
  const now = new Date("2026-12-30T15:10:00");
  const entry = {kind: "visit", date: "30.12.2026", time: "12:00", duration: 60, status: "scheduled"};
  expect(getCalendarVisitDisplayStatus(entry, now)).toBe("needs_closing");
  expect(getCalendarVisitDisplayStatus({...entry, status: "completed"}, now)).toBe("completed");
  expect(getCalendarVisitDisplayStatus({...entry, time: "15:00"}, now)).toBe("in_progress");
  expect(getCalendarVisitDisplayStatus({...entry, date: "2026-12-31"}, now)).toBe("scheduled");
  expect(getCalendarVisitDisplayStatus({...entry, date: "2026-12-29"}, now)).toBe("needs_closing");
  expect(getCalendarVisitDisplayStatus({...entry, status: "cancelled"}, now)).toBe("cancelled");
});
