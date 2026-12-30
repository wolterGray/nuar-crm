import {describe, expect, it} from "vitest";
import {groupDailyTasks} from "./mobileDailyTasks.js";

const today = "2026-12-30";
const active = {id: 1, title: "Задача", dueDate: today, status: "active"};
const completed = {id: 2, title: "Готово", dueDate: today, status: "completed", completed: true};
const late = {id: 3, title: "Просрочено", dueDate: "2026-12-19", status: "active"};
describe("mobile day groups", () => {
  it("keeps actual task objects and deduplicates today's overdue occurrences", () => {
    const grouped = groupDailyTasks([active, completed], [late, active], today, today);
    expect(grouped.active).toEqual([active]);
    expect(grouped.completed).toEqual([completed]);
    expect(grouped.overdue).toEqual([late]);
    expect(grouped.active[0]).toBe(active);
  });
  it("does not mix historical overdue tasks into an upcoming day", () => {
    expect(groupDailyTasks([], [late], "2026-12-31", today).overdue).toEqual([]);
  });
});
