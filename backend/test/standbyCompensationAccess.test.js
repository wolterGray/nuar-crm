const {test}=require('node:test');
const assert=require('node:assert/strict');
const {scopeStandbyCompensation,preserveStandbyCompensation,validateStandbyTerms}=require('../utils/standbyCompensationAccess');
const {protectVisitContacts,visitResponse}=require('../utils/visitResponse');
const {scopeVisitEarnings,pendingCalendarEarningsResponse}=require('../utils/employeeFinanceResponse');
const staff={role:'staff',employeeId:1};
const manager={role:'manager',effectivePermissions:{'finance.view_salon_stats':true}};
const record={id:1,master:'Oksana',secondMasterMode:'standby',standbyCompensation:120,payload:{secondMasterMode:'standby',standbyCompensation:120}};
test('restrict standby cost in nested response despite contact or own payroll access',()=>{
  for(const response of [
    scopeStandbyCompensation([record],staff), protectVisitContacts(record,staff), visitResponse(record,staff),
    scopeVisitEarnings(record,staff),pendingCalendarEarningsResponse(record,staff)
  ]){
    const json=JSON.stringify(response);
    assert.doesNotMatch(json,/standbyCompensation/);
    assert.match(json,/secondMasterMode/);
  }
  for(const auth of [{role:'owner'},manager])assert.equal(protectVisitContacts(record,auth).payload.standbyCompensation,120);
});
test('restricted update omitting amount preserves it, rejects forged amount and mode removal, manager can edit',()=>{
  const edited=preserveStandbyCompensation(staff,{secondMasterMode:'standby',note:'new'},record);
  assert.deepEqual(edited,{secondMasterMode:'standby',note:'new',standbyCompensation:120});
  assert.equal(preserveStandbyCompensation(staff,{note:'changed'},record).standbyCompensation,120);
  for(const change of [{standbyCompensation:0},{standbyCompensation:null},{payload:{standbyCompensation:1}},{secondMasterMode:''}])assert.throws(()=>preserveStandbyCompensation(staff,change,record),err=>err.status===403);
  assert.equal(preserveStandbyCompensation(manager,{standbyCompensation:130},record).standbyCompensation,130);
  assert.throws(()=>preserveStandbyCompensation(staff,{secondMasterMode:'standby',standbyCompensation:100}),err=>err.status===403);
  assert.doesNotThrow(()=>preserveStandbyCompensation(staff,{secondMasterMode:'standby'}));
  assert.doesNotThrow(()=>validateStandbyTerms({...edited,isParallel:true,parallelParticipants:2},true));
});
