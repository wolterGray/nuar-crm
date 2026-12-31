import {parseWaitlistEntryDetails} from "./waitlist.js";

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
