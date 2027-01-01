import {getEmployeeShiftForDate, getEmployeeUnavailableReason} from "./employeeAvailability.js";
import {getEntryMasters} from "./parallelVisits.js";
import {getCalendarOccupiedInterval,isCalendarOccupyingEntry} from "./calendarOccupancy.js";

const toCalendarMinutes = (time) => {
  const [hours, minutes] = String(time ?? "00:00").split(":").map(Number);

  return hours * 60 + minutes;
};

export const getCalendarConflicts = (entry, calendarEntries, ignoredId = null) => {
  const interval = getCalendarOccupiedInterval(entry,60);
  if (!interval || !isCalendarOccupyingEntry({...entry,kind:entry.kind??"visit"})) return [];
  const masters = getEntryMasters(entry).map(name=>name.trim().toLocaleLowerCase("pl"));
  return calendarEntries.filter(item => {
    if (String(item.id)===String(ignoredId) || item.status==="completed" ||
        !isCalendarOccupyingEntry({...item,kind:item.kind??"visit"})) return false;
    const occupied = getCalendarOccupiedInterval(item,60);
    return occupied && item.date===entry.date &&
      getEntryMasters(item).some(name=>masters.includes(name.trim().toLocaleLowerCase("pl"))) &&
      interval.start<occupied.end && occupied.start<interval.end;
  });
};

export const getCalendarShiftWarning = (
  entry,
  {appSettings, employees},
) => {
  const entryMasters = getEntryMasters(entry);
  const warnings = entryMasters
    .map((master) => {
      const employee = employees.find((item) => item.name === master);

      if (!employee) {
        return "";
      }

      const unavailableReason = getEmployeeUnavailableReason(employee, entry.date);
      if (unavailableReason) {
        return unavailableReason;
      }

      const interval = getCalendarOccupiedInterval(entry,60);
      if (!interval) return "";
      const {start:entryStart,end:entryEnd} = interval;
      const shift = getEmployeeShiftForDate(employee, entry.date, {
        end: appSettings.workdayEnd,
        start: appSettings.workdayStart,
      });
      const shiftStart = toCalendarMinutes(shift.start);
      const shiftEnd = toCalendarMinutes(shift.end);

      return entryStart < shiftStart || entryEnd > shiftEnd
        ? `Запись выходит за смену ${employee.name}: ${shift.start}–${shift.end}.`
        : "";
    })
    .filter(Boolean);

  return warnings[0] ?? "";
};
