const {buildEmployeeEarningSnapshots, mutateUnpaidEarning, assertPaidEarningUnchanged, stateConflictError} = require('./employeeEarningsService');
const {isDayCloseBarterVisit, isDayCloseCertificateVisit, isDayClosePackageVisit} = require('../utils/financeHelpers');
const {findLinkedCalendarVisit} = require('../utils/visitCalendarConsistency');
const {assertPaymentDaysOpen} = require('./closedShiftPayments');
const {runSerializableTransaction} = require('./serializableTransaction');
const {recordAuditLog, recordErrorEvent} = require('./loggingService');

// Deliberate rollout boundary: do not infer missing historic earnings.
const AUTO_ACCRUAL_FROM = '2026-12-31';
const OPEN_STATUSES = ['scheduled', 'confirmed'];
const warsawTime = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Europe/Warsaw', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});
const payloadFor = (entry) => ({...entry.payload, employeeId:entry.payload?.employeeId ?? entry.payload?.masterId, date: entry.date, time: entry.time, status: entry.status});
const finiteNumber = (value) => ['string', 'number'].includes(typeof value) && String(value).trim() !== '' && Number.isFinite(Number(value));
const calendarDateTime = (date, time) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date ?? '') || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time ?? '')) return NaN;
  const stamp = Date.parse(date + 'T' + time + ':00Z');
  return Number.isFinite(stamp) && new Date(stamp).toISOString().slice(0, 10) === date ? stamp : NaN;
};
// Convert the Warsaw appointment time to a real instant. Reject ambiguous/nonexistent
// local times on DST transitions rather than accrue an hour early.
const warsawStart = (date, time) => {
  const local = calendarDateTime(date, time);
  if (!Number.isFinite(local)) return NaN;
  const candidates = [local - 3_600_000, local - 7_200_000]
    .filter((timestamp) => warsawTime.format(new Date(timestamp)) === date + ' ' + time);
  return candidates.length === 1 ? candidates[0] : NaN;
};
const getDuration = (payload) => Number(payload.duration ?? payload.durationMinutes);
const hasAssetOrBarter = (p) => Boolean(p.packageUsageId || p.certificateUsageId || Number(p.certificateAmountUsed) > 0 ||
  isDayClosePackageVisit(p) || isDayCloseCertificateVisit(p) || isDayCloseBarterVisit(p));
const isEligible = (entry, now = new Date()) => {
  if (!entry || entry.kind !== 'visit' || !OPEN_STATUSES.includes(entry.status) ||
      entry.visitId || entry.date < AUTO_ACCRUAL_FROM || !entry.payload) return false;
  const p = payloadFor(entry);
  if (p.recordType === 'operation' || p.visitId || hasAssetOrBarter(p)) return false;
  // Calendar data is authoritative; only explicit, valid monetary terms qualify.
  const duration = getDuration(p);
  const start = warsawStart(entry.date, entry.time);
  if (!Number.isInteger(duration) || duration <= 0 || duration > 1440 ||
      !Number.isFinite(start) || !finiteNumber(p.amount) || Number(p.amount) < 0 ||
      (p.discount != null && p.discount !== '' && (!finiteNumber(p.discount) || Number(p.discount) < 0 || Number(p.discount) > 100))) return false;
  return start + duration * 60_000 <= now.getTime();
};

const pendingWhere = (id) => ({calendarEntryId: id, visitId: null});
const pendingEarnings = (tx, id) => tx.employeeEarning.findMany({where: pendingWhere(id)});
const snapshotData = ({employeeId, amount, actualPrice, commissionPercent, sourceType}) =>
  ({employeeId, amount, actualPrice, commissionPercent, sourceType});

const audit = (tx, req, action, before, after) => recordAuditLog(tx, req, {
  action, before, after, entity: 'EmployeeEarning', entityId: (after ?? before).id,
});

const accrueCalendarEarnings = async (tx, entry, now = new Date(), req = null) => {
  if (!isEligible(entry, now) || await findLinkedCalendarVisit(tx, entry)) return [];
  const existing = await pendingEarnings(tx, entry.id);
  if (existing.length) return existing;
  await assertPaymentDaysOpen(tx, [entry.date]);
  const snapshots = await buildEmployeeEarningSnapshots(tx, {payload: payloadFor(entry)}, [], {
    strictParticipants: true, scheduledBasis: true,
  });
  const result = [];
  for (const snapshot of snapshots) {
    // Keep a zero owner snapshot for pair integrity, but payout APIs exclude zero amounts.
    const earning = await tx.employeeEarning.create({data: {...snapshotData(snapshot), calendarEntryId: entry.id}});
    await audit(tx, req, 'auto accrue calendar earning', null, earning);
    result.push(earning);
  }
  return result;
};

