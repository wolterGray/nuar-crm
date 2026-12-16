const {getVisitPayloadForDayClose, normalizeDayCloseDate, objectPayload} = require('../utils/financeHelpers');

const positiveId = (value) => {
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
};

const getClientReference = (record, role = 'client') => {
  const payload = objectPayload(record?.payload);
  const related = record?.[role];
  const names = [record?.[`${role}Name`], related?.name, related, payload[`${role}Name`], payload[role]?.name, payload[role]];
  return {
    id: positiveId(record?.[`${role}Id`]) ?? positiveId(payload[`${role}Id`]),
    name: names.find((name) => typeof name === 'string' && name.trim())?.trim() ?? '',
  };
};

const clientByName = (tx, name) => tx.client.findMany({
  where: {name: {equals: name, mode: 'insensitive'}},
  select: {id: true},
  take: 2,
});

const resolveClientReferenceId = async (tx, reference) => {
  if (reference.id || !reference.name) return reference.id;
  const matches = await clientByName(tx, reference.name);
  return matches.length === 1 ? matches[0].id : null;
};

const hasIdentity = (reference) => Boolean(reference.id || reference.name);

async function matchesVisitClient(tx, first, second) {
  if (first.id && second.id) return first.id === second.id;
  if (!hasIdentity(first) || !hasIdentity(second)) return !hasIdentity(first) && !hasIdentity(second);
  if (!first.id && !second.id) {
    if (first.name.toLowerCase() !== second.name.toLowerCase()) return false;
    return (await clientByName(tx, first.name)).length < 2;
  }
  const [firstId, secondId] = await Promise.all([
    resolveClientReferenceId(tx, first),
    resolveClientReferenceId(tx, second),
  ]);
  return Boolean(firstId && firstId === secondId);
}

async function assertAssetClient(tx, visit, asset, kind) {
  const client = getClientReference(visit);
  const owners = [getClientReference(asset)];
  if (kind === 'certificate') owners.push(getClientReference(asset, 'recipient'));
  const identifiedOwners = owners.filter(hasIdentity);
  // Older imported assets without client details remain usable.
  if (!identifiedOwners.length) return;
  for (const owner of identifiedOwners) {
    if (await matchesVisitClient(tx, client, owner)) return;
  }
  const message = kind === 'certificate'
    ? 'Сертификат закреплён за другим покупателем или получателем'
    : 'Абонемент принадлежит другому клиенту';
  throw Object.assign(new Error(message), {code: 'VISIT_ASSET_CLIENT_MISMATCH', status: 409});
}

async function syncVisitPaymentClient(tx, booking, visitPayload) {
  const bookedClient = getClientReference(booking);
  const requestedClient = getClientReference(visitPayload);
  if (!hasIdentity(bookedClient)) return;
  if (hasIdentity(requestedClient) && !(await matchesVisitClient(tx, bookedClient, requestedClient))) {
    throw Object.assign(new Error('Клиент оплаты должен совпадать с клиентом в календаре'),
      {code: 'VISIT_ASSET_CLIENT_MISMATCH', status: 409});
  }
  if (bookedClient.id) visitPayload.clientId = bookedClient.id;
  if (!requestedClient.name && bookedClient.name) visitPayload.client = bookedClient.name;
}

const normalizedPaymentName = (payload) =>
  String(payload?.payment ?? '').trim().toLowerCase();

const isPackageCompletePayment = (payload) => {
  const payment = normalizedPaymentName(payload);
  return (
    Boolean(payload?.packageUsageId) ||
    Number(payload?.packageSessionsUsed) > 0 ||
    payment.includes('пакет') ||
    payment.includes('pakiet') ||
    payment.includes('package')
  );
};

const isCertificateCompletePayment = (payload) => {
  const payment = normalizedPaymentName(payload);
  return (
    Boolean(payload?.certificateUsageId) ||
    Number(payload?.certificateAmountUsed) > 0 ||
    payment.includes('сертификат') ||
    payment.includes('certyfikat') ||
    payment.includes('certificate')
  );
};

const getAssetDebitTerms = (record) => {
  const visit = getVisitPayloadForDayClose(record);
  const usesPackage = isPackageCompletePayment(visit);
  const usesCertificate = isCertificateCompletePayment(visit);
  if (!usesPackage && !usesCertificate) return null;

  const client = getClientReference(record);
  return {
    date: normalizeDayCloseDate(visit.date),
    client: client.id ?? client.name.toLowerCase(),
    packageDebit: usesPackage ? [positiveId(visit.packageUsageId), Number(visit.packageSessionsUsed) || 1] : null,
    certificateDebit: usesCertificate ? [positiveId(visit.certificateUsageId), Number(visit.certificateAmountUsed) || 0] : null,
  };
};

const shouldUpdateVisitAssetDebits = (previous, next, financialChanged) => {
  const nextTerms = getAssetDebitTerms(next);
  // Imported visits can have active ledger entries without payment details in the payload.
  if (financialChanged && !nextTerms) return true;
  return JSON.stringify(getAssetDebitTerms(previous)) !== JSON.stringify(nextTerms);
};

function assertNoAssetPayment(payload) {
  const hasUsageDetails = Boolean(payload?.packageUsageId || payload?.certificateUsageId) ||
    Number(payload?.packageSessionsUsed) > 0 || Number(payload?.certificateAmountUsed) > 0;
  const usesAssetPayment = payload?.recordType !== 'operation' &&
    (isPackageCompletePayment(payload) || isCertificateCompletePayment(payload));
  if (hasUsageDetails || usesAssetPayment) {
    throw assetPaymentConflict();
  }
}

function assetPaymentConflict() {
  const error = new Error('Визит с оплатой пакетом или сертификатом нужно изменить через финансовый журнал');
  error.code = 'VISIT_ASSET_PAYMENT';
  error.status = 409;
  return error;
}

async function assertNoActiveAssetUsage(tx, visit) {
  if (!visit) return;
  assertNoAssetPayment({...visit.payload, recordType: visit.recordType ?? visit.payload?.recordType});
  const where = {visitId: visit.id, revertedAt: null};
  const [packageUsage, certificateUsage] = await Promise.all([
    tx.clientPackageUsage.findFirst({where, select: {id: true}}),
    tx.certificateUsage.findFirst({where, select: {id: true}}),
  ]);
  if (packageUsage || certificateUsage) throw assetPaymentConflict();
}

module.exports = {
  assertAssetClient,
  assertNoActiveAssetUsage,
  assertNoAssetPayment,
  isCertificateCompletePayment,
  isPackageCompletePayment,
  getClientReference,
  shouldUpdateVisitAssetDebits,
  matchesVisitClient,
  resolveClientReferenceId,
  syncVisitPaymentClient,
};
