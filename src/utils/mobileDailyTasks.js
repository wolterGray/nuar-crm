import {getTaskDueDate, isTaskCompleted} from "./operationsPlanner.js";

export function groupDailyTasks(selectedTasks, overdueTasks, selectedDate, today) {
  return {
    active: selectedTasks.filter(task => !isTaskCompleted(task)),
    completed: selectedTasks.filter(isTaskCompleted),
    overdue: selectedDate === today
      ? overdueTasks.filter(task => getTaskDueDate(task) < selectedDate)
      : [],
  };
}
