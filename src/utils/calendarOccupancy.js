// Match the calendar’s occupied entries without treating cancelled visits as busy time.
export const isCalendarOccupyingEntry = (entry) => {
  const kind = String(entry?.kind ?? "");
  const status = String(entry?.status ?? "").trim().toLowerCase();
  return ["visit", "reserved", "task"].includes(kind) &&
    !["cancelled", "canceled", "no_show"].includes(status);
};

const readClockMinutes = (value) => {
  const match = String(value ?? "").match(/^(\d{1,2}):(\d{2})(?::\d{2})?$/);
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (minutes > 59 || hours > 24 || (hours === 24 && minutes !== 0)) return null;
  return hours * 60 + minutes;
};

export const getCalendarOccupiedInterval = (entry, fallbackMinutes = 0) => {
  const start = readClockMinutes(entry?.time);
  if (start === null || start >= 1440) return null;
  const duration = Number(entry?.duration);
  const explicitEnd = readClockMinutes(entry?.endTime);
  const end = entry?.kind === "reserved" && explicitEnd !== null && explicitEnd > start
    ? explicitEnd
    : Number.isFinite(duration) && duration > 0
      ? start + duration
      : explicitEnd !== null && explicitEnd > start
        ? explicitEnd
        : start + fallbackMinutes;
  return Number.isFinite(end) && end > start ? {start, end} : null;
};
