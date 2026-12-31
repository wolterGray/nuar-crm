import {getWaitlistUrgency, parseWaitlistEntryDetails} from "./waitlist.js";

export function filterMobileWaitlist(entries, profiles, query) {
  const search = String(query || "").trim().toLocaleLowerCase("ru");
  if (!search) return entries;
  return entries.filter(entry => {
    const details = parseWaitlistEntryDetails(entry, profiles);
    return [details.clientName, details.preferredService, details.preferredMaster, details.sourceLabel]
      .some(value => String(value || "").toLocaleLowerCase("ru").includes(search));
  });
}

// An open-ended manual availability window is not a massage duration.
export function mobileWaitlistDuration(details) {
  if (details.isSiteBooking) return details.durationMinutes;
  const explicit = Number(details.rawEntry?.payload?.durationMinutes);
  return Number.isFinite(explicit) && explicit > 0 ? explicit : null;
}

export function getMobileWaitlistView(filter, {active, offered, completed, deleted}, now = new Date()) {
  if (filter === "deleted" || filter === "completed") {
    const source=filter==="deleted"?deleted:completed;
    return [...source].sort((a,b)=>String(b.preferredDate||b.createdAt||"").localeCompare(String(a.preferredDate||a.createdAt||""))||String(b.createdAt||"").localeCompare(String(a.createdAt||"")));
  }
  return [...active,...offered].sort((a,b)=>(getWaitlistUrgency(a,now)?.rank??3)-(getWaitlistUrgency(b,now)?.rank??3)||String(a.preferredDate||"9999").localeCompare(String(b.preferredDate||"9999"))||String(a.createdAt||"").localeCompare(String(b.createdAt||"")));
}
