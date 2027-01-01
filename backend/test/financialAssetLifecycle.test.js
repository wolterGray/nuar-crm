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

test('day close splits mixed visits and package sales and protects recorded totals', async () => {
  const {buildServerDayCloseJournal} = require('../utils/financeHelpers');
  const {assertVisitShiftOpen, assertPackageSaleShiftOpen} = require('../services/closedShiftPayments');
  const visit = {payload: {date: '2034-05-01', status: 'completed', amount: 150,
    payment: 'Наличные + карта', cashAmount: 50, cardAmount: 100}};
  const pack = {purchaseDate: '2034-05-01', price: 250, payment: 'Наличные + карта',
    payload: {cashAmount: 100, cardAmount: 150}};
  const summary = buildServerDayCloseJournal({visits: [visit.payload], clientPackages: [
    {...pack, ...pack.payload},
  ]});
  assert.equal(summary.cashReceived, 150);
  assert.equal(summary.cardReceived, 250);
  assert.equal(summary.receivedRevenue, 400);

  const checks = [];
  const tx = {dayCloseRecord: {findFirst: async ({where}) => {
    checks.push(where.date.in);
    return where.date.in.includes('2034-05-01') ? {id: 1} : null;
  }}};
  const closed = {status: 409, code: 'PAYMENT_SHIFT_CLOSED'};
  assert.equal(await assertVisitShiftOpen(tx, visit, {payload: {...visit.payload, note: 'Metadata correction'}}), false);
  assert.deepEqual(checks, []);
  await assert.rejects(assertVisitShiftOpen(tx, visit, {payload: {...visit.payload, date: '2034-05-02'}}), closed);
  assert.deepEqual(checks[0], ['2034-05-01', '2034-05-02']);
  assert.equal(await assertVisitShiftOpen(tx, null, {payload: {...visit.payload, date: '2034-05-02'}}), true);
  assert.equal(await assertPackageSaleShiftOpen(tx, pack, {...pack, note: 'Metadata correction'}), false);
  const oldAssignment = {payload: {...visit.payload, employees: [{master: 'A', shareAmount: 100}]}};
  const newAssignment = {payload: {...oldAssignment.payload, employees: [{master: 'B', shareAmount: 100}]}};
  await assert.rejects(assertVisitShiftOpen(tx, oldAssignment, newAssignment), closed);
  await assert.rejects(assertPackageSaleShiftOpen(tx, pack, {...pack, payload: {cashAmount: 150, cardAmount: 100}}), closed);
});

test('shift totals retain legacy discounts and separate unallocated mixed receipts from cash', () => {
  const {buildServerDayCloseJournal, getVisitPayloadForDayClose} = require('../utils/financeHelpers');
  const visits = [
    {amount: 200, discount: 10, debt: 30, payment: 'Cash'},
    {amount: 200, paidAmount: 180, payment: 'Gotówka + karta', cashAmount: 60, cardAmount: 120, tip: 20, extra: 10},
    {amount: 100, paidAmount: 0, payment: 'Cash'},
    {amount: 100, paidAmount: 80, payment: 'Наличные + карта', cashAmount: 20, cardAmount: 10},
  ].map((payload) => getVisitPayloadForDayClose({payload: {...payload, status: 'completed'}}));
  const clientPackages = [{price: 250, payment: 'Наличные + карта', cashAmount: 100, cardAmount: 100}];

  const journal = buildServerDayCloseJournal({visits, clientPackages});

  assert.equal(journal.receivedRevenue, 690);
  assert.equal(journal.cashReceived, 210);
  assert.equal(journal.cardReceived, 120);
  assert.equal(journal.paymentsByMethod.mixed, 360);
  assert.equal(journal.paymentRecordsByMethod.mixed, 3);
});

test('day close correction preserves the journal and leaves unknown cash balances unavailable', () => {
  const {buildServerDayCloseAdjustment} = require('../utils/financeHelpers');
  const actual = {cashInDrawer: 175, cashWithdrawal: 20};
  const journal = {cashReceived: 200, netProfit: 120};
  const payload = {actual, journal, closedAt: '2026-12-16T18:00:00Z', expectedCash: 180, variance: -5};

  assert.deepEqual(buildServerDayCloseAdjustment({cash: 200, payload}, {note: 'Verified'}), {
    note: 'Verified',
    payload: {...payload, note: 'Verified'},
  });
  assert.deepEqual(
    buildServerDayCloseAdjustment({cash: 200, note: 'Verified', payload}, {actualCashInDrawer: 185}),
    {note: 'Verified', payload: {...payload, note: 'Verified', variance: 5, actual: {...actual, cashInDrawer: 185}}},
  );

  const legacy = buildServerDayCloseAdjustment({payload: {actual}}, {actualCashInDrawer: 185});
  assert.equal(legacy.payload.expectedCash, null);
  assert.equal(legacy.payload.variance, null);
  assert.equal(legacy.payload.actual.cashInDrawer, 185);
});

