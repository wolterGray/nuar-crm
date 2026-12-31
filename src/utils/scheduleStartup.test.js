import {describe, expect, it} from "vitest";
import {getScheduleStartupKey, getScheduleStartupStatus, updateScheduleStartup} from "./scheduleStartup.js";

const owner = {id: 1, role: "owner"};
const staff = {id: 2, role: "staff", employeeId: 7};
const initial = user => ({key: getScheduleStartupKey(user), resources: {}, timedOut: false});
const resolve = (state, ...resources) => resources.reduce((s, resource) => updateScheduleStartup(s, s.key, resource, true), state);

describe("authoritative schedule startup", () => {
  it("keeps the calendar and Today loading while the visit request is pending, even when other data has arrived", () => {
    const s = resolve(initial(owner), "employees", "clients", "services", "requests");
    expect(getScheduleStartupStatus(s, owner, "calendar")).toBe("loading");
    expect(getScheduleStartupStatus(s, owner, "today")).toBe("loading");
    expect(getScheduleStartupStatus(resolve(s, "visits"), owner, "calendar")).toBe("ready");
  });
  it("waits for the actual master roster and pending request overlay, not merely the visit response", () => {
    const s = resolve(initial(owner), "visits", "clients", "services");
    expect(getScheduleStartupStatus(s, owner, "calendar")).toBe("loading");
    const roster = resolve(s, "employees");
    expect(getScheduleStartupStatus(roster, owner, "calendar")).toBe("loading");
    expect(getScheduleStartupStatus(roster, owner, "payments")).toBe("ready");
    expect(getScheduleStartupStatus(resolve(roster, "requests"), owner, "calendar")).toBe("ready");
  });
  it("shows a retryable error rather than rendering an empty schedule when initial data fails or times out", () => {
    const initialState = initial(owner);
    expect(getScheduleStartupStatus(updateScheduleStartup(initialState, initialState.key, "visits", false), owner, "calendar")).toBe("error");
    expect(getScheduleStartupStatus({...initialState, timedOut: true}, owner, "calendar")).toBe("error");
    expect(getScheduleStartupStatus(resolve({...initialState, timedOut: true}, "visits", "employees", "clients", "services", "requests"), owner, "calendar")).toBe("ready");
  });
  it("does not flash the loading screen or wipe the already loaded data after a background refresh failure", () => {
    const ready = resolve(initial(owner), "visits", "employees", "clients", "services", "requests");
    expect(updateScheduleStartup(ready, ready.key, "visits", false)).toBe(ready);
    expect(getScheduleStartupStatus(ready, owner, "calendar")).toBe("ready");
  });
  it("does not block pages unrelated to the schedule or users who lack request permissions", () => {
    expect(getScheduleStartupStatus(initial(owner), owner, "clients")).toBe("ready");
    expect(getScheduleStartupStatus(resolve(initial(staff), "visits", "employees", "clients", "services"), staff, "calendar")).toBe("ready");
    expect(getScheduleStartupStatus(initial(owner), null, "calendar")).toBe("ready");
  });
  it("never uses a previous user's readiness or accepts stale callbacks", () => {
    const ready = resolve(initial(owner), "visits", "employees", "clients", "services", "requests");
    expect(getScheduleStartupStatus(ready, staff, "calendar")).toBe("loading");
    const fresh = initial(staff);
    expect(updateScheduleStartup(fresh, ready.key, "visits", true)).toBe(fresh);
    const changedScope = {...owner, role: "staff"};
    expect(getScheduleStartupKey(changedScope)).not.toBe(ready.key);
  });
});
