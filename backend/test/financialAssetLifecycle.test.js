const test = require('node:test');
const assert = require('node:assert/strict');
const {
  normalizeCertificateStatus,
  normalizeClientPackageStatus,
  resolveCertificateStatus,
  resolveClientPackageStatus,
} = require('../domain/financialAssetLifecycle');

test('financial asset statuses normalize known aliases and reject arbitrary values', () => {
  assert.equal(normalizeClientPackageStatus('paused'), 'Пауза');
  assert.equal(normalizeCertificateStatus('redeemed'), 'Погашен');
  assert.throws(() => normalizeClientPackageStatus('unknown'), /Unknown financial asset status/);
  assert.throws(() => normalizeCertificateStatus('unknown'), /Unknown financial asset status/);
});

test('package status follows its remaining visit balance', () => {
  assert.equal(resolveClientPackageStatus(0, 'Активен'), 'Архив');
  assert.equal(resolveClientPackageStatus(2, 'Архив'), 'Активен');
  assert.equal(resolveClientPackageStatus(2, 'Пауза'), 'Пауза');
});

test('certificate status follows its remaining money balance', () => {
  assert.equal(resolveCertificateStatus(0, 500, 'Активен'), 'Погашен');
  assert.equal(resolveCertificateStatus(250, 500, 'Активен'), 'Частично');
  assert.equal(resolveCertificateStatus(500, 500, 'Просрочен'), 'Активен');
});

test('certificate sale derives its amount from the certificate and splits the day-close totals', () => {
  const {buildCertificateSaleVisit} = require('../services/certificateSale');
  const {buildServerDayCloseJournal} = require('../utils/financeHelpers');
  const certificate = {id: 7, nominal: 150, clientId: 3, payment: 'Наличные + карта',
    purchaseDate: '16.12.2026', payload: {cashAmount: 50, cardAmount: 100}};
  const sale = buildCertificateSaleVisit(certificate, {amount: 1, extra: 2});
  assert.equal(sale.extra, 150);
  assert.equal(sale.clientId, 3);
  assert.equal(sale.date, '2026-12-16');
  const summary = buildServerDayCloseJournal({visits: [sale]});
  assert.equal(summary.cashReceived, 50);
  assert.equal(summary.cardReceived, 100);
  assert.equal(summary.receivedRevenue, 150);
  assert.throws(() => buildCertificateSaleVisit({...certificate, nominal: 120}), {status: 422});
});
