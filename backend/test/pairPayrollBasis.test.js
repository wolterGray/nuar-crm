const assert = require('node:assert/strict');
const {test} = require('node:test');
const {resolvePairPayrollBasis} = require('../domain/pairPayrollBasis');
const {buildEmployeeEarningSnapshots, syncEmployeeEarningForCompletedVisit} = require('../services/employeeEarningsService');
const {buildServerDayCloseJournal} = require('../utils/financeHelpers');

const standard = {id: 5, name: 'Masaż klasyczny', variants: [{duration: 60, price: 200}, {duration: 90, price: 280}, {duration: 120, price: 340}], payload: {assignedEmployeeIds: ['1']}};
const other = {id: 6, name: 'Masaż klasyczny (Master)', variants: [{duration: 60, price: 240}, {duration: 90, price: 300}], payload: {assignedEmployeeIds: ['2']}};
const top = {id: 7, name: 'Masaż klasyczny (Top Master)', variants: [{duration: 60, price: 310}], payload: {assignedEmployeeIds: ['3']}};
const worker = {id: 1, name: 'Therapist A', commissionRate: 40};
const second = {id: 2, name: 'Therapist B', commissionRate: 35};
const owner = {id: 3, name: 'Owner', commissionRate: 40, payrollSettings: {compensationMode: 'owner'}};
const visit = (overrides = {}) => ({id: 50, employeeId: 1, serviceId: 20, payload: {
  master: worker.name, secondaryMaster: second.name,
  service: 'Masaź dla dwojga 60min', duration: 60, amount: 500, paidAmount: 500, payment: 'Наличные', status: 'completed',
  parallelEmployees: [{employeeId: 1, name: worker.name, shareAmount: 250}, {employeeId: 2, name: second.name, shareAmount: 250}],
  ...overrides,
}});
const makeTx = ({employees = [worker, second, owner], services = [standard, other, top], existing = []} = {}) => {
  const created = [], updated = [], audit = [];
  const tx = {
    employee: {
      findUnique: async ({where}) => employees.find((emp) => emp.id === where.id) ?? null,
      findMany: async () => employees,
    },
    service: {findMany: async () => services},
    employeeEarning: {
      findMany: async () => existing,
      create: async ({data}) => {created.push(data); return {id: 100 + created.length, ...data};},
      update: async ({where, data}) => {updated.push({where, data}); return {...data, id: where.id};},
    },
    auditLog: {create: async ({data}) => {audit.push(data);}},
  };
  return {tx, created, updated, audit};
};
const amounts = (rows) => rows.map((earning) => [earning.employeeId, String(earning.actualPrice), String(earning.amount)]);

test('new completed couple uses each assigned classic tariff, not half of gross or net bill', async () => {
  const {tx, created, audit} = makeTx();
  await syncEmployeeEarningForCompletedVisit(tx, null, visit());
  assert.deepEqual(amounts(created), [[1, '200', '80'], [2, '240', '84']]);
  assert.equal(audit.length, 2);
  const report = buildServerDayCloseJournal({employees: [worker, second], visits: [{id: 50, ...visit().payload}], visitEarnings: new Map([[50, created.map(row => ({employeeId: row.employeeId, amount: row.amount}))]])});
  assert.equal(report.receivedRevenue, 500);
  assert.equal(report.employeePayouts, 164);
});

test('90 and 120 minute rates select the exact duration, regardless of pair discount', async () => {
  const {tx} = makeTx();
  const rows = await buildEmployeeEarningSnapshots(tx, visit({duration: 90, amount: 700, paidAmount: 620, discount: 10}));
  assert.deepEqual(amounts(rows), [[1, '280', '112'], [2, '300', '105']]);
  await assert.rejects(() => buildEmployeeEarningSnapshots(tx, visit({duration: 120})), /Therapist B.*120 мин/);
  const extended = makeTx({services: [standard, {...other, variants: [...other.variants, {duration: 120, price: 360}]}]}).tx;
  assert.deepEqual(amounts(await buildEmployeeEarningSnapshots(extended, visit({duration: 120}))), [[1, '340', '136'], [2, '360', '126']]);
});

