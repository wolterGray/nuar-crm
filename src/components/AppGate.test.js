import {createElement} from "react";
import {renderToStaticMarkup} from "react-dom/server";
import {afterEach, describe, expect, it, vi} from "vitest";
import AppGate from "./AppGate.jsx";

const render = (status) => {
  vi.stubGlobal("window", {location: {pathname: "/calendar"}});
  return renderToStaticMarkup(createElement(AppGate, {
    appSettings: {}, authReady: true, authSession: {user: {id: 1, role: "owner"}},
    cloudHydrated: true, initialRouteReady: true, scheduleStartupStatus: status, notifications: [],
  }, createElement("div", null, "Calendar entry")));
};
afterEach(() => vi.unstubAllGlobals());
describe("schedule startup gate", () => {
  it("does not render a misleading empty calendar while its data is still loading", () => {
    const html = render("loading");
    expect(html).toContain("Загружаем CRM");
    expect(html).toContain('aria-busy="true"');
    expect(html).not.toContain("Calendar entry");
  });
  it("shows a retry action rather than a false empty schedule on error", () => {
    const html = render("error");
    expect(html).toContain("Не удалось загрузить расписание");
    expect(html).toContain("Повторить");
    expect(html).not.toContain("Calendar entry");
  });
  it("renders the schedule only when the authoritative data is ready", () => {
    expect(render("ready")).toContain("Calendar entry");
    expect(render("ready")).not.toContain("Загружаем CRM");
  });
});
