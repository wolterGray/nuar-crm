const test = require('node:test');
const assert = require('node:assert/strict');
const {
  bookWaitlistEntry,
  syncSiteBookingFromWaitlistStatus,
} = require('../services/siteBookingLifecycleService');

const createTx = () => {
  const calls = {events: [], recipients: [], sql: []};
  return {
    calls,
    tx: {
      $executeRaw: async (strings, ...values) => {
        calls.sql.push({query: strings.join('?'), values});
        return 1;
      },
      notificationEvent: {
        findMany: async () => [{id: 17}],
        updateMany: async (args) => { calls.events.push(args); },
      },
      notificationRecipient: {
        updateMany: async (args) => { calls.recipients.push(args); },
      },
    },
  };
};

test('deleting a site waitlist entry rejects its request and resolves notifications', async () => {
  const {calls, tx} = createTx();
  const now = new Date('2026-11-04T16:30:00.000Z');

  await syncSiteBookingFromWaitlistStatus(tx, 'booking-1', {deleted: true, now});

  assert.deepEqual(calls.sql[0].values.slice(0, 4), ['rejected', false, null, 'booking-1']);
  assert.equal(calls.events[0].data.status, 'resolved');
  assert.equal(calls.events[0].data.resolvedAt, now);
  assert.deepEqual(calls.recipients[0].where.notificationEventId.in, [17]);
});

test('restoring a site waitlist entry reopens its request and notifications', async () => {
  const {calls, tx} = createTx();

  await syncSiteBookingFromWaitlistStatus(tx, 'booking-1', {deleted: false});

  assert.deepEqual(calls.sql[0].values.slice(0, 4), ['pending', false, null, 'booking-1']);
  assert.equal(calls.events[0].data.status, 'new');
  assert.equal(calls.events[0].data.resolvedAt, null);
  assert.equal(calls.recipients[0].data.status, 'new');
});

test('booking a site waitlist entry applies its request and links the calendar entry', async () => {
  const {calls, tx} = createTx();
  const now = new Date('2026-11-04T16:30:00.000Z');

  await syncSiteBookingFromWaitlistStatus(tx, 'booking-1', {
    linkedCalendarEntryId: 'calendar-9',
    now,
    status: 'booked',
  });

  assert.deepEqual(calls.sql[0].values.slice(0, 4), ['applied', true, 'calendar-9', 'booking-1']);
  assert.equal(calls.events[0].data.status, 'resolved');
  assert.equal(calls.events[0].data.actionHistory[0].action, 'waitlist_booked');
  assert.equal(calls.recipients[0].data.resolvedAt, now);
});

test('a lifecycle update that leaves the site request unchanged leaves notifications intact', async () => {
  const {calls, tx} = createTx();
  tx.$executeRaw = async () => 0;

  await syncSiteBookingFromWaitlistStatus(tx, 'booking-1', {deleted: false});

  assert.equal(calls.events.length, 0);
  assert.equal(calls.recipients.length, 0);
});

test('ordinary waitlist entries do not touch site booking state', async () => {
  const {calls, tx} = createTx();

  await syncSiteBookingFromWaitlistStatus(tx, '', {deleted: true});

  assert.equal(calls.sql.length, 0);
  assert.equal(calls.events.length, 0);
});

test('booking a waitlist entry conditionally updates it and its linked site request', async () => {
  const {calls, tx} = createTx();
  const updatedAt = new Date('2026-11-04T16:00:00.000Z');
  const before = {
    id: 8,
    payload: {siteBookingRequestId: 'booking-1'},
    status: 'active',
    updatedAt,
  };
  let updateArgs = null;
  tx.waitlistEntry = {
    findUnique: async () => updateArgs
      ? {...before, payload: {...before.payload, linkedCalendarEntryId: '44'}, status: 'booked'}
      : before,
    updateMany: async (args) => {
      updateArgs = args;
      return {count: 1};
    },
  };

  const result = await bookWaitlistEntry(tx, 8, 44);

  assert.deepEqual(updateArgs.where, {id: 8, updatedAt});
  assert.equal(updateArgs.data.status, 'booked');
  assert.equal(updateArgs.data.payload.linkedCalendarEntryId, '44');
  assert.deepEqual(calls.sql[0].values.slice(0, 4), ['applied', true, '44', 'booking-1']);
  assert.equal(result.before, before);
  assert.equal(result.after.status, 'booked');
});