const paidConflict = () => stateConflictError('Начисление за этот визит уже выплачено. Отмените выплату перед изменением записи.');
const removePendingCalendarEarnings = async (tx, req, entry) => {
  const earnings = await pendingEarnings(tx, entry.id);
  if (!earnings.length) return;
  if (earnings.some((earning) => earning.payoutId)) throw paidConflict();
  await assertPaymentDaysOpen(tx, [entry.date]);
  for (const earning of earnings) {
    await mutateUnpaidEarning(tx, earning);
    await audit(tx, req, 'reverse calendar earning', earning, null);
  }
};

// Note and receipt method changes are not changes to work performed. Compare
// only the appointment's earning terms, including explicit pair participants.
const workTerms = (entry) => {
  const p = payloadFor(entry);
  const identity = (id,name) => Number(id)>0 ? String(Number(id)) : String(name ?? '').trim().toLowerCase();
  const participants = Array.isArray(p.parallelEmployees ?? p.employees)
    ? (p.parallelEmployees ?? p.employees).map((person) => [identity(person.employeeId,person.name ?? person.master),Number(person.shareAmount || 0)])
      .sort((a,b)=>a[0].localeCompare(b[0])) : [];
  return JSON.stringify([
    entry.date, entry.time, getDuration(p), identity(p.clientId,p.client), identity(p.serviceId,p.service),
    identity(p.employeeId,p.master), identity(p.secondaryEmployeeId,p.secondaryMaster),
    participants, Number(p.parallelParticipants || 1), Boolean(p.isParallel), p.secondMasterMode || "",
    Number(p.amount), Number(p.discount || 0),
  ]);
};

const reconcileCalendarEarnings = async (tx, req, before, after, now = new Date()) => {
  const existing = await pendingEarnings(tx, before.id);
  if (!existing.length) return;
  if (!isEligible(after, now)) {
    const p = payloadFor(after);
    const start = warsawStart(after.date, after.time);
    const duration = getDuration(p);
    if (after.kind === 'visit' && OPEN_STATUSES.includes(after.status) && !hasAssetOrBarter(p) &&
        (!Number.isFinite(start) || !Number.isInteger(duration) || duration <= 0 ||
          (start + duration * 60_000 <= now.getTime() && after.date >= AUTO_ACCRUAL_FROM))) {
      throw Object.assign(new Error('Проверьте время, длительность и стоимость визита перед изменением начислений.'), {status:422});
    }
    await removePendingCalendarEarnings(tx, req, before);
    return;
  }
  if (workTerms(before) === workTerms(after)) return;
  if (existing.some((earning) => earning.payoutId)) throw paidConflict();
  await assertPaymentDaysOpen(tx, [before.date, after.date]);
  const durationChanged = getDuration(before.payload) !== getDuration(after.payload);
  const serviceChanged = (before.payload.serviceId ?? before.payload.service) !== (after.payload.serviceId ?? after.payload.service);
  // A duration/service change needs the new pair rate; preserve original percentage.
  const basis = durationChanged || serviceChanged ? existing.map((earning) => ({...earning, actualPrice: null})) : existing;
  const snapshots = await buildEmployeeEarningSnapshots(tx, {payload: payloadFor(after)}, basis, {
    strictParticipants: true, scheduledBasis: true,
  });
  for (const earning of existing) {
    if (!snapshots.some((s) => s.employeeId === earning.employeeId)) {
      await mutateUnpaidEarning(tx, earning);
      await audit(tx, req, 'reverse calendar earning', earning, null);
    }
  }
  for (const snapshot of snapshots) {
    const earning = existing.find((e) => e.employeeId === snapshot.employeeId);
    const data = snapshotData(snapshot);
    const result = earning ? await mutateUnpaidEarning(tx, earning, data) :
      await tx.employeeEarning.create({data: {...data, calendarEntryId: after.id}});
    await audit(tx, req, 'reconcile calendar earning', earning ?? null, result);
  }
};

const settledEarningEdit = async (tx, before, after, visitId) => {
  const earnings = await tx.employeeEarning.findMany({where: {calendarEntryId: before.id, visitId}});
  if (!earnings.length) return {tracked:false, changed:false, pairBasisChanged:false};
  const changed = workTerms(before) !== workTerms(after);
  if (changed && earnings.some((earning) => earning.payoutId)) throw paidConflict();
  if (changed) await assertPaymentDaysOpen(tx, [before.date, after.date]);
  const pairBasisChanged = getDuration(before.payload) !== getDuration(after.payload) ||
    (before.payload.serviceId ?? before.payload.service) !== (after.payload.serviceId ?? after.payload.service);
  return {tracked:true, changed, pairBasisChanged};
};

