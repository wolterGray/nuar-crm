const test = require('node:test');
const assert = require('node:assert/strict');

const {
  assertStandaloneVisitMutation,
  buildLinkedVisitCalendarUpdate,
  findLinkedCalendarVisit,
  toScheduledAt,
} = require('../utils/visitCalendarConsistency');

const makeLinkReader = (visit, entry = null) => ({
  visit: {findUnique: async () => visit},
  calendarEntry: {findUnique: async () => entry},
});

test('allows standalone visits to use legacy mutation routes', async () => {
  await assert.doesNotReject(
    assertStandaloneVisitMutation(makeLinkReader(null), {id: 44, calendarEntryId: null}),
  );
});

test('blocks direct mutation of a visit linked from either side', async () => {
  const isDirectMutationError = (error) =>
    error.status === 409 && error.code === 'CALENDAR_VISIT_DIRECT_MUTATION';
  await assert.rejects(
    assertStandaloneVisitMutation(makeLinkReader(null), {id: 44, calendarEntryId: 12}),
    isDirectMutationError,
  );
  await assert.rejects(
    assertStandaloneVisitMutation(makeLinkReader(null, {id: 12}), {id: 44, calendarEntryId: null}),
    isDirectMutationError,
  );
});

test('uses the existing forward visit link when the calendar has no reverse link', async () => {
  const visit = {id: 44, calendarEntryId: 12};
  assert.equal(await findLinkedCalendarVisit(makeLinkReader(visit), {id: 12}, 44), visit);
});

test('rejects mismatched stored links and unrelated requested visits', async () => {
  const visit = {id: 44, calendarEntryId: 12};
  const isLinkConflict = (error) =>
    error.status === 409 && error.code === 'CALENDAR_VISIT_LINK_CONFLICT';
  await assert.rejects(
    findLinkedCalendarVisit(makeLinkReader(visit), {id: 12, visitId: 45}),
    isLinkConflict,
  );
  await assert.rejects(
    findLinkedCalendarVisit(makeLinkReader(visit, {id: 13}), {id: 12}),
    isLinkConflict,
  );
  await assert.rejects(
    findLinkedCalendarVisit(makeLinkReader(visit), {id: 12, visitId: 44}, 45),
    isLinkConflict,
  );
  await assert.rejects(
    findLinkedCalendarVisit(makeLinkReader(null), {id: 12, visitId: 44}),
    isLinkConflict,
  );
});

test('calendar reschedule updates the linked visit snapshot without losing financial fields', () => {
  const visit = {
    id: 44,
    calendarEntryId: 12,
    clientId: 2,
    employeeId: 3,
    serviceId: 4,
    notes: 'old note',
    payload: {
      amount: 990,
      payment: 'Карта',
      packageUsageId: 18,
      date: '2026-11-02',
      time: '09:00',
    },
  };
  const calendarEntry = {
    id: 12,
    date: '2026-11-05',
    time: '11:15',
    status: 'completed',
    payload: {clientId: 8, employeeId: 9, serviceId: 10, note: 'new note'},
  };

  const update = buildLinkedVisitCalendarUpdate(visit, calendarEntry);

  assert.equal(update.calendarEntryId, 12);
  assert.equal(update.clientId, 8);
  assert.equal(update.employeeId, 9);
  assert.equal(update.serviceId, 10);
  assert.equal(update.notes, 'new note');
  assert.equal(update.payload.amount, 990);
  assert.equal(update.payload.payment, 'Карта');
  assert.equal(update.payload.packageUsageId, 18);
  assert.equal(update.payload.date, '2026-11-05');
  assert.equal(update.payload.inputDate, '2026-11-05');
  assert.equal(update.payload.time, '11:15');
  assert.equal(update.scheduledAt.getTime(), toScheduledAt('2026-11-05', '11:15').getTime());
});

test('calendar sync preserves linked ids when legacy payload omits them', () => {
  const update = buildLinkedVisitCalendarUpdate(
    {calendarEntryId: 7, clientId: 2, employeeId: 3, serviceId: 4, payload: {amount: 200}},
    {id: 7, date: '2026-11-06', time: '10:00', payload: {}},
  );

  assert.equal(update.clientId, 2);
  assert.equal(update.employeeId, 3);
  assert.equal(update.serviceId, 4);
  assert.equal(update.payload.amount, 200);
});

test('invalid calendar date does not create an invalid Date value', () => {
  assert.equal(toScheduledAt('', '10:00'), null);
  assert.equal(toScheduledAt('not-a-date', '10:00'), null);
});
