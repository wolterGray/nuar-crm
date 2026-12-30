import {formatAppDate, INPUT_DATE_FORMAT, normalizeCalendarEntryDate} from "./dateUtils.js";

export const getMinutesFromTime = (time) => {
  const [hours, minutes] = String(time ?? "00:00").split(":").map(Number);

  return (Number(hours) || 0) * 60 + (Number(minutes) || 0);
};

const getTodayFromNow = (now) => formatAppDate(now, INPUT_DATE_FORMAT);

export const isCalendarVisitPlanned = (entry, now = new Date()) => {
  if (["completed", "cancelled", "no_show"].includes(entry.status)) {
    return false;
  }

  const today = getTodayFromNow(now);
  const entryDate = entry.date || today;

  if (entryDate < today) {
    return false;
  }

  if (entryDate > today) {
    return true;
  }

  const endMinutes =
    getMinutesFromTime(entry.time) + (Number(entry.duration) || 0);
  const nowMinutes = now.getHours() * 60 + now.getMinutes();

  return endMinutes > nowMinutes;
};

export const isCalendarVisitCompleted = (entry, now = new Date()) => {
  if (
    entry.kind !== "visit" ||
    ["cancelled", "no_show"].includes(entry.status)
  ) {
    return false;
  }

  if (entry.status === "completed") {
    return true;
  }

  const today = getTodayFromNow(now);
  const entryDate = entry.date || today;

  if (entryDate < today) {
    return true;
  }

  if (entryDate > today) {
    return false;
  }

  const endMinutes =
    getMinutesFromTime(entry.time) + (Number(entry.duration) || 0);
  const nowMinutes = now.getHours() * 60 + now.getMinutes();

  return endMinutes <= nowMinutes;
};

export const canConfirmCalendarVisit = (entry, now = new Date()) =>
  Boolean(entry && entry.kind === "visit" && entry.restricted !== true &&
    ["scheduled", "planned", "booked", "reserved", ""].includes(String(entry.status ?? "").toLowerCase()) &&
    isCalendarVisitPlanned(entry, now));

// Operational status: an elapsed appointment still requires an explicit close.
export const getCalendarVisitDisplayStatus = (entry, now = new Date(), fallbackDate = getTodayFromNow(now)) => {
  const status = String(entry.status ?? "scheduled");
  if (["completed", "cancelled", "no_show"].includes(status)) return status;
  const date = normalizeCalendarEntryDate(entry.date || fallbackDate);
  const today = getTodayFromNow(now);
  if (date < today) return "needs_closing";
  if (date === today) {
    const start = getMinutesFromTime(entry.time ?? entry.startTime);
    const end = start + Math.max(1, Number(entry.duration) || 60);
    const minutes = now.getHours() * 60 + now.getMinutes();
    if (minutes >= end) return "needs_closing";
    if (minutes >= start) return "in_progress";
  }
  return status === "confirmed" ? "confirmed" : "scheduled";
};
