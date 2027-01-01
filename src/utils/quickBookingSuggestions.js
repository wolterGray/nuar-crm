import {addDays} from "date-fns";
import {formatAppDate, INPUT_DATE_FORMAT, parseAppDate} from "./dateUtils.js";
import {getBookingDurationOptions,getEligibleBookingMasters} from "./calendarBookingSelection.js";
import {getCalendarOccupiedInterval,isCalendarOccupyingEntry} from "./calendarOccupancy.js";
import {getEmployeeShiftForDate,isEmployeeAvailableOnDate} from "./employeeAvailability.js";
import {getEntryMasters,isParallelService,getParallelParticipantCount} from "./parallelVisits.js";
import {extendIntervalWithServiceBuffers,getServiceBookingBuffers} from "./siteBookingBuffers.js";
import {isWaitlistEntryBookable} from "./waitlist.js";

const normalizeMaster = value => String(value ?? "").trim().toLocaleLowerCase("pl");
const inputDay = value => formatAppDate(value, INPUT_DATE_FORMAT);
const parseClock = value => {
  const match=String(value??"").match(/^(\d{1,2}):(\d{2})(?::\d{2})?$/);
  if (!match) return null;
  const h=Number(match[1]),m=Number(match[2]);
  return h<=24&&m<60&&(h<24||m===0)?h*60+m:null;
};
const clock = minutes => `${String(Math.floor(minutes/60)).padStart(2,"0")}:${String(minutes%60).padStart(2,"0")}`;
const active = employee => employee?.name && !employee.archived && !employee.isArchived &&
  employee.active !== false && !["архив","archived"].includes(String(employee.status??"").trim().toLowerCase());
const entryMasters = entry => [...new Set([...getEntryMasters(entry),entry.secondMaster,entry.parallelMaster,entry.payload?.secondMaster,entry.payload?.parallelMaster].map(normalizeMaster).filter(Boolean))];
const warsawParts = new Intl.DateTimeFormat("en-CA",{
  timeZone:"Europe/Warsaw",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",second:"2-digit",hourCycle:"h23",
});
function studioNow(now) {
  const p=Object.fromEntries(warsawParts.formatToParts(now).map(item=>[item.type,item.value]));
  return {date:`${p.year}-${p.month}-${p.day}`,minutes:Number(p.hour)*60+Number(p.minute)+(Number(p.second)>0?1:0)};
}

function getExactRequestEntry(entry) {
  const payload=entry?.payload??{};
  if (!isWaitlistEntryBookable(entry) || (payload.source!=="site-booking"&&!payload.siteBookingRequestId)) return null;
  const duration=Number(payload.durationMinutes);
  const from=parseClock(entry.preferredTimeFrom),to=parseClock(entry.preferredTimeTo);
  if (!entry.preferredMaster || from===null || !entry.preferredDate || (!(duration>=15)&&!(to>from))) return null;
  return {kind:"visit",date:entry.preferredDate,time:entry.preferredTimeFrom,
    duration:duration>=15?duration:to-from,
    master:entry.preferredMaster,serviceId:payload.serviceId,service:entry.preferredService};
}

/**
 * Suggestions for the internal visit form, never a new booking or availability
 * guarantee. Reuses the calendar's exact reserved intervals, shifts, service
 * assignment and service buffers. Never uses the website's fallback roster.
 */
