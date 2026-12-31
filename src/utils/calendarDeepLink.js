import {normalizeCalendarEntryDate} from "./dateUtils.js";
import {isWaitlistEntryBookable} from "./waitlist.js";

const hasId=value=>value!==null&&value!==undefined&&String(value)!=="";
const sameId=(a,b)=>hasId(a)&&hasId(b)&&String(a)===String(b);
function validDate(value){
  if(!value)return null;
  const date=normalizeCalendarEntryDate(value);
  return /^\d{4}-\d{2}-\d{2}$/.test(date)&&!Number.isNaN(Date.parse(date+"T12:00:00"))?date:null;
}
export function isCalendarRequestAlert(alert){
  const event=alert?.meta?.serverEvent;
  return ["site_booking_request","booking_request"].includes(event?.type)||alert?.type==="site_booking";
}
export function calendarTargetFromAlert(alert){
  const event=alert?.meta?.serverEvent;
  if(isCalendarRequestAlert(alert)){
    return {type:"calendar",requestId:event?.payload?.waitlistEntryId??alert.entityId,date:event?.payload?.preferredDate??null};
  }
  return {type:"calendar",
    // Calendar entry IDs and journal IDs are independent namespaces.
    entityId:event?.entityType==="visit"||event?.payload?.deleted===true?null:alert?.meta?.entry?.id??alert?.entityId??null,
    visitId:event?.entityType==="visit"&&event?.payload?.deleted!==true?event.entityId:null,
    date:event?.payload?.newDate??event?.payload?.date??alert?.meta?.entry?.date??alert?.meta?.date??null};
}
export function resolveCalendarTarget(target,entries=[],visits=[],requests=[]){
  const fallback=validDate(target?.date);
  if(!target||target.type!=="calendar")return null;
  if(hasId(target.requestId)){
    const request=requests.find(item=>sameId(item.id,target.requestId));
    if(request&&isWaitlistEntryBookable(request))return {kind:"request",request,date:validDate(request.preferredDate)??fallback};
    return {kind:"request-unavailable",request,date:fallback};
  }
  if(hasId(target.entityId)||hasId(target.visitId)){
    const journal=hasId(target.visitId)?visits.find(item=>sameId(item.id,target.visitId)):null;
    const directId=target.entityId??journal?.calendarEntryId;
    const entry=hasId(directId)?entries.find(item=>sameId(item.id,directId)):null;
    const linked=hasId(target.visitId)?entries.filter(item=>sameId(item.visitId,target.visitId)):[];
    const resolved=entry??(linked.length===1?linked[0]:null);
    if(resolved)return {kind:"entry",entry:resolved,date:validDate(resolved.date)??fallback};
    return {kind:"unavailable",date:fallback};
  }
  return {kind:"date",date:fallback};
}
export function appointmentCalendarTarget(appointment){
  if(!hasId(appointment?.calendarEntryId)&&!hasId(appointment?.visitId))return null;
  return {type:"calendar",entityId:appointment.calendarEntryId??null,visitId:appointment.visitId??null,date:appointment.inputDate??null};
}
