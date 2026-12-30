const {normalizeAppointmentStatus, APPOINTMENT_STATUS} = require('./appointmentLifecycle');
const {normalizeDayCloseDate} = require('../utils/financeHelpers');
const {recordBelongsToEmployee} = require('../utils/employeeScope');

const warsawClock = (now = new Date()) => {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('sv-SE', {
    timeZone:'Europe/Warsaw', year:'numeric', month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit', hourCycle:'h23',
  }).formatToParts(now).map(({type,value}) => [type,value]));
  return {date:`${parts.year}-${parts.month}-${parts.day}`, minutes:Number(parts.hour)*60+Number(parts.minute)};
};
const maxReminderMinutes = (value) => Math.min(60, Math.max(1, Math.round(Number(value) || 15)));
const timeParts = (value) => {
  const match = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(String(value ?? '').trim());
  if (!match || Number(match[1]) > 23 || Number(match[2]) > 59) return null;
  return {time:`${match[1].padStart(2,'0')}:${match[2]}`, minutes:Number(match[1])*60+Number(match[2])};
};

// A fresh, read-only snapshot for an on-screen reminder, not a delivery queue.
// Names are included only for visits the viewer may see. Never return phone,
// financial fields or notes, and never generate a client message from this endpoint.
const buildUpcomingCalendarReminders = (entries, {now = new Date(), minutes = 15, employee = null, canViewAll = false} = {}) => {
  const clock = warsawClock(now);
  const max = maxReminderMinutes(minutes);
  const reminders = new Map();
  for (const entry of entries) {
    const payload = entry.payload && typeof entry.payload === 'object' ? entry.payload : {};
    if ((entry.kind ?? payload.kind) !== 'visit' || !entry.id) continue;
    if (!canViewAll && (!employee || !recordBelongsToEmployee(entry,employee))) continue;
    let status;
    try {status = normalizeAppointmentStatus(entry.status ?? payload.status);} catch {continue;}
    if (![APPOINTMENT_STATUS.SCHEDULED,APPOINTMENT_STATUS.CONFIRMED].includes(status)) continue;
    const date = normalizeDayCloseDate(entry.date ?? payload.date);
    const slot = timeParts(entry.time ?? payload.time);
    if (!slot || date !== clock.date) continue;
    const differenceMinutes = slot.minutes-clock.minutes;
    if (differenceMinutes < 0 || differenceMinutes > max) continue;
    const clientId = Number(payload.clientId);
    const key = `${entry.id}:${date}:${slot.time}`;
    reminders.set(key, {
      id:entry.id, date, time:slot.time, status, differenceMinutes, reminderKey:key,
      clientId:Number.isInteger(clientId)&&clientId>0?clientId:null,
      client:String(payload.client ?? payload.clientName ?? ''), service:String(payload.service ?? payload.serviceName ?? ''),
      master:String(payload.master ?? payload.masterName ?? payload.employeeName ?? ''),
      secondaryMaster:String(payload.secondaryMaster ?? payload.secondMaster ?? ''),
    });
  }
  return [...reminders.values()].sort((a,b)=>a.differenceMinutes-b.differenceMinutes||Number(a.id)-Number(b.id));
};

const loadUpcomingCalendarReminders = async (tx, options = {}) => {
  const now=options.now??new Date();
  const {date} = warsawClock(now);
  const [year,month,day] = date.split('-');
  const entries = await tx.calendarEntry.findMany({where:{kind:'visit',date:{in:[date,`${day}.${month}.${year}`]}},select:{id:true,kind:true,date:true,time:true,status:true,payload:true}});
  return buildUpcomingCalendarReminders(entries,{...options,now});
};

module.exports={buildUpcomingCalendarReminders,loadUpcomingCalendarReminders,warsawClock};
