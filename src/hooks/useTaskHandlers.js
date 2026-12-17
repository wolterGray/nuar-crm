import {useCallback} from "react";
import {
  createTask,
  deleteTask,
  deleteTaskTemplates as deleteTaskTemplatesRequest,
  renameTaskArea as renameTaskAreaRequest,
  syncAcquisitionPlan,
  transferChecklistItem,
  undoTaskMove as undoTaskMoveRequest,
  updateTask,
} from "../api/tasks.js";
import {patchNote} from "../api/notes.js";
import {
  buildMovedTask,
  createTaskOccurrence,
  getChecklistProgress,
  getMissingTaskResults,
  getTaskAreaId,
  getTaskDueDate,
  getTaskPayload,
  getTaskPriorityLabel,
  getTaskResultFields,
  getWarsawTodayInput,
  isTaskCompleted,
  isTaskRepeating,
  normalizeInputDate,
  patchOccurrence,
} from "../utils/operationsPlanner.js";
import {reorderWorkTasksByDrop} from "../utils/taskSort.js";

const parseJsonField = (value, fallback) => {
  try {
    return value ? JSON.parse(String(value)) : fallback;
  } catch {
    return fallback;
  }
};

const normalizeChecklist = (items) =>
  (Array.isArray(items) ? items : [])
    .map((item, index) => ({
      done: item?.done === true,
      id: String(item?.id ?? `item-${index}`),
      text: String(item?.text ?? "").trim(),
    }))
    .filter((item) => item.text);

const getEmployeeName = (employees, id) =>
  employees.find((employee) => String(employee.id) === String(id))?.name ?? "";

const getTaskStorageId = (task) => task?.baseId ?? task?.id;

const applyTaskUpdates = (tasks, updates) => {
  const updatesById = new Map(updates.map((task) => [String(task.id), task]));
  return tasks.map((task) => {
    const updated = updatesById.get(String(task.id));
    if (!updated || Date.parse(task.updatedAt) > Date.parse(updated.updatedAt)) return task;
    return updated;
  });
};

const applyTaskSave = (tasks, saved, demotedTasks = []) => {
  const next = applyTaskUpdates(tasks, [...demotedTasks, saved]);
  return tasks.some((task) => String(task.id) === String(saved.id)) ? next : [saved, ...next];
};

