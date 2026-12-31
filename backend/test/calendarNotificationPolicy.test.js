const {test}=require('node:test');
const assert=require('node:assert/strict');
const {shouldNotifyDeletedCalendarVisit,getPureCalendarReassignment}=require('../domain/calendarNotificationPolicy');
const {buildBusinessPushPayload}=require('../services/businessPushService');

const now=new Date('2026-12-30T12:00:00Z'); // 13:00 Europe/Warsaw
const entry={id:1,kind:'visit',status:'confirmed',date:'2026-12-30',time:'14:00',payload:{master:'Оксана',duration:90}};
test('deletion notification only applies to valid future or ongoing open appointments',()=>{
  assert.equal(shouldNotifyDeletedCalendarVisit(entry,{now}),true);
  assert.equal(shouldNotifyDeletedCalendarVisit({...entry,time:'12:00'},{now}),true);
  assert.equal(shouldNotifyDeletedCalendarVisit({...entry,time:'11:00'},{now}),false);
  assert.equal(shouldNotifyDeletedCalendarVisit({...entry,date:'2026-12-29'},{now}),false);
  assert.equal(shouldNotifyDeletedCalendarVisit({...entry,date:'2026-02-31'},{now}),false);
  assert.equal(shouldNotifyDeletedCalendarVisit({...entry,time:'99:10'},{now}),false);
  assert.equal(shouldNotifyDeletedCalendarVisit({...entry,time:'11:00',payload:{master:'Оксана'}},{now}),false);
  for(const status of ['completed','cancelled','no_show',null,'unknown'])assert.equal(shouldNotifyDeletedCalendarVisit({...entry,status},{now}),false);
  assert.equal(shouldNotifyDeletedCalendarVisit({...entry,kind:'reserved'},{now}),false);
  assert.equal(shouldNotifyDeletedCalendarVisit({...entry,visitId:9},{now}),false);
  assert.equal(shouldNotifyDeletedCalendarVisit(entry,{linkedVisit:true,now}),false);
});
test('pure reassignment recognizes changed single therapist, excludes blocked/history/pair swaps',()=>{
  const changed={...entry,status:'scheduled',payload:{...entry.payload,master:'Максим'}};
  assert.deepEqual(getPureCalendarReassignment(entry,changed,{now}),{oldMasterName:'Оксана',newMasterName:'Максим'});
  assert.equal(getPureCalendarReassignment(entry,{...changed,payload:{...entry.payload,master:'  ОКСАНА '}},{now}),null);
  assert.equal(getPureCalendarReassignment(entry,{...changed,status:'completed'},{now}),null);
  assert.equal(getPureCalendarReassignment(entry,{...changed,time:'15:00'},{now}),null);
  assert.equal(getPureCalendarReassignment(entry,{...changed,payload:{...changed.payload,duration:120}},{now}),null);
  assert.equal(getPureCalendarReassignment({...entry,payload:{...entry.payload,masterId:7}},{...changed,payload:{...changed.payload,masterId:7}},{now}),null);
  assert.equal(getPureCalendarReassignment({...entry,payload:{...entry.payload,secondaryMaster:'Ольга'}},{...changed,payload:{...changed.payload,secondaryMaster:'Ольга'}},{now}),null);
});
test('reassignment uses existing reschedule preference with truthful text and opening original appointment',()=>{
  const payload=buildBusinessPushPayload({entityId:'7',entityType:'calendar_entry',type:'visit_rescheduled',fingerprint:'visit:7:assign',payload:{assignmentChanged:true,clientName:'Клиент',serviceName:'Массаж',oldMasterName:'Оксана',newMasterName:'Максим',oldDate:'2026-12-30',newDate:'2026-12-30',oldTime:'14:00',newTime:'14:00'}});
  assert.equal(payload.title,'Мастер изменён');
  assert.match(payload.body,/Мастер: Оксана → Максим/);
  assert.doesNotMatch(payload.body,/14:00 → 14:00/);
  assert.equal(payload.url,'/calendar?entry=7&date=2026-12-30');
});
