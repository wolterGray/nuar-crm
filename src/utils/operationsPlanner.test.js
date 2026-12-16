import {describe, expect, it} from "vitest";
import {
  applyOperationsFilters,
  buildMovedTask,
  expandTasksForRange,
  formatHumanWeekRange,
  formatDayMonth,
  formatDayMonthShort,
  getChecklistProgress,
  getDayStats,
  getMissingTaskResults,
  getOverdueTasks,
  getTaskAreaShortLabel,
  getTaskAssigneeId,
  getTaskColorId,
  getTaskDueDate,
  getTaskDueTime,
  getTaskEstimateMinutes,
  getTaskPayload,
  getTaskStatusLabel,
  getWeekRelativeLabel,
  isTaskCompleted,
  isTaskMainOnDate,
  patchOccurrence,
} from "./operationsPlanner.js";

const repeatingTask = {
  completed: false,
  dueDate: "2026-10-12",
  id: 1,
  note: "Открыть смену",
  payload: {
    assigneeId: "7",
    checklist: [{done: false, id: "a", text: "Проверить кабинеты"}],
    dueDate: "2026-10-12",
    dueTime: "09:00",
    estimateMinutes: 30,
    priorityId: "high",
    repeat: {
      enabled: true,
      frequency: "weekdays",
      startDate: "2026-10-12",
      weekdays: [1, 3],
    },
    taskKind: "daily",
  },
  status: "active",
  title: "Подготовка студии",
  type: "task",
};