export function useTaskHandlers({
  employees = [],
  editingTask,
  pushNotification,
  requestEntityDelete,
  setEditingTask,
  setTaskModalOpen,
  setTasks,
  tasks = [],
}) {
  const openCreateTask = useCallback((typeOrDefaults = "task") => {
    const defaults =
      typeOrDefaults &&
      typeof typeOrDefaults === "object" &&
      typeof typeOrDefaults.preventDefault !== "function"
        ? typeOrDefaults
        : {};
    const nextType = typeOrDefaults === "note" || defaults.type === "note" ? "note" : "task";
    const dueDate = defaults.dueDate || getWarsawTodayInput();
    const taskKind = defaults.taskKind === "development" ? "development" : "daily";

    setEditingTask(
      nextType === "note"
        ? {type: "note"}
        : {
            dueDate,
            payload: {
              areaId: defaults.areaId ?? "general",
              areaLabel: defaults.areaLabel ?? "",
              dueDate,
              repeat: {
                enabled: taskKind === "daily",
                frequency: "daily",
                startDate: dueDate,
                weekdays: [],
              },
              taskKind,
            },
            type: "task",
          },
    );
    setTaskModalOpen(true);
  }, [setEditingTask, setTaskModalOpen]);

  const openEditTask = useCallback(
    (task) => {
      setEditingTask(task);
      setTaskModalOpen(true);
    },
    [setEditingTask, setTaskModalOpen],
  );

  const handleTaskSubmit = useCallback(
    async (event) => {
      event.preventDefault();
      const form = new FormData(event.currentTarget);
      const title = String(form.get("title") ?? "").trim();
      const type =
        form.get("type") === "note" || editingTask?.type === "note"
          ? "note"
          : "task";
      const storageTaskId = getTaskStorageId(editingTask);
      const isEditingExisting = Boolean(storageTaskId);

      if (!title) {
        return;
      }

      let savedTask;
      let demotedTasks;
      const task = {
        ...(storageTaskId
          ? {id: storageTaskId, updatedAt: editingTask.baseUpdatedAt ?? editingTask.updatedAt}
          : {}),
        type,
        title,
        dueDate: "",
        priority: form.get("priority") || "Средний",
        note: String(form.get("note") ?? "").trim(),
        status: editingTask?.status ?? "active",
        createdAt: editingTask?.createdAt ?? new Date().toISOString(),
      };
      if (type !== "note") {
        const dueDate = String(form.get("dueDate") ?? "").trim();
        const hasTime = form.get("hasTime") === "on";
        const dueTime = hasTime ? String(form.get("dueTime") ?? "").trim() : "";
        const estimateMinutes = Math.max(0, Number(form.get("estimateMinutes")) || 0);
        const priorityId = String(form.get("priorityId") ?? "medium");
        const assigneeId = String(form.get("assigneeId") ?? "").trim();
        const checklist = normalizeChecklist(parseJsonField(form.get("checklistJson"), []));
        const resultFields = parseJsonField(form.get("resultFieldsJson"), getTaskResultFields(editingTask));
        const occurrenceResults = parseJsonField(form.get("occurrenceResultsJson"), editingTask?.occurrenceResults ?? {});
        const occurrenceComment = String(form.get("occurrenceComment") ?? editingTask?.occurrenceComment ?? "").trim();
        const repeat = parseJsonField(form.get("repeatJson"), {enabled: false});
        const repeatEnabled = form.get("repeatEnabled") === "on";
        const repeatFrequency = String(repeat.frequency ?? "daily");
        const repeatStartDate = String(form.get("repeatStartDate") ?? repeat.startDate ?? dueDate).trim();
        const repeatWeekdays = Array.isArray(repeat.weekdays) ? repeat.weekdays.map(Number) : [];

        if (repeatEnabled && !repeatStartDate) {
          pushNotification({
            title: "Повторение не сохранено",
            message: "Укажите дату начала серии.",
            tone: "urgent",
          });
          return;
        }
        if (repeatEnabled && !["daily", "monthly"].includes(repeatFrequency) && repeatWeekdays.length === 0) {
          pushNotification({
            title: "Повторение не сохранено",
            message: "Выберите хотя бы один день недели.",
            tone: "urgent",
          });
          return;
        }

        const areaId = String(form.get("areaId") ?? "general");
        const areaTask = tasks.find((task) => task.type !== "note" && getTaskAreaId(task) === areaId && getTaskPayload(task).areaLabel);
        const previousPayload = getTaskPayload(editingTask);
        const areaLabel = (getTaskAreaId(editingTask) === areaId ? previousPayload.areaLabel : "") ||
          getTaskPayload(areaTask).areaLabel || "";
        const payload = {
          ...previousPayload,
          areaId,
          areaLabel,
          assigneeId,
          assigneeName: getEmployeeName(employees, assigneeId),
          checklist,
          colorId: String(form.get("colorId") ?? getTaskPayload(editingTask).colorId ?? "auto"),
          dueDate,
          dueTime,
          estimateMinutes,
          isMain: form.get("isMain") === "on",
          instructions: String(form.get("instructions") ?? getTaskPayload(editingTask).instructions ?? "").trim(),
          mainDate: dueDate,
          outcome: String(form.get("outcome") ?? "").trim(),
          priorityId,
          repeat: {
            ...repeat,
            enabled: repeatEnabled,
            endDate: String(form.get("repeatEndDate") ?? repeat.endDate ?? "").trim(),
            frequency: repeatFrequency,
            intervalWeeks: Math.max(1, Number(form.get("repeatIntervalWeeks") ?? repeat.intervalWeeks) || 1),
            startDate: repeatStartDate,
            weekdays: repeatWeekdays,
          },
          resultFields,
          taskKind: String(form.get("taskKind") ?? "daily"),
        };

        task.description = task.note;
        task.dueDate = dueDate;
        task.priority = getTaskPriorityLabel({priority: priorityId, payload});
        task.status = String(form.get("status") ?? editingTask?.status ?? "active");
        task.completed = task.status === "completed";
        task.payload = payload;

        if (editingTask?.isVirtualOccurrence && form.get("applyScope") !== "future") {
          const date = String(form.get("occurrenceDate") ?? editingTask.occurrenceDate ?? "").trim();
          const targetDate = dueDate || date;
          const baseId = Number(form.get("baseId") || editingTask.baseId);
          try {
            const occurrenceTask = targetDate !== date ? buildMovedTask(editingTask, targetDate) : editingTask;
            let nextTask = patchOccurrence(occurrenceTask, targetDate, {
              checklist,
              dueTime,
              estimateMinutes,
              isMain: payload.isMain,
              note: task.note,
              results: occurrenceResults,
              comment: occurrenceComment,
              status: task.status,
              title,
            });
            const nextPayload = getTaskPayload(nextTask);
            if (!isTaskRepeating(editingTask)) {
              nextTask = {...nextTask, payload: {...nextPayload, areaId, areaLabel}};
            }
            if (!payload.isMain && normalizeInputDate(nextPayload.mainDate ?? nextPayload.dueDate ?? nextTask.dueDate) === date) {
              nextTask = {...nextTask, payload: {...nextTask.payload, isMain: false}};
            }
            const response = await updateTask(baseId, {...nextTask, id: baseId});
            savedTask = response?.data ?? {...nextTask, id: baseId};
            demotedTasks = response?.demotedTasks;
          } catch (error) {
            pushNotification({
              title: "Задача не сохранена",
              message: error?.message || "Backend не принял изменения",
              persist: false,
            });
            return;
          }

          setTasks((current) => applyTaskSave(current, savedTask, demotedTasks));
          setTaskModalOpen(false);
          setEditingTask(null);
          pushNotification({title: "Задача сохранена", message: savedTask.title});
          return;
        }
      }
      try {
        const response = isEditingExisting
          ? await updateTask(storageTaskId, task)
          : await createTask(task);
        savedTask = response?.data ?? task;
        demotedTasks = response?.demotedTasks;
      } catch (error) {
        pushNotification({
          title: type === "note" ? "Заметка не сохранена" : "Задача не сохранена",
          message: error?.message || "Backend не принял изменения",
          persist: false,
        });
        return;
      }

      setTasks((current) => applyTaskSave(current, savedTask, demotedTasks));
      setTaskModalOpen(false);
      setEditingTask(null);
      pushNotification({
        title: type === "note" ? "Заметка сохранена" : "Задача сохранена",
        message: savedTask.title,
      });
    },
    [
      employees,
      editingTask,
      pushNotification,
      setEditingTask,
      setTaskModalOpen,
      setTasks,
      tasks,
    ],
  );

  const addQuickNote = useCallback(
    async ({
      title = "Новая страница",
      category = "Процессы",
      note: noteContent = "",
      payload = {},
    } = {}) => {
      const cleanTitle = String(title ?? "").trim() || "Новая страница";
      const note = {
        type: "note",
        title: cleanTitle,
        dueDate: "",
        priority: category || "Процессы",
        note: String(noteContent ?? ""),
        description: String(noteContent ?? ""),
        status: "active",
        createdAt: new Date().toISOString(),
        payload: {
          icon: payload?.icon || "📄",
          isPinned: Boolean(payload?.isPinned),
          lastEditedAt: new Date().toISOString(),
          ...(payload && typeof payload === "object" ? payload : {}),
        },
      };
      let savedNote;

      try {
        const response = await createTask(note);
        savedNote = response?.data ?? note;
      } catch (error) {
        pushNotification({
          title: "Заметка не добавлена",
          message: error?.message || "Backend не принял заметку",
          persist: false,
        });
        return null;
      }

      setTasks((current) => [savedNote, ...current]);
      pushNotification({title: "Заметка создана", message: savedNote.title});
      return savedNote;
    },
    [pushNotification, setTasks],
  );

  const updateNote = useCallback(
    async (id, updates = {}) => {
      if (!id) return null;
      let savedNote;
      const optimisticUpdates = {...updates};
      delete optimisticUpdates.expectedVersion;

      setTasks((current) =>
        current.map((item) => {
          if (String(item.id) !== String(id)) return item;
          const currentPayload = item.payload && typeof item.payload === "object" ? item.payload : {};
          const updatesPayload = optimisticUpdates.payload && typeof optimisticUpdates.payload === "object" ? optimisticUpdates.payload : {};
          return {
            ...item,
            ...optimisticUpdates,
            payload: {
              ...currentPayload,
              ...updatesPayload,
              lastEditedAt: new Date().toISOString(),
            },
          };
        }),
      );

      try {
        savedNote = await patchNote(id, updates);
        setTasks((current) =>
          current.map((item) => (String(item.id) === String(id) ? savedNote : item)),
        );
        return savedNote;
      } catch (error) {
        pushNotification({
          title: "Заметка не сохранена",
          message: error?.message || "Backend не принял изменения",
          persist: false,
        });
        throw error;
      }
    },
    [pushNotification, setTasks],
  );

  const completeTask = useCallback(
    async (task) => {
      const isCompleted = isTaskCompleted(task);
      const [missingResult] = getMissingTaskResults(task);
      if (!isCompleted && missingResult) {
        pushNotification({
          title: "Заполните результат",
          message: `Обязательное поле: ${missingResult.label}`,
          persist: false,
        });
        return;
      }

      const checklist = getChecklistProgress(task);
      if (!isCompleted && checklist.done < checklist.total) {
        if (!window.confirm("В чек-листе есть незакрытые пункты. Завершить задачу?")) return;
      }

      const status = isCompleted ? "active" : "completed";
      const date = getTaskDueDate(task);
      const occurrence = task.isVirtualOccurrence ? task : date ? createTaskOccurrence(task, date) : null;
      const nextTask = occurrence
        ? patchOccurrence(occurrence, date, {completedAt: isCompleted ? "" : new Date().toISOString(), status})
        : {...task, completed: !isCompleted, status};
      try {
        const response = await updateTask(getTaskStorageId(task), nextTask);
        setTasks((current) => applyTaskSave(current, response?.data ?? nextTask, response?.demotedTasks));
      } catch (error) {
        pushNotification({
          title: "Задача не обновлена",
          message: error?.message || "Backend не принял статус",
          persist: false,
        });
        return;
      }

      pushNotification({
        title: isCompleted ? "Задача возвращена" : "Задача выполнена",
        message: task.title,
      });
    },
    [pushNotification, setTasks],
  );

  const saveTaskOccurrence = useCallback(
    async (task, patch) => {
      const date = normalizeInputDate(task?.occurrenceDate ?? getTaskDueDate(task));
      if (!date) return false;
      const nextTask = patchOccurrence(task, date, {...patch, updatedAt: new Date().toISOString()});
      const storageTaskId = getTaskStorageId(task);
      try {
        const response = await updateTask(storageTaskId, nextTask);
        const savedTask = response?.data ?? nextTask;
        setTasks((current) => applyTaskSave(current, savedTask, response?.demotedTasks));
        pushNotification({title: "Результат сохранён", message: task.title});
        return savedTask;
      } catch (error) {
        pushNotification({title: "Результат не сохранён", message: error?.message || "Backend не принял данные", persist: false});
        return false;
      }
    },
    [pushNotification, setTasks],
  );

  const setTaskTemplateArchived = useCallback(
    async (task, archived) => {
      const storageTaskId = getTaskStorageId(task);
      if (!storageTaskId) return false;
      const nextTask = {
        ...task,
        payload: {
          ...getTaskPayload(task),
          templateArchived: archived === true,
        },
      };
      try {
        const response = await updateTask(storageTaskId, nextTask);
        const savedTask = response?.data ?? nextTask;
        setTasks((current) => applyTaskSave(current, savedTask, response?.demotedTasks));
        pushNotification({
          title: archived ? "Шаблон перенесён в архив" : "Шаблон активирован",
          message: task.title,
        });
        return true;
      } catch (error) {
        pushNotification({
          title: "Шаблон не обновлён",
          message: error?.message || "Backend не принял данные",
          persist: false,
        });
        return false;
      }
    },
    [pushNotification, setTasks],
  );

  const moveTaskTemplateToArea = useCallback(async (task, areaId) => {
    const storageTaskId = getTaskStorageId(task);
    if (!storageTaskId) return false;
    const nextTask = {...task, payload: {...getTaskPayload(task), areaId, areaLabel: ""}, updatedAt: new Date().toISOString()};
    try {
      const response = await updateTask(storageTaskId, nextTask);
      const savedTask = response?.data ?? nextTask;
      setTasks((current) => current.map((item) => String(item.id) === String(storageTaskId) ? savedTask : item));
      pushNotification({title: "Направление изменено", message: task.title});
      return true;
    } catch (error) {
      pushNotification({title: "Шаблон не перемещён", message: error?.message || "Backend не принял данные", persist: false});
      return false;
    }
  }, [pushNotification, setTasks]);

  const renameTaskArea = useCallback(async (areaId, areaLabel) => {
    const affected = tasks.filter((task) => task.type !== "note" && getTaskAreaId(task) === areaId);
    if (!affected.length) return false;
    try {
      const expectedVersions = affected.map(({id, updatedAt}) => ({id, updatedAt}));
      const {data: saved} = await renameTaskAreaRequest(areaId, areaLabel, expectedVersions);
      setTasks((current) => applyTaskUpdates(current, saved));
      pushNotification({title: "Направление переименовано", message: areaLabel});
      return true;
    } catch (error) {
      pushNotification({title: "Название не сохранено", message: error?.message || "Backend не принял данные", persist: false});
      return false;
    }
  }, [pushNotification, setTasks, tasks]);

  const initializeAcquisitionPlan = useCallback(async () => {
    try {
      const {data: {tasks: saved, changed}} = await syncAcquisitionPlan();
      setTasks((current) => {
        const ids = new Set(current.map((task) => String(task.id)));
        return [...saved.filter((task) => !ids.has(String(task.id))), ...applyTaskUpdates(current, saved)];
      });
      if (changed) {
        pushNotification({title: "Рабочий план обновлён", message: "Шаблоны и история задач сохранены"});
      }
    } catch (error) {
      pushNotification({title: "План не обновлён", message: error?.message || "Backend не принял задачи", persist: false});
    }
  }, [pushNotification, setTasks]);

  const reorderTasks = useCallback(
    (draggedTaskId, targetTaskId) => {
      setTasks((current) => {
        const notes = current.filter((item) => item.type === "note");
        const work = current.filter((item) => item.type !== "note");
        const reordered = reorderWorkTasksByDrop(
          work,
          draggedTaskId,
          targetTaskId,
        );

        if (reordered === work) {
          return current;
        }

        const nextTasks = [
          ...reordered.map((task, index) => ({...task, sortOrder: index})),
          ...notes,
        ];
        Promise.all(
          nextTasks
            .filter((task) => task.type !== "note")
            .map((task) => updateTask(task.id, task)),
        ).catch((error) => {
          pushNotification({
            title: "Порядок задач не сохранён",
            message: error?.message || "Backend не принял порядок",
            persist: false,
          });
        });

        return nextTasks;
      });
    },
    [pushNotification, setTasks],
  );

  const requestDeleteTask = useCallback(
    (task) => {
      requestEntityDelete("task", task);
    },
    [requestEntityDelete],
  );

  const performDeleteTask = useCallback(
    async (task) => {
      if (task?.isVirtualOccurrence) {
        const nextTask = patchOccurrence(task, task.occurrenceDate, {status: "cancelled"});
        let savedTask;
        try {
          const response = await updateTask(task.baseId, nextTask);
          savedTask = response?.data ?? nextTask;
        } catch (error) {
          pushNotification({
            title: "Задача не удалена",
            message: error?.message || "Backend не удалил повторение",
            persist: false,
          });
          return;
        }

        setTasks((current) =>
          current.map((item) =>
            String(item.id) === String(task.baseId) ? savedTask : item,
          ),
        );
        pushNotification({title: "Повторение удалено", message: task.title});
        return;
      }

      try {
        await deleteTask(task.id, task.updatedAt);
      } catch (error) {
        pushNotification({
          title: task.type === "note" ? "Заметка не удалена" : "Задача не удалена",
          message: error?.message || "Backend не удалил запись",
          persist: false,
        });
        return;
      }

      setTasks((current) => current.filter((item) => item.id !== task.id));
      pushNotification({
        title: task.type === "note" ? "Заметка удалена" : "Задача удалена",
        message: task.title,
      });
    },
    [pushNotification, setTasks],
  );

  const deleteTaskTemplates = useCallback(
    async (templates) => {
      const expectedVersions = templates.map(({id, updatedAt}) => ({id, updatedAt}));
      try {
        const {data} = await deleteTaskTemplatesRequest(expectedVersions);
        const deletedIds = new Set(data.map(String));
        setTasks((current) => current.filter((task) => !deletedIds.has(String(task.id))));
        pushNotification({title: "Шаблоны удалены", message: `Удалено шаблонов: ${deletedIds.size}`});
        return true;
      } catch (error) {
        pushNotification({
          title: "Шаблоны не удалены",
          message: error?.message || "Backend не удалил шаблоны",
          persist: false,
        });
        return false;
      }
    },
    [pushNotification, setTasks],
  );

  const setMainTask = useCallback(
    async (task, date = getTaskDueDate(task)) => {
      if (!date) {
        pushNotification({
          title: "Главная задача не назначена",
          message: "У задачи должна быть дата.",
          persist: false,
        });
        return false;
      }

      const nextTask = task.isVirtualOccurrence
        ? patchOccurrence(task, date, {isMain: true})
        : {
            ...task,
            payload: {
              ...getTaskPayload(task),
              isMain: true,
              mainDate: date,
            },
          };
      const storageTaskId = getTaskStorageId(task);
      try {
        const response = await updateTask(storageTaskId, {...nextTask, mainTaskDate: date});
        setTasks((current) => applyTaskSave(current, response?.data ?? nextTask, response?.demotedTasks));
      } catch (error) {
        pushNotification({
          title: "Главная задача не сохранена",
          message: error?.message || "Backend не принял изменение",
          persist: false,
        });
        return false;
      }

      pushNotification({title: "Главная задача дня назначена", message: task.title});
    },
    [pushNotification, setTasks],
  );

  const moveTaskToDate = useCallback(
    async (task, nextDate) => {
      const date = normalizeInputDate(nextDate);
      if (!date) {
        pushNotification({
          title: "Задача не перенесена",
          message: "Укажите дату в формате YYYY-MM-DD.",
          persist: false,
        });
        return;
      }

      const storageTaskId = getTaskStorageId(task);
      try {
        const nextTask = buildMovedTask(task, date);
        const response = await updateTask(storageTaskId, {...nextTask, recordMove: true});
        setTasks((current) => applyTaskSave(current, response?.data ?? nextTask, response?.demotedTasks));
        pushNotification({title: "Задача перенесена", message: `${task.title} → ${date}`});
        return {id: storageTaskId, moveKey: response?.moveKey};
      } catch (error) {
        pushNotification({
          title: "Задача не перенесена",
          message: error?.message || "Backend не принял новую дату",
          persist: false,
        });
        return undefined;
      }
    },
    [pushNotification, setTasks],
  );

  const undoTaskMove = useCallback(async ({id, moveKey}) => {
    try {
      const {data: [savedTask, ...restoredTasks]} = await undoTaskMoveRequest(id, moveKey);
      setTasks((current) => applyTaskSave(current, savedTask, restoredTasks));
      pushNotification({title: "Перенос отменён"});
      return true;
    } catch (error) {
      pushNotification({
        title: "Перенос не отменён",
        message: error?.message || "Backend не восстановил дату",
        persist: false,
      });
      return false;
    }
  }, [pushNotification, setTasks]);

  const transferChecklistItemToDate = useCallback(
    async (task, item, targetDate) => {
      const date = normalizeInputDate(targetDate);
      if (!date) {
        pushNotification({
          title: "Пункт не перенесён",
          message: "Укажите дату в формате YYYY-MM-DD.",
          persist: false,
        });
        return false;
      }
      const sourceTaskId = getTaskStorageId(task);
      const sourceDate = task?.isVirtualOccurrence ? task?.occurrenceDate : getTaskDueDate(task);
      const checklistItemId = item?.id;

      try {
        const response = await transferChecklistItem({
          sourceTaskId,
          sourceDate,
          checklistItemId,
          sourceUpdatedAt: task?.baseUpdatedAt ?? task?.updatedAt,
          targetDate: date,
        });
        const sourceTask = response?.data?.sourceTask;
        const newTask = response?.data?.newTask;

        if (!sourceTask || !newTask) throw new Error("Сервер не вернул результат переноса");
        setTasks((current) => applyTaskSave(applyTaskSave(current, sourceTask), newTask));

        pushNotification({
          title: "Пункт перенесён в задачу",
          message: `«${item?.text}» → ${date}`,
        });
        return sourceTask;
      } catch (error) {
        pushNotification({
          title: "Пункт не перенесён",
          message: error?.message || "Backend не принял перенос",
          persist: false,
        });
        return false;
      }
    },
    [pushNotification, setTasks],
  );

  return {
    addQuickNote,
    completeTask,
    deleteTaskTemplates,
    handleTaskSubmit,
    initializeAcquisitionPlan,
    moveTaskTemplateToArea,
    openCreateTask,
    openEditTask,
    performDeleteTask,
    reorderTasks,
    requestDeleteTask,
    renameTaskArea,
    saveTaskOccurrence,
    setTaskTemplateArchived,
    moveTaskToDate,
    undoTaskMove,
    transferChecklistItemToDate,
    setMainTask,
    updateNote,
  };
}