export function buildQuickBookingSuggestions({
  employees=[],calendarEntries=[],waitlistEntries=[],services=[],service,
  durationMinutes, date, time, master="", secondaryMaster="", appSettings={},
  now=new Date(), onlyEmployeeId=null, days=7, limit=3,
}={}) {
  const duration=Number(durationMinutes), selectedDay=inputDay(date), from=parseClock(time);
  if (!service || service.historical || !getBookingDurationOptions(service).includes(duration) || !selectedDay||from===null||from>=1440) return [];
  const today=studioNow(now);
  if (selectedDay<today.date) return [];
  const roster=employees.filter(active);
  const uniqueName=employee=>roster.filter(item=>normalizeMaster(item.name)===normalizeMaster(employee.name)).length===1;
  const eligible=getEligibleBookingMasters(roster,service).filter(uniqueName);
  let candidates=eligible.filter(e=>(onlyEmployeeId==null||String(e.id)===String(onlyEmployeeId))&&(!master||e.name===master));
  const isPair=isParallelService(service);
  // A registered second master must be available; an explicitly chosen standby
  // is outside CRM and is never treated as another employee.
  let second=null;
  if (isPair) {
    if (getParallelParticipantCount(service)!==2 || !secondaryMaster) return [];
    if (secondaryMaster!=="__standby__") {
      second=eligible.find(e=>e.name===secondaryMaster);
      if (!second) return [];
      candidates=candidates.filter(e=>e.name!==second.name);
    }
  }
  if (!candidates.length) return [];

  const step=Math.max(5,Math.min(60,Number(appSettings.calendarSlotMinutes)||15));
  const requests=waitlistEntries.map(getExactRequestEntry).filter(Boolean);
  const occupiedByDate=new Map();
  for (const entry of [...calendarEntries,...requests]) {
    const safeEntry={...entry,kind:entry.kind??"visit"};
    if (!isCalendarOccupyingEntry(safeEntry)) continue;
    const day=inputDay(entry.date);
    const interval=getCalendarOccupiedInterval(safeEntry,60);
    if(!day||!interval)continue;
    const occupied=entry.kind==="reserved"||entry.kind==="task"?interval:
      extendIntervalWithServiceBuffers(interval,services,{serviceId:entry.serviceId,serviceName:entry.service});
    const names=entryMasters(entry);
    if (!names.length) continue;
    if (!occupiedByDate.has(day)) occupiedByDate.set(day,[]);
    occupiedByDate.get(day).push({...occupied,names});
  }
  const buffers=getServiceBookingBuffers(service), result=[];
  const maxDays=Math.max(1,Math.min(7,Math.floor(days)||7));
  const maxResults=Math.max(1,Math.min(6,Math.floor(limit)||3));
  const firstDay=parseAppDate(selectedDay);
  for(let offset=0;offset<maxDays&&result.length<maxResults;offset++){
    const day=inputDay(addDays(firstDay,offset));
    const slots=[];
    const occupied=occupiedByDate.get(day)??[];
    for (const employee of candidates) {
      const pair=second?[employee,second]:[employee];
      if(pair.some(item=>!isEmployeeAvailableOnDate(item,day)))continue;
      const shifts=pair.map(item=>getEmployeeShiftForDate(item,day,{start:appSettings.workdayStart,end:appSettings.workdayEnd}));
      const shiftStarts=shifts.map(item=>parseClock(item.start)),shiftEnds=shifts.map(item=>parseClock(item.end));
      if([...shiftStarts,...shiftEnds].some(value=>value===null)||shifts.some((_,i)=>shiftEnds[i]<=shiftStarts[i]))continue;
      const start=Math.max(from,...shiftStarts,day===today.date?today.minutes:0);
      const end=Math.min(...shiftEnds,1440);
      const startOnGrid=Math.ceil(start/step)*step;
      const names=pair.map(item=>normalizeMaster(item.name));
      const blocked=occupied.filter(item=>item.names.some(name=>names.includes(name)));
      // At most a few distinct options per master/day, rather than three
      // consecutive 15-minute positions in the same large gap.
      let nextSuggested=startOnGrid;
      for(let t=startOnGrid;t+duration<=end;t+=step){
        if(t<nextSuggested)continue;
        if(blocked.some(item=>Math.max(0,t-buffers.before)<item.end&&t+duration+buffers.after>item.start))continue;
        slots.push({date:day,time:clock(t),endTime:clock(t+duration),master:employee.name,employeeId:employee.id,secondaryMaster:secondaryMaster||""});
        nextSuggested=t+Math.max(30,step);
        if(slots.filter(slot=>slot.master===employee.name).length>=maxResults)break;
      }
    }
    slots.sort((a,b)=>a.time.localeCompare(b.time)||a.master.localeCompare(b.master,"ru"));
    result.push(...slots.slice(0,maxResults-result.length));
  }
  return result;
}
