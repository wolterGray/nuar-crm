const {validationError} = require('../utils/crudHelpers');
const {normalizeDayCloseDate, objectPayload} = require('../utils/financeHelpers');
const {getClientReference, matchesVisitClient} = require('./visitAssetPayments');

const CERTIFICATE_SALE_SERVICE = 'Продажа сертификата';
const isMixedCertificateSale = (payment) => String(payment ?? '').trim().toLowerCase() === 'наличные + карта';
const cents = (value) => Math.round(Number(value) * 100);

const certificateSaleTerms = (certificate) => {
  const payload = objectPayload(certificate.payload);
  const payment = certificate.payment || 'Не указано';
  const nominal = Number(certificate.nominal);
  const mixed = isMixedCertificateSale(payment);
  return {
    cashAmount: mixed ? Number(payload.cashAmount ?? 0) : 0,
    cardAmount: mixed ? Number(payload.cardAmount ?? 0) : 0,
    date: normalizeDayCloseDate(certificate.purchaseDate),
    nominal,
    payment,
  };
};

const buildCertificateSaleVisit = (certificate, existingPayload = {}) => {
  const {cashAmount, cardAmount, date, nominal, payment} = certificateSaleTerms(certificate);
  if (!(nominal > 0) || !Number.isFinite(nominal)) throw validationError('Certificate sale amount must be positive');
  const parsedDate = new Date(`${date}T00:00:00Z`);
  if (Number.isNaN(parsedDate.getTime()) || parsedDate.toISOString().slice(0, 10) !== date) {
    throw validationError('Укажите корректную дату продажи сертификата');
  }
  if (
    isMixedCertificateSale(payment) &&
    (!(cashAmount >= 0) || !(cardAmount >= 0) || cents(cashAmount) + cents(cardAmount) !== cents(nominal))
  ) throw validationError('Суммы наличных и карты должны совпадать с номиналом сертификата');
  const buyer = getClientReference(certificate);
  const payload = objectPayload(certificate.payload);
  return {
    ...existingPayload,
    amount: 0,
    cardAmount,
    cashAmount,
    certificateId: certificate.id,
    client: buyer.name,
    clientId: buyer.id,
    date,
    employeeId: certificate.employeeId ?? existingPayload.employeeId,
    extra: nominal,
    inputDate: normalizeDayCloseDate(date),
    master: payload.master ?? existingPayload.master,
    note: certificate.note,
    payment,
    recordType: 'operation',
    service: CERTIFICATE_SALE_SERVICE,
    status: 'completed',
  };
};

const saleLinkConflict = () => Object.assign(
  new Error('Продажу сертификата нужно менять из карточки сертификата'),
  {code: 'CERTIFICATE_SALE_LINKED', status: 409},
);

const getLinkedCertificateSale = async (tx, certificate) => {
  const saleVisitId = Number(certificate.saleVisitId ?? certificate.payload?.saleVisitId);
  if (!Number.isSafeInteger(saleVisitId) || saleVisitId <= 0) return null;
  const visit = await tx.visit.findUnique({where: {id: saleVisitId}});
  if (!visit) return null;

  const payload = objectPayload(visit.payload);
  const reverseId = Number(payload.certificateId);
  const matches = reverseId > 0
    ? reverseId === certificate.id
    : payload.service === CERTIFICATE_SALE_SERVICE &&
      await matchesVisitClient(tx, getClientReference(certificate), getClientReference(visit));
  if (visit.calendarEntryId || visit.recordType !== 'operation' || !matches) throw saleLinkConflict();
  return visit;
};

const assertVisitIsNotCertificateSale = async (tx, visit) => {
  if (!visit) return;
  const linked = await tx.certificate.findFirst({
    where: {OR: [
      {saleVisitId: visit.id},
      {payload: {path: ['saleVisitId'], equals: visit.id}},
      {payload: {path: ['saleVisitId'], equals: String(visit.id)}},
    ]},
    select: {id: true},
  });
  if (linked) throw saleLinkConflict();
};

const assertCertificateSaleDaysOpen = async (tx, ...dates) => {
  const normalized = [...new Set(dates.map(normalizeDayCloseDate).filter(Boolean))];
  if (!normalized.length) return;
  const closed = await tx.dayCloseRecord.findFirst({
    where: {date: {in: normalized}},
    select: {id: true},
  });
  if (closed) {
    throw Object.assign(new Error('Смена закрыта. Откройте её перед правкой продажи сертификата.'),
      {code: 'CERTIFICATE_SALE_SHIFT_CLOSED', status: 409});
  }
};

module.exports = {
  assertCertificateSaleDaysOpen,
  assertVisitIsNotCertificateSale,
  buildCertificateSaleVisit,
  certificateSaleTerms,
  getLinkedCertificateSale,
  isMixedCertificateSale,
};
