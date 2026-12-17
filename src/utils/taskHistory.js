import {
  expandTasksForRange,
  getTaskDueDate,
  getTaskPayload,
  getWarsawTodayInput,
  isInputDate,
  isTaskRepeating,
} from "./operationsPlanner.js";

const isHistoryDate = (date) => {
  if (!isInputDate(date)) return false;
  const parsed = new Date(`${date}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date;
};

const hasRecordedProgress = (record) =>
  Boolean(
    record.status || record.completedAt || String(record.comment ?? "").trim() ||
    (Array.isArray(record.checklist) && record.checklist.some((item) => item?.done === true)) ||
    Object.values(record.results ?? {}).some((value) => String(value ?? "").trim() !== ""),
  );

const dateFromCompletion = (completedAt) => {
  if (!completedAt) return "";
  const time = new Date(completedAt);
  return Number.isFinite(time.getTime()) ? getWarsawTodayInput(time) : "";
};

const getHistoryStatus = (record) => {
  if (record.status === "cancelled") return isHistoryDate(record.movedTo) ? "moved" : "cancelled";
  if (record.status) return record.status === "completed" ? "completed" : "active";
  return record.completedAt ? "completed" : "active";
};

const getTaskDayEntries = (task) => {
  const payload = getTaskPayload(task);
  const records = new Map(Object.entries(payload.occurrences ?? {}).filter(([date]) => isHistoryDate(date)));

  if (!isTaskRepeating(task)) {
    const completedAt = payload.completedAt ?? task.completedAt;
    const date = getTaskDueDate(task) || dateFromCompletion(completedAt);
    if (isHistoryDate(date)) {
      const current = records.get(date) ?? {};
      const completed = task.completed === true || task.status === "completed";
      const baseStatus = completed ? "completed" : task.status === "cancelled" ? "cancelled" : undefined;
      records.set(date, {
        ...current,
        status: current.status ?? baseStatus,
        completedAt: current.completedAt ?? completedAt,
        checklist: current.checklist ?? payload.checklist,
        results: current.results ?? payload.results,
        comment: current.comment ?? payload.comment,
      });
    }
  }

  return [...records].flatMap(([date, record]) => {
    if (!record || !hasRecordedProgress(record)) return [];
    return [{
      date,
      record: {
        ...record,
        status: getHistoryStatus(record),
        checklist: Array.isArray(record.checklist) ? record.checklist.filter(Boolean) : [],
      },
      task: {...task, title: record.title ?? task.title},
    }];
  });
};

export const getTaskHistoryEntries = (tasks) =>
  tasks.filter((task) => task.type !== "note").flatMap(getTaskDayEntries)
    .sort((left, right) => right.date.localeCompare(left.date));

const taskDayKey = (id, date) => `${id}:${date}`;

export const getTaskRangeSummary = (activeTasks, historyEntries, start, end) => {
  const plannedDays = new Set(
    expandTasksForRange(activeTasks, start, end)
      .filter((task) => task.occurrenceStatus !== "cancelled")
      .map((task) => taskDayKey(task.baseId ?? task.id, getTaskDueDate(task))),
  );
  const completedEntries = historyEntries.filter(({date, record}) =>
    date >= start && date <= end && record.status === "completed",
  );
  completedEntries.forEach(({task, date}) => plannedDays.add(taskDayKey(task.id, date)));

  return {
    completedEntries,
    completed: completedEntries.length,
    planned: plannedDays.size,
    progress: plannedDays.size ? Math.round((completedEntries.length / plannedDays.size) * 100) : 0,
  };
};
