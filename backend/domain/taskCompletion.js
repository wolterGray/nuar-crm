const object = (value) => value && typeof value === 'object' && !Array.isArray(value) ? value : {};

const getTaskPayload = (task) => {
  const raw = object(task?.payload);
  return {...raw, ...object(raw.payload)};
};

const readTask = (task) => {
  const payload = getTaskPayload(task);
  const dueDate = task?.dueDate instanceof Date ? task.dueDate.toISOString() : task?.dueDate;
  return {
    payload,
    date: /^(\d{4}-\d{2}-\d{2})/.exec(String(payload.dueDate ?? dueDate ?? '').trim())?.[1] ?? '',
    occurrences: object(payload.occurrences),
    repeating: payload.repeat?.enabled === true || payload.taskKind === 'daily',
    completed: task?.completed === true || task?.status === 'completed',
  };
};

const getMissingTaskResults = (payload, results) => {
  const fields = Array.isArray(payload.resultFields) ? payload.resultFields : [];
  return fields.flatMap((field, index) => {
    const label = String(field?.label ?? 'Результат').trim();
    const id = String(field?.id ?? `result-${index}`);
    return field?.required === true && label && !String(results?.[id] ?? '').trim() ? [{id, label}] : [];
  });
};

const isCompleted = (task, date) => {
  const status = date && task.occurrences[date]?.status;
  return status ? status === 'completed' : task.completed;
};

const getMissingResults = (task, date) => getMissingTaskResults(
  task.payload,
  (date ? task.occurrences[date]?.results : undefined) ?? (!task.repeating || !date ? task.payload.results : {}),
);

const assertTaskCompletionResults = (before, after) => {
  const current = readTask(after);
  if (!Array.isArray(current.payload.resultFields)) return;
  const previous = readTask(before);
  const dates = current.repeating ? ['', ...Object.keys(current.occurrences)] : [current.date];
  for (const date of dates) {
    if (!isCompleted(current, date)) continue;
    const missing = getMissingResults(current, date);
    if (!missing.length) continue;

    const movedFrom = current.occurrences[date]?.movedFrom;
    const moved = date && movedFrom && current.occurrences[movedFrom]?.movedTo === date;
    const previousDate = current.repeating ? (moved ? movedFrom : date) : previous.date;
    // Allow existing completed records to be edited without demanding historical results.
    const previouslyMissing = isCompleted(previous, previousDate)
      ? new Set(getMissingResults(previous, previousDate).map(({id}) => id))
      : new Set();
    const blocked = missing.find(({id}) => !previouslyMissing.has(id));
    if (blocked) {
      const suffix = date ? ` (${date})` : '';
      throw Object.assign(new Error(`Заполните обязательное поле «${blocked.label}»${suffix}`), {status: 422});
    }
  }
};

module.exports = {assertTaskCompletionResults, getMissingTaskResults};
