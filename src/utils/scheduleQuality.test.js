import {describe, expect, it} from "vitest";
import {buildScheduleQualityReport} from "./scheduleQuality.js";

describe("scheduleQuality", () => {
  it("detects calendar overlaps and missing visit data", () => {
    const report = buildScheduleQualityReport({
      clientProfiles: [{id: "c1", name: "Anna", phone: ""}],
      date: "2026-06-23",
      calendarEntries: [
        {
          id: "a",
          client: "Anna",
          clientId: "c1",
          date: "2026-06-23",
          duration: 60,
          kind: "visit",
          master: "Olga",
          service: "Massage",
          status: "confirmed",
          time: "10:00",
        },
        {
          id: "b",
          client: "Maria",
          date: "2026-06-23",
          duration: 60,
          kind: "visit",
          master: "Olga",
          service: "Massage",
          status: "scheduled",
          time: "10:30",
        },
        {
          amount: 0,
          client: "Kate",
          date: "2026-06-23",
          duration: 45,
          id: "c",
          kind: "visit",
          master: "Max",
          payment: "",
          status: "completed",
          time: "12:00",
        },
        {
          client: "Lena",
          date: "2026-06-23",
          duration: 45,
          id: "d",
          kind: "visit",
          master: "Max",
          status: "cancelled",
          time: "14:00",
        },
      ],
    });

    expect(report.ok).toBe(false);
    expect(report.issues.map((issue) => issue.id)).toEqual(
      expect.arrayContaining([
        "overlap-a-b",
        "missing-phone-a",
        "missing-amount-c",
        "missing-payment-c",
        "missing-cancel-reason-d",
      ]),
    );
    expect(report.criticalCount).toBe(2);
  });

  it("detects overlap with the second therapist, reserved blocks and nested visits without duplicate issues", () => {
    const date = "2026-12-30";
    const visit = {kind: "visit", date, client: "Test", clientPhone: "000", status: "scheduled"};
    const report = buildScheduleQualityReport({date, calendarEntries: [
      {...visit, id: "pair", master: "A", parallelEmployees: [{name: "A"}, {name: "B"}], time: "10:00", duration: 120},
      {...visit, id: "both", master: "A", secondaryMaster: "B", time: "10:15", duration: 30},
      {...visit, id: "secondary", date: "30.12.2026", master: "B", time: "11:00", duration: 30},
      {kind: "reserved", date, id: "hold", master: "B", time: "11:30", endTime: "12:30"},
      {...visit, id: "cancelled", master: "B", time: "11:30", duration: 30, status: "cancelled"},
      {...visit, id: "separate", master: "C", time: "10:00", duration: 120},
    ]});
    const overlaps = report.issues.filter(({id}) => id.startsWith("overlap-"));
    expect(overlaps.map(({id}) => id).sort()).toEqual(["overlap-pair-both", "overlap-pair-hold", "overlap-pair-secondary"]);
    expect(overlaps.find(({id}) => id === "overlap-pair-both").message).toContain("A / B");
    expect(overlaps.find(({id}) => id === "overlap-pair-hold").title).toBe("Визит пересекается с резервом");
    expect(overlaps.find(({id}) => id === "overlap-pair-secondary").message).toContain("B ·");
  });

  it("does not report overlapping reserves as conflicting client visits", () => {
    const report = buildScheduleQualityReport({calendarEntries: [
      {kind: "reserved", date: "2026-12-30", id: "first", master: "B", time: "13:00", endTime: "14:00"},
      {kind: "task", date: "2026-12-30", id: "second", master: "B", time: "13:30", duration: 30},
    ]});
    expect(report.ok).toBe(true);
  });

  it("returns ok report when schedule is clean", () => {
    const report = buildScheduleQualityReport({
      clientProfiles: [{id: "c1", name: "Anna", phone: "600123456"}],
      date: "2026-06-23",
      calendarEntries: [
        {
          amount: 300,
          client: "Anna",
          clientId: "c1",
          date: "2026-06-23",
          duration: 60,
          id: "a",
          kind: "visit",
          master: "Olga",
          payment: "Карта",
          status: "completed",
          time: "10:00",
        },
      ],
    });

    expect(report.ok).toBe(true);
    expect(report.issues).toHaveLength(0);
  });
});
