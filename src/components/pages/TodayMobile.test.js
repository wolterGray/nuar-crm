import {createElement} from "react";
import {renderToStaticMarkup} from "react-dom/server";
import {afterEach, describe, expect, it, vi} from "vitest";
import TodayMobile from "./TodayMobile.jsx";

const date = "2026-12-30";
const completed = {id: "done", kind: "visit", date, time: "09:00", duration: 60, status: "completed", client: "Завершённый клиент", service: "Релакс", master: "Ольга", amount: 200};
const paired = {id: "pair", kind: "visit", date, time: "14:00", duration: 60, status: "confirmed", client: "Парный клиент", service: "Парный массаж", master: "Оксана", secondaryMaster: "Ольга", amount: 500};
const elapsed = {id: "elapsed", kind: "visit", date, time: "10:00", duration: 60, status: "scheduled", client: "Незакрытый клиент", service: "Релакс", master: "Оксана", amount: 200};
const dashboard = {
  todayVisits: [completed, elapsed, paired],
  allFreeSlots: [],
  actionItems: [],
  unclosedPastVisits: [elapsed],
  snapshot: {completedVisits: 1, scheduledVisits: 3, received: 200},
};
function render(selectedEmployees = [], overrides = {}) {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(date + "T12:00:00"));
  return renderToStaticMarkup(createElement(TodayMobile, {
    dashboard, selectedEmployees, selectedDate: date, freeMinutes: 0,
    freeSlots: [], formatIncome: (amount) => amount + " zł",
    ...overrides,
  }));
}
afterEach(() => vi.useRealTimers());

describe("Today mobile layout", () => {
  it("shows unfinished records before completed ones, without duplicating next or paired visits", () => {
    const html = render();
    expect(html.indexOf("Незакрытый клиент")).toBeLessThan(html.indexOf("Парный клиент"));
    expect(html.indexOf("Парный клиент")).toBeLessThan(html.indexOf("Завершённый клиент"));
    expect(html.match(/class="tm-visit-card /g)).toHaveLength(3);
    expect(html.match(/class="tm-next-label"/g)).toHaveLength(1);
    expect(html).toContain("Не закрыт");
    expect(html).toContain("Оксана + Ольга");
  });
  it("keeps a paired visit when filtering by its secondary master", () => {
    const html = render(["Ольга"]);
    expect(html).toContain("Парный клиент");
    expect(html).toContain("Завершённый клиент");
    expect(html).not.toContain("Незакрытый клиент");
    expect(html.match(/class="tm-visit-card /g)).toHaveLength(2);
  });
  it("labels requests and stock as such, not as retired tasks", () => {
    const html = render([], {dashboard: {...dashboard, actionItems:[
      {id:"r1",action:"requests",type:"site_booking",title:"Новая заявка",priority:"action"},
      {id:"s1",action:"inventory",type:"stock",title:"Масло",priority:"critical"},
    ]}});
    expect(html).toContain("1 заявка");
    expect(html).toContain("Склад: 1");
    expect(html).not.toContain("2 задачи");
  });
  it("retains empty and free-slot states without a false urgent warning", () => {
    const html = render([], {dashboard: {...dashboard, todayVisits: [], snapshot: {}}});
    expect(html).toContain("Визитов нет");
    expect(html).toContain("Свободных окон на сегодня нет");
    expect(html).not.toContain("Требует внимания");
  });
});
