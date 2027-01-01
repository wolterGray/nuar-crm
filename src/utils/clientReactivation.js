import {getQuickMessagePhone} from "./quickClientMessages.js";
import {differenceInCalendarDays} from "date-fns";

// Only exact client IDs and recorded communications; an opened/copy-only draft
// is not evidence that a customer received a message.
export function latestRecordedContact(log = [], clientId, now = new Date()) {
  const dates = log.filter(entry => {
    const id = entry.clientId ?? entry.payload?.clientId;
    return id != null && String(id) === String(clientId) &&
      !["draft", "failed", "cancelled", "copied"].includes(String(entry.status ?? entry.payload?.status ?? "").toLowerCase());
  }).map(entry => new Date(entry.createdAt ?? entry.payload?.createdAt ?? NaN))
    .filter(date => Number.isFinite(date.getTime()) && date <= now);
  const latest = dates.sort((a,b) => b - a)[0];
  return latest ? Math.max(0, differenceInCalendarDays(now, latest)) : null;
}

export function getReactivationPriority(client) {
  const phone = getQuickMessagePhone(client);
  const telegram = /^[A-Za-z0-9_]{5,32}$/.test(String(client.telegram ?? "").trim().replace(/^@/,""));
  const contactAvailable = Boolean(phone || telegram);
  const recent = client.lastContactDays != null && client.lastContactDays < 14;
  // This is a review order, not a marketing-consent decision or probability.
  if (!contactAvailable) return {rank: 5, label: "Нет SMS / Telegram"};
  if (recent) return {rank: 4, label: "Недавно общались"};
  if (client.packagesLeft > 0) return {rank: 0, label: "Есть остаток пакета"};
  if (client.visitsCount > 1 && client.daysAbsent <= 90) return {rank: 1, label: "Постоянный клиент"};
  if (client.daysAbsent <= 90) return {rank: 2, label: "После первого визита"};
  return {rank: 3, label: client.visitsCount > 1 ? "Давно не был" : "Давний первый визит"};
}

export function compareReactivationPriority(a,b) {
  return getReactivationPriority(a).rank - getReactivationPriority(b).rank ||
    (a.daysAbsent ?? Infinity) - (b.daysAbsent ?? Infinity) ||
    (b.visitsCount ?? 0) - (a.visitsCount ?? 0) ||
    String(a.id).localeCompare(String(b.id));
}
