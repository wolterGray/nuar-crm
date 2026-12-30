import {differenceInCalendarDays} from "date-fns";
import {formatAppDate, parseAppDate} from "./dateUtils.js";
import {normalizeClientName} from "./clientLinks.js";
import {getEntryMasters} from "./parallelVisits.js";

const hasId = (id) => id !== undefined && id !== null && String(id) !== "";
const idKey = (id) => String(id);
const recordName = (record) => normalizeClientName(
  (typeof record?.client === "object" ? record.client?.name : record?.client) || record?.clientName,
);
const statusOf = (record) => String(record?.status ?? "").trim().toLowerCase().replaceAll("-", "_");
const cancelled = (record) => ["cancelled", "canceled", "no_show"].includes(statusOf(record));
const explicitPlanned = (record) => ["scheduled", "pending", "confirmed", "planned"].includes(statusOf(record)) || record?.isPlanned === true;
const explicitCompleted = (record) => statusOf(record) === "completed" || (record?.isPlanned === false && !explicitPlanned(record));
const dayOf = (record) => formatAppDate(record?.date || record?.inputDate, "yyyy-MM-dd");

// Never join two distinct explicit IDs only because their display names match.
// A name-only legacy record is linked only to a unique profile; ambiguous names are not guessed.
export const makeClientIdentityResolver = (clients = []) => {
  const names = new Map();
  for (const client of clients) {
    const name = normalizeClientName(client.name);
    if (!name || !hasId(client.id)) continue;
    if (!names.has(name)) names.set(name, new Set());
    names.get(name).add(idKey(client.id));
  }
  const candidates = (record) => {
    const explicitId = record?.clientId ?? (typeof record?.client === "object" ? record.client?.id : null);
    if (hasId(explicitId)) return [`id:${idKey(explicitId)}`];
    const name = recordName(record);
    return [...(names.get(name) ?? [])].map((id) => `id:${id}`);
  };
  const resolve = (record) => {
    const keys = candidates(record);
    // No reliable profile or ID: count as unidentified rather than guessing identity.
    return keys.length === 1 ? keys[0] : null;
  };
  resolve.candidates = candidates;
  return resolve;
};

export const matchesLifecycleClient = (record, client, resolveIdentity) =>
  hasId(client?.id) && resolveIdentity(record) === `id:${idKey(client.id)}`;

const timeOf = (record) => /^\d{1,2}:\d{2}/.test(String(record?.time ?? ""))
  ? String(record.time).slice(0, 5).padStart(5, "0") : "";

const hasElapsed = (record, now) => {
  const day = dayOf(record);
  if (!day) return false;
  const today = formatAppDate(now, "yyyy-MM-dd");
  if (day !== today) return day < today;
  const start = timeOf(record);
  if (!start) return false;
  const [hours, minutes] = start.split(":").map(Number);
  if (hours > 23 || minutes > 59) return false;
  const endMinutes = hours * 60 + minutes + Math.max(0, Number(record?.duration) || 0);
  return endMinutes <= now.getHours() * 60 + now.getMinutes();
};

// A calendar slot passing in time is not proof of attendance. A legacy standalone
// journal visit is completed evidence, unless it is explicitly planned or future.
export const getLifecycleVisitStatus = ({calendar, journal, now = new Date()}) => {
  const record = calendar ?? journal;
  const day = dayOf(record);
  if (cancelled(calendar) || cancelled(journal)) {
    return [statusOf(calendar), statusOf(journal)].includes("no_show") ? "no_show" : "cancelled";
  }
  if (!day) return "unconfirmed";
  if (day > formatAppDate(now, "yyyy-MM-dd")) return "planned";
  if (explicitCompleted(calendar) || explicitCompleted(journal)) return "completed";
  const elapsed = hasElapsed(record, now);
  if (journal && !explicitPlanned(journal) && elapsed) return "completed";
  return elapsed ? "unconfirmed" : "planned";
};

