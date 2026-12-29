import {normalizeCalendarEntryDate} from "./dateUtils.js";

const getClampedSessionCount = (value, fallback = 0) =>
  Math.max(0, Number(value) || fallback);

const getPackageWriteOffs = (packageItem) => {
  const history = Array.isArray(packageItem?.writeOffHistory)
    ? packageItem.writeOffHistory
    : Array.isArray(packageItem?.payload?.writeOffHistory)
      ? packageItem.payload.writeOffHistory
      : [];

  const seenVisitIds = new Set();
  return history.filter((item, index) => {
    const key = String(item?.visitId ?? item?.id ?? `history-${index}`);
    if (seenVisitIds.has(key)) return false;
    seenVisitIds.add(key);
    return true;
  });
};

const sessionsInWriteOffs = (items) =>
  items.reduce((sum, item) => sum + getClampedSessionCount(item?.sessionsUsed, 1), 0);

export const getPackageUsedVisits = (packageItem) => {
  const total = Number(packageItem?.totalVisits) || 0;
  const remaining = Number(packageItem?.remainingVisits) || 0;
  const used = Math.max(total - remaining, sessionsInWriteOffs(getPackageWriteOffs(packageItem)));
  return Math.max(0, Math.min(total, used));
};

export const getPackageProgressLabel = (packageItem, plannedVisits = 0) => {
  const total = Number(packageItem?.totalVisits) || 0;
  const used = getPackageUsedVisits(packageItem) + (Number(plannedVisits) || 0);

  return `${Math.max(0, Math.min(total, used))}/${total}`;
};

const getPackageSessionCount = (entry) =>
  Math.max(1, Number(entry?.packageSessionsUsed) || 1);

const getPackageEntrySortValue = (entry) =>
  [
    normalizeCalendarEntryDate(entry?.date),
    String(entry?.time ?? "00:00"),
    String(entry?.id ?? ""),
  ].join("T");

export const getPackageVisitProgressLabel = (packageItem, currentEntry, entries = []) => {
  const total = Number(packageItem?.totalVisits) || 0;
  const packageId = String(currentEntry?.packageUsageId ?? "");

  if (!total || !packageId) {
    return getPackageProgressLabel(packageItem);
  }

  if (["cancelled", "no_show"].includes(currentEntry.status)) return "";
  if (currentEntry.status !== "completed") {
    return getPackagePlannedProgressLabel(packageItem, currentEntry, entries);
  }

  const used = getPackageUsedVisits(packageItem);
  const history = getPackageWriteOffs(packageItem);
  const index = history.findIndex((item) =>
    currentEntry.visitId != null && String(item?.visitId) === String(currentEntry.visitId),
  );
  if (index >= 0) {
    // Older packages may start with a consumed balance before the first recorded debit.
    return `${Math.max(0, used - sessionsInWriteOffs(history.slice(index + 1)))}/${total}`;
  }

  const completed = entries.filter((entry) =>
    entry?.kind === "visit" && entry.status === "completed" &&
    String(entry.packageUsageId ?? "") === packageId,
  ).sort((a, b) => getPackageEntrySortValue(a).localeCompare(getPackageEntrySortValue(b)));
  // A partial calendar cannot establish an unlinked historical visit's position.
  if (completed.reduce((sum, entry) => sum + getPackageSessionCount(entry), 0) !== used) return "";
  const position = completed.findIndex((entry) => String(entry.id) === String(currentEntry.id));
  if (position < 0) return "";
  const consumed = completed.slice(0, position + 1).reduce((sum, entry) => sum + getPackageSessionCount(entry), 0);
  return `${consumed}/${total}`;
};

export const getPackagePlannedProgressLabel = (
  packageItem,
  currentEntry,
  entries = [],
) => {
  const total = Number(packageItem?.totalVisits) || 0;
  const packageId = String(currentEntry?.packageUsageId ?? packageItem?.id ?? "");

  if (!total || !packageId) {
    return getPackageProgressLabel(packageItem, getPackageSessionCount(currentEntry));
  }

  const currentSortValue = getPackageEntrySortValue(currentEntry);
  const plannedEntriesBeforeCurrent = entries.filter(
    (entry) =>
      entry?.kind === "visit" &&
      String(entry.packageUsageId ?? "") === packageId &&
      String(entry.id ?? "") !== String(currentEntry?.id ?? "") &&
      !["completed", "cancelled", "no_show"].includes(entry.status) &&
      getPackageEntrySortValue(entry) < currentSortValue,
  );
  const plannedBefore = plannedEntriesBeforeCurrent.reduce(
    (sum, entry) => sum + getPackageSessionCount(entry),
    0,
  );
  const currentIsAlreadyConsumed = String(currentEntry?.status ?? "") === "completed";
  const used =
    getPackageUsedVisits(packageItem) +
    plannedBefore +
    (currentIsAlreadyConsumed ? 0 : getPackageSessionCount(currentEntry));

  return `${Math.max(0, Math.min(total, used))}/${total}`;
};

export const getPackageRemainingLabel = (packageItem) => {
  const total = Number(packageItem?.totalVisits) || 0;
  const remaining = Number(packageItem?.remainingVisits) || 0;

  return `${Math.max(0, Math.min(total, remaining))}/${total}`;
};

export const getPackageUsedLabel = (packageItem) => {
  const total = Number(packageItem?.totalVisits) || 0;

  return `${getPackageUsedVisits(packageItem)}/${total}`;
};

export const isUpcomingPackageVisit = (entry, now = new Date()) =>
  entry?.kind === "visit" &&
  Boolean(entry.packageUsageId) &&
  !["completed", "cancelled", "no_show"].includes(entry.status) &&
  new Date(`${entry.date}T${entry.time || "00:00"}:00`) >= now;
