const assert = require('node:assert/strict');
const {test} = require('node:test');
const visitsRouter = require('../routes/visits');

test('coworker calendar entry exposes schedule without client or financial data', () => {
  const sanitized = visitsRouter._private.sanitizeCoworkerCalendarEntry({
    date: '2026-10-23',
    id: 101,
    kind: 'visit',
    payload: {
      amount: 300,
      client: 'Private Client',
      clientId: 42,
      clientPhone: '+48123123123',
      duration: 75,
      master: 'Olha',
      note: 'Private note',
      payment: 'Card',
      service: 'Massage',
    },
    status: 'confirmed',
    time: '12:15',
  });

  assert.deepEqual(sanitized, {
    client: 'Занято',
    color: null,
    date: '2026-10-23',
    duration: 75,
    id: 101,
    kind: 'visit',
    master: 'Olha',
    payload: {color: null, duration: 75, master: 'Olha', service: 'Massage'},
    restricted: true,
    service: 'Massage',
    status: 'confirmed',
    time: '12:15',
  });
  assert.equal(JSON.stringify(sanitized).includes('Private Client'), false);
  assert.equal(JSON.stringify(sanitized).includes('300'), false);
  assert.equal(JSON.stringify(sanitized).includes('+48123123123'), false);
});

test('visit contacts are masked in flattened, nested, and linked response fields', () => {
  const {protectVisitContacts} = require('../utils/visitResponse');
  const phone = '+48 500123456';
  const email = 'private@example.test';
  const date = new Date();
  const data = {
    calendarEntry: {clientPhone: phone, payload: {clientPhone: phone, client_email: email}},
    visit: {client: {email, telegram: '@private'}, scheduledAt: date},
    restoredClientPackages: [{payload: {clientPhone: phone}}],
  };
  const exposed = protectVisitContacts(data, {role: 'readonly'});
  assert.equal(exposed.calendarEntry.clientPhone, '+48 ••• •• 56');
  assert.equal(exposed.calendarEntry.payload.clientPhone, exposed.calendarEntry.clientPhone);
  assert.equal(exposed.calendarEntry.payload.client_email, 'pr•••@example.test');
  assert.equal(exposed.visit.client.telegram, '***');
  assert.equal(exposed.visit.scheduledAt, date);
  assert.equal(exposed.restoredClientPackages[0].payload.clientPhone, exposed.calendarEntry.clientPhone);
  assert.equal(protectVisitContacts(data, {role: 'owner'}), data);
});
