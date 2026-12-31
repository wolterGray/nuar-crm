const {APPOINTMENT_STATUS, normalizeAppointmentStatus} = require('./appointmentLifecycle');
const {warsawClock} = require('./calendarReminders');
const {getEntryMasters} = require('./calendarScheduling');
const {normalizeDayCloseDate} = require('../utils/financeHelpers');

const payloadOf = (entry) => entry?.payload && typeof entry.payload === 'object' ? entry.payload : {};
const field = (entry, key) => entry?.[key] ?? payloadOf(entry)[key];
const isScheduledOrConfirmed = (entry) => {
  const rawStatus = field(entry,'status');
  if (!rawStatus || field(entry,'kind') !== 'visit') return false;
  try {return [APPOINTMENT_STATUS.SCHEDULED,APPOINTMENT_STATUS.CONFIRMED].includes(normalizeAppointmentStatus(rawStatus));}
  catch {return false;}
};
const slotOf = entry => {
  const date = normalizeDayCloseDate(field(entry,'date'));
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const parsed = new Date(`${date}T00:00:00Z`);
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0,10)!==date) return null;
  const match = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(String(field(entry,'time')??''));
  if (!match || Number(match[1])>23 || Number(match[2])>59) return null;
  return {date, start:Number(match[1])*60+Number(match[2]), duration:Number(field(entry,'duration'))};
};
const isFutureOrCurrentOpenVisit = (entry,{now=new Date()}={}) => {
  if (!isScheduledOrConfirmed(entry)) return false;
  const slot = slotOf(entry);
  if (!slot) return false;
  const clock = warsawClock(now);
  if (slot.date>clock.date) return true;
  if (slot.date<clock.date) return false;
  if (slot.start>=clock.minutes) return true;
  return Number.isFinite(slot.duration)&&slot.duration>0&&slot.start+slot.duration>clock.minutes;
};

// A financial/admin delete of a linked or historical record is not a new
// scheduling event. Only an actual, current/future open calendar visit can notify.
const shouldNotifyDeletedCalendarVisit = (entry,{linkedVisit=false,now=new Date()}={}) =>
  !linkedVisit && !entry?.visitId && !payloadOf(entry).visitId && isFutureOrCurrentOpenVisit(entry,{now});

const displayPrimaryMaster = entry => String(field(entry,'master')??field(entry,'masterName')??field(entry,'employeeName')??'').trim();
const getPureCalendarReassignment = (before,after,{now=new Date()}={}) => {
  if (!isScheduledOrConfirmed(before) || !isFutureOrCurrentOpenVisit(after,{now})) return null;
  if (before?.visitId || after?.visitId || payloadOf(before).visitId || payloadOf(after).visitId) return null;
  const oldSlot=slotOf(before),newSlot=slotOf(after);
  if (!oldSlot||!newSlot||oldSlot.date!==newSlot.date||oldSlot.start!==newSlot.start || oldSlot.duration!==newSlot.duration) return null;
  const identity=(record,idKey,nameKey)=>String(field(record,idKey)??'').trim() || String(field(record,nameKey)??'').trim().toLowerCase();
  if (identity(before,'clientId','client')!==identity(after,'clientId','client') || identity(before,'serviceId','service')!==identity(after,'serviceId','service')) return null;
  // Existing staff targeting follows the primary therapist. Do not invent a
  // notification policy for participant swaps or multi-therapist visits.
  const oldMasters=getEntryMasters(before),newMasters=getEntryMasters(after);
  if (oldMasters.length!==1||newMasters.length!==1||oldMasters[0]===newMasters[0]) return null;
  const explicitOldId=Number(field(before,'employeeId')??field(before,'masterId'));
  const explicitNewId=Number(field(after,'employeeId')??field(after,'masterId'));
  if (explicitOldId>0&&explicitOldId===explicitNewId) return null;
  const oldMasterName=displayPrimaryMaster(before),newMasterName=displayPrimaryMaster(after);
  if (!oldMasterName||!newMasterName) return null;
  return {oldMasterName,newMasterName};
};
module.exports={shouldNotifyDeletedCalendarVisit,getPureCalendarReassignment,isFutureOrCurrentOpenVisit};
