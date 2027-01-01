const test = require('node:test');
const assert = require('node:assert/strict');

const employeePayoutsRouter = require('../routes/employeePayouts');

const {parseRecordVersions} = employeePayoutsRouter._private;

test('parseRecordVersions accepts unique payout versions', () => {
  const parsed = parseRecordVersions([
    {id: 3, updatedAt: '2026-12-07T12:00:00.000Z'},
    {id: 5, updatedAt: '2026-12-07T12:01:00.000Z'},
  ], 'payouts');

  assert.deepEqual(parsed.map(({id}) => id), [3, 5]);
  assert.equal(parsed[0].updatedAt.toISOString(), '2026-12-07T12:00:00.000Z');
});

test('parseRecordVersions rejects missing versions and duplicate ids', () => {
  assert.throws(
    () => parseRecordVersions([{id: 3}], 'earnings'),
    /valid id and updatedAt/,
  );
  assert.throws(
    () => parseRecordVersions([
      {id: 3, updatedAt: '2026-12-07T12:00:00.000Z'},
      {id: 3, updatedAt: '2026-12-07T12:01:00.000Z'},
    ], 'payouts'),
    /duplicate ids/,
  );
});

const {earningResponse, payoutResponse, scopeVisitEarnings} = require('../utils/employeeFinanceResponse');
const {PERMISSIONS} = require('../constants/permissions');

test('payroll responses project live sources and legacy snapshots onto the payroll fields', () => {
  const employee = {id: 5, name: 'Master', email: 'employee@example.test'};
  const snapshot = {
    id: 8, employeeId: employee.id, amount: '40', commissionPercent: '40', actualPrice: '100',
    employee,
    visit: {
      client: {name: 'Client', phone: 'private'},
      payload: {date: '2026-12-15', service: 'Massage', note: 'private'},
    },
    payout: {id: 9, employeeId: employee.id, amount: '40', payload: {private: true}},
  };
  const payout = {id: 9, employeeId: employee.id, employee, amount: '40', payload: {
    earningsSnapshot: [snapshot, {...snapshot, id: 10, employeeId: 6}],
  }};
  const ownReader = {employeeId: employee.id, effectivePermissions: {[PERMISSIONS.PAYOUTS_VIEW_OWN]: true}};

  const data = payoutResponse(payout, ownReader);
  assert.deepEqual(data.employee, {id: employee.id, name: employee.name});
  assert.equal(data.amount, '40');
  assert.equal(data.earnings.length, 1);
  assert.deepEqual(data.earnings[0].visit.payload, {date: '2026-12-15', time: undefined, service: 'Massage', client: undefined});
  assert.equal(data.earnings[0].payout.amount, '40');
  assert.doesNotMatch(JSON.stringify(data), /private|@example|earningsSnapshot/);
  assert.equal(earningResponse(snapshot, {role: 'owner'}).visit.payload.client, 'Client');
});

test('all Visit earning aliases follow the current payroll permission', () => {
  const first = {id: 1, employeeId: 9, amount: '80'};
  const own = {id: 2, employeeId: 4, amount: '50'};
  const visit = {
    employeeEarning: first,
    employeeEarnings: [first, own],
    earning: first,
    payload: {employeeEarning: first, employeeEarnings: [first], earning: first, time: '12:00'},
  };
  const scoped = scopeVisitEarnings(visit, {
    employeeId: own.employeeId,
    effectivePermissions: {[PERMISSIONS.PAYOUTS_VIEW_OWN]: true},
  });
  assert.deepEqual(scoped.employeeEarnings.map((earning) => earning.id), [own.id]);
  assert.equal(scoped.employeeEarning.id, own.id);
  assert.equal(scoped.earning.id, own.id);
  assert.deepEqual(scoped.payload, {time: '12:00'});

  const denied = scopeVisitEarnings(visit, {role: 'readonly'});
  assert.deepEqual(denied.employeeEarnings, []);
  assert.equal(denied.employeeEarning, null);
  assert.equal(denied.earning, null);
});

const {serializeClientPackage, stripPackageEarningFields} = require('../routes/finance')._private;

test('package earnings are serialized only for authorized payroll reads and never accepted from client payload', () => {
  const packageRecord = {
    id: 21, price: 600, payload: {master: 'Master', recordedEmployeePayout: '9999', employeeEarning: {amount: '9999'}},
    employeeEarning: {amount: '80', commissionPercent: '40', employee: {email: 'private@example.test'}},
  };
  const denied = serializeClientPackage(packageRecord, true, false);
  assert.equal(denied.recordedEmployeePayout, undefined);
  assert.equal(denied.payload.recordedEmployeePayout, undefined);
  assert.doesNotMatch(JSON.stringify(denied), /9999|private@example/);
  const allowed = serializeClientPackage(packageRecord, true, true);
  assert.equal(allowed.recordedEmployeePayout, '80');
  assert.equal(allowed.employeeEarning, undefined);
  assert.doesNotMatch(JSON.stringify(allowed), /9999|private@example/);
  const sanitized = stripPackageEarningFields({recordedEmployeePayout: '9999', price: 500, payload: {employeeEarning: {amount: '1'}}});
  assert.deepEqual(sanitized, {price: 500, payload: {}});
});

test('payout period uses Warsaw calendar dates at winter and summer month boundaries',()=>{
  const {buildEmployeeEarningsSummaryRows}=employeePayoutsRouter._private;
  const employees=[{id:1,name:'Master'}];
  const earnings=[
    {employeeId:1,amount:'80',payoutId:1,payout:{status:'PAID',paidAt:'2026-12-31T23:15:00Z'},visit:{payload:{date:'2026-12-31'}}},
    {employeeId:1,amount:'112',payoutId:2,payout:{status:'PAID',paidAt:'2027-01-01T10:00:00Z'},visit:{scheduledAt:'2026-12-31T23:30:00Z'}},
    {employeeId:1,amount:'80',payoutId:3,payout:{status:'PAID',paidAt:'2027-06-30T22:15:00Z'},visit:{payload:{date:'2027-06-30'}}},
  ];
  const january=buildEmployeeEarningsSummaryRows({employees,earnings,startDate:'2027-01-01',endDate:'2027-01-31'})[0];
  assert.equal(january.earned,'112');
  assert.equal(january.paid,'192');
  assert.equal(january.unpaid,'0');
  const july=buildEmployeeEarningsSummaryRows({employees,earnings,startDate:'2027-07-01',endDate:'2027-07-31'})[0];
  assert.equal(july.paid,'80');
});
