const objectPayload = (value) =>
  value && typeof value === 'object' && !Array.isArray(value) ? value : {};

const getTaskPayload = (task) => {
  const raw = objectPayload(task?.payload);
  return {...raw, ...objectPayload(raw.payload)};
};

const getTaskAssigneeId = (task) => String(getTaskPayload(task).assigneeId ?? '').trim();

const getBaseMainDate = (task, payload) => {
  if (payload.isMain !== true) return '';
  const dueDate = task.dueDate instanceof Date ? task.dueDate.toISOString() : task.dueDate;
  const value = String(payload.mainDate ?? payload.dueDate ?? dueDate ?? '').trim();
  return /^(\d{4}-\d{2}-\d{2})/.exec(value)?.[1] ?? '';
};

const getMainTaskDates = (task) => {
  if (!task || String(task.type ?? '').trim() === 'note') return [];

  const payload = getTaskPayload(task);
  if (payload.templateArchived === true) return [];

  const occurrences = objectPayload(payload.occurrences);
  const baseDate = getBaseMainDate(task, payload);
  const dates = new Set(baseDate ? [baseDate] : []);
  for (const [date, occurrence] of Object.entries(occurrences)) {
    if (occurrence?.isMain === true && /^\d{4}-\d{2}-\d{2}$/.test(date)) dates.add(date);
  }
  return [...dates].filter((date) => (occurrences[date]?.status ?? task.status) !== 'cancelled');
};

const clearTaskMainDates = (task, dates) => {
  const raw = objectPayload(task.payload);
  const nested = objectPayload(raw.payload);
  const payload = getTaskPayload(task);
  const patch = {};
  if (dates.has(getBaseMainDate(task, payload))) patch.isMain = false;

  const occurrences = Object.entries(objectPayload(payload.occurrences));
  if (occurrences.some(([date, value]) => dates.has(date) && value?.isMain === true)) {
    patch.occurrences = Object.fromEntries(occurrences.map(([date, value]) => [
      date,
      dates.has(date) && value?.isMain === true ? {...value, isMain: false} : value,
    ]));
  }
  return Object.keys(nested).length
    ? {...raw, payload: {...nested, ...patch}}
    : {...raw, ...patch};
};

module.exports = {clearTaskMainDates, getMainTaskDates, getTaskAssigneeId};
