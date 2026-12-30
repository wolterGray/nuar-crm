const test = require('node:test');
const assert = require('node:assert/strict');
const {
  assertCashInputs, assertDayCloseReady, assertDayCloseJournalCurrent, getDayCloseJournalToken, getOpenDayVisits, getWarsawBusinessDate, isValidShiftDate, loadDayCloseControl,
} = require('../services/dayCloseControl');
const {buildServerDayCloseJournal, buildServerDayCloseRecordData} = require('../utils/financeHelpers');

test('close readiness reads Warsaw business date and validates date', () => {
  assert.equal(getWarsawBusinessDate(new Date('2026-12-30T23:15:00Z')), '2026-12-31');
  assert.equal(isValidShiftDate('2026-02-31'), false);
  assert.equal(isValidShiftDate('2026-12-30'), true);
});

test('open appointments include future scheduled, legacy and unrecognized statuses, not canceled or blocked intervals', () => {
  const date = '2026-12-30';
  const entries = [
    {id: 1, kind: 'visit', date, time: '19:00', status: 'scheduled'},
    {id: 2, kind: 'visit', date, time: '10:00', status: 'completed'},
    {id: 3, kind: 'visit', date, time: '12:00', status: 'no-show'},
    {id: 4, kind: 'reservation', date, status: 'scheduled'},
    {id: 5, payload: {kind: 'visit', date: '30.12.2026', status: 'confirmed', time: '08:00', client: 'Synthetic'}},
    {id: 6, kind: 'visit', date, status: 'unrecognized', time: '20:00'},
    {id: 7, kind: 'visit', date: '2026-12-31', status: 'scheduled'},
  ];
  assert.deepEqual(getOpenDayVisits(entries, date), [
    {entryId: 5, date, time: '08:00'},
    {entryId: 1, date, time: '19:00'},
    {entryId: 6, date, time: '20:00'},
  ]);
});

test('transaction check rejects future or unfinished day, allows resolved day', async () => {
  const date = '2026-12-30';
  const tx = {calendarEntry: {findMany: async () => [{id: 1, kind: 'visit', date, status: 'scheduled'}]}};
  const control = await loadDayCloseControl(tx, date, new Date('2026-12-30T07:00:00Z'));
  assert.throws(() => assertDayCloseReady(control), {status: 409});
  assert.throws(() => assertDayCloseReady({openVisits: [], futureDate: true}), {status: 409});
  assert.doesNotThrow(() => assertDayCloseReady({openVisits: [], futureDate: false}));
});

test('cash must be explicitly entered; reject invalid decimals and types', () => {
  for (const value of [undefined, null, '', ' ', -1, 'bad', 1.001, [], false, Infinity, '0x10']) {
    assert.throws(() => assertCashInputs({actualCashInDrawer: value}), {status: 422});
  }
  for (const value of [0, '0', 0.1, '100.25']) assert.doesNotThrow(() => assertCashInputs({actualCashInDrawer: value}));
  assert.throws(() => assertCashInputs({actualCashInDrawer: 0, cashWithdrawal: 'bad'}), {status: 422});
  assert.doesNotThrow(() => assertCashInputs({}, {required: false}));
});

test('server refuses a stale journal token but preserves legacy client compatibility', () => {
  const journal = {receivedRevenue: 200};
  const token = getDayCloseJournalToken(journal);
  assert.doesNotThrow(() => assertDayCloseJournalCurrent(journal, token));
  assert.doesNotThrow(() => assertDayCloseJournalCurrent(journal));
  assert.throws(() => assertDayCloseJournalCurrent({receivedRevenue: 280}, token), {status: 409});
});

test('debt is reported separately from receipts and cents do not create phantom variance', () => {
  const journal = buildServerDayCloseJournal({visits: [
    {id: 1, status: 'completed', amount: 200, debt: 50, payment: 'Наличные'},
    {id: 2, status: 'cancelled', amount: 100, debt: 100, payment: 'Наличные'},
  ]});
  assert.equal(journal.debtCount, 1);
  assert.equal(journal.debtAmount, 50);
  assert.equal(journal.receivedRevenue, 150);
  const record = buildServerDayCloseRecordData({date: '2026-12-30', journal: {cashReceived: 0.3}, actualCashInDrawer: 0.2, cashWithdrawal: 0.1});
  assert.equal(record.payload.variance, 0);
});