test('cash drawer expenses reduce expected cash exactly once, personal and card expenses do not', () => {
  const {buildServerDayCloseJournal, buildServerDayCloseRecordData, buildServerDayCloseAdjustment} = require('../utils/financeHelpers');
  const expense = (extra, payment, cashDrawerExpense) => ({
    recordType: 'operation', status: 'completed', amount: 0, service: 'Расход: аренда', extra, payment, cashDrawerExpense,
  });
  const journal = buildServerDayCloseJournal({visits: [
    {recordType: 'operation', status: 'completed', service: 'Прочее поступление', extra: 500, payment: 'Наличные'},
    expense(80, 'Наличные', true), expense(20, 'Наличные', false), expense(40, 'Карта', false),
    expense(10, 'Наличные', undefined),
  ]});
  assert.equal(journal.receivedRevenue, 500);
  assert.equal(journal.cashReceived, 500);
  assert.equal(journal.expenses, 150);
  assert.equal(journal.cashDrawerExpenses, 80);
  assert.equal(journal.netProfit, 350);
  assert.deepEqual(journal.expensePaymentsByMethod, {cash: 110, card: 40});
  const record = buildServerDayCloseRecordData({date: '2026-12-30', journal, actualCashInDrawer: 370, cashWithdrawal: 50});
  assert.equal(record.payload.expectedCash, 370);
  assert.equal(record.payload.variance, 0);
  const adjusted = buildServerDayCloseAdjustment(record, {actualCashInDrawer: 365});
  assert.equal(adjusted.payload.expectedCash, 370);
  assert.equal(adjusted.payload.variance, -5);
});

test('changing cash drawer source on a closed day is blocked, not silently rewritten', async () => {
  const {assertVisitShiftOpen} = require('../services/closedShiftPayments');
  const payload = {recordType: 'operation', status: 'completed', date: '2026-12-30', service: 'Расход: аренда', payment: 'Наличные', extra: 50, cashDrawerExpense: false};
  const tx = {dayCloseRecord: {findFirst: async () => ({id: 1})}};
  await assert.rejects(assertVisitShiftOpen(tx, {recordType: 'operation', payload}, {recordType: 'operation', payload: {...payload, cashDrawerExpense: true}}), {code: 'PAYMENT_SHIFT_CLOSED'});
});

test('day-close uses the complete saved paired ledger; estimates only missing participants', () => {
  const {buildServerDayCloseJournal} = require('../utils/financeHelpers');
  const employees = [{id: 1, name: 'A', commissionRate: 80}, {id: 2, name: 'B', commissionRate: 40}];
  const visit = {id: 1, status: 'completed', amount: 500, payment: 'Наличные', master: 'A', secondaryMaster: 'B', service: 'Masaż dla dwojga'};
  const partial = buildServerDayCloseJournal({employees, visits: [visit], visitEarnings: new Map([[1, [{employeeId: 1, amount: 80}]]])});
  assert.equal(partial.employeePayouts, 180);
  assert.equal(partial.provisionalPayoutCount, 1);
  assert.equal(partial.netProfit, 320);
  const full = buildServerDayCloseJournal({employees, visits: [visit], visitEarnings: new Map([[1, [{employeeId: 1, amount: 80}, {employeeId: 2, amount: 60}]]])});
  assert.equal(full.employeePayouts, 140);
  assert.equal(full.provisionalPayoutCount, 0);
  assert.equal(full.netProfit, 360);
});

test('day-close report adds standby cost exactly once without an external employee',()=>{
  const {buildServerDayCloseJournal} = require('../utils/financeHelpers');
  const visit={id:1,status:'completed',date:'2027-01-01',service:'Masaż dla dwojga',master:'Oksana',isParallel:true,parallelParticipants:2,secondMasterMode:'standby',standbyCompensation:120,amount:500,paidAmount:500,payment:'Наличные'};
  const report=buildServerDayCloseJournal({visits:[visit],visitEarnings:new Map([[1,80]])});
  assert.equal(report.employeePayouts,200);
  assert.equal(report.netProfit,300);
});
