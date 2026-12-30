import {getEmployeeShiftForDate, isEmployeeAvailableOnDate} from "./employeeAvailability.js";
import {isSameAppDay} from "./dateUtils.js";
import {isEntryForMaster} from "./parallelVisits.js";
import {getCalendarOccupiedInterval, isCalendarOccupyingEntry} from "./calendarOccupancy.js";

const toMinutes = (time) => {
  const [hours, minutes] = String(time ?? "00:00").split(":").map(Number);

  return hours * 60 + minutes;
};

const toClockTime = (minutes) =>
  `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(
    minutes % 60,
  ).padStart(2, "0")}`;

const mergeIntervals = (intervals) => {
  if (intervals.length === 0) {
    return [];
  }

  const sorted = [...intervals].sort((left, right) => left.start - right.start);
  const merged = [sorted[0]];

  for (let index = 1; index < sorted.length; index += 1) {
    const current = sorted[index];
    const last = merged.at(-1);

    if (current.start <= last.end) {
      last.end = Math.max(last.end, current.end);
    } else {
      merged.push({...current});
    }
  }

  return merged;
};

export const buildTodayFreeSlots = ({
  appSettings = {},
  calendarEntries = [],
  employees = [],
  minSlotMinutes = 30,
  now = new Date(),
  today,
}) => {
  const currentMinutes = now.getHours() * 60 + now.getMinutes();
  const slotMinutes = Math.max(
    minSlotMinutes,
    Number(appSettings.calendarSlotMinutes) || 15,
  );
  const gridMinutes = Math.max(5, Number(appSettings.calendarSlotMinutes) || 15);
  const freeSlots = [];

  employees.forEach((employee) => {
    if (
      employee?.archived ||
      employee?.isArchived ||
      employee?.status === "archived" ||
      employee?.active === false ||
      !isEmployeeAvailableOnDate(employee, today)
    ) {
      return;
    }
    const master = employee.name;
    const shift = getEmployeeShiftForDate(employee, today, {
      end: appSettings.workdayEnd || "22:00",
      start: appSettings.workdayStart || "08:00",
    });
    const shiftStart = toMinutes(shift.start);
    const shiftEnd = toMinutes(shift.end);
    // Начало окна, вычисленное по текущему времени, округляем вверх до сетки календаря,
    // чтобы не предлагать «11:57», а сразу ближайшее реальное время записи.
    const windowStart =
      currentMinutes > shiftStart
        ? Math.ceil(currentMinutes / gridMinutes) * gridMinutes
        : shiftStart;
    const windowEnd = shiftEnd;

    if (windowStart >= windowEnd) {
      return;
    }

    const occupied = calendarEntries
      .filter(
        (entry) =>
          isCalendarOccupyingEntry(entry) &&
          isSameAppDay(entry.date, today) &&
          isEntryForMaster(entry, master),
      )
      .map((entry) => getCalendarOccupiedInterval(entry, slotMinutes))
      .filter(Boolean)
      .map(({start, end}) => ({start: Math.max(start, windowStart), end: Math.min(end, windowEnd)}))
      .filter(({start, end}) => end > start);

    const merged = mergeIntervals(occupied);
    let cursor = windowStart;

    merged.forEach((interval) => {
      if (interval.start > cursor) {
        const durationMinutes = interval.start - cursor;

        if (durationMinutes >= slotMinutes) {
          freeSlots.push({
            durationMinutes,
            endTime: toClockTime(interval.start),
            master,
            startTime: toClockTime(cursor),
          });
        }
      }

      cursor = Math.max(cursor, interval.end);
    });

    if (windowEnd - cursor >= slotMinutes) {
      freeSlots.push({
        durationMinutes: windowEnd - cursor,
        endTime: toClockTime(windowEnd),
        master,
        startTime: toClockTime(cursor),
      });
    }
  });

  return freeSlots.sort((left, right) => {
    const masterDiff = String(left.master).localeCompare(String(right.master), "ru");

    if (masterDiff !== 0) {
      return masterDiff;
    }

    return toMinutes(left.startTime) - toMinutes(right.startTime);
  });
};
