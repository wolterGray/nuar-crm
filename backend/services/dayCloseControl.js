const {createHash} = require('node:crypto');
const {normalizeDayCloseDate} = require('../utils/financeHelpers');
const {normalizeAppointmentStatus, APPOINTMENT_STATUS} = require('../domain/appointmentLifecycle');

const getWarsawBusinessDate = (now = new Date()) =>
  new Intl.DateTimeFormat('sv-SE', {timeZone: 'Europe/Warsaw', year: 'numeric', month: '2-digit', day: '2-digit'}).format(now);

const isValidShiftDate = (date) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const parsed = new Date(`${date}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date;
};

const isOpenCalendarVisit = (entry) => {
  if ((entry.kind ?? entry.payload?.kind) !== 'visit') return false;
  try {
    return [APPOINTMENT_STATUS.SCHEDULED, APPOINTMENT_STATUS.CONFIRMED].includes(normalizeAppointmentStatus(entry.status ?? entry.payload?.status));
  } catch {
    // An unrecognized legacy status must not silently disappear from the checklist.
    return true;
  }
};

const getOpenDayVisits = (entries, date) => entries
  .filter((entry) => isOpenCalendarVisit(entry) &&
    normalizeDayCloseDate(entry.date ?? entry.payload?.date) === date)
  .map((entry) => ({
    entryId: entry.id,
    date,
    time: String(entry.time ?? entry.payload?.time ?? ''),
  }))
  .sort((a, b) => a.time.localeCompare(b.time) || a.entryId - b.entryId);

const loadDayCloseControl = async (tx, date, now = new Date()) => {
  const entries = await tx.calendarEntry.findMany({
    select: {id: true, kind: true, date: true, status: true, time: true, payload: true},
  });
  return {openVisits: getOpenDayVisits(entries, date), futureDate: date > getWarsawBusinessDate(now)};
};

const dayCloseError = (message) => Object.assign(new Error(message), {status: 409});

const assertDayCloseReady = (control) => {
  if (control.futureDate) throw dayCloseError('Нельзя закрыть будущую смену.');
  if (control.openVisits.length) {
    throw dayCloseError(`В смене осталось незавершённых визитов: ${control.openVisits.length}. Завершите, отмените или перенесите их перед закрытием.`);
  }
};

const getDayCloseJournalToken = (journal) => createHash('sha256').update(JSON.stringify(journal)).digest('hex');

const assertDayCloseJournalCurrent = (journal, expectedToken) => {
  if (expectedToken != null && expectedToken !== getDayCloseJournalToken(journal)) {
    throw dayCloseError('Оплаты изменились после расчёта смены. Обновите сверку и проверьте суммы.');
  }
};

const isExplicitCashAmount = (value) => {
  if (typeof value !== 'number' && typeof value !== 'string') return false;
  if (typeof value === 'string' && !/^\d+(?:\.\d{1,2})?$/.test(value.trim())) return false;
  const amount = Number(value);
  return Number.isFinite(amount) && amount >= 0 &&
    Math.abs(amount * 100 - Math.round(amount * 100)) < 1e-6;
};

const assertCashInputs = (body, {required = true} = {}) => {
  if ((required || body.actualCashInDrawer != null) && !isExplicitCashAmount(body.actualCashInDrawer)) {
    throw Object.assign(new Error('Укажите фактическую сумму наличных, даже если она равна 0.'), {status: 422});
  }
  if (body.cashWithdrawal != null && !isExplicitCashAmount(body.cashWithdrawal)) {
    throw Object.assign(new Error('Укажите корректную сумму выемки наличных.'), {status: 422});
  }
};

module.exports = {
  assertCashInputs, assertDayCloseReady, assertDayCloseJournalCurrent, getDayCloseJournalToken, getOpenDayVisits, getWarsawBusinessDate,
  isExplicitCashAmount, isOpenCalendarVisit, isValidShiftDate, loadDayCloseControl,
};
