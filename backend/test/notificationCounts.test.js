const assert = require('node:assert/strict');
const {test} = require('node:test');
const {getNotificationCountsForUser} = require('../services/notificationEventsService');

test('personal counts exclude snoozed, resolved and stale events', async () => {
  const now = new Date('2026-10-18T12:00:00');
  const events = [
    {id: 1, entityId: '11', entityType: 'waitlist_entry', payload: {}, status: 'new', type: 'waitlist_entry'},
    {id: 2, entityId: '22', entityType: 'site_booking_request', payload: {}, status: 'new', type: 'site_booking_request'},
    {id: 3, entityId: '33', entityType: 'supply', payload: {}, status: 'new', type: 'supply_low_stock'},
    {id: 4, entityId: '44', entityType: 'calendar_entry', payload: {}, status: 'new', type: 'visit_created'},
  ];
  const prisma = {
    notificationEvent: {
      findMany: async () => events,
      updateMany: async () => ({count: 0}),
    },
    notificationRecipient: {
      findMany: async () => [{notificationEventId: 4, status: 'resolved', userId: 7}],
      updateMany: async () => ({count: 0}),
    },
    supply: {findMany: async () => [{id: 33, minStock: 5, stock: 8}]},
    user: {findUnique: async () => ({id: 7, role: 'owner'})},
    waitlistEntry: {findMany: async () => [{id: 11, status: 'active'}]},
  };

  const counts = await getNotificationCountsForUser(prisma, 7, {now});
  assert.deepEqual(counts, {
    action: 2,
    attention: 2,
    critical: 0,
    information: 0,
    stale: 1,
    total: 2,
    unread: 2,
    badgeUserId: "7",
    badgeUpdatedAt: now.toISOString(),
  });
});

test('icon unread excludes seen notifications without changing operational totals', async () => {
  const now = new Date('2026-10-18T12:00:00Z');
  const events = [1, 2, 3].map(id => ({id, entityType:'calendar_entry', createdAt:now, status:'new', type:'visit_created', payload:{}}));
  const prisma = {
    notificationEvent: {findMany:async ({where}) => where.type?.in?.includes('booking_request') ? events : [], updateMany:async()=>({count:0})},
    notificationRecipient: {findMany:async()=>[
      {notificationEventId:1, status:'seen', lastSeenAt:now, userId:7},
      {notificationEventId:2, status:'resolved', userId:7},
    ],updateMany:async()=>({count:0})},
    user:{findUnique:async()=>({id:7,role:'owner'})},
  };
  const counts=await getNotificationCountsForUser(prisma,7,{now});
  assert.equal(counts.unread,1);
  assert.equal(counts.total,2);
  assert.equal(counts.information,2);
  assert.equal(counts.badgeUserId,'7');
});

test('worker unread snapshot is read-only and excludes expired events before cleanup',async()=>{
  const now=new Date('2026-10-18T12:00:00Z');
  const events=[{id:1,type:'visit_created',entityType:'calendar_entry',status:'new',createdAt:new Date('2026-10-15T12:00:00Z'),payload:{}},
    {id:2,type:'visit_created',entityType:'calendar_entry',status:'new',createdAt:now,payload:{}}];
  const prisma={notificationEvent:{findMany:async()=>events,updateMany:async()=>assert.fail('read-only badge must not update event')},
    notificationRecipient:{findMany:async()=>[],updateMany:async()=>assert.fail('read-only badge must not update recipient')},
    user:{findUnique:async()=>({role:'owner'})}};
  const counts=await getNotificationCountsForUser(prisma,7,{now,skipAutoResolve:true});
  assert.equal(counts.unread,1);
});
