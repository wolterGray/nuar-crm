import {getVisitPlatformCommission, getVisitReceivedAmount, getVisitPayoutEstimate} from "./finance.js";

export const UNKNOWN_SOURCE = "Не указано";
export const CLIENT_SOURCES = [UNKNOWN_SOURCE, "Google", "Booksy", "Instagram", "Сайт", "Рекомендация", "Проходил мимо", "Другое"];
export const BOOKING_CHANNELS = [UNKNOWN_SOURCE, "Google", "Booksy", "Booksy Boost", "Сайт", "Instagram", "Рекомендация", "Реактивация базы", "Прямая повторная запись", "Телефон / мессенджер", "Проходил мимо", "Другое"];

const clean = (value) => String(value ?? "").trim();
export const isUnknownSource = (value) => ["", "не указано", "неизвестно", "визит"].includes(clean(value).toLowerCase());
export const getPrimarySource = (value) => {
  if (isUnknownSource(value)) return UNKNOWN_SOURCE;
  const source = clean(value);
  return CLIENT_SOURCES.find((label) => label.toLowerCase() === source.toLowerCase()) ?? source;
};
export const getSourceOptions = (options, current) => current != null && !options.includes(current) ? [current, ...options] : options;

// Explicit visit channel is independent of the contact's original acquisition.
// A recorded Boost fee is evidence of Boost, not evidence of first acquisition.
export const getBookingChannel = (visit, calendar) => {
  if ([visit, calendar].some((row) => row?.commissionType === "Booksy 45%")) return "Booksy Boost";
  const explicit = [visit, calendar].map((row) => clean(row?.bookingChannel)).find((value) => !isUnknownSource(value));
  if (explicit) return explicit;
  const external = [visit, calendar].map((row) => clean(row?.externalSource).toLowerCase());
  if (external.includes("booksy")) return "Booksy";
  if (external.includes("site") || external.includes("site-booking")) return "Сайт";
  return UNKNOWN_SOURCE;
};

const sorted = (rows, key) => [...rows.values()].sort((a, b) => b[key] - a[key] || a.label.localeCompare(b.label, "ru"));

// Only completed appointment records count. No cash, commission or payout
// is imputed to a calendar-only record, and package/certificate sales stay separate.
export const buildAcquisitionReport = ({records = [], clients = [], employees = [], startDate, endDate, master = ""}) => {
  const sources = new Map();
  const channels = new Map();
  const clientByKey = new Map(clients.map((client) => [`id:${client.id}`, client]));
  const history = new Map();
  for (const record of records) {
    if (record.status !== "completed" || !record.date || record.date > endDate || !clientByKey.has(record.clientKey)) continue;
    const previous = history.get(record.clientKey);
    history.set(record.clientKey, {count: (previous?.count ?? 0) + 1, firstDate: previous && previous.firstDate < record.date ? previous.firstDate : record.date});
  }
  const seen = new Set();
  for (const record of records) {
    if (record.status !== "completed" || !record.date || record.date < startDate || record.date > endDate) continue;
    // Match finance report's primary-master scope for visit money.
    if (master && record.master !== master) continue;
    const label = getBookingChannel(record.journal, record.calendar);
    const channel = channels.get(label) ?? {label, visits: 0, received: 0, commission: 0, payout: 0, remaining: 0, missingJournal: 0, provisional: 0};
    channel.visits++;
    if (record.journal) {
      const received = getVisitReceivedAmount(record.journal);
      const commission = getVisitPlatformCommission(record.journal);
      const payout = getVisitPayoutEstimate(record.journal, employees);
      channel.received += received;
      channel.commission += commission;
      channel.payout += payout.amount;
      channel.remaining += received - commission - payout.amount;
      channel.provisional += Number(payout.provisional);
    } else channel.missingJournal++;
    channels.set(label, channel);

    const profile = clientByKey.get(record.clientKey);
    const source = getPrimarySource(profile?.source);
    const row = sources.get(source) ?? {label: source, clients: 0, firstSeen: 0, returning: 0, visits: 0, unidentified: 0};
    row.visits++;
    if (!profile) row.unidentified++;
    else if (!seen.has(record.clientKey)) {
      seen.add(record.clientKey);
      row.clients++;
      const h = history.get(record.clientKey);
      if (h?.firstDate >= startDate) row.firstSeen++;
      if (h?.count > 1) row.returning++;
    }
    sources.set(source, row);
  }
  return {channels: sorted(channels, "visits"), sources: sorted(sources, "clients")};
};