test('booking rejects a finalized or concurrently changed waitlist entry', async () => {
  const {tx} = createTx();
  tx.waitlistEntry = {
    findUnique: async () => ({id: 8, payload: {}, status: 'booked', updatedAt: new Date()}),
    updateMany: async () => ({count: 1}),
  };
  await assert.rejects(() => bookWaitlistEntry(tx, 8, 44), {status: 409});

  tx.waitlistEntry = {
    findUnique: async () => ({id: 8, payload: {}, status: 'active', updatedAt: new Date()}),
    updateMany: async () => ({count: 0}),
  };
  await assert.rejects(() => bookWaitlistEntry(tx, 8, 44), {status: 409});
});

test('booking checks the reviewed waitlist version before writing', async () => {
  const {tx} = createTx();
  tx.waitlistEntry = {
    findUnique: async () => ({status: 'active', updatedAt: new Date('2026-12-17T10:01:00Z')}),
    updateMany: async () => assert.fail('A stale request must not write'),
  };
  await assert.rejects(() => bookWaitlistEntry(tx, 8, 44, {
    expectedUpdatedAt: new Date('2026-12-17T10:00:00Z'),
  }), {code: 'STALE_WRITE', status: 409});
});

test('rejecting an open request preserves history and releases the site hold', async () => {
  const {rejectWaitlistEntry} = require('../services/siteBookingLifecycleService');
  const {tx,calls}=createTx();
  const updatedAt=new Date('2026-12-30T12:00:00Z');
  const now=new Date('2026-12-30T12:05:00Z');
  const before={id:8,status:'active',updatedAt,payload:{siteBookingRequestId:'booking-1',durationMinutes:90}};
  let args;
  tx.waitlistEntry={findUnique:async()=>args?{...before,...args.data}:before,updateMany:async value=>{args=value;return {count:1};}};
  const {after}=await rejectWaitlistEntry(tx,8,{expectedUpdatedAt:updatedAt,now});
  assert.deepEqual(args.where,{id:8,updatedAt});
  assert.equal(after.status,'closed');
  assert.equal(after.payload.rejectedAt,now.toISOString());
  assert.equal(after.payload.durationMinutes,90);
  assert.equal(after.payload.deletedAt,undefined);
  assert.equal(calls.sql[0].values[0],'rejected');
  assert.equal(calls.events[0].data.actionHistory[0].action,'waitlist_rejected');
  assert.equal(calls.recipients[0].data.status,'resolved');
});

test('rejecting requires the reviewed version and refuses already processed requests', async () => {
  const {rejectWaitlistEntry}=require('../services/siteBookingLifecycleService');
  const {tx,calls}=createTx();
  const updatedAt=new Date('2026-12-30T12:00:00Z');
  const before={id:8,status:'active',updatedAt,payload:{}};
  tx.waitlistEntry={findUnique:async()=>before,updateMany:async()=>assert.fail('Must not update')};
  await assert.rejects(()=>rejectWaitlistEntry(tx,8),{status:409});
  await assert.rejects(()=>rejectWaitlistEntry(tx,8,{expectedUpdatedAt:new Date('2026-12-30T11:00:00Z')}),{status:409});
  before.status='booked';
  await assert.rejects(()=>rejectWaitlistEntry(tx,8,{expectedUpdatedAt:updatedAt}),{status:409});
  assert.equal(calls.sql.length,0);
});
