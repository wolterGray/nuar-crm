const assert = require('node:assert/strict');
const {test} = require('node:test');
const {
  buildEmployeeEarningSnapshots,
  buildPackageSaleEarningSnapshot,
  isCompletedEarningEligibleVisit,
} = require('../services/employeeEarningsService');
const {buildServerDayCloseJournal, buildServerPayrollReport} = require('../utils/financeHelpers');

test('package visit never creates a massage earning', async () => {
  const visit = {
    id: 91,
    payload: {
      master: 'Max',
      packageUsageId: 12,
      payment: 'Пакет',
      status: 'completed',
    },
  };

  assert.equal(isCompletedEarningEligibleVisit(visit.payload), false);
  assert.deepEqual(await buildEmployeeEarningSnapshots({}, visit), []);
});

test('package sale creates one commission for its seller', async () => {
  const employee = {commissionRate: 40, id: 7, name: 'Max'};
  const tx = {
    employee: {
      findUnique: async ({where}) => where.id === employee.id ? employee : null,
    },
  };
  const snapshot = await buildPackageSaleEarningSnapshot(tx, {
    employeeId: employee.id,
    id: 12,
    price: 1000,
  });

  assert.equal(snapshot.employeeId, employee.id);
  assert.equal(String(snapshot.actualPrice), '1000');
  assert.equal(String(snapshot.commissionPercent), '40');
  assert.equal(String(snapshot.amount), '400');
  assert.equal(snapshot.sourceType, 'PACKAGE_SALE');
});

test('payroll summary pays package sale but not package massage', () => {
  const report = buildServerPayrollReport({
    clientPackages: [{
      id: 11,
      employeeId: 2,
      price: 1000,
      purchaseDate: '2026-10-02',
      payload: {master: 'Max', commissionRate: 40},
    }],
    employeeId: 2,
    employees: [{id: 2, name: 'Max', commissionRate: 40, payload: {}}],
    endDate: '2026-10-31',
    startDate: '2026-10-01',
    visits: [{
      id: 21,
      payload: {
        amount: 250,
        client: 'Client',
        date: '2026-10-03',
        master: 'Max',
        packageUsageId: 11,
        payment: 'Пакет',
        status: 'completed',
      },
    }],
  });

  assert.equal(report.totals.packageVisitPayout, 0);
  assert.equal(report.totals.servicePayout, 0);
  assert.equal(report.totals.packageSalePayout, 400);
  assert.equal(report.totals.totalPayout, 400);
});

test('shift profit uses recorded visit and sale earnings, with estimates for legacy records', () => {
  const employees = [{id: 1, name: 'Max', commissionRate: 40}];
  const visits = [
    {id: 1, amount: 400, service: 'Masaż dla dwojga'},
    {id: 2, amount: 100},
    {id: 3, amount: 200, packageUsageId: 99, payment: 'Пакет'},
    {id: 4, amount: 100, payment: 'Бартер'},
    {id: 5, amount: 100},
  ].map((visit) => ({master: 'Max', status: 'completed', payment: 'Cash', ...visit}));
  const clientPackages = [
    {id: 1, price: 250},
    {id: 2, price: 100},
    {id: 3, price: 100},
  ].map((item) => ({master: 'Max', payment: 'Cash', ...item}));

  const journal = buildServerDayCloseJournal({
    employees,
    visits,
    clientPackages,
    visitEarnings: new Map([[1, 145.67], [2, 0], [3, 500], [4, 500]]),
    packageSaleEarnings: new Map([[1, 100.25], [2, 0]]),
  });

  assert.equal(journal.receivedRevenue, 1050);
  assert.equal(journal.cashReceived, 1050);
  assert.equal(journal.netProfit, 724.08);
});
