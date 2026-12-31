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
