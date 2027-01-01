const {test} = require('node:test');
const assert = require('node:assert/strict');
const {smsReminders} = require('../services/remindersService');
function memoryDb(initial = []) {
  const records = [...initial];
  return {records, notificationDelivery: {
    findUnique: async ({where}) => records.find(r => r.deduplicationKey === where.deduplicationKey) || null,
    findFirst: async ({where}) => records.find(r => r.deduplicationKey == null && r.recipient === where.recipient && r.templateKey === where.templateKey && r.messageText === where.messageText && where.status.in.includes(r.status) && (!where.createdAt || r.createdAt >= where.createdAt.gte)) || null,
    create: async ({data}) => {
      if (records.some(r => r.deduplicationKey === data.deduplicationKey)) throw Object.assign(new Error('duplicate'), {code:'P2002'});
      const record = {...data, id: records.length + 1}; records.push(record); return record;
    },
  }};
}
const item = {key:'42:2h:2027-01-02:13:00', phone:'123456789',message:'synthetic only'};
const neverSend = () => { throw new Error('ordinary tasks must not contact provider'); };
const run = (db, payload) => smsReminders(payload,{db,sendTest:neverSend,now:new Date('2027-01-02T10:00:00Z')});
test('two devices queue exactly one delivery without provider call',async () => {
  const db = memoryDb();
  const results = await Promise.all([run(db,{action:'process',reminders:[item]}),run(db,{action:'process',reminders:[{...item,message:'edited text'}]})]);
  assert.equal(db.records.length,1);
  assert.equal(results.reduce((n,r)=>n+r.scheduled.length,0),1);
  assert.equal(results.reduce((n,r)=>n+r.duplicateCount,0),1);
});
test('stale client without a business key cannot trigger paid automated SMS', async () => {
  const db=memoryDb(); const result=await run(db,{action:'process',reminders:[{...item,key:undefined}]});
  assert.equal(result.success,false);assert.equal(db.records.length,0);
});
test('legacy equivalent reminder suppresses retransmission', async () => {
  const db=memoryDb([{id:1,recipient:'48123456789',templateKey:'sms-reminder',messageText:item.message,status:'sent',createdAt:new Date('2027-01-02T09:00:00Z')}]);
  assert.equal((await run(db,{action:'process',reminders:[item]})).duplicateCount,1);
  assert.equal(db.records.length,1);
});
test('valid scenario keys survive separate review and follow-up scopes',async () => {
  const db=memoryDb();
  assert.equal((await run(db,{action:'review-requests',reminders:[{...item,key:'review:42:2027-01-02:13:00'}]})).scheduled.length,1);
  assert.equal((await run(db,{action:'inactive-follow-up',reminders:[{...item,key:'inactive:4:14d'}]})).scheduled.length,1);
  assert.equal((await run(db,{action:'inactive-follow-up',reminders:[item]})).success,false);
});
test('one durable claim wins when two workers compete',async () => {
  const {claimSmsDelivery}=require('../services/smsService');
  let status='pending';
  const db={notificationDelivery:{updateMany: async ({where,data})=> {
    if (!where.status.in.includes(status)) return {count:0};
    status=data.status; return {count:1};
  }}};
  const results=await Promise.all([claimSmsDelivery(db,{id:5}),claimSmsDelivery(db,{id:5})]);
  assert.deepEqual(results,[true,false]); assert.equal(status,'processing');
});
test('current individual scenario toggle blocks queued stage',async () => {
  const {isSmsDeliveryFeatureEnabled}=require('../services/smsService');
  const settings={smsEnabled:true,smsRemindersEnabled:true,smsReminder2hEnabled:false,inactiveFollowUpEnabled:true,inactiveFollowUp30Enabled:false};
  assert.equal(isSmsDeliveryFeatureEnabled(settings,'sms-reminder','automation-sms:42:2h:2027-01-02:13:00'),false);
  assert.equal(isSmsDeliveryFeatureEnabled(settings,'sms-reminder','automation-sms:42:24h:2027-01-02:13:00'),true);
  assert.equal(isSmsDeliveryFeatureEnabled(settings,'inactive-follow-up','automation-sms:inactive:42:30d'),false);
  const db=memoryDb();const result=await smsReminders({action:'process',reminders:[item]},{db,sendTest:neverSend,settings});
  assert.equal(result.success,false);assert.equal(db.records.length,0);
});

test('ambiguous SMS provider network result is never automatically retried', () => {
  const {shouldRetrySmsDelivery}=require('../services/smsService');
  assert.equal(shouldRetrySmsDelivery({uncertain:true},1),false);
  assert.equal(shouldRetrySmsDelivery({uncertain:false},1),true);
  assert.equal(shouldRetrySmsDelivery({uncertain:false},3),false);
});
