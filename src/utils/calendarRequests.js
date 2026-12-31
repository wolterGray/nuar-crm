import {isWaitlistEntryBookable, parseWaitlistEntryDetails} from "./waitlist.js";

const normalize = value => String(value??"").trim().toLocaleLowerCase();
const clockMinutes = value => {
  const match=String(value??"").match(/^([01]\d|2[0-3]):([0-5]\d)$/);
  return match?Number(match[1])*60+Number(match[2]):null;
};

// Display-only projections: never provide these to occupancy, payments, or
// visit mutation handlers. A manual time window is not a booked appointment.
export function getCalendarPendingRequests(entries, date, masters, startMinutes, endMinutes) {
  const positioned=[],unplaced=[];
  for(const entry of entries??[]){
    if(!isWaitlistEntryBookable(entry)||entry.preferredDate!==date)continue;
    const details=parseWaitlistEntryDetails(entry);
    if(!details.isSiteBooking)continue;
    const start=clockMinutes(entry.preferredTimeFrom);
    const duration=Number(entry.payload?.durationMinutes);
    const matches=masters.filter(master=>normalize(master.name)===normalize(entry.preferredMaster));
    if(start===null||!Number.isFinite(duration)||duration<=0||start<startMinutes||start+duration>endMinutes||matches.length!==1){
      unplaced.push(entry);continue;
    }
    positioned.push({id:`request-${entry.id}`,kind:"pending-request",pendingRequest:entry,client:details.clientName,service:details.preferredService,master:matches[0].name,time:entry.preferredTimeFrom,duration,date});
  }
  return {positioned,unplaced};
}

export function shouldConfirmRequestedSlot(entry, defaults) {
  return defaults?.confirmWaitlistRequest===true && entry.kind==="visit" &&
    String(entry.date)===String(defaults.date) && String(entry.time)===String(defaults.time) &&
    Number(entry.duration)===Number(defaults.duration) && normalize(entry.master)===normalize(defaults.master) &&
    String(entry.serviceId)===String(defaults.serviceId) && !entry.secondaryMaster;
}
