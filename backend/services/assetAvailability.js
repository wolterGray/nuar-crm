const {normalizeDayCloseDate, normalizeDayClosePaymentMethod, dayCloseToFinanceNumber, objectPayload} = require('../utils/financeHelpers');
const {isValidShiftDate, getWarsawBusinessDate, isExplicitCashAmount} = require('./dayCloseControl');
const {CLIENT_PACKAGE_STATUS, CERTIFICATE_STATUS, normalizeClientPackageStatus, normalizeCertificateStatus, resolveClientPackageStatus, resolveCertificateStatus} = require('../domain/financialAssetLifecycle');

const assetConflict = (message) => Object.assign(new Error(message), {status: 409, code: 'ASSET_UNAVAILABLE'});
const invalid = (message) => Object.assign(new Error(message), {status: 422});
const getAssetDate = (asset, field) => asset?.[field] ?? objectPayload(asset?.payload)[field];

const assertAssetRedeemable = (asset, kind, visit, now = new Date()) => {
  const certificate = kind === 'certificate';
  const label = certificate ? 'Сертификат' : 'Абонемент';
  const status = certificate
    ? normalizeCertificateStatus(getAssetDate(asset, 'status'), CERTIFICATE_STATUS.ACTIVE)
    : normalizeClientPackageStatus(getAssetDate(asset, 'status'), CLIENT_PACKAGE_STATUS.ACTIVE);
  const allowed = certificate
    ? [CERTIFICATE_STATUS.ACTIVE, CERTIFICATE_STATUS.PARTIAL]
    : [CLIENT_PACKAGE_STATUS.ACTIVE];
  if (!allowed.includes(status)) throw assetConflict(`${label}: статус «${status}». Возобновите или продлите его перед списанием.`);

  const supplied = normalizeDayCloseDate(visit?.date || visit?.inputDate);
  const date = supplied || getWarsawBusinessDate(now);
  if (!isValidShiftDate(date)) throw invalid('Укажите корректную дату визита');
  const rawPurchase = getAssetDate(asset, 'purchaseDate');
  const rawExpiry = getAssetDate(asset, 'expiryDate');
  const purchase = normalizeDayCloseDate(rawPurchase);
  const expiry = normalizeDayCloseDate(rawExpiry);
  if (purchase && !isValidShiftDate(purchase)) throw assetConflict(`${label}: проверьте дату покупки.`);
  if (expiry && !isValidShiftDate(expiry)) throw assetConflict(`${label}: проверьте срок действия.`);
  if (purchase && date < purchase) throw assetConflict(`${label} ещё не был приобретён на дату визита.`);
  if (expiry && date > expiry) throw assetConflict(`${label} просрочен. Продлите срок действия перед списанием.`);
};

const assertAssetSaleDates = (purchaseValue, expiryValue, {requirePurchase = true} = {}) => {
  const purchase = normalizeDayCloseDate(purchaseValue);
  const expiry = normalizeDayCloseDate(expiryValue);
  if ((requirePurchase || purchase) && !isValidShiftDate(purchase)) throw invalid('Укажите корректную дату продажи.');
  if (expiry && (!isValidShiftDate(expiry) || (purchase && expiry < purchase))) throw invalid('Срок действия не может быть раньше даты продажи.');
};

const assertPackageSaleAmounts = (body) => {
  const rawPrice = body.price;
  const rawTotal = body.totalVisits;
  const rawRemaining = body.remainingVisits;
  if (!isExplicitCashAmount(rawPrice)) throw invalid('Укажите фактическую сумму продажи пакета.');
  const validCount = (value) => (typeof value === 'string' || typeof value === 'number') && String(value).trim() !== '' && Number.isSafeInteger(Number(value));
  if (!validCount(rawTotal) || Number(rawTotal) <= 0 || !validCount(rawRemaining) || Number(rawRemaining) < 0 || Number(rawRemaining) > Number(rawTotal)) {
    throw invalid('Укажите корректное общее количество и остаток визитов.');
  }
  if (body.payment === 'Наличные + карта') {
    if (!isExplicitCashAmount(body.cashAmount) || !isExplicitCashAmount(body.cardAmount) ||
      Math.round(Number(body.cashAmount) * 100) + Math.round(Number(body.cardAmount) * 100) !== Math.round(Number(rawPrice) * 100)) {
      throw invalid('Наличные и карта должны совпадать с суммой продажи.');
    }
  }
};

const assertCertificateCoverage = (visit, amountUsed) => {
  if (!isExplicitCashAmount(amountUsed)) throw invalid('Сумма списания сертификата должна быть указана с точностью до грошей.');
  // Existing explicit package+certificate combinations have separate debit terms.
  if (normalizeDayClosePaymentMethod(visit?.payment) !== 'certificate' ||
      visit?.packageUsageId || Number(visit?.packageSessionsUsed) > 0) return;
  const gross = dayCloseToFinanceNumber(visit.amount);
  const discount = dayCloseToFinanceNumber(visit.discount);
  const expected = Math.round(Math.max(0, gross * (1 - discount / 100)) * 100);
  if (expected <= 0 || Math.round(dayCloseToFinanceNumber(amountUsed) * 100) !== expected) {
    throw invalid('Сертификат должен покрывать согласованную стоимость визита. Проверьте сумму или оформите доплату отдельно.');
  }
};

const resolveRestoredPackageStatus = (asset, balance) => {
  const status = normalizeClientPackageStatus(getAssetDate(asset, 'status'), CLIENT_PACKAGE_STATUS.ACTIVE);
  if (Number(asset.remainingVisits) > 0 && [CLIENT_PACKAGE_STATUS.ARCHIVED, CLIENT_PACKAGE_STATUS.FINISHED].includes(status)) return status;
  return resolveClientPackageStatus(balance, status);
};

const resolveRestoredCertificateStatus = (asset, balance, nominal) => {
  const status = normalizeCertificateStatus(getAssetDate(asset, 'status'), CERTIFICATE_STATUS.ACTIVE);
  if ([CERTIFICATE_STATUS.ARCHIVED, CERTIFICATE_STATUS.EXPIRED].includes(status)) return status;
  return resolveCertificateStatus(balance, nominal, status);
};

module.exports = {assertAssetRedeemable, assertAssetSaleDates, assertPackageSaleAmounts, assertCertificateCoverage, resolveRestoredPackageStatus, resolveRestoredCertificateStatus};
