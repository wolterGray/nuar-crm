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

test('real website statuses keep the unread badge and notification list aligned without historical writes', async()=>{
  const now=new Date('2027-01-01T12:00:00Z');
  const ids=['a','b','c','d','e'];
  const events=ids.map((entityId,i)=>({id:i+1,entityId,entityType:'site_booking_request',type:'site_booking_request',status:'new',createdAt:now,payload:{}}));
  const rows=[
    {id:'a',status:'applied',hasQueue:true,hasOpenQueue:false},
    {id:'b',status:'rejected',hasQueue:false,hasOpenQueue:false},
    {id:'c',status:'pending',hasQueue:true,hasOpenQueue:false},
    {id:'d',status:'pending',hasQueue:true,hasOpenQueue:true},
    {id:'e',status:'pending',hasQueue:false,hasOpenQueue:false},
  ];
  let queryCount=0;
  const prisma={
    $queryRaw:async(_strings,...values)=>{queryCount++;assert.ok(values.length);return rows;},
    notificationEvent:{findMany:async()=>events,updateMany:async()=>assert.fail('read-only badge must not mutate')},
    notificationRecipient:{findMany:async()=>[]},
    user:{findUnique:async()=>({role:'owner'})},
  };
  const counts=await getNotificationCountsForUser(prisma,7,{now,skipAutoResolve:true});
  assert.equal(counts.unread,2);
  assert.equal(counts.attention,2);
  assert.equal(counts.stale,3);
  assert.equal(queryCount,1);
});

test('notification reconciliation dry run never changes stored data', async()=>{
  const {reconcileNotificationEventLifecycle}=require('../services/notificationEventsService');
  const prisma={
    $queryRaw:async()=>[{id:'old',status:'rejected',hasQueue:false,hasOpenQueue:false}],
    notificationEvent:{
      findMany:async()=>[{id:1,entityId:'old',entityType:'site_booking_request',type:'site_booking_request',status:'new'}],
      updateMany:async()=>assert.fail('dry run must not update notification'),
    },
    notificationRecipient:{updateMany:async()=>assert.fail('dry run must not update recipients')},
    $transaction:async()=>assert.fail('dry run must not write'),
  };
  const result=await reconcileNotificationEventLifecycle(prisma,{commit:false});
  assert.deepEqual(result,{byType:{site_booking_request:1},commit:false,count:1});
});
