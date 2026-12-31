import {createElement} from "react";
import {renderToStaticMarkup} from "react-dom/server";
import {describe, expect, it} from "vitest";
import MobileCalendarVisitDetails from "./MobileCalendarVisitDetails.jsx";

const entry = {id: 14, kind: "visit", date: "2026-12-30", time: "12:00", duration: 90, master: "Оксана", secondaryMaster: "Ольга", amount: 580, debt: 100, status: "confirmed", payment: "Наличные + карта", note: "Комментарий тестовой записи"};
const render = (overrides = {}) => renderToStaticMarkup(createElement(MobileCalendarVisitDetails, {
  entry,
  clientName: "Тестовый клиент",
  clientContact: "+48 555 010 014",
  serviceName: "Парный массаж",
  endTime: "13:30",
  now: new Date("2026-12-30T10:00:00"),
  employeeEarnings: [{id: 1, employee: {name: "Оксана"}, commissionPercent: 40, amount: 112}, {id: 2, employee: {name: "Ольга"}, commissionPercent: 0, amount: 0, payoutId: 123}],
  ...overrides,
}));
describe("Calendar mobile visit details", () => {
  it("shows service cost, debt, saved earnings for both therapists, and linked contact separately", () => {
    const html = render();
    expect(html).toContain("580 zł");
    expect(html).toContain("Долг");
    expect(html).toContain("100 zł");
    expect(html).toContain("Оксана · Ольга");
    expect(html).toContain("112 zł");
    expect(html).toContain("Не выплачено");
    expect(html).toContain("Комментарий тестовой записи");
    expect(html).toContain('href="tel:+48555010014"');
  });
  it("shows actual elapsed status and does not create a fake phone action", () => {
    const html = render({entry: {...entry, status: "scheduled"}, now: new Date("2026-12-30T16:00:00"), clientContact: "Телефон не указан", canMessage: false});
    expect(html).toContain("Не закрыт");
    expect(html).not.toContain('href="tel:');
    expect(html).toContain("Клиент не связан с карточкой");
  });
  it("ordinary visits show a single booked status and no redundant confirmation action", () => {
    expect(render()).toContain("Записан");
    expect(render({entry:{...entry,status:"scheduled"}})).toContain("Записан");
    expect(render({onConfirm:()=>{}})).not.toContain("Подтвердить");
  });
});
