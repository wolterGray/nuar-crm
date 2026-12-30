import {describe, expect, it} from "vitest";
import {buildClientAppointmentRecords, getClientPeriodActivity, getLifecycleVisitStatus, makeClientIdentityResolver, matchesLifecycleClient, summarizeClientLifecycle} from "./clientLifecycle.js";

const now = new Date(2026, 11, 30, 12, 0);
const clients = [{id: 1, name: "Alex"}, {id: 2, name: "Maria"}, {id: 3, name: "Same"}, {id: 4, name: "Same"}];
const visit = (id, clientId, date, extra = {}) => ({id, clientId, date, time: "10:00", master: "Olha", ...extra});
const entry = (id, clientId, date, extra = {}) => ({id, kind: "visit", clientId, date, time: "10:00", duration: 60, master: "Olha", ...extra});
const build = (visits, calendarEntries = []) => buildClientAppointmentRecords({clients, visits, calendarEntries, now});
const period = {startDate: "2026-12-01", endDate: "2026-12-30"};

describe("client identity", () => {
  it("uses IDs over names and never merges duplicate profile names", () => {
    const resolve = makeClientIdentityResolver(clients);
    expect(resolve({client: " alex "})).toBe("id:1");
    expect(resolve({clientId: 2, client: "Alex"})).toBe("id:2");
    expect(resolve({client: "Same"})).toBeNull();
    expect(resolve({client: "Unknown"})).toBeNull();
    expect(matchesLifecycleClient({clientId: 4, client: "Same"}, clients[2], resolve)).toBe(false);
    expect(matchesLifecycleClient({client: "Same"}, clients[2], resolve)).toBe(false);
  });
});

describe("visit lifecycle", () => {
  it("counts only closed calendar slots and past journal records, not elapsed unclosed slots", () => {
    const records = build([], [
      entry(1, 1, "2026-11-01", {status: "completed"}),
      entry(2, 1, "2026-12-01", {status: "scheduled"}),
      entry(3, 1, "2026-12-05", {status: "cancelled"}),
      entry(4, 1, "2026-12-06", {status: "no_show"}),
      entry(5, 1, "2027-01-02", {status: "confirmed"}),
    ]);
    expect(records.map(r => r.status)).toEqual(["completed", "unconfirmed", "cancelled", "no_show", "planned"]);
    const state = summarizeClientLifecycle(records, now);
    expect(state).toMatchObject({completedCount: 1, upcomingCount: 1, daysAbsent: 59, needsReview: true, reactivationEligible: false, autoStatus: "Активный"});
  });
  it("uses a journal link in either direction and deduplicates calendar and journal", () => {
    const records = build([visit(2, 1, "01.11.2026", {calendarEntryId: 11}), visit(3, 2, "01.12.2026")], [
      entry(11, 1, "2026-11-01", {status: "completed"}),
      entry(12, 2, "2026-12-01", {visitId: "3", status: "completed"}),
      entry(13, 2, "2026-12-01", {visitId: 3, status: "completed"}),
    ]);
    expect(records).toHaveLength(3);
    expect(records.map(r => r.status)).toEqual(["completed", "completed", "unconfirmed"]);
  });
  it("does not assign a conflicting linked record to either profile", () => {
    const records = build([visit(2, 1, "2026-12-02")], [entry(11, 2, "2026-12-02", {visitId: 2, status: "completed"})]);
    expect(records[0].clientKey).toBeNull();
    expect(getClientPeriodActivity(records, period)).toMatchObject({clientsCount: 0, unidentifiedVisits: 1});
  });
  it("blocks reactivation if an ambiguous future booking might belong to the client", () => {
    const records = build([visit(2, 3, "2026-10-02")], [{id:11, kind:"visit", client:"Same", date:"2027-01-03", time:"10:00", status:"confirmed"}]);
    const uncertain = records.filter(record => !record.clientKey && record.candidateKeys.includes("id:3"));
    const state = summarizeClientLifecycle(records.filter(record => record.clientKey === "id:3"), now, 14, uncertain);
    expect(state).toMatchObject({completedCount:1, needsReview:true, reactivationEligible:false});
  });
  it("excludes operations, cancellations and future planned journal records", () => {
    const records = build([
      visit(1, 1, "2026-11-01"), visit(2, 1, "2026-12-01", {recordType: "operation"}),
      visit(3, 1, "2026-12-02", {status: "no_show"}), visit(4, 1, "2027-01-02", {isPlanned: true}),
      visit(5, 1, "2026-12-03", {isPlanned: true}),
    ]);
    expect(records.map(r => r.status)).toEqual(["completed", "no_show", "planned", "unconfirmed"]);
  });
  it("does not interpret an ongoing slot as completed or a future completed slot as past", () => {
    expect(getLifecycleVisitStatus({calendar: entry(1, 1, "2026-12-30", {time: "11:30", duration: 90}), now})).toBe("planned");
    expect(getLifecycleVisitStatus({calendar: entry(2, 1, "2027-01-01", {status: "completed"}), now})).toBe("planned");
  });
  it("reactivates a past first-time or repeat client only after 30 days without booking or newer unclosed visit", () => {
    const eligible = summarizeClientLifecycle(build([visit(1, 1, "2026-10-25")]), now);
    expect(eligible).toMatchObject({completedCount: 1, reactivationEligible: true, autoStatus: "Давно"});
    expect(summarizeClientLifecycle(build([visit(1, 1, "2026-11-30")]), now).reactivationEligible).toBe(false);
    expect(summarizeClientLifecycle(build([visit(1, 1, "2026-10-25")], [entry(2, 1, "2027-01-02", {status: "confirmed"})]), now).reactivationEligible).toBe(false);
    expect(summarizeClientLifecycle(build([visit(1, 1, "2026-10-25")], [entry(2, 1, "2026-12-22", {status: "scheduled"})]), now).reactivationEligible).toBe(false);
    expect(summarizeClientLifecycle(build([visit(1, 1, "2026-10-25")], [entry(2, 1, "2026-12-22", {status: "cancelled"})]), now).reactivationEligible).toBe(true);
    expect(summarizeClientLifecycle([], now).reactivationEligible).toBe(false);
  });
});

