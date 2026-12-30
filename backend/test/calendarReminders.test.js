const test=require('node:test');
const assert=require('node:assert/strict');
const {buildUpcomingCalendarReminders,loadUpcomingCalendarReminders,warsawClock}=require('../domain/calendarReminders');
const now=new Date('2026-12-30T18:45:00Z');
const row=(id,changes={})=>({id,kind:'visit',date:'2026-12-30',time:'19:55',status:'scheduled',payload:{clientId:7,client:'Synthetic client',service:'Classic massage',master:'Therapist A',secondaryMaster:'Therapist B',phone:'555000000',amount:200,note:'private'},...changes});

test('current reminders use Warsaw time, skip cancelled, completed and past appointments, and deduplicate',()=>{
  const entries=[row(1),row(1),row(2,{status:'confirmed',time:'20:00'}),row(3,{status:'cancelled'}),row(4,{status:'completed'}),row(5,{status:'no-show'}),row(6,{time:'19:20'}),row(7,{time:'20:10'}),row(8,{kind:'reserved'}),row(9,{status:'unknown'}),row(10,{time:'27:00'})];
  const result=buildUpcomingCalendarReminders(entries,{now,canViewAll:true});
  assert.deepEqual(result.map(x=>[x.id,x.differenceMinutes,x.status]),[[1,10,'scheduled'],[2,15,'confirmed']]);
  assert.equal(result[0].reminderKey,'1:2026-12-30:19:55');
  for(const key of ['phone','amount','note','payload']) assert.equal(Object.hasOwn(result[0],key),false);
});
test('rescheduled appointment has a new key and no reminder at old time',()=>{
  const prev=buildUpcomingCalendarReminders([row(1)],{now,canViewAll:true})[0];
  const moved=buildUpcomingCalendarReminders([row(1,{time:'20:00',status:'scheduled'})],{now,canViewAll:true})[0];
  assert.notEqual(prev.reminderKey,moved.reminderKey);
  assert.deepEqual(buildUpcomingCalendarReminders([row(1,{time:'21:00'})],{now,canViewAll:true}),[]);
});
test('assigned-only view sees own or paired visits but not coworker or missing scope',()=>{
  const entries=[row(1),row(2,{payload:{master:'Other',client:'Hidden'}})];
  assert.deepEqual(buildUpcomingCalendarReminders(entries,{now,employee:{id:4,name:'Therapist B'}}).map(r=>r.id),[1]);
  assert.deepEqual(buildUpcomingCalendarReminders(entries,{now,employee:null}),[]);
});
test("load only today's calendar and respect midnight in Warsaw",async()=>{
  assert.deepEqual(warsawClock(new Date('2026-12-30T23:00:00Z')),{date:'2026-12-31',minutes:0});
  let args;
  const tx={calendarEntry:{findMany:async x=>{args=x;return [row(1)];}}};
  const result=await loadUpcomingCalendarReminders(tx,{now,canViewAll:true});
  assert.deepEqual(args.where.date.in,['2026-12-30','30.12.2026']);
  assert.equal(result.length,1);
});
