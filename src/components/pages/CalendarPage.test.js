import {createElement} from "react";
import {renderToStaticMarkup} from "react-dom/server";
import {afterEach, describe, expect, it, vi} from "vitest";
import CalendarPage from "./CalendarPage.jsx";
import CalendarDayList from "../CalendarDayList.jsx";

const viewport = vi.hoisted(() => ({mobile: false}));
vi.mock("../../hooks/useBreakpoint.js", () => ({
  useBreakpoint: () => ({isMobile: viewport.mobile, isTablet: false, isDesktop: !viewport.mobile}),
}));

const date = "2026-12-31";
const entry = {id: 11, kind: "visit", clientId: 1, client: "Temporary guest", date, time: "15:30", duration: 90, master: "A", service: "Relax", amount: 270, status: "scheduled", color: "#882288"};
const clients = [{id: 1, name: "Updated guest"}, {id: 2, name: "Temporary guest"}];
const employees = [{id: 1, name: "A", color: "#882288", shiftStart: "09:00", shiftEnd: "21:00"}];
const settings = {workdayStart: "09:00", workdayEnd: "21:00", calendarSlotMinutes: 15, calendarShowTasks: true, calendarRemindersVisible: true};
function renderCalendar(entries, profiles = clients) {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(date + "T10:00:00"));
  return renderToStaticMarkup(createElement(CalendarPage, {entries, clients: profiles, employees, settings, clientPackages: [], canManageAll: true}));
}
function renderDayList(entries, profiles = clients) {
  return renderToStaticMarkup(createElement(CalendarDayList, {entries, clients: profiles}));
}
afterEach(()=>{viewport.mobile = false; vi.useRealTimers();});
describe("calendar client identity", () => {
  it("uses the current profile name in the calendar grid and reminder instead of the stale name, without changing price or time", () => {
    const html = renderCalendar([entry]);
    expect(html).toContain('nuar-calendar-entry-title">Updated guest</strong>');
    expect(html).not.toContain("Temporary guest");
    expect(html).toMatch(/nuar-calendar-reminder-client[^>]*><span[^>]*>Updated guest<\/span>/);
    expect(html).toContain("15:30");
    expect(html).toMatch(/270.*zł/);
    expect(entry.client).toBe("Temporary guest");
    expect(renderCalendar([entry], [{id: 1, name: "Another update"}])).toContain('nuar-calendar-entry-title">Another update</strong>');
  });
  it("renders the same name on the mobile calendar grid", () => {
    viewport.mobile = true;
    const html = renderCalendar([entry]);
    expect(html).toContain('nuar-calendar-entry-title">Updated guest</strong>');
    expect(html).not.toContain("Temporary guest");
  });
  it("uses the updated name in the day list", () => {
    viewport.mobile = true;
    expect(renderDayList([entry])).toContain("Updated guest");
    expect(renderDayList([entry])).not.toContain("Temporary guest");
  });
  it("retains stored names when the profile ID is missing or unavailable; never adopts a same-name unrelated client", () => {
    const legacy = {...entry, clientId: undefined, client: "Legacy visitor"};
    const missing = {...entry, id: 12, clientId: 404, client: "Unavailable profile"};
    const html = renderCalendar([legacy, missing]);
    expect(html).toContain("Legacy visitor");
    expect(html).toContain("Unavailable profile");
    expect(html).not.toContain("Updated guest");
    expect(renderDayList([legacy, missing])).toContain("Unavailable profile");
  });
  it("never reveals the current profile name on restricted visits", () => {
    const restricted = {...entry, restricted: true, service: "Busy"};
    for (const html of [renderCalendar([restricted]), renderDayList([restricted])]) {
      expect(html).toContain("Busy");
      expect(html).not.toContain("Updated guest");
      expect(html).not.toContain("Temporary guest");
    }
  });
});

describe("Booksy Boost visibility", () => {
  it.each([{bookingChannel:"Booksy Boost"}, {commissionType:"Booksy 45%"}])("makes recorded Boost visible in both calendar views (%j)", (source) => {
    const boost = {...entry, ...source};
    expect(renderCalendar([boost])).toContain('aria-label="Booksy Boost"');
    expect(renderDayList([boost])).toContain(">Boost</span>");
  });
  it("does not label ordinary Booksy or restricted visits as Boost", () => {
    for (const visit of [{...entry, bookingChannel:"Booksy"}, {...entry, restricted:true, bookingChannel:"Booksy Boost"}]) {
      expect(renderCalendar([visit])).not.toContain('aria-label="Booksy Boost"');
      expect(renderDayList([visit])).not.toContain(">Boost</span>");
    }
  });
});