describe("period retention", () => {
  it("recognizes earlier studio visits even outside the report range and from another master", () => {
    const records = build([visit(1, 1, "2026-10-25"), visit(2, 1, "2026-12-15", {master: "Oksana"}), visit(3, 2, "2026-12-16", {master: "Oksana"}), visit(4, 2, "2027-01-02", {master: "Oksana", isPlanned: true})]);
    expect(getClientPeriodActivity(records, {...period, master: "Oksana"})).toEqual({clientsCount: 2, completedVisitsCount: 2, repeatClients: 1, newClients: 1, unidentifiedVisits: 0});
  });
  it("includes pair participants once and separates ambiguous name-only visits", () => {
    const records = build([visit(1, 3, "2026-11-10"), visit(2, 3, "2026-12-01", {secondaryMaster: "Oksana"}), {id: 3, client: "Same", date: "2026-12-02", time: "10:00", master: "Oksana"}, visit(4, 4, "2026-12-03", {master: "Oksana"})]);
    expect(getClientPeriodActivity(records, {...period, master: "Oksana"})).toEqual({clientsCount: 2, completedVisitsCount: 3, repeatClients: 1, newClients: 1, unidentifiedVisits: 1});
  });
  it("counts a new client who returns within the period in both relevant measures, not twice in the denominator", () => {
    const records = build([visit(1, 1, "2026-12-01"), visit(2, 1, "2026-12-03")]);
    expect(getClientPeriodActivity(records, period)).toEqual({clientsCount: 1, completedVisitsCount: 2, repeatClients: 1, newClients: 1, unidentifiedVisits: 0});
  });
  it("does not look beyond end of selected historical range", () => {
    const records = build([visit(1, 1, "2026-12-01"), visit(2, 1, "2026-12-03")]);
    expect(getClientPeriodActivity(records, {startDate: "2026-12-01", endDate: "2026-12-02"})).toEqual({clientsCount: 1, completedVisitsCount: 1, repeatClients: 0, newClients: 1, unidentifiedVisits: 0});
  });
});
