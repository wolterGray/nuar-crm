import {isRedeemableClientPackage} from "./clientPackages.js";
import {matchesClientRecord} from "./clientLinks.js";
import {isServiceAssignedToEmployee} from "./serviceAssignments.js";

export function getBookingDurationOptions(service) {
  return [...new Set((service?.variants??[]).map(variant=>Number(variant.duration))
    .filter(value=>Number.isFinite(value)&&value>=15))].sort((a,b)=>a-b);
}
export function chooseBookingDuration(service,preferred){
  const options=getBookingDurationOptions(service);
  return options.includes(Number(preferred))?Number(preferred):(options[0]??"");
}
export function getEligibleBookingMasters(employees,service){
  return (employees??[]).filter(employee=>!service||isServiceAssignedToEmployee(service,employee));
}
export function bookingInitialMaster(employees,service,explicit){
  if(explicit!==undefined&&explicit!==null&&String(explicit)!=="")return explicit;
  const eligible=getEligibleBookingMasters(employees,service);
  return eligible.length===1?eligible[0].name:"";
}
export function bookingInitialPayment(initialEntry,selectedPayment){
  return initialEntry?.payment??selectedPayment??"Не указано";
}

// A payment-only correction must not replace an old service with a current
// catalogue item. This temporary select value is never persisted.
export const SAVED_BOOKING_SERVICE = "__saved_booking_service__";
export function storedBookingServiceValue(entry){
  if(!entry||entry.kind!=="visit")return "";
  return String(entry.serviceId??"").trim()||SAVED_BOOKING_SERVICE;
}
export function findBookingService(services,serviceId,entry){
  const found=services.find(item=>String(item.id)===String(serviceId));
  if(found)return found;
  if(!entry||String(serviceId)!==storedBookingServiceValue(entry))return null;
  const participants=Array.isArray(entry.parallelEmployees)?entry.parallelEmployees:[];
  const parallel=Boolean(entry.secondaryMaster||participants.length>1||Number(entry.parallelParticipants)>1);
  return {
    id:storedBookingServiceValue(entry),
    name:entry.service||"Услуга не указана (сохранённая запись)",
    historical:true,isParallel:parallel,
    parallelParticipants:parallel?Math.max(2,Number(entry.parallelParticipants)||participants.length):1,
    variants:[{duration:entry.duration,price:entry.amount,participantPrices:participants.map(item=>item.shareAmount)}],
    color:entry.color,comboItems:entry.comboItems,
  };
}

// The sold package, not the current public price list, defines an explicitly
// documented legacy session. A linked completed visit can identify its service
// after a catalogue rename; never infer a duration from an unrelated visit.
const normalizeLabel = value => String(value ?? "").normalize("NFKC").trim().toLowerCase().replace(/\s+/g," ");
const documentedMinutes = value => [...String(value ?? "").matchAll(/(?:^|[^\d])([1-9]\d{1,2})\s*(?:min(?:ut(?:y|a)?)?|мин(?:ут[аы]?)?)(?![\p{L}\d])/giu)].map(match=>Number(match[1]));
const validMinutes = value => Number.isInteger(Number(value)) && Number(value)>=15 && Number(value)<=720;

export function getLegacyPackageDuration({service, packageItem, client, clients=[], history=[], date}={}) {
  if (!service || service.historical || !client?.id || !packageItem?.id ||
      !matchesClientRecord(packageItem,clients,client) || !isRedeemableClientPackage(packageItem,date)) return null;
  const minutes=[...new Set([
    ...documentedMinutes(packageItem.packageName), ...documentedMinutes(packageItem.service),
    ...[packageItem.durationMinutes,packageItem.payload?.durationMinutes].filter(validMinutes).map(Number),
  ].filter(validMinutes))];
  if (minutes.length!==1 || getBookingDurationOptions(service).includes(minutes[0])) return null;
  const serviceLabel=normalizeLabel(service.name);
  const soldLabel=normalizeLabel(packageItem.service).replace(/\s+\d{1,3}\s*(?:min\.?|мин\.?)$/iu,"").trim();
  const linkedHistory=history.filter(entry=>entry.kind!=="reserved" && entry.recordType!=="operation" &&
    entry.status==="completed" && String(entry.packageUsageId??"")===String(packageItem.id) &&
    matchesClientRecord(entry,clients,client) && Number(entry.duration)===minutes[0]);
  const sameService=Boolean(serviceLabel && soldLabel===serviceLabel) ||
    linkedHistory.some(entry=>String(entry.serviceId??"")===String(service.id) ||
      normalizeLabel(entry.service)===serviceLabel);
  return sameService ? minutes[0] : null;
}