describe("operationsPlanner", () => {
  it("keeps new empty task forms from crashing on null task data", () => {
    expect(getTaskDueDate(null)).toBe("");
    expect(getTaskDueTime(null)).toBe("");
    expect(getTaskEstimateMinutes(null)).toBe(0);
    expect(getTaskAssigneeId(null)).toBe("");
    expect(isTaskCompleted(null)).toBe(false);
  });

  it("reads legacy nested task payloads", () => {
    const task = {
      payload: {
        dueDate: "2026-10-12",
        payload: {
          assigneeId: "3",
          priorityId: "low",
        },
      },
    };

    expect(getTaskPayload(task)).toMatchObject({
      assigneeId: "3",
      dueDate: "2026-10-12",
      priorityId: "low",
    });
    expect(getTaskPayload(task).payload).toBeUndefined();
  });

  it("assigns default task colors by area and respects a manual color", () => {
    expect(getTaskColorId({payload: {areaId: "finance"}})).toBe("rose");
    expect(getTaskColorId({payload: {areaId: "finance", colorId: "blue"}})).toBe("blue");
    expect(getTaskColorId({payload: {areaId: "retention", colorId: "auto"}})).toBe("teal");
  });

  it("expands recurring work only on selected weekdays", () => {
    const dates = expandTasksForRange([repeatingTask], "2026-10-12", "2026-10-18")
      .map(getTaskDueDate);

    expect(dates).toEqual(["2026-10-12", "2026-10-14"]);
  });

  it("keeps archived templates out of future daily occurrences", () => {
    const archivedTask = {
      ...repeatingTask,
      payload: {...repeatingTask.payload, templateArchived: true},
    };

    expect(expandTasksForRange([archivedTask], "2026-10-12", "2026-10-18")).toEqual([]);
  });

  it("moves a single recurring occurrence without moving the whole series", () => {
    const occurrence = expandTasksForRange([repeatingTask], "2026-10-14", "2026-10-14")[0];
    const movedTask = buildMovedTask(occurrence, "2026-10-16");
    const dates = expandTasksForRange([movedTask], "2026-10-14", "2026-10-16")
      .map(getTaskDueDate);

    expect(dates).toEqual(["2026-10-16"]);
  });

  it("moves a dated one-off task and its saved progress to the new date", () => {
    const from = "2026-10-12";
    const to = "2026-10-16";
    const progress = {status: "completed", results: {amount: 3}, comment: "Done"};
    const oneOff = {...repeatingTask, payload: {
      dueDate: from,
      taskKind: "development",
      isMain: true,
      mainDate: from,
      occurrences: {[from]: progress},
    }};
    const [occurrence] = expandTasksForRange([oneOff], from, from);
    const moved = buildMovedTask(occurrence, to);
    expect(moved.dueDate).toBe(to);
    expect(moved.payload.mainDate).toBe(to);
    expect(moved.payload.occurrences).toEqual({[to]: progress});
    const visible = expandTasksForRange([moved], from, to);
    expect(visible.map(getTaskDueDate)).toEqual([to]);
    expect(isTaskCompleted(visible[0])).toBe(true);
  });

  it("keeps a moved occurrence's completion data and protects saved destination progress", () => {
    const from = "2026-10-14";
    const to = "2026-10-16";
    const progress = {status: "completed", results: {amount: 3}, comment: "Done"};
    const series = {...repeatingTask, payload: {...repeatingTask.payload, occurrences: {[from]: progress}}};
    const [occurrence] = expandTasksForRange([series], from, from);
    const moved = buildMovedTask(occurrence, to);
    expect(moved.payload.occurrences[to]).toMatchObject(progress);
    const occupied = {...series, payload: {...series.payload, occurrences: {[from]: progress, [to]: {comment: "Keep"}}}};
    const [occupiedSource] = expandTasksForRange([occupied], from, from);
    expect(() => buildMovedTask(occupiedSource, to)).toThrow("уже есть сохранённые данные");
  });

  it("uses a reopened day's status and reads the saved results on raw tasks and occurrences", () => {
    const day = "2026-10-12";
    const task = {...repeatingTask, status: "completed", completed: true, payload: {
      dueDate: day,
      taskKind: "development",
      results: {total: 0},
      resultFields: [{id: "total", required: true}],
      occurrences: {[day]: {status: "active", checklist: []}},
    }};
    const [dayTask] = expandTasksForRange([task], day, day);
    expect(isTaskCompleted(task)).toBe(false);
    expect(isTaskCompleted(dayTask)).toBe(false);
    expect(getChecklistProgress(task)).toEqual({done: 0, total: 0});
    expect(getMissingTaskResults(task)).toEqual([]);
    expect(getMissingTaskResults(dayTask)).toEqual([]);
    expect(getMissingTaskResults(dayTask, {total: ""}).map(({id}) => id)).toEqual(["total"]);
  });

  it("patches one occurrence without completing the next one", () => {
    const occurrence = expandTasksForRange([repeatingTask], "2026-10-12", "2026-10-12")[0];
    const updatedTask = patchOccurrence(occurrence, "2026-10-12", {status: "completed"});
    const [first, second] = expandTasksForRange([updatedTask], "2026-10-12", "2026-10-14");

    expect(isTaskCompleted(first)).toBe(true);
    expect(isTaskCompleted(second)).toBe(false);
  });

  it("treats a regular daily task as recurring even when an older record lacks repeat settings", () => {
    const dailyTask = {
      ...repeatingTask,
      payload: {
        ...repeatingTask.payload,
        repeat: {enabled: false},
        taskKind: "daily",
      },
    };
    const occurrences = expandTasksForRange([dailyTask], "2026-10-12", "2026-10-14");

    expect(occurrences.map(getTaskDueDate)).toEqual([
      "2026-10-12",
      "2026-10-13",
      "2026-10-14",
    ]);
  });

  it("filters active assignee work and calculates day stats", () => {
    const tasks = [
      {
        ...repeatingTask,
        id: 2,
        payload: {...repeatingTask.payload, repeat: {enabled: false}},
      },
      {
        ...repeatingTask,
        completed: true,
        id: 3,
        payload: {...repeatingTask.payload, assigneeId: "8", repeat: {enabled: false}},
        status: "completed",
      },
    ];
    const filtered = applyOperationsFilters(tasks, {
      assigneeId: "7",
      priority: "high",
      query: "студии",
      showCompleted: false,
      status: "active",
      taskKind: "daily",
    });

    expect(filtered).toHaveLength(1);
    expect(getDayStats(filtered)).toMatchObject({
      completed: 0,
      planned: 1,
      remainingMinutes: 30,
    });
  });

  it("recognizes the main task for the selected day", () => {
    expect(
      isTaskMainOnDate(
        {
          payload: {
            dueDate: "2026-10-12",
            isMain: true,
            mainDate: "2026-10-14",
          },
        },
        "2026-10-14",
      ),
    ).toBe(true);
  });

  it("keeps occurrence results and checklist history on one date", () => {
    const occurrence = expandTasksForRange([repeatingTask], "2026-10-12", "2026-10-12")[0];
    const updated = patchOccurrence(occurrence, "2026-10-12", {
      checklist: [{done: true, id: "a", text: "Проверить кабинеты"}],
      results: {leads: "8", bookings: "2"},
      status: "completed",
    });
    const [savedDay, nextDay] = expandTasksForRange([updated], "2026-10-12", "2026-10-14");

    expect(savedDay.occurrenceResults).toEqual({leads: "8", bookings: "2"});
    expect(getChecklistProgress(savedDay)).toEqual({done: 1, total: 1});
    expect(nextDay.occurrenceResults).toEqual({});
  });

  it("creates monthly work on the template day of month", () => {
    const monthly = {
      ...repeatingTask,
      payload: {
        ...repeatingTask.payload,
        repeat: {enabled: true, frequency: "monthly", startDate: "2026-10-12"},
      },
    };

    expect(expandTasksForRange([monthly], "2026-11-01", "2026-11-30").map(getTaskDueDate))
      .toEqual(["2026-11-12"]);
  });

  it("shows untouched and started daily states without false recurring overdue items", () => {
    const [untouched] = expandTasksForRange([repeatingTask], "2026-10-12", "2026-10-12");
    const startedBase = patchOccurrence(untouched, "2026-10-12", {
      checklist: [{done: true, id: "a", text: "Проверить кабинеты"}],
    });
    const [started] = expandTasksForRange([startedBase], "2026-10-12", "2026-10-12");

    expect(getTaskStatusLabel(untouched, "2026-10-12", "08:00")).toBe("Не начата");
    expect(getTaskStatusLabel(started, "2026-10-12", "08:00")).toBe("В процессе");
    expect(getOverdueTasks([repeatingTask], "2026-10-14", "12:00")).toHaveLength(0);
    expect(getOverdueTasks([startedBase], "2026-10-14", "12:00")).toHaveLength(1);
  });

  it("formats human-readable week ranges and relative week labels", () => {
    expect(formatHumanWeekRange("2026-10-12", "2026-10-18")).toBe("12 — 18 октября 2026");
    expect(formatHumanWeekRange("2026-10-26", "2026-11-01")).toBe("26 октября — 1 ноября 2026");
    expect(formatHumanWeekRange("2026-12-28", "2027-01-03")).toBe("28 декабря 2026 — 3 января 2027");

    expect(getWeekRelativeLabel("2026-10-12", "2026-10-15")).toBe("Текущая неделя");
    expect(getWeekRelativeLabel("2026-10-19", "2026-10-15")).toBe("Следующая неделя");
    expect(getWeekRelativeLabel("2026-10-05", "2026-10-15")).toBe("Прошлая неделя");
    expect(getWeekRelativeLabel("2026-10-26", "2026-10-15")).toBe("Через 2 нед.");

    expect(formatDayMonth("2026-10-15")).toBe("15 октября");
    expect(formatDayMonthShort("2026-10-15")).toBe("15 окт");
  });

  it("returns human short labels for task areas", () => {
    expect(getTaskAreaShortLabel({payload: {areaId: "acquisition"}})).toBe("Маркетинг");
    expect(getTaskAreaShortLabel({payload: {areaId: "studio"}})).toBe("Студия");
    expect(getTaskAreaShortLabel({payload: {areaId: "finance"}})).toBe("Финансы");
    expect(getTaskAreaShortLabel({payload: {areaId: "general"}})).toBe("Общее");
  });
});