test('owner is not paid and does not require a separate classic service assignment', async () => {
  const {tx} = makeTx({services: [standard]});
  const rows = await buildEmployeeEarningSnapshots(tx, visit({secondaryMaster: owner.name, parallelEmployees: [{employeeId: 1, name: worker.name}, {employeeId: 3, name: owner.name}]}));
  assert.deepEqual(amounts(rows), [[1, '200', '80'], [3, '0', '0']]);
});

test('historical payouts and unpaid saved bases remain exactly as saved despite catalogue changes', async () => {
  const existing = [{id: 101, employeeId: 1, actualPrice: '250', amount: '100', commissionPercent: '40', payoutId: 77}, {id: 102, employeeId: 2, actualPrice: '240', amount: '84', commissionPercent: '35', payoutId: null}];
  const {tx, updated, created} = makeTx({existing, services: [], employees: [{...worker, commissionRate: 50}, {...second, commissionRate: 99}]});
  await syncEmployeeEarningForCompletedVisit(tx, null, visit({amount: 600, paidAmount: 600}));
  assert.equal(created.length, 0);
  assert.equal(updated.length, 1);
  assert.equal(updated[0].where.id, 102);
  assert.deepEqual(amounts([updated[0].data]), [[2, '240', '84']]);
});

test('legacy backfill keeps old proportional allocation rather than applying today’s rates', async () => {
  const {tx, created} = makeTx();
  await syncEmployeeEarningForCompletedVisit(tx, null, visit(), {skipPaidConflicts: true});
  assert.deepEqual(amounts(created), [[1, '250', '100'], [2, '250', '87.5']]);
});

test('fail safely for ambiguous rates and incomplete or duplicate pair masters', async () => {
  const {tx} = makeTx({services: [standard, {...standard, id: 8, variants: [{duration: 60, price: 220}]}, other]});
  await assert.rejects(() => buildEmployeeEarningSnapshots(tx, visit()), /однозначно определить/);
  const normal = makeTx().tx;
  await assert.rejects(() => buildEmployeeEarningSnapshots(normal, visit({secondaryMaster: '', parallelEmployees: [{employeeId: 1, name: worker.name}]})), /двух разных мастеров/);
  await assert.rejects(() => buildEmployeeEarningSnapshots(normal, visit({secondaryMaster: second.name, parallelEmployees: [{employeeId: 1, name: worker.name}, {employeeId: 1, name: second.name}]})), /двух разных мастеров|определить мастера/);
});

test('catalogue assignment is authoritative, excludes children and inactive records, does not choose an unrelated tariff', () => {
  const general = {...standard, id: 8, payload: {}, variants: [{duration: 60, price: 180}]};
  const archived = {...standard, status: 'Архив', variants: [{duration: 60, price: 1}]};
  const child = {...standard, name: 'Masaż klasyczny dla dzieci', variants: [{duration: 60, price: 150}]};
  assert.equal(resolvePairPayrollBasis([general, standard, archived, child, top], worker, 60), 200);
  assert.equal(resolvePairPayrollBasis([general, top], worker, 60), 180);
  assert.throws(() => resolvePairPayrollBasis([other, top], worker, 60), /тариф мастера/);
});

test('non-couple and package visits retain previous pay rules', async () => {
  const {tx} = makeTx({services: []});
  const regular = {id: 51, employeeId: 1, payload: {service: 'Masaż klasyczny', duration: 60, amount: 200, paidAmount: 180, payment: 'Наличные', status: 'completed'}};
  assert.deepEqual(amounts(await buildEmployeeEarningSnapshots(tx, regular)), [[1, '180', '72']]);
  assert.deepEqual(await buildEmployeeEarningSnapshots(tx, visit({payment: 'Пакет', packageUsageId: 20})), []);
  assert.deepEqual(await buildEmployeeEarningSnapshots(tx, visit({payment: 'Бартер'})), []);
});
