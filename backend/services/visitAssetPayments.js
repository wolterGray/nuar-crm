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
  assertNoActiveAssetUsage,
  assertNoAssetPayment,
  isCertificateCompletePayment,
  isPackageCompletePayment,
};
