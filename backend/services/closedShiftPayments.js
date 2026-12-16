const {
  buildServerDayCloseJournal,
  dayCloseToFinanceNumber,
  getDayCloseDiscountedAmount,
  getPackagePayloadForDayClose,
  getVisitPayloadForDayClose,
  isDayCloseCompletedVisit,
  normalizeDayCloseDate,
  normalizeDayCloseText,
} = require('../utils/financeHelpers');

const assertPaymentDaysOpen = async (tx, dates, code = 'PAYMENT_SHIFT_CLOSED') => {
  const normalized = [...new Set(dates.map(normalizeDayCloseDate).filter(Boolean))];
  if (!normalized.length) return;
  const closed = await tx.dayCloseRecord.findFirst({
    where: {date: {in: normalized}},
    select: {id: true},
  });
  if (closed) {
    throw Object.assign(new Error('Смена закрыта. Откройте её перед изменением оплаты.'), {code, status: 409});
  }
};

const visitImpact = (record) => {
  if (!record) return null;
  const visit = getVisitPayloadForDayClose(record);
  const date = normalizeDayCloseDate(visit.date);
  if (!date || !isDayCloseCompletedVisit(visit)) return null;

  return {
    date,
    journal: buildServerDayCloseJournal({visits: [visit]}),
    service: normalizeDayCloseText(visit.service),
    masters: [Number(visit.employeeId) || null, visit.master, visit.secondaryMaster],
    isParallel: Boolean(visit.isParallel),
    parallelParticipants: Number(visit.parallelParticipants) || 1,
    discountedAmount: getDayCloseDiscountedAmount(visit),
    participants: (Array.isArray(visit.parallelEmployees) ? visit.parallelEmployees : [])
      .map((participant) => [
        Number(participant?.employeeId) || null,
        normalizeDayCloseText(participant?.name),
        dayCloseToFinanceNumber(participant?.shareAmount),
      ]),
    assetUsage: [
      Number(visit.packageUsageId) || null,
      dayCloseToFinanceNumber(visit.packageSessionsUsed),
      Number(visit.certificateUsageId) || null,
      dayCloseToFinanceNumber(visit.certificateAmountUsed),
    ],
    clientId: Number(visit.clientId) || null,
  };
};

const packageImpact = (record) => {
  if (!record) return null;
  const item = getPackagePayloadForDayClose(record);
  const date = normalizeDayCloseDate(item.purchaseDate);
  if (!date) return null;
  return {
    date,
    journal: buildServerDayCloseJournal({clientPackages: [item]}),
    clientId: record.clientId ?? null,
    employeeId: record.employeeId ?? null,
    master: item.master ?? null,
    totalVisits: Number(item.totalVisits) || 0,
  };
};

const assertImpactChangeAllowed = async (tx, before, after) => {
  if (JSON.stringify(before) === JSON.stringify(after)) return;
  await assertPaymentDaysOpen(tx, [before?.date, after?.date]);
};

const assertVisitShiftOpen = (tx, before, after = null) =>
  assertImpactChangeAllowed(tx, visitImpact(before), visitImpact(after));

const assertPackageSaleShiftOpen = (tx, before, after = null) =>
  assertImpactChangeAllowed(tx, packageImpact(before), packageImpact(after));

module.exports = {assertPackageSaleShiftOpen, assertPaymentDaysOpen, assertVisitShiftOpen};
