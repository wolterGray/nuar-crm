import {describe, expect, it} from "vitest";
import {getTaskHistoryEntries, getTaskRangeSummary} from "./taskHistory";

const day = "2026-12-17";
const previous = "2026-12-16";
const task = (id, payload = {}, status = "active") => ({
  id,
  title: `Task ${id}`,
  type: "task",
  dueDate: day,
  status,
  payload: {dueDate: day, ...payload},
});

describe("task history and reports", () => {
  it("includes dated one-off completions and respects an explicit reopened status", () => {
    const complete = task(1, {results: {leads: 0}, checklist: [{id: "a", text: "Done", done: true}]}, "completed");
    const reopened = task(2, {occurrences: {[day]: {status: "active", title: "Reopened"}}}, "completed");
    const history = getTaskHistoryEntries([complete, reopened]);
    expect(history.map(({task, record}) => [task.title, record.status])).toEqual([
      ["Task 1", "completed"],
      ["Reopened", "active"],
    ]);
    expect(history[0].record.results).toEqual({leads: 0});
    expect(history[0].record.checklist).toEqual(complete.payload.checklist);
    expect(getTaskRangeSummary([complete, reopened], history, day, day)).toMatchObject({
      completed: 1, planned: 2, progress: 50,
    });
  });

  it("keeps archived and rescheduled completions without counting the source twice", () => {
    const archived = task(1, {
      taskKind: "daily",
      templateArchived: true,
      occurrences: {[day]: {status: "completed", results: {bookings: 4}}},
    });
    const moved = task(2, {
      taskKind: "daily",
      repeat: {enabled: true, startDate: previous, endDate: previous},
      occurrences: {
        [previous]: {status: "cancelled", movedTo: day},
        [day]: {force: true, status: "completed", results: {bookings: 2}},
      },
    });
    const skipped = task(3, {occurrences: {[day]: {status: "cancelled"}}});
    const history = getTaskHistoryEntries([archived, moved, skipped]);
    expect(history.map(({record}) => record.status)).toEqual(["completed", "completed", "cancelled", "moved"]);
    const summary = getTaskRangeSummary([moved, skipped], history, previous, day);
    expect(summary).toMatchObject({completed: 2, planned: 2, progress: 100});
    expect(summary.completedEntries.map(({record}) => record.results.bookings)).toEqual([4, 2]);
  });

  it("avoids inventing recurring history and excludes invalid dates", () => {
    const template = task(1, {
      taskKind: "daily",
      occurrences: {
        "2026-02-29": {status: "completed"},
        [day]: {comment: "Draft"},
      },
    }, "completed");
    expect(getTaskHistoryEntries([template])).toMatchObject([
      {date: day, record: {status: "active", comment: "Draft"}},
    ]);
  });
});
