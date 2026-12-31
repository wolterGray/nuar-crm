import {findClientById, findClientByName} from "./clientLinks.js";
import {getCalendarVisitDisplayStatus, getMinutesFromTime} from "./calendarVisitStatus.js";
import {normalizeCalendarEntryDate} from "./dateUtils.js";

const hasId = value => value !== null && value !== undefined && String(value) !== "";
const sameId = (left,right) => hasId(left) && hasId(right) && String(left) === String(right);

export const isVisitDetailRow = row => Boolean(row && !row.restricted && !["operation","package_sale"].includes(row.recordType));

/** Resolve only explicit calendar/journal links, never by client name or time. */
export function resolveVisitDetail({record, source, calendarEntries = [], visits = [], paymentRows = [], clients = [], now = new Date()}) {
  if (!isVisitDetailRow(record) || record.restricted) return null;
  const journalSource = source === "journal";
  const directCalendar=journalSource && hasId(record.calendarEntryId)
    ? calendarEntries.find(item=>sameId(item.id,record.calendarEntryId)) : null;
  const calendar = journalSource
    ? (hasId(record.calendarEntryId) ? directCalendar : calendarEntries.find(item=>sameId(item.visitId,record.id)))
    : calendarEntries.find(item=>sameId(item.id,record.id)) ?? record;
  if (calendar?.restricted) return null;
  const directJournal=calendar && hasId(calendar.visitId) ? visits.find(item=>sameId(item.id,calendar.visitId)) : null;
  const journal = journalSource ? visits.find(item=>sameId(item.id,record.id))
    : hasId(calendar?.visitId) ? directJournal : visits.find(item=>sameId(item.calendarEntryId,calendar?.id));
  // Do not mix details from inconsistent explicit links. The journal row is
  // still independently viewable; mutations are delegated to its own handler.
  const conflicting = Boolean(calendar && journal &&
    ((hasId(calendar.visitId) && !sameId(calendar.visitId,journal.id)) ||
     (hasId(journal.calendarEntryId) && !sameId(journal.calendarEntryId,calendar.id))));
  const linkedCalendar=conflicting ? null : calendar;
  const linkedJournal=conflicting ? null : journal;
  const visibleLedger=journalSource ? record : !conflicting && linkedJournal
    ? paymentRows.find(row=>sameId(row.id,linkedJournal.id)) : null;
  // Amounts, payment and discounts use exactly the same displayed ledger row
  // wherever it exists. Calendar metadata supplies schedule/service details.
  const entry = visibleLedger
    ? {...(linkedCalendar??{}),...visibleLedger,date:normalizeCalendarEntryDate(linkedCalendar?.date || visibleLedger.date)}
    : {...calendar};
  const knownStatus = ["scheduled","confirmed","in_progress","needs_closing","completed","cancelled","no_show"];
  const displayStatus = journalSource
    ? knownStatus.includes(record.displayStatus) ? record.displayStatus
      : linkedCalendar ? getCalendarVisitDisplayStatus(linkedCalendar,now)
      : knownStatus.includes(record.status) ? record.status
      : record.isPlanned ? "scheduled" : "completed"
    : getCalendarVisitDisplayStatus(calendar,now);
  // Respect explicit null profile links (conflicting journal/calendar client IDs).
  const explicitProfile = visibleLedger && Object.hasOwn(visibleLedger,"profileClientId");
  const explicitId = explicitProfile ? visibleLedger.profileClientId : entry.clientId;
  const client = conflicting ? null : explicitProfile || hasId(explicitId)
    ? findClientById(clients,explicitId)
    : journalSource ? null : findClientByName(clients,entry.client);
  const comboLabel = (Array.isArray(entry.comboItems) ? entry.comboItems : []).map(item=>item?.serviceName).filter(Boolean).join(" + ");
  const serviceName = comboLabel || entry.service || entry.serviceName || linkedCalendar?.service || linkedCalendar?.serviceName || linkedJournal?.service || linkedJournal?.serviceName || "Услуга не указана";
  const minutes = getMinutesFromTime(entry.time) + Number(entry.duration || 0);
  const endTime = entry.time && Number(entry.duration)>0
    ? `${String(Math.floor(minutes / 60)).padStart(2,"0")}:${String(minutes % 60).padStart(2,"0")}` : "";
  const earningVisit = linkedJournal ?? (journalSource ? record : null);
  const employeeEarnings = Array.isArray(earningVisit?.employeeEarnings) && earningVisit.employeeEarnings.length
    ? earningVisit.employeeEarnings : earningVisit?.employeeEarning ? [earningVisit.employeeEarning] : [];
  return {entry,calendar:linkedCalendar,journal:linkedJournal,client,displayStatus,serviceName,endTime,employeeEarnings,conflicting};
}

export const isExplicitUnpaidVisit = entry => entry?.manualCompletion===true && Number(entry.debt)>0 && entry.paidAmount!=='' && entry.paidAmount!=null && Number(entry.paidAmount)===0;
export const hasUnknownVisitPayment = entry => {
  if(isExplicitUnpaidVisit(entry))return false;
  const name = String(entry?.payment ?? "").trim().toLowerCase();
  return !name || ["не указано","не указана","не определено","unknown","—"].includes(name);
};