export const buildClientAppointmentRecords = ({clients = [], visits = [], calendarEntries = [], now = new Date()} = {}) => {
  const resolveIdentity = makeClientIdentityResolver(clients);
  const journals = visits.filter((visit) => visit?.recordType !== "operation");
  const byId = new Map(journals.filter((visit) => hasId(visit.id)).map((visit) => [idKey(visit.id), visit]));
  const byCalendarId = new Map(journals.filter((visit) => hasId(visit.calendarEntryId)).map((visit) => [idKey(visit.calendarEntryId), visit]));
  const linked = new Set();
  const result = [];
  const add = (calendar, journal, index) => {
    const record = calendar ?? journal;
    const calendarKey = calendar && resolveIdentity(calendar);
    const journalKey = journal && resolveIdentity(journal);
    const conflict = calendarKey && journalKey && calendarKey !== journalKey;
    const clientKey = conflict ? null : calendarKey || journalKey || null;
    result.push({
      id: `${calendar ? "calendar" : "journal"}-${record.id ?? index}`,
      calendar,
      journal,
      clientKey,
      candidateKeys: clientKey ? [clientKey] : [...new Set([...resolveIdentity.candidates(calendar), ...resolveIdentity.candidates(journal)])],
      date: dayOf(record),
      time: timeOf(record),
      masters: [...new Set([...getEntryMasters(record), ...getEntryMasters(journal)])],
      master: String(record.master || journal?.master || "").trim(),
      status: getLifecycleVisitStatus({calendar, journal, now}),
    });
  };
  // Prefer a journal's explicit back-link when legacy calendar rows share a receipt.
  const calendarVisits = calendarEntries.filter((entry) => entry?.kind === "visit").sort((a,b) => Number(byCalendarId.has(idKey(b.id))) - Number(byCalendarId.has(idKey(a.id))));
  calendarVisits.forEach((calendar, i) => {
    const journal = (hasId(calendar.visitId) && byId.get(idKey(calendar.visitId))) ||
      (hasId(calendar.id) && byCalendarId.get(idKey(calendar.id))) || null;
    // The same journal may be referenced by duplicate legacy calendar slots.
    // Do not count the same completed receipt twice.
    if (journal && linked.has(journal)) {
      add({...calendar, status: "scheduled", isPlanned: true}, null, i);
      result.at(-1).status = cancelled(calendar) ? "cancelled" : "unconfirmed";
      return;
    }
    if (journal) linked.add(journal);
    add(calendar, journal, i);
  });
  journals.forEach((journal, i) => {if (!linked.has(journal)) add(null, journal, i);});
  return result;
};

const compareAppointments = (a, b) => `${a.date}T${a.time}`.localeCompare(`${b.date}T${b.time}`);

export const summarizeClientLifecycle = (records = [], now = new Date(), inactiveDays = 14, uncertainRecords = []) => {
  const completed = records.filter((record) => record.status === "completed").sort(compareAppointments);
  const future = records.filter((record) => record.status === "planned").sort(compareAppointments);
  const last = completed.at(-1) ?? null;
  const next = future[0] ?? null;
  const daysAbsent = last?.date ? Math.max(0, differenceInCalendarDays(now, parseAppDate(last.date))) : null;
  const unconfirmed = records.filter((record) => record.status === "unconfirmed");
  const needsReview = [...unconfirmed, ...uncertainRecords.filter((record) => !["cancelled", "no_show"].includes(record.status))].some((record) => !last || !record.date || compareAppointments(record, last) >= 0);
  const autoStatus = next ? "Активный" : completed.length === 0 ? "Новый" :
    daysAbsent <= inactiveDays ? (completed.length === 1 ? "Новый" : "Активный") :
      daysAbsent <= 45 ? "Редко" : "Давно";
  return {
    completedCount: completed.length, upcomingCount: future.length,
    last, next, daysAbsent, autoStatus, needsReview,
    reactivationEligible: Boolean(last && daysAbsent > 30 && !next && !needsReview),
  };
};

// Denominator: recognized clients who actually attended within selected dates.
// Returning means two or more completed visits through the end of the range,
// including visits before it. Other masters' prior visits count as studio history.
export const getClientPeriodActivity = (records = [], {startDate, endDate, master = ""} = {}) => {
  const historyCounts = new Map();
  const firstDates = new Map();
  const inPeriod = new Set();
  let unidentifiedVisits = 0;
  let completedVisitsCount = 0;
  for (const record of records) {
    if (record.status !== "completed" || !record.date || record.date > endDate) continue;
    if (record.clientKey) {
      historyCounts.set(record.clientKey, (historyCounts.get(record.clientKey) ?? 0) + 1);
      const first = firstDates.get(record.clientKey);
      if (!first || record.date < first) firstDates.set(record.clientKey, record.date);
    }
    if (record.date < startDate || (master && !(record.masters ?? [record.master]).includes(master))) continue;
    completedVisitsCount += 1;
    if (record.clientKey) inPeriod.add(record.clientKey);
    else unidentifiedVisits += 1;
  }
  const repeatClients = [...inPeriod].filter((key) => (historyCounts.get(key) ?? 0) > 1).length;
  return {clientsCount: inPeriod.size, completedVisitsCount, repeatClients, newClients: [...inPeriod].filter((key) => firstDates.get(key) >= startDate).length, unidentifiedVisits};
};
