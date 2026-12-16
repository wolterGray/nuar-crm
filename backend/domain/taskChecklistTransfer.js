const object = (value) => value && typeof value === 'object' && !Array.isArray(value) ? value : {};

const checklistTransferError = (message, status = 400) => Object.assign(new Error(message), {status});

const readChecklistDate = (value) => {
  const date = String(value ?? '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return '';
  const instant = new Date(`${date}T00:00:00.000Z`);
  return Number.isNaN(instant.getTime()) || instant.toISOString().slice(0, 10) !== date ? '' : date;
};

const hasRequiredResults = (payload, results) => {
  const fields = Array.isArray(payload.resultFields) ? payload.resultFields : [];
  return fields.every((field, index) => {
    if (field?.required !== true || !String(field.label ?? 'Результат').trim()) return true;
    return Boolean(String(results[field.id ?? `result-${index}`] ?? '').trim());
  });
};

const planChecklistTransfer = (task, {sourceDate, targetDate, itemId, now}) => {
  const raw = object(task.payload);
  const nested = object(raw.payload);
  const payload = {...raw, ...nested};
  const dueDate = task.dueDate instanceof Date ? task.dueDate.toISOString() : task.dueDate;
  const taskDate = String(payload.dueDate ?? dueDate ?? '').trim().slice(0, 10);
  const isRepeating = payload.repeat?.enabled === true || payload.taskKind === 'daily';
  const date = sourceDate || (!isRepeating ? taskDate : '');
  if (isRepeating && !date) throw checklistTransferError('Укажите дату повторения задачи');
  if (!isRepeating && sourceDate && taskDate !== date) {
    throw checklistTransferError('Задача уже перенесена на другую дату. Обновите план.', 409);
  }

  const occurrences = object(payload.occurrences);
  const occurrence = object(occurrences[date]);
  const status = occurrence.status ?? task.status;
  if (status === 'cancelled' || payload.templateArchived === true) {
    throw checklistTransferError('Задача на эту дату недоступна. Обновите план.', 409);
  }

  const useOccurrence = isRepeating || Boolean(Object.keys(occurrence).length);
  const source = useOccurrence ? occurrence : payload;
  const checklist = Array.isArray(source.checklist)
    ? source.checklist
    : Array.isArray(payload.checklist) ? payload.checklist : [];
  const indexed = checklist.map((item, index) => ({
    ...object(item),
    id: item?.id ?? `item-${index}`,
  }));
  const index = indexed.findIndex((item) => String(item.id) === itemId && String(item.text ?? '').trim());
  if (index < 0) throw checklistTransferError('Пункт уже перенесён или удалён. Обновите план.', 409);

  const item = indexed[index];
  if (item.done === true) throw checklistTransferError('Выполненный пункт нельзя перенести', 409);
  const remaining = indexed.filter((entry, pos) => pos !== index);
  const visible = remaining.filter((entry) => String(entry.text ?? '').trim());
  const canComplete = status !== 'completed' && visible.length > 0 &&
    visible.every((entry) => entry.done === true) && hasRequiredResults(payload, object(source.results));
  const history = Array.isArray(source.transferredItems) ? source.transferredItems : [];
  const patch = {
    checklist: remaining,
    transferredItems: [...history, {id: item.id, text: item.text, targetDate, sourceDate: date, transferredAt: now}],
  };
  const payloadPatch = useOccurrence
    ? {occurrences: {...occurrences, [date]: {...occurrence, ...patch,
      ...(canComplete ? {status: 'completed', completedAt: now} : {}),
    }}}
    : patch;

  return {
    date,
    item,
    payload,
    update: {
      payload: Object.keys(nested).length
        ? {...raw, payload: {...nested, ...payloadPatch}}
        : {...raw, ...payloadPatch},
      ...(!useOccurrence && canComplete ? {status: 'completed', completed: true} : {}),
    },
  };
};

module.exports = {planChecklistTransfer, readChecklistDate};
