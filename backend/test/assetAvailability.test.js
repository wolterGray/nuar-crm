const test = require('node:test');
const assert = require('node:assert/strict');
const {assertAssetRedeemable, assertAssetSaleDates, assertPackageSaleAmounts, assertCertificateCoverage, resolveRestoredPackageStatus, resolveRestoredCertificateStatus} = require('../services/assetAvailability');

test('stopped, archived and expired assets cannot be redeemed', () => {
  const visit = {date:'30.12.2026'};
  for (const status of ['Пауза','Архив','Закончился']) assert.throws(() => assertAssetRedeemable({status},'package',visit), {status:409});
  for (const status of ['Просрочен','Архив','Погашен']) assert.throws(() => assertAssetRedeemable({status},'certificate',visit), {status:409});
  assert.throws(() => assertAssetRedeemable({expiryDate:'29.12.2026'},'certificate',visit), {status:409});
  assert.throws(() => assertAssetRedeemable({expiryDate:'2026-02-31'},'package',visit), {status:409});
});
test('date of service controls explicit validity; inclusive expiry and no expiry are allowed', () => {
  assert.doesNotThrow(() => assertAssetRedeemable({status:'Активен',purchaseDate:'01.12.2026',expiryDate:'30.12.2026'},'package',{date:'2026-12-30'}));
  assert.doesNotThrow(() => assertAssetRedeemable({status:'Частично',payload:{expiryDate:'2027-01-30'}},'certificate',{date:'2026-12-30'}));
  assert.doesNotThrow(() => assertAssetRedeemable({},'package',{date:'2026-12-30'}));
  assert.throws(() => assertAssetRedeemable({purchaseDate:'31.12.2026'},'package',{date:'2026-12-30'}), {status:409});
});
test('require actual sale date, correct period and explicit valid package amount and counts', () => {
  assert.throws(() => assertAssetSaleDates('', ''), {status:422});
  assert.throws(() => assertAssetSaleDates('2026-12-30','2026-12-29'), {status:422});
  assert.doesNotThrow(() => assertAssetSaleDates('30.12.2026','30.12.2026'));
  assert.doesNotThrow(() => assertAssetSaleDates('30.12.2026',''));
  assert.doesNotThrow(() => assertPackageSaleAmounts({price:3590,totalVisits:10,remainingVisits:10,payment:'Карта'}));
  assert.doesNotThrow(() => assertPackageSaleAmounts({price:0,totalVisits:1,remainingVisits:1}));
  for (const price of ['', 'NaN', null, -1, 0.001]) assert.throws(() => assertPackageSaleAmounts({price,totalVisits:10,remainingVisits:10}), {status:422});
  assert.throws(() => assertPackageSaleAmounts({price:900,totalVisits:10,remainingVisits:11}), {status:422});
  assert.throws(() => assertPackageSaleAmounts({price:900,totalVisits:10,remainingVisits:10,payment:'Наличные + карта',cashAmount:100,cardAmount:100}), {status:422});
});
test('certificate-only payment must cover the agreed discounted service in full', () => {
  const visit = {payment:'Сертификат',amount:350,discount:20};
  assert.doesNotThrow(() => assertCertificateCoverage(visit,280));
  assert.throws(() => assertCertificateCoverage(visit,200), {status:422});
  assert.throws(() => assertCertificateCoverage(visit,350), {status:422});
  assert.throws(() => assertCertificateCoverage(visit,280.001), {status:422});
  assert.doesNotThrow(() => assertCertificateCoverage({...visit,packageUsageId:2},80));
});
test('reversals restore balance but preserve an explicit pause or archive', () => {
  assert.equal(resolveRestoredPackageStatus({status:'Архив',remainingVisits:0},1),'Активен');
  assert.equal(resolveRestoredPackageStatus({status:'Архив',remainingVisits:2},3),'Архив');
  assert.equal(resolveRestoredPackageStatus({status:'Пауза',remainingVisits:2},3),'Пауза');
  assert.equal(resolveRestoredCertificateStatus({status:'Архив'},100,200),'Архив');
  assert.equal(resolveRestoredCertificateStatus({status:'Просрочен'},100,200),'Просрочен');
  assert.equal(resolveRestoredCertificateStatus({status:'Погашен'},100,200),'Частично');
});