// Called in the same serializable completion transaction, before creating the
// financial record. A worker needn't have run yet for the settled price to be
// consistent. Skip automatic snapshots for ambiguous/invalid source terms;
// the existing manual settlement path retains its own validation.
const accrueBeforeSettlement = async (tx, req, entry, now = new Date()) => {
  if (!isEligible(entry, now)) return;
  try {
    await accrueCalendarEarnings(tx, entry, now, req);
  } catch (error) {
    if (error.status !== 422) throw error;
  }
};

// Transfer source without recreating rows, including already-paid wages.
// The existing settlement service verifies paid totals and rejects conflicts.
const attachCalendarEarningsToVisit = async (tx, req, entry, visit) => {
  const earnings = await pendingEarnings(tx, entry.id);
  if (!earnings.length) return;
  if (earnings.some((e) => e.payoutId)) {
    const snapshots = await buildEmployeeEarningSnapshots(tx, visit, earnings);
    for (const earning of earnings.filter((e) => e.payoutId)) {
      const expected = snapshots.find((snapshot) => snapshot.employeeId === earning.employeeId);
      if (!expected) throw paidConflict();
      try { assertPaidEarningUnchanged(earning, expected); } catch (error) {
        if (error.status === 409) throw paidConflict();
        throw error;
      }
    }
  }
  const updated = await tx.employeeEarning.updateMany({where: pendingWhere(entry.id), data: {visitId: visit.id}});
  if (updated.count !== earnings.length) throw stateConflictError('Начисления изменились, обновите страницу и повторите.');
  for (const earning of earnings) await audit(tx, req, 'attach calendar earning to settled visit', earning, {...earning, visitId: visit.id});
};

const runCalendarEarnings = async (database, now = new Date()) => {
  const date = warsawTime.format(now).split(' ')[0];
  const entries = await database.calendarEntry.findMany({
    where: {kind: 'visit', status: {in: OPEN_STATUSES}, date: {gte: AUTO_ACCRUAL_FROM, lte: date},
      visitId: null, employeeEarnings: {none: {}}},
    select: {id: true, kind: true, date: true, time: true, status: true, visitId: true, payload: true},
  });
  const result = {accrued: 0, skipped: 0, errors: 0};
  for (const entry of entries.filter((entry) => isEligible(entry, now))) {
    try {
      const earnings = await runSerializableTransaction(async (tx) => {
        const current = await tx.calendarEntry.findUnique({where: {id: entry.id}});
        return accrueCalendarEarnings(tx, current, now);
      }, database);
      result.accrued += earnings.length;
    } catch (error) {
      // Invalid/ambiguous staff assignment or closed accounting day: no guessed
      // wages, no writes. Leave it to explicit settlement or data correction.
      if (error.status === 422 || error.status === 409 || error.code === 'P2002') result.skipped++;
      else {
        result.errors++;
        await recordErrorEvent(database, {error, context: {calendarEntryId: entry.id}, source: 'calendar-earnings'});
      }
    }
  }
  return result;
};

let timer, running, lastRunAt = null, lastError = null, skipped = 0;
const getCalendarEarningsWorkerStatus = () => ({active:Boolean(timer),lastRunAt,lastError,skipped});
const startCalendarEarningsWorker = (database) => {
  if (timer) return;
  const tick = () => {
    if (running) return;
    running = runCalendarEarnings(database).then((result) => {
      lastRunAt = new Date().toISOString();
      lastError = result.errors ? 'Automatic payroll accrual failed for some appointments' : null;
      skipped = result.skipped;
    }).catch((error) => {
      lastRunAt = new Date().toISOString();
      lastError = 'Automatic payroll accrual cycle failed';
      return recordErrorEvent(database, {error, source: 'calendar-earnings'});
    }).finally(() => { running = undefined; });
  };
  timer = setInterval(tick, 30_000);
  timer.unref();
  tick();
};
const stopCalendarEarningsWorker = async () => {
  clearInterval(timer);
  timer = undefined;
  await running;
};

module.exports = {
  AUTO_ACCRUAL_FROM, isEligible, accrueCalendarEarnings, removePendingCalendarEarnings,
  reconcileCalendarEarnings, settledEarningEdit, accrueBeforeSettlement, attachCalendarEarningsToVisit,
  runCalendarEarnings, getCalendarEarningsWorkerStatus, startCalendarEarningsWorker, stopCalendarEarningsWorker,
};
