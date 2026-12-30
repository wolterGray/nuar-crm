import {formatAppDate, INPUT_DATE_FORMAT, isSameAppDay} from "./dateUtils.js";
import {getEntryMasters} from "./parallelVisits.js";
import {getCalendarOccupiedInterval, isCalendarOccupyingEntry} from "./calendarOccupancy.js";

const PROBLEM_STATUSES = new Set(["scheduled", "confirmed", "completed"]);
const CANCELLED_STATUSES = new Set(["cancelled", "no_show"]);

const toClockTime = (minutes) =>
  `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(
    minutes % 60,
  ).padStart(2, "0")}`;

const normalizeText = (value) => String(value ?? "").trim().toLowerCase();

const findClient = (entry, clients = []) => {
  if (entry.clientId) {
    const byId = clients.find((client) => String(client.id) === String(entry.clientId));

    if (byId) {
      return byId;
    }
  }

  const name = normalizeText(entry.client);

  return clients.find((client) => normalizeText(client.name) === name) ?? null;
};

const buildIssue = ({action = "calendar", entry, id, message, priority, title, type}) => ({
  action,
  date: entry?.date ?? "",
  entryId: entry?.id ?? "",
  id,
  message,
  priority,
  title,
  type,
});

const groupByDateAndMaster = (entries) => {
  const groups = new Map();
  entries.forEach((entry) => {
    const date = formatAppDate(entry.date, INPUT_DATE_FORMAT);
    if (!date) return;
    getEntryMasters(entry).forEach((master) => {
      const key = `${date}::${master}`;
      if (!groups.has(key)) groups.set(key, {master, entries: []});
      groups.get(key).entries.push(entry);
    });
  });
  return Array.from(groups.values());
};

export const buildScheduleQualityReport = ({
  calendarEntries = [],
  clientProfiles = [],
  date,
  minGapMinutes = 10,
} = {}) => {
  const dayEntries = calendarEntries.filter((entry) => !date || isSameAppDay(entry?.date, date));
  const scopedEntries = dayEntries.filter((entry) => entry?.kind === "visit");
  const activeEntries = dayEntries
    .filter((entry) => isCalendarOccupyingEntry(entry) && (
      entry.kind !== "visit" || PROBLEM_STATUSES.has(String(entry.status ?? "scheduled"))
    ))
    .flatMap((entry) => {
      const interval = getCalendarOccupiedInterval(entry);
      return interval ? [{...entry, startMinutes: interval.start, endMinutes: interval.end}] : [];
    });
  const issues = [];
  const conflicts = new Map();
  const addConflict = (kind, entry, next, master) => {
    const id = `${kind}-${entry.id}-${next.id}`;
    if (!conflicts.has(id)) conflicts.set(id, {kind, entry, next, masters: new Set()});
    conflicts.get(id).masters.add(master);
  };

  groupByDateAndMaster(activeEntries).forEach(({master, entries}) => {
    const sorted = [...entries].sort((left, right) => left.startMinutes - right.startMinutes);
    let previousEnd = 0;
    sorted.forEach((entry, index) => {
      // A long visit can overlap more than the immediately following entry.
      for (let offset = index + 1; offset < sorted.length; offset += 1) {
        const next = sorted[offset];
        if (next.startMinutes >= entry.endMinutes) break;
        if (entry.kind === "visit" || next.kind === "visit") addConflict("overlap", entry, next, master);
      }
      const next = sorted[index + 1];
      if (next && entry.kind === "visit" && next.kind === "visit" &&
          next.startMinutes >= entry.endMinutes && previousEnd <= entry.endMinutes &&
          next.startMinutes - entry.endMinutes < minGapMinutes) {
        addConflict("gap", entry, next, master);
      }
      previousEnd = Math.max(previousEnd, entry.endMinutes);
    });
  });
  conflicts.forEach(({kind, entry, next, masters}, id) => {
    const masterLabel = [...masters].join(" / ");
    const overlap = kind === "overlap";
    const blocking = entry.kind !== "visit" || next.kind !== "visit";
    const visit = entry.kind === "visit" ? entry : next;
    issues.push(buildIssue({
      entry: visit,
      id,
      message: overlap
        ? `${masterLabel} · ${entry.time}-${toClockTime(entry.endMinutes)} пересекается с ${next.time}`
        : `${masterLabel} · между ${toClockTime(entry.endMinutes)} и ${next.time} меньше ${minGapMinutes} мин`,
      priority: overlap ? "critical" : "action",
      title: overlap ? (blocking ? "Визит пересекается с резервом" : "Пересечение визитов") : "Короткий промежуток между визитами",
      type: "calendar",
    }));
  });

  scopedEntries.forEach((entry) => {
    const status = String(entry.status ?? "scheduled");
    const client = findClient(entry, clientProfiles);

    if (!String(entry.client ?? "").trim()) {
      issues.push(
        buildIssue({
          entry,
          id: `missing-client-${entry.id}`,
          message: `${entry.time} · ${entry.service || "Визит"}`,
          priority: "critical",
          title: "Запись без клиента",
          type: "calendar",
        }),
      );
    } else if (!String(client?.phone ?? entry.clientPhone ?? "").trim()) {
      issues.push(
        buildIssue({
          action: "clients",
          entry,
          id: `missing-phone-${entry.id}`,
          message: `${entry.client} · ${entry.time}`,
          priority: "action",
          title: "У клиента нет телефона",
          type: "client",
        }),
      );
    }

    if (status === "completed") {
      if (!(Number(entry.amount) > 0)) {
        issues.push(
          buildIssue({
            entry,
            id: `missing-amount-${entry.id}`,
            message: `${entry.client || "Клиент"} · ${entry.time}`,
            priority: "critical",
            title: "Завершённый визит без суммы",
            type: "finance",
          }),
        );
      }

      if (!String(entry.payment ?? "").trim() || entry.payment === "Не указано") {
        issues.push(
          buildIssue({
            entry,
            id: `missing-payment-${entry.id}`,
            message: `${entry.client || "Клиент"} · ${entry.time}`,
            priority: "action",
            title: "Не указан способ оплаты",
            type: "finance",
          }),
        );
      }
    }

    if (CANCELLED_STATUSES.has(status) && !String(entry.note ?? "").trim()) {
      issues.push(
        buildIssue({
          entry,
          id: `missing-cancel-reason-${entry.id}`,
          message: `${entry.client || "Клиент"} · ${entry.time}`,
          priority: "info",
          title: status === "no_show" ? "Неявка без комментария" : "Отмена без причины",
          type: "calendar",
        }),
      );
    }
  });

  const priorityOrder = {critical: 0, action: 1, info: 2};
  const sortedIssues = issues.sort(
    (left, right) =>
      (priorityOrder[left.priority] ?? 2) - (priorityOrder[right.priority] ?? 2),
  );

  return {
    criticalCount: sortedIssues.filter((issue) => issue.priority === "critical").length,
    issues: sortedIssues,
    ok: sortedIssues.length === 0,
    warningCount: sortedIssues.filter((issue) => issue.priority === "action").length,
  };
};
